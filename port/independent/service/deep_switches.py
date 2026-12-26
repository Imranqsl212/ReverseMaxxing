# SPDX-License-Identifier: MIT
"""Local alternatives for a bounded AMD64 menu dispatch in an ELF preview.

Accept one contiguous unsigned guard, a zero-extending index copy, a
sign-extended relative entry and the jump through that result. Read at most
64 entries from an unambiguous read-only segment. These observations never
establish execution, exhaustive destinations, an enum or a function body.
"""
from __future__ import annotations

import re
import struct

from .deep_addresses import segments

# The prefix, ModR/M and SIB constraints exclude other operand sizes, memory
# compares, address overrides, scale changes and stack-relative addressing.
_PATTERN = re.compile(
    rb"(?P<compare>\x41?(?:\x83[\xf8-\xff][\x01-\x3f]|\x81[\xf8-\xff][\x01-\x3f]\x00\x00\x00))"
    rb"(?P<above>\x77.|\x0f\x87.{4})"
    rb"(?P<base>[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d].{4})"
    rb"(?P<copy>[\x40\x41\x44\x45]?[\x89\x8b][\xc0-\xff])"
    rb"(?P<load>[\x48-\x4f]\x63[\x04\x0c\x14\x1c\x24\x2c\x34\x3c][\x80-\xbf])"
    rb"(?P<add>[\x48\x49\x4c\x4d][\x01\x03][\xc0-\xff])"
    rb"(?P<jump>\x3e?\x41?\xff[\xe0-\xe7])", re.DOTALL)
_REG32 = ("eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi") + tuple(f"r{i}d" for i in range(8,16))


def _pair(code):
    rex = code[0] if len(code) == 3 else 0
    reg = (code[-1] >> 3) & 7 | ((rex & 4) << 1)
    rm = code[-1] & 7 | ((rex & 1) << 3)
    return (reg, rm) if code[-2] in (0x89, 0x01) else (rm, reg)


def _operands(m):
    guard = m["compare"]
    ext = int(guard[0] == 0x41)
    checked = guard[ext+1] & 7 | ext << 3
    maximum = guard[ext+2]
    base = (m["base"][2] >> 3) & 7 | ((m["base"][0] & 4) << 1)
    source, index = _pair(m["copy"])
    if source != checked or base in (checked, index) or 4 in (checked, base, index):
        return None
    rex, _, mode, sib = m["load"]
    out = (mode >> 3) & 7 | ((rex & 4) << 1)
    ix = (sib >> 3) & 7 | ((rex & 2) << 2)
    register = sib & 7 | ((rex & 1) << 3)
    if sib & 7 == 5 or register != base or ix != index or out != index or _pair(m["add"]) != (base, index):
        return None
    jump = m["jump"].removeprefix(b"\x3e")
    if (jump[-1] & 7 | (8 if jump[0] == 0x41 else 0)) != index:
        return None
    return checked, maximum, index != checked


def _readonly(segments_, location, length):
    zones = [r for r in segments_ if r[2] < location+length and location < r[2]+r[4]]
    if len(zones) != 1:
        return None
    flags, start, va, stored, _ = zones[0]
    pos = start + location-va
    if flags != 4 or not (va <= location and location+length <= va+stored):
        return None
    # Ignore multiply mapped file bytes, even at a different virtual address.
    owners = [r for r in segments_ if r[1] < pos+length and pos < r[1]+r[3]]
    return pos if len(owners) == 1 else None


def tables(file, data, address, base):
    """Collect possibilities only. The decoder must still visit the entire sequence."""
    result = {}
    areas = None
    for n, m in enumerate(_PATTERN.finditer(data)):
        if n >= 32 or len(result) >= 4:
            break
        args = _operands(m)
        if not args:
            continue
        reg, maximum, preserved = args
        default = address + m.end("above") + int.from_bytes(
            m["above"][1 if len(m["above"]) == 2 else 2:], "little", signed=True)
        table = address+m.end("base")+int.from_bytes(m["base"][-4:], "little", signed=True)
        length = 4*(maximum+1)
        if (table % 4 or table < base or table+length > 1 << 64 or
                not address+m.end() <= default < address+len(data)):
            continue
        if areas is None:
            areas = segments(file)
        pos = _readonly(areas, table, length)
        if pos is None:
            continue
        values = struct.unpack("<"+"i"*(maximum+1), file.read(pos, length))
        if any(not address+m.end() <= table+v < address+len(data) for v in values):
            continue
        starts = {m.start(i): m[i].hex(" ") for i in range(1,8)}
        targets = [table+v-address for v in values]
        row = dict(kind="relative-jump-table", register=_REG32[reg], comparison=hex(address+m.start()-base),
                   selector_preserved=preserved,
                   guard=hex(address+m.start("above")-base), default=hex(default-base), maximum=maximum,
                   site=hex(address+m.start("jump")-base), table=hex(table-base), entry_size=4,
                   origin="AMD64 unsigned guard and read-only ELF signed 32-bit offsets",
                   entries=[dict(value=i, displacement=v, target=hex(table+v-base)) for i,v in enumerate(values)])
        result[m.start("jump")] = (starts, targets, default-address, row)
    return result


def reached(items, at, listing):
    candidate = items.get(at)
    if candidate and all(listing.get(start, {}).get("bytes") == raw for start, raw in candidate[0].items()):
        return candidate
    return None


def refine(groups, instructions):
    """Observe a second equality test at a shared arm, with no intervening clobber."""
    rows = {int(row["rva"], 16): bytes.fromhex(row["bytes"]) for row in instructions}
    for branch in groups:
        if not branch["selector_preserved"]:
            continue
        register = _REG32.index(branch["register"])
        for item in branch["entries"]:
            comparison = int(item["target"], 16)
            raw = rows.get(comparison, b"")
            # Allow at most one independent register copy before cmp.
            if re.fullmatch(rb"[\x40\x41\x44\x45\x48\x49\x4c\x4d]?[\x89\x8b][\xc0-\xff]", raw):
                if _pair(raw)[1] == register:
                    continue
                comparison += len(raw)
                raw = rows.get(comparison, b"")
            prefix = (b"\x41" if register > 7 else b"") + bytes((0x83, 0xf8+(register & 7)))
            if len(raw) != len(prefix)+1 or not raw.startswith(prefix) or raw[-1] > 127:
                continue
            site = comparison + len(raw)
            jump = rows.get(site, b"")
            if len(jump) == 2 and jump[0] in (0x74, 0x75):
                op, displacement = jump[0], jump[1:]
            elif len(jump) == 6 and jump[:2] in (b"\x0f\x84", b"\x0f\x85"):
                op, displacement = jump[1], jump[2:]
            else:
                continue
            following = site+len(jump)
            destination = following+int.from_bytes(displacement, "little", signed=True)
            if following not in rows or destination not in rows or following == destination:
                continue
            taken = (item["value"] == raw[-1]) == (op in (0x74, 0x84))
            item["refinement"] = dict(comparison=hex(comparison), value=raw[-1], site=hex(site),
                                      taken=taken, target=hex(destination if taken else following))
