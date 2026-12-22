# SPDX-License-Identifier: MIT
"""Stream an optional, independent static index of ELF unwind ranges.

The public cursor is the last committed catalog sequence. Each batch describes
all considered declarations and only the direct calls landing on another exact
catalog entry of this module. A range can be a fragment. These observations
never change an engine function, body, reference, score or project status.
"""
from __future__ import annotations

from array import array
from bisect import bisect_left
import hashlib
from importlib.metadata import PackageNotFoundError, version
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
_MAX_BYTES = 16 << 10
_MAX_STEPS = 2048
_MAX_BLOCKS = 256
_BLOCK = 128
_BATCH_EDGES = 1024
_MAX_ROWS = 512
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

    def __init__(self, store, pid, mid, cancelled=None):
        from . import deep_catalog as catalog
        from .deep_index import identity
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
            self.metadata = {
                "module": mid, "sha256": module["sha256"], "catalog": meta["snapshot"],
                "snapshot": self.snapshot, "profile": RANGE_PROFILE, "engine_profile": module["profile"],
                "format": "ELF", "architecture": module["architecture"], "imagebase": meta["imagebase"],
                "origin": self.origin, "decoder_api": api, "total": self.total, "partial": True,
                "timings_ms": {"catalog": round((loaded - started) * 1000, 3),
                               "verify": round((verified - loaded) * 1000, 3),
                               "decoder": _clock(verified), "elapsed": _clock(started)},
            }
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self.core = None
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

    def summary(self):
        return dict(self.metadata, timings_ms=dict(self.metadata["timings_ms"]))

    def batches(self, after=0, limit=128):
        """Yield complete, bounded batches. Resume only from a matching snapshot."""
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
            items, edges = [], []
            first = after + 1
            for index in range(after, min(self.total, after + limit)):
                self._cancel()
                item, observations = self._range(reader, frames, index)
                items.append(item)
                edges.extend(observations)
                after += 1
                if len(edges) >= _BATCH_EDGES or time.monotonic() - began >= 1.5:
                    break
            self._check()
            yield {"snapshot": self.snapshot, "first": first, "last": after,
                   "next": after if after < self.total else None, "items": items, "edges": edges,
                   "partial": True, "timings_ms": {"read": _clock(began)}}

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
                length = min(_MAX_BYTES, self.sizes[index] or _MAX_BYTES, extent["size"])
                if index + 1 < self.total:
                    length = min(length, self.starts[index + 1] - start)
                row.update(end=extent["end"], size=extent["size"], origin=extent["origin"],
                           cie_rva=extent["cie_rva"], fde_rva=extent["fde_rva"])
                return row, self._walk(row, reader.read(offset, length), address)
            except _Invalid as exc:
                if str(exc) == "loader-metadata-budget":
                    raise Unavailable("Unwind metadata budget exhausted.") from exc
                row["reason"] = "unsupported-frame"
        return row, []

    def _walk(self, row, data, address):
        from .deep_preview import _branch, _direct
        # Only direct transfers within this FDE are traversed. A branch to
        # the interior of another instruction invalidates this range's edges.
        pending, visited, edges = [0], bytearray(len(data)), []
        arm, base = self.arm, self.base
        blocks = count = decoded = computed = unknown = 0
        problems = set()
        if len(data) < row["size"]:
            problems.add("clipped-range")
        while pending and count < _MAX_STEPS and blocks < _MAX_BLOCKS:
            self._cancel()
            at = pending.pop()
            if visited[at]:
                if visited[at] == 255:
                    problems.add("overlapping-instructions")
                    break
                continue
            blocks += 1
            cap = min(_BLOCK, _MAX_STEPS - count)
            chunk = data[at:at + cap * (4 if arm else 15)]
            before = count
            try:
                for location, size, mnemonic, operands in self.core.disasm_lite(chunk, address + at, cap):
                    if at >= len(data) or location != address + at or not 0 < size <= 15 or (
                            arm and size != 4) or at + size > len(data) or not mnemonic:
                        problems.add("invalid-boundary")
                        break
                    if visited[at] and visited[at] != 255:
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
                        pos = bisect_left(self.starts, target)
                        if pos == self.total or self.starts[pos] != target:
                            unknown += 1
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
        if pending and (count >= _MAX_STEPS or blocks >= _MAX_BLOCKS):
            problems.add("traversal-limit")
        if "overlapping-instructions" in problems or "invalid-boundary" in problems:
            edges.clear()
        if decoded < row["size"] and not problems:
            problems.add("unvisited-bytes")
        row.update(decoded_bytes=decoded, instructions=count, matched=len(edges), computed=computed,
                   unknown=unknown, status="partial" if problems else "observed", reason=",".join(sorted(problems)))
        edges.sort(key=lambda edge: int(edge["site"], 16))
        return edges
