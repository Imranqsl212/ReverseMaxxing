# SPDX-License-Identifier: MIT
"""Read a bounded type graph from the current function, without altering the program.

Use numeric links for recursive types. Do not return source file paths or comments.
A declaration's origin and the decompiler's deductions are kept separate.
"""
from itertools import islice


MAX_TYPES = 256
MAX_FIELDS = 512
MAX_ENUM_VALUES = 512
MAX_ARGUMENTS = 256
MAX_VARIABLES = 256
MAX_SYMBOLS = 2048
MAX_LABEL = 200
MAX_DEPTH = 12
MAX_JAVA_COMPONENTS = 4096


def _text(value):
    return str(value)[:MAX_LABEL] if value is not None else ""


def _enum_decimal(raw, size, state):
    """Interpret a Java long only when the enum has an explicit signed state."""
    value = int(raw)
    if state in ("SIGNED", "UNSIGNED"):
        if not 1 <= size <= 8:
            raise ValueError("Unknown enum width")
        extent = 1 << (size * 8)
        # A negative long can contain the sign-extended bit pattern of an
        # unsigned value. Reject values that cannot fit instead of wrapping.
        if not -(extent // 2) <= value < (extent // 2 if state == "SIGNED" else extent):
            raise ValueError("Enumerator does not fit its width")
        if state == "UNSIGNED" and value < 0:
            value += extent
    return str(value)


def _origin(source):
    name = _text(source.name() if hasattr(source, "name") else source)
    return {"IMPORTED": "imported", "USER_DEFINED": "user",
            "ANALYSIS": "analysis"}.get(name.upper(), "inferred")


def _provenance(dtype):
    """Only classify debug formats explicitly named by Ghidra's type manager."""
    category = _text(dtype.getCategoryPath()).upper().strip("/").split("/")[0]
    return category if category in ("DWARF", "PDB") else None


def _size(dtype):
    # Ghidra returns a one-byte placeholder both for a zero-element array
    # and for a forward declaration. Only the former has a known size.
    if hasattr(dtype, "isNotYetDefined") and dtype.isNotYetDefined():
        return -1
    if hasattr(dtype, "isZeroLength") and dtype.isZeroLength():
        return 0
    return int(dtype.getLength())


def _gaps(members, size):
    """Whole bytes not covered by any defined member. Their purpose is unknown."""
    cursor, gaps = 0, []
    for field in sorted(members, key=lambda m: m["offset"]):
        offset, length = field["offset"], field["size"]
        if length < 0 or offset < 0 or offset + length > size:
            return None
        if not length:
            continue
        if cursor < offset:
            gaps.append({"offset": cursor, "size": offset - cursor})
        # Several bit fields or union members can cover the same bytes.
        cursor = max(cursor, offset + length)
    if cursor < size:
        gaps.append({"offset": cursor, "size": size - cursor})
    return gaps


class _Catalog:
    def __init__(self, kinds):
        self.kinds = kinds
        self.types = []
        self.seen = {}
        self.fields_left = MAX_FIELDS
        self.values_left = MAX_ENUM_VALUES
        self.arguments_left = MAX_ARGUMENTS
        self.partial = False

    def read(self, fetch, default=None):
        """An unavailable property must not erase independent evidence."""
        try:
            return fetch()
        except Exception:
            self.partial = True
            return default

    def label(self, value):
        name = str(value) if value is not None else ""
        if len(name) <= MAX_LABEL:
            return name
        self.partial = True
        # Long names often differ in their suffix. Mark the omitted middle.
        head = MAX_LABEL // 2
        tail = MAX_LABEL - head - 1
        return name[:head] + "…" + name[-tail:]

    def symbols(self, table):
        # The Java iterator itself can fail after returning valid symbols.
        try:
            yield from islice(table.getSymbols(), MAX_SYMBOLS + 1)
        except Exception:
            self.partial = True

    def ref(self, dtype, depth=0):
        if dtype is None:
            return None
        try:
            kind = next((name for name, cls in self.kinds if isinstance(dtype, cls)), "scalar")
            size = _size(dtype)
            # Categories stay private. Equal short names do not identify a type.
            key = (str(dtype.getPathName()), size, kind)
        except Exception:
            self.partial = True
            return None
        if key in self.seen:
            return self.seen[key]
        if depth >= MAX_DEPTH or len(self.types) >= MAX_TYPES:
            self.partial = True
            return None
        item = {"kind": "scalar" if kind == "integer" else kind, "size": size,
                "name": self.read(lambda: self.label(dtype.getDisplayName()), ""),
                "debug": self.read(lambda: _provenance(dtype))}
        index = len(self.types)
        self.seen[key] = index
        self.types.append(item)
        try:
            if kind in ("pointer", "array", "alias"):
                if kind == "array":
                    count = self.read(lambda: int(dtype.getNumElements()))
                    stride = self.read(lambda: int(dtype.getElementLength()))
                    if count is not None and count >= 0:
                        item["count"] = count
                    else:
                        self.partial = True
                    if (stride is None or stride <= 0 or
                            ("count" in item and size >= 0 and count * stride != size)):
                        self.partial = True
                    else:
                        item["element_size"] = stride
                target = item["target"] = self.ref(dtype.getDataType(), depth + 1)
                if kind == "alias" and target is not None and "signed" in self.types[target]:
                    item["signed"] = self.types[target]["signed"]
            elif kind == "integer":
                item["signed"] = bool(dtype.isSigned())
            elif kind == "enum":
                self._enumerators(item, dtype)
            elif kind in ("struct", "union"):
                self._members(item, dtype, depth)
            elif kind == "function":
                self._prototype(item, dtype, depth)
        except Exception:
            # Preserve the rest of the catalog when one extension type fails.
            self.partial = True
        return index

    def _enumerators(self, item, dtype):
        count = int(dtype.getCount())
        item.update(values=[], count=count)
        # Enum.isSigned() also returns false for NONE. Never convert that to
        # evidence of unsignedness. Ghidra infers the state from the values.
        state = self.read(lambda: str(dtype.getSignedState()))
        if state in ("SIGNED", "UNSIGNED"):
            item["signed"] = state == "SIGNED"
        elif state != "NONE":
            self.partial = True
        if count > MAX_JAVA_COMPONENTS or not self.values_left:
            self.partial |= bool(count)
            return
        # getValues() would collapse aliases. Keep decimal strings in JSON
        # without ever rounding through a JavaScript Number.
        for name in islice(dtype.getNames(), self.values_left):
            self.values_left -= 1
            value = self.read(lambda: _enum_decimal(dtype.getValue(name), item["size"], state))
            if value is not None:
                item["values"].append({"name": self.label(name), "value": value})
        self.partial |= len(item["values"]) != count

    def _members(self, item, dtype, depth):
        count = int(dtype.getNumDefinedComponents())
        item.update(members=[], count=count)
        # Avoid materialising pathological Java arrays in the Python bridge.
        if count > MAX_JAVA_COMPONENTS or not self.fields_left:
            self.partial |= bool(count)
            return
        for field in dtype.getDefinedComponents():
            if not self.fields_left:
                self.partial = True
                break
            self.fields_left -= 1
            row = self.read(lambda: self._member(field, depth))
            if row is not None:
                item["members"].append(row)
        # getDefinedComponents omits placeholder bytes. A truncated table
        # must never turn omitted members into apparent padding.
        if len(item["members"]) != count:
            self.partial = True
        elif count and item["size"] >= 0:
            gaps = _gaps(item["members"], item["size"])
            if gaps is None:
                self.partial = True
            else:
                item["gaps"] = gaps

    def _member(self, field, depth):
        base = field.getDataType()
        row = {"name": self.label(field.getFieldName()), "offset": int(field.getOffset()),
               "size": int(field.getLength())}
        if field.isBitFieldComponent():
            start, bits = int(base.getBitOffset()), int(base.getBitSize())
            if start < 0 or bits < 0 or start + bits > 8 * row["size"]:
                # Skipping an invalid member also prevents deriving false gaps.
                raise ValueError("Bit field exceeds its storage")
            row.update(bit_offset=start, bits=bits)
            base = base.getBaseDataType()
        row["ref"] = self.ref(base, depth + 1)
        return row

    def _prototype(self, item, dtype, depth):
        item["return_ref"] = self.ref(self.read(lambda: dtype.getReturnType()), depth + 1)
        variadic = self.read(lambda: bool(dtype.hasVarArgs()))
        if variadic is not None:
            item["variadic"] = variadic
        if not self.arguments_left:
            self.partial = True
            return
        arguments = dtype.getArguments()
        item.update(parameters=[], count=len(arguments))
        for argument in arguments:
            if not self.arguments_left:
                self.partial = True
                break
            self.arguments_left -= 1
            item["parameters"].append({"name": self.read(lambda: self.label(argument.getName()), ""),
                                       "ref": self.ref(self.read(lambda: argument.getDataType()), depth + 1)})


def _describe(fn, high, kinds, *, catalog=None):
    catalog = catalog or _Catalog(kinds)
    variables = []
    signature = catalog.read(lambda: _origin(fn.getSignatureSource()), "inferred")

    def add(role, name, dtype, source):
        if dtype is not None:
            variables.append(dict(role=role, name=catalog.label(name), ref=catalog.ref(dtype), source=source))
        else:
            catalog.partial = True

    explicit = signature in ("imported", "user")
    result = None
    if not explicit and high is not None:
        result = catalog.read(lambda: high.getFunctionPrototype().getReturnType())
    if result is not None:
        add("return", "", result, "inferred")
    else:
        add("return", "", catalog.read(lambda: fn.getReturnType()), signature)
    symbols = catalog.read(lambda: high.getLocalSymbolMap()) if high is not None else None
    # Prefer the program's declared signature when available. An optimized
    # argument may have no corresponding symbol left in the high-level view.
    declared = explicit or symbols is None
    count = catalog.read(lambda: int(fn.getParameterCount() if declared else symbols.getNumParams()), 0)
    param_limit = MAX_VARIABLES - len(variables)
    for i in range(min(count, param_limit)):
        value = catalog.read(lambda: fn.getParameter(i) if declared else symbols.getParamSymbol(i))
        if value is not None:
            add("parameter", catalog.read(lambda: value.getName()), catalog.read(lambda: value.getDataType()),
                signature if declared else "inferred")
        else:
            catalog.partial = True
    catalog.partial |= count > param_limit
    if symbols is not None:
        # getSymbols() is not in declaration order. Register local types in
        # a repeatable order *before* allocating their numeric references.
        # Leave the return value and positional parameters in ABI order.
        locals_to_add = []
        for i, value in enumerate(catalog.symbols(symbols)):
            if i == MAX_SYMBOLS:
                catalog.partial = True
                break
            if not catalog.read(lambda: value.isParameter(), True):
                if len(variables) + len(locals_to_add) >= MAX_VARIABLES:
                    catalog.partial = True
                    break
                name = catalog.read(lambda: str(value.getName()), "")
                dtype = catalog.read(lambda: value.getDataType())
                if dtype is None:
                    catalog.partial = True
                    continue
                locals_to_add.append((name, dtype))

        def order(item):
            name, dtype = item
            return (name, catalog.read(lambda: str(dtype.getDisplayName()), ""),
                    catalog.read(lambda: int(dtype.getLength()), -1),
                    catalog.read(lambda: str(dtype.getPathName()), ""))

        for name, dtype in sorted(locals_to_add, key=order):
            add("local", name, dtype, "inferred")
    return {"variables": variables, "types": catalog.types, "partial": catalog.partial}


def function_types(fn, high):
    """Keep one bounded type graph for both the signature and exact source spans."""
    # Import only in the worker, after the JVM has been started. One unsupported
    # extension type should never discard the rest of a function's listing.
    try:
        from ghidra.program.model.data import (
            AbstractIntegerDataType, Array, Enum, FunctionDefinition, Pointer, Structure, TypeDef, Union
        )
        classes = (("pointer", Pointer), ("array", Array), ("alias", TypeDef),
                   ("struct", Structure), ("union", Union), ("enum", Enum),
                   ("integer", AbstractIntegerDataType), ("function", FunctionDefinition))
        catalog = _Catalog(classes)
        return _describe(fn, high, classes, catalog=catalog), catalog
    except Exception:
        return {"variables": [], "types": [], "partial": True}, None


def describe_types(fn, high):
    return function_types(fn, high)[0]
