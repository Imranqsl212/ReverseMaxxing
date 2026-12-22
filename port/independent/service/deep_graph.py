# SPDX-License-Identifier: MIT
"""Evidence-preserving project links and local, bounded navigation."""
from __future__ import annotations

from collections import Counter, deque
import json
import re
from time import monotonic

from . import deep_catalog
from .deep_index import dump, hexadecimal, pack_cursor, stamp, unpack_cursor
from .deep_store import _counter, member, one, project
from .deep_views import body, lookup, reference


def _resolve(db, pid, row):
    raw = json.loads(row["raw"])
    source = row["mid"]
    if row["kind"] in ("import", "indirect") and (row["symbol"] or raw.get("ordinal") is not None):
        result = deep_catalog.providers(db, pid, source, row["symbol"], row["library"],
                                        raw.get("version") or "", raw.get("ordinal"))
        if result["status"] == "linked":
            target = result["candidates"][0]
            if row["kind"] != "import" or raw.get("computed"):
                result.update(status="possible", reason="A computed reference does not determine a unique call.")
            elif not target.get("rva") or not reference(db, pid, target["mid"], target["rva"]):
                result.update(status="possible", reason="The provider symbol has no indexed function at that offset.")
        return result
    rva = raw.get("target")
    if rva:
        return {"status": "possible", "reason": "Only a candidate destination was observed.",
                "candidates": [{"mid": source, "rva": rva, "symbol": row["symbol"], "origin": raw["origin"]}]}
    return {"status": "unresolved", "reason": "No identified destination for this reference.", "candidates": []}


def link_page(store, pid, cursor, limit=128):
    """Bind against this build's membership only. Reused images need new bindings."""
    start = monotonic()
    with store.db(True) as db:
        pr = project(db, pid)
        if pr["status"] != "running" or pr["link_cursor"] != cursor or pr["linked"]:
            return False
        rows = db.execute("""SELECT e.* FROM edges e JOIN members m USING(mid)
            WHERE m.pid=? AND e.target IS NULL AND e.eid>? ORDER BY e.eid LIMIT ?""",
                          (pid, cursor, limit + 1)).fetchall()
        counts, last = Counter(), cursor
        for row in rows[:limit]:
            info = _resolve(db, pid, row)
            last = row["eid"]
            target = info["candidates"][0] if info["status"] == "linked" else {}
            if target:
                counts[row["mid"]] += 1
            db.execute("""INSERT INTO bindings(pid,eid,target_mid,target_rva,status,reason,candidates)
                       VALUES(?,?,?,?,?,?,?)""", (pid, last, target.get("mid"), target.get("rva"), info["status"],
                                                  info["reason"], dump(info)))
        for mid, delta in counts.items():
            db.execute("UPDATE members SET resolved=resolved+? WHERE pid=? AND mid=?", (delta, pid, mid))
        done = len(rows) <= limit
        db.execute("""UPDATE projects SET linked=?,link_cursor=?,updated=? WHERE id=?""",
                   (done, last, stamp(), pid))
        _counter(db, pid, None, "link", "committed", cursor=str(cursor), next_cursor=None if done else str(last),
                 count=min(limit, len(rows)), duration=(monotonic()-start)*1000)
        return True


def _origin(item):
    if item.get("origin") == "Ghidra call instruction":
        item.update(recorded_origin=item["origin"], origin="Ghidra call flow")


def _transfer(raw):
    """Project saved provenance without modifying the stored observation.

    Kind describes how a destination was identified. A direct destination
    does not say which instruction led to it. Old rows only recorded the
    effective flow, even when the original label claimed an instruction.
    """
    origin = raw.get("origin")
    raw["transfer"] = "flow"
    mnemonic = raw.get("instruction_mnemonic")
    if not isinstance(mnemonic, str) or not 0 < len(mnemonic) <= 96 or not mnemonic.isprintable() or not mnemonic.strip():
        raw["instruction_mnemonic"] = None
    raw.setdefault("flow_override", None)
    raw.setdefault("default_flow", None)
    _origin(raw)
    if origin == "Ghidra thunk":
        raw["transfer"] = "thunk"
    elif origin in ("Ghidra call flow", "Ghidra computed call candidate") and raw["instruction_mnemonic"]:
        if raw["default_flow"] == "jump" and raw["flow_override"] in ("CALL", "CALL_RETURN"):
            raw["transfer"] = "jump"
        elif raw["default_flow"] == "call" and raw["flow_override"] == "NONE":
            raw["transfer"] = "call"


def _edge(db, pid, row):
    mid = row["mid"]
    source = reference(db, pid, mid, row["source"])
    raw = json.loads(row["raw"])
    _transfer(raw)
    if row["target"] is not None:
        target = reference(db, pid, mid, row["target"])
        status = "linked" if target else "unresolved"
        reason = "Static link in this module." if target else "Destination not indexed."
        info = {}
    elif row["binding"] is not None:
        info = json.loads(row["binding"])
        status, reason = info["status"], info["reason"]
        if reason == "No identified destination for this call.":
            reason = "No identified destination for this reference."
        target = reference(db, pid, row["target_mid"], row["target_rva"]) if row["target_mid"] else None
        if status == "linked" and not target:
            status, reason = "unresolved", "Unavailable destination."
    else:
        target, status, reason, info = None, "unresolved", "Project binding is pending.", {}
    candidates = []
    for candidate in info.get("candidates", [])[:16]:
        _origin(candidate)
        ref = reference(db, pid, candidate["mid"], candidate["rva"]) if candidate.get("rva") else None
        if ref is None:
            ref = {"module": candidate["mid"], "rva": None, "name": candidate.get("symbol"),
                   "module_name": candidate.get("library"), "candidate_rva": candidate.get("rva")}
        candidates.append(dict(candidate, **ref))
    return dict(raw, id=row["eid"], source=source, target=target, status=status, reason=reason,
                declarations=info.get("declarations", [])[:16],
                candidates=candidates, conflicts=info.get("conflicts", [])[:16],
                truncated=bool(info.get("truncated") or len(info.get("candidates", [])) > 16
                               or len(info.get("conflicts", [])) > 16))


_COLUMNS = """SELECT e.*,b.candidates AS binding,b.target_mid,b.target_rva FROM edges e
               LEFT JOIN bindings b ON b.pid=? AND b.eid=e.eid AND b.rowid<=? """


def edges(db, pid, module, rva, direction="out", cursor=None, limit=60):
    if direction not in ("in", "out") or not 1 <= limit <= 200:
        raise ValueError("Choose incoming or outgoing calls and up to 200 links.")
    rva = hexadecimal(rva)
    lookup(db, pid, module, rva)
    scope = ("edges", pid, module, rva, direction)
    if cursor:
        high, version, after = unpack_cursor(scope, cursor, 3)
    else:
        high = db.execute("SELECT coalesce(max(eid),0) FROM edges").fetchone()[0]
        version = db.execute("SELECT coalesce(max(rowid),0) FROM bindings").fetchone()[0]
        after = 0
    if direction == "out":
        rows = db.execute(_COLUMNS + """WHERE e.mid=? AND e.source=? AND e.eid>? AND e.eid<=?
                          ORDER BY e.eid LIMIT ?""", (pid, version, module, rva, after, high, limit+1)).fetchall()
    else:
        # Both arms are index seeks. Do not materialize all callers of a common helper.
        direct = db.execute(_COLUMNS + """WHERE e.mid=? AND e.target=? AND e.eid>? AND e.eid<=?
                            ORDER BY e.eid LIMIT ?""", (pid, version, module, rva, after, high, limit+1)).fetchall()
        cross = db.execute("""SELECT e.*,b.candidates AS binding,b.target_mid,b.target_rva
               FROM bindings b JOIN edges e ON e.eid=b.eid
               WHERE b.pid=? AND b.target_mid=? AND b.target_rva=? AND b.rowid<=? AND b.eid>? AND b.eid<=?
               ORDER BY b.eid LIMIT ?""", (pid, module, rva, version, after, high, limit+1)).fetchall()
        rows = sorted(direct+cross, key=lambda x: x["eid"])
    nxt = pack_cursor(scope, high, version, rows[limit-1]["eid"]) if len(rows) > limit else None
    return {"items": [_edge(db, pid, row) for row in rows[:limit]], "next": nxt}


def single(db, pid, eid):
    row = one(db, _COLUMNS + "JOIN members m ON m.mid=e.mid WHERE m.pid=? AND e.eid=?",
              pid, (1 << 63) - 1, pid, eid)
    return _edge(db, pid, row)


def _site_evidence(record, site):
    """Show the instruction and a unique High operation without inferring the target."""
    if not record or record.get("high_available") is not True:
        return None
    listing = [r for r in record.get("instructions", ()) if r.get("address") == site]
    if (len(listing) != 1 or not isinstance(listing[0].get("bytes"), str) or
            not re.fullmatch(r"[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2}){0,14}", listing[0]["bytes"])):
        return None
    supplement = record.get("call_supplement") or {}
    candidates = [(key, item) for key, rows in (
        ("profile", record.get("high_operations", ())), ("address", supplement.get("items", ())))
        for item in rows if item.get("address") == site and item.get("opcode") in ("CALL", "CALLIND")]
    if len(candidates) != 1:
        return None
    method, op = candidates[0]
    if (not isinstance(op.get("id"), str) or not isinstance(op.get("block"), str) or
            not re.fullmatch(re.escape(site) + r":-?[0-9]{1,10}", op["id"]) or
            not re.fullmatch(r"-?[0-9]{1,10}", op["block"]) or
            (method == "address" and not record.get("profile_clipped"))):
        return None
    return dict(method=method, operation=op, instruction=listing[0],
                partial=bool(record.get("profile_clipped") or supplement.get("partial")))


def compare_call(db, pid, edge):
    from .deep_facts import compare_call as compare, refine
    row = single(db, pid, edge)
    result = {"status": "unknown", "arguments": [], "return": {"status": "unknown"}}
    if row["status"] != "linked" or not row["target"]:
        return {"comparison": result, "reason": row["reason"]}
    src, dst = row["source"], row["target"]
    left = body(db, pid, src["module"], src["rva"])
    if not left:
        return {"comparison": result, "reason": "Both bodies must be available."}
    image = member(db, pid, src["module"])
    base = json.loads(image["metadata"])["imagebase"]
    site = hex(int(base, 16) + int(row["site"], 16))
    evidence = _site_evidence(left, site)
    if evidence:
        evidence.update(project=pid, module=src["module"], rva=src["rva"], edge=edge)
    proof = {"site": site, "pcode": evidence} if evidence else {}
    right = body(db, pid, dst["module"], dst["rva"])
    if not right:
        return {"comparison": result, "reason": "Both bodies must be available.", **proof}
    result = {"comparison": compare(refine(left), refine(right), site), **proof}
    result["site"] = site
    # Argument observations require one local edge and independent high
    # P-code evidence. They do not identify a machine instruction.
    if (src["module"] == dst["module"] and row.get("kind") == "direct" and not row.get("computed")
            and not db.execute("""SELECT 1 FROM edges WHERE mid=? AND source=? AND site=?
                                 AND eid!=? LIMIT 1""", (src["module"], src["rva"], row["site"], edge)).fetchone()):
        from .deep_facts_observations import call_observations
        where = dict(module=src["module"], module_sha256=image["sha256"], architecture=image["architecture"])
        result["observations"] = call_observations(dict(left, **where), dict(right, **where), site, enabled=True)
    return result


def route(db, pid, module, rva, to_module=None, to_rva=None, *, breadth=2048, depth=20, seconds=1.2):
    """Breadth-first search through established static links only.

    Results describe an observed path in a particular build, not a runtime trace.
    Record the nearest unresolved transitions even when a path exists.
    """
    if bool(to_module) != bool(to_rva):
        raise ValueError("Select a destination module and function together.")
    start = (module, hexadecimal(rva))
    goal = (to_module, hexadecimal(to_rva)) if to_module else None
    origin = reference(db, pid, *start)
    destination = reference(db, pid, *goal) if goal else None
    if not origin or (goal and not destination):
        raise KeyError("Function")
    stop = monotonic() + seconds
    queue = deque([(start, 0)])
    via = {start: None}
    frontier, alternatives, limited = start, [], False
    found = goal == start
    while queue and not found:
        if len(via) >= breadth or monotonic() >= stop:
            limited = True
            break
        point, distance = queue.popleft()
        if distance >= depth:
            limited = True
            continue
        rows = db.execute("""SELECT e.eid,e.mid,e.target,b.target_mid,b.target_rva FROM edges e
                         LEFT JOIN bindings b ON b.pid=? AND b.eid=e.eid
                         WHERE e.mid=? AND e.source=? ORDER BY e.eid LIMIT 257""", (pid, *point)).fetchall()
        if len(rows) > 256:
            limited = True
        for row in rows[:256]:
            if row["target"] is not None:
                dest = (row["mid"], row["target"])
            elif row["target_mid"] is not None:
                dest = (row["target_mid"], row["target_rva"])
            else:
                if len(alternatives) < 16:
                    alternatives.append(row["eid"])
                continue
            if dest in via:
                continue
            via[dest] = (point, row["eid"])
            if dest == goal or (not goal and dest[0] != start[0]):
                frontier, found = dest, True
                break
            if frontier == start:
                frontier = dest
            queue.append((dest, distance + 1))
            if len(via) >= breadth:
                limited = True
                break
    if goal:
        frontier = goal if found else start
    path = []
    while via[frontier]:
        frontier, eid = via[frontier]
        path.append(eid)
    steps = [single(db, pid, key) for key in reversed(path)]
    pr = project(db, pid)
    incomplete = limited or not pr["linked"]
    if (goal and found) or (steps and not goal):
        status, reason = "linked", "Static path in the selected build. Execution was not observed."
    elif incomplete:
        status, reason = "partial", "The search or index is incomplete. A path may still exist."
    else:
        status, reason = "unknown", "No verified static path was found. Indirect calls or missing modules may intervene."
    return {"status": status, "start": origin, "goal": destination, "steps": steps,
            "alternatives": [single(db, pid, key) for key in alternatives],
            "reason": reason, "visited": len(via), "limited": limited, "indexed": bool(pr["linked"])}
