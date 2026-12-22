# SPDX-License-Identifier: MIT
"""Signed and unsigned operations as observed in High P-code.

An opcode describes how a value is used at one site. Its signedness does not
establish an original C declaration. Keep the operation separate from the type
catalog and only name inputs which preserve a parameter's exact bits.
"""
from collections import Counter

_EXTEND = {"INT_ZEXT", "INT_SEXT"}
_SHIFT = {"INT_RIGHT", "INT_SRIGHT"}
_COMPARE = {"INT_LESS", "INT_SLESS", "INT_LESSEQUAL", "INT_SLESSEQUAL"}
_OBSERVED = _EXTEND | _SHIFT | _COMPARE | {"INT_DIV", "INT_SDIV", "INT_REM", "INT_SREM"}
_LIMIT = 1024
_DEPTH = 8


class IntegerUses:
    def __init__(self, parameters, instructions):
        indices = Counter(p["index"] for p in parameters)
        symbols = Counter(p["symbol_id"] for p in parameters)
        self.params = {p["symbol_id"]: p for p in parameters
                       if p["index"] >= 0 and indices[p["index"]] == symbols[p["symbol_id"]] == 1}
        self.instructions = instructions
        self.items = []
        self.definitions = []
        self.definitions_partial = False
        self.partial = False
        self.remaining = 8192

    def _parameter(self, node, size):
        path = []
        while node is not None and node.getSize() == size and not node.isConstant():
            if self.remaining <= 0:
                self.partial = True
                break
            self.remaining -= 1
            parent = node.getDef()
            if parent is None:
                high = node.getHigh() if node.isInput() else None
                symbol = high.getSymbol() if high is not None else None
                if symbol is None or not symbol.isParameter() or symbol.getSize() != size:
                    break
                p = self.params.get(str(symbol.getId()))
                if p and p["index"] == symbol.getCategoryIndex() and p["size"] == size:
                    return {"parameter": p["index"], "path": path}
                break
            kind = str(parent.getMnemonic())
            if kind not in ("COPY", "CAST") or parent.getNumInputs() != 1:
                break
            if len(path) == _DEPTH:
                self.partial = True
                break
            path.append(kind)
            node = parent.getInput(0)
        return {}

    def _operand(self, node):
        size = int(node.getSize())
        if not 1 <= size <= 8:
            raise ValueError("Unsupported integer width")
        bits = size * 8
        if node.isConstant():
            # Signed Java longs and JS doubles are both lossy representations
            # of some unsigned 64-bit literals. Retain the exact bit pattern.
            return {"bits": bits, "raw": hex(int(node.getOffset()) & ((1 << bits) - 1))}
        return {"bits": bits, **self._parameter(node, size)}

    def _definition(self, node, operation, slot, bits):
        """A single SSA definition, without attributing its result to a parameter."""
        try:
            source = node.getDef()
            if source is None:
                return
            target = source.getOutput()
            seq = source.getSeqnum()
            location = seq.getTarget()
            address = hex(int(location.getOffset()) & ((1 << 64) - 1))
            identity = f"{address}:{seq.getTime()}"
            if (target is None or target.getSize() * 8 != bits or node.isInput()
                    or target.getUniqueId() != node.getUniqueId()
                    or not location.isMemoryAddress() or address not in self.instructions
                    or operation == identity):
                self.definitions_partial = True
                return
            self.definitions.append((operation, slot, identity, str(source.getMnemonic()), bits))
        except Exception:
            self.definitions_partial = True

    def observe(self, op, row):
        kind = row["opcode"]
        if kind not in _OBSERVED:
            return
        if len(self.items) >= _LIMIT or row["address"] not in self.instructions:
            self.partial = True
            return
        try:
            count = 1 if kind in _EXTEND else 2
            width = row["width"]
            if op.getNumInputs() != count or width not in range(8, 65, 8):
                self.partial = True
                return
            nodes = [op.getInput(i) for i in range(count)]
            args = [self._operand(node) for node in nodes]
            left = args[0]["bits"]
            if kind in _EXTEND:
                valid = left < width
            elif kind in _SHIFT:
                valid = left == width
            elif kind in _COMPARE:
                valid = width == 8 and left == args[1]["bits"]
            else:
                valid = width == left == args[1]["bits"]
            if valid:
                self.items.append({"operation": row["id"], "inputs": args})
                for i, arg in enumerate(args):
                    if "raw" not in arg and "parameter" not in arg:
                        self._definition(nodes[i], row["id"], i, arg["bits"])
            else:
                self.partial = True
        except Exception:
            # Optional display evidence must never cost the user the listing.
            self.partial = True

    def result(self, operations=()):
        result = {"items": self.items, "partial": self.partial}
        if self.definitions:
            catalog = {}
            for item in operations:
                key = item["id"]
                catalog[key] = None if key in catalog else item
            found = []
            incomplete = self.definitions_partial
            for operation, slot, identity, code, bits in self.definitions:
                row = catalog.get(identity)
                if (not catalog.get(operation) or not row or row.get("opcode") != code
                        or row.get("width") != bits or row.get("address") != identity.split(":")[0]):
                    incomplete = True
                    continue
                found.append({"operation": operation, "input": slot, "source": identity})
            result["definitions"] = found
            if incomplete:
                result["definitions_partial"] = True
        elif self.definitions_partial:
            result["definitions_partial"] = True
        return result
