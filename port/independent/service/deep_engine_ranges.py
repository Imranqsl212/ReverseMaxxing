# SPDX-License-Identifier: MIT
"""Stream an optional, independent static index of ELF unwind ranges.

The public cursor is the last committed catalog sequence. Each batch describes
all considered declarations and only the direct calls landing on another exact
catalog entry of this module. The optional import stream has a separate
snapshot. It supplies named loader observations without choosing a provider.
A range can be a fragment. These observations never change an engine
function, body, reference, score or project status.
"""
from __future__ import annotations

from array import array
from bisect import bisect_left
import hashlib
from importlib.metadata import PackageNotFoundError, version
import json
import os
import stat
import time

from . import deep_engine_unwind as unwind
from .deep_engine_symbols import _File, _Invalid


try:
    _VERSION = version("capstone")[:32]
except PackageNotFoundError:
    _VERSION = ""

RANGE_PROFILE = "deep-ranges/1/Capstone-" + (_VERSION or "unavailable")
IMPORT_PROFILE = RANGE_PROFILE + "/plt-1"
_MAX_BYTES = 16 << 10
_MAX_STEPS = 2048
_MAX_BLOCKS = 256
# A full project pass may follow a distant in-frame target. Keep legacy
# checkpoints and short previews on their original traversal budget.
WIDE_PREFIX = "wide-1/"
STREAM_PREFIX = "wide-2/"
_IMPORTED = 1 << 31
_WIDE_BYTES = 512 << 10
_WIDE_STEPS = 131072
_WIDE_BLOCKS = 16384
_BLOCK = 128
_DECODE_WINDOW = 32
_BATCH_EDGES = 1024
_MAX_ROWS = 512
_IMPORTS_PER_RANGE = 256
_IMPORT_BATCH = 256
_STUB_BYTES = 2048
_TABLE_BYTES = 4 << 20
_STOP = frozenset(("ret", "retf", "retfq", "retaa", "retab", "ud2", "int3", "hlt", "brk"))
_BRANCH = frozenset(("b", "br", "cbz", "cbnz", "tbz", "tbnz"))
_BOUNDARIES = tuple(bytes([i]) + b"\xff" * (i - 1) for i in range(16))


class Unavailable(ValueError):
    """A supported complete catalog and a matching optional decoder are required."""


def _clock(start):
    return round((time.monotonic() - start) * 1000, 3)


def _eligible(module, catalog, state):
    return bool(_VERSION and state and state["status"] == "ready" and module["format"] == "ELF"
                and module["architecture"] in ("x86-64", "arm64") and catalog["indexed"]["starts"]
                and catalog["indexed"]["starts"] == catalog["counts"]["starts"])


def supported(db, pid, mid):
    """Cheap preflight on a project member. No file read or decoder startup."""
    from . import deep_catalog as catalog
    module, state = catalog._member(db, pid, mid), catalog._state(db, mid)
    if not _eligible(module, catalog._summary(module, state), state):
        return False
    return db.execute("""SELECT 1 FROM catalog_starts WHERE cid=?
        AND instr(origins,'"ELF .eh_frame_hdr"')>0 LIMIT 1""", (state["cid"],)).fetchone() is not None


def _decoder(arm):
    try:
        import capstone
    except (ImportError, AttributeError, OSError, ValueError) as exc:
        raise Unavailable("The local Capstone installation is unavailable.") from exc
    try:
        if arm:
            arch = getattr(capstone, "CS_ARCH_AARCH64", None)
            arch = capstone.CS_ARCH_ARM64 if arch is None else arch
            mode = capstone.CS_MODE_LITTLE_ENDIAN
        else:
            arch, mode = capstone.CS_ARCH_X86, capstone.CS_MODE_64
        core = capstone.Cs(arch, mode)
        core.skipdata = False
        return core, capstone.CsError, ".".join(map(str, capstone.cs_version()[:2]))
    except (capstone.CsError, AttributeError, OSError, ValueError) as exc:
        raise Unavailable("The local Capstone installation cannot decode this architecture.") from exc


class RangeReader:
    """Use on one worker thread, in a context manager. No writes are performed."""

    def __init__(self, store, pid, mid, cancelled=None, *, collect_imports=False, wide=False, stream_calls=False):
        from . import deep_catalog as catalog
        from .deep_index import identity
        if (type(collect_imports) is not bool or type(wide) is not bool or type(stream_calls) is not bool
                or stream_calls and not (wide and collect_imports)):
            raise ValueError("Choose the import and frame traversal policies.")
        self.collect_imports = collect_imports
        self._stubs = {}
        self.wide = wide
        self.stream_calls = stream_calls
        self.stopped = cancelled or (lambda: False)
        self._cancel()
        self.stream = self.core = None
        self.starts = array("Q")
        self.sizes = array("q")
        self.frames = bytearray()
        self.origin = "Capstone " + _VERSION
        started = time.monotonic()
        try:
            with store.db() as db:
                db.execute("BEGIN")
                module, state = catalog._member(db, pid, mid), catalog._state(db, mid)
                meta = catalog._summary(module, state)
                if not _eligible(module, meta, state):
                    raise Unavailable("Select an indexed ELF64 module with Capstone available.")
                self.arm = module["architecture"] == "arm64"
                self.base = int(meta["imagebase"], 16)
                self.total = meta["indexed"]["starts"]
                self._inventory(db, state["cid"])
            loaded = time.monotonic()
            self._open(store.blob(module), module)
            verified = time.monotonic()
            self.core, self.decode_error, api = _decoder(self.arm)
            self.snapshot = identity(RANGE_PROFILE, mid, module["sha256"], module["profile"], meta["snapshot"], api)
            prefix = STREAM_PREFIX if stream_calls else WIDE_PREFIX
            if wide:
                self.snapshot = identity(prefix, self.snapshot, _WIDE_BYTES, _WIDE_STEPS, _WIDE_BLOCKS)
            self.metadata = {
                "module": mid, "sha256": module["sha256"], "catalog": meta["snapshot"],
                "snapshot": self.snapshot, "profile": RANGE_PROFILE, "engine_profile": module["profile"],
                "format": "ELF", "architecture": module["architecture"], "imagebase": meta["imagebase"],
                "origin": self.origin, "decoder_api": api, "total": self.total, "partial": True,
                "timings_ms": {"catalog": round((loaded - started) * 1000, 3),
                               "verify": round((verified - loaded) * 1000, 3),
                               "decoder": _clock(verified), "elapsed": _clock(started)},
            }
            if collect_imports:
                started_plt = time.monotonic()
                plt = self._imports(store, pid, mid, state)
                self._check()
                self.snapshot = identity(IMPORT_PROFILE, self.snapshot, plt)
                self.metadata.update(profile=IMPORT_PROFILE, snapshot=self.snapshot, plt=plt)
                self.metadata["timings_ms"].update(plt=_clock(started_plt), elapsed=_clock(started))
            if wide:
                self.snapshot = prefix + self.snapshot
                self.metadata["snapshot"] = self.snapshot
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self.core = None
        self._stubs.clear()
        if self.stream is not None:
            self.stream.close()
            self.stream = None

    def _cancel(self):
        if self.stopped():
            raise InterruptedError("Range indexing cancelled.")

    def _inventory(self, db, cid):
        # Packed offsets require 8 bytes per start, independent of symbol size.
        if not 0 < self.total <= 1_000_000:
            raise Unavailable("The loader inventory exceeds this index's row limit.")
        query = """SELECT seq,rva,extent,instr(origins,'"ELF .eh_frame_hdr"')>0
                   FROM catalog_starts WHERE cid=? ORDER BY seq"""
        for seq, rva, size, frame in db.execute(query, (cid,)):
            if seq % 512 == 1:
                self._cancel()
            offset = int(rva, 16)
            if (seq != len(self.starts) + 1 or seq > self.total or not 0 <= offset < (1 << 64) - self.base
                    or self.starts and offset <= self.starts[-1]):
                raise Unavailable("An indexed loader page is incomplete or out of order.")
            self.starts.append(offset)
            self.sizes.append(size or 0)
            self.frames.append(frame)
        if len(self.starts) != self.total or not any(self.frames):
            raise Unavailable("The loader inventory has no complete set of ELF unwind starts.")

    def _open(self, path, module):
        self._cancel()
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
        self.path = path
        self.stream = os.fdopen(os.open(path, flags), "rb")
        self.initial = os.fstat(self.stream.fileno())
        if not stat.S_ISREG(self.initial.st_mode) or self.initial.st_size != module["size"]:
            raise Unavailable("The staged file is unavailable.")
        digest = hashlib.sha256()
        remaining = self.initial.st_size
        while remaining:
            self._cancel()
            block = self.stream.read(min(1 << 20, remaining))
            if not block:
                raise Unavailable("The staged file is incomplete.")
            digest.update(block)
            remaining -= len(block)
        self._check()
        if digest.hexdigest() != module["sha256"]:
            raise Unavailable("The staged file differs from the observed catalog.")
        probe = _File(self.stream, set(), self.stopped)
        try:
            _, self.loads = unwind._segments(probe, self.base + self.starts[0], self.base, self.arm)
        except _Invalid as exc:
            raise Unavailable("No supported ELF64 unwind header in this module.") from exc

    def _check(self):
        self._cancel()
        if self.stream is None:
            raise Unavailable("The reader is closed.")
        current = self.path.lstat()
        if (not os.path.samestat(self.initial, current) or self.initial.st_size != current.st_size
                or self.initial.st_ctime_ns != current.st_ctime_ns or self.initial.st_mtime_ns != current.st_mtime_ns):
            raise Unavailable("The staged file changed during observation.")

    def _imports(self, store, pid, mid, state):
        """Use only this module's checked file and committed loader declarations."""
        from . import deep_catalog as catalog
        from .deep_engine_plt import Imports
        digest = hashlib.sha256()
        omitted = 0
        truncated = False

        def report(reason):
            status = "unavailable" if not self._stubs else "partial" if reason else "available"
            return {"status": status, "reason": reason, "stubs": len(self._stubs), "omitted": omitted,
                    "digest": digest.hexdigest(), "partial": True,
                    "per_range_limit": _WIDE_STEPS if self.stream_calls else _IMPORTS_PER_RANGE,
                    "truncated": truncated}

        if self.arm:
            return report("unsupported-architecture")
        self._cancel()
        declarations = Imports()
        file = _File(self.stream, set(), self.stopped)
        declarations.read(file, self.base)
        if declarations.reason or file.issues:
            return report("unavailable-plt")
        if not declarations.stubs:
            return report("no-verified-plt")
        budget = _TABLE_BYTES
        with store.db() as db:
            db.execute("BEGIN")
            catalog._member(db, pid, mid)
            current = catalog._state(db, mid)
            if current is None or any(current[k] != state[k] for k in ("cid", "snapshot", "status")):
                raise Unavailable("The declaration snapshot changed.")
            for index, (target, stub) in enumerate(sorted(declarations.stubs.items())):
                if index % 64 == 0:
                    self._cancel()
                records = db.execute("""SELECT
                    CASE WHEN length(CAST(library AS BLOB))<=512 THEN library END,
                    CASE WHEN length(CAST(version AS BLOB))<=512 THEN version END FROM catalog_symbols
                    WHERE cid=? AND kind='imports' AND symbol=? AND origin='ELF .dynsym' LIMIT 2""",
                                     (state["cid"], stub["symbol"])).fetchall()
                if len(records) != 1:
                    omitted += 1
                    continue
                library, version = records[0]
                # Keep each name intact or omit the entire association. A
                # shortened symbol could falsely match a different export.
                if any(name is None or len(name.encode()) > 512 or name and not name.isprintable()
                       for name in (stub["symbol"], library, version)):
                    truncated = True
                    omitted += 1
                    continue
                value = dict(stub, library=library, version=version)
                encoded = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
                if len(encoded) > min(_STUB_BYTES, budget):
                    truncated = True
                    omitted += 1
                    continue
                self._stubs[target] = value
                budget -= len(encoded)
                digest.update(encoded)
        return report("import-evidence-limit" if truncated else "ambiguous-or-missing-import" if omitted else "")

    def summary(self):
        result = dict(self.metadata, timings_ms=dict(self.metadata["timings_ms"]))
        if self.collect_imports:
            result["plt"] = dict(self.metadata["plt"])
        return result

    def batches(self, after=0, limit=128):
        """Consume each optional continuation before advancing or closing the reader.

        A batch and its continuation share one checkpoint. Resume only from a
        matching snapshot after committing the entire batch.
        """
        if (type(after) is not int or not 0 <= after <= self.total
                or type(limit) is not int or not 1 <= limit <= _MAX_ROWS):
            raise ValueError("Choose a committed sequence and a page of 1 to 512 declarations.")
        self._check()
        while after < self.total:
            self._check()
            began = time.monotonic()
            reader = _File(self.stream, set(), self.stopped)
            try:
                frames = unwind.Frames(reader, self.base, self.arm)
            except _Invalid as exc:
                if str(exc) == "loader-metadata-budget":
                    raise Unavailable("Unwind metadata budget exhausted.") from exc
                frames = None
            items, edges, imports = [], [], []
            self._continuation = None
            omitted = 0
            first = after + 1
            for index in range(after, min(self.total, after + limit)):
                self._cancel()
                item, observations, additional, skipped = self._range(reader, frames, index)
                items.append(item)
                edges.extend(observations)
                imports.extend(additional)
                omitted += skipped
                after += 1
                if (self._continuation or len(edges) >= _BATCH_EDGES or len(imports) >= _IMPORT_BATCH
                        or time.monotonic() - began >= 1.5):
                    break
            self._check()
            result = {"snapshot": self.snapshot, "first": first, "last": after,
                      "next": after if after < self.total else None, "items": items, "edges": edges,
                      "partial": True, "timings_ms": {"read": _clock(began)}}
            if self.collect_imports:
                result.update(imports=imports, imports_omitted=omitted,
                              imports_reason="import-site-limit" if omitted else "")
            if self._continuation:
                result["continuation"] = self._continuation
            yield result

    def _range(self, reader, frames, index):
        start = self.starts[index]
        address = self.base + start
        row = {"seq": index + 1, "rva": hex(start), "end": None, "size": None, "partial": True,
               "decoded_bytes": 0, "instructions": 0, "matched": 0, "computed": 0, "unknown": 0,
               "status": "skipped", "reason": "", "origin": "ELF .eh_frame_hdr" if self.frames[index] else "ELF"}
        if not self.frames[index]:
            row["reason"] = "declaration-only"
        elif self.sizes[index] < 0:
            row["reason"] = "conflicting-size"
        elif self.arm and address % 4:
            row["reason"] = "unaligned-arm64"
        elif frames is None:
            row["reason"] = "unsupported-frame"
        else:
            try:
                extent = frames.extent(address)
                offset, _ = unwind._segment(self.loads, address, extent["size"], code=True)
                ceiling = _WIDE_BYTES if self.wide else _MAX_BYTES
                length = min(ceiling, self.sizes[index] or ceiling, extent["size"])
                if index + 1 < self.total:
                    length = min(length, self.starts[index + 1] - start)
                row.update(end=extent["end"], size=extent["size"], origin=extent["origin"],
                           cie_rva=extent["cie_rva"], fde_rva=extent["fde_rva"])
                if length <= _MAX_BYTES:
                    data = reader.read(offset, length)
                else:
                    data = bytearray()
                    while len(data) < length:
                        self._cancel()
                        data.extend(reader.read(offset + len(data), min(_MAX_BYTES, length - len(data))))
                return (row, *self._walk(row, data, address, wide=self.wide))
            except _Invalid as exc:
                if str(exc) == "loader-metadata-budget":
                    raise Unavailable("Unwind metadata budget exhausted.") from exc
                row["reason"] = "unsupported-frame"
        return row, [], [], 0

    def _instructions(self, data, address, cap):
        # Capstone materializes the whole request before the first yield.
        # Decode smaller windows lazily so an early jump or return avoids
        # speculative work. A window boundary is not a new traversal block.
        width = 4 if self.arm else 15
        offset = 0
        while cap and offset < len(data):
            limit = min(_DECODE_WINDOW, cap)
            chunk = data[offset:offset + limit * width]
            seen = 0
            for item in self.core.disasm_lite(chunk, address + offset, limit):
                yield item
                offset += item[1]
                seen += 1
            if seen != limit:
                break
            cap -= seen

    def _more_calls(self, row, data, address, offsets):
        """Expand packed offsets from one saturated frame in the original transaction."""
        from .deep_preview import _direct
        size = 4 if self.arm else 5
        for begin in range(0, len(offsets), _IMPORT_BATCH):
            self._check()
            edges, imports = [], []
            for marker in offsets[begin:begin + _IMPORT_BATCH]:
                at = marker & ~_IMPORTED
                raw = data[at:at + size]
                pc = address + at
                target = _direct(raw, pc, self.arm)
                decoded = next(self.core.disasm_lite(raw, pc, 1), None)
                if target is None or not decoded or decoded[:2] != (pc, size) or decoded[2] not in ("bl", "call"):
                    raise Unavailable("A continued call could not be verified.")
                target -= self.base
                item = dict(source_seq=row["seq"], source=row["rva"], site=hex(pc - self.base),
                            address=hex(pc), bytes=raw.hex(" "), origin=self.origin,
                            text=(decoded[2] + " " + decoded[3]).rstrip())
                if marker & _IMPORTED:
                    imports.append(dict(item, stub=dict(self._stubs[target])))
                else:
                    pos = bisect_left(self.starts, target)
                    if pos == self.total or self.starts[pos] != target:
                        raise Unavailable("A continued target no longer matches the catalog.")
                    edges.append(dict(item, target_seq=pos + 1, target=hex(target), kind="direct"))
            yield edges, imports
        self._check()

    def _walk(self, row, data, address, *, wide=False):
        from .deep_preview import _branch, _direct
        # Only direct transfers within this FDE are traversed. A branch to
        # the interior of another instruction invalidates this range's edges.
        pending, visited, edges = [0], bytearray(len(data)), []
        imports, omitted = [], 0
        # At most two 32-bit offsets per decoded instruction. Keep at most
        # one extended frame in flight, independent of the catalog size.
        extra = array("I") if wide and self.stream_calls else None
        extra_edges = 0
        stubs = self._stubs
        arm, base = self.arm, self.base
        blocks = count = decoded = computed = unknown = 0
        problems = set()
        if len(data) < row["size"]:
            problems.add("clipped-range")
        steps = _WIDE_STEPS if wide else _MAX_STEPS
        block_limit = _WIDE_BLOCKS if wide else _MAX_BLOCKS
        # Finish the original window in its original order. Following a new
        # distant branch immediately could exhaust the page or traversal
        # budget before a previously confirmed call on the other arm.
        near = wide and len(data) > _MAX_BYTES
        deferred = []
        while (pending or deferred) and count < steps and blocks < block_limit:
            self._cancel()
            if not pending:
                pending, deferred, near = deferred, [], False
            at = pending.pop()
            if near and at >= _MAX_BYTES:
                deferred.append(at)
                continue
            if visited[at]:
                if visited[at] == 255:
                    problems.add("overlapping-instructions")
                    break
                continue
            blocks += 1
            cap = min(_BLOCK, steps - count)
            chunk = data[at:at + cap * (4 if arm else 15)]
            before = count
            try:
                for location, size, mnemonic, operands in self._instructions(chunk, address + at, cap):
                    if at >= len(data) or location != address + at or not 0 < size <= 15 or (
                            arm and size != 4) or at + size > len(data) or not mnemonic:
                        problems.add("invalid-boundary")
                        break
                    if visited[at] and visited[at] != 255:
                        break
                    if near and at + size > _MAX_BYTES:
                        deferred.append(at)
                        break
                    if visited[at] or size > 1 and any(visited[at + 1:at + size]):
                        problems.add("overlapping-instructions")
                        break
                    visited[at:at + size] = _BOUNDARIES[size]
                    count += 1
                    decoded += size
                    at += size
                    op = mnemonic.rsplit(" ", 1)[-1]
                    if op in _STOP:
                        break
                    if op in ("call", "bl", "blr"):
                        raw = data[at - size:at]
                        direct = _direct(raw, location, arm)
                        if direct is None:
                            if op == "blr" or not arm and raw[0] == 0xff:
                                computed += 1
                            else:
                                unknown += 1
                            continue
                        target = direct - base
                        if stubs and target in stubs:
                            # This extra observation never promotes a call to an
                            # exact-start edge or reduces the unknown count.
                            text = (mnemonic + " " + operands).rstrip()
                            if len(text.encode()) > 256:
                                omitted += 1
                            elif len(imports) >= _IMPORTS_PER_RANGE:
                                if extra is None:
                                    omitted += 1
                                else:
                                    extra.append(_IMPORTED | (at - size))
                            else:
                                imports.append({"source_seq": row["seq"], "source": row["rva"],
                                                "site": hex(location - base), "address": hex(location),
                                                "bytes": raw.hex(" "), "text": text, "origin": self.origin,
                                                "stub": dict(stubs[target])})
                        pos = bisect_left(self.starts, target)
                        if pos == self.total or self.starts[pos] != target:
                            unknown += 1
                            continue
                        if len(edges) >= _MAX_STEPS:
                            if extra is None:
                                problems.add("direct-call-limit")
                            else:
                                extra.append(at - size)
                                extra_edges += 1
                            continue
                        edges.append({"source_seq": row["seq"], "target_seq": pos + 1,
                                      "source": row["rva"], "site": hex(location - base),
                                      "address": hex(location), "target": hex(target),
                                      "bytes": raw.hex(" "), "text": (mnemonic + " " + operands).rstrip(),
                                      "kind": "direct", "origin": self.origin})
                        continue
                    branch = ((op in _BRANCH or op.startswith("b.")) if arm else op.startswith(("j", "loop")))
                    if branch:
                        target = _branch(data[at - size:at], op, location, arm)
                        if target is None:
                            problems.add("indirect-or-unsupported-branch")
                        elif not address <= target < address + len(data):
                            problems.add("out-of-range-branch")
                        else:
                            pending.append(target - address)
                        if op in ("jmp", "ljmp", "b", "br"):
                            break
                else:
                    if at < len(data):
                        if count - before == cap:
                            pending.append(at)
                        else:
                            problems.add("unsupported-instruction")
            except (self.decode_error, UnicodeError):
                problems.add("decoder-error")
                break
            if "overlapping-instructions" in problems:
                break
        if (pending or deferred) and (count >= steps or blocks >= block_limit):
            problems.add("traversal-limit")
        if "overlapping-instructions" in problems or "invalid-boundary" in problems:
            edges.clear()
            imports.clear()
            omitted = 0
            extra_edges = 0
        elif extra:
            self._continuation = self._more_calls(row, data, address, extra)
            row["continued"] = len(extra)
        if decoded < row["size"] and not problems:
            problems.add("unvisited-bytes")
        row.update(decoded_bytes=decoded, instructions=count, matched=len(edges) + extra_edges, computed=computed,
                   unknown=unknown, status="partial" if problems else "observed", reason=",".join(sorted(problems)))
        edges.sort(key=lambda edge: int(edge["site"], 16))
        if imports:
            imports.sort(key=lambda edge: int(edge["site"], 16))
        return edges, imports, omitted
