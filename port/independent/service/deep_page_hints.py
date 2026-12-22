# SPDX-License-Identifier: MIT
"""A page-local review cue for one call through an explicit import thunk.

The original comparison detail remains authoritative. Never infer behavior or
automatically carry notes forward. Every probe runs in the current read snapshot.
"""
from __future__ import annotations

import re
from time import monotonic

from . import deep_compare, deep_dependencies, deep_report_roles as roles


LOCAL_EVIDENCE = "The same module content, analysis profile and offset are present in both builds."
_PROJECT = re.compile(r"[0-9a-f]{32}")
_MAX_BRIDGES = 64
_SECONDS = .008
_WARNING = "A recorded call leads to different provider locations in these builds."
_SCOPE = "One recorded call through an import thunk was checked. Runtime effects are unknown."
_NEXT = "Open both destinations and compare the same inputs at the recorded call site."

# Fetch the first two outgoing edges of every kind before classifying. A
# second edge, including an unresolved one at the same site, blocks the cue.
_DIRECT = """
    SELECT e.kind, e.site, e.target, a.address, a.size, e.library='' AS local,
           CASE WHEN length(CAST(a.name AS blob))<=512 THEN a.name END AS caller,
           CASE WHEN length(CAST(e.raw AS blob))<=8192 THEN e.raw END AS raw,
           CASE WHEN length(CAST(e.symbol AS blob))<=512 THEN e.symbol END AS symbol,
           t.thunk, t.exported, t.status,
           CASE WHEN length(CAST(t.name AS blob))<=512 THEN t.name END AS name,
           CASE WHEN length(CAST(t.namespace AS blob))<=512 THEN t.namespace END AS namespace,
           l.status AS left_status, r.status AS right_status
    FROM edges e INDEXED BY edge_source
    CROSS JOIN functions a ON a.mid=e.mid AND a.rva=e.source
    LEFT JOIN functions t ON t.mid=e.mid AND t.rva=e.target
    LEFT JOIN bindings l ON l.pid=? AND l.eid=e.eid
    LEFT JOIN bindings r ON r.pid=? AND r.eid=e.eid
    WHERE e.mid=? AND e.source=? AND a.thunk=0 AND a.status='ok'
    ORDER BY e.eid LIMIT 2"""


def _eligible(row):
    if not isinstance(row, dict):
        return None
    source, target = row.get("before"), row.get("after")
    if (row.get("status") != "stable" or row.get("limits") != [deep_compare.DIRECT_SCOPE]
            or row.get("evidence") != [LOCAL_EVIDENCE] or row.get("differences") != []
            or row.get("alternatives") != [] or row.get("truncated") is not False
            or row.get("conflicts") != [] or "provider_hint" in row or "dependencies" in row
            or not isinstance(source, dict) or not isinstance(target, dict)
            or any(not source.get(k) or source[k] != target.get(k) for k in ("module", "rva", "address"))
            or source.get("name") != target.get("name")
            or not deep_dependencies._point(source["module"], source["address"])):
        return None
    return deep_dependencies._point(source["module"], source["rva"])


def _direct(db, pid, other, source, ref):
    rows = db.execute(_DIRECT, (pid, other, *source)).fetchall()
    if len(rows) != 1:
        return None
    row = rows[0]
    if (row["kind"] != "direct" or not row["local"] or row["address"] != ref["address"]
            or row["caller"] is None or row["caller"] != ref.get("name")
            or row["left_status"] is not None or row["right_status"] is not None
            or row["thunk"] != 1 or row["exported"] != 0 or row["status"] != "ok"
            or not row["name"] or row["symbol"] != row["name"] or row["namespace"] is None
            or not deep_dependencies._point(source[0], row["site"])
            or not deep_dependencies._point(source[0], row["target"])
            or not isinstance(row["size"], int)
            or not 0 <= int(row["site"], 16) - int(source[1], 16) < row["size"]):
        return None
    raw = roles._record(row["raw"])
    if (raw.get("computed") is not False or raw.get("origin") != "Ghidra call flow"
            or raw.get("default_flow") != "call" or raw.get("flow_override") != "NONE"
            or raw.get("source") != source[1] or raw.get("via_thunk") != row["target"]
            or raw.get("library") != "" or raw.get("version") != "" or raw.get("ordinal") is not None
            or any(raw.get(k) != row[k] for k in ("site", "symbol", "target", "kind"))):
        return None
    opcode = raw.get("instruction_mnemonic")
    if not isinstance(opcode, str) or opcode.lower() not in ("bl", "call", "callq"):
        return None
    return row, opcode.lower()


_ROLES = """
    SELECT s.mid,f.rva,f.thunk,f.exported,f.status,m.architecture,m.format,
           CASE WHEN length(CAST(f.namespace AS blob))<=512 THEN f.namespace END AS namespace
    FROM members s CROSS JOIN functions f INDEXED BY by_name
      ON f.mid=s.mid AND f.name=?
    CROSS JOIN modules m ON m.mid=s.mid
    WHERE s.pid=? LIMIT 3"""


def _possible(db, pid, other):
    # Same catalog of exact modules cannot select two distinct unique exports.
    # Stop before the symbol lookup if the membership check would be too large.
    query = "SELECT mid FROM members WHERE pid=? ORDER BY mid LIMIT 129"
    a, b = (db.execute(query, (project,)).fetchall() for project in (pid, other))
    return None if len(a) > 128 or len(b) > 128 else a != b


def _endpoint(db, pid, mid, fn, module, suppliers):
    rows = db.execute(_ROLES, (fn["name"], pid)).fetchall()
    if len(rows) != 2 or any(r["status"] != "ok" or r["namespace"] != fn["namespace"] for r in rows):
        return None
    kinds = {(r["thunk"], r["exported"]): r for r in rows}
    if set(kinds) != {(1, 0), (0, 1)}:
        return None
    importer, provider = kinds[1, 0], kinds[0, 1]
    target = deep_dependencies._point(provider["mid"], provider["rva"])
    if not target or target[0] == mid or importer["mid"] != mid or importer["rva"] != fn["target"]:
        return None
    key = (pid, mid, target[0])
    # Cache only successful per-image checks in this read transaction. Every
    # symbol still requires unique roles, explicit declaration and verified link.
    if key not in suppliers:
        pair = roles._pair(db, pid, fn, module)
        if not pair:
            return None
        owner, library, version = pair[0]
        edge = pair[1]["edge"]
        suppliers[key] = owner, library
    else:
        owner, library = suppliers[key]
        edges = db.execute(roles._IMPORT, (pid, mid, fn["target"])).fetchall()
        if len(edges) != 1:
            return None
        version = roles._link(edges[0], importer, provider, fn["name"], library)
        if version is None:
            return None
        edge = edges[0]["eid"]
    return (owner, library, version, edge), target


def _change(db, pid, other, mid, fn, suppliers):
    module = db.execute("SELECT format,architecture,profile FROM modules WHERE mid=?", (mid,)).fetchone()
    if not module or module["architecture"] not in ("arm64", "x86-64"):
        return None
    left = _endpoint(db, pid, mid, fn, module, suppliers)
    right = _endpoint(db, other, mid, fn, module, suppliers)
    if not left or not right or left[0] != right[0] or left[1] == right[1]:
        return None
    return module["architecture"]


def decorate(db, pid, other, support, page):
    """Do not surface an old result if the project tuple no longer matches."""
    projects = {"current": pid, "other": other, "support": support}
    if (not isinstance(page, dict) or page.get("projects") != projects or "provider_check" in page
            or not isinstance(page.get("items"), list) or not 1 <= len(page["items"]) <= 200
            or pid == other or support in (pid, other)
            or any(not isinstance(p, str) or not _PROJECT.fullmatch(p) for p in (pid, other))
            or (support is not None and (not isinstance(support, str) or not _PROJECT.fullmatch(support)))):
        return page
    deadline = monotonic() + _SECONDS
    result = list(page["items"])
    cache, suppliers = {}, {}
    checked = flagged = 0
    limit = None
    for i, row in enumerate(result):
        source = _eligible(row)
        if not source:
            continue
        if monotonic() >= deadline:
            limit = "time"
            break
        call = _direct(db, pid, other, source, row["before"])
        if monotonic() >= deadline:
            limit = "time"
            break
        if not call:
            checked += 1
            continue
        fn, opcode = call
        key = source[0], fn["target"]
        if not cache:
            possible = _possible(db, pid, other)
            if monotonic() >= deadline:
                limit = "time"
                break
            if possible is None:
                limit = "modules"
                break
            if not possible:
                return page
        if key not in cache:
            if len(cache) >= _MAX_BRIDGES:
                limit = "thunks"
                break
            cache[key] = _change(db, pid, other, source[0], fn, suppliers)
        if monotonic() >= deadline:
            limit = "time"
            break
        checked += 1
        architecture = cache[key]
        if not architecture or (architecture == "arm64") != (opcode == "bl"):
            continue
        offset = int(fn["site"], 16) - int(source[1], 16)
        if architecture == "arm64" and (offset % 4 or offset + 4 > fn["size"]):
            continue
        hint = dict(scope="single-call-thunk", site=fn["site"], rva=fn["target"], local_status=row["status"])
        result[i] = dict(row, status="review", conflicts=[_WARNING], limits=[_SCOPE], suggestion=_NEXT,
                         provider_hint=hint)
        flagged += 1
    if not flagged and not limit:
        return page
    return dict(page, items=result, provider_check=dict(checked=checked, flagged=flagged, limit=limit))
