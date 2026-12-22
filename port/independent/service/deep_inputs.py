# SPDX-License-Identifier: MIT
"""Bounded file intake for Deep Analysis. Uploaded names are display data only."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import shutil
import stat
import struct
import tempfile
from typing import BinaryIO

CHUNK = 4 * 1024 * 1024
COPY_BLOCK = 1024 * 1024
PROBE = 4096
MAX_FILES = 100_000
MAX_MANIFEST = 16 * 1024 * 1024
RESERVE = 8 * 1024**3
INSPECTION_OVERHEAD = 16 << 20
WORKING_COPIES = 3
FAT = {bytes.fromhex(key): value for key, value in {
    "cafebabe": (">", False), "bebafeca": ("<", False),
    "cafebabf": (">", True), "bfbafeca": ("<", True),
}.items()}
MACH = {bytes.fromhex(key): value for key, value in {
    "feedface": ">", "cefaedfe": "<", "feedfacf": ">", "cffaedfe": "<",
}.items()}
MACH_TYPES = {7: "x86", 0x1000007: "x86-64", 12: "arm", 0x100000c: "arm64",
              18: "ppc", 0x1000012: "ppc64"}
ELF_TYPES = {3: "x86", 62: "x86-64", 40: "arm", 183: "arm64", 20: "ppc", 21: "ppc64",
             243: "riscv", 8: "mips", 22: "s390", 2: "sparc"}
PE_TYPES = {0x14c: "x86", 0x8664: "x86-64", 0x1c0: "arm", 0x1c4: "arm", 0xaa64: "arm64"}


@dataclass(frozen=True)
class Slice:
    format: str
    architecture: str
    offset: int
    size: int


def relative_name(name: str) -> str:
    if (not isinstance(name, str) or len(name) > 2048 or "\\" in name
            or any(ord(ch) < 32 or 0x7f <= ord(ch) <= 0x9f or 0xd800 <= ord(ch) <= 0xdfff
                   or 0x202a <= ord(ch) <= 0x202e or 0x2066 <= ord(ch) <= 0x2069 for ch in name)
            or any(part in ("", ".", "..") for part in name.split("/"))
            or (len(name) > 1 and name[1] == ":")):
        raise ValueError("Choose files with relative names inside a single folder.")
    return name


def validate_selection(files):
    if not isinstance(files, list) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError("Choose between 1 and 100,000 files.")
    paths = set()
    total = largest = 0
    for entry in files:
        if not isinstance(entry, dict):
            raise ValueError("Every entry needs a relative path and size.")
        name, size = relative_name(entry.get("path")), entry.get("size")
        if name in paths:
            raise ValueError("Two files have the same relative name. Choose their parent folder.")
        paths.add(name)
        if type(size) is not int or size < 0 or total + size >= 1 << 53:
            raise ValueError("Invalid file size.")
        largest = max(largest, size)
        total += size
    if not total:
        raise ValueError("All selected files are empty.")
    return total, largest


class DiskReserveError(RuntimeError):
    """A resumable capacity limit, independent of parser and engine failures."""


def capacity(home: Path) -> dict:
    """Advisory snapshot. Do not create a store, touch the index or recover jobs."""
    folder = home / "deep-v1"
    try:
        try:
            mode = folder.lstat().st_mode
        except FileNotFoundError:
            folder = home
        else:
            if not stat.S_ISDIR(mode):
                raise OSError()
        free = shutil.disk_usage(folder).free
    except OSError:
        raise RuntimeError("Cannot check free space for the local index.") from None
    return dict(free=str(free), reserve=RESERVE, overhead=INSPECTION_OVERHEAD,
                probe=PROBE, copies=WORKING_COPIES)


def space(folder: Path, needed: int = 0) -> int:
    free = shutil.disk_usage(folder).free
    if free < RESERVE + needed:
        raise DiskReserveError("Low disk space. Keep 8 GiB free in addition to the selected files and working copies.")
    return free


def identify(data: bytes, name: str) -> str:
    """A cheap first pass avoids staging unrelated assets in application trees."""
    magic = bytes(data[:4])
    if magic == b"\x7fELF":
        return "ELF"
    if data[:2] == b"MZ":
        return "PE"
    if magic in MACH:
        return "Mach-O"
    if magic in FAT:
        # Java classes share CAFEBABE. Versions are not architecture counts.
        if magic == b"\xca\xfe\xba\xbe" and len(data) >= 8 and int.from_bytes(data[6:8], "big") >= 45:
            return "managed"
        return "Mach-O universal"
    suffix = Path(name).suffix.lower()
    if data.startswith((b"PK\x03\x04", b"!<arch>\n", b"\x1f\x8b", b"7z\xbc\xaf\x27\x1c")):
        return "container"
    if data.startswith(b"\0asm") or suffix in {".class", ".dex", ".wasm"}:
        return "managed"
    if data.startswith(b"#!") or suffix in {".py", ".js", ".lua", ".gd", ".sh", ".rb", ".pl"}:
        return "script"
    return "resource"


NATIVE = ("ELF", "PE", "Mach-O", "Mach-O universal")


def _get(stream: BinaryIO, offset: int, size: int, limit: int) -> bytes:
    if offset < 0 or size < 0 or offset + size > limit:
        raise ValueError("Header outside the selected file.")
    stream.seek(offset)
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("Incomplete file header.")
    return data


def inspect(stream: BinaryIO, kind: str, size: int) -> list[Slice]:
    """Read bounded headers only. The engine remains the authority on loadability."""
    def get(start, count):
        return _get(stream, start, count, size)

    if kind == "ELF":
        h = get(0, 20)
        if h[:4] != b"\x7fELF" or h[4] not in (1, 2) or h[5] not in (1, 2):
            raise ValueError("Unsupported ELF class or byte order.")
        endian = "<" if h[5] == 1 else ">"
        flavour, cpu = struct.unpack_from(endian + "HH", h, 16)
        if flavour not in (1, 2, 3):
            raise ValueError("Only ELF programs, libraries and object files can be loaded.")
        arch = ELF_TYPES.get(cpu, "elf-" + str(cpu))
        if arch in {"riscv", "mips", "s390"}:
            arch += "64" if h[4] == 2 else "32"
        if h[5] == 2:
            arch += "-be"
        return [Slice(kind, arch, 0, size)]
    if kind == "PE":
        pe = struct.unpack("<I", get(60, 4))[0]
        head = get(pe, 24)
        if head[:4] != b"PE\0\0":
            raise ValueError("DOS file without a PE header.")
        cpu = struct.unpack_from("<H", head, 4)[0]
        opt_size = struct.unpack_from("<H", head, 20)[0]
        magic = struct.unpack("<H", get(pe + 24, 2))[0]
        if magic not in (0x10b, 0x20b):
            raise ValueError("Unknown PE optional header.")
        start = 96 if magic == 0x10b else 112
        if opt_size >= start + 15 * 8:
            count = struct.unpack("<I", get(pe + 24 + start - 4, 4))[0]
            if count >= 15 and any(get(pe + 24 + start + 14 * 8, 8)):
                raise ValueError("Managed PE assembly. Only the inventory is available.")
        return [Slice(kind, PE_TYPES.get(cpu, "pe-" + str(cpu)), 0, size)]

    def mach(offset, length, expected=None):
        if length < 28 or offset + length > size:
            raise ValueError("Invalid Mach-O slice bounds.")
        header = get(offset, 16)
        endian = MACH.get(header[:4])
        if not endian:
            raise ValueError("Unsupported content inside a Mach-O container.")
        cpu, subtype, file_type = struct.unpack_from(endian + "III", header, 4)
        if expected is not None and expected != cpu:
            raise ValueError("Slice architecture differs from its container.")
        if file_type not in (1, 2, 6, 8, 9, 11, 12):
            raise ValueError("Mach-O metadata or unsupported image type.")
        arch = MACH_TYPES.get(cpu, "mach-" + str(cpu))
        if arch == "arm64" and subtype & 0xffffff == 2:
            arch = "arm64e"
        return Slice("Mach-O", arch, offset, length)

    if kind == "Mach-O":
        return [mach(0, size)]
    if kind != "Mach-O universal" or get(0, 4) not in FAT:
        raise ValueError("Inventory only.")
    endian, wide = FAT[get(0, 4)]
    count = struct.unpack(endian + "I", get(4, 4))[0]
    if not 1 <= count <= 64:
        raise ValueError("Unsupported Mach-O architecture count.")
    fmt = endian + ("IIQQII" if wide else "IIIII")
    step = struct.calcsize(fmt)
    parts = [struct.unpack(fmt, get(8 + i * step, step)) for i in range(count)]
    finish = 8 + count * step
    slices = []
    for cpu, _, offset, length, *_ in sorted(parts, key=lambda item: item[2]):
        if offset < finish:
            raise ValueError("Overlapping Mach-O slices.")
        slices.append(mach(offset, length, cpu))
        finish = offset + length
    return slices


def copy_range(stream: BinaryIO, offset: int, size: int, output=None, cancelled=None) -> str:
    stream.seek(offset)
    digest = hashlib.sha256()
    remaining = size
    while remaining:
        if cancelled and cancelled():
            raise InterruptedError("Stopped while reading a module.")
        block = stream.read(min(COPY_BLOCK, remaining))
        if not block:
            raise ValueError("The selected file was truncated during transfer.")
        digest.update(block)
        if output is not None:
            output.write(block)
        remaining -= len(block)
    return digest.hexdigest()


def normal_file(path: Path, size: int):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size != size:
        raise ValueError("The staged file no longer matches its size.")


def file_identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def verify_slice(path: Path, size, digest, stopped, *, expected=None):
    """Verify the actual local bytes, without trusting a supplied path or catalog."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    normal_file(path, size)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size != size:
            raise ValueError("The stored image changed.")
        if expected is not None:
            kind, architecture = expected
            if inspect(stream, kind, size) != [Slice(kind, architecture, 0, size)]:
                raise ValueError("The stored image header does not match the module.")
        observed = copy_range(stream, 0, size, cancelled=stopped)
        if digest != observed or file_identity(path.lstat()) != file_identity(info):
            raise ValueError("The stored image changed.")
        return file_identity(info)


def store_slice(stream: BinaryIO, segment: Slice, folder: Path, cancelled=None, *, check_existing=False) -> str:
    """Publish a verified, immutable slice only after a complete flush."""
    block = candidate = None
    if check_existing:
        # A short slice already fits in the streaming buffer. On a size
        # collision, write exactly those bytes instead of reading twice.
        if segment.size <= COPY_BLOCK:
            if cancelled and cancelled():
                raise InterruptedError("Stopped while reading a module.")
            stream.seek(segment.offset)
            block = stream.read(segment.size)
            if len(block) != segment.size:
                raise ValueError("The selected file was truncated during transfer.")
            candidate = hashlib.sha256(block).hexdigest()
        else:
            candidate = copy_range(stream, segment.offset, segment.size, cancelled=cancelled)
        target = folder / candidate
        try:
            target.lstat()
        except FileNotFoundError:
            pass
        else:
            verify_slice(target, segment.size, candidate, cancelled)
            return candidate
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".publishing-")
    try:
        with os.fdopen(fd, "wb") as out:
            if block is not None:
                digest = candidate
                out.write(block)
            else:
                digest = copy_range(stream, segment.offset, segment.size, out, cancelled)
                if candidate is not None and digest != candidate:
                    raise ValueError("The selected image changed while copying.")
            out.flush()
            os.fsync(out.fileno())
        target = folder / digest
        try:
            os.link(tmp, target)
        except FileExistsError:
            try:
                verify_slice(target, segment.size, digest, cancelled)
            except ValueError as exc:
                raise ValueError("A previously stored copy failed verification.") from exc
        return digest
    finally:
        os.unlink(tmp)
