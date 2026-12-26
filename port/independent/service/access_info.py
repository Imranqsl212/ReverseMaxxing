# SPDX-License-Identifier: MIT
"""Observed parameter-relative reads and writes from a function's High P-code.

This view is deliberately narrower than a type declaration. Neither a memory
operation nor its width establishes an object's original layout or semantics.
"""
from collections import Counter

MAX_OPERATIONS = 1024
MAX_STEPS = 8192
MAX_DEPTH = 12
MAX_OFFSET = 1 << 24
MAX_UNBOUND = 128


def _constant(node):
    if node is None or not node.isConstant():
        return None
    width = int(node.getSize()) * 8
    if not 0 < width <= 64:
        return None
    raw = int(node.getOffset()) & ((1 << width) - 1)
    return raw - (1 << width) if raw >= 1 << (width - 1) else raw


def _scaled(node):
    """A variable term can have a scale, but is never a fixed offset."""
    op = node.getDef()
    if op is None or op.getNumInputs() != 2:
        return None
    kind = str(op.getMnemonic())
    if kind == "INT_MULT":
        a, b = op.getInput(0), op.getInput(1)
        if a.isConstant() != b.isConstant():
            return _constant(a if a.isConstant() else b)
    if kind == "INT_LEFT" and not op.getInput(0).isConstant():
        shift = _constant(op.getInput(1))
        if shift is not None and 0 < shift <= 16:
            return 1 << shift
    return None


def _advance(cursor, candidate, width):
    """Recognize the back edge of p = phi(initial, p + step).

    The cursor must be the same SSA value, not just a value with the same
    address, register or high symbol. The step counts bytes. Reject arbitrary
    joins and any change of width, sign of the stride or number of indices.
    """
    if candidate is None or candidate.isConstant() or candidate.getSize() != width:
        return None
    op = candidate.getDef()
    if op is None:
        return None
    kind, count = str(op.getMnemonic()), op.getNumInputs()
    # A compiler may materialize one copy on the incoming edge. It must be
    # an exact copy, not an alias, an extension or an INDIRECT after a call.
    if kind == "COPY" and count == 1:
        copy = op.getInput(0)
        if copy is None or copy.isConstant() or copy.getSize() != width:
            return None
        op = copy.getDef()
        if op is None:
            return None
        kind, count = str(op.getMnemonic()), op.getNumInputs()
    if kind == "PTRADD" and count == 3:
        base = op.getInput(0)
        units, stride = _constant(op.getInput(1)), _constant(op.getInput(2))
        if units is None or stride is None or stride <= 0:
            return None
        step = units * stride
    elif kind == "INT_ADD" and count == 2:
        base, delta = op.getInput(0), op.getInput(1)
        if base.isConstant():
            base, delta = delta, base
        step = _constant(delta)
    else:
        return None
    if (step is None or not 0 < step <= 65536 or base is None or base.isConstant()
            or base.getSize() != width or base.getUniqueId() != cursor.getUniqueId()):
        return None
    return step


class AccessInfo:
    """Trace one bounded, width-preserving expression to an input symbol."""
    def __init__(self, parameters, space, pointer_size, instructions):
        # IDs are local to a single decompilation. Neither side of a
        # many-to-one binding identifies a parameter, even in input order.
        pairs = [(p["symbol_id"], p["index"]) for p in parameters]
        symbols = Counter(key for key, _ in pairs)
        indices = Counter(index for _, index in pairs)
        self.params = {key: index for key, index in pairs
                       if isinstance(key, str) and key and type(index) is int and index >= 0
                       and symbols[key] == indices[index] == 1}
        self.ambiguous = symbols.keys() - self.params.keys()
        self.space = space
        self.width = pointer_size
        self.instructions = instructions
        self.items = []
        self.unresolved = 0
        self.unbound = []
        self.partial = False
        self.remaining = MAX_STEPS

    def _base(self, node):
        self.reason = "unknown"
        offset = 0
        scale = None
        for _ in range(MAX_DEPTH):
            if not self.remaining:
                self.partial = True
                return None
            self.remaining -= 1
            if node is None or node.getSize() != self.width or node.isConstant():
                return None
            op = node.getDef()
            if op is None:
                high = node.getHigh() if node.isInput() else None
                symbol = high.getSymbol() if high is not None else None
                if symbol is None or not symbol.isParameter() or symbol.getSize() != self.width:
                    return None
                key = str(symbol.getId())
                if key in self.ambiguous:
                    self.reason = "ambiguous-parameter"
                    return None
                index = self.params.get(key)
                if index is None or index != symbol.getCategoryIndex() or not 0 <= offset <= MAX_OFFSET:
                    return None
                return index, offset, scale
            kind = str(op.getMnemonic())
            count = int(op.getNumInputs())
            if kind in ("CAST", "COPY") and count == 1:
                node = op.getInput(0)
                continue
            if kind == "MULTIEQUAL" and count == 2 and scale is None:
                # Only one incoming edge may be the direct, constant-stride
                # recurrence. The other must resolve to a unique parameter.
                first, second = op.getInput(0), op.getInput(1)
                a, b = _advance(node, first, self.width), _advance(node, second, self.width)
                if (a is None) == (b is None):
                    self.reason = "merge"
                    return None
                base, scale = (first, b) if a is None else (second, a)
            elif kind == "PTRADD" and count == 3:
                base, index, step = op.getInput(0), op.getInput(1), _constant(op.getInput(2))
                if step is None or not 0 < step <= 65536:
                    return None
                if index.isConstant():
                    units = _constant(index)
                    if units is None:
                        return None
                    offset += step * units
                elif scale is None:
                    scale = step
                else:
                    return None
            elif kind in ("PTRSUB", "INT_ADD", "INT_SUB") and count == 2:
                base, term = op.getInput(0), op.getInput(1)
                if kind == "INT_ADD" and base.isConstant():
                    base, term = term, base
                if term.isConstant():
                    value = _constant(term)
                    if value is None:
                        return None
                    # PTRSUB is the P-code spelling of component selection
                    # within a structure. Its byte displacement is added.
                    offset += -value if kind == "INT_SUB" else value
                elif kind == "INT_ADD" and scale is None:
                    scale = _scaled(term)
                    if scale is None:
                        scale, base = _scaled(base), term
                    if scale is None or not 0 < scale <= 65536:
                        return None
                else:
                    return None
            else:
                # Never follow a load, an arbitrary branch merge, a possible
                # indirect modification or a call.
                self.reason = {"MULTIEQUAL": "merge", "INDIRECT": "indirect", "LOAD": "derived",
                               "CALL": "call", "CALLIND": "call"}.get(kind, "unknown")
                return None
            if abs(offset) > MAX_OFFSET:
                return None
            node = base
        self.partial = True
        return None

    def observe(self, op, row):
        kind = row["opcode"]
        if kind not in ("LOAD", "STORE"):
            return
        if len(self.items) + self.unresolved >= MAX_OPERATIONS or not self.remaining:
            self.partial = True
            return
        self.unresolved += 1
        try:
            space = op.getInput(0)
            if (not space.isConstant() or int(space.getOffset()) != self.space or
                    row["address"] not in self.instructions):
                return
            value = op.getOutput() if kind == "LOAD" else op.getInput(2)
            size = int(value.getSize())
            if not 0 < size <= 4096:
                return
            # STORE has no result. Keep its input's width separate from
            # the display width of the output (absent for this operation).
            if kind == "STORE":
                row["stored_bits"] = size * 8
            located = self._base(op.getInput(1))
            if located is None:
                if len(self.unbound) < MAX_UNBOUND:
                    self.unbound.append({"operation": row["id"], "reason": self.reason})
                else:
                    self.partial = True
                return
            parameter, offset, scale = located
            self.items.append({"parameter": int(parameter), "offset": offset, "scale": scale,
                               "size": size, "operation": row["id"], "address": row["address"],
                               "kind": "read" if kind == "LOAD" else "write"})
            self.unresolved -= 1
        except Exception:
            # Losing optional data is preferable to dropping the listing.
            self.partial = True

    def result(self):
        result = {"items": self.items, "unresolved": self.unresolved, "partial": self.partial}
        if self.unbound:
            result["unbound"] = self.unbound
        return result
