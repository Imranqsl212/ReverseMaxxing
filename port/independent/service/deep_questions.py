# SPDX-License-Identifier: MIT
"""Bounded questions over local observations. Raw text never becomes an instruction."""
from __future__ import annotations

import json

from . import deep_graph as graph, deep_views as views
from .deep_facts import refine, trace_value
from .deep_facts_flow import Flow
from .deep_index import dump, hexadecimal, identity, pack_cursor, stamp, unpack_cursor
from .deep_store import project

# Stable keys allow the reader to translate a statement without parsing code or symbol names.
TEXT = {
    "no_match": "The index has no matching function yet.",
    "several": "Choose a function to distinguish the matching locations.",
    "pending": "There is no usable body at this location yet.",
    "same": "The selected locations coincide. This does not establish a call.",
    "no_path": "A static path could not be established.",
    "chain": "Recorded static links connect the selected functions.",
    "cross": "The recorded static links lead to another module.",
    "local": "A local reference is visible. A transition to another module remains open.",
    "returns": "The listed operands contribute to a recorded return.",
    "rounds": "These operations can round or discard information.",
    "access": "The listed operations access memory relative to a parameter.",
    "no_return": "No return with the requested operand evidence was found.",
    "no_rounding": "No supported rounding or narrowing operation was verified.",
    "no_field": "No matching read or write could be verified.",
    "names": "Name, signature, module or address in this project. Search text does not establish intent.",
    "path": "Static references in this build. Execution and the values passed at runtime are unknown.",
    "return": "Explicit return operands in one function. Only recorded data dependencies are followed.",
    "rounding": "Uses in one function. An operation alone cannot prove that two inputs produced the same result.",
    "field": "Recorded addresses in one function. A shared offset does not establish a shared source type.",
    "search": "Try another spelling or select a location in the function list.",
    "short": "Select a function or use a search term of at most 384 characters.",
    "choose": "An address or name can refer to more than one module.",
    "partial_index": "Analysis or linking is incomplete. More evidence may appear.",
    "missing_body": "Open the function to prioritize its analysis. Some functions have no usable representation.",
    "external": "Indirect calls, missing modules or alternative providers may leave gaps.",
    "unchosen": "Only the first available static route is shown. Other routes may exist.",
    "bounds": "The search reached its work limit. Only the available portion is shown.",
    "boundaries": "The trace stops at calls or depends on memory, indirect effects or merging paths.",
    "incomplete": "The engine or operand evidence is incomplete.",
    "insufficient": "Missing, optimized or unrecognized operations can hide this relationship.",
    "literal": "The query is a label. Only the selected locations define this check.",
    "parameter": "This input is used by a recorded operand.",
    "read": "Read through an address derived from the selected input.",
    "write": "Write through an address derived from the selected input.",
    "operation": "An explicit operand links this operation to the result.",
    "result": "Return site with an explicit value.",
    "round": "Inspect the local conversion, division or shift and its operands.",
    "call": "This reference has an indexed destination.",
    "callee": "The destination is present at this location.",
}
MAX_STEPS = 64
MAX_ALTERNATIVES = 16


def _empty(scope, claim, *limits, status="unknown"):
    result = dict(status=status, claim=TEXT[claim], claim_key=claim, scope=TEXT[scope], scope_key=scope,
                  links=[], anchors=[], alternatives=[], steps=[], limits=[], limit_keys=[])
    for key in limits:
        _limit(result, key)
    return result


def _limit(result, key):
    if key not in result["limit_keys"]:
        result["limit_keys"].append(key)
        result["limits"].append(TEXT[key])


def _step(ref, role, reason, *, address=None, operation=None, opcode=None, **details):
    rva = None
    if address is not None:
        rva = hex(int(ref["rva"], 16) + int(address, 16) - int(ref["address"], 16))
    return dict(ref=ref, role=role, address=address, rva=rva, operation=operation, opcode=opcode,
                status="observed", reason=TEXT[reason], reason_key=reason, **details)


def _node(ref, node, role, reason):
    keys = ("address", "operation", "opcode", "parameter", "size", "offset", "scale", "effect",
            "rounding", "constant", "distance", "input_bits", "output_bits", "width", "lines", "literals")
    return _step(ref, role, reason, **{k: node[k] for k in keys if k in node})


def _can_round(row):
    effect = row["effect"]
    if effect == "divide":
        # Unit divisors preserve the integral part. A zero divisor is not evidence of rounding.
        value = row.get("constant")
        if value is not None and (int(value, 16) in (0, 1) or
                                  row["signed"] and int(value, 16) == (1 << row["input_bits"]) - 1):
            return False
        return True
    if effect in ("arithmetic-right", "logical-right"):
        return bool(row.get("distance"))
    if effect in ("truncate", "slice"):
        return row["output_bits"] < row["input_bits"]
    return effect in ("float-round", "float-to-integer")


def _returns(ref, body, parameter, result):
    flow = Flow(body)
    roots = [op for op in flow.operations.values() if op["opcode"] == "RETURN"
             and len(op.get("inputs", ())) >= 2]
    if len(roots) > 8:
        _limit(result, "bounds")
    seen = set()
    for root in roots[:8]:
        values = root["inputs"][1:]
        if not any(("source" in v or "parameter" in v or "raw" in v) for v in values):
            _limit(result, "incomplete")
            continue
        trace = trace_value(body, operation=root["id"], direction="backward", limit=MAX_STEPS)
        if trace["partial"]:
            _limit(result, "incomplete")
        nodes = trace["nodes"]
        if trace["boundaries"]:
            _limit(result, "boundaries")
        if parameter is not None and not any(node.get("parameter") == parameter for node in nodes):
            continue
        # A slot is just an ordinal. Keep its role and the exact site of each observation.
        for node in nodes:
            key = node["operation"]
            if key in seen:
                continue
            if len(seen) == MAX_STEPS:
                _limit(result, "bounds")
                return
            seen.add(key)
            role, reason = {
                "PARAMETER": ("parameter", "parameter"), "RETURN": ("return", "result"),
                "LOAD": ("read", "operation"), "CALL": ("call", "operation"),
                "CALLIND": ("call", "operation")
            }.get(node["opcode"], ("transform", "operation"))
            result["steps"].append(_node(ref, node, role, reason))


def explain_body(ref, body, request):
    kind, parameter = request["kind"], request.get("parameter")
    if not body or ref["status"] in ("pending", "error", "skipped"):
        return _empty(kind, "pending", "missing_body")
    facts = refine(body)
    result = _empty(kind, {"field": "access", "return": "returns", "rounding": "rounds"}[kind],
                    status="observed")
    if facts["partial"] or ref["status"] == "partial":
        _limit(result, "incomplete")
    if kind == "return":
        _returns(ref, body, parameter, result)
    else:
        if kind == "field":
            offset = request.get("offset")
            rows = [row for row in facts["fields"] if (parameter is None or row["parameter"] == parameter)
                    and (offset is None or row["offset"] == offset)]
            if facts["unresolved"]:
                _limit(result, "incomplete")
        else:
            rows = [row for row in facts["transforms"] if _can_round(row)]
            if parameter is not None:
                trace = trace_value(body, parameter=parameter, direction="forward", limit=MAX_STEPS)
                if trace["partial"]:
                    _limit(result, "incomplete")
                ops = {item["operation"] for item in trace["nodes"]}
                rows = [row for row in rows if row["operation"] in ops]
                if trace["boundaries"]:
                    _limit(result, "boundaries")
        for row in rows[:MAX_STEPS]:
            role = row.get("kind", "rounding")
            result["steps"].append(_node(ref, row, role, role if kind == "field" else "round"))
        if len(rows) > MAX_STEPS:
            _limit(result, "bounds")
    if not result["steps"]:
        return _empty(kind, "no_" + kind, *result["limit_keys"], "insufficient")
    if result["limit_keys"]:
        result["status"] = "partial"
    return result


def _path(db, pid, origin, goal):
    route = graph.route(db, pid, origin["module"], origin["rva"],
                        goal and goal["module"], goal and goal["rva"])
    steps = route["steps"]
    if route["start"] == route["goal"]:
        return _empty("path", "same", "external")
    complete = bool(steps) and all(e["source"] and e["status"] == "linked" and e["target"] for e in steps)
    if not complete:
        result = _empty("path", "no_path", "external")
    elif goal:
        result = _empty("path", "chain", "unchosen", status="observed")
    elif steps[-1]["target"]["module"] != origin["module"]:
        result = _empty("path", "cross", "unchosen", status="observed")
    else:
        result = _empty("path", "local", "external", status="partial")
    if route["limited"]:
        _limit(result, "bounds")
    if not route["indexed"]:
        _limit(result, "partial_index")
    if complete:
        refs = {}
        for edge in steps:
            ends = []
            for point in (edge["source"], edge["target"]):
                key = point["module"], point["rva"]
                if key not in refs:
                    refs[key] = views._row(views.lookup(db, pid, *key))
                ends.append(refs[key])
            src, dst = ends
            va = int(src["address"], 16) - int(src["rva"], 16) + int(edge["site"], 16)
            result["steps"].extend((_step(src, "call", "call", address=hex(va)),
                                    _step(dst, "callee", "callee", address=dst["address"])))
            result["links"].append(edge)
    # A gap stays visible even when a different branch led to the target.
    alternatives = {}
    for edge in route["alternatives"]:
        if not edge["source"]:
            continue
        result["links"].append(edge)
        _limit(result, "external")
        for candidate in edge["candidates"]:
            if candidate.get("rva"):
                location = candidate["module"], candidate["rva"]
                if len(alternatives) < MAX_ALTERNATIVES:
                    alternatives[location] = candidate
                else:
                    _limit(result, "bounds")
    result["alternatives"] = list(alternatives.values())
    return result


def normalize(request):
    data = dict(request)
    raw = data.get("query", "")
    if any(ord(c) < 32 for c in raw) or len(raw) > 500:
        raise ValueError("Enter a single line of up to 500 characters.")
    data["query"] = raw.strip()
    if not data["query"] and not data.get("start"):
        raise ValueError("Choose a function or a search term.")
    if (("goal" in data and data["kind"] != "path") or ("parameter" in data and data["kind"] == "path")
            or ("offset" in data and data["kind"] != "field")):
        raise ValueError("Choose parameters appropriate for this check.")
    for key in ("start", "goal"):
        if key in data:
            data[key] = dict(module=data[key]["module"], rva=hexadecimal(data[key]["rva"]))
    return data


def _evaluate(db, pid, request):
    pr = project(db, pid)
    start, goal = request.get("start"), request.get("goal")
    if goal:
        goal = views._row(views.lookup(db, pid, goal["module"], goal["rva"]))
    query = request["query"]
    if start:
        matches = [views._row(views.lookup(db, pid, start["module"], start["rva"]))]
        more = False
    elif len(query) <= 384:
        page = views.functions(db, pid, q=query, limit=MAX_ALTERNATIVES)
        matches, more = page["items"], bool(page["next"])
    else:
        matches, more = [], False
    if not matches:
        result = _empty("names", "no_match", "short" if len(query) > 384 else "search")
    elif len(matches) > 1:
        result = _empty("names", "several", "choose")
        if more:
            _limit(result, "bounds")
    elif request["kind"] == "path":
        result = _path(db, pid, matches[0], goal)
    else:
        ref = matches[0]
        body = views.body(db, pid, ref["module"], ref["rva"])
        result = explain_body(ref, body, request)
    if query and start:
        _limit(result, "literal")
    if not pr["linked"]:
        _limit(result, "partial_index")
    if goal and goal not in matches:
        matches.append(goal)
    result.update(anchors=matches, revision=pr["revision"])
    dependencies = _dependencies(request, result)
    version = _version(db, pid, dependencies)
    result["token"] = identity(pid, request, version, _public(request, result))
    return result, dependencies, version


def answer(db, pid, request):
    return _evaluate(db, pid, normalize(request))[0]


def _point(ref):
    return {"module": ref["module"], "rva": ref["rva"]} if ref else None


def _public(request, result):
    # Ids, names, reasons from the decoder, user text and the query itself stay private.
    return dict(kind=request["kind"], status=result["status"], claim_key=result["claim_key"],
                limit_keys=result["limit_keys"], scope_key=result["scope_key"],
                anchors=[_point(ref) for ref in result["anchors"]],
                alternatives=[_point(ref) for ref in result["alternatives"]],
                steps=[dict(ref=_point(item["ref"]), rva=item["rva"], role=item["role"])
                       for item in result["steps"]],
                links=[dict(source=_point(link["source"]), target=_point(link["target"]),
                            site=link["site"], status=link["status"]) for link in result["links"]])


def _dependencies(request, result):
    points = {}
    def include(ref):
        if ref:
            points[ref["module"], ref["rva"]] = True
    for ref in result["anchors"] + result["alternatives"]:
        include(ref)
    for step in result["steps"]:
        include(step["ref"])
    for link in result["links"]:
        include(link["source"])
        include(link["target"])
    return dict(points=sorted(points), links=[link["id"] for link in result["links"]],
                search="start" not in request, path=request["kind"] == "path")


def _version(db, pid, depends):
    pr = project(db, pid)
    marks = [pr["profile"]]
    for mid, rva in depends["points"]:
        row = db.execute("""SELECT f.fid,f.completed,n.revision,a.component,a.cluster FROM functions f
              JOIN members s USING(mid) LEFT JOIN notes n ON n.pid=s.pid AND n.mid=f.mid AND n.rva=f.rva
              LEFT JOIN assignments a ON a.pid=s.pid AND a.fid=f.fid
              WHERE s.pid=? AND f.mid=? AND f.rva=?""", (pid, mid, rva)).fetchone()
        marks.append(tuple(row) if row else None)
    if depends["path"]:
        marks.extend((pr["linked"], pr["link_cursor"]))
        for edge in depends["links"]:
            row = db.execute("""SELECT e.target,b.target_mid,b.target_rva,b.status,b.candidates FROM edges e
                            LEFT JOIN bindings b ON b.pid=? AND b.eid=e.eid WHERE e.eid=?""",
                             (pid, edge)).fetchone()
            marks.append(tuple(row) if row else None)
    if depends["search"] or depends["path"] and not pr["linked"]:
        marks.append(tuple(db.execute("""SELECT count(*),sum(m.known),sum(m.direct),sum(m.other)
               FROM modules m JOIN members s USING(mid) WHERE s.pid=?""", (pid,)).fetchone()))
    return identity("question/1", marks)


def prepare(db, pid, request, expected=None):
    request = normalize(request)
    result, dependencies, version = _evaluate(db, pid, request)
    if expected is not None and expected != result["token"]:
        raise views.Conflict("The displayed evidence changed. Check the question again.")
    return dict(request=request, receipt=_public(request, result), dependencies=dependencies, version=version)


def save(db, pid, prepared):
    request, receipt = prepared["request"], prepared["receipt"]
    if _version(db, pid, prepared["dependencies"]) != prepared["version"]:
        raise views.Conflict("The evidence changed. Check the question again.")
    now, qid = stamp(), identity(pid, request)
    db.execute("""INSERT INTO questions(pid,qid,request,receipt,dependencies,version,updated)
           VALUES(?,?,?,?,?,?,?) ON CONFLICT(pid,qid) DO UPDATE SET
           receipt=excluded.receipt,dependencies=excluded.dependencies,version=excluded.version,
           updated=excluded.updated""", (pid, qid, dump(request), dump(receipt),
                                         dump(prepared["dependencies"]), prepared["version"], now))
    db.execute("UPDATE projects SET updated=? WHERE id=?", (now, pid))
    return dict(id=qid, request=request, status=receipt["status"], updated=now, stale=False,
                token=identity(pid, request, prepared["version"], receipt))


def saved(db, pid, cursor=None, limit=20, *, public=False):
    project(db, pid)
    scope = ("questions", pid, public)
    before = unpack_cursor(scope, cursor, 1)[0] if cursor else (1 << 63) - 1
    rows = db.execute("""SELECT * FROM questions WHERE pid=? AND seq<? ORDER BY seq DESC LIMIT ?""",
                      (pid, before, limit+1)).fetchall()
    items = []
    for row in rows[:limit]:
        stale = _version(db, pid, json.loads(row["dependencies"])) != row["version"]
        receipt = json.loads(row["receipt"])
        if public:
            items.append(dict(receipt, stale=stale))
        else:
            request = json.loads(row["request"])
            # Resolve only explicit locations in this project. Neither the
            # stored request nor the portable receipt includes local names.
            anchors = []
            for field in ("start", "goal"):
                if point := request.get(field):
                    ref = views.reference(db, pid, point["module"], point["rva"])
                    if ref:
                        anchors.append(ref)
            # Reconstruct the saved answer's token, even if the live index has
            # advanced. Only the private list needs it for a current comparison.
            items.append(dict(id=row["qid"], request=request, status=receipt["status"],
                              token=identity(pid, request, row["version"], receipt),
                              anchors=anchors, updated=row["updated"], stale=stale))
    return dict(items=items, next=pack_cursor(scope, rows[limit-1]["seq"]) if len(rows) > limit else None)
