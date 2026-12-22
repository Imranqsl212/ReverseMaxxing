# SPDX-License-Identifier: MIT
"""Optional evidence from two to four direct local results in one arithmetic return.

The only claim is that a recorded unsigned quotient or remainder contributes
to a caller expression. Neither the declaration nor the sign of an input is
transferred. All targets come from this detail page's already linked edges.
"""
import json
import zlib

from .deep_facts_observations import (_HEX, _MAX_BYTES, _MAX_ITEMS, _OFFSET, _SHA, _Unavailable,
                                      _View, _require, body_observations)
from .deep_index import identity


__all__ = ["with_result_chain"]

_CALLS = {"arm64": "bl", "x86-64": "call"}
_MATH = {"INT_ADD", "INT_SUB", "INT_MULT"}
_COMPARE = {"INT_EQUAL", "INT_NOTEQUAL", "INT_LESS", "INT_LESSEQUAL"}
_DIV = {"INT_DIV", "INT_REM"}
_BODY = _MATH | {"COPY", "RETURN", "CALL"}
_TARGET = _MATH | _COMPARE | _DIV | {"COPY", "CAST", "RETURN", "MULTIEQUAL", "INT_ZEXT", "CBRANCH", "BRANCH"}
_DATA = _MATH | _DIV | {"COPY", "MULTIEQUAL"}
_MAX_COMPRESSED = 64 * 1024
_MAX_RECORD = 256 * 1024
_MAX_CHAIN = 16 * 1024
_EDGE_CHECK = """SELECT eid, site, target, kind FROM edges
                 WHERE mid=? AND source=? ORDER BY eid LIMIT 5"""
_LOOKUP = """SELECT f.address, b.payload FROM functions f JOIN bodies b USING(fid)
             JOIN members s USING(mid)
             WHERE s.pid=? AND f.mid=? AND f.rva=? AND f.status='ok'
             AND length(b.payload)<=?"""


def _checked(value):
    _require(value, "result-unavailable")


def _address(base, offset):
    _checked(_OFFSET.fullmatch(offset))
    absolute = base + int(offset, 16)
    _checked(0 <= absolute < 1 << 64)
    return hex(absolute)


def _read(db, pid, target):
    row = db.execute(_LOOKUP, (pid, target["module"], target["rva"], _MAX_COMPRESSED)).fetchone()
    _checked(row and row["address"] == target["address"])
    stream = zlib.decompressobj()
    payload = stream.decompress(row["payload"], _MAX_RECORD + 1)
    _checked(stream.eof and not stream.unused_data and len(payload) <= _MAX_RECORD)
    data = json.loads(payload)
    _checked(data.get("address") == row["address"] and data.get("rva") == target["rva"])
    return data


def _same_image(body, image, base):
    # Raw bodies normally carry only the image base. A stale cached identity
    # supplied by a caller must not override the selected member.
    for key, expected in (("module", image["mid"]), ("module_sha256", image["sha256"]),
                          ("architecture", image["architecture"])):
        _checked(body.get(key, expected) == expected)
    origin = body.get("imagebase", hex(base))
    _checked(_HEX.fullmatch(origin) and int(origin, 16) == base)


def _view(body, allowed):
    _checked(not body.get("evidence_limits") and 1 <= len(body["high_operations"]) <= 96
             and len(body["parameters"]) <= 8 and all(op["opcode"] in allowed for op in body["high_operations"]))
    view = _View(body)
    _checked(not view.reasons and all(
        v["source"] == "engine" and v["status"] not in ("mixed", "declared")
        and not v["baseline"].get("debug") and v["baseline"]["kind"] == "scalar"
        and v["baseline"]["name"] not in ("bool", "void") and v["inferred"]["signed"] is not True
        for v in view.values.values()))
    _checked(not any(a.get("cast") for op in view.ops.values() for a in op["inputs"]))
    bits = view.values[-1]["baseline"]["bits"]
    returns = [op for op in view.ops.values() if op["opcode"] == "RETURN"]
    _checked(bits in (32, 64) and 1 <= len(returns) <= 4 and all(
        len(op["inputs"]) == 2 and op["inputs"][1]["bits"] == bits for op in returns))
    return view, bits, returns


def _link(node, destination, slot):
    return dict(source=node["source"], target=destination["id"], input=slot, bits=node["bits"])


def _path(view, returns, bits):
    """Keep only full-width dependencies from a division to a returned value."""
    witnesses, links, sites, cache = {}, [], {}, {}

    def term(arg, dest, slot, stack=()):
        _checked(view.flow.visit() and len(stack) < 16 and arg["bits"] == bits)
        if "raw" in arg:
            return "constant"
        if "parameter" in arg:
            return "other"
        key = arg.get("source")
        _checked(key and key not in stack)
        op = view.ops[key]
        if key not in cache:
            code, operands = op["opcode"], op["inputs"]
            if code == "INT_ZEXT":
                # A widened comparison contributes only zero or one. Its
                # input domain is never used to classify the return.
                seed = view.ops.get(operands[0].get("source"), {})
                _checked(seed.get("opcode") in _COMPARE and operands[0]["bits"] == 8)
                cache[key] = "constant"
            else:
                _checked(code in _DATA)
                modes = [term(a, op, i, (*stack, key)) for i, a in enumerate(operands)]
                if code in _DIV:
                    divisor = operands[1].get("raw")
                    _checked(divisor and 1 < int(divisor, 16) < 1 << (bits - 1) and modes[0] != "constant")
                    witnesses[key] = dict(view.flow.location(op), divisor=divisor)
                    cache[key] = "witness"
                elif "witness" in modes:
                    _checked(code != "MULTIEQUAL" or "other" not in modes)
                    sites[key] = view.flow.location(op)
                    cache[key] = "witness"
                else:
                    cache[key] = "other" if "other" in modes else "constant"
        if cache[key] == "witness":
            links.append(_link(arg, dest, slot))
            _checked(len(links) <= 16 and len(witnesses) <= 4)
        return cache[key]

    classes = [term(r["inputs"][1], r, 1) for r in returns]
    _checked(not view.flow.reasons and not {"witness", "other"}.issubset(classes))
    if witnesses:
        derived = view.values[-1]["inferred"]
        _checked(derived["signed"] is False and derived["bits"] == bits and derived["basis"] == "return-flow")
    outputs = [dict(view.flow.location(r), contributes=kind == "witness")
               for r, kind in zip(returns, classes)]
    return dict(witnesses=list(witnesses.values()), sites=list(sites.values()), returns=outputs,
                path=links, catalog_conflict=bool(view.conflicts))


def _expression(view, output, bits):
    calls, sites, links = [], [], []

    def walk(arg, dest, slot, depth=0):
        _checked(depth < 16 and arg["bits"] == bits)
        if "raw" in arg:
            _checked(0 < int(arg["raw"], 16) < 1 << (bits - 1))
            return
        key = arg.get("source")
        _checked(key and view.uses[key] == [(dest["id"], slot)])
        op = view.ops[key]
        links.append(_link(arg, dest, slot))
        _checked(len(links) <= 16)
        if op["opcode"] == "CALL":
            calls.append(op)
            return
        _checked(op["opcode"] in _MATH | {"COPY"})
        sites.append(view.flow.location(op))
        for i, node in enumerate(op["inputs"]):
            walk(node, op, i, depth + 1)

    walk(output["inputs"][1], output, 1)
    _checked(len(calls) == sum(op["opcode"] == "CALL" for op in view.ops.values()))
    return calls, sites, links


def _bindings(image, fn, edges, view, calls):
    mid, digest, arch = image["mid"], image["sha256"], image["architecture"]
    _checked(arch in _CALLS and image["format"] in ("Mach-O", "PE", "ELF") and
             _SHA.fullmatch(digest) and mid == fn["mid"] and
             mid == identity(image["profile"], digest, arch, image["format"]))
    base_text = json.loads(image["metadata"])["imagebase"]
    _checked(_HEX.fullmatch(base_text))
    base = int(base_text, 16)
    _checked(_address(base, fn["rva"]) == fn["address"] and len(calls) == len(edges))
    indexed = {}
    for edge in edges:
        source, target = edge["source"], edge["target"]
        _checked(edge["status"] == "linked" and edge["kind"] == "direct" and not edge.get("computed")
                 and not edge.get("truncated") and not edge.get("candidates") and not edge.get("conflicts")
                 and source["module"] == mid == target["module"] and source["rva"] == fn["rva"]
                 and source["address"] == fn["address"] != target["address"]
                 and _address(base, target["rva"]) == target["address"])
        absolute = _address(base, edge["site"])
        _checked(absolute not in indexed)
        indexed[absolute] = edge
    _checked(set(indexed) == {op["address"] for op in calls} and
             len({op["target"] for op in calls}) == len(calls))
    checked = []
    for op in calls:
        addr, args = op["address"], op["inputs"]
        edge = indexed[addr]
        _checked(args and args[0] == {"bits": 64} and edge["target"]["address"] == op["target"]
                 and view.insns[addr]["mnemonic"].lower() == _CALLS[arch])
        for arg in args[1:]:
            root, _, cast = view.flow.origin(arg)
            _checked(not cast and ("raw" in root or "parameter" in root))
        checked.append((op, edge))
    _checked(not view.flow.reasons)
    return checked, base


def _chain(db, pid, image, fn, body, edges):
    _checked(fn["status"] == "ok" and fn["rva"] == body["rva"] and fn["address"] == body["address"])
    view, bits, returned = _view(body, _BODY)
    _checked(len(returned) == 1 and view.values[-1]["status"] == "unknown" and not view.conflicts)
    ops, sites, links = _expression(view, returned[0], bits)
    bindings, base = _bindings(image, fn, edges, view, ops)
    _same_image(body, image, base)
    # The displayed site comes from the page's raw record. Cross-check its
    # normalized coordinate before using any target from a persisted index.
    indexed = db.execute(_EDGE_CHECK, (image["mid"], fn["rva"])).fetchall()
    _checked([tuple(row) for row in indexed] ==
             [(edge["id"], edge["site"], edge["target"]["rva"], "direct") for edge in edges])
    calls = []
    for op, edge in bindings:
        target = {k: edge["target"][k] for k in ("module", "rva", "address")}
        data = _read(db, pid, target)
        _same_image(data, image, base)
        other, size, returns = _view(data, _TARGET)
        _checked(bits == size and all(v["baseline"]["bits"] == bits for v in other.values.values()))
        _checked([a["bits"] for a in op["inputs"][1:]] ==
                 [other.flow.parameters[i]["size"] * 8 for i in range(len(other.flow.parameters))])
        calls.append(dict(view.flow.location(op), site=edge["site"], target=target, **_path(other, returns, bits)))
    _checked(any(call["witnesses"] for call in calls))
    return dict(kind="call-result-arithmetic", module=image["mid"], module_sha256=image["sha256"],
                rva=fn["rva"], output_bits=bits, sites=sites, returns=view.sites([returned[0]["id"]]),
                path=links, calls=calls, scope="operation-use-only")


def with_result_chain(db, pid, image, fn, body, outgoing, *, enabled=False):
    """Append at most one observation. Existing observations always keep priority.

    Input is a freshly materialized detail record, within its read transaction.
    Calls into a different image, computed targets and incomplete pages are out
    of scope. This function never searches the index for a possible callee.
    """
    if enabled is not True:
        return body_observations(body, enabled=False)
    prior = body["observations"]
    if prior.get("enabled") is not True or prior.get("partial"):
        return prior
    try:
        edges = outgoing["items"]
        if (outgoing.get("next") or not 2 <= len(edges) <= 4 or len(prior["items"]) >= _MAX_ITEMS
                or len(body["facts"]["calls"]) != len(edges) or body["facts"]["partial"]
                or any(e.get("kind") != "direct" or e.get("status") != "linked"
                       or e.get("computed") or not e.get("target") for e in edges)
                or any(item.get("kind") == "call-result-arithmetic" for item in prior["items"])):
            return prior
        # These are necessary conditions only. Reject differing argument
        # widths and transformed values before reading any additional body.
        result_value = body["facts"]["values"][0]
        bits = result_value["baseline"]["bits"]
        if (result_value["index"] != -1 or result_value["status"] != "unknown" or bits not in (32, 64)
                or any(call["opcode"] != "CALL" or call["output_bits"] != bits or
                       any(arg["bits"] != bits or arg["cast"] or
                           ("parameter" not in arg and "raw" not in arg) for arg in call["arguments"])
                       for call in body["facts"]["calls"])):
            return prior
        item = _chain(db, pid, image, fn, body, edges)
        if len(json.dumps(item)) > _MAX_CHAIN:
            return prior
        result = dict(prior, items=[*prior["items"], item])
        return result if len(json.dumps(result)) <= _MAX_BYTES else prior
    except (_Unavailable, KeyError, TypeError, ValueError, IndexError, AttributeError, OverflowError,
            RecursionError, zlib.error):
        return prior
