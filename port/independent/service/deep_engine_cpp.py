# SPDX-License-Identifier: MIT
"""Read C++ type and virtual-table observations in a narrow Mach-O profile.

Only ordinary arm64 images with uncompressed DYLD_CHAINED_PTR_64_OFFSET
metadata are eligible. Do not infer fields, namespaces, dynamic receiver
types or runtime dispatch. A stripped table without RTTI has no anchor.
The caller supplies one verified file reader and retains the file identity.
"""
from __future__ import annotations

import asyncio
from collections import Counter, namedtuple
import hashlib
import json
import os
import re
import stat
import struct
import threading

from . import deep_catalog as catalog
from .deep_engine_symbols import _File
from .deep_index import identity


PROFILE = "mach-cxx/1/arm64-itanium-class-si"
_MAX_BYTES = 256 << 10
_MAX_CLASSES = 128
_MAX_METHODS = 128
_MAX_FIXUPS = 32768
_MAX_SYMBOLS = 65536
_MAX_NAMES = 1 << 20
_MAX_RTTI = 512
_MAX_CHAIN = 16
_CLASS = "__ZTVN10__cxxabiv117__class_type_infoE"
_SINGLE = "__ZTVN10__cxxabiv120__si_class_type_infoE"
_MULTIPLE = "__ZTVN10__cxxabiv121__vmi_class_type_infoE"
_LIBRARIES = {"/usr/lib/libc++.1.dylib", "/usr/lib/libc++abi.dylib"}
_TEXT = ("__TEXT", "__text")
_DATA = ("__DATA_CONST", "__const")
_NAMES = (("__TEXT", "__const"), ("__TEXT", "__cstring"))
_Section = namedtuple("_Section", "index group name va size offset")
_Segment = namedtuple("_Segment", "name va memory offset stored protection")


class _Unsupported(ValueError):
    pass


def _require(valid, reason="unsupported-layout"):
    if not valid:
        raise _Unsupported(reason)


def _label(value):
    return value.partition(b"\0")[0].decode("ascii", errors="replace")


def _parts(encoded, *, method=False):
    """Only length-prefixed plain identifiers. No template or substitution guesses."""
    if not encoded or len(encoded) > 512:
        return ()
    nested = encoded.startswith("N")
    if method and not nested:
        return ()
    at = int(nested)
    qualifiers = []
    if method:
        for key, label in (("V", "volatile"), ("K", "const"), ("R", "&"), ("O", "&&")):
            if encoded.startswith(key, at):
                qualifiers.append(label)
                at += 1
    names = []
    while len(names) < 10:
        length = re.match(r"[1-9][0-9]?", encoded[at:])
        if length is None:
            return ()
        size = int(length[0])
        at += len(length[0])
        token = encoded[at:at + size]
        if len(token) != size or not re.fullmatch("[A-Za-z_][A-Za-z0-9_]*", token):
            return ()
        names.append(token)
        at += size
        if not nested or encoded.startswith("E", at):
            at += int(nested)
            if not method:
                return tuple(names) if at == len(encoded) else ()
            # Display the observed identifier only. The suffix can contain
            # parameter substitutions. No signature is reconstructed here.
            if len(names) > 1 and re.fullmatch("[A-Za-z0-9_]+", encoded[at:]):
                return tuple(names[:-1]), names[-1], qualifiers
            return ()
    return ()


def _inside(section, va, length=1):
    return section.va <= va < va + length <= section.va + section.size


def _unique(rows, key, value):
    if rows.setdefault(key, value) != value:
        rows[key] = None


class _Image:
    def __init__(self, reader, cancelled):
        self.f = reader
        self.cancelled = cancelled
        self.issues = set()
        self.segments = []
        self.sections = {}
        self.commands = {}
        self.libraries = {}
        self.base = 0
        self.starts = set()
        self.bound = {}
        self.rebases = {}
        self.fixups = set()
        self.tables, self.type_symbols, self.name_symbols, self.methods = {}, {}, {}, {}
        self.types = {}
        self.multiple = set()
        self._stop()
        self._layout()
        self._functions()
        self._symbols()
        self._pointers()
        self._types()

    def _stop(self):
        if self.cancelled and self.cancelled():
            raise InterruptedError("Class observation cancelled.")

    def _name(self, offset, end):
        if not 0 <= offset < end <= self.f.length:
            return ""
        data = self.f.read(offset, min(513, end - offset))
        word, nul, _ = data.partition(b"\0")
        if not nul or not word.isascii():
            return ""
        return word.decode("ascii")

    def _layout(self):
        f = self.f
        _require(f.length >= 32, "unsupported-image")
        kind, cpu, subtype, mode, count, length, flags, _ = f.unpack("8I", 0)
        _require(kind == 0xfeedfacf and cpu == 0x100000c and subtype == 0 and mode in (2, 6)
                 and flags & 0x80, "unsupported-image")
        _require(0 < count <= 512 and length <= 1 << 20 and 32 + length <= f.length)
        cursor = 32
        section_count = libraries = 0
        for _ in range(count):
            code, size = f.unpack("2I", cursor)
            _require(size >= 8 and size % 8 == 0 and cursor + size <= 32 + length)
            if code == 0x19:
                _require(size >= 72 and len(self.segments) < 64)
                group, va, memory, offset, stored, _, protection, entries, _ = f.unpack("16s4Q4I", cursor + 8)
                group = _label(group)
                _require(size == 72 + entries * 80 and entries + section_count <= 4096)
                _require(stored <= memory and offset + stored <= f.length and va + memory <= 1 << 64)
                self.segments.append(_Segment(group, va, memory, offset, stored, protection))
                for index in range(entries):
                    section_count += 1
                    name, owner, addr, extent, pos = f.unpack("16s16sQQI", cursor + 72 + 80 * index)
                    key = group, _label(name)
                    if key not in (_DATA, _TEXT, *_NAMES):
                        continue
                    _require(key not in self.sections and group == _label(owner))
                    _require(va <= addr and addr + extent <= va + stored and pos == offset + addr - va)
                    _require(protection & 1 and bool(protection & 4) == (group == "__TEXT"))
                    self.sections[key] = _Section(section_count, *key, addr, extent, pos)
            elif code in (0xc, 0x80000018, 0x8000001f, 0x20, 0x80000023):
                _require(size >= 24)
                libraries += 1
                start = f.number("I", cursor + 8)
                _require(24 <= start < size)
                library = self._name(cursor + start, cursor + size)
                if code == 0xc and library in _LIBRARIES:
                    self.libraries[libraries] = library.rsplit("/", 1)[-1]
            elif code in (2, 0x26, 0x80000034):
                _require(code not in self.commands and size == (24 if code == 2 else 16))
                self.commands[code] = f.unpack("4I" if code == 2 else "2I", cursor + 8)
            cursor += size
        _require(cursor == length + 32 and _TEXT in self.sections and _DATA in self.sections, "no-constant-section")
        _require(0x80000034 in self.commands and 0x26 in self.commands, "missing-loader-data")
        for attr, name in (("text", "__TEXT"), ("data", "__DATA_CONST"), ("link", "__LINKEDIT")):
            values = [segment for segment in self.segments if segment.name == name]
            _require(len(values) == 1)
            setattr(self, attr, values[0])
        self.base = self.text.va
        _require(self.text.offset == 0 and self.text.stored >= 32 + length)
        _require(self.base + self.text.memory <= self.data.va and self.data.va + self.data.memory <= self.link.va)
        _require(self.text.stored <= self.data.offset and self.data.offset + self.data.stored <= self.link.offset)
        for segment in self.segments:
            if not segment.stored or segment in (self.text,self.data,self.link):
                continue
            for other in (self.text,self.data,self.link):
                _require(segment.va >= other.va + other.memory or segment.va + segment.memory <= other.va)
                _require(segment.offset >= other.offset + other.stored or segment.offset + segment.stored <= other.offset)
        declared = sorted(self.sections.values(), key=lambda row:row.va)
        _require(all(a.va + a.size <= b.va for a,b in zip(declared, declared[1:])))
        self.const = self.sections[_DATA]
        self.code = self.sections[_TEXT]
        _require(self.const.va % 8 == 0 and self.const.size <= 32 << 20)
        _require(self.code.offset >= 32 + length)
        _require(self.link.stored > 0)
        self.link_ranges = []

    def _link(self, at, size):
        _require(self.link.offset <= at < at + size <= self.link.offset + self.link.stored)
        _require(all(at + size <= lo or at >= hi for lo,hi in self.link_ranges))
        self.link_ranges.append((at,at+size))

    def _functions(self):
        at, size = self.commands[0x26]
        self._link(at,size)
        _require(size <= 1 << 20,"function-limit")
        rva = 0
        count = 0
        end = at + size
        while at < end:
            if count % 128 == 0:
                self._stop()
            delta = 0
            for shift in range(0, 64, 7):
                _require(at < end)
                byte = self.f.number("B", at)
                delta |= (byte & 127) << shift
                at += 1
                if byte < 128:
                    break
            else:
                raise _Unsupported("function-start-encoding")
            if delta == 0:
                _require(self.starts,"empty-function-list")
                _require(end - at <= 32 and (end == at or not any(self.f.read(at, end - at))))
                return
            count += 1
            _require(count <= _MAX_SYMBOLS,"function-limit")
            rva += delta
            _require(rva % 4 == 0 and rva < self.text.memory)
            if _inside(self.code, self.base + rva, 4):
                self.starts.add(rva)
        raise _Unsupported("function-start-encoding")

    def _symbols(self):
        if 2 not in self.commands:
            return
        at, count, strings, size = self.commands[2]
        _require(count <= _MAX_SYMBOLS, "name-limit")
        if count == 0:
            return
        self._link(at, count*16)
        self._link(strings,size)
        sections = {s.index:s for s in self.sections.values()}
        budget = _MAX_NAMES
        for i in range(count):
            if i % 128 == 0:
                self._stop()
            key, bits, index, _, va = self.f.unpack("IBBHQ", at + i * 16)
            section = sections.get(index)
            if (bits & 0xe0 or bits & 0xe != 0xe or section is None or not 0 < key < size
                    or not _inside(section, va)):
                continue
            name = self._name(strings + key, strings + size)
            rva = va - self.base
            if section == self.const and name.startswith("__ZTV"):
                target = self.tables
            elif section == self.const and name.startswith("__ZTI"):
                target = self.type_symbols
            elif section == self.code and rva in self.starts and name.startswith("__ZN"):
                target = self.methods
            elif section != self.const and section != self.code and name.startswith("__ZTS"):
                target = self.name_symbols
            else:
                continue
            budget -= len(name) + 64
            _require(budget >= 0, "name-limit")
            _unique(target,rva,name)

    def _pointers(self):
        # Apple SDK mach-o/fixup-chains.h, DYLD_CHAINED_PTR_64_OFFSET only.
        f = self.f
        off,size = self.commands[0x80000034]
        self._link(off,size)
        _require(28 <= size <= 8 << 20)
        version, starts, imports, symbols, count, encoding, compression = f.unpack("7I", off)
        _require(version == 0 and encoding == 1 and compression == 0, "unsupported-fixups")
        _require(28 <= starts < imports <= symbols <= size and count <= _MAX_SYMBOLS)
        _require(imports + count * 4 <= symbols)
        segments = f.number("I", off + starts)
        _require(segments == len(self.segments) and starts + 4 + 4 * segments <= imports)
        index = self.segments.index(self.data)
        table = f.number("I", off + starts + 4 + index * 4)
        _require(table and table >= 4 + segments * 4 and starts + table + 22 <= imports, "missing-constant-fixups")
        header = off + starts + table
        length, page, form, offset, _, pages = f.unpack("IHHQIH", header)
        _require(form == 6 and page in (4096,16384), "unsupported-fixups")
        _require(offset == self.data.va - self.base and 22 + 2 * pages <= length <= imports - starts - table)
        _require(0 < pages <= 8192 and (pages - 1) * page < self.data.memory)
        seen = 0
        for part in range(pages):
            self._stop()
            position = f.number("H",header + 22 + part * 2)
            if position == 0xffff:
                continue
            while True:
                if seen % 128 == 0:
                    self._stop()
                seen += 1
                _require(seen <= _MAX_FIXUPS,"fixup-limit")
                delta = part * page + position
                _require(position % 8 == 0 and position + 8 <= page and delta + 8 <= self.data.stored,
                         "unsupported-fixups")
                value = f.number("Q", self.data.offset + delta)
                rva = offset + delta
                if _inside(self.const, self.base+rva,8):
                    self.fixups.add(rva)
                    if value >> 63:
                        ordinal = value & 0xffffff
                        _require(ordinal < count and (value >> 32) & 0x7ffff == 0)
                        entry = f.number("I", off + imports + ordinal * 4)
                        library = self.libraries.get(entry & 255)
                        if library and entry & 0x100 == 0 and (value >> 24) & 255 == 16:
                            name = self._name(off + symbols + (entry >> 9), off + size)
                            if name in (_CLASS,_SINGLE,_MULTIPLE):
                                self.bound[rva] = library,name
                    elif (value >> 36) & 0x7fff == 0:
                        self.rebases[rva] = value & ((1 << 36)-1)
                step = ((value >> 51) & 0xfff) * 4
                if not step:
                    break
                _require(step >= 8, "unsupported-fixups")
                position += step

    def _name_at(self, rva):
        for key in _NAMES:
            section = self.sections.get(key)
            if section and _inside(section, self.base+rva):
                return self._name(section.offset + self.base + rva - section.va, section.offset + section.size)
        return ""

    def _types(self):
        _require(len(self.bound) <= _MAX_RTTI, "type-limit")
        for rva,(library,meta) in self.bound.items():
            self._stop()
            if meta == _MULTIPLE:
                self.multiple.add(rva)
                self.issues.add("multiple-or-virtual-bases")
                continue
            name_rva = self.rebases.get(rva+8)
            encoded = self._name_at(name_rva) if name_rva is not None else ""
            parts = _parts(encoded)
            if not parts:
                self.issues.add("unsupported-type-name")
                continue
            if (self.type_symbols.get(rva,"__ZTI"+encoded) != "__ZTI"+encoded
                    or self.name_symbols.get(name_rva,"__ZTS"+encoded) != "__ZTS"+encoded):
                self.issues.add("conflicting-type-symbols")
                continue
            info = {"rva":hex(rva), "kind":"single" if meta == _SINGLE else "class",
                    "metaclass":meta, "library":library, "addend":16, "name_site":hex(rva+8),
                    "name_rva":hex(name_rva), "encoded":encoded, "symbol":self.type_symbols.get(rva),
                    "name_symbol":self.name_symbols.get(name_rva)}
            parent = self.rebases.get(rva+16) if meta == _SINGLE else None
            self.types[rva] = parts,info,parent

    def _ancestors(self, rva):
        path = []
        seen = set()
        while rva in self.types:
            parts,info,parent = self.types[rva]
            if rva in seen or len(seen) >= _MAX_CHAIN:
                self.issues.add("invalid-parent-chain")
                return []
            seen.add(rva)
            if info["kind"] != "single":
                break
            if parent not in self.types:
                self.issues.add("unknown-parent")
                break
            target = self.types[parent][0]
            if target == parts:
                self.issues.add("invalid-parent-chain")
                return []
            path.append({"qualified":"::".join(target),"rva":hex(parent),"site":hex(rva+16)})
            rva = parent
        return path

    def _zero(self, rva):
        if (rva in self.fixups or rva % 8 or not _inside(self.const, self.base+rva, 8)):
            return False
        return self.f.number("Q", self.const.offset + self.base + rva - self.const.va) == 0

    def _candidates(self):
        candidates = {}
        heads = set(self.tables)
        heads.update(at-8 for at, target in self.rebases.items() if target in self.types)
        _require(len(heads) <= 4096, "table-limit")
        for lo in sorted(heads):
            if lo % 8 or not self._zero(lo) or self.rebases.get(lo+16) not in self.starts:
                continue
            symbol = self.tables.get(lo)
            anchored = self.rebases.get(lo+8)
            if anchored in self.types:
                parts = self.types[anchored][0]
                if lo in self.tables and (not symbol or _parts(symbol[5:]) != parts):
                    self.issues.add("conflicting-table-symbols")
                    continue
                key = anchored
            elif symbol and self._zero(lo+8):
                parts = _parts(symbol[5:])
                if not parts:
                    self.issues.add("unsupported-type-name")
                    continue
                key = parts
            else:
                continue
            candidates.setdefault(key,[]).append({
                "rva":hex(lo), "address_point":hex(lo+16), "type_site":hex(lo+8), "symbol":symbol,
                "status":"named" if symbol else "candidate", "offset_to_top":0,
            })
        return candidates

    def _slots(self, table, owners):
        result = []
        at = int(table["address_point"],16)
        for index in range(_MAX_METHODS):
            site = at + 8 * index
            target = self.rebases.get(site)
            if target not in self.starts or site in self.tables:
                break
            symbol = self.methods.get(target)
            parts = _parts(symbol[3:], method=True) if symbol else ()
            method = owner = None
            qualifiers = []
            if parts and "::".join(parts[0]) in owners:
                owner,method,qualifiers = "::".join(parts[0]),parts[1],parts[2]
            else:
                symbol = None
                self.issues.add("method-symbol-unavailable")
            result.append({"index":index,"site":hex(site),"target":hex(target),"symbol":symbol,
                           "owner":owner,"method":method,"qualifiers":qualifiers,
                           "origin":"LC_DYLD_CHAINED_FIXUPS + LC_FUNCTION_STARTS"})
        if self.rebases.get(at + 8 * _MAX_METHODS) in self.starts:
            self.issues.add("slot-limit")
        return result

    def classes(self):
        tables = self._candidates()
        keys = list(self.types) + [k for k in tables if isinstance(k,tuple)]
        names = Counter(self.types[k][0] if k in self.types else k for k in keys)
        ambiguous = {"::".join(parts) for parts, count in names.items() if count > 1}
        result = []
        budget = _MAX_BYTES
        for key in keys:
            self._stop()
            if len(result) == _MAX_CLASSES:
                self.issues.add("class-limit")
                break
            if key in self.types:
                parts,info,_ = self.types[key]
                ancestors = self._ancestors(key)
                if any(item["qualified"] in ambiguous for item in ancestors):
                    self.issues.add("ambiguous-type-name")
                    ancestors = []
            else:
                parts,info,ancestors = key,None,[]
                self.issues.add("missing-type-information")
            if names[parts] != 1:
                self.issues.add("ambiguous-type-name")
                continue
            qualified = "::".join(parts)
            owners = {qualified, *(entry["qualified"] for entry in ancestors)}
            available = tables.get(key,[])
            named = [candidate for candidate in available if candidate["symbol"]]
            if len(named) == 1:
                table = named[0]
            elif len(available) == 1:
                table = available[0]
                self.issues.add("table-symbol-unavailable")
            else:
                table = None
                self.issues.add("ambiguous-table" if available else "table-unavailable")
            if not info and not table:
                continue
            slots = self._slots(table, owners) if table else []
            if table and not slots:
                self.issues.add("table-unavailable")
                if not info:
                    continue
                table = None
            row = {"name":parts[-1],"qualified":qualified,"scopes":list(parts[:-1]),
                   "origin":"Itanium RTTI + LC_DYLD_CHAINED_FIXUPS" if info else "LC_SYMTAB + LC_DYLD_CHAINED_FIXUPS",
                   "rtti":info,"parent":ancestors[0] if ancestors else None,"ancestors":ancestors,
                   "table":table,"slots":slots}
            budget -= len(json.dumps(row,separators=(",",":")).encode())
            if budget < 0:
                self.issues.add("class-byte-limit")
                break
            result.append(row)
        return sorted(result,key=lambda row:row["qualified"])


def inspect(file, cancelled=None):
    """Read bounded metadata from one checked, little-endian file. No persistent state."""
    base, rows, issues, unsupported = None, [], set(), 0
    try:
        image = _Image(file, cancelled)
        base = hex(image.base)
        rows = image.classes()
        issues.update(image.issues)
        unsupported = len(image.multiple)
        if not rows:
            issues.add("no-class-evidence")
    except _Unsupported as exc:
        issues.add(str(exc))
    except (ValueError, struct.error, OverflowError):
        issues.add("invalid-metadata")
    return _result(base, rows, issues, unsupported)


def _result(base, rows, issues, unsupported=0):
    counts = {"classes":len(rows),"typeinfo":sum(r["rtti"] is not None for r in rows),
              "parents":sum(r["parent"] is not None for r in rows),
              "named_tables":sum((r["table"] or {}).get("status")=="named" for r in rows),
              "candidate_tables":sum((r["table"] or {}).get("status")=="candidate" for r in rows),
              "slots":sum(len(r["slots"]) for r in rows),
              "method_names":sum(bool(s["method"]) for r in rows for s in r["slots"]),
              "unsupported_typeinfo":unsupported}
    return {"profile":PROFILE,"imagebase":base,"status":"partial" if rows else "unavailable",
            "partial":True,"counts":counts,"reasons":sorted(issues),"classes":rows,
            "limits":[_GENERAL, *(_REASONS[k] for k in sorted(issues))]}


_GENERAL = ("Static evidence only. All RVAs belong to this module. A slot is a code pointer at a declared "
            "start. Table length, source fields and runtime dispatch remain unknown. A name component "
            "can denote an enclosing type or namespace.")
_REASONS = {
    "ambiguous-table": "Several primary tables fit a type. No table was selected.",
    "ambiguous-type-name": "Different metadata objects share a name. Ambiguous associations were omitted.",
    "class-byte-limit": "The class result size limit was reached. Only complete records are shown.",
    "class-limit": "The class count limit was reached.",
    "conflicting-table-symbols": "A table symbol disagrees with its type metadata.",
    "conflicting-type-symbols": "A type symbol disagrees with the stored type name.",
    "empty-function-list": "No local function start was declared in the code section.",
    "fixup-limit": "The limit for chained pointer records was reached.",
    "function-limit": "The function start table exceeds the metadata profile limit.",
    "function-start-encoding": "The function start table has an unsupported encoding.",
    "invalid-metadata": "The loader metadata could not be read consistently.",
    "invalid-parent-chain": "A repeated or excessively deep parent chain was omitted.",
    "method-symbol-unavailable": "Some code pointers lack an unambiguous method name and owner.",
    "missing-constant-fixups": "The constant segment has no usable chained fixup table.",
    "missing-loader-data": "Chained fixups and a local function start table are required for this profile.",
    "missing-type-information": "Some named tables have no RTTI. Their parent relationships remain unknown.",
    "multiple-or-virtual-bases": "Multiple or virtual inheritance metadata is outside this single-base profile.",
    "name-limit": "The symbol table or name data exceeds the metadata profile limit.",
    "no-class-evidence": "No supported type information or named virtual table was verified.",
    "no-constant-section": "This image lacks the code and constant sections required by this profile.",
    "slot-limit": "The virtual table slot limit was reached.",
    "table-limit": "The number of potential tables exceeds the metadata profile limit.",
    "table-symbol-unavailable": "Tables without matching symbols are candidates identified by RTTI and pointers.",
    "table-unavailable": "A type has no unambiguous table with a declared function start.",
    "type-limit": "The number of type information bindings exceeds the metadata profile limit.",
    "unknown-parent": "A single-base descriptor refers to an unverified parent.",
    "unsupported-fixups": "This profile requires uncompressed arm64 64_OFFSET chained pointers.",
    "unsupported-image": "This C++ profile supports ordinary arm64 Mach-O executables and libraries only.",
    "unsupported-layout": "The image layout falls outside the supported Mach-O profile.",
    "unsupported-type-name": "A type name falls outside the supported plain Itanium identifiers.",
}


def _identity(store, pid, mid):
    with store.db() as db:
        row = catalog._member(db, pid, mid)
        module = {k: row[k] for k in ("mid", "profile", "sha256", "architecture", "format", "size")}
    if (module["mid"] != mid or
            identity(module["profile"], module["sha256"], module["architecture"], module["format"]) != mid):
        raise ValueError("The selected module identity is inconsistent.")
    return module


def _checked(store, module, stopped):
    """Observe one file descriptor. Recheck the staged name before exposing any evidence."""
    path = store.blob(module)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        initial = os.fstat(stream.fileno())
        if not stat.S_ISREG(initial.st_mode) or initial.st_size != module["size"]:
            raise ValueError("The staged module no longer matches its size.")
        hashed = hashlib.sha256()
        remaining = initial.st_size
        while remaining:
            if stopped():
                raise InterruptedError("Class observation cancelled.")
            block = stream.read(min(remaining, 1 << 20))
            if not block:
                raise ValueError("The staged module is incomplete.")
            hashed.update(block)
            remaining -= len(block)
        if hashed.hexdigest() != module["sha256"]:
            raise ValueError("The staged module no longer matches the selected build.")
        result = inspect(_File(stream, set(), stopped), stopped)
        for current in (os.fstat(stream.fileno()), path.lstat()):
            if (not os.path.samestat(initial, current) or initial.st_size != current.st_size
                    or initial.st_ctime_ns != current.st_ctime_ns or initial.st_mtime_ns != current.st_mtime_ns):
                raise ValueError("The staged module changed during type observation.")
        return result


def _serial(store, pid, mid, stopped):
    # Share the preview gate so two expensive digest reads cannot race.
    from .deep_preview import _PREVIEW
    module = _identity(store, pid, mid)
    if module["format"] != "Mach-O" or module["architecture"] != "arm64":
        result = _result(None, [], {"unsupported-image"})
    else:
        while not stopped():
            if _PREVIEW.acquire(timeout=0.1):
                try:
                    result = _checked(store, module, stopped)
                except InterruptedError:
                    raise
                except OSError as exc:
                    raise ValueError("The staged module is unavailable.") from exc
                finally:
                    _PREVIEW.release()
                break
        else:
            raise InterruptedError("Class observation cancelled.")
    if stopped():
        raise InterruptedError("Class observation cancelled.")
    if _identity(store, pid, mid) != module:
        raise ValueError("The selected module changed during type observation.")
    return dict(result, module=mid, sha256=module["sha256"])


async def classes(store, pid, mid):
    """Opt in to read-only C++ observations for a single project member."""
    stop = threading.Event()
    try:
        return await asyncio.to_thread(_serial, store, pid, mid, stop.is_set)
    finally:
        stop.set()
