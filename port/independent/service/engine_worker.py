"""Isolated static reader for the native workspace.

The selected file is data. Only the bundled Python, JVM, and Ghidra components
run. The worker keeps no project database and never starts the input program.
"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

from .program_worker import read_program_part
from .access_info import AccessInfo
from .deep_inputs import DiskReserveError
from .dwarf_info import PointerQualifiers
from .integer_info import IntegerUses
from .listing import search_listing
from .source_map import SourceMap
from .type_info import describe_types, function_types


_LIMIT = 128 << 20
_PAIR_LIMIT = 512 << 10
_FORMATS = {"PE": "PE", "ELF": "ELF", "MACHO": "Mach-O"}
_MACH = {bytes.fromhex(v) for v in ("feedface", "cefaedfe", "feedfacf", "cffaedfe")}


class InvalidDocument(ValueError):
    """Message safe to display to the user."""


def address(location):
    # Java reports the offset as a signed long.
    return hex(int(location.getOffset()) & ((1 << 64) - 1))


def _label(value):
    if isinstance(value, bytes):
        value = value.decode("utf-8", "replace")
    return str(value)[:384]


def _copy(source, digest, output):
    source = Path(source)
    if not source.is_file() or not 0 < source.stat().st_size <= _LIMIT:
        raise InvalidDocument("Choose a nonempty file up to 128 MiB.")
    # Ghidra's file-based loaders need a filename. Give them a private copy
    # without its original name or sibling files.
    checksum = hashlib.sha256()
    with source.open("rb") as stream:
        first = stream.read(4)
        if first[:2] != b"MZ" and first != b"\x7fELF" and first not in _MACH:
            raise InvalidDocument("Choose a PE, ELF or single-architecture Mach-O file.")
        output.write(first)
        checksum.update(first)
        while chunk := stream.read(1 << 20):
            if output.tell() + len(chunk) > _LIMIT:
                raise InvalidDocument("File size exceeds 128 MiB.")
            checksum.update(chunk)
            output.write(chunk)
    if checksum.hexdigest() != digest:
        raise InvalidDocument("This file no longer matches its saved copy.")


def _metadata(path):
    import lief
    from .listing import section_statistics
    lief.logging.disable()
    # LIEF 0.16.6 on Windows cannot reliably open Unicode filenames. Only
    # this case needs an extra buffer. _copy already bounded and verified the
    # private document. Never retry against the user's original pathname.
    if sys.platform == "win32" and not str(path).isascii():
        binary = lief.parse(path.read_bytes())
    else:
        binary = lief.parse(str(path))
    if binary is None or binary.format.name not in _FORMATS:
        raise InvalidDocument("The selected file has an unsupported or incomplete header.")
    fmt = _FORMATS[binary.format.name]
    header = binary.abstract.header
    arch = header.architecture.name
    modes = {m.name for m in header.modes_list}
    bits = next((b for b in (64, 32, 16) if f"BITS_{b}" in modes), 0)
    image = int(binary.imagebase)
    length = path.stat().st_size

    def virtual(value):
        offset = int(value)
        if fmt == "PE" and 0 < offset < image:
            offset += image
        return hex(offset)

    def collect(values, describe):
        records = []
        budget = 1_000_000
        for item in values:
            if len(records) >= 20_000 or budget <= 0:
                return records, True
            record = describe(item)
            budget -= len(record["name"])
            records.append(record)
        return records, False

    def imported_or_exported(fn):
        raw = hex(int(fn.address))
        row = {"name": _label(fn.name), "address": virtual(fn.address)}
        if raw != row["address"]:
            row["raw_address"] = raw
        return row

    def function(fn):
        # Preserve the original LIEF address. For some formats it is relative
        # to the image base, unlike the addresses in the analysis index.
        value = int(fn.address)
        return {"name": _label(fn.name) or f"sub_{value:x}", "address": hex(value),
                "size": int(fn.size), "external": False, "source": "LIEF"}

    def symbol(item):
        value = int(item.value)
        # A PE COFF symbol value may be section-relative. Keep it a value,
        # never advertise it as an address to jump to.
        return {"name": _label(item.name), "value": hex(value),
                "address": hex(value) if value and fmt != "PE" else None,
                "size": int(item.size),
                "type": getattr(getattr(item, "type", None), "name", ""),
                "binding": getattr(getattr(item, "binding", None), "name", "")}

    sections = []
    for section in binary.sections:
        if len(sections) == 4096:
            break
        start = int(section.offset)
        size = int(section.size)
        kind = getattr(getattr(section, "type", None), "name", "")
        stored = (0 if kind in {"NOBITS", "ZEROFILL", "GB_ZEROFILL", "THREAD_LOCAL_ZEROFILL"}
                  else len(section.content))
        mapped = (section.has(lief.ELF.Section.FLAGS.ALLOC) if fmt == "ELF"
                  else bool(section.virtual_address))
        flags = getattr(section, "flags_list", getattr(section, "characteristics_lists", []))
        va = int(section.virtual_address) + (image if fmt == "PE" else 0)
        virtual_size = int(getattr(section, "virtual_size", size))
        sections.append({
            "name": _label(section.name), "address": hex(va),
            "size": virtual_size, "virtual_size": virtual_size, "raw_size": size, "offset": start,
            "rva": hex(va - image) if mapped else None, "mapped": mapped,
            "flags": str(flags), "flag_names": [flag.name for flag in flags],
            "type": kind, "segment": _label(getattr(section, "segment_name", "")),
            "file_size": min(stored, max(0, length - start)),
        })
    result = {
        "format": fmt, "architecture": {"X86": "x86", "X86_64": "x86_64"}.get(arch, arch),
        "bits": bits, "endianness": header.endianness.name.lower(),
        "object_type": header.object_type.name, "file_size": length,
        "imagebase": hex(image), "entrypoint": hex(int(binary.entrypoint)),
        "sections": sections, "sections_truncated": len(binary.sections) > len(sections),
        "debug_symbols": any(s["name"].startswith(".debug") or s["name"] == ".symtab"
                             for s in sections) or bool(getattr(binary, "has_debug", False)),
        "source": f"LIEF {lief.__version__}",
    }
    result.update(section_statistics(path, sections))
    for key, attribute, describe in (
        ("imports", "imported_functions", imported_or_exported),
        ("exports", "exported_functions", imported_or_exported),
        ("functions", "functions", function),
        ("symbols", "symbols", symbol),
    ):
        result[key], result[key + "_truncated"] = collect(getattr(binary, attribute), describe)
    return result


def _heap_args(compact):
    if compact:
        return ("-Xmx900m", "-Xms64m", "-XX:ActiveProcessorCount=2", "-XX:+UseSerialGC",
                "-XX:MinHeapFreeRatio=10", "-XX:MaxHeapFreeRatio=25")
    return ("-Xmx1800m", "-XX:ActiveProcessorCount=4")


# Ghidra 12.2 release language sets. Each digest covers the source, every
# include and every compiled file by name and content. These three sets
# include only sibling files. New or locally edited kits use native Sleigh
# timestamp handling until their outputs have been verified independently.
_SLEIGH_SETS = {
    "x86": "144abb4ae67eddb89e98c56fc3b90cb1093f93bbffb1880cb73ff0553b4b535e",
    "AARCH64": "895e77e0ef1a15a54499d0f4187a374cf5b7c50b69990b18e2165635c071fe20",
    "ARM": "39372a91bacbe7f879c9dcfd5f42d20650416516e0fde39e6cb3ed7cf696349f",
}


def _restore_sleigh_times(processors):
    """Repair extraction order only in a worker's disposable processor copy."""
    for processor, expected in _SLEIGH_SETS.items():
        folder = processors / processor / "data/languages"
        if not folder.is_dir():
            continue
        paths = [p for p in folder.iterdir() if p.suffix in (".sinc", ".slaspec", ".sla")]
        latest = max((p.stat().st_mtime_ns for p in paths if p.suffix != ".sla"), default=0)
        stale = [p for p in paths if p.suffix == ".sla" and p.stat().st_mtime_ns < latest]
        if not stale or not all(p.is_file() for p in paths):
            continue
        hashes = {}
        for path in paths:
            with path.open("rb") as stream:
                hashes[path.name] = hashlib.file_digest(stream, "sha256").hexdigest()
        encoded = json.dumps(hashes, sort_keys=True, separators=(",", ":")).encode()
        if hashlib.sha256(encoded).hexdigest() == expected:
            for path in stale:
                os.utime(path, ns=(path.stat().st_atime_ns, latest))


def _runtime_install():
    """Give Sleigh a private processor tree without copying the JDK or full engine.

    Some versions create a .sla.lock for each processor language on startup,
    even when using precompiled languages. This work runs in the child, so a
    large number of processor files cannot block the interface event loop.
    """
    install = Path(os.environ["GHIDRA_INSTALL_DIR"])
    view = os.environ.get("RMX_ENGINE_VIEW")
    if not view:
        return install
    import shutil
    source = install.resolve(strict=True)
    processors = Path("Ghidra/Processors")
    utility = Path("Ghidra/Framework/Utility")
    for rel in (processors, utility):
        if (source / rel).resolve(strict=True) != source / rel:
            raise ValueError("Expected the bundled processor and bootstrap directories.")

    def skip_locks(directory, names):
        if any((Path(directory) / name).is_symlink() for name in names):
            raise ValueError("Unexpected link in bundled processor data.")
        return [name for name in names if name.endswith(".sla.lock")]

    private = Path(tempfile.mkdtemp(dir=view, prefix="ghidra-"))
    # Ghidra's ApplicationUtilities discovers the installation by walking
    # *canonical* parents of Framework/Utility/lib/Utility.jar. A link to
    # that jar sends the language scanner back into the signed application.
    (private / "Ghidra/Framework").mkdir(parents=True)
    for rel, separate in ((".", {"Ghidra"}), ("Ghidra", {"Processors", "Framework"}),
                          ("Ghidra/Framework", {"Utility"})):
        for item in (source / rel).iterdir():
            if item.name not in separate:
                (private / rel / item.name).symlink_to(item, target_is_directory=item.is_dir())
    for rel in (processors, utility):
        shutil.copytree(source / rel, private / rel, symlinks=True, ignore=skip_locks)
    _restore_sleigh_times(private / processors)
    return private


def _start_jvm():
    import pyghidra
    if not pyghidra.started():
        launcher = pyghidra.HeadlessPyGhidraLauncher(install_dir=_runtime_install())
        launcher.add_vmargs(
            "-Djava.awt.headless=true", *_heap_args(os.environ.get("RMX_COMPACT_JVM") == "1"),
            "-Duser.home=" + os.environ["HOME"], "-Djava.io.tmpdir=" + os.environ["TMPDIR"],
        )
        launcher.start()


def _summary(fn):
    return {"address": address(fn.getEntryPoint()), "name": _label(fn.getName()),
            "size": int(fn.getBody().getNumAddresses()), "external": bool(fn.isExternal()),
            "signature": _label(fn.getSignature()), "source": "Ghidra"}


class BodyDigests:
    """Optional comparison evidence from complete function bodies in memory.

    A loader may have applied relocations. A different digest therefore means
    different loaded bytes, not necessarily a difference in behaviour.
    """
    def __init__(self, memory, buffer):
        self.memory = memory
        self.buffer = buffer
        self.remaining = 64 << 20
        self.ranges = 65_536

    def read(self, function, size):
        if not 0 < size <= min(1 << 20, self.remaining) or not self.ranges:
            return None
        self.remaining -= size
        try:
            checksum = hashlib.sha256()
            total = 0
            for number, region in enumerate(function.getBody().getAddressRanges(True)):
                if number >= 128 or not self.ranges:
                    return None
                self.ranges -= 1
                count = int(region.getLength())
                if not 0 < count <= size - total:
                    return None
                data = self.buffer if count <= len(self.buffer) else type(self.buffer)(count)
                if self.memory.getBytes(region.getMinAddress(), data, 0, count) != count:
                    return None
                checksum.update(memoryview(data)[:count])
                total += count
            return checksum.hexdigest() if total == size else None
        except Exception:
            # An unmapped range or unsupported address space must not hide
            # the function, or create a misleading digest of a partial body.
            return None


def _listing(program, function):
    body = function.getBody()
    locations, refs = [], []
    instructions, operations = [], []
    clipped = False
    for instruction in program.getListing().getInstructions(body, True):
        if len(instructions) >= 4096:
            clipped = True
            break
        location = instruction.getAddress()
        key = address(location)
        locations.append(location)
        raw = []
        instructions.append({"address": key, "mnemonic": str(instruction.getMnemonicString()),
                             "bytes": bytes(int(b) & 255 for b in instruction.getBytes()).hex(" "),
                             "text": _label(instruction), "pcode": raw})
        if len(operations) >= 8192:
            clipped = True
            continue
        for op in instruction.getPcode():
            if len(operations) >= 8192:
                clipped = True
                break
            item = {"opcode": str(op.getMnemonic()), "text": _label(op)}
            raw.append(item)
            operations.append({"address": key, **item})
        for ref in instruction.getReferencesFrom():
            if len(refs) >= 8192:
                clipped = True
                break
            dest = ref.getToAddress()
            symbol = program.getSymbolTable().getPrimarySymbol(dest)
            refs.append(
                {
                    "from": address(ref.getFromAddress()),
                    "to": address(dest),
                    "type": str(ref.getReferenceType()),
                    "name": _label(symbol.getName()) if symbol else "",
                    "direction": "outgoing",
                }
            )
    for ref in program.getReferenceManager().getReferencesTo(function.getEntryPoint()):
        if len(refs) >= 8192:
            clipped = True
            break
        caller = program.getFunctionManager().getFunctionContaining(ref.getFromAddress())
        refs.append(
            {
                "from": address(ref.getFromAddress()),
                "to": address(ref.getToAddress()),
                "type": str(ref.getReferenceType()),
                "name": _label(caller.getName()) if caller else "",
                "function_address": address(caller.getEntryPoint()) if caller else None,
                "direction": "incoming",
            }
        )
    return instructions, operations, clipped, locations, refs


def _source_details(high, instructions, locations, space=None):
    """1.5 display fields from this decompilation, without a second pass."""
    from bisect import bisect_left, bisect_right
    parameters = []
    if high:
        symbols = high.getLocalSymbolMap()
        for index in range(min(512,symbols.getNumParams())):
            symbol = symbols.getParamSymbol(index)
            parameters.append(
                {
                    "index": int(symbol.getCategoryIndex()),
                    "symbol_id": str(symbol.getId()),
                    "name": str(symbol.getName()),
                    "type": _label(symbol.getDataType().getDisplayName()),
                    "size": int(symbol.getSize()),
                }
            )
    blocks = []
    edges = []
    if high:
        # getInstructions(body, True) is in address order. Narrow each scan
        # before crossing the JVM boundary, retaining contains() for gaps.
        offsets = [int(i["address"], 16) for i in instructions]
        ordered = all(a <= b for a, b in zip(offsets, offsets[1:]))
        copies = 0
        for block in high.getBasicBlocks():
            if len(blocks) >= 1024 or len(edges) + block.getOutSize() > 4096:
                raise ValueError("Graph display budget reached")
            key = str(block.getIndex())
            start, stop = address(block.getStart()), address(block.getStop())
            lo = bisect_left(offsets, int(start, 16)) if ordered else 0
            hi = bisect_right(offsets, int(stop, 16)) if ordered else len(offsets)
            copies += max(0, hi-lo)
            if copies > 8192:
                raise ValueError("Block display budget reached")
            blocks.append(
                {
                    "id": key,
                    "address": start,
                    "end": stop,
                    "label": f"block_{key}",
                    "instructions": [instructions[i] for i in range(lo, hi) if block.contains(locations[i])],
                }
            )
            for i in range(block.getOutSize()):
                edges.append(
                    {
                        "source": key,
                        "target": str(block.getOut(i).getIndex()),
                        "label": "true"
                        if block.getOutSize() == 2 and i == 1
                        else "false"
                        if block.getOutSize() == 2
                        else "flow",
                    }
                )
    # Keep the 1.5 row identity, block, mnemonic and display width. These
    # records describe the decompiler listing, with no executable expressions.
    high_rows, local_rows = [], []
    truncated = False
    accesses = integers = None
    if high:
        listed = {row["address"] for row in instructions}
        integers = IntegerUses(parameters, listed)
        if space is not None and int(space.getAddressableUnitSize()) == 1:
            accesses = AccessInfo(parameters, int(space.getSpaceID()), int(space.getPointerSize()), listed)
        for op in high.getPcodeOps():
            if len(high_rows) >= 8192:
                truncated = True
                break
            seq = op.getSeqnum()
            at = address(seq.getTarget())
            output = op.getOutput()
            high_rows.append({"id": f"{at}:{seq.getTime()}", "address": at,
                              "block": str(op.getParent().getIndex()), "opcode": str(op.getMnemonic()),
                              "width": int(output.getSize()) * 8 if output is not None else None})
            if accesses is not None:
                accesses.observe(op, high_rows[-1])
            integers.observe(op, high_rows[-1])
        seen = 0
        for symbol in symbols.getSymbols():
            seen += 1
            if seen > 2048 or len(local_rows) >= 512:
                truncated = True
                break
            if symbol.isParameter():
                continue
            local_rows.append({"name": _label(symbol.getName()), "type": _label(symbol.getDataType().getDisplayName()),
                               "size": int(symbol.getSize())})
        # The symbol map can iterate differently after reopening the same
        # program. Keep every row, including shadowed names and duplicates.
        local_rows.sort(key=lambda row: (row["name"], row["type"], row["size"]))
    return {"parameters":parameters, "cfg":{"nodes":blocks, "edges":edges},
            "high_operations": high_rows, "locals": local_rows, "profile_clipped": truncated,
            "accesses": accesses.result() if accesses is not None else None,
            "integer_uses": integers.result(high_rows) if integers is not None else None,
            "high_available": high is not None}


def _blocks(program, body):
    from ghidra.program.model.block import BasicBlockModel
    import pyghidra
    monitor = pyghidra.task_monitor(5)
    iterator = BasicBlockModel(program).getCodeBlocksContaining(body, monitor)
    blocks = []
    edge_count = 0
    while iterator.hasNext():
        if len(blocks) == 1024:
            return blocks, True
        block = iterator.next()
        links = set()
        destinations = block.getDestinations(monitor)
        while destinations.hasNext():
            edge_count += 1
            if edge_count > 4096:
                return blocks, True
            edge = destinations.next()
            target = edge.getDestinationAddress()
            if not edge.getFlowType().isCall() and body.contains(target):
                links.add(address(target))
        blocks.append({"address": address(block.getMinAddress()),
                       "end": address(block.getMaxAddress()), "successors": sorted(links)})
    return blocks, bool(monitor.isCancelled())


def _small(path):
    try:
        return path.is_file() and 0 < path.stat().st_size <= _PAIR_LIMIT
    except OSError:
        return False


def _matches(path, digest):
    # Re-read both copies on a switch, even when size and mtime are unchanged.
    try:
        if _small(path):
            with path.open("rb") as stream:
                data = stream.read(_PAIR_LIMIT + 1)
            return 0 < len(data) <= _PAIR_LIMIT and hashlib.sha256(data).hexdigest() == digest
    except OSError:
        pass
    return False


def _heap_available():
    try:
        from java.lang import Runtime
        vm = Runtime.getRuntime()
        return vm.totalMemory() - vm.freeMemory() < min(vm.maxMemory() // 2, 768 << 20)
    except Exception:
        return False


class Document:
    def __init__(self):
        self.loaded = self.program = self.decompiler = None
        self.file = self.digest = None
        self.qualifiers = PointerQualifiers()
        self.source_map = SourceMap()

    def park(self):
        if self.decompiler is not None:
            self.decompiler.dispose()
            self.decompiler = None

    def _open_decompiler(self):
        from ghidra.app.decompiler import DecompInterface
        self.decompiler = DecompInterface()
        if not self.decompiler.openProgram(self.program):
            raise RuntimeError("Decompiler initialization failed.")

    def small(self):
        if self.digest is None or not _small(self.file):
            return False
        try:
            if self.program.getFunctionManager().getFunctionCount() > 512:
                return False
            memory = self.program.getMemory()
            return memory.getNumAddresses() <= 4 << 20 and len(memory.getBlocks()) <= 128
        except Exception:
            return False

    def resume(self, source):
        if not _matches(Path(source), self.digest):
            raise InvalidDocument("This file no longer matches its saved copy.")
        if not _matches(self.file, self.digest):
            return False
        try:
            self._open_decompiler()
            return True
        except Exception:
            return False

    def close(self):
        with contextlib.suppress(Exception):
            self.park()
        if self.loaded is not None:
            with contextlib.suppress(Exception):
                self.loaded.close()
        if self.file is not None:
            self.file.unlink(missing_ok=True)
        self.loaded = self.program = self.decompiler = self.file = self.digest = None
        self.qualifiers = PointerQualifiers()
        self.source_map = SourceMap()

    def load(self, source, digest, *, phase=None):
        self.close()
        try:
            if phase:
                phase("worker-started")
            with tempfile.NamedTemporaryFile(prefix="document-", delete=False) as output:
                self.file = Path(output.name)
                _copy(source, digest, output)
            if phase:
                phase("copy-verified")
            metadata = _metadata(self.file)
            if phase:
                phase("metadata-ready")
            _start_jvm()
            import pyghidra
            from java.io import File

            if phase:
                phase("runtime-ready")
            loader = pyghidra.program_loader().source(File(str(self.file))).name("document")
            self.loaded = loader.monitor(pyghidra.task_monitor(90)).load()
            self.program = self.loaded.getPrimaryDomainObject()
            if phase:
                phase("program-loaded")
            pyghidra.analyze(self.program, pyghidra.task_monitor(300))
            if phase:
                phase("analysis-complete")
            manager = self.program.getFunctionManager()
            functions = []
            clipped = False
            from jpype import JByte
            bodies = BodyDigests(self.program.getMemory(), JByte[4096])
            for fn in manager.getFunctions(True):
                if len(functions) == 60000:
                    # Count only the iterated collection. External symbols may
                    # contribute to getFunctionCount() without a listing here.
                    clipped = True
                    break
                item = _summary(fn)
                if not item["external"]:
                    body = bodies.read(fn, item["size"])
                    if body is not None:
                        item["body_sha256"] = body
                functions.append(item)
            self._open_decompiler()
            self.digest = digest
            summary = {"imagebase": address(self.program.getImageBase()),
                       "functions": functions, "clipped": clipped}
            if phase:
                phase("result-created")
            return metadata, summary
        except Exception:
            self.close()
            raise

    def guide(self, keys, bodies):
        return read_program_part(self.program, self.decompiler, keys, bodies)

    def callgraph(self):
        # Preserve the 1.5 graph interchange format, including calls to imports.
        import pyghidra
        monitor = pyghidra.task_monitor(45)
        nodes, edges = [], []
        for function in self.program.getFunctionManager().getFunctions(True):
            if len(nodes) >= 10000:
                raise InvalidDocument("Call graph exceeds the 10,000 function budget")
            node = _summary(function)
            nodes.append(node)
            for called in function.getCalledFunctions(monitor):
                if len(edges) >= 250000:
                    raise InvalidDocument("Call graph exceeds the edge budget")
                edges.append({"source": node["address"], "target": address(called.getEntryPoint()),
                              "label": "call"})
            if monitor.isCancelled():
                raise InvalidDocument("Call graph timed out")
        return {"nodes": nodes, "edges": edges}

    def detail(self, key):
        target = self.program.getAddressFactory().getAddress(key[2:])
        fn = self.program.getFunctionManager().getFunctionAt(target) if target is not None else None
        if fn is None:
            raise InvalidDocument("No function begins at this address.")
        listing, operations, clipped, locations, refs = _listing(self.program, fn)
        type_info = catalog = None

        def describe(high):
            nonlocal type_info, catalog
            type_info, catalog = function_types(fn, high)
            fields = _source_details(high, listing, locations, self.program.getAddressFactory().getDefaultAddressSpace())
            # A placeholder such as "undefined pages(void)" in the program
            # database can coexist with one or more HighFunction parameters.
            if high is not None:
                try:
                    fields["parameter_counts"] = {"database": int(fn.getParameterCount()),
                                                  "high": int(high.getLocalSymbolMap().getNumParams())}
                except Exception:
                    pass
            return fields

        code = read_program_part(self.program, self.decompiler, [key], True, line_map=True,
                                 describe=describe, type_ref=lambda dtype: catalog.ref(dtype) if catalog else None)[0]
        if catalog is not None and catalog.partial:
            type_info["partial"] = True
        self.qualifiers.attach(self.program, address(fn.getEntryPoint()), str(fn.getName()), type_info)
        edges = self.guide([key], False)[0]
        try:
            blocks, partial = _blocks(self.program, fn.getBody())
        except Exception:
            blocks, partial = [], True
        return {
            **_summary(fn), "pseudocode": code.get("code", ""), "clipped": bool(code.get("clipped")),
            "missing": bool(code.get("missing")), "calls": edges.get("calls", []),
            "imports": edges.get("imports", []), "instructions": listing, "operations": operations,
            "blocks": blocks, "listing_clipped": clipped or partial or bool(code.get("details_clipped")),
            "legacy_xrefs": refs, "parameters": code.get("parameters", []),
            "parameter_counts": code.get("parameter_counts"),
            "high_operations": code.get("high_operations", []), "locals": code.get("locals", []),
            "profile_clipped": bool(code.get("profile_clipped")), "high_available": bool(code.get("high_available")),
            "cfg": code.get("cfg", {"nodes":[], "edges":[]}),
            "type_info": type_info or describe_types(fn, None),
            "line_map": code.get("line_map", []), "skipped_lines": code.get("skipped_lines", 0),
            "token_details_clipped": bool(code.get("token_details_clipped")),
            "accesses": code.get("accesses"),
            "integer_uses": code.get("integer_uses"),
            "source_lines": self.source_map.describe(self.program, listing),
            "calling_convention": _label(fn.getCallingConventionName() or ""),
            "language": _label(self.program.getLanguageID()),
            "imagebase": address(self.program.getImageBase()),
        }


class Documents:
    """One current program and, for small pairs only, its read-only predecessor.

    Keep neither project state nor results here. Only the active document owns
    a decompiler. Each request runs synchronously on the single worker thread.
    """
    def __init__(self):
        self.active = Document()
        self.previous = None
        self.deep = False

    def _drop_previous(self):
        if self.previous is not None:
            self.previous.close()
            self.previous = None

    def close(self):
        try:
            self.active.close()
        finally:
            self._drop_previous()

    def deep_load(self, source, digest):
        from .deep_engine import DeepReader
        self.close()
        self.active = DeepReader()
        self.deep = True
        return self.active.open(source, digest)

    def load(self, source, digest, *, resume=False, phase=None):
        try:
            if self.deep:
                self.close()
                self.active = Document()
                self.deep = False
            keep = (phase is None and self.active.digest != digest and _small(Path(source))
                    and self.active.small() and _heap_available())
            if keep:
                try:
                    self.active.park()
                except Exception:
                    keep = False
            if keep:
                if not resume or self.previous is None or self.previous.digest != digest:
                    self._drop_previous()
                self.previous, self.active = self.active, self.previous or Document()
                if self.active.digest is not None and self.active.resume(source):
                    # Only a previously indexed read can opt in. Its client
                    # already holds the index and needs no fresh metadata.
                    return None
            else:
                self._drop_previous()
            result = self.active.load(source, digest, phase=phase)
            if self.previous is not None and not (self.active.small() and _heap_available()):
                self._drop_previous()
            return result
        except Exception:
            self.close()
            raise


def main():
    # Reserve a private descriptor for framed responses before starting the JVM.
    pipe = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())

    def send(reply):
        encoded = json.dumps(reply, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")
        pipe.write(len(encoded).to_bytes(4, "big"))
        pipe.write(encoded)
        pipe.flush()

    def report(name):
        send({"phase": name})

    with pipe, contextlib.closing(Documents()) as documents:
        for line in sys.stdin.buffer:
            command = json.loads(line)
            try:
                operation = command["op"]
                document = documents.active
                if operation == "load":
                    data = documents.load(command["source"], command["digest"],
                                          resume=command.get("resume") is True,
                                          phase=report if command.get("report_phases") is True else None)
                elif operation == "deep_load":
                    data = documents.deep_load(command["source"], command["digest"])
                elif operation == "deep_read":
                    if not documents.deep or document.digest != command["digest"]:
                        raise InvalidDocument("Reopen the selected Deep Analysis module.")
                    data = document.read(command["action"], command["cursor"], command["limit"], command["rvas"])
                elif operation == "fragment":
                    if documents.deep or document.program is not None or documents.previous is not None:
                        raise InvalidDocument("The current document cannot be replaced by a fragment.")
                    from .deep_engine_fragment import render
                    data = render(command["packet"])
                elif operation == "listing":
                    try:
                        data = search_listing(document.program, **command["options"])
                    except ValueError as exc:
                        raise InvalidDocument(str(exc)) from exc
                elif operation == "callgraph":
                    data = document.callgraph()
                elif operation == "detail":
                    data = document.detail(command["address"])
                elif operation == "guide":
                    data = document.guide(command["addresses"], command["bodies"])
                else:
                    raise InvalidDocument("Unknown static reader request.")
                reply = {"result": data}
            except InvalidDocument as exc:
                reply = {"error": str(exc), "invalid": True}
            except DiskReserveError as exc:
                reply = {"error": str(exc), "code": "deep-temporary-space"}
            except Exception as exc:
                reply = {"error": f"Could not read the selected program ({type(exc).__name__})."}
            send(reply)
