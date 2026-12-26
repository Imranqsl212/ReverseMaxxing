# SPDX-License-Identifier: MIT
"""Optional read-only DWARF qualifiers for declared pointer parameters.

The decompiler can represent a pointer-to-const and a pointer-to-writable
object with one DataType. Qualifiers therefore live on a particular parameter,
never on that shared type. Only embedded sections of the current program are
read, with no source paths or external symbol files.
"""
import time

_NAMES = {"DW_TAG_const_type": "const", "DW_TAG_volatile_type": "volatile",
          "DW_TAG_restrict_type": "restrict"}
_BASES = {"DW_TAG_base_type": "scalar", "DW_TAG_structure_type": "struct",
          "DW_TAG_union_type": "union", "DW_TAG_enumeration_type": "enum"}
_ORDER = ("const", "volatile", "restrict")
_MAX_INFO = 512 * 1024
_MAX_SECTIONS = 4 * 1024 * 1024
_MAX_FUNCTIONS = 4096
_MAX_ENTRIES = 49152
_MAX_PARAMETERS = 128
_DEPTH = 8


def _shape(graph, ref):
    """Find pointer widths in the existing graph without mutating type aliases."""
    slots = graph["types"]
    sizes = []
    seen = set()
    for _ in range(32):
        if type(ref) is not int or not 0 <= ref < len(slots) or ref in seen:
            return None
        seen.add(ref)
        entry = slots[ref]
        if not isinstance(entry, dict):
            return None
        kind = entry.get("kind")
        size = entry.get("size")
        if kind == "pointer":
            if type(size) is not int or size <= 0 or len(sizes) >= _DEPTH:
                return None
            sizes.append(size)
        elif kind != "alias":
            if sizes and kind in _BASES.values() and type(size) is int and size > 0:
                return sizes, kind, size
            return None
        ref = entry.get("target")
    return None


def _layers(node, pointer_size, byte_size):
    marks, widths, seen = [set()], [], set()
    for _ in range(32):
        if node is None:
            break
        offset = int(node.getOffset())
        if offset in seen:
            break
        seen.add(offset)
        tag = str(node.getTag().name())
        if tag in _NAMES:
            marks[-1].add(_NAMES[tag])
        elif tag == "DW_TAG_pointer_type":
            width = int(node.getUnsignedLong(byte_size, pointer_size))
            if width <= 0 or len(widths) >= _DEPTH:
                break
            widths.append(width)
            marks.append(set())
        elif tag != "DW_TAG_typedef":
            if tag in _BASES and widths:
                leaf_size = int(node.getUnsignedLong(byte_size, -1))
                if leaf_size > 0:
                    return ((widths, _BASES[tag], leaf_size),
                            [[q for q in _ORDER if q in group] for group in marks])
            break
        node = node.getTypeRef()
    return None


def _embedded(program):
    total = 0
    sections = set()
    for block in program.getMemory().getBlocks():
        name = str(block.getName())
        if not name.startswith(".debug_"):
            continue
        size = int(block.getSize())
        total += size
        if (name in sections or size <= 0 or total > _MAX_SECTIONS or
                name == ".debug_info" and size > _MAX_INFO):
            return False
        sections.add(name)
    return {".debug_info", ".debug_abbrev"}.issubset(sections)


def _index(program):
    import pyghidra
    from ghidra.app.util.bin.format.dwarf import DWARFProgram, DWARFImportOptions, DWARFTag
    from ghidra.app.util.bin.format.dwarf.sectionprovider import BaseSectionProvider
    from ghidra.app.util.bin.format.dwarf.attribs import DWARFAttributeId as Attr

    entries = {}
    pointer_size = int(program.getDefaultPointerSize())
    deadline = time.monotonic() + 2
    # Use the program memory provider directly. Do not resolve dSYM links,
    # separate debug files, or filenames recorded by an external compiler.
    dwarf = DWARFProgram(program, DWARFImportOptions(), BaseSectionProvider(program))
    try:
        dwarf.init(pyghidra.task_monitor(2))
        if int(dwarf.getTotalAggregateCount()) > _MAX_ENTRIES:
            return {}
        container = dwarf.getDIEContainer()
        # Iterate concrete entries. allAggregates() omits some subprograms
        # when callers refer to their DIEs in optimized code.
        for i, die in enumerate(container):
            if i >= _MAX_ENTRIES or time.monotonic() > deadline:
                return {}
            if die.getTag() != DWARFTag.DW_TAG_subprogram:
                continue
            fn = container.getAggregate(die)
            pc = fn.getPCRange()
            if pc is None or pc.isEmpty():
                continue
            address = hex(int(dwarf.getCodeAddress(pc.getFrom()).getOffset()) & ((1 << 64) - 1))
            if address in entries:
                # Do not choose an arbitrary declaration for a shared address.
                entries[address] = None
                continue
            if len(entries) >= _MAX_FUNCTIONS:
                return {}
            entries[address] = None
            name = str(fn.getName() or "")
            params = fn.getFunctionParamList()
            if not name or len(name) > 384 or not 0 < len(params) <= _MAX_PARAMETERS:
                continue
            args = []
            for item in params:
                label = str(item.getName() or "")
                if not label or len(label) > 200 or any(arg[0] == label for arg in args):
                    break
                shape = _layers(item.getTypeRef(), pointer_size, Attr.DW_AT_byte_size)
                args.append((label, hex(int(item.getOffset())), shape))
            if len(args) == len(params) and any(arg[2] for arg in args):
                entries[address] = (name, hex(int(fn.getOffset())), args)
        return entries
    finally:
        dwarf.close()


class PointerQualifiers:
    """At most one bounded pass over embedded data per open program."""
    def __init__(self):
        self.entries = None

    def attach(self, program, address, name, graph):
        if (not isinstance(graph, dict) or graph.get("partial") or
                not isinstance(graph.get("variables"), list) or
                not isinstance(graph.get("types"), list)):
            return
        if any(not isinstance(v, dict) or "role" not in v for v in graph["variables"]):
            return
        params = [v for v in graph["variables"] if v["role"] == "parameter"]
        if (not 0 < len(params) <= _MAX_PARAMETERS or
                any(v.get("source") != "imported" or not v.get("name") for v in params)):
            return
        shapes = [_shape(graph, v.get("ref")) for v in params]
        if not any(shapes):
            return
        if self.entries is None:
            self.entries = {}
            try:
                if _embedded(program):
                    self.entries = _index(program)
            except Exception:
                # Unsupported metadata cannot invalidate the original listing.
                return
        hit = self.entries.get(address)
        if not hit:
            return
        label, function_die, values = hit
        if name != label or [p["name"] for p in params] != [v[0] for v in values]:
            return
        for param, shape, (_, parameter_die, info) in zip(params, shapes, values):
            if info and info[0] == shape:
                param["dwarf"] = {"function_die": function_die, "parameter_die": parameter_die,
                                  "qualifiers": info[1]}
