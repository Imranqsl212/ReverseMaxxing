# SPDX-License-Identifier: MIT
"""Evidence for scalar memory reads whose register extension disappeared in high p-code.

A byte load can write a wider register even if the source returned a byte.
The operation, high-level data flow and declaration are separate evidence.
Only match the single-instruction encodings below and the same unambiguous
LOAD. No branch following or general instruction decoding is required.
"""

from collections import Counter, defaultdict
import re

from .deep_facts_observations import _HEX


__all__ = ["read_conversions"]

_RAW = re.compile(r"[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2}){0,14}")
_XREG = ("ax", "cx", "dx", "bx", "sp", "bp", "si", "di")
_PARTS = re.compile(r"([a-z0-9]+)\s+([a-z0-9]+)\s*,\s*(.+)")
_ARCH = ("arm64", "x86-64")
_MAX_STEPS = 16


def _instruction(row):
    data, text, name = (row.get(k) for k in ("bytes", "text", "mnemonic"))
    if (isinstance(data, str) and _RAW.fullmatch(data) and isinstance(text, str)
            and 1 <= len(text) <= 192 and isinstance(name, str) and 1 <= len(name) <= 10):
        return bytes.fromhex(data), text.strip().lower(), name.lower()
    return b"", "", ""


def _memory_operand(raw, offset):
    """Require exactly the ModRM, optional SIB and displacement for a memory operand."""
    if offset >= len(raw):
        return False
    mod, base = raw[offset] >> 6, raw[offset] & 7
    if mod == 3:
        return False
    offset += 1
    if base == 4:
        if offset >= len(raw):
            return False
        base = raw[offset] & 7
        offset += 1
    size = (4 if base == 5 else 0, 1, 4)[mod]
    return offset + size == len(raw)


def _x86(raw):
    rex = raw[0] if 0x40 <= raw[0] < 0x50 else 0
    index = int(bool(rex))
    if (not _memory_operand(raw, index + 2) or raw[index] != 0x0f
            or raw[index + 1] not in (0xb6, 0xb7, 0xbe, 0xbf)):
        return
    code = raw[index + 1]
    signed, source, width = bool(code & 8), 16 if code & 1 else 8, 64 if rex & 8 else 32
    dst = ((raw[index + 2] >> 3) & 7) + (8 if rex & 4 else 0)
    if dst < 8:
        reg = ("r" if width == 64 else "e") + _XREG[dst]
    else:
        reg = f"r{dst}" + ("d" if width == 32 else "")
    return ("movsx" if signed else "movzx"), reg, signed, source, width


def _arm(raw):
    if len(raw) != 4:
        return
    word = int.from_bytes(raw, "little")
    size, mode, dst = word >> 30, (word >> 22) & 3, word & 31
    if size > 1 or not mode or dst == 31:
        return
    prefix = "ldr"
    if word & 0x3f200000 == 0x38000000:
        kind = (word >> 10) & 3
        if kind == 2 or (kind and (word >> 5) & 31 == dst):
            return
        if not kind:
            prefix = "ldur"
    elif word & 0x3f200c00 == 0x38200800:
        if not word & (1 << 14):
            return
    elif word & 0x3f000000 != 0x39000000:
        return
    width = 64 if mode == 2 else 32
    name = prefix + ("s" if mode >= 2 else "") + ("h" if size else "b")
    reg = ("x" if width == 64 else "w") + str(dst)
    return name, reg, mode >= 2, 16 if size else 8, width


def _conversion(row, architecture):
    raw, text, name = _instruction(row)
    if not raw or architecture not in _ARCH:
        return
    match = _PARTS.fullmatch(text)
    if not match or name != match[1]:
        return
    value = _arm(raw) if architecture == "arm64" else _x86(raw)
    if not value or value[:2] != (name, match[2]):
        return
    _, reg, signed, bits, width = value
    if architecture == "arm64":
        base = (int.from_bytes(raw, "little") >> 5) & 31
        label = "sp" if base == 31 else "x" + str(base)
        if not re.fullmatch(r"\[" + label + r"(?:,[^\]]+)?\](?:!|,\s*#-?(?:0x)?[0-9a-f]+)?", match[3]):
            return
    else:
        unit = "word" if bits == 16 else "byte"
        if not re.fullmatch(unit + r"\s+ptr\s+\[[^\[\]]+\]", match[3]):
            return
    return dict(mnemonic=name, read_bits=bits, write_bits=width, destination=reg,
                extension="sign" if signed else "zero")


def _store(row, architecture):
    """Only ordinary scalar stores with no modification of the result register."""
    raw, text, name = _instruction(row)
    if architecture == "arm64":
        word = int.from_bytes(raw, "little")
        if (len(raw) == 4 and word & 0x3fc00000 == 0x39000000 and word >> 30 in (0, 1)
                and name == ("strh" if word >> 30 else "strb") and text.startswith(name + " ")
                and "]" in text and text.endswith("]")):
            return 16 if word >> 30 else 8
    elif name == "mov" and raw:
        index = int(raw[0] == 0x66)
        halfword = bool(index)
        if index < len(raw) and 0x40 <= raw[index] < 0x48:
            index += 1
        unit = "word" if halfword else "byte"
        if (index < len(raw) and raw[index] == (0x89 if halfword else 0x88)
                and _memory_operand(raw, index + 1) and text.startswith(f"mov {unit} ptr [")):
            return 16 if halfword else 8


def _return_tail(view, architecture, by_address, load, ret):
    """Check the continuous suffix on the load path up to the actual RET."""
    address, end = int(load["address"], 16), int(ret["address"], 16)
    data = _instruction(view.insns[load["address"]])[0]
    step = address + len(data)
    stores = []
    if step != end:
        instruction = view.insns.get(hex(step))
        if not instruction:
            return
        bits = _store(instruction, architecture)
        rows = [op for op in by_address[hex(step)] if op["opcode"] == "STORE"]
        if not bits or len(rows) != 1 or rows[0]["inputs"][2]["bits"] != bits:
            return
        stores.append(view.flow.location(rows[0]))
        step += len(_instruction(instruction)[0])
    raw, text, name = _instruction(view.insns[ret["address"]])
    expected = b"\xc0\x03\x5f\xd6" if architecture == "arm64" else b"\xc3"
    if step != end or raw != expected or name != "ret" or text != "ret":
        return
    return stores


def _terminal(view, architecture, by_address, load, conversion):
    """A single loaded value flows to one explicit return, possibly joined with zero.

    This is evidence for a write along one path. It does not assert the ABI
    return type, or the state of any register along the alternate paths.
    """
    if (view.reasons or conversion["destination"] not in ("w0", "x0", "eax", "rax")
            or not view.scalar(-1) or view.values[-1]["baseline"]["bits"] != load["width"]):
        return
    returns = [op for op in view.ops.values() if op["opcode"] == "RETURN"]
    if len(returns) != 1 or len(returns[0]["inputs"]) != 2:
        return
    ret = returns[0]
    stores = _return_tail(view, architecture, by_address, load, ret)
    if stores is None:
        return
    work, paths, zero, found = [(ret["inputs"][1], ())], [], 0, False
    while work:
        if len(work) + len(paths) + zero > _MAX_STEPS:
            return
        arg, trail = work.pop()
        if arg["bits"] != load["width"]:
            return
        if arg.get("raw") == "0x0":
            zero += 1
            continue
        key = arg.get("source")
        if key not in view.ops or key in trail or len(trail) >= 8:
            return
        op = view.ops[key]
        paths.append(key)
        if key == load["id"]:
            found = True
            continue
        if op["opcode"] not in ("COPY", "MULTIEQUAL") or not op["inputs"]:
            return
        work.extend((a, (*trail, key)) for a in op["inputs"])
    if found:
        return dict(scope="loaded-path", return_site=view.flow.location(ret),
                    via=list(dict.fromkeys(paths)), zero_inputs=zero, stores=stores)


def read_conversions(view, architecture):
    """Bind an instruction and its width to one validated parameter-relative read."""
    by_address = defaultdict(list)
    counts = Counter()
    for op in view.ops.values():
        by_address[op["address"]].append(op)
        if op["opcode"] in ("LOAD", "STORE", "RETURN", "CALL", "CALLIND"):
            counts[op["address"]] += 1
    for index, fields in list(view.fields.items()):
        if not view.eligible(index):
            continue
        for field in fields:
            if (field["kind"] != "read" or field["size"] not in (1, 2) or field["overlap"]
                    or counts[field["address"]] != 1 or not _HEX.fullmatch(field["address"])):
                continue
            step = view.ops[field["operation"]]
            conversion = _conversion(view.insns[field["address"]], architecture)
            if not conversion or conversion["read_bits"] != step["width"]:
                continue
            path = view.address_path(field, index)
            if not path:
                continue
            item = dict(kind="read-conversion", parameter=index, offset=field["offset"],
                        scale=field["scale"], address_path=[key for key, slot in path],
                        site=view.flow.location(step), **conversion)
            terminal = _terminal(view, architecture, by_address, step, conversion)
            if terminal:
                item["terminal"] = terminal
            yield item
