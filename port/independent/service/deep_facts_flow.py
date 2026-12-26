# SPDX-License-Identifier: MIT
"""Local High P-code operands and operation semantics for Deep Analysis.

All references stop at the current body. Only exact SSA definitions preserve a
dependency. Copying a value, changing its interpretation and calculating a new
value are distinct steps. No inference depends on the text of a name or on
executing a decompiled expression.
"""
from collections import Counter, defaultdict
import re


_EXTEND = {"INT_SEXT", "INT_ZEXT"}
_COMPARE = {"INT_SLESS", "INT_SLESSEQUAL", "INT_LESS", "INT_LESSEQUAL"}
_SHIFT = {"INT_SRIGHT", "INT_RIGHT"}
_DIVIDE = {"INT_SDIV", "INT_DIV", "INT_SREM", "INT_REM"}
_SIGNED = {"INT_SEXT", "INT_SLESS", "INT_SLESSEQUAL", "INT_SDIV", "INT_SREM",
           "INT_SRIGHT", "FLOAT_INT2FLOAT"}
_TYPED = _EXTEND | _COMPARE | _SHIFT | _DIVIDE | {"FLOAT_INT2FLOAT"}
_FLOAT = {"FLOAT_TRUNC": "toward-zero", "FLOAT_FLOOR": "toward-negative",
          "FLOAT_CEIL": "toward-positive", "FLOAT_ROUND": "nearest"}
_ID = re.compile(r"(0x[0-9a-f]{1,16}):-?[0-9]{1,10}")
_HEX = re.compile(r"0x[0-9a-f]{1,16}")
_MAX_DEPTH = 12
_MAX_VISITS = 32768


def _int(value, lo=0, hi=32768):
    return type(value) is int and lo <= value <= hi


def _bits(size):
    return _int(size, 8) and size % 8 == 0


def _shape(code, width, sizes):
    """Check semantics for every opcode that supports a scalar inference."""
    if code in _COMPARE:
        return width == 8 and len(sizes) == 2 and sizes[0] == sizes[1]
    if code in _EXTEND:
        return len(sizes) == 1 and width is not None and sizes[0] < width
    if code in _SHIFT:
        return len(sizes) == 2 and sizes[0] == width
    if code in _DIVIDE or code in ("INT_ADD", "INT_SUB", "INT_MULT", "INT_AND"):
        return sizes == [width, width]
    if code in ("COPY", "CAST", "MULTIEQUAL"):
        return bool(sizes) and (len(sizes) == 1 or code == "MULTIEQUAL") and all(
            n == width for n in sizes)
    if code == "SUBPIECE":
        return len(sizes) == 2 and width is not None and width < sizes[0]
    if code == "PIECE":
        return len(sizes) == 2 and sum(sizes) == width
    if code in _FLOAT or code == "FLOAT_INT2FLOAT":
        return len(sizes) == 1 and width is not None
    return True


def signed_use(opcode, slot):
    """A shift count does not inherit the signedness of the shifted value."""
    if opcode not in _TYPED or (slot != 0 and opcode in _SHIFT):
        return None
    return opcode in _SIGNED


def _literal(arg):
    return int(arg["raw"], 16) if "raw" in arg else None


def _quotient(a, b):
    # Use integer arithmetic even for 64-bit extrema.
    value = abs(a) // abs(b)
    return -value if (a < 0) != (b < 0) else value


def _division_range(code, width, divisor):
    if not divisor:
        return None
    if code == "INT_DIV":
        return 0, ((1 << width) - 1) // divisor
    if code == "INT_REM":
        return 0, divisor - 1
    top = 1 << (width - 1)
    if divisor >= top:
        divisor -= 2 * top
    if divisor == -1:
        return None
    if code == "INT_SREM":
        return 1 - abs(divisor), abs(divisor) - 1
    return sorted((_quotient(-top, divisor), _quotient(top - 1, divisor)))


def transform(op):
    """Derive the range of one operation only, before any later conversion."""
    code, args, width = op["opcode"], op["inputs"], op["width"]
    if not args or not width or width > 64 or args[0]["bits"] > 64:
        return None
    bits = args[0]["bits"]
    row = {"input_bits": bits, "output_bits": width, "signed": signed_use(code, 0)}
    bounds = None
    if code in _EXTEND:
        row["effect"] = "sign-extend" if code == "INT_SEXT" else "zero-extend"
        bounds = ((-(1 << (bits - 1)), (1 << (bits - 1)) - 1)
                  if code == "INT_SEXT" else (0, (1 << bits) - 1))
    elif code in _DIVIDE:
        divisor = _literal(args[1])
        row["effect"] = "divide" if code.endswith("DIV") else "remainder"
        if code.endswith("DIV"):
            row["rounding"] = "toward-zero" if code == "INT_SDIV" else "floor"
        if divisor is not None:
            row["constant"] = args[1]["raw"]
            bounds = _division_range(code, width, divisor)
    elif code in _SHIFT:
        distance = _literal(args[1])
        row["effect"] = "arithmetic-right" if code == "INT_SRIGHT" else "logical-right"
        if distance is not None and 0 <= distance < width:
            row["distance"] = distance
            row["rounding"] = "floor"
            if code == "INT_SRIGHT":
                top = 1 << (width - 1 - distance)
                bounds = -top, top - 1
            else:
                bounds = 0, (1 << (width - distance)) - 1
    elif code == "SUBPIECE":
        offset = _literal(args[1])
        if offset is None or 8 * offset + width > bits:
            return None
        row.update(effect="truncate" if offset == 0 else "slice", bit_offset=8 * offset)
    elif code == "PIECE":
        row.update(effect="concatenate", low_bits=args[1]["bits"])
    elif code == "INT_AND":
        mask = next((_literal(arg) for arg in args if "raw" in arg), None)
        if mask is None:
            return None
        row.update(effect="mask", constant=hex(mask))
        bounds = 0, mask
        if mask and not (mask & (mask + 1)):
            row["low_bits"] = mask.bit_length()
    elif code in _FLOAT:
        row.update(effect="float-to-integer" if code == "FLOAT_TRUNC" else "float-round",
                   rounding=_FLOAT[code])
    elif code == "FLOAT_INT2FLOAT":
        row.update(effect="integer-to-float")
    else:
        return None
    # Decimal strings retain exact endpoints in JavaScript and portable JSON.
    if bounds is not None:
        row["range"] = [str(v) for v in bounds]
    return row


class Flow:
    """An isolated, validated view of one function's optional operand table."""
    def __init__(self, body):
        self.reasons = set()
        self.remaining = _MAX_VISITS
        self.operations = {}
        self.lines = defaultdict(set)
        self.parameters = {}
        for flag in ("listing_clipped", "profile_clipped", "clipped", "missing",
                     "token_details_clipped", "skipped_lines"):
            if body.get(flag):
                self.reasons.add(flag.replace("_", "-"))
        if body.get("status") in ("error", "partial") or body.get("high_available") is False:
            self.reasons.add("body-incomplete")
        for row in self.rows(body.get("line_map", []), 32768):
            line = row.get("line")
            address = row.get("address")
            if _int(line, 1, 100000) and isinstance(address, str) and _HEX.fullmatch(address):
                self.lines[address].add(line)
        params = self.rows(body.get("parameters", []), 512)
        counts = Counter(p.get("index") for p in params if _int(p.get("index")))
        symbols = Counter(p["symbol_id"] for p in params if isinstance(p.get("symbol_id"), str))
        for p in params:
            index = p.get("index")
            key = p.get("symbol_id")
            # Older observations can contain only slots. A supplied ID
            # must be unambiguous within this body before using the slot.
            valid = "symbol_id" not in p or (isinstance(key, str) and key and symbols[key] == 1)
            if valid and _int(index, 0, 511) and counts[index] == 1 and _int(p.get("size"), 1, 4096):
                self.parameters[index] = p
            else:
                self.reasons.add("parameter-ambiguous")
        self._operations(body)
        self._operands(body)

    def rows(self, items, limit):
        if not isinstance(items, list):
            self.reasons.add("records-unavailable")
            return []
        if len(items) > limit:
            self.reasons.add("record-limit")
        values = [x for x in items[:limit] if isinstance(x, dict)]
        if len(values) != min(len(items), limit):
            self.reasons.add("invalid-record")
        return values

    def visit(self):
        if self.remaining <= 0:
            self.reasons.add("flow-visit-limit")
            return False
        self.remaining -= 1
        return True

    def _operations(self, body):
        listed = {row["address"] for row in self.rows(body.get("instructions"), 4096)
                  if isinstance(row.get("address"), str)}
        rows = self.rows(body.get("high_operations"), 8192)
        ids = Counter(op.get("id") for op in rows if isinstance(op.get("id"), str))
        for op in rows:
            key, code, width = op.get("id"), op.get("opcode"), op.get("width")
            match = _ID.fullmatch(key) if isinstance(key, str) else None
            if (not match or match[1] != op.get("address") or match[1] not in listed or
                    ids[key] != 1 or (width is not None and not _bits(width)) or
                    not isinstance(code, str) or not re.fullmatch("[A-Z0-9_]{1,32}", code)):
                self.reasons.add("operation-unverified")
                continue
            self.operations[key] = dict(id=key, address=match[1], opcode=code, width=width,
                                        block=str(op.get("block", ""))[:16])

    def _arg(self, arg):
        bits = arg.get("bits") if isinstance(arg, dict) else None
        if not _bits(bits):
            raise ValueError("Bad input width")
        item = {"bits": bits}
        if sum(k in arg for k in ("parameter", "raw", "source")) > 1:
            raise ValueError("Ambiguous operand")
        if "parameter" in arg:
            index = arg["parameter"]
            if not _int(index) or index not in self.parameters or self.parameters[index]["size"] * 8 != bits:
                raise ValueError("Parameter width mismatch")
            item["parameter"] = index
            path = arg.get("path", [])
            if not isinstance(path, list) or len(path) > 8 or any(k not in ("COPY", "CAST") for k in path):
                raise ValueError("Bad copy chain")
            if "CAST" in path:
                item["cast"] = True
        if "source" in arg:
            source = arg["source"]
            if (not isinstance(source, str) or source not in self.operations or
                    self.operations[source]["width"] != bits):
                raise ValueError("Lost SSA definition")
            item["source"] = source
        if "raw" in arg:
            raw = arg["raw"]
            if (bits > 64 or not isinstance(raw, str) or not _HEX.fullmatch(raw) or
                    int(raw, 16) >= 1 << bits):
                raise ValueError("Literal exceeds its operand")
            item["raw"] = raw
        return item

    def _operands(self, body):
        flow = body.get("flow")
        if isinstance(flow, dict) and flow.get("version") == 1:
            rows = self.rows(flow.get("operations"), 1024)
            if flow.get("partial"):
                self.reasons.add("operand-flow-partial")
        else:
            # Legacy detail contains direct integer inputs without a full
            # operand graph. Never label that reduced view complete.
            self.reasons.add("operand-flow-unavailable")
            uses = body.get("integer_uses")
            items = uses.get("items") if isinstance(uses, dict) else []
            rows = [dict(id=row.get("operation"), inputs=row.get("inputs"))
                    for row in self.rows(items, 1024)]
        ids = Counter(row.get("id") for row in rows if isinstance(row.get("id"), str))
        for row in rows:
            key, inputs = row.get("id"), row.get("inputs")
            op = self.operations.get(key) if isinstance(key, str) else None
            if (not op or ids[key] != 1 or not isinstance(inputs, list) or len(inputs) > 32):
                self.reasons.add("operands-unverified")
                continue
            try:
                args = [self._arg(arg) for arg in inputs]
                if not _shape(op["opcode"], op["width"], [arg["bits"] for arg in args]):
                    raise ValueError("Operand shape mismatch")
                op["inputs"] = args
                target = row.get("target")
                if op["opcode"] == "CALL" and isinstance(target, str) and _HEX.fullmatch(target):
                    op["target"] = target
            except ValueError:
                self.reasons.add("operands-unverified")

    def origin(self, node):
        """Trace exact-width copy edges, retaining explicit cast boundaries."""
        via, cast = [], bool(node.get("cast"))
        while "source" in node:
            op = self.operations[node["source"]]
            if op["opcode"] not in ("COPY", "CAST") or "inputs" not in op:
                break
            if len(via) >= _MAX_DEPTH or op["id"] in via or not self.visit():
                self.reasons.add("copy-chain-incomplete")
                return {"bits": node["bits"]}, via, cast
            via.append(op["id"])
            cast |= op["opcode"] == "CAST"
            node = op["inputs"][0]
        return node, via, cast

    def location(self, op):
        address = op["address"]
        return {"operation": op["id"], "address": address, "opcode": op["opcode"],
                "block": op["block"], "lines": sorted(self.lines.get(address, ()))[:8]}
