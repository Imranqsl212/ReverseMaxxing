# SPDX-License-Identifier: MIT
"""Bounded Deep Analysis pages inside Studio's single private Ghidra worker.

The module identity covers the bytes, analysis profile and address space.
A cursor names the next function entry, or a call site inside that function,
so resuming never relies on retaining a Python or Java iterator in memory.
Only the default memory address space can be joined by RVA.
"""
import contextlib
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time

from .engine_worker import (Document, InvalidDocument, _MACH, _label, _source_details,
                            _start_jvm, address)
from .deep_engine_symbols import Symbols
from .deep_inputs import DiskReserveError
from .deep_quality import classify
from .listing import code_tokens
from .type_info import function_types


_PROFILE = "deep-2"
_MASK = (1 << 64) - 1
_PAGE_BYTES = 4 << 20
_PAGE_SECONDS = 1.5
_ANALYSIS_SECONDS = 300
_TEMP_SPACE = "Insufficient temporary space to import this module."
_MAX_RANGES = 4096


def _copy(source, digest, output):
    """Read one checked regular file into a private, unshared staging file."""
    source = Path(source)
    if not stat.S_ISREG(source.lstat().st_mode):
        raise InvalidDocument("Choose a regular file for Deep Analysis.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(source, flags), "rb") as stream:
        info = os.fstat(stream.fileno())
        size = info.st_size
        if not stat.S_ISREG(info.st_mode) or size < 4:
            raise InvalidDocument("Choose a nonempty Deep Analysis file.")
        # Allow space for the verified copy, loader database and working files.
        # The supervisor can pause subsequent work under pressure.
        reserve = (8 << 30) if size > (128 << 20) else (32 << 20)
        if shutil.disk_usage(Path(output.name).parent).free < reserve + 3 * size:
            raise DiskReserveError(_TEMP_SPACE)
        checksum = hashlib.sha256()
        total = 0
        while chunk := stream.read(1 << 20):
            if total == 0 and not (chunk.startswith((b"MZ", b"\x7fELF")) or chunk[:4] in _MACH):
                raise InvalidDocument("Choose a PE, ELF or single-architecture Mach-O file.")
            total += len(chunk)
            if total > size:
                raise InvalidDocument("The selected file changed during import.")
            checksum.update(chunk)
            output.write(chunk)
        if total != size or checksum.hexdigest() != digest:
            raise InvalidDocument("This file no longer matches its saved copy.")


def _offset(location):
    return int(location.getOffset()) & _MASK


def _library(name):
    # Install names can be absolute paths. Only use the library's leaf.
    value = str(name or "").replace("\\", "/").split("/")[-1]
    return "" if value in ("UNKNOWN", "<EXTERNAL>") else _label(value)


def _length(row):
    return len(json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode("utf8", "replace"))


def _elapsed(start):
    return round((time.monotonic() - start) * 1000, 3)


def _later_calls(high, listing, locations, prefix):
    """Look up missing High calls by instruction address, never by rerunning analysis.

    PcodeSyntaxTree.getPcodeOps(address) selects a submap. A complex body
    can have thousands of INDIRECT rows before a later call. Keep these
    sampled rows separate so a partial SSA table cannot appear complete.
    The listing filters requests only. A mnemonic is never a P-code result.
    """
    items = []
    audit = dict(items=items, queried=0, inspected=0, partial=False)
    blocks = None
    existing = {op["address"] for op in prefix if op["opcode"] in ("CALL", "CALLIND")}
    for row, location in zip(listing, locations):
        at = row["address"]
        if at in existing or row["mnemonic"].upper() not in (
                "CALL", "CALLQ", "BL", "BLR", "BLRAA", "BLRAB", "BLRAAZ", "BLRABZ"):
            continue
        if audit["queried"] >= 256 or audit["inspected"] >= 8192 or len(items) >= 256:
            audit["partial"] = True
            break
        audit["queried"] += 1
        selected = []
        try:
            for index, op in enumerate(high.getPcodeOps(location)):
                if index >= 128 or audit["inspected"] >= 8192:
                    audit["partial"] = True
                    break
                audit["inspected"] += 1
                mnemonic = str(op.getMnemonic())
                if mnemonic not in ("CALL", "CALLIND"):
                    continue
                seq = op.getSeqnum()
                if seq.getTarget() != location or address(location) != at:
                    audit["partial"] = True
                    break
                # In 12.1.4 and 12.2 PcodeOpAST.isDead() stays true after
                # decoding. insertEnd sets the parent and basic-list link,
                # remove clears the parent. Require that exact block in this
                # HighFunction. Membership makes no claim about reachability.
                if blocks is None:
                    blocks = high.getBasicBlocks()
                parent = op.getParent()
                block = int(parent.getIndex()) if parent is not None else -1
                if (not 0 <= block < len(blocks) or blocks[block] != parent
                        or op.getBasicIter() is None or not parent.contains(location)
                        or op.getNumInputs() < 1):
                    audit["partial"] = True
                    break
                output = op.getOutput()
                selected.append(dict(address=at, opcode=mnemonic, id=f"{at}:{int(seq.getTime())}",
                                     block=str(block),
                                     width=int(output.getSize()) * 8 if output is not None else None))
            else:
                if len(selected) + len(items) <= 256:
                    items.extend(selected)
                else:
                    audit["partial"] = True
        except Exception:
            audit["partial"] = True
    return audit


def _instruction_flow(instruction, flow):
    """Keep the listing and processor flow separate from Ghidra's effective call.

    For example, a branch at the end of a function can have a CALL_RETURN
    override. Missing prototype data must neither drop the link nor invent an
    instruction from a symbol, reference or high-level CALL operation.
    """
    mnemonic = override = default = None
    with contextlib.suppress(Exception):
        name = str(instruction.getMnemonicString() or "")
        if name.strip() and name.isprintable() and len(name) <= 96:
            mnemonic = name
    with contextlib.suppress(Exception):
        override = str(instruction.getFlowOverride().name())
    with contextlib.suppress(Exception):
        # getFlowType() already returns the prototype flow when no override is set.
        original = flow if override == "NONE" else instruction.getPrototype().getFlowType(
            instruction.getInstructionContext())
        default = "jump" if original.isJump() else "call" if original.isCall() else "other"
    return dict(instruction_mnemonic=mnemonic, flow_override=override, default_flow=default)


class DeepReader(Document):
    def __init__(self):
        super().__init__()
        self.symbols = None
        self.manifest = {}
        self.problems = set()

    def close(self):
        if self.symbols is not None:
            with contextlib.suppress(Exception):
                self.symbols.close()
            self.symbols = None
        self.problems.clear()
        self.manifest.clear()
        super().close()

    def open(self, source, digest):
        """Import the module once, without constructing the legacy full summary."""
        self.close()
        timings = {}
        try:
            start = time.monotonic()
            try:
                with tempfile.NamedTemporaryFile(prefix="deep-", delete=False) as output:
                    self.file = Path(output.name)
                    _copy(source, digest, output)
            except OSError as exc:
                # The volume can fill after preflight, including on buffered close.
                if exc.errno != errno.ENOSPC:
                    raise
                raise DiskReserveError(_TEMP_SPACE) from exc
            timings["copy"] = _elapsed(start)
            start = time.monotonic()
            _start_jvm()
            from ghidra.framework import Application
            from java.io import File
            import pyghidra
            timings["runtime"] = _elapsed(start)

            start = time.monotonic()
            loader = pyghidra.program_loader().source(File(str(self.file))).name("document")
            monitor = pyghidra.task_monitor(90)
            try:
                self.loaded = loader.monitor(monitor).load()
                self.program = self.loaded.getPrimaryDomainObject()
            finally:
                monitor.cancel()
            timings["load"] = _elapsed(start)
            start = time.monotonic()
            monitor = pyghidra.task_monitor(_ANALYSIS_SECONDS)
            try:
                pyghidra.analyze(self.program, monitor)
            finally:
                monitor.cancel()
            timings["analysis"] = _elapsed(start)
            # PyGhidra cancels its own timer on normal completion too.
            if timings["analysis"] >= _ANALYSIS_SECONDS * 1000:
                self.problems.add("analysis-time-limit")

            start = time.monotonic()
            self.digest = digest
            self._describe("Ghidra " + str(Application.getApplicationVersion()))
            timings["metadata"] = _elapsed(start)
            return self._report(timings)
        except Exception:
            self.close()
            raise

    def _describe(self, engine):
        program = self.program
        self.base = _offset(program.getImageBase())
        self.space = program.getAddressFactory().getDefaultAddressSpace()
        if int(self.space.getAddressableUnitSize()) != 1:
            raise InvalidDocument("The Deep index requires byte-addressable program memory.")
        executable = []
        for block in program.getMemory().getBlocks():
            if not block.isExecute() or str(block.getName()) == "EXTERNAL":
                continue
            if block.getStart().getAddressSpace() != self.space:
                self.problems.add("other-address-spaces")
                continue
            if len(executable) >= 8192:
                self.problems.add("executable-range-limit")
                break
            executable.append([self._rva(block.getStart()), hex(_offset(block.getEnd()) + 1 - self.base)])
        dependencies = set()
        for name in program.getExternalManager().getExternalLibraryNames():
            if len(dependencies) >= 4096:
                self.problems.add("dependency-limit")
                break
            if value := _library(name):
                dependencies.add(value)
        try:
            self.symbols = Symbols(self.file)
            dependencies.update(self.symbols.dependencies)
            self.problems.update(self.symbols.issues)
        except Exception:
            # Loader declarations are independent of the engine's memory,
            # functions and instruction evidence. Preserve the other views.
            self.problems.add("loader-metadata-unavailable")
        self.manifest = {
            "engine": engine, "profile": _PROFILE, "imagebase": hex(self.base),
            "language": _label(program.getLanguageID()), "executable": executable,
            "dependencies": sorted(dependencies), "install_name": self.symbols.install_name if self.symbols else "",
            "format": self.symbols.format if self.symbols else "",
        }
        count = int(program.getFunctionManager().getFunctionCount())
        seed = [self.digest, self.manifest, count, sorted(self.problems)]
        self.manifest["snapshot"] = hashlib.sha256(json.dumps(seed, sort_keys=True).encode()).hexdigest()

    def _rva(self, location):
        return hex(_offset(location) - self.base)

    def _location(self, offset):
        if not 0 <= offset <= _MASK:
            raise InvalidDocument("The address lies outside this module.")
        location = self.program.getAddressFactory().getAddress(f"{offset:x}")
        if location is None or location.getAddressSpace() != self.space or _offset(location) != offset:
            raise InvalidDocument("The address lies outside this module.")
        return location

    def _report(self, timings, items=None, cursor=None):
        if self.symbols is not None:
            self.problems.update(self.symbols.issues)
        return {**self.manifest, "partial": bool(self.problems), "reasons": sorted(self.problems),
                "timings_ms": timings, "items": items or [], "next": cursor}

    def _cursor(self, kind, entry, site=None, skip=0):
        row = f"{self.manifest['snapshot']}:{kind}:{_offset(entry):x}"
        if site is not None:
            row += f":{_offset(site):x}:{skip}"
        return row

    def _resume(self, kind, cursor):
        if cursor is None:
            return None, None, 0
        match = re.fullmatch(r"([0-9a-f]{64}):(functions|edges):([0-9a-f]{1,16})(?::([0-9a-f]{1,16}):([0-9]{1,8}))?",
                             cursor)
        if (not match or match[1] != self.manifest["snapshot"] or match[2] != kind
                or (kind != "edges" and match[4] is not None)):
            raise InvalidDocument("The page cursor belongs to a different analysis snapshot.")
        return (self._location(int(match[3], 16)), self._location(int(match[4], 16)) if match[4] else None,
                int(match[5] or 0))

    def _functions(self, start):
        manager = self.program.getFunctionManager()
        iterator = manager.getFunctions(start, True) if start is not None else manager.getFunctions(True)
        expected = start
        for fn in iterator:
            entry = fn.getEntryPoint()
            if expected is not None:
                if entry != expected:
                    raise InvalidDocument("Function boundaries changed since the last page.")
                expected = None
            if entry.getAddressSpace() != self.space:
                self.problems.add("other-address-spaces")
                continue
            yield fn, entry
        if expected is not None:
            raise InvalidDocument("The saved page no longer has a matching function.")

    def _function(self, fn, entry):
        body = fn.getBody()
        ranges = []
        for region in body.getAddressRanges(True):
            if len(ranges) >= _MAX_RANGES:
                self.problems.add("function-range-limit")
                break
            if region.getMinAddress().getAddressSpace() != self.space:
                self.problems.add("other-address-spaces")
                continue
            ranges.append([self._rva(region.getMinAddress()), hex(_offset(region.getMaxAddress()) + 1 - self.base)])
        namespace = fn.getParentNamespace()
        exports = []
        if self.symbols is not None:
            try:
                exports = self.symbols.exports(self._rva(entry))
            except Exception:
                self.problems.add("export-declarations-unavailable")
        return {
            "rva": self._rva(entry), "address": address(entry), "name": _label(fn.getName()),
            "size": int(body.getNumAddresses()), "ranges": ranges, "signature": _label(fn.getSignature()),
            "thunk": bool(fn.isThunk()), "entry_point": bool(self.program.getSymbolTable().isExternalEntryPoint(entry)),
            "exports": exports, "exported": bool(exports), "namespace": "" if namespace is None or namespace.isGlobal()
            else _label(namespace.getName(True)),
        }

    def _function_page(self, cursor, limit, start):
        first, _, _ = self._resume("functions", cursor)
        rows, size = [], 0
        for fn, entry in self._functions(first):
            if rows and (len(rows) >= limit or size >= _PAGE_BYTES or time.monotonic() - start >= _PAGE_SECONDS):
                return rows, self._cursor("functions", entry)
            row = self._function(fn, entry)
            size += _length(row)
            rows.append(row)
        return rows, None

    def read(self, action, cursor, limit, rvas):
        started = time.monotonic()
        items, more = [], None
        if action == "functions":
            items, more = self._function_page(cursor, limit, started)
        elif action == "edges":
            items, more, scanned = self._edge_page(cursor, limit, started)
        elif action == "bodies":
            items = self._body_page(rvas, started)
        elif action != "open":
            raise InvalidDocument("Unknown Deep Analysis view.")
        result = self._report({"read": _elapsed(started)}, items, more)
        if action == "edges":
            result["scanned"] = scanned
        return result

    def _edge(self, entry, site, destination=None, external=None, *, computed=False, thunk=False):
        source = self._rva(entry)
        row = {
            "source": source, "site": self._rva(site), "target": None,
            "kind": "indirect" if computed else "unknown",
            "origin": "Ghidra thunk" if thunk else "Ghidra call flow",
            "symbol": "", "library": "", "ordinal": None, "version": "",
            "computed": computed, "via_thunk": source if thunk else None,
        }
        if destination is not None:
            if destination.isExternal():
                external = destination.getExternalLocation()
            else:
                location = destination.getEntryPoint()
                if location.getAddressSpace() == self.space:
                    row["target"] = self._rva(location)
                    row["symbol"] = _label(destination.getName())
                    if not computed:
                        row["kind"] = "direct"
                    if destination.isThunk():
                        row["via_thunk"] = row["target"]
        if external is not None:
            row["library"] = _library(external.getLibraryName())
            raw = str(external.getOriginalImportedName() or external.getLabel() or "")
            row["symbol"] = raw if len(raw) <= 1024 else ""
            candidates = []
            if self.symbols is not None:
                try:
                    candidates = self.symbols.imports(row["symbol"], row["library"])
                except Exception:
                    self.problems.add("import-declarations-unavailable")
            if len(candidates) == 1:
                binding = candidates[0]
                row.update(symbol=binding["symbol"] or row["symbol"], library=binding["library"] or row["library"],
                           version=binding["version"], ordinal=binding["ordinal"], declaration=binding["origin"])
            elif candidates:
                row["declarations"] = candidates
            if not computed:
                row["kind"] = "import"
            else:
                row["origin"] = "Ghidra computed call candidate"
        return row

    def _calls(self, entry, instruction):
        flow = instruction.getFlowType()
        if not flow.isCall():
            return []
        site = instruction.getAddress()
        computed = bool(flow.isComputed())
        manager = self.program.getFunctionManager()
        found = {}
        for ref in instruction.getReferencesFrom():
            target, external = None, None
            if ref.isExternalReference():
                external = ref.getExternalLocation()
            elif ref.getReferenceType().isCall():
                target = manager.getFunctionAt(ref.getToAddress())
            elif computed and ref.isMemoryReference():
                target = manager.getReferencedFunction(ref.getToAddress())
            if target is None and external is None:
                continue
            row = self._edge(entry, site, target, external, computed=computed)
            key = row["kind"], row["target"] or "", row["library"], row["symbol"]
            found[key] = row
        # An unresolved call remains visible. A computed target is a
        # candidate even when the engine has exactly one reference for it.
        rows = [found[key] for key in sorted(found)] or [self._edge(entry, site, computed=computed)]
        observed = _instruction_flow(instruction, flow)
        for row in rows:
            row.update(observed)
        return rows

    def _edge_page(self, cursor, limit, start):
        first, resume, skip = self._resume("edges", cursor)
        rows, size, scanned = [], 0, 0
        listing = self.program.getListing()
        for fn, entry in self._functions(first):
            if len(rows) >= limit or size >= _PAGE_BYTES or (scanned and time.monotonic() - start >= _PAGE_SECONDS):
                return rows, self._cursor("edges", entry), scanned
            body = fn.getBody()
            if resume is not None:
                if not body.contains(resume):
                    raise InvalidDocument("The saved call site no longer belongs to this function.")
                body = body.intersectRange(resume, body.getMaxAddress())
            elif fn.isThunk():
                # A caller points to the local thunk. The thunk separately
                # records the engine's binding, without skipping a hop.
                row = self._edge(entry, entry, fn.getThunkedFunction(False), thunk=True)
                rows.append(row)
                size += _length(row)
            for instruction in listing.getInstructions(body, True):
                site = instruction.getAddress()
                if resume is not None:
                    if site != resume:
                        raise InvalidDocument("Call site changed since the saved page.")
                    resume = None
                if (len(rows) >= limit or size >= _PAGE_BYTES or
                        (scanned and scanned % 128 == 0 and time.monotonic() - start >= _PAGE_SECONDS)):
                    return rows, self._cursor("edges", entry, site, skip), scanned
                scanned += 1
                candidates = self._calls(entry, instruction)
                if skip > len(candidates):
                    raise InvalidDocument("Call targets changed since the saved page.")
                for index in range(skip, len(candidates)):
                    if len(rows) >= limit or size >= _PAGE_BYTES:
                        return rows, self._cursor("edges", entry, site, index), scanned
                    rows.append(candidates[index])
                    size += _length(candidates[index])
                skip = 0
            if resume is not None:
                raise InvalidDocument("The saved call site is unavailable.")
            scanned += 1
        return rows, None, scanned

    def _listing(self, fn):
        rows, locations = [], []
        for instruction in self.program.getListing().getInstructions(fn.getBody(), True):
            if len(rows) >= 4096:
                return rows, locations, True
            site = instruction.getAddress()
            if site.getAddressSpace() != self.space:
                return rows, locations, True
            locations.append(site)
            rows.append({"address": address(site), "mnemonic": _label(instruction.getMnemonicString()),
                         "text": _label(instruction),
                         "bytes": bytes(int(x) & 255 for x in instruction.getBytes()).hex(" ")})
        return rows, locations, False

    def _annotate(self, row, fn, result, locations):
        """Attach independent evidence without losing a usable rendering."""
        from .deep_facts_pcode import describe_flow
        high = result.getHighFunction()
        listing = row["instructions"]
        issues = row["evidence_limits"]
        catalog = None
        try:
            types, catalog = function_types(fn, high)
            self.qualifiers.attach(self.program, row["address"], str(fn.getName()), types)
            row["type_info"] = types
        except Exception:
            issues.append("type-catalog-unavailable")
        try:
            fields = _source_details(high, listing, locations, self.space)
            # Keep one instruction table and reference it from blocks by VA.
            for block in fields["cfg"]["nodes"]:
                block["instructions"] = [item["address"] for item in block["instructions"]]
            row.update(fields)
            if high is not None:
                row["parameter_counts"] = {"database": int(fn.getParameterCount()),
                                           "high": int(high.getLocalSymbolMap().getNumParams())}
            if fields["profile_clipped"] or high is None:
                issues.append("high-pcode-partial")
        except Exception:
            issues.append("high-pcode-unavailable")
        if high is not None and row.get("profile_clipped"):
            try:
                extra = _later_calls(high, listing, locations, row["high_operations"])
                row["call_supplement"] = extra
                if extra["partial"]:
                    issues.append("call-sites-partial")
            except Exception:
                issues.append("call-sites-unavailable")
        row["flow"] = describe_flow(high, row.get("parameters", []), {x["address"] for x in listing})
        if row["flow"]["partial"]:
            issues.append("flow-partial")
        if not row["clipped"]:
            try:
                markup = result.getCCodeMarkup()
                if markup is not None:
                    row["line_map"], row["skipped_lines"], row["token_details_clipped"] = code_tokens(
                        fn, markup, row["pseudocode"], type_ref=catalog.ref if catalog is not None else None)
                if not row["line_map"] or row.get("skipped_lines") or row.get("token_details_clipped"):
                    issues.append("line-map-partial")
            except Exception:
                issues.append("line-map-unavailable")
        if catalog is not None and catalog.partial:
            if "type_info" in row:
                row["type_info"]["partial"] = True
            issues.append("type-catalog-partial")

    def _body(self, rva):
        return classify(self._read_body(rva))

    def _external_slot(self, fn, location):
        """The caller has already checked for a thunk with an empty, unclipped listing."""
        if int(fn.getBody().getNumAddresses()) != 1:
            return False
        target = fn.getThunkedFunction(False)
        if target is None or not target.isExternal():
            return False
        block = self.program.getMemory().getBlock(location)
        return block is not None and str(block.getName()) == "EXTERNAL" and not block.isInitialized()

    def _read_body(self, rva):
        import pyghidra
        absolute = self.base + int(rva, 16)
        row = {"rva": rva, "address": hex(absolute), "imagebase": hex(self.base),
               "status": "error", "reason": "", "pseudocode": "", "clipped": False,
               "line_map": [], "instructions": [], "evidence_limits": []}
        try:
            location = self._location(absolute)
            fn = self.program.getFunctionManager().getFunctionAt(location)
            if fn is None or fn.isExternal():
                row["reason"] = "no-function-at-rva"
                return row
            row["name"] = _label(fn.getName())
            row["thunk"] = bool(fn.isThunk())
            row["instructions"], locations, row["listing_clipped"] = self._listing(fn)
            row["external_slot"] = False
            if row["thunk"] and not row["instructions"] and not row["listing_clipped"]:
                try:
                    row["external_slot"] = self._external_slot(fn, location)
                except Exception:
                    # Optional provenance must never suppress the original decompiler result.
                    row["external_slot"] = None
                    row["evidence_limits"].append("external-slot-unavailable")
            if row["listing_clipped"]:
                row["evidence_limits"].append("listing-partial")
            if self.decompiler is None:
                self._open_decompiler()
            # The decompiler enforces its native timeout. A dummy monitor
            # avoids leaving a Java Timer thread behind for every tiny body.
            result = self.decompiler.decompileFunction(fn, 8, pyghidra.task_monitor())
            if result is None or not result.decompileCompleted():
                row["reason"] = "decompile-timeout" if result is not None and result.isTimedOut() else "decompile-failed"
                return row
            rendered = result.getDecompiledFunction()
            code = str(rendered.getC()).replace("\r\n", "\n") if rendered is not None else ""
            if not code.strip():
                row["reason"] = "no-pseudocode"
                return row
            row.update(pseudocode=code[:100000], clipped=len(code) > 100000)
            if row["clipped"]:
                row.update(status="partial", reason="pseudocode-limit")
            else:
                row["status"] = "ok"
            try:
                self._annotate(row, fn, result, locations)
            except Exception:
                row["evidence_limits"].append("annotations-unavailable")
        except Exception:
            row["reason"] = "body-read-failed"
        return row

    def _body_page(self, rvas, start):
        rows, size = [], 0
        for rva in rvas:
            if rows and (size >= _PAGE_BYTES or time.monotonic() - start >= _PAGE_SECONDS):
                break
            began = time.monotonic()
            row = self._body(rva)
            if _length(row) > _PAGE_BYTES:
                # Preserve the engine text and listing when a dense token
                # graph alone would exhaust the reply budget.
                for key in ("line_map", "flow", "cfg", "accesses", "high_operations", "integer_uses", "type_info"):
                    row.pop(key, None)
                row["line_map"] = []
                row["evidence_limits"].append("annotation-byte-limit")
            row["elapsed_ms"] = _elapsed(began)
            size += _length(row)
            rows.append(row)
        return rows
