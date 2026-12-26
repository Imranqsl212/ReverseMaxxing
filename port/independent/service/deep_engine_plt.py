# SPDX-License-Identifier: MIT
"""Optional ELF import evidence for a bounded x86-64 listing.

A PC-relative call names a file-backed PLT entry. Its RIP-relative jump
selects a slot with one JUMP_SLOT relocation and an undefined dynamic symbol.
The project catalog separately determines supplier certainty. No observed
symbol or instruction establishes that a particular library ran.
"""
from __future__ import annotations

from collections import namedtuple
import json
import sqlite3

from .deep_engine_symbols import _Invalid


_Section = namedtuple("_Section", "name kind flags address offset size link info align step")
_MAX_STUBS = 4096
_MAX_SITES = 256
_MAX_SYMBOLS = 128
_BYTE_LIMIT = 256 << 10
_UNAVAILABLE = "Some ELF import declarations could not be checked."
_LIMITED = "The local import evidence limit was reached."


def _require(value):
    if not value:
        raise _Invalid("elf-import-layout")


def _header(file, base):
    _require(file.read(0, 6) == b"\x7fELF\x02\x01" and file.number("H", 18) == 62)
    programs, sections = file.unpack("QQ", 32)
    width, count, stride, number, names = file.unpack("5H", 54)
    if not sections or not names or not number:
        return {}, {}
    _require(56 <= width <= 256 and 0 < count <= 256)
    _require(64 <= stride <= 256 and 0 < number <= 2048 and names < number)
    loads, dynamic = [], None
    for i in range(count):
        kind, flags, offset, va, _, size, memory, _ = file.unpack("II6Q", programs + i * width)
        if kind == 1:
            _require(offset + size <= file.length and size <= memory and va + memory <= 1 << 64)
            loads.append((va, va + size, offset, flags))
        elif kind == 2:
            _require(dynamic is None)
            dynamic = va, offset, size
    if dynamic is None:
        return {}, {}
    _require(0 < len(loads) <= 64 and min(v[0] for v in loads) == base)

    def verify(address, offset, size, permission):
        matches = [mapped + address - lo for lo, hi, mapped, flags in loads
                   if lo <= address < address + size <= hi and flags & permission]
        _require(matches == [offset])

    va, offset, size = dynamic
    _require(size % 16 == 0 and 16 <= size <= 16384)
    verify(va, offset, size, 4)
    tags = {}
    for position in range(offset, offset + size, 16):
        key, value = file.unpack("QQ", position)
        if key == 0:
            break
        if key in (2, 5, 6, 10, 11, 20, 23):
            _require(key not in tags)
            tags[key] = value
    else:
        raise _Invalid("elf-unterminated-dynamic")
    if not tags.get(2) or not tags.get(23):
        return {}, {}
    _require(tags.get(20) == 7 and tags.get(11) == 24)
    headers = [_Section(*file.unpack("IIQQQQIIQQ", sections + i * stride)) for i in range(number)]
    strings = headers[names]
    _require(strings.kind == 3 and strings.offset + strings.size <= file.length)
    selected = {}
    for i, item in enumerate(headers):
        if item.name >= strings.size:
            continue
        key = file.name(strings.offset + item.name, strings.offset + strings.size)
        if key not in (".plt", ".plt.sec", ".got", ".got.plt", ".rela.plt", ".dynsym", ".dynstr"):
            continue
        _require(key not in selected and item.flags & 2)
        permission = 1 if key in (".plt", ".plt.sec") else 2 if key in (".got", ".got.plt") else 4
        verify(item.address, item.offset, item.size, permission)
        selected[key] = i, item
    return selected, tags


def _relocations(file, sections, tags):
    _require(all(key in sections for key in (".rela.plt", ".dynsym", ".dynstr")))
    _, jumps = sections[".rela.plt"]
    index, symbols = sections[".dynsym"]
    names, strings = sections[".dynstr"]
    _require(jumps.kind == 4 and jumps.link == index and jumps.address == tags[23] and jumps.size == tags[2])
    _require(symbols.kind == 11 and symbols.link == names and symbols.address == tags.get(6))
    _require(strings.kind == 3 and strings.address == tags.get(5) and strings.size == tags.get(10))
    _require(jumps.step == symbols.step == 24 and not jumps.size % 24 and not symbols.size % 24)
    _require(jumps.size // 24 <= _MAX_STUBS)
    got = [s for key, (_, s) in sections.items() if key in (".got", ".got.plt") and s.flags & 1 and s.kind == 1]
    slots = {}
    for row in range(0, jumps.size, 24):
        slot, info, addend = file.unpack("QQq", jumps.offset + row)
        if slot in slots:
            slots[slot] = None
            continue
        slots[slot] = None
        if info & 0xffffffff != 7 or addend or slot % 8:
            continue
        if sum(s.address <= slot <= s.address + s.size - 8 for s in got) != 1:
            continue
        number = info >> 32
        if not 0 < number < symbols.size // 24:
            continue
        name, typ, visibility, section = file.unpack("IBBH", symbols.offset + number * 24)
        if section or typ >> 4 not in (1, 2) or typ & 15 not in (0, 2) or visibility & 3:
            continue
        if 0 < name < strings.size:
            value = file.name(strings.offset + name, strings.offset + strings.size)
            if value and len(value) <= 512 and value.isprintable() and "@" not in value:
                slots[slot] = value, number, jumps.address + row
    return slots


def _stubs(file, base):
    sections, tags = _header(file, base)
    if not tags:
        return {}
    relocations = _relocations(file, sections, tags)
    matches = {}
    for key in (".plt", ".plt.sec"):
        if key not in sections:
            continue
        _, block = sections[key]
        _require(block.kind == 1 and block.flags & 4 and block.step in (0, 16))
        _require(block.size % 16 == 0 and block.size // 16 <= _MAX_STUBS + 1 and block.address % 16 == 0)
        for offset in range(16 if key == ".plt" else 0, block.size, 16):
            va = block.address + offset
            raw = file.read(block.offset + offset, 16)
            head = 4 if raw.startswith(b"\xf3\x0f\x1e\xfa") else 0
            if raw[head] == 0xf2:
                head += 1
            if raw[head:head + 2] != b"\xff\x25":
                continue
            slot = va + head + 6 + int.from_bytes(raw[head + 2:head + 6], "little", signed=True)
            binding = relocations.get(slot)
            if not binding:
                continue
            symbol, number, record = binding
            _require(va >= base and slot >= base and record >= base and va - base not in matches)
            matches[va - base] = {
                "symbol": symbol, "symbol_index": number, "thunk": hex(va - base), "slot": hex(slot - base),
                "relocation": hex(record - base), "bytes": raw[:head + 6].hex(" "),
                "origin": "ELF " + key + " + R_X86_64_JUMP_SLOT + .dynsym",
            }
    return matches


class Imports:
    """Short-lived lookup for one checked preview. No state is shared between images."""

    def __init__(self):
        self.stubs = {}
        self.matches = {}
        self.sites = 0
        self.remaining = _BYTE_LIMIT
        self.reason = ""

    def read(self, file, base):
        try:
            self.stubs = _stubs(file, base)
        except _Invalid:
            self.reason = _UNAVAILABLE

    def _provider(self, db, pid, mid, cid, stub):
        from .deep_catalog import providers
        declarations = db.execute("""SELECT library,version FROM catalog_symbols
            WHERE cid=? AND kind='imports' AND symbol=? AND origin='ELF .dynsym' LIMIT 2""",
                                  (cid, stub["symbol"])).fetchall()
        # A duplicated spelling can denote distinct symbol versions. Keep
        # the original call unresolved when this index cannot separate them.
        if len(declarations) != 1:
            self.reason = _UNAVAILABLE
            return None
        library, version = declarations[0]
        provider = providers(db, pid, mid, stub["symbol"], library, version)
        result = dict(stub, library=library, version=version)
        result.update({key: provider[key] for key in ("status", "reason", "target_mid", "target_rva")})
        fields = ("mid", "rva", "library", "version", "symbol", "origin", "known_function")
        result["candidates"] = [{k: row[k] for k in fields} for row in provider["candidates"][:3]]
        result["truncated"] = provider["truncated"] or len(provider["candidates"]) > 3
        return result

    def annotate(self, db, pid, mid, cid, target, edge):
        stub = self.stubs.get(target)
        if not stub:
            return
        if self.sites >= _MAX_SITES or self.remaining <= 0:
            self.reason = _LIMITED
            return
        self.sites += 1
        if target not in self.matches:
            if len(self.matches) >= _MAX_SYMBOLS:
                self.reason = _LIMITED
                return
            try:
                self.matches[target] = self._provider(db, pid, mid, cid, stub)
            except (ValueError, sqlite3.Error):
                self.reason = _UNAVAILABLE
                self.matches[target] = None
        match = self.matches[target]
        if match:
            self.remaining -= len(json.dumps(match).encode())
            if self.remaining < 0:
                self.reason = _LIMITED
                return
            edge["import"] = match
            if edge["kind"] == "unknown":
                edge.update(kind="import", name=stub["symbol"])
