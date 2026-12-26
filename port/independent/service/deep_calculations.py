# SPDX-License-Identifier: MIT
"""Instruction-level evidence for a bounded family of scalar graphics calculations.

Read a binary32 literal from an unambiguous ELF load range, observe a stack
input and a truncating conversion on a single fall-through path. No execution,
type correction, argument-name guess or claim about a previous run.
"""
from __future__ import annotations

from collections import deque
import math
import struct

from .deep_addresses import segments, transfer

_LOAD = b"\xf3\x0f\x10"
_SLOTS = {7: ("edi", 1), 6: ("esi", 2), 2: ("edx", 3), 1: ("ecx", 4)}
_POINTERS = {7: "rdi", 6: "rsi", 2: "rdx", 1: "rcx"}


def _load(raw, va):
    if len(raw) == 8 and raw[:3] == _LOAD and raw[3] & 0xc7 == 5:
        return (raw[3] >> 3) & 7, va + 8 + int.from_bytes(raw[4:], "little", signed=True)
    return None


def constants(file, data, address):
    """Read at most 64 fixed-size operands, never emit unverified matches."""
    result = {}
    start = seen = 0
    mapping = None
    while seen < 64 and (at := data.find(_LOAD, start)) >= 0:
        start = at + 1
        match = _load(data[at:at+8], address + at)
        if not match:
            continue
        seen += 1
        _, va = match
        if mapping is None:
            mapping = segments(file)
        candidates = [r for r in mapping if r[2] < va + 4 and va < r[2] + r[4]]
        if len(candidates) == 1:
            flags, offset, lo, stored, _ = candidates[0]
            if flags == 4 and lo <= va and va + 4 <= lo + stored:
                result[va] = file.read(offset + va - lo, 4)
    return result


def _stack(raw, prefix):
    """A [rsp + disp] operand only, with neither index nor alternate base."""
    i = len(prefix)
    if not raw.startswith(prefix) or len(raw) < i + 2 or raw[i] & 7 != 4 or raw[i+1] != 0x24:
        return None
    mode = raw[i] >> 6
    if mode == 3 or len(raw) != i + 2 + (0, 1, 4)[mode]:
        return None
    return (raw[i] >> 3) & 7, int.from_bytes(raw[i+2:], "little", signed=True)


def _pointer(raw):
    if len(raw) == 3 and raw[:2] == b"\x48\x89" and raw[2] & 0xf8 == 0xe0:
        return raw[2] & 7, 0
    return _stack(raw, b"\x48\x8d")


def _trail(rows, raw, positions, first, final, calls):
    """One possible forward path preserving RSP, assuming normal call/return.

    A call can modify the pointed-to value. The trail is only a reference to
    the same stack position. Do not merge values across calls or branches.
    """
    queue = deque([(first, [], [])])
    seen = set()
    while queue and len(seen) < 48:
        index, branches, passed = queue.popleft()
        if index == final:
            return branches, passed
        if index in seen or not first <= index < final:
            continue
        seen.add(index)
        row, code = rows[index], raw[index]
        site = row["rva"]
        va = int(row["address"], 16)
        end = va + len(code)
        if site in calls and len(code) == 5 and code[0] == 0xe8:
            passed = passed + [site]
        elif ((len(code) == 2 and (0x70 <= code[0] <= 0x7f or code[0] == 0xeb))
              or (len(code) == 6 and code[0] == 0x0f and 0x80 <= code[1] <= 0x8f)
              or (len(code) == 5 and code[0] == 0xe9)):
            target = end + int.from_bytes(code[1:] if len(code) != 6 else code[2:], "little", signed=True)
            branches = branches + [site]
            if target in positions and target >= end:
                queue.append((positions[target], branches, passed))
            if code[0] in (0xeb, 0xe9):
                continue
        elif row["mnemonic"] in {"cmp", "test", "nop", "movss", "pxor", "cvtsi2ss", "mulss"}:
            pass
        elif _move(code) is None and _truncated(code) is None:
            continue
        if end in positions:
            queue.append((positions[end], branches, passed))
    return None


def _move(raw):
    # Simple register moves/clears, excluding any write to the stack pointer.
    code = raw[1:] if raw[:1] in (b"\x48", b"\x4c") else raw
    if len(code) == 2 and code[0] in (0x89, 0x31) and code[1] >= 0xc0 and code[1] & 7 != 4:
        return code[1] & 7
    if len(raw) == 5 and 0xb8 <= raw[0] <= 0xbf and raw[0] != 0xbc:
        return raw[0] & 7
    return None


def _truncated(raw):
    if len(raw) == 4 and raw[:3] == b"\xf3\x0f\x2c" and raw[3] >= 0xc0 and (raw[3] >> 3) & 7 in _SLOTS:
        return (raw[3] >> 3) & 7, raw[3] & 7
    return None


def _earlier(rows, raw, positions, index, offset, calls):
    candidates = []
    for i in range(max(0, index - 48), index):
        pair = _pointer(raw[i])
        if not pair or pair[1] != offset or pair[0] not in _POINTERS:
            continue
        via = transfer(rows, i, _POINTERS[pair[0]], calls, preserve_stack=True)
        if not via:
            continue
        call = next(j for j in range(i, i+10) if rows[j]["rva"] == via["site"])
        if call >= index:
            continue
        trail = _trail(rows, raw, positions, call, index, calls)
        if trail:
            branches, visited = trail
            candidates.append(dict(via, pointer=rows[i]["rva"], branches=branches, calls=visited[1:]))
    return candidates[0] if len(candidates) == 1 else None


def _chain(rows, raw, start, source, calls):
    """Trace ≤16 adjacent instructions to a named call. Stop on an unmodelled effect."""
    converted, products, slots = {}, {}, {}
    for index in range(start + 1, min(len(rows), start + 17)):
        if int(rows[index]["address"], 16) != int(rows[index-1]["address"], 16) + len(raw[index-1]):
            break
        code = raw[index]
        if len(code) == 5 and code[0] == 0xe8:
            site = rows[index]["rva"]
            if site in calls:
                for reg, values in slots.items():
                    name, slot = _SLOTS[reg]
                    yield name, values, dict(site=site, symbol=calls[site], slot=slot)
            break
        moved = _move(code)
        if moved is not None:
            slots.pop(moved, None)
            continue
        if (len(code) == 4 and code[:3] == b"\x66\x0f\xef" and code[3] >= 0xc0
                and ((code[3] >> 3) & 7) == code[3] & 7):
            dest = code[3] & 7
            if dest == source:
                break
            converted.pop(dest, None)
            products.pop(dest, None)
            continue
        candidate = _stack(code, b"\xf3\x0f\x2a")
        if candidate:
            reg, disp = candidate
            if reg == source or not 0 <= disp <= 4096:
                break
            converted[reg] = (index, disp)
            products.pop(reg, None)
            continue
        if len(code) == 4 and code[:3] == b"\xf3\x0f\x59" and code[3] >= 0xc0 and code[3] & 7 == source:
            reg = (code[3] >> 3) & 7
            if reg not in converted:
                break
            products[reg] = (*converted.pop(reg), index)
            continue
        trunc = _truncated(code)
        if not trunc or trunc[1] not in products:
            break
        slots[trunc[0]] = (*products[trunc[1]], index)


def observe(result, values, stopped):
    if not values:
        return
    rows = result["instructions"]
    raw = [bytes.fromhex(i["bytes"]) for i in rows]
    positions = {int(row["address"], 16): i for i, row in enumerate(rows)}
    base = int(result["imagebase"], 16)
    calls = {edge["site"]: edge["import"]["symbol"] for edge in result["edges"]
             if edge.get("import", {}).get("symbol")}
    for index, code in enumerate(raw):
        if index % 64 == 0 and stopped():
            raise InterruptedError("Preview cancelled.")
        load = _load(code, int(rows[index]["address"], 16))
        if not load or load[1] < base or load[1] not in values:
            continue
        reg, address = load
        data = values[address]
        factor = struct.unpack("<f", data)[0]
        if not math.isfinite(factor) or abs(factor) < 2**-126:
            continue
        for register, steps, via in _chain(rows, raw, index, reg, calls):
            if len(result["calculations"]) >= 16:
                result["limits"].append("Additional scalar calculations were omitted.")
                return
            read, offset, multiply, truncate = steps
            result["calculations"].append(dict(
                kind="scale-f32", load=rows[index]["rva"], data_rva=hex(address - base),
                bits=f"0x{int.from_bytes(data, 'little'):08x}", factor=factor, stack_offset=offset,
                input=rows[read]["rva"], multiply=rows[multiply]["rva"], truncate=rows[truncate]["rva"],
                register=register, via=via, earlier=_earlier(rows, raw, positions, read, offset, calls)))
