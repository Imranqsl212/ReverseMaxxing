# SPDX-License-Identifier: MIT
"""Compare evidence from independently indexed Deep Analysis bodies.

Correspondence remains tentative. This module compares recorded operations
and bounded data dependencies without running a program or interpreting text.
Only the isolated evaluator can pass paired numerical observations as a
separate argument. Bytes in an analyzed file cannot supply those observations.
"""
from collections import Counter, defaultdict
import hashlib
import re

from .deep_facts_flow import Flow, transform


DIRECT_SCOPE = "Only this function and its direct import bindings were checked."
_MAX_DEPTH = 12
_MAX_TERMS = 4096
_MAX_EXAMPLES = 3
_MAX_WIDTH = 200
_GROUPS = {
    "types": "The recovered parameter or result properties differ.",
    "roles": "Different inputs reach an observed use.",
    "conversions": "The conversion, division or rounding evidence differs.",
    "branches": "The branch conditions differ in the recorded representation.",
    "branch-results": "An immediate branch arm has different recorded results.",
    "returns": "The dependencies of a returned value differ.",
    "fields": "Observed memory accesses differ in position, width or direction.",
    "stores": "A stored value has different recorded dependencies.",
    "effects": "The recorded order or values of memory operations and calls differ.",
    "calls": "The number, width or source of observed call arguments differs.",
}
_ANCHORS = {
    "symbol": "A retained symbol agrees.",
    "parameter-roles": "An input reaches the same kind of use in both functions.",
    "field-pattern": "A memory operation agrees on offset, width, stride and direction.",
    "conversion": "A conversion or arithmetic step has the same width and interpretation.",
    "caller-context": "The supplied call neighborhoods have an independently matched neighbor.",
    "unsigned-scale": "Unsigned division by a power of two and logical shifting give the same local quotient.",
    "observed-agreement": "All paired outputs agree on the supplied inputs.",
    "observed-difference": "At least one paired output differs on the supplied inputs.",
}
_LIMITS = {
    "finite-scope": "Agreement covers only the recorded operations and test cases.",
    "correlated-engine": "The additional build uses the same analysis method and is not an independent vote.",
    "unresolved-pair": "Evidence is insufficient for a unique function correspondence.",
    "ambiguous-pair": "Alternative matches, inlining, splitting or merging prevent a one-to-one comparison.",
    "missing-body": "At least one body or its operand table is unavailable.",
    "partial": "A clipped or unresolved dependency limits this comparison.",
    "indirect": "A call or memory operation leaves part of the data flow unknown.",
    "same-image": "Repeated measurements of one image cannot establish a change between builds.",
    "support-identity": "The supporting body lacks a verified distinct image identity.",
    "branch-unresolved": "The immediate branch arms could not both be tied to results.",
    "replay-rejected": "The supplied observations do not match the required paired format and identities.",
    "expression-limit": "A bounded expression could not cover every dependency.",
    "limited-examples": "Only the first few differing locations are listed.",
}
_SYMBOL = re.compile(r"[A-Za-z_][A-Za-z0-9_.$@]{0,159}")
_GENERATED = re.compile(r"(?:fun|sub|thunk|unknown|entry|undefined)(?:_?[0-9a-f]+)?", re.I)
_DIGEST = re.compile("[0-9a-f]{64}")
_OFFSET = re.compile(r"(?:0x0|-?0x[1-9a-f][0-9a-f]{0,15})")
_DECIMAL = re.compile(r"(?:0|-?[1-9][0-9]{0,19})")


def listing_bytes(before, after):
    """Compare bytes at relative instruction offsets in complete recorded listings.

    This describes the indexed listing only. Relocations can change bytes
    without changing behavior, and identical bytes can call different modules.
    """
    def listing(body):
        if (not isinstance(body, dict) or body.get("listing_clipped") is not False or
                body.get("clipped") is True or body.get("status") != "ok"):
            raise ValueError
        base = int(body["address"], 16)
        instructions = body["instructions"]
        if not isinstance(instructions, list) or not 1 <= len(instructions) <= 4096:
            raise ValueError
        result, end = {}, 0
        for row in instructions:
            address = int(row["address"], 16)
            raw = row["bytes"]
            if (not isinstance(raw, str) or len(raw) > 191 or
                    not re.fullmatch(r"[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2}){0,63}", raw)):
                raise ValueError
            data = bytes.fromhex(raw)
            offset = address - base
            if offset < end or offset > 1 << 24 or len(result) + len(data) > 65536:
                raise ValueError
            result.update((offset + i, byte) for i, byte in enumerate(data))
            end = offset + len(data)
        return base, result

    try:
        lb, left = listing(before)
        rb, right = listing(after)
    except (ValueError, KeyError, TypeError, OverflowError):
        return dict(status="unknown", scope="recorded-instruction-bytes")

    def digest(values):
        h = hashlib.sha256()
        for offset, byte in values.items():
            h.update(offset.to_bytes(4, "big") + bytes([byte]))
        return h.hexdigest()

    first = next((i for i in sorted(left.keys() | right.keys()) if left.get(i) != right.get(i)), None)
    result = dict(status="same" if first is None else "different", scope="recorded-instruction-bytes",
                  before_sha256=digest(left), after_sha256=digest(right),
                  before_count=len(left), after_count=len(right))
    if first is not None:
        result["first"] = dict(offset=hex(first),
            before_address=hex(lb + first) if first in left else None,
            after_address=hex(rb + first) if first in right else None,
            before=hex(left[first]) if first in left else None,
            after=hex(right[first]) if first in right else None)
    return result


def _distinct_image(left, right, extra):
    digests = [v.get("module_sha256") for v in (left, right, extra)]
    return (all(isinstance(d, str) and _DIGEST.fullmatch(d) for d in digests)
            and digests[2] not in digests[:2])


def _vector(values):
    if not isinstance(values, list) or not 1 <= len(values) <= 16:
        raise ValueError
    for v in values:
        if (not isinstance(v, str) or not _DECIMAL.fullmatch(v)
                or not -(1 << 63) <= int(v) < 1 << 64):
            raise ValueError
    return tuple(values)


def _cases(row, body):
    if (not isinstance(row, dict) or set(row) != {"sha256", "rva", "cases"} or
            not isinstance(row["sha256"], str) or not _DIGEST.fullmatch(row["sha256"]) or
            not isinstance(row["rva"], str) or not _OFFSET.fullmatch(row["rva"]) or
            row["sha256"] != body.get("module_sha256") or row["rva"] != body.get("rva") or
            not isinstance(row["cases"], list) or not 1 <= len(row["cases"]) <= 256):
        raise ValueError
    answers = {}
    for observation in row["cases"]:
        if not isinstance(observation, dict) or set(observation) != {"input", "output"}:
            raise ValueError
        key, value = _vector(observation["input"]), _vector(observation["output"])
        if key in answers:
            raise ValueError
        answers[key] = value
    return answers


def _paired(replay, before, after):
    if replay is None:
        return {"status": "absent"}
    try:
        if (not isinstance(replay, dict) or set(replay) != {"version", "suite", "before", "after"}
                or type(replay["version"]) is not int or replay["version"] != 1
                or not isinstance(replay["suite"], str)
                or not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", replay["suite"])):
            raise ValueError
        left, right = _cases(replay["before"], before), _cases(replay["after"], after)
        if left.keys() != right.keys():
            raise ValueError
    except ValueError:
        return {"status": "rejected"}
    different = [k for k in sorted(left) if left[k] != right[k]]
    examples = [dict(input=list(k), before=list(left[k]), after=list(right[k]))
                for k in different[:_MAX_EXAMPLES]]
    return dict(status="paired", suite=replay["suite"], pairs=len(left),
                different=len(different), examples=examples)


def _symbol(name):
    if not isinstance(name, str) or not _SYMBOL.fullmatch(name):
        return ""
    name = name.removeprefix("_")
    return "" if _GENERATED.fullmatch(name) else name


def _scale(op):
    """Normalize one exact unsigned quotient, never a signed right shift."""
    args = op["inputs"]
    code, width = op["opcode"], op["width"]
    if code not in ("INT_DIV", "INT_RIGHT") or width > 64 or "raw" not in args[1]:
        return None
    constant = int(args[1]["raw"], 16)
    if code == "INT_RIGHT":
        if not 0 < constant < width:
            return None
        constant = 1 << constant
    if constant < 2 or constant & (constant - 1):
        return None
    return f"unsigned-floor({width},{constant})"


class _Profile:
    def __init__(self, body):
        self.body = body if isinstance(body, dict) else {}
        self.flow = Flow(self.body)
        self.name = _symbol(self.body.get("name"))
        supplied = self.body.get("correspondence")
        supplied = supplied if isinstance(supplied, dict) else {}
        self.ambiguous = (supplied.get("relationship") not in (None, "unique") or
                          supplied.get("alternatives", 0) != 0)
        self.context = set()
        for role in ("callers", "callees"):
            labels = supplied.get(role)
            if isinstance(labels, list):
                self.context.update((role, label) for label in labels[:32]
                                    if isinstance(label, str) and 0 < len(label) <= 160)
        self.limits = set()
        self.records = {kind: Counter() for kind in _GROUPS}
        self.sites = {}
        self.scales = defaultdict(set)
        self.memory = {}
        self.results = defaultdict(list)
        self.conditions = []
        self.effect_count = 0
        self.visits = 0
        self.available = (self.body.get("status") != "error" and
                          any("inputs" in op for op in self.flow.operations.values()))
        if self.available:
            self._collect()
        if self.flow.reasons:
            self.limits.add("partial")

    def _put(self, kind, value, op):
        self.records[kind][value] += 1
        self.sites.setdefault((kind, value), dict(operation=op.get("id"), address=op.get("address")))

    def _term(self, arg, seen=()):
        """A short operand description and its source parameters, local to this build."""
        self.visits += 1
        if self.visits > _MAX_TERMS or len(seen) >= _MAX_DEPTH:
            self.limits.add("expression-limit")
            return "?", set()
        bits = arg["bits"]
        if "parameter" in arg:
            return f"p{arg['parameter']}/{bits}", {arg["parameter"]}
        if "raw" in arg:
            return f"{arg['raw']}/{bits}", set()
        key = arg.get("source")
        op = self.flow.operations.get(key)
        if key in seen or not op or "inputs" not in op:
            self.limits.add("partial")
            return "?", set()
        code, args = op["opcode"], op["inputs"]
        if code in ("COPY", "CAST"):
            return self._term(args[0], (*seen, key))
        if code == "LOAD" and key in self.memory:
            data, index = self.memory[key]
            return data, {index}
        if code in ("LOAD", "CALL", "CALLIND", "INDIRECT"):
            self.limits.add("indirect")
            return f"{code}/{bits}", set()
        if not 1 <= len(args) <= 8:
            self.limits.add("expression-limit")
            return "?", set()
        scale = _scale(op)
        terms = [self._term(x, (*seen, key)) for x in (args[:1] if scale else args)]
        labels = [x[0] for x in terms]
        # Commutative bit-vector inputs can be aligned without changing the
        # recorded order of side effects or rewriting a decompiler listing.
        if code in ("INT_ADD", "INT_MULT", "INT_AND", "INT_OR", "INT_XOR"):
            labels.sort()
        text = (scale or f"{code}/{bits}") + "(" + ",".join(labels) + ")"
        if len(text) > _MAX_WIDTH:
            self.limits.add("expression-limit")
            text = "?"
        return text, set().union(*(x[1] for x in terms))

    def _sink(self, kind, label, op, arg):
        value, params = self._term(arg)
        token = f"{label} {value}"
        self._put(kind, token, op)
        if kind == "branches":
            self.conditions.append((op["block"], value))
        else:
            self.results[op["block"]].append((op, token))
        for index in sorted(params):
            self._put("roles", f"p{index} {label}", op)
        return token

    def _effect(self, op, token):
        # This is the order in the recorded High function. Branches can make
        # the dynamic order differ. Preserve it even for identical regions.
        self.effect_count += 1
        self._put("effects", f"{self.effect_count} {token}", op)

    def _arms(self):
        if not self.conditions:
            return
        cfg = self.body.get("cfg")
        arms = defaultdict(list)
        if isinstance(cfg, dict):
            for edge in self.flow.rows(cfg.get("edges", []), 4096):
                if edge.get("label") in ("true", "false"):
                    arms[str(edge.get("source"))].append((edge["label"], str(edge.get("target"))))
        for block, condition in self.conditions:
            outgoing = arms[block]
            if len(outgoing) != 2 or {a[0] for a in outgoing} != {"true", "false"}:
                self.limits.add("branch-unresolved")
                continue
            for direction, target in outgoing:
                if not self.results[target]:
                    self.limits.add("branch-unresolved")
                for op, token in self.results[target]:
                    if not self.flow.visit():
                        return
                    self._put("branch-results", f"{condition} {direction} {token}", op)

    def _collect(self):
        facts = self.body.get("facts")
        if isinstance(facts, dict):
            for v in self.flow.rows(facts.get("values", []), 128):
                index = v.get("index")
                if type(index) is not int or not -1 <= index < 512:
                    continue
                for group in ("baseline", "inferred"):
                    value = v.get(group)
                    if isinstance(value, dict) and type(value.get("bits")) is int:
                        sign = {True: "s", False: "u", None: "?"}.get(value.get("signed"), "?")
                        self._put("types", f"{index} {group} {sign}{value['bits']}", self.body)
        accesses = self.body.get("accesses")
        if isinstance(accesses, dict):
            for field in self.flow.rows(accesses.get("items", []), 128):
                key = field.get("operation")
                op = self.flow.operations.get(key) if isinstance(key, str) else None
                index, offset, size, scale = (field.get(k) for k in ("parameter", "offset", "size", "scale"))
                if (not op or op["opcode"] not in ("LOAD", "STORE") or op["address"] != field.get("address")
                        or type(index) is not int or index not in self.flow.parameters
                        or type(offset) is not int or type(size) is not int
                        or (scale is not None and type(scale) is not int)):
                    self.limits.add("partial")
                    continue
                token = f"{op['opcode']}(p{index},{offset},{size},{scale or 0})"
                self._put("fields", token, op)
                self.memory[key] = token, index
            if accesses.get("unresolved") or accesses.get("partial"):
                self.limits.add("indirect")
        for op in self.flow.operations.values():
            if "inputs" not in op:
                continue
            code, args = op["opcode"], op["inputs"]
            step = transform(op)
            if step:
                normalized = _scale(op)
                if normalized:
                    self.scales[normalized].add(code)
                key = normalized or " ".join(str(step.get(k, "-")) for k in
                                             ("effect", "input_bits", "output_bits", "signed",
                                              "constant", "distance", "bit_offset", "low_bits"))
                self._put("conversions", key, op)
            if code == "RETURN" and len(args) == 2:
                self._sink("returns", "return", op, args[1])
            elif code == "CBRANCH" and len(args) == 2:
                self._sink("branches", "condition", op, args[1])
            elif code == "STORE" and len(args) == 3:
                label = self.memory.get(op["id"], ("store",))[0]
                self._effect(op, self._sink("stores", label, op, args[2]))
                if op["id"] not in self.memory:
                    self.limits.add("indirect")
            elif code == "LOAD":
                self._effect(op, self.memory.get(op["id"], ("load",))[0])
                if op["id"] not in self.memory:
                    self.limits.add("indirect")
            elif code in ("CALL", "CALLIND"):
                self._put("calls", f"{code} {len(args)-1} {op['width']}", op)
                self._effect(op, f"{code} {len(args)-1}")
                self.limits.add("indirect")
                for n, arg in enumerate(args[1:]):
                    self._sink("calls", f"argument {n}", op, arg)
            elif code in ("BRANCHIND", "INDIRECT"):
                self.limits.add("indirect")
        self._arms()

    def examples(self, kind, other):
        difference = self.records[kind] - other.records[kind]
        return [dict(self.sites[kind, key], value=key, count=difference[key])
                for key in sorted(difference)[:_MAX_EXAMPLES]]


def _evidence(left, right):
    anchors = []
    if left.name and left.name == right.name:
        anchors.append("symbol")
    for group, key in (("roles", "parameter-roles"), ("fields", "field-pattern"),
                       ("conversions", "conversion")):
        if left.records[group].keys() & right.records[group].keys():
            anchors.append(key)
    if left.context & right.context:
        anchors.append("caller-context")
    return anchors


def _pair(left, right):
    anchors = _evidence(left, right)
    limits = left.limits | right.limits | {"finite-scope"}
    correspondence = "unknown"
    if left.ambiguous or right.ambiguous:
        correspondence = "ambiguous"
        limits.add("ambiguous-pair")
    elif not left.available or not right.available:
        limits.add("missing-body")
    elif ({"symbol", "caller-context"}.intersection(anchors)
          and {"parameter-roles", "field-pattern", "conversion"}.intersection(anchors)):
        correspondence = "plausible"
    else:
        limits.add("unresolved-pair")
    if any(left.scales[k] != right.scales[k] for k in left.scales.keys() & right.scales.keys()):
        anchors.append("unsigned-scale")
    differences = []
    for kind in _GROUPS:
        a, b = left.records[kind], right.records[kind]
        if a == b:
            continue
        if max(len(a-b), len(b-a)) > _MAX_EXAMPLES:
            limits.add("limited-examples")
        differences.append(dict(kind=kind, before=left.examples(kind, right), after=right.examples(kind, left),
                                before_count=sum(a.values()), after_count=sum(b.values())))
    status = "unknown"
    if correspondence == "plausible":
        status = "review" if differences or limits - {"finite-scope"} else "stable"
    return {"status": status, "correspondence": correspondence, "evidence_keys": anchors,
            "differences": differences, "limit_keys": sorted(limits)}


def compare(before, after, *, support=None, replay=None):
    """Compare candidates and optionally an independently indexed build A′.

    A trusted, separate evaluator can supply strict finite observations. A
    displayed structural difference always remains a review item on its own.
    The optional extra build never promotes an answer by majority agreement.
    """
    left, right = _Profile(before), _Profile(after)
    report = _pair(left, right)
    limits = set(report["limit_keys"])
    anchors = report["evidence_keys"]
    changes = [d["kind"] for d in report["differences"]]
    comparisons = _paired(replay, left.body, right.body)
    report["replay"] = comparisons
    if comparisons["status"] == "paired":
        different = comparisons["different"] > 0
        anchors.append("observed-difference" if different else "observed-agreement")
        if different and report["correspondence"] == "plausible":
            if left.body.get("module_sha256") == right.body.get("module_sha256"):
                limits.add("same-image")
                report["status"] = "review"
            else:
                report["status"] = "changed"
    elif comparisons["status"] == "rejected":
        limits.add("replay-rejected")
        if report["status"] == "stable":
            report["status"] = "review"
    if support is not None:
        extra = _Profile(support)
        qualifier = _pair(left, extra)
        if not _distinct_image(left.body, right.body, extra.body):
            qualifier.update(status="unknown", correspondence="unknown")
            limits.add("support-identity")
        identified = qualifier["correspondence"] == "plausible"
        review = {}
        for key in changes:
            facts = extra.records[key]
            review[key] = ("before" if identified and facts and facts == left.records[key] else
                           "after" if identified and facts and facts == right.records[key] else "unresolved")
        report["support"] = dict(status=qualifier["status"], correspondence=qualifier["correspondence"],
                                 agrees_with=review, evidence_keys=qualifier["evidence_keys"])
        limits.add("correlated-engine")
    report["limit_keys"] = sorted(limits)
    report["limits"] = [_LIMITS[key] for key in report["limit_keys"]]
    report["evidence"] = [_ANCHORS[key] for key in anchors]
    report["conflicts"] = [_GROUPS[key] for key in changes]
    report["suggestion"] = (
        "Compare the same inputs on both sides of the observed boundary and record each output."
        if {"conversions", "branches", "returns"}.intersection(changes) else
        "Record the input and output of the same operation and verify its caller in each build.")
    return report


def with_dependencies(db, pid, other, row):
    """Extend an open shared-image detail with bounded static target checks.

    The local comparison and its exact scope remain available. A changed
    binding warrants review but cannot establish a difference in behavior.
    Run inside the same database read snapshot as the local comparison.
    """
    left, right = row.get("before"), row.get("after")
    if (pid == other or not left or not right or row.get("alternatives") or row.get("truncated")
            or "dependencies" in row or row.get("status") not in {"stable", "review"}
            or any(not left.get(k) or left[k] != right.get(k) for k in ("module", "rva", "address"))):
        return row
    from .deep_dependencies import bindings
    links = bindings(db, pid, other, left["module"], left["rva"], address=left["address"])
    links.update(local_status=row["status"], local_limits=list(row["limits"]))
    limits = [message for message in row["limits"] if message != DIRECT_SCOPE]
    conflicts = list(row["conflicts"])
    status = row["status"]
    suggestion = row["suggestion"]
    if links["status"] == "review":
        status = "review"
        conflicts.append("A recorded call leads to different provider locations in these builds.")
        suggestion = "Open both destinations and compare the same inputs at the recorded call site."
    elif links["status"] == "unknown":
        if status == "stable":
            status = "unknown"
        suggestion = "Check unresolved calls and confirm both provider locations."
    if links["limit_keys"]:
        limits.append("Some call paths or destinations could not be checked completely.")
    limits.append("Up to two calls and an explicit import thunk were checked. Runtime effects are unknown.")
    return dict(row, status=status, conflicts=conflicts, limits=limits, dependencies=links,
                suggestion=suggestion)
