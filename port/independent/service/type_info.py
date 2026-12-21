# SPDX-License-Identifier: MIT
"""Read a bounded type graph from the current function, without altering the program.

Use numeric links for recursive types. Do not return source file paths or comments.
A declaration's origin and the decompiler's deductions are kept separate.
"""
from itertools import islice


MAX_TYPES = 256
MAX_FIELDS = 512
MAX_VARIABLES = 256
MAX_DEPTH = 12


def _text(value):
    return str(value)[:200] if value is not None else ""


def _origin(source):
    name = _text(source.name() if hasattr(source, "name") else source)
    return {"IMPORTED": "imported", "USER_DEFINED": "user",
            "ANALYSIS": "analysis"}.get(name.upper(), "inferred")


def _provenance(dtype):
    """Only classify debug formats explicitly named by Ghidra's type manager."""
    category = _text(dtype.getCategoryPath()).upper().strip("/").split("/")[0]
    return category if category in ("DWARF", "PDB") else None


class _Catalog:
    def __init__(self, kinds):
        self.kinds = kinds
        self.types = []
        self.seen = {}
        self.fields_left = MAX_FIELDS
        self.partial = False

    def ref(self, dtype, depth=0):
        if dtype is None:
            return None
        # Do not conflate two different structures with the same short name.
        key = (str(dtype.getPathName()), int(dtype.getLength()))
        if key in self.seen:
            return self.seen[key]
        if depth >= MAX_DEPTH or len(self.types) >= MAX_TYPES:
            self.partial = True
            return None
        kind = next((name for name, cls in self.kinds if isinstance(dtype, cls)), "scalar")
        item = {"kind": kind, "name": _text(dtype.getDisplayName()), "size": key[1],
                "debug": _provenance(dtype)}
        index = len(self.types)
        self.seen[key] = index
        self.types.append(item)
        if kind in ("pointer", "array", "alias"):
            if kind == "array":
                item["count"] = int(dtype.getNumElements())
            item["target"] = self.ref(dtype.getDataType(), depth + 1)
        elif kind in ("struct", "union"):
            count = int(dtype.getNumDefinedComponents())
            item.update(members=[], count=count)
            # getDefinedComponents excludes placeholder bytes in padded structs.
            # Avoid materialising pathological Java arrays in the Python bridge.
            if count > 4096 or not self.fields_left:
                self.partial |= bool(count)
                return index
            for field in dtype.getDefinedComponents():
                if not self.fields_left:
                    self.partial = True
                    break
                self.fields_left -= 1
                base = field.getDataType()
                row = {"name": _text(field.getFieldName()), "offset": int(field.getOffset()),
                       "size": int(field.getLength()), "ref": self.ref(base, depth + 1)}
                if field.isBitFieldComponent():
                    row.update(bit_offset=int(base.getBitOffset()), bits=int(base.getBitSize()))
                item["members"].append(row)
        return index


def _describe(fn, high, kinds):
    catalog = _Catalog(kinds)
    variables = []
    signature = _origin(fn.getSignatureSource())

    def add(role, name, dtype, source):
        if dtype is not None:
            variables.append(dict(role=role, name=_text(name), ref=catalog.ref(dtype), source=source))

    explicit = signature in ("imported", "user")
    if explicit or high is None:
        add("return", "", fn.getReturnType(), signature)
    else:
        add("return", "", high.getFunctionPrototype().getReturnType(), "inferred")
    symbols = high.getLocalSymbolMap() if high is not None else None
    # Prefer the program's declared signature when available. An optimized
    # argument may have no corresponding symbol left in the high-level view.
    count = int(fn.getParameterCount() if explicit or symbols is None else symbols.getNumParams())
    param_limit = MAX_VARIABLES - len(variables)
    for i in range(min(count, param_limit)):
        if explicit or symbols is None:
            value, source = fn.getParameter(i), signature
        else:
            value, source = symbols.getParamSymbol(i), "inferred"
        if value is not None:
            add("parameter", value.getName(), value.getDataType(), source)
    catalog.partial |= count > param_limit
    if symbols is not None:
        for i, value in enumerate(islice(symbols.getSymbols(), 2049)):
            if i == 2048:
                catalog.partial = True
                break
            if not value.isParameter():
                if len(variables) >= MAX_VARIABLES:
                    catalog.partial = True
                    break
                add("local", value.getName(), value.getDataType(), "inferred")
    return {"variables": variables, "types": catalog.types, "partial": catalog.partial}


def describe_types(fn, high):
    # Import only in the worker, after the JVM has been started. One unsupported
    # extension type should never discard the rest of a function's listing.
    try:
        from ghidra.program.model.data import Array, Pointer, TypeDef, Structure, Union
        classes = (("pointer", Pointer), ("array", Array), ("alias", TypeDef),
                   ("struct", Structure), ("union", Union))
        return _describe(fn, high, classes)
    except Exception:
        return {"variables": [], "types": [], "partial": True}
