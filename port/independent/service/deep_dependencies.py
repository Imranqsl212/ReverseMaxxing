# SPDX-License-Identifier: MIT
"""Local, bounded check of stored import bindings below a shared image location.

A result describes the indexed call sites in this pair of projects only.
The same source image and location must exist on both sides. Stop on the
first differing target of a path. Never infer which calls actually ran.
"""
from collections import Counter, deque
import json
import re
from time import monotonic

from .deep_index import identity

_MAX_NODES, _MAX_EDGES, _MAX_EXAMPLES = 16, 64, 4
_SECONDS = 0.012
_HEX = re.compile(r"-?0x[0-9a-f]{1,16}")
_ID = re.compile(r"[a-f0-9]{64}")
# Do not select user notes, body payloads, names or arbitrary-length JSON.
_EDGES = """
    SELECT e.eid,e.site,e.kind,e.target,
      CASE WHEN length(CAST(e.raw AS blob))<=8192 THEN e.raw END AS record,
      l.status AS a_status,l.target_mid AS a_mid,l.target_rva AS a_rva,
      r.status AS b_status,r.target_mid AS b_mid,r.target_rva AS b_rva,
      CASE WHEN length(CAST(l.candidates AS blob))<=16384 THEN l.candidates END AS a_info,
      CASE WHEN length(CAST(r.candidates AS blob))<=16384 THEN r.candidates END AS b_info
    FROM edges AS e INDEXED BY edge_source
    LEFT JOIN bindings l ON l.pid=? AND l.eid=e.eid
    LEFT JOIN bindings r ON r.pid=? AND r.eid=e.eid
    WHERE e.mid=? AND e.source=? ORDER BY e.eid LIMIT ?"""


def _point(mid, rva):
    if (isinstance(mid, str) and _ID.fullmatch(mid) and isinstance(rva, str)
            and _HEX.fullmatch(rva) and hex(int(rva, 16)) == rva):
        return mid, rva
    return None


def _entry(db, pid, location):
    if not location:
        return None
    mid, rva = location
    row = db.execute("""SELECT m.sha256,m.profile,m.architecture,m.format,f.thunk,f.address
                        FROM members s JOIN projects p ON p.id=s.pid JOIN modules m USING(mid)
                        JOIN functions f USING(mid) WHERE s.pid=? AND s.mid=? AND f.rva=?
                        AND p.profile=m.profile AND p.ready=1 AND p.linked=1 AND m.blocked=0
                        AND m.incomplete=0 AND m.stage IN ('bodies','complete')""", (pid, mid, rva)).fetchone()
    if (row and isinstance(row["sha256"], str) and _ID.fullmatch(row["sha256"]) and
            identity(row["profile"], row["sha256"], row["architecture"], row["format"]) == mid):
        return row["profile"], row["architecture"], row["format"], bool(row["thunk"]), row["address"]
    return None


def _record(text):
    try:
        record = json.loads(text) if isinstance(text, str) else None
    except (ValueError, RecursionError):
        return {}
    return record if isinstance(record, dict) else {}


def _provider(row, prefix, source):
    if row[prefix + "_status"] != "linked":
        return None
    chosen = _point(row[prefix + "_mid"], row[prefix + "_rva"])
    if not chosen or chosen[0] == source[0]:
        return None
    result = _record(row[prefix + "_info"])
    items = result.get("candidates")
    if (result.get("status") != "linked" or result.get("truncated") or
            not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict)):
        return None
    candidate = items[0]
    if ((candidate.get("mid"), candidate.get("rva")) != chosen or
            candidate.get("known_function") is not True or candidate.get("catalog_status") != "ready"
            or candidate.get("library_origin") != "install-name"):
        return None
    return chosen


def _pair(row, source, bridge):
    raw = _record(row["record"])
    if (raw.get("computed") is not False or raw.get("source") != source[1]
            or raw.get("site") != row["site"] or raw.get("kind") != row["kind"]
            or not _point(source[0], row["site"]) or raw.get("target") != row["target"]):
        return None, None
    if bridge and (row["kind"] != "import" or raw.get("origin") != "Ghidra thunk"
                   or raw.get("via_thunk") != source[1] or row["site"] != source[1]):
        return None, None
    if row["kind"] == "direct" and row["a_status"] is None and row["b_status"] is None:
        target = _point(source[0], row["target"])
        return target, target
    if row["kind"] == "import" and row["target"] is None:
        return _provider(row, "a", source), _provider(row, "b", source)
    return None, None


def _ref(location):
    return {"module": location[0], "rva": location[1]}


def bindings(db, pid, other, module, rva, *, address=None):
    """Two recorded calls plus one explicitly marked endpoint thunk.

    Use the current read snapshot. Only the selected detail is inspected,
    with a bounded number of indexed point lookups. Links on both sides are
    required to report a different target. Missing data remain explicit.
    """
    deadline = monotonic() + _SECONDS
    first = _point(module, rva)
    limits = set()
    changes = []
    seen = set()
    entries = {}

    def entry(owner, where):
        if not where:
            return None
        if monotonic() >= deadline:
            limits.add("dependency-time")
            return None
        key = owner, where
        if key not in entries:
            entries[key] = _entry(db, owner, where)
        return entries[key]

    affected = examined = fetched = 0
    queue = deque()
    context = entry(pid, first)
    if (not context or pid == other or context != entry(other, first)
            or (address is not None and address != context[4])):
        limits.add("shared-entry-unavailable")
    else:
        queue.append((first, []))
    while queue:
        current, route = queue.popleft()
        if current in seen:
            continue
        if monotonic() >= deadline:
            limits.add("dependency-time")
            break
        if len(seen) >= _MAX_NODES or fetched >= _MAX_EDGES:
            limits.add("dependency-bound")
            break
        seen.add(current)
        remaining = _MAX_EDGES - fetched
        bridge = len(route) == 2
        # Only a single outgoing binding can extend a path through a thunk.
        # Count rejected rows toward the shared budget as well.
        rows = db.execute(_EDGES, (pid, other, *current, 2 if bridge else remaining + 1)).fetchall()
        if monotonic() >= deadline:
            limits.add("dependency-time")
            break
        # A clipped slice could hide a second target at the same site.
        if len(rows) > remaining:
            limits.add("dependency-bound")
            break
        fetched += len(rows)
        if bridge and len(rows) != 1:
            limits.add("uncertain-thunk")
            continue
        sites = Counter(row["site"] for row in rows)
        for row in rows:
            if monotonic() >= deadline:
                limits.add("dependency-time")
                break
            examined += 1
            if sites[row["site"]] != 1:
                limits.add("multiple-targets")
                continue
            left, right = _pair(row, current, bridge)
            a, b = entry(pid, left), entry(other, right)
            if monotonic() >= deadline:
                limits.add("dependency-time")
                break
            if not a or not b or a[:3] != context[:3] or b[:3] != context[:3]:
                limits.add("unresolved-link")
                continue
            edge = dict(id=row["eid"], kind=row["kind"], source=_ref(current), site=row["site"])
            if left != right:
                affected += 1
                if len(changes) < _MAX_EXAMPLES:
                    changes.append(dict(path=route, call=edge, before=_ref(left), after=_ref(right)))
                else:
                    limits.add("example-bound")
                continue
            if not route or (len(route) == 1 and a[3]):
                queue.append((left, [*route, dict(edge, target=_ref(left))]))
    status = "review" if affected else "unknown" if limits else "same"
    return dict(status=status, scope="two-calls-and-endpoint-thunk", nodes=len(seen),
                examined=examined, different=affected, changes=changes, limit_keys=sorted(limits))
