# SPDX-License-Identifier: MIT
"""Local address evidence in already-decoded x86-64 ELF frames.

A reference to a declared start is not an execution edge. An uninterrupted
register use describes one fall-through sequence, not all paths or an ABI
guarantee. Text matching returns only the user's exact query.
"""
from __future__ import annotations

from .deep_index import identity

_MAX = 128
_ARGS = {"rdi": ("rdi", "edi", "di", "dil"), "rsi": ("rsi", "esi", "si", "sil"),
         "rdx": ("rdx", "edx", "dx", "dl", "dh"), "rcx": ("rcx", "ecx", "cx", "cl", "ch"),
         "r8": ("r8", "r8d", "r8w", "r8b"), "r9": ("r9", "r9d", "r9w", "r9b")}
_REGS = ("rax", "rcx", "rdx", "rbx", "rsp", "rbp", "rsi", "rdi") + tuple("r" + str(i) for i in range(8, 16))
_SAFE = {"mov", "movzx", "movsx", "movsxd", "lea", "xor", "sub", "add", "push", "nop", "and"}


def segments(file):
    """Bounded ELF64 load map for an already validated little-endian module."""
    table = file.number("Q", 32)
    width, count = file.unpack("HH", 54)
    if width < 56 or count > 4096:
        return []
    items = []
    for i in range(count):
        kind, flags, at, va, _, stored, size, _ = file.unpack("II6Q", table + i * width)
        if kind == 1:
            if stored > size or at + stored > file.length or va + size > 1 << 64:
                return []
            items.append((flags, at, va, stored, size))
    return items


class Label:
    """Match the requested zero-terminated UTF-8 bytes during the digest pass."""
    def __init__(self, query):
        if not isinstance(query, str) or not query or not query.isprintable() or len(query.encode()) > 96:
            raise ValueError("Choose a printable label of at most 96 UTF-8 bytes.")
        self.text = query
        self.needle = query.encode() + b"\0"
        self.offsets = []
        self.positions = {}
        self.tables = {}
        self.tail = b""
        self.clipped = False

    def feed(self, start, chunk):
        if self.clipped:
            return
        data = self.tail + chunk
        at = 0
        while (hit := data.find(self.needle, at)) >= 0:
            if len(self.offsets) == _MAX:
                self.clipped = True
                return
            self.offsets.append(start - len(self.tail) + hit)
            at = hit + len(self.needle)
        self.tail = data[1 - len(self.needle):]

    def bind(self, file):
        # Only disjoint, fully stored, read-only and non-executable PT_LOADs.
        items = segments(file)
        for hit in self.offsets:
            owners = [(flags, start, va) for flags, start, va, stored, _ in items
                      if start <= hit and hit + len(self.needle) <= start + stored]
            if len(owners) != 1 or owners[0][0] != 4:
                continue
            _, start, va = owners[0]
            location = va + hit - start
            if sum(lo < location + len(self.needle) and location < lo + length
                   for _, _, lo, _, length in items) == 1:
                self.positions[location] = hit


def fingerprint(data):
    return identity("frame-x86/1", data["module"], data["digest"], data["rva"], data["imagebase"],
                    data["origin"], data["extent"], [(i["address"], i["bytes"]) for i in data["instructions"]])


def _rip(raw, address):
    # Only full-width LEA with a ModR/M RIP displacement, no address-size prefix.
    if len(raw) != 7 or raw[0] not in (0x48, 0x4c) or raw[1] != 0x8d or raw[2] & 0xc7 != 5:
        return None
    target = address + 7 + int.from_bytes(raw[3:], "little", signed=True)
    if not 0 <= target < 1 << 64:
        return None
    return _REGS[((raw[2] >> 3) & 7) + (8 if raw[0] == 0x4c else 0)], target


def transfer(rows, index, register, calls, *, preserve_stack=False):
    """Observe one uninterrupted fall-through use in an AMD64 SysV argument slot."""
    if register not in _ARGS or not calls:
        return None
    try:
        import capstone
    except (ImportError, OSError):
        return None
    first = rows[index]
    expected = int(first["address"], 16) + len(bytes.fromhex(first["bytes"]))
    base = int(first["address"], 16) - int(first["rva"], 16)
    try:
        decoder = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
        decoder.detail = True
        for row in rows[index+1:index+10]:
            site, raw = row["rva"], bytes.fromhex(row["bytes"])
            if int(row["address"], 16) != expected or int(site, 16) + base != expected:
                break
            if len(raw) == 5 and raw[0] == 0xe8 and site in calls:
                return dict(site=site, symbol=calls[site], slot=tuple(_ARGS).index(register) + 1)
            inst = next(decoder.disasm(raw, expected, 1), None)
            if not inst or inst.size != len(raw) or inst.mnemonic not in _SAFE:
                break
            written = [inst.reg_name(i) for i in inst.regs_access()[1]]
            if any(not name or name in _ARGS[register] for name in written):
                break
            if preserve_stack and any(name in ("rsp", "esp", "sp", "spl") for name in written):
                break
            expected += len(raw)
    except (capstone.CsError, AttributeError, ValueError, OSError):
        return None
    return None


def observe(db, result, cid, label, stopped):
    rows = result["instructions"]
    base = int(result["imagebase"], 16)
    calls = {edge["site"]: edge["import"]["symbol"] for edge in result["edges"]
             if edge.get("import", {}).get("symbol")}
    local = {edge["site"]: edge for edge in result["edges"] if edge.get("kind") == "direct"
             and edge.get("target") and not edge.get("import") and edge["site"] not in calls}
    calls.update((site, edge.get("name") or edge["target"]) for site, edge in local.items())
    references = result["references"]
    if label and label.clipped:
        result["limits"].append("Too many copies of this label. Additional matches were not examined.")
    for index, row in enumerate(rows):
        if index % 64 == 0 and stopped():
            raise InterruptedError("Preview cancelled.")
        decoded = _rip(bytes.fromhex(row["bytes"]), int(row["address"], 16))
        if not decoded:
            continue
        register, target = decoded
        if target < base:
            continue
        rva = hex(target - base)
        if label and target in label.positions:
            info = dict(kind="checked-label", label=label.text, file_offset=hex(label.positions[target]))
        elif db.execute("SELECT 1 FROM catalog_starts WHERE cid=? AND rva=?", (cid, rva)).fetchone():
            info = dict(kind="code-address")
        else:
            continue
        if len(references) == _MAX:
            result["limits"].append("Additional address observations were omitted.")
            break
        via = transfer(rows, index, register, calls)
        if via and via["site"] in local:
            via.update(kind="direct", target=local[via["site"]]["target"])
        references.append(dict(info, site=row["rva"], address=row["address"], bytes=row["bytes"], rva=rva,
                               register=register, via=via,
                               origin="x86-64 RIP-relative LEA"))
    if label and label.tables:
        from . import deep_registrations
        deep_registrations.observe(result, label, local)
