# SPDX-License-Identifier: MIT
"""Closed, directional slices of a single function's operand graph."""
from collections import defaultdict, deque

from .deep_facts_flow import Flow


_CONTROL_SLOT = {"CALL", "CALLIND", "RETURN", "LOAD", "STORE", "CBRANCH"}
_BOUNDARIES = {"CALL": "call", "CALLIND": "indirect-call", "INDIRECT": "indirect",
               "MULTIEQUAL": "merge", "LOAD": "memory-read", "STORE": "memory-write"}
_STOP = {"CALL", "CALLIND", "INDIRECT"}


def _relation(code, slot):
    if code in ("CALL", "CALLIND"):
        return "argument"
    if code == "RETURN":
        return "return"
    if code in ("LOAD", "STORE"):
        return "address" if slot == 1 else "stored"
    if code == "MULTIEQUAL":
        return "choice"
    if code == "CBRANCH":
        return "condition"
    if code in ("INT_RIGHT", "INT_SRIGHT", "INT_LEFT") and slot == 1:
        return "distance"
    return "value"


def dependencies(op):
    """Only explicit operands. A control destination is not the first argument."""
    code = op["opcode"]
    for slot, arg in enumerate(op.get("inputs", ())):
        if not slot and code in _CONTROL_SLOT:
            continue
        source = arg.get("source")
        if "parameter" in arg:
            source = f"parameter:{arg['parameter']}"
        if source:
            yield {"source": source, "target": op["id"], "bits": arg["bits"], "input": slot,
                   "kind": _relation(code, slot)}


def _node(flow, name):
    if name.startswith("parameter:"):
        index = int(name.split(":")[1])
        return dict(operation=name, opcode="PARAMETER", parameter=index, address=None,
                    width=8 * flow.parameters[index]["size"], lines=[])
    op = flow.operations[name]
    literals = [dict(input=n, bits=item["bits"], raw=item["raw"])
                for n, item in enumerate(op.get("inputs", ())) if "raw" in item and
                (n or op["opcode"] not in _CONTROL_SLOT)]
    if len(literals) > 4:
        flow.reasons.add("literal-limit")
    return dict(flow.location(op), width=op["width"], literals=literals[:4])


def trace_value(body, *, operation=None, parameter=None, direction="both", limit=64):
    """Trace a parameter or operation inside one body, without crossing calls.

    Forward and backward walks are independent. Moving from the result to an
    operand never opens unrelated uses of that operand. Join edges retain the
    operand slot, including alternative paths and possible loop back edges.
    """
    if ((parameter is None) == (operation is None) or type(limit) is not int or not 1 <= limit <= 96 or
            direction not in ("forward", "backward", "both") or
            (parameter is not None and (type(parameter) is not int or not 0 <= parameter < 512)) or
            (operation is not None and (not isinstance(operation, str) or not 0 < len(operation) <= 32))):
        raise ValueError("Choose one parameter or operation, a direction, and 1 to 96 nodes.")
    flow = Flow(body)
    root = f"parameter:{parameter}" if parameter is not None else operation
    if operation not in flow.operations and parameter not in flow.parameters:
        flow.reasons.add("trace-origin-unavailable")
        return dict(nodes=[], links=[], boundaries=[], partial=True, reasons=sorted(flow.reasons))

    forward, backward = defaultdict(list), defaultdict(list)
    for op in flow.operations.values():
        for link in dependencies(op):
            forward[link["source"]].append(link)
            backward[link["target"]].append(link)

    nodes, links, boundaries = {}, {}, {}
    seen = set()
    directions = ("forward", "backward") if direction == "both" else (direction,)
    work = deque((root, d) for d in directions)
    nodes[root] = _node(flow, root)
    while work:
        current, step = work.popleft()
        if (current, step) in seen:
            continue
        seen.add((current, step))
        code = nodes[current]["opcode"]
        if code in _BOUNDARIES:
            boundaries[current] = dict(operation=current, reason=_BOUNDARIES[code])
            if current != root and code in _STOP:
                continue
        if current in flow.operations and "inputs" not in flow.operations[current]:
            boundaries[current] = dict(operation=current, reason="operands-unavailable")
            flow.reasons.add("trace-operands-unavailable")
        outgoing = step == "forward"
        for link in (forward if outgoing else backward).get(current, ()):
            if len(links) >= 192:
                flow.reasons.add("trace-edge-limit")
                break
            peer = link["target" if outgoing else "source"]
            if peer not in nodes:
                if len(nodes) >= limit:
                    flow.reasons.add("trace-node-limit")
                    continue
                nodes[peer] = _node(flow, peer)
            links[(link["source"], link["target"], link["input"])] = link
            if (peer, step) not in seen:
                work.append((peer, step))
    return {"nodes": list(nodes.values()), "links": list(links.values()),
            "boundaries": list(boundaries.values()), "partial": bool(flow.reasons),
            "reasons": sorted(flow.reasons)}
