# SPDX-License-Identifier: MIT
"""Page local loader declarations and candidate starts before full analysis.

Exports use the loader's dynamic tables. Unwind records and local symbols can
provide additional possible starts, and never by themselves establish exports.
All offsets are file-relative until translated with the format's own image
base. Storage is a private temporary database with a bounded page cache.
"""
from bisect import bisect_right
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import struct
import time


_PAGE = 64 << 10
_NAME = 1024
_ENTRIES = 1_000_000
_ORIGINS = ("ELF .dynsym", "ELF .symtab", "ELF .eh_frame_hdr", "PE export table",
            "PE exception table", "Mach-O LC_FUNCTION_STARTS", "Mach-O export trie",
            "Mach-O external symbol")


class _Invalid(ValueError):
    pass


def _leaf(value):
    return value.replace("\\", "/").rsplit("/", 1)[-1]


class _File:
    def __init__(self, stream, issues, cancelled):
        self.length = os.fstat(stream.fileno()).st_size
        self.issues = issues
        self.order = "<"
        self.deadline = time.monotonic() + 12
        self.remaining = 8_000_000
        self.cancelled = cancelled

        @lru_cache(maxsize=32)
        def page(index):
            stream.seek(index * _PAGE)
            return stream.read(_PAGE)
        self.page = page

    def read(self, offset, length):
        self.remaining -= 1
        if self.remaining % 256 == 0 and self.cancelled and self.cancelled():
            raise InterruptedError("Catalog cancelled.")
        if self.remaining < 0 or (self.remaining % 256 == 0 and time.monotonic() >= self.deadline):
            raise _Invalid("loader-metadata-budget")
        if offset < 0 or not 0 <= length <= _PAGE or offset + length > self.length:
            raise _Invalid("loader-metadata-range")
        index, first = divmod(offset, _PAGE)
        value = self.page(index)[first:first + length]
        if len(value) < length:
            value += self.page(index + 1)[:length - len(value)]
        if len(value) != length:
            raise _Invalid("loader-metadata-range")
        return value

    def unpack(self, pattern, offset):
        fmt = self.order + pattern
        return struct.unpack(fmt, self.read(offset, struct.calcsize(fmt)))

    def number(self, pattern, offset):
        return self.unpack(pattern, offset)[0]

    def uleb(self, offset, end):
        value = 0
        for shift in range(0, 64, 7):
            if offset >= end:
                break
            byte = self.number("B", offset)
            offset += 1
            value |= (byte & 127) << shift
            if not byte & 128 and value < 1 << 64:
                return value, offset
        raise _Invalid("loader-encoded-integer")

    def name(self, offset, end):
        data = self.read(offset, min(end - offset, _NAME + 1))
        at = data.find(b"\0")
        if at < 0:
            self.issues.add("loader-name-limit")
            return ""
        try:
            return data[:at].decode("utf-8")
        except UnicodeDecodeError:
            self.issues.add("loader-name-encoding")
            return ""


class Symbols:
    """Small, transient lookup table. A malformed table leaves a visible gap."""
    discover = False

    def __init__(self, path):
        self._initialize()
        try:
            with path.open("rb") as stream:
                self._parse(stream)
        except BaseException:
            self.close()
            raise

    def _initialize(self):
        self.issues = set()
        self.dependencies = set()
        self.declarations = {}
        self.install_name = ""
        self.install_version = ""
        self.format = ""
        self.base = 0
        self.architecture = ""
        self.ranges = []
        self.db = sqlite3.connect("")
        self.db.executescript("""
            PRAGMA journal_mode=OFF;
            PRAGMA cache_size=-2048;
            CREATE TABLE exports(rva TEXT, symbol TEXT, ordinal INTEGER, version TEXT, origin TEXT);
            CREATE INDEX by_rva ON exports(rva);
            CREATE TABLE imports(symbol TEXT, library TEXT, ordinal INTEGER, version TEXT, origin TEXT, slot TEXT);
            CREATE INDEX by_symbol ON imports(symbol);
            CREATE INDEX by_ordinal ON imports(ordinal) WHERE ordinal IS NOT NULL;
        """)
        self.remaining = 32 << 20
        if self.discover:
            self.start_bytes = 96 << 20
            self.db.execute("""CREATE TABLE starts(
                key TEXT PRIMARY KEY, symbol TEXT, bytes INTEGER, origins INTEGER
                ) WITHOUT ROWID""")

    def _parse(self, stream, cancelled=None):
        try:
            reader = _File(stream, self.issues, cancelled)
            magic = reader.read(0, 4)
            if magic == b"\x7fELF":
                self.format = "ELF"
                self._elf(reader)
            elif magic[:2] == b"MZ":
                self.format = "PE"
                self._pe(reader)
            elif magic in (b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe",
                           b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf"):
                self.format = "Mach-O"
                self._mach(reader, magic)
            else:
                raise _Invalid("unsupported-loader-header")
            self.db.commit()
        except InterruptedError:
            raise
        except _Invalid as exc:
            self.issues.add(str(exc))
        except (OSError, ValueError, sqlite3.Error, struct.error):
            self.issues.add("loader-metadata-incomplete")

    def close(self):
        self.db.close()

    def _library(self, value, origin, version=""):
        leaf = _leaf(value)
        if leaf:
            if len(self.dependencies) >= 4096 and leaf not in self.dependencies:
                raise _Invalid("dependency-limit")
            self.dependencies.add(leaf)
            row = self.declarations.setdefault(leaf, {"origins": set(), "versions": set()})
            row["origins"].add(origin)
            if version:
                if len(row["versions"]) < 128:
                    row["versions"].add(version)
                else:
                    self.issues.add("dependency-version-limit")
        return leaf

    def _ranges(self, regions):
        """Merge file-declared executable extents before checking candidate starts."""
        for start, stop in sorted(regions):
            if not 0 <= start < stop <= (1 << 64) - self.base:
                self.issues.add("invalid-executable-range")
                continue
            if self.ranges and start <= self.ranges[-1][1]:
                self.ranges[-1] = (self.ranges[-1][0], max(self.ranges[-1][1], stop))
            elif len(self.ranges) < 8192:
                self.ranges.append((start, stop))
            else:
                self.issues.add("executable-range-limit")
                break

    def _start(self, rva, symbol, origin, size=None):
        if not self.discover:
            return
        i = bisect_right(self.ranges, (rva, 1 << 64)) - 1
        if i < 0 or rva >= self.ranges[i][1]:
            return
        if size is not None and not 0 < size <= min(self.ranges[i][1] - rva, (1 << 63) - 1):
            size = None
        self.start_bytes -= 32 + len(symbol.encode("utf8"))
        if self.start_bytes < 0:
            raise _Invalid("candidate-byte-limit")
        self.db.execute("""
            INSERT INTO starts VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET
            symbol=CASE WHEN symbol='' THEN excluded.symbol ELSE symbol END,
            bytes=CASE WHEN bytes IS NULL THEN excluded.bytes
                       WHEN excluded.bytes IS NULL OR bytes=excluded.bytes THEN bytes ELSE -1 END,
            origins=origins | excluded.origins
        """, (f"{rva:016x}", symbol, size, 1 << _ORIGINS.index(origin)))

    def _charge(self, *names):
        self.remaining -= 64 + sum(len(name.encode("utf8")) for name in names)
        if self.remaining < 0:
            raise _Invalid("loader-metadata-byte-limit")

    def _export(self, rva, symbol, origin, *, ordinal=None, version=""):
        if rva >= 0 and (symbol or ordinal is not None):
            self._charge(symbol, version)
            self.db.execute("INSERT INTO exports VALUES(?,?,?,?,?)",
                            (hex(rva), symbol, ordinal, version, origin))
            if origin != "ELF .dynsym":
                self._start(rva, symbol, origin)

    def _import(self, symbol, library, origin, *, ordinal=None, version="", slot=None):
        if symbol or ordinal is not None:
            self._charge(symbol, version, library)
            self.db.execute("INSERT INTO imports VALUES(?,?,?,?,?,?)",
                            (symbol, library, ordinal, version, origin, hex(slot) if slot is not None else None))

    def exports(self, rva):
        rows = self.db.execute("""SELECT symbol,ordinal,version,origin FROM exports WHERE rva=?
                                  ORDER BY symbol,ordinal,version LIMIT 65""", (rva,)).fetchall()
        if len(rows) > 64:
            self.issues.add("export-alias-limit")
        return [dict(symbol=s, ordinal=o, version=v, origin=k) for s, o, v, k in rows[:64]]

    def imports(self, symbol, library):
        """Keep ambiguous declarations separate. Do not guess a provider by spelling."""
        ordinal = None
        version = ""
        if self.format == "PE":
            match = re.fullmatch(r"Ordinal_(0[xX][0-9a-fA-F]{1,4}|[0-9]{1,5})", symbol)
            if match:
                ordinal = int(match[1], 16 if match[1].lower().startswith("0x") else 10)
        elif self.format == "ELF" and "@" in symbol:
            symbol, version = symbol.split("@", 1)
            version = version.lstrip("@")
        if ordinal is not None:
            where, value = "ordinal=?", ordinal
        elif symbol:
            where, value = "symbol=?", symbol
        else:
            return []
        query = ("SELECT DISTINCT symbol,library,ordinal,version,origin FROM imports WHERE " + where
                 + " ORDER BY library,version,ordinal LIMIT 65")
        rows = self.db.execute(query, (value,)).fetchall()
        if not rows and self.format == "Mach-O" and symbol:
            rows = self.db.execute(query, ("_" + symbol,)).fetchall()
        if len(rows) > 64:
            self.issues.add("import-alias-limit")
            return []
        if library:
            def same(name):
                return name.casefold() == library.casefold() if self.format == "PE" else name == library
            rows = [r for r in rows if not r[1] or same(r[1])]
        return [dict(symbol=s, library=lib, ordinal=o, version=v, origin=k)
                for s, lib, o, v, k in rows if not version or version == v]

    def _elf(self, file):
        kind, order = file.unpack("BB", 4)
        if kind not in (1, 2) or order not in (1, 2):
            raise _Invalid("elf-unsupported-header")
        file.order = "<" if order == 1 else ">"
        wide = kind == 2
        if file.number("H", 16) not in (2, 3):  # Executable or shared object
            self.issues.add("elf-object-kind")
            return
        machine = file.number("H", 18)
        self.architecture = {62: "x86_64", 183: "arm64", 3: "x86", 40: "arm"}.get(machine, "")
        ph, sh = file.unpack("QQ" if wide else "II", 32 if wide else 28)
        ps, pn, ss, sn = file.unpack("4H", 54 if wide else 42)
        if ps < (56 if wide else 32):
            raise _Invalid("elf-program-header-size")
        loads, frame = [], None
        for i in range(pn):
            pos = ph + i * ps
            if wide:
                tag, flags, offset, va, _, stored, length, _ = file.unpack("II6Q", pos)
            else:
                tag, offset, va, _, stored, length, flags, _ = file.unpack("8I", pos)
            if tag == 1:  # PT_LOAD
                loads.append((va, length, flags))
            elif tag == 0x6474e550:  # PT_GNU_EH_FRAME
                frame = offset, stored, va
        self.base = base = min((a for a, _, _ in loads), default=0)
        self._ranges((a - base, a + size - base) for a, size, flags in loads if flags & 1 and size)
        if self.discover and frame:
            try:
                self._elf_unwind(file, wide, *frame)
            except _Invalid as exc:
                self.issues.add(str(exc))
        if not sn:
            self.issues.add("elf-section-table-unavailable")
            return
        if ss < (64 if wide else 40):
            raise _Invalid("elf-header-size")
        headers = {}
        for i in range(sn):
            fields = file.unpack("IIQQQQIIQQ" if wide else "10I", sh + i * ss)
            if fields[1] in (2, 3, 6, 11, 0x6ffffffd, 0x6ffffffe, 0x6fffffff):
                headers[i] = fields

        def string(section, pos):
            table = headers.get(section[6])
            if not table or table[1] != 3 or not 0 <= pos < table[5]:
                raise _Invalid("elf-string-table")
            return file.name(table[4] + pos, table[4] + table[5])

        def entries(section, minimum):
            step, size = section[9], section[5]
            if step < minimum or size % step or size // step > _ENTRIES:
                raise _Invalid("elf-table-size")
            return range(section[4], section[4] + size, step)

        versions = {}
        indices = {}
        for section in headers.values():
            tag = section[1]
            if tag == 6:  # SHT_DYNAMIC
                for start in entries(section, 16 if wide else 8):
                    key, value = file.unpack("QQ" if wide else "II", start)
                    if not key:
                        break
                    if key == 1:
                        self._library(string(section, value), "ELF DT_NEEDED")
                    if key == 14:
                        self.install_name = _leaf(string(section, value))
            elif tag in (0x6ffffffd, 0x6ffffffe):
                self._elf_versions(file, section, string, versions)
            elif tag == 0x6fffffff:
                indices[section[6]] = section

        for i, section in headers.items():
            dynamic = section[1] == 11
            if not dynamic and not (self.discover and section[1] == 2):
                continue
            versions_for_table = indices.get(i)
            for j, start in enumerate(entries(section, 24 if wide else 16)):
                if wide:
                    pos, info, other, shndx, value, size = file.unpack("IBBHQQ", start)
                else:
                    pos, value, size, info, other, shndx = file.unpack("IIIBBH", start)
                if self.discover and (info & 15) in (2, 10) and 0 < shndx < 0xff00:
                    self._start(value - base, string(section, pos) if pos else "",
                                "ELF .dynsym" if dynamic else "ELF .symtab", size)
                if not dynamic:
                    continue
                if not pos or info >> 4 not in (1, 2) or info & 15 not in (0, 2, 10):
                    continue
                if (other & 3) not in (0, 3):
                    continue
                symbol = string(section, pos)
                library = version = ""
                if versions_for_table and (j + 1) * 2 <= versions_for_table[5]:
                    index = file.number("H", versions_for_table[4] + j * 2) & 0x7fff
                    if index > 1:
                        library, version = versions.get(index, ("", ""))
                        if not version:
                            self.issues.add("elf-symbol-version-unavailable")
                if shndx == 0:
                    self._import(symbol, library, "ELF .dynsym", version=version)
                elif shndx < 0xff00:
                    self._export(value - base, symbol, "ELF .dynsym", version=version)

    def _elf_unwind(self, file, wide, start, length, va):
        """Decode the sorted start-address column only. Never infer sizes from gaps."""
        end = start + length
        if length < 4 or end > file.length:
            raise _Invalid("elf-unwind-range")
        version, pointer, number, table = file.unpack("4B", start)
        if version != 1 or number == 255 or table == 255:
            raise _Invalid("elf-unwind-encoding")
        forms = {0: "Q" if wide else "I", 2: "H", 3: "I", 4: "Q", 10: "h", 11: "i", 12: "q"}

        def read(cursor, encoding):
            form = encoding & 15
            mode = encoding & 0xf0
            if mode not in (0, 0x10, 0x30):
                raise _Invalid("elf-unwind-encoding")
            relative = 0 if mode == 0 else va + (cursor - start if mode == 0x10 else 0)
            if form == 1:
                value, cursor = file.uleb(cursor, end)
            elif form in forms:
                width = struct.calcsize("<" + forms[form])
                if cursor + width > end:
                    raise _Invalid("elf-unwind-range")
                value = file.number(forms[form], cursor)
                cursor += width
            else:
                raise _Invalid("elf-unwind-encoding")
            return relative + value, cursor

        cursor = start + 4
        if pointer != 255:
            _, cursor = read(cursor, pointer)
        count, cursor = read(cursor, number)
        if not 0 <= count <= _ENTRIES:
            raise _Invalid("elf-unwind-count")
        previous = -1
        for _ in range(count):
            location, cursor = read(cursor, table)
            _, cursor = read(cursor, table)
            if location < previous:
                raise _Invalid("elf-unwind-order")
            previous = location
            self._start(location - self.base, "", "ELF .eh_frame_hdr")

    def _elf_versions(self, file, section, string, versions):
        # ELF GNU version index numbers are local to one module. Resolve the
        # declared name and dependency before comparing with another file.
        current, end = section[4], section[4] + section[5]
        while current < end:
            if section[1] == 0x6ffffffd:  # VERDEF
                _, _, index, _, _, aux, step = file.unpack("HHHHIII", current)
                if current + aux + 8 > end:
                    raise _Invalid("elf-version-definition")
                name = file.number("I", current + aux)
                versions[index & 0x7fff] = "", string(section, name)
            else:  # VERNEED
                _, count, name, aux, step = file.unpack("HHIII", current)
                library = self._library(string(section, name), "ELF VERNEED")
                child = current + aux
                for _ in range(count):
                    if child + 16 > end:
                        raise _Invalid("elf-version-dependency")
                    _, _, index, label, delta = file.unpack("IHHII", child)
                    version = string(section, label)
                    versions[index & 0x7fff] = library, version
                    self._library(library, "ELF VERNEED", version)
                    if not delta:
                        break
                    child += delta
            if not step:
                break
            current += step

    def _pe(self, file):
        start = file.number("I", 0x3c)
        if file.read(start, 4) != b"PE\0\0":
            raise _Invalid("pe-header")
        machine = file.number("H", start + 4)
        self.architecture = {0x8664: "x86_64", 0xaa64: "arm64", 0x14c: "x86"}.get(machine, "")
        count = file.number("H", start + 6)
        length = file.number("H", start + 20)
        optional = start + 24
        magic = file.number("H", optional)
        if magic not in (0x10b, 0x20b) or count > 4096:
            raise _Invalid("pe-optional-header")
        wide = magic == 0x20b
        directory = optional + (112 if wide else 96)
        if directory > optional + length:
            raise _Invalid("pe-directory")
        self.base = file.number("Q" if wide else "I", optional + (24 if wide else 28))
        total = min(file.number("I", directory - 4), (optional + length - directory) // 8)
        ranges, executable = [], []
        for i in range(count):
            pos = optional + length + 40 * i
            virtual, address, size, offset = file.unpack("4I", pos + 8)
            if size:
                ranges.append((address, address + size, offset))
            if file.number("I", pos + 36) & 0x20000000:
                executable.append((address, address + (virtual or size)))
        self._ranges(executable)
        ranges.sort()

        def bounds(rva, width):
            index = bisect_right(ranges, (rva, 1 << 64)) - 1
            if index < 0 or rva + width > ranges[index][1]:
                raise _Invalid("pe-directory-address")
            return ranges[index]

        def translate(rva, width=1):
            lower, _, offset = bounds(rva, width)
            return offset + rva - lower

        def name(rva):
            lower, upper, offset = bounds(rva, 1)
            return file.name(offset + rva - lower, offset + upper - lower)

        if self.discover and total >= 4 and machine in (0x8664, 0xaa64):
            rva, size = file.unpack("II", directory + 24)
            if rva and size:
                try:
                    self._pe_unwind(file, machine, translate, rva, size)
                except _Invalid as exc:
                    self.issues.add(str(exc))

        if total:
            rva, size = file.unpack("II", directory)
            if rva and size >= 40:
                fields = file.unpack("7I", translate(rva, 40) + 12)
                dll, base, nfunc, nname, functions, labels, ordinals = fields
                if dll:
                    self.install_name = _leaf(name(dll))
                if max(nfunc, nname) > _ENTRIES:
                    raise _Invalid("pe-export-count")
                named = bytearray(min(nfunc, 65536))

                def export(slot, symbol):
                    if slot >= nfunc:
                        raise _Invalid("pe-export-ordinal")
                    address = file.number("I", translate(functions + 4 * slot, 4))
                    if rva <= address < rva + size:
                        # This entry names a forwarder string, not a local body.
                        self.issues.add("pe-forwarded-export")
                    elif address:
                        self._export(address, symbol, "PE export table", ordinal=base + slot)

                for i in range(nname):
                    slot = file.number("H", translate(ordinals + 2 * i, 2))
                    export(slot, name(file.number("I", translate(labels + 4 * i, 4))))
                    named[slot] = 1
                for i in range(nfunc):
                    if i >= len(named) or not named[i]:
                        export(i, "")
        if total >= 2:
            rva, size = file.unpack("II", directory + 8)
            if not rva or size < 20:
                return
            width = 8 if wide else 4
            flag = 1 << (8 * width - 1)
            for i in range(min(size // 20, 4096)):
                original, _, _, dll, thunk = file.unpack("5I", translate(rva + 20 * i, 20))
                if not dll:
                    break
                library = self._library(name(dll), "PE import table")
                table = original or thunk
                for slot in range(_ENTRIES):
                    value = file.number("Q" if wide else "I", translate(table + slot * width, width))
                    if not value:
                        break
                    location = thunk + slot * width if thunk else None
                    if value & flag:
                        self._import("", library, "PE import table", ordinal=value & 0xffff, slot=location)
                    else:
                        self._import(name(value + 2), library, "PE import table", slot=location)
                else:
                    raise _Invalid("pe-import-count")
            else:
                self.issues.add("pe-import-directory-partial")

    def _pe_unwind(self, file, machine, translate, rva, size):
        stride = 12 if machine == 0x8664 else 8
        if size % stride or size // stride > _ENTRIES:
            raise _Invalid("pe-exception-directory-size")
        for offset in range(0, size, stride):
            start, field = file.unpack("II", translate(rva + offset, stride))
            if start == field == 0:
                continue
            if machine == 0x8664:
                length = field - start
            elif field & 3 == 0:
                length = (file.number("I", translate(field, 4)) & 0x3ffff) * 4
            elif field & 3 == 1:
                length = ((field >> 2) & 0x7ff) * 4
            else:
                # A fragment can share a prologue with its enclosing function.
                self.issues.add("pe-unwind-fragment")
                continue
            if length > 0:
                self._start(start, "", "PE exception table", length)
            else:
                self.issues.add("pe-exception-range")

    def _mach(self, file, magic):
        little = magic in (b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe")
        file.order = "<" if little else ">"
        kind, cpu, _, module_type, count, length, flags = file.unpack("7I", 0)
        if kind not in (0xfeedface, 0xfeedfacf) or count > 65536:
            raise _Invalid("mach-header")
        if module_type not in (2, 6, 8):
            self.issues.add("mach-object-kind")
            return
        self.architecture = {7: "x86", 0x1000007: "x86_64", 0x100000c: "arm64", 12: "arm"}.get(cpu, "")
        wide = kind == 0xfeedfacf
        at = 32 if wide else 28
        end = at + length
        libraries = [""]
        table, trie, starts, base = None, None, None, None
        executable = []
        for _ in range(count):
            code, size = file.unpack("II", at)
            command = code & 0x7fffffff
            if size < 8 or at + size > end:
                raise _Invalid("mach-load-command")
            if command in (0xc, 0xd, 0x18, 0x1f, 0x20, 0x23) and size >= 24:
                name = file.name(at + file.number("I", at + 8), at + size)
                raw_version = file.number("I", at + 16)
                version = (f"{raw_version >> 16}.{(raw_version >> 8) & 255}.{raw_version & 255}"
                           if raw_version else "")
                if command == 0xd:
                    self.install_name = _leaf(name)
                    self.install_version = version
                else:
                    origin = {0xc: "LC_LOAD_DYLIB", 0x18: "LC_LOAD_WEAK_DYLIB", 0x1f: "LC_REEXPORT_DYLIB",
                              0x20: "LC_LAZY_LOAD_DYLIB", 0x23: "LC_LOAD_UPWARD_DYLIB"}[command]
                    libraries.append(self._library(name, "Mach-O " + origin, version))
            elif command == 2 and size >= 24:
                table = file.unpack("4I", at + 8)
            elif command in (1, 0x19) and size >= (72 if command == 0x19 else 56):
                va, extent, offset, stored = file.unpack("4Q" if command == 0x19 else "4I", at + 24)
                if not offset and stored and base is None:
                    base = va
                if file.number("I", at + (60 if command == 0x19 else 44)) & 4 and extent:
                    executable.append((va, va + extent))
            elif command == 0x22 and size >= 48:
                trie = file.unpack("II", at + 40)
            elif command == 0x33 and size >= 16:
                trie = file.unpack("II", at + 8)
            elif command == 0x26 and size >= 16:
                starts = file.unpack("II", at + 8)
            at += size
        self.base = base or 0
        self._ranges((lower - self.base, upper - self.base) for lower, upper in executable)
        if self.discover and starts and starts[1]:
            try:
                self._mach_starts(file, *starts)
            except _Invalid as exc:
                self.issues.add(str(exc))
        have_trie = trie is not None and trie[1] > 0
        if have_trie:
            self._mach_trie(file, *trie)
        if table:
            offset, count, strings, size = table
            if count > _ENTRIES:
                self.issues.add("mach-symbol-count")
            for i in range(min(count, _ENTRIES)):
                pos, bits, section, desc, va = file.unpack("IBBHQ" if wide else "IBBHI",
                                                          offset + (16 if wide else 12) * i)
                if bits & 0xf0 or not (bits & 1) or not 0 < pos < size:
                    continue
                name = file.name(strings + pos, strings + size)
                if bits & 0xe == 0:  # N_UNDF
                    index = desc >> 8 if flags & 0x80 else 0
                    library = libraries[index] if index < len(libraries) else ""
                    self._import(name, library, "Mach-O nlist")
                elif bits & 0xe == 0xe and section and not have_trie and base is not None:
                    self._export(va - base, name, "Mach-O external symbol")

    def _mach_starts(self, file, at, size):
        value, end = 0, at + size
        for _ in range(_ENTRIES):
            delta, at = file.uleb(at, end)
            if not delta:
                return
            value += delta
            self._start(value, "", "Mach-O LC_FUNCTION_STARTS")
        raise _Invalid("mach-start-count")

    def _mach_trie(self, file, start, size):
        end = start + size
        pending = [(start, "")]
        seen = set()
        while pending:
            if len(pending) > 8192 or len(seen) >= _ENTRIES:
                raise _Invalid("mach-export-budget")
            at, prefix = pending.pop()
            if at in seen:
                raise _Invalid("mach-export-repeated-node")
            seen.add(at)
            length, cursor = file.uleb(at, end)
            children = cursor + length
            if children >= end:
                raise _Invalid("mach-export-record")
            if length:
                flags, cursor = file.uleb(cursor, children)
                if flags & 8:
                    self.issues.add("mach-reexport")
                elif not flags & 3:  # Ordinary image-relative address
                    value, _ = file.uleb(cursor, children)
                    self._export(value, prefix, "Mach-O export trie")
            count = file.number("B", children)
            cursor = children + 1
            for _ in range(count):
                edge = file.name(cursor, end)
                if not edge or len(prefix) + len(edge) > _NAME:
                    raise _Invalid("mach-export-name")
                cursor += len(edge.encode("utf8")) + 1
                relative, cursor = file.uleb(cursor, end)
                pending.append((start + relative, prefix + edge))



class Catalog(Symbols):
    """Initial, read-only discovery, independent of the Ghidra process.

    Construct and page on one thread. All RVAs use the preferred file base,
    so a caller must compare RVAs within a single module and architecture.
    Unwind records can denote fragments. This catalog never counts a start
    as a successfully analyzed function or assumes its body extends to the next.
    """

    discover = True
    profile = "deep-catalog-1"

    def __init__(self, path, digest, cancelled=None):
        if not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("Expected the staged file's SHA-256 digest.")
        path = Path(path)
        if not stat.S_ISREG(path.lstat().st_mode):
            raise ValueError("Expected a regular, staged module.")
        self.cancelled = cancelled
        self.digest = digest
        started = time.monotonic()
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(path, flags), "rb") as stream:
            initial = os.fstat(stream.fileno())
            if not stat.S_ISREG(initial.st_mode):
                raise ValueError("Expected a regular, staged module.")
            hashed = hashlib.sha256()
            while data := stream.read(1 << 20):
                self._check()
                hashed.update(data)
            if hashed.hexdigest() != digest:
                raise ValueError("The staged file no longer matches its digest.")
            verified = time.monotonic()
            self._check()
            self._initialize()
            try:
                self._parse(stream, cancelled)
                current = path.lstat()
                if (not os.path.samestat(initial, current) or initial.st_size != current.st_size
                        or initial.st_ctime_ns != current.st_ctime_ns or initial.st_mtime_ns != current.st_mtime_ns):
                    raise ValueError("The staged file changed while reading its declarations.")
                self._finish()
            except BaseException:
                self.close()
                raise
        self.timings_ms = {"verify": round((verified - started) * 1000, 3),
                           "catalog": round((time.monotonic() - verified) * 1000, 3)}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _check(self):
        if self.cancelled and self.cancelled():
            raise InterruptedError("Catalog cancelled.")

    def _finish(self):
        self._check()
        self.libraries = sorted(self.dependencies)
        count, multiple, conflicts = self.db.execute("""
            SELECT count(*), count(*) FILTER(WHERE (origins & (origins - 1)) != 0),
                   count(*) FILTER(WHERE bytes = -1) FROM starts
        """).fetchone()
        self.counts = {"starts": count, "dependencies": len(self.libraries),
                       "imports": self.db.execute("SELECT count(*) FROM imports").fetchone()[0],
                       "exports": self.db.execute("SELECT count(*) FROM exports").fetchone()[0]}
        self.multi_origin_starts = multiple
        self.size_conflicts = conflicts
        if conflicts:
            self.issues.add("candidate-size-disagreement")
        if not self.ranges:
            self.issues.add("no-executable-ranges")
        elif not count:
            self.issues.add("no-declared-function-starts")
        identity = [self.profile, self.digest, self.architecture, self.counts, sorted(self.issues)]
        self.snapshot = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()

    def summary(self):
        return {
            "profile": self.profile, "snapshot": self.snapshot, "format": self.format,
            "architecture": self.architecture, "imagebase": hex(self.base), "preferred_base": True,
            "executable": [[hex(lo), hex(hi)] for lo, hi in self.ranges],
            "dependencies": list(self.libraries), "install_name": self.install_name,
            "install_version": self.install_version, "counts": dict(self.counts),
            "multi_origin_starts": self.multi_origin_starts, "size_conflicts": self.size_conflicts,
            "partial": bool(self.issues), "reasons": sorted(self.issues), "timings_ms": dict(self.timings_ms),
        }

    def _rows(self, kind, after, count):
        if kind == "dependencies":
            for index in range(after, min(len(self.libraries), after + count)):
                name = self.libraries[index]
                declaration = self.declarations[name]
                origins = sorted(declaration["origins"])
                yield index + 1, {"library": name, "origin": origins[0], "origins": origins,
                                  "versions": sorted(declaration["versions"])}
        elif kind == "starts":
            query = "SELECT key,symbol,bytes,origins FROM starts WHERE key>? ORDER BY key LIMIT ?"
            previous = f"{after:016x}" if after is not None else ""
            for key, symbol, size, mask in self.db.execute(query, (previous, count)):
                number = int(key, 16)
                origins = [name for i, name in enumerate(_ORIGINS) if mask & (1 << i)]
                yield number, {
                    "rva": hex(number), "address": hex(self.base + number), "name": symbol,
                    "size": None if size == -1 else size, "origin": origins[0], "origins": origins,
                    "status": "candidate", "size_conflict": size == -1,
                }
        else:
            if kind == "imports":
                query = "SELECT rowid,slot,symbol,ordinal,version,origin,library FROM imports"
            else:
                query = "SELECT rowid,rva,symbol,ordinal,version,origin,'' FROM exports"
            rows = self.db.execute(query + " WHERE rowid>? ORDER BY rowid LIMIT ?", (after, count))
            for key, rva, symbol, ordinal, version, origin, library in rows:
                location = ("import-slot" if rva else "unavailable") if kind == "imports" else "export"
                yield key, {
                    "rva": rva, "address": hex(self.base + int(rva, 16)) if rva else None,
                    "address_kind": location, "symbol": symbol, "ordinal": ordinal, "version": version,
                    "origin": origin, "library": library if kind == "imports" else self.install_name,
                }

    def page(self, kind, cursor=None, limit=256):
        """Keyset pages. A cursor cannot cross module, parser profile or row kind."""
        if kind not in ("starts", "dependencies", "imports", "exports"):
            raise ValueError("Unknown catalog page kind.")
        if type(limit) is not int or not 1 <= limit <= 1024:
            raise ValueError("Choose 1 to 1024 catalog items.")
        after = None if kind == "starts" else 0
        if cursor is not None:
            prefix = self.snapshot + ":" + kind + ":"
            if not isinstance(cursor, str) or not re.fullmatch(prefix + "[0-9a-f]{1,16}", cursor):
                raise ValueError("The catalog cursor belongs to a different snapshot.")
            after = int(cursor[len(prefix):], 16)
            if kind != "starts" and after > self.counts[kind]:
                raise ValueError("The catalog cursor is outside this table.")
        self._check()
        items, size, more = [], 0, None
        for key, row in self._rows(kind, after, limit + 1):
            if len(items) >= limit or size >= 1 << 20:
                more = f"{self.snapshot}:{kind}:{after:x}"
                break
            items.append(row)
            after = key
            size += len(json.dumps(row))
        return {"items": items, "next": more}
