# SPDX-License-Identifier: MIT
"""Read one early instruction preview at a committed loader start.

No execution, mapped native module, project edit, or fallback analysis.
Preferred addresses here belong to the file's image, which Ghidra can later
rebase. The module identity and the RVA connect the two views.
"""
from __future__ import annotations

import asyncio
from functools import lru_cache
import hashlib
import os
import stat
import threading

from . import deep_catalog as catalog
from .deep_engine_symbols import _File, _Invalid
from .deep_index import hexadecimal


_BYTES = 512
_STEPS = 96
_PREVIEW = threading.Lock()


def _regions(file, module, base):
    """Yield (preferred address, file offset, stored length) for executable data."""
    arm = module["architecture"] == "arm64"
    if module["format"] == "ELF":
        if (file.read(0, 6) != b"\x7fELF\x02\x01" or file.number("H", 16) not in (2, 3)
                or file.number("H", 18) != (183 if arm else 62)):
            return
        table = file.number("Q", 32)
        stride, count = file.unpack("HH", 54)
        if stride < 56 or count > 4096:
            return
        for i in range(count):
            kind, flags, offset, va, _, stored, length, _ = file.unpack("II6Q", table + i * stride)
            if kind == 1 and flags & 1:
                yield va, offset, min(stored, length)
    elif module["format"] == "PE":
        pe = file.number("I", 0x3c)
        machine, count = file.unpack("HH", pe + 4)
        optional = pe + 24
        size = file.number("H", pe + 20)
        if (file.read(0, 2) != b"MZ" or file.read(pe, 4) != b"PE\0\0"
                or machine != (0xaa64 if arm else 0x8664) or count > 4096 or size < 112
                or file.number("H", optional) != 0x20b or file.number("Q", optional + 24) != base):
            return
        for i in range(count):
            at = optional + size + 40 * i
            virtual, rva, stored, offset = file.unpack("4I", at + 8)
            if file.number("I", at + 36) & 0x20000000:
                yield base + rva, offset, min(stored, virtual or stored)
    elif module["format"] == "Mach-O":
        magic, cpu, _, kind, count, size = file.unpack("6I", 0)
        if (magic != 0xfeedfacf or cpu != (0x100000c if arm else 0x1000007)
                or kind not in (2, 6, 8) or count > 4096):
            return
        at = 32
        for _ in range(count):
            command, width = file.unpack("II", at)
            if width < 8 or at + width > 32 + size:
                raise _Invalid("mach-load-command")
            if command == 0x19 and width >= 72 and file.number("I", at + 60) & 4:
                va, extent, offset, stored = file.unpack("4Q", at + 24)
                yield va, offset, min(stored, extent)
            at += width


def _window(path, module, address, base, ceiling, stopped):
    """Recheck the immutable module in small blocks and retain one prefix."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        initial = os.fstat(stream.fileno())
        if not stat.S_ISREG(initial.st_mode) or initial.st_size != module["size"]:
            raise ValueError("The staged file is unavailable.")
        file = _File(stream, set(), stopped)
        position = None
        for va, offset, stored in _regions(file, module, base):
            if va <= address < va + stored:
                if position is not None or offset + stored > file.length:
                    return b""
                position = offset + address - va
                ceiling = min(ceiling, va + stored - address)
            elif address < va:
                ceiling = min(ceiling, va - address)
        if position is None or ceiling <= 0:
            return b""
        # Keep only the bytes seen by the digest. Discard on any identity change.
        stream.seek(0)
        prefix = bytearray()
        hashed = hashlib.sha256()
        at = 0
        while at < initial.st_size:
            if stopped():
                raise InterruptedError("Preview cancelled.")
            block = stream.read(min(1 << 20, initial.st_size - at))
            if not block:
                break
            if at <= position + ceiling and at + len(block) > position:
                prefix.extend(block[max(position - at, 0):position + ceiling - at])
            hashed.update(block)
            at += len(block)
        current = path.lstat()
        if (at != initial.st_size or hashed.hexdigest() != module["sha256"]
                or not os.path.samestat(initial, current) or initial.st_size != current.st_size
                or initial.st_ctime_ns != current.st_ctime_ns or initial.st_mtime_ns != current.st_mtime_ns):
            raise ValueError("The staged file no longer matches the loader observation.")
        return bytes(prefix)


def _signed(value, bits):
    sign = 1 << (bits - 1)
    return (value ^ sign) - sign


def _direct(raw, address, arm):
    """Decode only the unprefixed, PC-relative call forms shared by both readers."""
    if arm and len(raw) == 4:
        word = int.from_bytes(raw, "little")
        if word >> 26 == 0b100101:
            return address + _signed(word & 0x3ffffff, 26) * 4
    if not arm and len(raw) == 5 and raw[0] == 0xe8:
        return address + 5 + int.from_bytes(raw[1:], "little", signed=True)
    return None


def _x86(data, address):
    """Small x86-64 arithmetic subset for installations without Capstone.

    Match whole forms including any prefixes and addressing bytes. A form
    outside this list ends the observation at its first byte.
    """
    single = {0x55: ("push", "rbp"), 0x5d: ("pop", "rbp"), 0x90: ("nop", ""),
              0xc3: ("ret", ""), 0xc9: ("leave", "")}
    op = data[0]
    if op in single:
        return 1, *single[op]
    if data.startswith(b"\x48\x89\xe5"):
        return 3, "mov", "rbp, rsp"
    if len(data) >= 4 and data[:3] in (b"\x48\x83\xec", b"\x48\x83\xc4"):
        return 4, "sub" if data[2] == 0xec else "add", f"rsp, {_signed(data[3], 8)}"
    registers = ("eax", "ecx", "edx", "ebx", "esp", "ebp", "esi", "edi")
    if len(data) >= 2 and op in (0x89, 0x8b):
        mod, reg, rm = data[1] >> 6, (data[1] >> 3) & 7, data[1] & 7
        if mod == 3:
            size, operand = 2, registers[rm]
        elif mod == 1 and rm == 5 and len(data) >= 3:
            size, operand = 3, f"dword ptr [rbp{_signed(data[2], 8):+d}]"
        elif mod == 1 and rm == 4 and len(data) >= 4 and data[2] == 0x24:
            size, operand = 4, f"dword ptr [rsp{_signed(data[3], 8):+d}]"
        else:
            return None
        left, right = (operand, registers[reg]) if op == 0x89 else (registers[reg], operand)
        return size, "mov", f"{left}, {right}"
    if op == 0x83 and len(data) >= 3 and data[1] & 0xf8 in (0xc0, 0xe8):
        return 3, "add" if data[1] < 0xe8 else "sub", f"{registers[data[1] & 7]}, {_signed(data[2], 8)}"
    if op == 0xe8 and len(data) >= 5:
        return 5, "call", hex(_direct(data[:5], address, False))
    if data.startswith(b"\xff\x15") and len(data) >= 6:
        offset = int.from_bytes(data[2:6], "little", signed=True)
        return 6, "call", f"qword ptr [rip{offset:+d}]"
    return None


def _arm64(data, address):
    if len(data) < 4:
        return None
    word = int.from_bytes(data[:4], "little")
    if word == 0xd65f03c0:
        return 4, "ret", ""
    if word == 0xd503201f:
        return 4, "nop", ""
    if word >> 26 == 0b100101:
        return 4, "bl", hex(_direct(data[:4], address, True))
    if word & 0xffc07fff in (0xa9007bfd, 0xa9407bfd):
        offset = _signed((word >> 15) & 127, 7) * 8
        return 4, "ldp" if word & (1 << 22) else "stp", f"x29, x30, [sp, #{offset}]"
    target, source = word & 31, (word >> 5) & 31
    if word & 0x7f800000 in (0x11000000, 0x51000000):
        value = ((word >> 10) & 4095) << (12 if word & (1 << 22) else 0)
        reg, stack = ("x", "sp") if word >> 31 else ("w", "wsp")
        left = stack if target == 31 else reg + str(target)
        right = stack if source == 31 else reg + str(source)
        return 4, "sub" if word & (1 << 30) else "add", f"{left}, {right}, #{value}"
    if word & 0xffe00c00 in (0xb8000000, 0xb8400000, 0xf8000000, 0xf8400000):
        offset = _signed((word >> 12) & 511, 9)
        left = ("x" if word & (1 << 30) else "w") + ("zr" if target == 31 else str(target))
        right = "sp" if source == 31 else "x" + str(source)
        return 4, "ldur" if word & (1 << 22) else "stur", f"{left}, [{right}, #{offset}]"
    return None


def _minimal(data, address, arm):
    offset = 0
    step = _arm64 if arm else _x86
    for _ in range(_STEPS):
        if offset >= len(data):
            break
        instruction = step(data[offset:], address + offset)
        if instruction is None:
            break
        yield address + offset, *instruction
        offset += instruction[0]


@lru_cache(maxsize=1)
def _version(fallback):
    from importlib.metadata import PackageNotFoundError, version
    try:
        # A prerelease may advertise only a major.minor.patch API number.
        return version("capstone")[:32]
    except PackageNotFoundError:
        return fallback[:32]


def _decode(data, address, arm):
    try:
        import capstone
    except (ImportError, OSError):
        pass
    else:
        try:
            if arm:
                arch = getattr(capstone, "CS_ARCH_AARCH64", None)
                reader = capstone.Cs(arch if arch is not None else capstone.CS_ARCH_ARM64,
                                     capstone.CS_MODE_LITTLE_ENDIAN)
            else:
                reader = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
            reader.skipdata = False
            lines = list(reader.disasm_lite(data, address, _STEPS))
            return "Capstone " + _version(str(capstone.__version__)), lines
        except (capstone.CsError, AttributeError, OSError, ValueError):
            # Binding incompatible with the installed native library.
            pass
    return "Studio arithmetic subset", list(_minimal(data, address, arm))


def _annotate(db, result, cid, calls):
    """Keep unmatched and indirect call sites visibly unresolved."""
    mid = result["module"]
    for site, target, kind in calls:
        edge = {"source": result["rva"], "site": site, "kind": kind, "target": None,
                "origin": result["origin"]}
        if target is not None and 0 <= target < 1 << 64:
            rva = hex(target)
            known = db.execute("SELECT name FROM functions WHERE mid=? AND rva=?", (mid, rva)).fetchone()
            candidate = db.execute("SELECT name FROM catalog_starts WHERE cid=? AND rva=?", (cid, rva)).fetchone()
            if known or candidate:
                edge.update(kind="direct", target=rva, name=(known or candidate)["name"],
                            target_origin="Ghidra" if known else "candidate")
        result["edges"].append(edge)


def _observe(store, pid, mid, rva, stopped):
    with store.db() as db:
        db.execute("BEGIN")
        module = catalog._member(db, pid, mid)
        candidate = catalog.candidate(db, pid, mid, rva)
        if candidate is None:
            raise KeyError("Select a committed loader start in this module.")
        state = catalog._state(db, mid)
        metadata = catalog._summary(module, state)
        following = db.execute("""SELECT b.rva FROM catalog_starts a
            JOIN catalog_starts b ON b.cid=a.cid AND b.seq=a.seq+1 WHERE a.cid=? AND a.rva=?""",
                               (state["cid"], rva)).fetchone()
    address = int(candidate["address"], 16)
    base = int(metadata["imagebase"], 16)
    arm = module["architecture"] == "arm64"
    limits = ["Linear preview of one loader candidate. Function boundaries and execution remain unconfirmed.",
              "Addresses use the preferred file image. Compare RVAs within this module."]
    result = {"module": mid, "candidate": candidate, "rva": rva, "address": candidate["address"],
              "imagebase": metadata["imagebase"], "partial": True, "status": "unavailable",
              "origin": candidate["origin"], "address_basis": "preferred-image", "limits": limits,
              "instructions": [], "edges": [], "reason": "No unambiguous file-backed executable range."}
    if module["architecture"] not in ("arm64", "x86-64") or (arm and address % 4):
        result["reason"] = "Preview requires an aligned arm64 or x86-64 image."
        return result
    if metadata["partial"]:
        limits.append("The loader catalog is incomplete.")
    if candidate["size_conflict"]:
        result["reason"] = "Conflicting size declarations. Wait for full analysis."
        return result
    ceiling = min(_BYTES, candidate["size"] or _BYTES)
    if following:
        ceiling = min(ceiling, int(following["rva"], 16) - int(rva, 16))
    elif state["status"] == "queued":
        result["reason"] = "The following loader page has not been committed yet."
        return result
    elif not candidate["size"]:
        ceiling = min(ceiling, 64)
    if not candidate["size"]:
        limits.append("No declared extent. The preview length is a reading limit.")
    try:
        data = _window(store.blob(module), module, address, base, ceiling, stopped)
    except _Invalid:
        return result
    if not data:
        return result
    if stopped():
        raise InterruptedError("Preview cancelled.")
    result["origin"], lines = _decode(data, address, arm)
    if result["origin"] == "Studio arithmetic subset":
        limits.append("Capstone unavailable. Only a small arithmetic instruction subset is supported.")
    offset = 0
    calls = []
    reason = "Unsupported or incomplete instruction at the reading boundary."
    for location, size, mnemonic, operands in lines:
        if (location != address + offset or offset + size > len(data)
                or not 0 < size <= 15 or (arm and size != 4) or not mnemonic):
            break
        raw = data[offset:offset + size]
        site = hex(location - base)
        result["instructions"].append({"address": hex(location), "rva": site, "bytes": raw.hex(" "),
                                       "mnemonic": mnemonic, "text": (mnemonic + " " + operands).rstrip()})
        offset += size
        op = mnemonic.split()[-1]
        if op in ("call", "bl", "blr"):
            target = _direct(raw, location, arm)
            indirect = op == "blr" or (not arm and raw[0] == 0xff)
            calls.append((site, target - base if target is not None else None, "computed" if indirect else "unknown"))
        if op in ("ret", "retf", "retfq", "retaa", "retab", "jmp", "ljmp", "b", "br", "ud2", "int3", "brk"):
            reason = "Stopped at a return, unconditional transfer or trap."
            break
    else:
        if len(result["instructions"]) == _STEPS:
            reason = f"Reached the {_STEPS}-instruction preview limit."
        elif offset == len(data):
            reason = "Reached the available preview extent."
    if result["instructions"]:
        result["status"] = "preview"
    result["reason"] = reason
    if calls:
        with store.db() as db:
            db.execute("BEGIN")
            catalog._member(db, pid, mid)
            _annotate(db, result, state["cid"], calls)
    return result


def _serial(store, pid, mid, rva, stopped):
    # Never schedule several large digest scans at once.
    while not stopped():
        if _PREVIEW.acquire(timeout=0.1):
            try:
                return _observe(store, pid, mid, rva, stopped)
            finally:
                _PREVIEW.release()
    raise InterruptedError("Preview cancelled.")


async def preview(store, pid, mid, rva):
    """Return a bounded independent preview, leaving all analysis counts alone."""
    stop = threading.Event()
    try:
        return await asyncio.to_thread(_serial, store, pid, mid, hexadecimal(rva), stop.is_set)
    finally:
        stop.set()
