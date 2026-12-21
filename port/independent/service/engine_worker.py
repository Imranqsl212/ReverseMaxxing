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
from .listing import search_listing
from .type_info import describe_types


_LIMIT = 128 << 20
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
    # LIEF 0.16.6 on Windows opens non-ASCII paths through a narrow API.
    # Python can read the private, digest-checked, size-limited copy via Win32.
    # Keep the file-backed API elsewhere to avoid an extra buffer.
    binary = lief.parse(path.read_bytes() if sys.platform == "win32" and not str(path).isascii() else str(path))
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


def _start_jvm():
    import pyghidra
    if not pyghidra.started():
        launcher = pyghidra.HeadlessPyGhidraLauncher(install_dir=Path(os.environ["GHIDRA_INSTALL_DIR"]))
        launcher.add_vmargs(
            "-Djava.awt.headless=true", "-Xmx1800m", "-XX:ActiveProcessorCount=4",
            "-Duser.home=" + os.environ["HOME"], "-Djava.io.tmpdir=" + os.environ["TMPDIR"],
        )
        launcher.start()


def _summary(fn):
    return {"address": address(fn.getEntryPoint()), "name": _label(fn.getName()),
            "size": int(fn.getBody().getNumAddresses()), "external": bool(fn.isExternal()),
            "signature": _label(fn.getSignature()), "source": "Ghidra"}


def _listing(program, function):
    body = function.getBody()
    locations, refs = [], []
    instructions, operations = [], []
    clipped = False
    for instruction in program.getListing().getInstructions(body, True):
        if len(instructions) >= 4096:
            clipped = True
            break
        key = address(instruction.getAddress())
        locations.append(instruction.getAddress())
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


def _source_details(high, instructions, locations):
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
                    "type": str(symbol.getDataType()),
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
    if high:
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
        seen = 0
        for symbol in symbols.getSymbols():
            seen += 1
            if seen > 2048 or len(local_rows) >= 512:
                truncated = True
                break
            if symbol.isParameter():
                continue
            local_rows.append({"name": _label(symbol.getName()), "type": _label(symbol.getDataType()),
                               "size": int(symbol.getSize())})
    return {"parameters":parameters, "cfg":{"nodes":blocks, "edges":edges},
            "high_operations": high_rows, "locals": local_rows, "profile_clipped": truncated,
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


class Document:
    def __init__(self):
        self.loaded = self.program = self.decompiler = None
        self.file = None

    def close(self):
        if self.decompiler is not None:
            with contextlib.suppress(Exception):
                self.decompiler.dispose()
        if self.loaded is not None:
            with contextlib.suppress(Exception):
                self.loaded.close()
        if self.file is not None:
            self.file.unlink(missing_ok=True)
        self.loaded = self.program = self.decompiler = self.file = None

    def load(self, source, digest):
        self.close()
        try:
            with tempfile.NamedTemporaryFile(prefix="document-", delete=False) as output:
                self.file = Path(output.name)
                _copy(source, digest, output)
            metadata = _metadata(self.file)
            _start_jvm()
            import pyghidra
            from ghidra.app.decompiler import DecompInterface
            from java.io import File

            loader = pyghidra.program_loader().source(File(str(self.file))).name("document")
            self.loaded = loader.monitor(pyghidra.task_monitor(90)).load()
            self.program = self.loaded.getPrimaryDomainObject()
            pyghidra.analyze(self.program, pyghidra.task_monitor(300))
            manager = self.program.getFunctionManager()
            functions = []
            for fn in manager.getFunctions(True):
                if len(functions) == 60000:
                    break
                functions.append(_summary(fn))
            self.decompiler = DecompInterface()
            if not self.decompiler.openProgram(self.program):
                raise RuntimeError("Decompiler initialization failed.")
            return metadata, {"imagebase": address(self.program.getImageBase()),
                              "functions": functions, "clipped": manager.getFunctionCount() > len(functions)}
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
        type_info = None

        def describe(high):
            nonlocal type_info
            type_info = describe_types(fn, high)
            return _source_details(high, listing, locations)

        code = read_program_part(self.program, self.decompiler, [key], True, line_map=True,
                                 describe=describe)[0]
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
            "high_operations": code.get("high_operations", []), "locals": code.get("locals", []),
            "profile_clipped": bool(code.get("profile_clipped")), "high_available": bool(code.get("high_available")),
            "cfg": code.get("cfg", {"nodes":[], "edges":[]}),
            "type_info": type_info or describe_types(fn, None),
            "line_map": code.get("line_map", []), "skipped_lines": code.get("skipped_lines", 0),
            "calling_convention": _label(fn.getCallingConventionName() or ""),
            "language": _label(self.program.getLanguageID()),
            "imagebase": address(self.program.getImageBase()),
        }


def main():
    # Reserve a private descriptor for framed responses before starting the JVM.
    pipe = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    with pipe, contextlib.closing(Document()) as document:
        for line in sys.stdin.buffer:
            command = json.loads(line)
            try:
                operation = command["op"]
                if operation == "load":
                    data = document.load(command["source"], command["digest"])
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
            except Exception as exc:
                reply = {"error": f"Could not read the selected program ({type(exc).__name__})."}
            encoded = json.dumps(reply, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")
            pipe.write(len(encoded).to_bytes(4, "big"))
            pipe.write(encoded)
            pipe.flush()
