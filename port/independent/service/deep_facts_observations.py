# SPDX-License-Identifier: MIT
"""Optional summaries of recorded operations, local to a body or one direct call.

A mask can extract a field from a wider value. A load with a regular stride
can access a member of a record. A value used as an address can originate
from a by-value object. Keep these observations separate from declarations.
"""
from collections import defaultdict
import json
import re

from .deep_facts import refine
from .deep_facts_flow import Flow, transform


__all__ = ["body_observations", "call_observations"]

_HEX = re.compile(r"0x(?:0|[1-9a-f][0-9a-f]{0,15})")
_OFFSET = re.compile(r"(?:0x0|-?0x[1-9a-f][0-9a-f]{0,15})")
_SHA = re.compile("[0-9a-f]{64}")
_LOADS = {"arm64": {"ldrb": (1,), "ldrsb": (1,), "ldrh": (2,), "ldrsh": (2,), "ldrsw": (4,)},
          "x86-64": {"movsx": (1, 2), "movzx": (1, 2), "movsxd": (4,)}}
_MAX_ITEMS = 16
_MAX_SITES = 8
_MAX_BYTES = 32 * 1024
_MALFORMED = (KeyError, ValueError, TypeError, IndexError, AttributeError, OverflowError)


class _Unavailable(Exception):
    pass


def _require(condition, reason="incomplete-observations"):
    if not condition:
        raise _Unavailable(reason)


def _result(enabled, build):
    result = dict(version=1, enabled=enabled is True, items=[], partial=False, reasons=[])
    if enabled is not True:
        return result
    room = _MAX_BYTES - 256
    try:
        for item in build():
            if item is None:
                continue
            room -= len(json.dumps(item)) + 2
            if room < 0 or len(result["items"]) >= _MAX_ITEMS:
                return dict(result, partial=True, reasons=["observation-limit"])
            result["items"].append(item)
    except _Unavailable as exc:
        return dict(result, items=[], partial=True, reasons=[str(exc)])
    except _MALFORMED:
        return dict(result, items=[], partial=True, reasons=["invalid-observations"])
    return result


def _low_mask(op):
    if op["opcode"] == "INT_AND":
        bits = (transform(op) or {}).get("low_bits")
        if bits in (8, 16, 32) and bits < op["width"]:
            return bits


def _constant(arg):
    if "raw" in arg:
        value = int(arg["raw"], 16)
        return value if value < (1 << (arg["bits"] - 1)) else value - (1 << arg["bits"])


def _scaled(ops, arg):
    """One variable term times a positive byte stride."""
    step = ops.get(arg.get("source"))
    if not step or len(step["inputs"]) != 2:
        return
    a, b = step["inputs"]
    if step["opcode"] == "INT_MULT" and ("raw" in a) != ("raw" in b):
        return _constant(a if "raw" in a else b)
    if step["opcode"] == "INT_LEFT" and "raw" not in a and "raw" in b:
        shift = _constant(b)
        if 0 < shift <= 16:
            return 1 << shift


class _View:
    def __init__(self, body):
        _require(body["status"] == "ok" and body.get("high_available") is True and
                 len(body["parameters"]) <= 127 and len(body["high_operations"]) <= 1024)
        self.flow = Flow(body)
        self.ops = self.flow.operations
        params = self.flow.parameters
        _require(not self.flow.reasons and self.ops and list(params) == list(range(len(params))) and
                 all(re.fullmatch(r"-?[0-9]{1,21}", v["symbol_id"]) for v in params.values()) and
                 len({v["symbol_id"] for v in params.values()}) == len(params) and
                 all("inputs" in op for op in self.ops.values()) and
                 sum(len(op["inputs"]) for op in self.ops.values()) <= 4096)
        counts = body["parameter_counts"]
        _require(type(counts["high"]) is int and counts["high"] == len(params) and
                 type(counts["database"]) is int and counts["database"] in (0, len(params)),
                 "parameter-order-unresolved")
        facts = refine(body)
        self.reasons = set(facts["reasons"])
        _require(not self.reasons - {"return-flow-incomplete"})
        self.values = {v["index"]: v for v in facts["values"]}
        self.conflicts = {c["index"] for c in facts["conflicts"]}
        _require(set(self.values) == {-1, *params} and all(
            self.values[i]["baseline"]["bits"] == p["size"] * 8 for i, p in params.items()))
        self.insns = {}
        for row in body["instructions"]:
            _require(row["address"] not in self.insns)
            self.insns[row["address"]] = row
        _require(_HEX.fullmatch(body["address"]) and body["address"] in self.insns)
        self.uses = defaultdict(list)
        for op in self.ops.values():
            for slot, arg in enumerate(op["inputs"]):
                if len(arg) == 1:
                    _require(slot == 0 and op["opcode"] in ("CALL", "BRANCH", "CBRANCH"))
                if "parameter" in arg or "source" in arg:
                    root = arg.get("source", arg.get("parameter"))
                    self.uses[root].append((op["id"], slot))
        self.fields = defaultdict(list)
        bound = set()
        for field in facts["fields"]:
            _require(field["operation"] not in bound)
            bound.add(field["operation"])
            self.fields[field["parameter"]].append(field)
        _require(bound == {key for key, op in self.ops.items() if op["opcode"] in ("LOAD", "STORE")})

    def eligible(self, index):
        v = self.values[index]
        return (v["source"] == "engine" and v["status"] not in ("mixed", "declared") and
                not v["baseline"].get("debug") and index not in self.conflicts)

    def scalar(self, index):
        value = self.values[index]["baseline"]
        return (self.eligible(index) and not self.fields[index] and value["kind"] == "scalar" and
                value["bits"] in (8, 16, 32, 64) and value["name"] not in ("void", "bool"))

    def sites(self, keys):
        return [self.flow.location(self.ops[k]) for k in keys]

    def uses_after_copies(self, index):
        work, found, seen = [index], [], set()
        while work:
            root = work.pop()
            if root in seen or len(seen) > 32 or not self.uses[root]:
                return []
            seen.add(root)
            for key, slot in self.uses[root]:
                op = self.ops[key]
                if op["inputs"][slot].get("cast"):
                    return []
                if op["opcode"] == "COPY":
                    work.append(key)
                else:
                    found.append((key, slot))
                if len(work) + len(found) > 32:
                    return []
        return found

    def mask(self, index):
        if not self.scalar(index):
            return
        uses = self.uses_after_copies(index)
        if not 1 <= len(uses) <= _MAX_SITES:
            return
        bits = {_low_mask(self.ops[key]) for key, _ in uses}
        if None not in bits and len(bits) == 1:
            return dict(kind="input-mask", parameter=index, input_bits=self.values[index]["baseline"]["bits"],
                        retained_bits=bits.pop(), sites=self.sites(key for key, _ in uses))

    def terminal(self):
        """All recorded returns must reach the same conversion shape."""
        if self.reasons or not self.scalar(-1):
            return
        width = self.values[-1]["baseline"]["bits"]
        returns = [op for op in self.ops.values() if op["opcode"] == "RETURN"]
        if not 1 <= len(returns) <= _MAX_SITES or any(len(op["inputs"]) != 2 for op in returns):
            return
        work = [(op["inputs"][1], ()) for op in returns]
        leaves, paths = {}, []
        while work:
            arg, path = work.pop()
            key = arg.get("source")
            if (key not in self.ops or key in path or len(path) >= 12 or arg["bits"] != width or
                    len(paths) + len(work) >= 64):
                return
            paths.append(key)
            op = self.ops[key]
            code, inputs = op["opcode"], op["inputs"]
            if code in ("COPY", "CAST", "MULTIEQUAL"):
                work.extend((x, (*path, key)) for x in inputs)
                continue
            bits = inputs[0]["bits"] if code in ("INT_SEXT", "INT_ZEXT") else _low_mask(op)
            if bits not in (8, 16, 32):
                return
            leaves[key] = code, bits
        if len(set(leaves.values())) == 1 and len(leaves) <= _MAX_SITES:
            code, bits = next(iter(leaves.values()))
            item = dict(kind="return-conversion", output_bits=width, sites=self.sites(leaves),
                        returns=self.sites(op["id"] for op in returns), path=list(dict.fromkeys(paths)))
            item["retained_bits" if code == "INT_AND" else "input_bits"] = bits
            return item

    def address_path(self, field, index):
        """Rebind a saved access to its operand. Reject indirect or multi-index paths."""
        key, size = field["operation"], field["size"]
        op = self.ops[key]
        args = op["inputs"]
        read = op["opcode"] == "LOAD"
        if (len(args) != (2 if read else 3) or "raw" not in args[0] or
                (op["width"] if read else args[2]["bits"]) != 8 * size):
            return
        arg, offset, stride = args[1], 0, None
        path = [(key, 1)]
        for _ in range(12):
            if arg["bits"] != 64:
                return
            if arg.get("parameter") == index:
                if (offset, stride) == (field["offset"], field["scale"]):
                    return path
                return
            step = self.ops.get(arg.get("source"))
            if not step:
                return
            code, terms = step["opcode"], step["inputs"]
            slot = 0
            if code == "PTRADD" and len(terms) == 3:
                units, scale = _constant(terms[1]), _constant(terms[2])
                if scale is None or not 0 < scale <= 65536:
                    return
                if units is not None:
                    offset += units * scale
                elif stride is None:
                    stride = scale
                else:
                    return
            elif code in ("INT_ADD", "INT_SUB", "PTRSUB") and len(terms) == 2:
                if code == "INT_ADD" and ("raw" in terms[0] or _scaled(self.ops, terms[0])):
                    slot = 1
                term = terms[1 - slot]
                value = _constant(term)
                if value is not None:
                    offset += -value if code == "INT_SUB" else value
                elif code == "INT_ADD" and stride is None:
                    stride = _scaled(self.ops, term)
                    if stride is None or not 0 < stride <= 65536:
                        return
                else:
                    return
            elif code not in ("CAST", "COPY"):
                return
            if abs(offset) > 1 << 24:
                return
            path.append((step["id"], slot))
            arg = terms[slot]

    def regions(self, index, *, indexed=False):
        """Each address or derived pointer must feed only checked operations or null tests."""
        fields = self.fields[index]
        if not self.eligible(index) or not 1 <= len(fields) <= _MAX_SITES:
            return
        allowed = set()
        for field in fields:
            if field["overlap"] or bool(field["scale"]) != indexed:
                return
            path = self.address_path(field, index)
            if not path:
                return
            allowed.update(path)
        for root in [index, *(k for k, _ in allowed if self.ops[k]["opcode"] not in ("LOAD", "STORE"))]:
            for key, slot in self.uses[root]:
                if (key, slot) in allowed:
                    continue
                op = self.ops[key]
                if (op["opcode"] not in ("INT_EQUAL", "INT_NOTEQUAL") or op["width"] != 8 or
                        [a["bits"] for a in op["inputs"]] != [64, 64] or
                        _constant(op["inputs"][1 - slot]) != 0):
                    return
        return sorted(fields, key=lambda f: (f["offset"], f["operation"]))

    def lane(self, index, arch):
        fields = self.regions(index, indexed=True)
        if not fields or len({f["size"] for f in fields}) != 1:
            return
        size, sites = fields[0]["size"], []
        for field in fields:
            if field["offset"] or field["scale"] != size or field["kind"] != "read":
                return
            name = self.insns[field["address"]]["mnemonic"]
            if not isinstance(name, str) or len(name) > 12 or size not in _LOADS.get(arch, {}).get(name.lower(), ()):
                return
            sites.append(dict(self.flow.location(self.ops[field["operation"]]), mnemonic=name))
        return dict(kind="indexed-read", parameter=index, size_bytes=size, stride_bytes=size, sites=sites)


def body_observations(body, *, architecture=None, enabled=False):
    """Read one original body. Machine read evidence requires a known architecture."""
    def build():
        view = _View(body)
        native = architecture in _LOADS and body.get("architecture", architecture) == architecture
        for index in view.flow.parameters:
            yield view.mask(index)
            if native:
                yield view.lane(index, architecture)
        yield view.terminal()
        if native and any(view.fields.values()):
            from .deep_facts_reads import read_conversions
            yield from read_conversions(view, architecture)
    return _result(enabled, build)


def _identity(body):
    module, digest, arch = body["module"], body["module_sha256"], body["architecture"]
    _require(_SHA.fullmatch(module) and _SHA.fullmatch(digest) and arch in _LOADS and
             _HEX.fullmatch(body["address"]) and _OFFSET.fullmatch(body["rva"]), "module-identity")
    base = int(body["address"], 16) - int(body["rva"], 16)
    _require(0 <= base < 1 << 64, "module-identity")
    return module, digest, arch, base


def call_observations(caller, callee, site, *, enabled=False):
    """Inspect a linked local call from the current project snapshot.

    The caller supplies both original bodies with trusted module, module_sha256
    and architecture from the index. The site is an absolute instruction
    address or operation ID. This function neither searches for nor follows
    other targets. Every argument width must match its destination slot.
    """
    def build():
        _require(_identity(caller) == _identity(callee) and caller["address"] != callee["address"],
                 "module-identity")
        left, right = _View(caller), _View(callee)
        _require(not left.reasons and not right.reasons)
        calls = [op for op in left.ops.values() if op["opcode"] in ("CALL", "CALLIND")]
        matches = [op for op in calls if site in (op["id"], op["address"])]
        _require(len(matches) == 1, "call-site-ambiguous")
        call = matches[0]
        _require(sum(op["address"] == call["address"] for op in calls) == 1 and
                 call["opcode"] == "CALL" and call.get("target") == callee["address"] and
                 call["inputs"] and call["inputs"][0] == {"bits": 64}, "call-target-unverified")
        args = call["inputs"][1:]
        _require(len(args) == len(right.flow.parameters) and all(
            a["bits"] == right.values[i]["baseline"]["bits"] for i, a in enumerate(args)),
            "argument-width-mismatch")
        for slot, arg in enumerate(args):
            root, via, cast = left.flow.origin(arg)
            index = root.get("parameter")
            if (cast or index is None or arg["bits"] != 64 or not left.eligible(index) or
                    left.uses_after_copies(index) != [(call["id"], slot + 1)]):
                continue
            fields = right.regions(slot)
            if not fields or len({f["offset"] for f in fields}) < 2:
                continue
            sites = [dict(right.flow.location(right.ops[f["operation"]]), offset=f["offset"],
                          size_bytes=f["size"], access=f["kind"]) for f in fields]
            yield dict(kind="forwarded-address", caller_parameter=index, callee_parameter=slot, bits=64,
                       call=left.flow.location(call), target=callee["address"], via=via, sites=sites)
        if any(arg["bits"] == 64 and "source" in arg for arg in args):
            from .deep_facts_windows import forwarded_subranges
            yield from forwarded_subranges(left, right, call)
        _require(not left.flow.reasons)
    return _result(enabled, build)
