# SPDX-License-Identifier: MIT
"""Verify one ELF unwind extent selected from a committed loader catalog.

An .eh_frame_hdr entry points to a Frame Description Entry (FDE). Its CIE
specifies how the starting address is encoded. Both structures have to agree
with the exact catalog start. Never use the distance between adjacent entries
as a substitute for a declared extent. No CFI programs are evaluated here.
"""
from __future__ import annotations

from .deep_engine_symbols import _Invalid


_FIXED = {0: 8, 2: 2, 3: 4, 4: 8, 10: 2, 11: 4, 12: 8}
_REASON = "No consistent, supported ELF frame description for this start."


def _require(condition):
    if not condition:
        raise _Invalid(_REASON)


class _Fields:
    """Read small, bounded records. Addresses and file offsets stay separate."""

    def __init__(self, file, va, offset, size):
        self.file = file
        self.va = va
        self.offset = offset
        self.end = offset + size
        self.at = offset

    def take(self, count, *, signed=False):
        _require(self.at + count <= self.end)
        raw = self.file.read(self.at, count)
        self.at += count
        return int.from_bytes(raw, "little", signed=signed)

    def variable(self, signed=False):
        value = 0
        for shift in range(0, 64, 7):
            byte = self.take(1)
            value |= (byte & 127) << shift
            if byte < 128:
                if signed and byte & 64:
                    value -= 1 << (shift + 7)
                _require(-(1 << 63) <= value < 1 << (63 if signed else 64))
                return value
        raise _Invalid(_REASON)

    def encoded(self, encoding, *, header=False):
        form = encoding & 15
        mode = encoding & 0xf0
        _require(mode in (0, 0x10) or (header and mode == 0x30))
        base = self.va + self.at - self.offset if mode == 0x10 else self.va if mode == 0x30 else 0
        if form in (1, 9):
            return base + self.variable(form == 9)
        _require(form in _FIXED)
        return base + self.take(_FIXED[form], signed=form >= 10)


def _segments(file, address, base, arm):
    _require(file.read(0, 6) == b"\x7fELF\x02\x01" and file.number("H", 16) in (2, 3))
    _require(file.number("H", 18) == (183 if arm else 62))
    table = file.number("Q", 32)
    stride, count = file.unpack("HH", 54)
    _require(stride >= 56 and 0 < count <= 4096 and table + stride * count <= file.length)
    loads = []
    header = None
    for index in range(count):
        kind, flags, offset, va, _, size, memory, _ = file.unpack("II6Q", table + stride * index)
        if kind == 1:
            _require(size <= memory and offset + size <= file.length and va + memory <= 1 << 64)
            loads.append((va, offset, size, flags))
        elif kind == 0x6474e550:
            _require(header is None and offset + size <= file.length)
            header = _Fields(file, va, offset, size)
    _require(header is not None and loads and min(x[0] for x in loads) == base)
    _require(base <= address < 1 << 64)
    return header, loads


def _segment(loads, address, size, *, code=False):
    rows = [(offset + address - va, stored - (address - va)) for va, offset, stored, flags in loads
            if va <= address < va + stored and (not code or flags & 1)]
    _require(len(rows) == 1 and rows[0][1] >= size)
    return rows[0]


def _record(file, loads, va):
    offset, available = _segment(loads, va, 4)
    record = _Fields(file, va, offset, available)
    length = record.take(4)
    width = 4
    if length == 0xffffffff:
        width = 8
        length = record.take(8)
    _require(width < length <= 65536 and record.at + length <= record.end)
    record.end = record.at + length
    return record, width


def _common(file, loads, va, frame):
    cie, width = _record(file, loads, va)
    _require(cie.take(width) == 0 and va + cie.end - cie.offset <= frame)
    version = cie.take(1)
    _require(version in (1, 3, 4))
    augmentation = ""
    while code := cie.take(1):
        _require(len(augmentation) < 16)
        augmentation += chr(code)
    if version == 4:
        _require(cie.take(1) == 8 and cie.take(1) == 0)
    _require(cie.variable() > 0)  # Code alignment
    cie.variable(True)  # Signed data alignment
    if version == 1:
        cie.take(1)
    else:
        cie.variable()
    if not augmentation:
        return 0, False
    _require(augmentation.startswith("z") and len(set(augmentation)) == len(augmentation))
    length = cie.variable()
    end = cie.at + length
    _require(end <= cie.end)
    encoding = 0
    for field in augmentation[1:]:
        if field == "R":
            encoding = cie.take(1)
        elif field == "L":
            cie.take(1)
        elif field == "P":
            # Skip the encoded personality pointer, without dereferencing it.
            personality = cie.take(1)
            cie.encoded(personality & 127)
        elif field != "S":
            raise _Invalid(_REASON)
    _require(cie.at == end)
    return encoding, True


class Frames:
    """Bounded frame lookups within one verified file and one batch."""

    def __init__(self, file, base, arm):
        self.file = file
        self.base = base
        self.header, self.loads = _segments(file, base, base, arm)
        header = self.header
        mapped, _ = _segment(self.loads, header.va, header.end - header.offset)
        _require(mapped == header.offset and header.take(1) == 1)
        pointer, number, self.encoding = (header.take(1) for _ in range(3))
        _require(number & 0xf0 == 0 and self.encoding & 15 in _FIXED)
        self.section = header.encoded(pointer, header=True)
        self.count = header.encoded(number)
        self.table = header.at
        self.stride = _FIXED[self.encoding & 15] * 2
        _require(0 < self.count <= 1_000_000 and self.table + self.count * self.stride <= header.end)
        self.following = None
        self.common = {}

    def _row(self, index):
        header = self.header
        header.at = self.table + index * self.stride
        return header.encoded(self.encoding, header=True), header.encoded(self.encoding, header=True)

    def _lookup(self, address):
        # The previous lookup already verified the lower neighbor of the
        # following row. Random seeks and gaps still use a lower-bound search.
        cached = self.following
        self.following = None
        if cached and cached[1] == address:
            lo, start, frame = cached
        else:
            lo, hi = 0, self.count
            while lo < hi:
                mid = (lo + hi) // 2
                if self._row(mid)[0] < address:
                    lo = mid + 1
                else:
                    hi = mid
            _require(lo < self.count)
            start, frame = self._row(lo)
            _require(lo == 0 or self._row(lo - 1)[0] < address)
        _require(start == address and self.section < frame)
        if lo + 1 < self.count:
            following, pointer = self._row(lo + 1)
            _require(following > address)
            self.following = (lo + 1, following, pointer)
        return frame

    def _encoding(self, cie, frame):
        # A CIE must end before its referring FDE. A previous check for a
        # later frame alone cannot establish that condition for an earlier one.
        known = self.common.get(cie)
        if known is not None and known[0] <= frame:
            return known[1]
        encoding = _common(self.file, self.loads, cie, frame)
        if known is not None or len(self.common) < 128:
            self.common[cie] = frame, encoding
        return encoding

    def extent(self, address):
        """Check the individual FDE even when its CIE was seen earlier."""
        _require(self.base <= address < 1 << 64)
        frame = self._lookup(address)
        fde, width = _record(self.file, self.loads, frame)
        cie = frame + fde.at - fde.offset - fde.take(width)
        _require(self.section <= cie < frame)
        encoding, augmented = self._encoding(cie, frame)
        _require(fde.encoded(encoding) == address)
        size = fde.encoded(encoding & 15)
        _require(0 < size <= (1 << 64) - address)
        if augmented:
            extra = fde.variable()
            _require(fde.at + extra <= fde.end)
        _segment(self.loads, address, size, code=True)
        rva = address - self.base
        return {"origin": "ELF .eh_frame_hdr + .eh_frame CIE/FDE", "rva": hex(rva),
                "end": hex(rva + size), "size": size, "complete": False,
                "cie_rva": hex(cie - self.base), "fde_rva": hex(frame - self.base)}


def extent(file, address, base, arm):
    """Return one exact declared range with an exclusive RVA end."""
    return Frames(file, base, arm).extent(address)
