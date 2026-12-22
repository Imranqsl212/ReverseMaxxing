# SPDX-License-Identifier: MIT
"""Verify a label in a candidate table passed with a callback on AMD64.

This is a deliberately narrow observation, not a recovered declaration.
Require a pointer column explicitly relocated by the loader, an exact label
in read-only data, one permutation of small values and a separate count.
Only the requested text leaves the reader. None of this proves invocation.
"""
from __future__ import annotations

import re
import struct

from . import deep_addresses
from .deep_engine_symbols import _Invalid

_MAX_ROWS = 32
_MAX_STEP = 256
_MAX_BYTES = _MAX_ROWS * _MAX_STEP
_TABLE = re.compile(rb"\x48\x8d\x15(.{4})", re.DOTALL)
_COUNT = re.compile(rb"\xb9([\x03-\x20])\0\0\0")
_NAME = re.compile(rb"[A-Za-z][A-Za-z0-9_.:-]{1,95}\0")
_RELRO = 0x6474e552


def _require(condition):
    if not condition:
        raise _Invalid("registration-layout")


def _offset(loads, va, size, flags):
    matches = [(attr, start+va-address) for attr, start, address, stored, length in loads
               if address < va+size and va < address+length]
    if len(matches) != 1 or matches[0][0] != flags:
        return None
    pos = matches[0][1]
    owners = [(start, address, stored) for _, start, address, stored, _ in loads
              if start < pos+size and pos < start+stored]
    if len(owners) != 1:
        return None
    start, address, stored = owners[0]
    if start <= pos and pos+size <= start+stored and va == address+pos-start:
        return pos
    return None


def _layout(file, base):
    _require(file.read(0, 6) == b"\x7fELF\x02\x01" and file.number("H", 18) == 62)
    table = file.number("Q", 32)
    stride, count = file.unpack("HH", 54)
    _require(56 <= stride <= 256 and 0 < count <= 256)
    loads = deep_addresses.segments(file)
    _require(0 < len(loads) <= 64 and min(entry[2] for entry in loads) == base)
    special = {}
    for i in range(count):
        kind, flags, at, va, _, stored, size, _ = file.unpack("II6Q", table+i*stride)
        if kind not in (2, _RELRO):
            continue
        _require(kind not in special and stored <= size and flags & 1 == 0)
        _require(_offset(loads, va, stored, 6) == at)
        special[kind] = (at, va, stored)
    _require(2 in special and _RELRO in special)
    pos, _, size = special[2]
    _require(size % 16 == 0 and 16 <= size <= 16384)
    tags = {}
    for i in range(pos, pos+size, 16):
        key, value = file.unpack("QQ", i)
        if key == 0:
            break
        # Reject secondary encodings such as REL and packed RELR.
        _require(key not in (17, 18, 19, 35, 36, 37))
        if key in (2, 7, 8, 9, 20, 23, 0x6ffffff9):
            _require(key not in tags)
            tags[key] = value
    else:
        raise _Invalid("registration-dynamic")
    _require(tags.get(9) == 24 and 7 in tags and 8 in tags)
    _, lo, stored = special[_RELRO]
    return loads, tags, lo, lo+stored


def _relocations(file, loads, tags, starts):
    # Limit work, including the number of candidate arrays per frame. Inspect
    # the PLT too. Its slots may not alias any part of the accepted table.
    sections = [(tags[7], tags[8], False)]
    if 23 in tags or 2 in tags:
        _require(tags.get(20) == 7 and 2 in tags and 23 in tags)
        sections.append((tags[23], tags[2], True))
    result = {}
    first, last = min(starts), max(starts)+_MAX_BYTES
    _require(tags.get(0x6ffffff9, 0)*24 <= tags[8])
    for addr, size, plt in sections:
        _require(0 < size <= 49152*24 and size % 24 == 0)
        pos = _offset(loads, addr, size, 4)
        _require(pos is not None)
        for offset in range(0, size, 24*1024):
            if file.cancelled and file.cancelled():
                raise InterruptedError("Preview cancelled.")
            data = file.read(pos+offset, min(size-offset, 24*1024))
            for j, (slot, info, addend) in enumerate(struct.iter_unpack("<QQq", data)):
                if not plt and offset//24+j < tags.get(0x6ffffff9, 0):
                    _require(info == 8)
                if not first-8 < slot < last:
                    continue
                if not any(start-8 < slot < start+_MAX_BYTES for start in starts):
                    continue
                _require(len(result) < 8192 and slot % 8 == 0 and slot not in result)
                # The exact R_X86_64_RELATIVE form has a zero symbol index.
                result[slot] = (addend, pos+offset+24*j) if info == 8 and not plt else None
    return result


def _row(file, loads, label, relocs, table, end, step, count, base):
    if table+count*step > end:
        return
    slots = [table+i*step for i in range(count)]
    if not all(relocs.get(at) for at in slots):
        return
    names = [relocs[at][0] for at in slots]
    hits = [i for i, va in enumerate(names) if va in label.positions]
    if len(hits) != 1 or len(set(names)) != count:
        return
    pos = _offset(loads, table, count*step, 6)
    if pos is None:
        return
    raw = file.read(pos, count*step)
    unique = set()
    for i, va in enumerate(names):
        if va < base or struct.unpack_from("<Q", raw, i*step)[0] != va:
            return
        off = _offset(loads, va, 97, 4)
        if off is None or not (match := _NAME.match(file.read(off, 97))):
            return
        unique.add(match[0])
    if len(unique) != count:
        return
    columns = []
    for off in range(8, step, 4):
        if any(slot+(off & ~7) in relocs for slot in slots):
            continue
        values = [struct.unpack_from("<I", raw, i*step+off)[0] for i in range(count)]
        if sorted(values) == list(range(count)):
            columns.append((off, values))
    if len(columns) != 1:
        return
    off, values = columns[0]
    index = hits[0]
    target = names[index]
    return dict(count=count, stride=step, position=index, slot=hex(slots[index]-base), target=hex(target-base),
                offset=off, values=values, value=values[index], relocation_offset=hex(relocs[slots[index]][1]),
                file_offset=hex(label.positions[target]))


def collect(file, prefix, address, base, label):
    """Read optional table bytes before the caller's final file identity check."""
    if label.clipped or not label.positions or not _NAME.fullmatch(label.needle):
        return {}
    candidates = {}
    for match in _TABLE.finditer(prefix):
        dest = address+match.end()+int.from_bytes(match[1], "little", signed=True)
        if dest < base or dest % 8 or dest >= 1 << 64:
            continue
        for count in _COUNT.finditer(prefix, max(0, match.start()-48), match.start()):
            if len(candidates) >= 8:
                return {}
            candidates[hex(address+match.start()-base), hex(address+count.start()-base)] = dest, count[1][0]
    if not candidates:
        return {}
    loads, tags, lo, hi = _layout(file, base)
    work = {pair: (va, n) for pair, (va, n) in candidates.items() if lo <= va and va+16*n <= hi}
    if not work:
        return {}
    relocs = _relocations(file, loads, tags, {va for va, _ in work.values()})
    result = {}
    for key, (va, count) in work.items():
        rows = [_row(file, loads, label, relocs, va, hi, step, count, base)
                for step in range(16, _MAX_STEP+1, 8)]
        found = [item for item in rows if item]
        if len(found) == 1:
            result[key] = (hex(va-base), found[0])
    return result


def observe(result, label, local):
    """Bind the checked data only to instructions actually reached in this listing."""
    if not label or not label.tables or not local:
        return
    rows = result["instructions"]
    sites = {row["rva"]: i for i, row in enumerate(rows)}
    calls = {site: call.get("name") or call["target"] for site, call in local.items()}
    refs = result["references"]
    for (site, count), (rva, data) in label.tables.items():
        if site not in sites or count not in sites or any(item["site"] == site for item in refs):
            continue
        count_via = deep_addresses.transfer(rows, sites[count], "rcx", calls)
        via = deep_addresses.transfer(rows, sites[site], "rdx", calls)
        if not via or not count_via or via["site"] != count_via["site"]:
            continue
        handlers = [ref for ref in refs if ref["kind"] == "code-address" and ref["register"] == "r8"
                    and (ref.get("via") or {}).get("site") == via["site"]]
        if len(handlers) != 1 or len(refs) >= 128:
            continue
        item = rows[sites[site]]
        handler = handlers[0]
        via.update(kind="direct", target=local[via["site"]]["target"])
        record = dict(data, callback_site=handler["site"], callback=handler["rva"], count_site=count)
        refs.append(dict(kind="table-label", label=label.text, via=via, site=site, address=item["address"],
                         bytes=item["bytes"], register="rdx", rva=rva, file_offset=data["file_offset"],
                         record=record, origin="ELF RELRO · R_X86_64_RELATIVE"))
