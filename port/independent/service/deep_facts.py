# SPDX-License-Identifier: MIT
"""Reversible property observations for a single Deep Analysis body.

Keep the type catalog intact. An instruction can establish how a quantity was
used at that site. It cannot by itself establish a source declaration. The
caller may attach this separate result to a body or discard it at any time.
"""
from collections import defaultdict
import json
from typing import NamedTuple

from .deep_facts_flow import Flow, signed_use, transform
from .deep_facts_layout import declared_layout
from .deep_facts_trace import dependencies, trace_value


__all__ = ["refine", "compare_call", "trace_value"]


_MAX_VALUES = 128
_MAX_FIELDS = 128
_MAX_SITES = 192
_MAX_TRANSFORMS = 96
_MAX_CALLS = 48
_MAX_ARGS = 128
_MAX_PATH = 12
_MAX_CONFLICTS = 64
_MAX_BYTES = 240 * 1024
_ARITHMETIC = ("INT_ADD", "INT_SUB", "INT_MULT")
_RESULT_MODES = ("INT_SDIV", "INT_DIV", "INT_REM", "INT_SREM", "INT_RIGHT", "INT_SRIGHT")
_LOCKED = ("manual", "symbols", "imported", "model")


def _unknown():
    return {"kind": "unknown", "signed": None, "bits": None, "basis": "none"}


def _baseline(variable, types):
    ref = variable.get("ref")
    seen = set()
    item = {"name": "", "kind": "unknown", "bits": None, "signed": None}
    origin = {"user": "manual", "imported": "imported", "analysis": "engine",
              "inferred": "engine", "model": "model"}.get(variable.get("source"), "unknown")
    if origin == "imported" and variable.get("dwarf"):
        # PointerQualifiers has already matched an embedded parameter record.
        origin = "symbols"
    while type(ref) is int and 0 <= ref < len(types) and ref not in seen and len(seen) < 16:
        node = types[ref]
        if not isinstance(node, dict):
            break
        if not seen:
            item.update(name=str(node.get("name", ""))[:200], ref=ref)
        seen.add(ref)
        if node.get("debug") in ("DWARF", "PDB"):
            # A category label alone does not verify an external debug file.
            item["debug"] = node["debug"]
        if node.get("kind") == "alias":
            ref = node.get("target")
            continue
        size, sign = node.get("size"), node.get("signed")
        item.update(kind=str(node.get("kind") or "unknown")[:24],
                    bits=8 * size if type(size) is int and 0 <= size <= 4096 else None,
                    signed=sign if type(sign) is bool else None)
        break
    return item, origin


def _values(body, flow):
    graph = body.get("type_info")
    if not isinstance(graph, dict):
        flow.reasons.add("types-unavailable")
        graph = {}
    if graph.get("partial"):
        flow.reasons.add("types-partial")
    types = graph.get("types", [])
    if not isinstance(types, list):
        types = []
        flow.reasons.add("types-unavailable")
    variables = flow.rows(graph.get("variables", []), 256)
    returns = [v for v in variables if v.get("role") == "return"]
    params = [v for v in variables if v.get("role") == "parameter"]
    if len(returns) != 1:
        flow.reasons.add("return-unavailable")
    if len(params) >= _MAX_VALUES:
        flow.reasons.add("value-limit")
    ordered = len(params) == len(flow.parameters) and set(flow.parameters) == set(range(len(params)))
    if not ordered:
        flow.reasons.add("parameter-order-unresolved")
    values = {}
    for index, variable in enumerate([returns[0] if len(returns) == 1 else {}] + params[:_MAX_VALUES-1], -1):
        baseline, source = _baseline(variable, types)
        values[index] = {"role": "return" if index < 0 else "parameter", "index": index,
                         "name": str(variable.get("name", ""))[:120], "source": source,
                         "baseline": baseline, "inferred": _unknown(), "sites": [],
                         "status": "declared" if source in _LOCKED else "unknown"}
    return values, ordered


def _consensus(sites):
    modes = {s["signed"] for s in sites if type(s.get("signed")) is bool}
    return modes.pop() if len(modes) == 1 else None


def _conflict(kind, index, sites, baseline, observed, **extra):
    return dict(kind=kind, index=index, operation=sites[0]["operation"],
                address=sites[0]["address"], baseline=baseline, observed=observed,
                operations=list(dict.fromkeys(s["operation"] for s in sites))[:8], **extra)


def _conflicts(values, fields):
    """Report disagreements. A deliberate cast is a possible explanation."""
    for index, value in values.items():
        sites = [s for s in value["sites"] if s.get("signed") is not None]
        if not sites:
            continue
        baseline = value["baseline"]["signed"]
        observed = _consensus(sites)
        if observed is None or value["status"] == "mixed":
            yield _conflict("mixed-usage", index, sites, baseline, observed)
        elif baseline is not None and observed != baseline:
            kind = "declared-sign" if value["source"] in _LOCKED else "engine-sign"
            yield _conflict(kind, index, sites, baseline, observed)
    for field in fields:
        index = field["parameter"]
        uses = field.get("uses", [])
        declared = field.get("layout", {}).get("signed")
        observed = field["signed"]
        if field["overlap"]:
            yield _conflict("overlap", index, [field], declared, observed, offset=field["offset"])
        if len({s["signed"] for s in uses}) > 1:
            yield _conflict("field-mixed", index, [field, *uses], declared, None, offset=field["offset"])
        elif declared is not None and observed is not None and declared != observed:
            yield _conflict("field-sign", index, [field, *uses], declared, observed, offset=field["offset"])


def _combine(domains, *, arithmetic=False):
    via = tuple(dict.fromkeys(key for item in domains for key in item.via))[:_MAX_PATH]
    kinds = {d.kind for d in domains}
    if "mixed" in kinds:
        return _Domain("mixed", None, via)
    if not domains or "opaque" in kinds:
        return _Domain("opaque", None, via)
    signs = {d.sign for d in domains if d.sign is not None}
    if not signs:
        return _Domain("neutral", None, via)
    if len(signs) > 1:
        # In a C-like same-width arithmetic expression an unsigned operand
        # can dominate a sign-extended narrower addend. Keep this a candidate
        # and retain both original sites, including the signed conversion.
        if arithmetic and {d.sign for d in domains if d.kind == "value"} == {False}:
            return _Domain("value", False, via)
        return _Domain("mixed", None, via)
    return _Domain("value" if "value" in kinds else "extended", signs.pop(), via)


class _Domain(NamedTuple):
    kind: str
    sign: bool | None = None
    via: tuple = ()


class _Study:
    def __init__(self, body, enabled):
        self.flow = Flow(body)
        self.values, self.ordered = _values(body, self.flow)
        self.enabled = enabled
        self.body = body
        self.transforms = []
        self.calls = []
        self.fields = []
        self.returns = []
        self.consumers = defaultdict(list)
        self.site_count = 0
        self.unresolved = 0
        self.limited = set()

    def _record(self, index, site):
        if index not in self.values or (index >= 0 and not self.ordered):
            return
        sites = self.values[index]["sites"]
        if self.site_count >= _MAX_SITES or len(sites) >= 16:
            self.flow.reasons.add("site-limit")
            self.limited.add(index)
            return
        self.site_count += 1
        sites.append(site)

    def _use(self, op, slot, arg):
        """A domain on a sum is weaker evidence than a domain on a direct input."""
        code = op["opcode"]
        mode = signed_use(code, slot)
        root, via, cast = self.flow.origin(arg)
        row = dict(self.flow.location(op), input=slot, bits=arg["bits"], output_bits=op["width"],
                   signed=mode, relation="cast" if cast else "input", via=via)
        if "parameter" in root:
            if mode is None:
                if code in _ARITHMETIC:
                    row["relation"] = "arithmetic"
                elif code in ("CALL", "CALLIND") and slot:
                    row["relation"] = "argument"
                elif code == "STORE" and slot == 2:
                    row["relation"] = "stored"
                elif code not in ("SUBPIECE", "PIECE", "INT_AND") or slot != 0:
                    return
            self._record(root["parameter"], row)
        elif mode is not None and "source" in root:
            key = root["source"]
            source = self.flow.operations[key]
            self.consumers[key].append(row)
            # An adjusted count divided or compared as a unit suggests a
            # common arithmetic interpretation. Stop at the first operation,
            # casts of individual operands, anonymous terms and mixed widths.
            if source["opcode"] not in ("INT_ADD", "INT_SUB") or "inputs" not in source:
                return
            terms = [self.flow.origin(term) for term in source["inputs"]]
            if any(flag or not ("parameter" in term or "raw" in term) for term, _, flag in terms):
                return
            for term, path, _ in terms:
                if "parameter" in term:
                    self._record(term["parameter"], dict(row, relation="derived",
                                                         via=[*via, key, *path][:_MAX_PATH]))

    def _operations(self):
        arguments = 0
        links = defaultdict(list)
        for op in self.flow.operations.values():
            if "inputs" not in op:
                continue
            for edge in dependencies(op):
                links[edge["source"]].append(edge)
            args, code = op["inputs"], op["opcode"]
            step = transform(op)
            if step is not None:
                if len(self.transforms) < _MAX_TRANSFORMS:
                    self.transforms.append(dict(self.flow.location(op), operands=args, **step))
                else:
                    self.flow.reasons.add("transform-limit")
            for slot, arg in enumerate(args):
                self._use(op, slot, arg)
            if code == "RETURN":
                self.returns.append(op)
            if code not in ("CALL", "CALLIND") or not args:
                continue
            arguments += len(args) - 1
            if len(self.calls) >= _MAX_CALLS or arguments > _MAX_ARGS:
                self.flow.reasons.add("call-limit")
                continue
            call = dict(self.flow.location(op), arguments=[], output_bits=op["width"],
                        target=op.get("target"))
            for i, arg in enumerate(args[1:]):
                root, via, cast = self.flow.origin(arg)
                item = dict(index=i, bits=arg["bits"], via=via, cast=cast)
                for key in ("raw", "parameter", "source"):
                    if key in root:
                        item[key] = root[key]
                call["arguments"].append(item)
            self.calls.append(call)
        for step in self.transforms:
            consumers = links[step["operation"]]
            step["consumers"] = consumers[:6]
            if len(consumers) > 6:
                self.flow.reasons.add("transform-use-limit")
        for call in self.calls:
            uses = self.consumers[call["operation"]]
            call["uses"] = uses[:8]
            if len(uses) > 8:
                self.flow.reasons.add("call-use-limit")

    def _fields(self):
        info = self.body.get("accesses")
        if not isinstance(info, dict):
            if any(op["opcode"] in ("LOAD", "STORE") for op in self.flow.operations.values()):
                self.flow.reasons.add("accesses-unavailable")
            return
        missing = info.get("unresolved")
        self.unresolved = missing if type(missing) is int and missing >= 0 else 0
        if info.get("partial") or self.unresolved:
            self.flow.reasons.add("accesses-unresolved")
        for row in self.flow.rows(info.get("items"), _MAX_FIELDS):
            key, index, kind = row.get("operation"), row.get("parameter"), row.get("kind")
            op = self.flow.operations.get(key) if isinstance(key, str) else None
            offset, size, stride = row.get("offset"), row.get("size"), row.get("scale")
            if (not op or row.get("address") != op["address"] or type(index) is not int or
                    index not in self.flow.parameters or type(offset) is not int or not 0 <= offset <= 1 << 24 or
                    type(size) is not int or not 1 <= size <= 4096 or
                    (stride is not None and (type(stride) is not int or not 0 < stride <= 65536)) or
                    (op["opcode"], kind) not in (("LOAD", "read"), ("STORE", "write")) or
                    (kind == "read" and op["width"] != size * 8)):
                self.flow.reasons.add("access-unverified")
                continue
            field = dict(self.flow.location(op), parameter=index, offset=offset, size=size, scale=stride,
                         kind=kind, signed=None, overlap=False, read_write=False)
            if self.ordered and index in self.values:
                layout = declared_layout(self.body.get("type_info"), self.values[index], field)
                if layout is not None:
                    field["layout"] = layout
            if kind == "read":
                uses = self.consumers[key]
                field["uses"] = uses[:4]
                field["signed"] = _consensus(s for s in uses if s["relation"] == "input")
                if len(uses) > 4:
                    self.flow.reasons.add("field-use-limit")
            elif op.get("inputs"):
                args = op["inputs"]
                if len(args) != 3 or args[2]["bits"] != 8 * size:
                    self.flow.reasons.add("access-unverified")
                    continue
                source, via, cast = self.flow.origin(args[2])
                field["written"] = dict(source, via=via, cast=cast)
            for other in self.fields:
                if index != other["parameter"] or stride != other["scale"]:
                    continue
                start = other["offset"]
                if offset == start and size == other["size"]:
                    if kind != other["kind"]:
                        field["read_write"] = other["read_write"] = True
                elif offset < start + other["size"] and start < offset + size:
                    field["overlap"] = other["overlap"] = True
            self.fields.append(field)
            self._record(index, dict(self.flow.location(op), bits=self.flow.parameters[index]["size"] * 8,
                                     signed=None, relation="address", via=[]))

    def _parameters(self):
        for index, value in self.values.items():
            if index < 0 or index in self.limited or value["source"] in _LOCKED or not value["sites"]:
                continue
            sites = value["sites"]
            bits = self.flow.parameters[index]["size"] * 8
            if value["baseline"]["bits"] not in (None, bits):
                self.flow.reasons.add("parameter-size-disagrees")
                continue
            address = any(s["relation"] == "address" for s in sites)
            modes = {s["signed"] for s in sites if s["signed"] is not None}
            if len(modes) > 1 or (modes and address):
                value["status"] = "mixed"
                continue
            if address:
                value["inferred"].update(bits=bits, kind="address", basis="memory-access")
                value["status"] = "observed"
                continue
            if value["baseline"]["kind"] not in ("scalar", "unknown") or bits > 64:
                continue
            direct = any(s["relation"] == "input" and s["signed"] is not None for s in sites)
            derived = any(s["relation"] == "derived" for s in sites)
            if modes and (direct or derived):
                value["inferred"].update(bits=bits, signed=modes.pop(), kind="integer",
                                         basis="input" if direct else "arithmetic-context")
                value["status"] = "observed" if direct else "candidate"

    def _domain(self, arg, seen=()):
        if not self.flow.visit():
            return _Domain("opaque")
        root, copies, cast = self.flow.origin(arg)
        if "raw" in root:
            return _Domain("neutral", via=tuple(copies))
        if "parameter" in root:
            value = self.values.get(root["parameter"])
            if not cast and value and value["inferred"]["signed"] is not None:
                via = tuple(s["operation"] for s in value["sites"] if s["signed"] is not None)
                return _Domain("value", value["inferred"]["signed"], (*copies, *via)[:_MAX_PATH])
            return _Domain("opaque")
        key = root.get("source")
        if key is None:
            return _Domain("opaque")
        if key in seen or len(seen) >= _MAX_PATH:
            self.flow.reasons.add("return-flow-incomplete")
            return _Domain("opaque")
        op = self.flow.operations[key]
        code, args = op["opcode"], op.get("inputs")
        via = (*copies, key)
        if not args or cast:
            return _Domain("opaque", via=via)
        if code in _RESULT_MODES:
            return _Domain("value", signed_use(code, 0), via)
        if code in ("INT_SEXT", "INT_ZEXT"):
            # A widened boolean can contribute 0 or 1 to a signed or unsigned
            # result. Zero extension alone cannot choose its destination type.
            origin = self.flow.operations.get(args[0].get("source"), {})
            before = origin.get("opcode", "")
            if "LESS" in before or "EQUAL" in before or before.startswith("BOOL_"):
                return _Domain("neutral", via=via)
            return _Domain("extended", code == "INT_SEXT", via)
        if code in _ARITHMETIC or code == "MULTIEQUAL":
            terms = [self._domain(node, (*seen, key)) for node in args]
            domain = _combine(terms, arithmetic=code in _ARITHMETIC)
            return domain._replace(via=(*via, *domain.via)[:_MAX_PATH])
        return _Domain("opaque", via=via)

    def _result(self):
        value = self.values[-1]
        parts, widths = [], set()
        for op in self.returns:
            args = op["inputs"]
            if len(args) != 2:
                parts.append(_Domain("opaque"))
                continue
            arg = args[1]
            domain = self._domain(arg)
            widths.add(arg["bits"])
            parts.append(domain)
            self._record(-1, dict(self.flow.location(op), bits=arg["bits"], signed=domain.sign,
                                  relation="return", via=list(domain.via)))
        if (not parts or value["source"] in _LOCKED or -1 in self.limited or
                value["baseline"]["kind"] not in ("scalar", "unknown")):
            return
        result = _combine(parts)
        if result.kind == "mixed" or len(widths) > 1:
            value["status"] = "mixed"
        elif (result.kind == "value" and widths == {value["baseline"]["bits"]} and
              value["baseline"]["bits"] <= 64):
            value["inferred"].update(kind="integer", bits=value["baseline"]["bits"],
                                     signed=result.sign, basis="return-flow")
            value["status"] = "candidate"

    def report(self):
        if self.enabled:
            self._operations()
            self._fields()
            self._parameters()
            self._result()
        conflicts = list(_conflicts(self.values, self.fields))
        if len(conflicts) > _MAX_CONFLICTS:
            self.flow.reasons.add("conflict-limit")
        result = {"version": 1, "enabled": self.enabled, "values": list(self.values.values()),
                  "fields": self.fields, "unresolved": self.unresolved,
                  "conflicts": conflicts[:_MAX_CONFLICTS],
                  "transforms": self.transforms, "calls": self.calls,
                  "partial": bool(self.flow.reasons), "reasons": sorted(self.flow.reasons)}
        # Keep a hard wire budget even for many Unicode labels and 64-bit
        # sites. A clipped view drops its deductions with their evidence.
        if len(json.dumps(result)) > _MAX_BYTES:
            result.update(partial=True, fields=[], transforms=[], calls=[], conflicts=[])
            result["reasons"].append("fact-byte-limit")
            for value in result["values"]:
                value.update(sites=[], inferred=_unknown())
                if value["status"] != "declared":
                    value["status"] = "unknown"
            while result["values"] and len(json.dumps(result)) > _MAX_BYTES:
                del result["values"][len(result["values"])//2:]
        return result


def refine(body, enabled=True):
    """Return a detachable view of one body. The caller owns the immutable baseline."""
    return _Study(body, bool(enabled)).report()


def _comparison(bits, signed, value):
    other = value.get("inferred", {})
    target_bits = other.get("bits") or value.get("baseline", {}).get("bits")
    target_sign = other.get("signed")
    status = "unknown"
    if bits and target_bits:
        if bits != target_bits:
            status = "different"
        elif type(signed) is bool and type(target_sign) is bool:
            status = "consistent" if signed == target_sign else "different"
    return dict(status=status, caller_bits=bits, callee_bits=target_bits,
                caller_signed=signed, callee_signed=target_sign)


def compare_call(caller, callee, site):
    """Compare usage after the caller has verified the exact module link.

    A difference at an argument can reflect a deliberate conversion. No
    cross-function assertion is written into either participant.
    """
    calls = [c for c in caller.get("calls", ()) if site in (c["operation"], c["address"])]
    if len(calls) != 1 or not caller.get("enabled") or not callee.get("enabled"):
        return {"status": "unknown", "arguments": [], "return": {"status": "unknown"}}
    call = calls[0]
    left = {v["index"]: v for v in caller["values"]}
    right = {v["index"]: v for v in callee["values"]}
    rows = []
    for arg in call["arguments"]:
        index, source = arg["index"], arg.get("parameter")
        signed = None if arg["cast"] else left.get(source, {}).get("inferred", {}).get("signed")
        rows.append(dict(_comparison(arg["bits"], signed, right.get(index, {})),
                         index=index, caller_parameter=source))
    mode = _consensus(s for s in call["uses"] if s["relation"] == "input")
    result = _comparison(call["output_bits"], mode, right.get(-1, {}))
    return {"status": "compared", "operation": call["operation"], "arguments": rows, "return": result}
