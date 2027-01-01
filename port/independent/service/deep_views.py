# SPDX-License-Identifier: MIT
"""Local views on the durable index. A page never serializes the entire graph."""
from __future__ import annotations

import json
import re
import time
import uuid
import zlib

from . import deep_cpp
from .deep_index import COMPACT_SUFFIX, dump, hexadecimal, pack_cursor, stamp, unpack_cursor
from .deep_store import _active, available, member, one, project

FIELDS = ("known", "successful", "partial", "errors", "skipped", "remaining",
          "links", "unresolved", "executable", "covered", "overlap", "unknown", "gap_count")
STATES = {"pending", "ok", "partial", "error", "skipped"}


class Conflict(ValueError):
    """A different view saved this annotation."""


def projects(db):
    active = db.execute("SELECT value FROM settings WHERE key='active'").fetchone()
    rows = db.execute("SELECT id,name,status,phase,updated,ready,base FROM projects ORDER BY updated DESC,id")
    return {"active": active[0] if active else None, "projects": [dict(r, ready=bool(r["ready"])) for r in rows]}


def _metrics(row):
    stats = json.loads(row["coverage"])
    stats.update(known=row["known"], successful=row["successful"], partial=row["partial"],
                 errors=row["errors"], skipped=row["skipped"], remaining=available(row),
                 links=row["direct"] + row["resolved"], unresolved=row["other"] - row["resolved"])
    return {k: stats.get(k, 0) for k in FIELDS} | {
        "external_placeholders": (row["placeholders"] or 0) if (row["checked"] or 0) == row["partial"] else None,
        "gaps": [dict(gap, module=row["mid"], name=row["name"]) for gap in stats.get("gaps", [])],
        "indexed": row["stage"] in ("edges", "bodies", "complete"),
    }


def status(db, pid):
    pr = project(db, pid)
    totals = dict.fromkeys(FIELDS, 0)
    gaps = []
    # Aggregate scalar counters in SQLite. Only decode coverage records that
    # contain data, keeping the common status poll cheap for large inventories.
    row = db.execute("""SELECT count(*) AS modules,
        coalesce(sum(coalesce(m.snapshot,'')!=''),0) AS loaded,
        coalesce(sum(m.blocked),0) AS blocked,coalesce(sum(s.reused),0) AS reused,
        coalesce(sum(m.stage NOT IN ('edges','bodies','complete') OR m.incomplete),0) AS unindexed,
        coalesce(sum(coalesce(p.checked,0)!=m.partial),0) AS unchecked,
        coalesce(sum(p.placeholders),0) AS placeholders,
        coalesce(sum(m.known),0) AS known,coalesce(sum(m.successful),0) AS successful,
        coalesce(sum(m.partial),0) AS partial,coalesce(sum(m.errors),0) AS errors,
        coalesce(sum(m.skipped),0) AS skipped,coalesce(sum(m.direct+s.resolved),0) AS links,
        coalesce(sum(m.other-s.resolved),0) AS unresolved
        FROM members s JOIN modules m USING(mid) LEFT JOIN partial_sources p USING(mid)
        WHERE s.pid=?""", (pid,)).fetchone()
    modules, loaded, blocked, reused = (row[k] for k in ("modules", "loaded", "blocked", "reused"))
    external = None if row["unchecked"] else row["placeholders"]
    indexed = not row["unindexed"]
    for k in ("known", "successful", "partial", "errors", "skipped", "links", "unresolved"):
        totals[k] = row[k]
    totals["remaining"] = sum(totals[k] * (1 if k == "known" else -1)
                              for k in ("known", "successful", "partial", "errors", "skipped"))
    for item in db.execute("""SELECT m.mid,s.name,m.coverage FROM members s JOIN modules m USING(mid)
                              WHERE s.pid=? AND m.coverage!='{}'""", (pid,)):
        coverage = json.loads(item["coverage"])
        for k in ("executable", "covered", "overlap", "unknown", "gap_count"):
            totals[k] += coverage.get(k, 0)
        entries = [dict(gap, module=item["mid"], name=item["name"]) for gap in coverage.get("gaps", [])]
        gaps = sorted(gaps + entries, key=lambda x: (-x["size"], x["module"], x["rva"]))[:3]
    selection = ({"module": pr["selected_module"], "rva": pr["selected_rva"]} if pr["selected_module"] else None)
    result = {k: pr[k] for k in ("id", "name", "base", "profile", "status", "phase", "reason",
                                  "files", "bytes", "updated", "revision")}
    resumable = (pr["status"] in ("paused", "error", "cancelled") or bool(blocked)
                 or (pr["status"] == "partial" and not pr["grouped"]))
    compact = pr["profile"].endswith(COMPACT_SUFFIX)
    return dict(result, **totals, modules=modules, loaded=loaded, blocked=blocked, reused=reused,
                external_placeholders=external,
                memory="compact" if compact else "standard", heap_mib=900 if compact else 1800,
                indexed=bool(modules and indexed and pr["ready"]), ready=bool(pr["ready"]),
                linked=bool(pr["linked"]), grouped=bool(pr["grouped"]), gaps=gaps, selection=selection,
                resumable=bool(resumable and pr["ready"]))


def _place(db, pid):
    row = db.execute("SELECT value FROM settings WHERE key=?", ("frame-place/1/" + pid,)).fetchone()
    return json.loads(row[0]) if row else None


def workspace(db, pid):
    from .deep_catalog import early
    # Private navigation state is deliberately absent from reports and analysis snapshots.
    return dict(status(db, pid), place=_place(db, pid), early=early(db, pid))


def change_place(db, pid, expected, point=None):
    """Commit only the pre-verified position. Never change selection or schedule work."""
    project(db, pid)
    previous = _place(db, pid)
    if expected != (previous["token"] if previous else None):
        raise Conflict("Another view changed this position. Refresh the project.")
    key = "frame-place/1/" + pid
    if point is None:
        db.execute("DELETE FROM settings WHERE key=?", (key,))
        return {"place": None}
    if member(db, pid, point["module"])["sha256"] != point["digest"]:
        raise Conflict("The selected module changed.")
    value = {k: point[k] for k in ("module", "digest", "rva", "site", "fingerprint")}
    value["token"] = uuid.uuid4().hex
    db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, dump(value)))
    return {"place": value}


def _slice(context, items, limit, start, total):
    if not 1 <= limit <= 200:
        raise ValueError("Choose 1 to 200 results.")
    return {"items": items[:limit], "start": start, "total": total,
            "next": pack_cursor(context, start + limit, total) if len(items) > limit else None}


def inventory(db, pid, kind, cursor=None, limit=60):
    pr = project(db, pid)
    context = (pid, kind, bool(pr["ready"]))
    if not 1 <= limit <= 200:
        raise ValueError("Choose 1 to 200 results.")
    if cursor:
        start, total = unpack_cursor(context, cursor, 2)
    else:
        start = 1
        total = (pr["files"] if kind == "files" else
                 one(db, "SELECT count(*) FROM members WHERE pid=?", pid)[0])
    number = min(limit + 1, total - start + 1)
    if number <= 0:
        return _slice(context, [], limit, start, total)
    if kind == "files":
        rows = db.execute("""SELECT idx,path,size,kind,status,reason,received,sha256 FROM files
                    WHERE pid=? AND idx>=? ORDER BY idx LIMIT ?""", (pid, start - 1, number))
        return _slice(context, [dict(r) for r in rows], limit, start, total)
    items = []
    for row in db.execute("""SELECT m.*,s.name,s.resolved,s.reused,p.checked,p.placeholders
                         FROM members s JOIN modules m USING(mid) LEFT JOIN partial_sources p USING(mid)
                         WHERE s.pid=? ORDER BY s.rank,s.mid LIMIT ? OFFSET ?""", (pid, number, start - 1)):
        fields = ("name", "sha256", "size", "format", "architecture", "reason", "stage", "imports", "last_job")
        entry = {k: row[k] for k in fields}
        aliases = [r[0] for r in db.execute("""SELECT f.path FROM origins o JOIN files f USING(pid,idx)
                        WHERE o.pid=? AND o.mid=? ORDER BY o.idx LIMIT 65""", (pid, row["mid"]))]
        meta = json.loads(row["metadata"])
        phase = "error" if row["blocked"] else row["stage"]
        if phase == "complete" and (row["errors"] or row["incomplete"] or row["partial"] or row["skipped"]
                                    or not row["known"]):
            phase = "partial"
        items.append(dict(entry, **_metrics(row), id=row["mid"], status=phase, aliases=aliases[:64],
                          aliases_clipped=len(aliases) > 64, loaded=bool(row["snapshot"]), reused=bool(row["reused"]),
                          imagebase=meta.get("imagebase"), language=meta.get("language"),
                          install_name=meta.get("install_name"), dependencies=meta.get("dependencies", [])[:128]))
    return _slice(context, items, limit, start, total)


def _row(row):
    fields = ("rva", "address", "name", "size", "signature", "namespace", "status", "reason", "module_name")
    return {k: row[k] for k in fields} | {"module": row["mid"], "thunk": bool(row["thunk"]),
               "exported": bool(row["exported"]), "entry_point": bool(row["entry"]),
               "group": row["label"] or row["cluster"] or "", "component": row["component"] or "",
               **deep_cpp.observe(row["name"])}


_MEMBERS = " FROM functions f JOIN members s USING(mid) "
_LABELS = """
    LEFT JOIN notes n ON n.pid=s.pid AND n.mid=s.mid AND n.rva=f.rva
    LEFT JOIN assignments a ON a.pid=s.pid AND a.fid=f.fid """
_FROM = _MEMBERS + _LABELS
# For known ids, look up a row by primary key before checking membership.
_BY_ID = " FROM functions f CROSS JOIN members s USING(mid) " + _LABELS
_COLUMNS = "SELECT f.*,s.name AS module_name,n.label,a.cluster,a.component"


def lookup(db, pid, mid, rva):
    return one(db, _COLUMNS + _FROM + "WHERE s.pid=? AND f.mid=? AND f.rva=?", pid, mid, hexadecimal(rva))


def _plain_window(db, pid, module, high, after, jump, size):
    """Read only ids before joining the rows with annotations.

    An append-only module often occupies one uninterrupted run of row ids.
    Prove that property from both endpoints and its transactional count. If
    another module was interleaved, let SQLite select the exact ids instead.
    """
    clause = " AND s.mid=?" if module else ""
    inputs = (pid, module) if module else (pid,)
    spans = db.execute("""SELECT
        (SELECT min(fid) FROM functions WHERE mid=s.mid) AS lo,
        (SELECT max(fid) FROM functions WHERE mid=s.mid) AS hi, m.known
        FROM members s JOIN modules m USING(mid) WHERE s.pid=? AND m.known>0"""
        + clause + " LIMIT 257", inputs).fetchall()
    if len(spans) <= 256 and all(lo is not None and hi - lo + 1 == n for lo, hi, n in spans):
        ids = []
        for lo, hi, _ in sorted(spans, key=lambda row: row[0]):
            lo, hi = max(lo, after + 1), min(hi, high)
            count = max(0, hi - lo + 1)
            if count <= jump:
                jump -= count
                continue
            first = lo + jump
            ids.extend(range(first, min(hi + 1, first + size - len(ids))))
            jump = 0
            if len(ids) == size:
                break
        return ids
    return [row[0] for row in db.execute(
        "SELECT f.fid FROM functions f JOIN members s USING(mid) WHERE s.pid=?" + clause
        + " AND f.fid>? AND f.fid<=? ORDER BY f.fid LIMIT ? OFFSET ?", (*inputs, after, high, size, jump))]


def _page_by_id(db, pid, ids):
    if not ids:
        return []
    slots = ",".join("?" for _ in ids)
    return db.execute(_COLUMNS + _BY_ID + "WHERE s.pid=? AND f.fid IN (" + slots + ") ORDER BY f.fid",
                      (pid, *ids)).fetchall()


def _text_page(db, pid, predicate, args, size, jump, after, total):
    # Search each string once. Count the matching ids before limiting the
    # page. Only fetch annotations and other display fields for those ids.
    extra = ",count(*) OVER ()" if total is None else ""
    query = "SELECT f.fid" + extra + _MEMBERS + predicate
    results = db.execute(query + " AND f.fid>? ORDER BY f.fid LIMIT ? OFFSET ?",
                         (*args, after, size, jump)).fetchall()
    if total is None:
        if results:
            total = results[0][1]
        elif jump:
            total = db.execute("SELECT count(*)" + _MEMBERS + predicate, args).fetchone()[0]
        else:
            total = 0
    return total, _page_by_id(db, pid, [r[0] for r in results])


def _all_module_names_match(db, pid, module, query):
    # Module names are also searchable. Keep the same SQLite case rules as
    # the text filter and only skip it when every module in scope matches.
    clause = " AND mid=?" if module else ""
    args = (pid, module) if module else (pid,)
    return db.execute("SELECT 1 FROM members WHERE pid=?" + clause +
                      " AND instr(lower(name),?)=0 LIMIT 1", (*args, query.lower())).fetchone() is None


def functions(db, pid, module=None, q="", status="", group="", cursor=None, limit=60, start=1):
    if status and status not in STATES:
        raise ValueError("Unknown body filter.")
    if not 1 <= limit <= 200 or not 1 <= start <= (1 << 53) or (cursor and start != 1) or len(q) > 384:
        raise ValueError("Invalid function page.")
    pr = project(db, pid)
    q = q.strip()
    # The high-water marks preserve membership as pages and bodies arrive.
    # An edit to the requested grouping explicitly invalidates that query.
    context = (pid, "functions", module or "", q, status, group, pr["revision"] if group else 0)
    if cursor:
        high, done, after, start, total = unpack_cursor(context, cursor, 5)
        jump = 0
    else:
        high = db.execute("SELECT coalesce(max(fid),0) FROM functions").fetchone()[0]
        done = db.execute("SELECT coalesce(max(jid),0) FROM jobs").fetchone()[0]
        after, jump = 0, start - 1
    where, args = ["s.pid=?", "f.fid<=?"], [pid, high]
    if module:
        member(db, pid, module)
        where.append("f.mid=?")
        args.append(module)
    if status == "pending":
        where.append("(f.completed IS NULL OR f.completed>?)")
        args.append(done)
    elif status:
        where.append("f.status=? AND f.completed<=?")
        args.extend((status, done))
    by_id = False
    if q:
        if re.fullmatch(r"-?0x[0-9a-fA-F]{1,16}", q):
            # The same number can denote both an RVA and an absolute address.
            # Use both indexes. IN preserves each function exactly once.
            by_id = True
            where.append("""f.fid IN (
                SELECT x.fid FROM members m JOIN functions x USING(mid) WHERE m.pid=? AND x.rva=?
                UNION ALL SELECT fid FROM functions WHERE address=?)""")
            args.extend((pid, hexadecimal(q), hexadecimal(q)))
        else:
            value = q.lower()
            clause = """instr(lower(f.name),?) OR instr(lower(f.namespace),?) OR
                        instr(lower(f.signature),?) OR instr(lower(s.name),?)"""
            args.extend([value] * 4)
            if "::" in q:
                db.create_function("deep_cpp_name", 1, deep_cpp.display, deterministic=True)
                clause += " OR (f.name GLOB '*_ZN*' AND instr(lower(deep_cpp_name(f.name)),?))"
                args.append(value)
            where.append("(" + clause + ")")
    if group:
        where.append("""(a.component=? OR (coalesce(n.label,'')='' AND a.cluster=?)
                      OR ('manual:' || n.label)=?)""")
        args.extend([group] * 3)
    predicate = "WHERE " + " AND ".join(where)
    if not (status or group or by_id) and (not q or _all_module_names_match(db, pid, module, q)):
        if not cursor:
            if module:
                total = member(db, pid, module)["known"]
            else:
                total = one(db, "SELECT coalesce(sum(known),0) FROM members JOIN modules USING(mid) WHERE pid=?", pid)[0]
        ids = _plain_window(db, pid, module, high, after, jump, limit + 1)
        rows = _page_by_id(db, pid, ids)
    elif q and not by_id and not group:
        total, rows = _text_page(db, pid, predicate, args, limit + 1, jump, after, total if cursor else None)
    else:
        query = (_BY_ID if by_id else _FROM) + predicate
        if not cursor:
            total = db.execute("SELECT count(*)" + query, args).fetchone()[0]
        rows = db.execute(_COLUMNS + query + " AND f.fid>? ORDER BY f.fid LIMIT ? OFFSET ?",
                          (*args, after, limit + 1, jump)).fetchall()
    more = pack_cursor(context, high, done, rows[limit-1]["fid"], start + limit, total) if len(rows) > limit else None
    before = rows[0]["fid"] - 1 if rows else (after if not jump else high)
    return {"items": [_row(r) for r in rows[:limit]], "next": more, "start": start, "total": total,
            "start_cursor": pack_cursor(context, high, done, before, start, total)}


def reference(db, pid, mid, rva):
    row = db.execute("""SELECT f.name,f.rva,f.address,s.name FROM functions f JOIN members s USING(mid)
                    WHERE s.pid=? AND f.mid=? AND f.rva=?""", (pid, mid, rva)).fetchone()
    return (dict(module=mid, rva=row[1], name=row[0], address=row[2], module_name=row[3],
                 **deep_cpp.observe(row[0])) if row else None)


def body(db, pid, mid, rva):
    row = lookup(db, pid, mid, rva)
    payload = db.execute("SELECT payload FROM bodies WHERE fid=?", (row["fid"],)).fetchone()
    if not payload:
        return None
    return json.loads(zlib.decompress(payload[0]))


def note(db, pid, mid, rva):
    row = db.execute("SELECT * FROM notes WHERE pid=? AND mid=? AND rva=?", (pid, mid, rva)).fetchone()
    if not row:
        return {"revision": 0, "text": "", "group": "", "inherited": False}
    return {"revision": row["revision"], "text": row["text"], "group": row["label"],
            "updated": row["updated"], "inherited": bool(row["inherited"])}


def _note_origin(db, pid, mid, rva, copied):
    """Follow the exact copied revision back to its last local save or review.

    A parent may have edited the note after copying. Check its archived
    revision in that case. A missing link leaves the copy unverified.
    """
    if type(copied["revision"]) is not int or copied["revision"] < 1:
        return None
    seen = {pid}
    for _ in range(16):
        row = db.execute("""
            SELECT parent.id,
                CASE WHEN n.revision=:rev AND h.revision IS NULL
                          AND n.text=:text AND n.label=:label THEN n.inherited
                     WHEN n.revision>:rev AND h.text=:text AND h.label=:label THEN h.inherited
                END AS inherited
            FROM projects child JOIN projects parent ON parent.id=child.base
            JOIN members s ON s.pid=parent.id AND s.mid=:mid
            JOIN modules m ON m.mid=s.mid AND m.profile=parent.profile
            JOIN notes n ON n.pid=s.pid AND n.mid=s.mid AND n.rva=:rva
            LEFT JOIN note_history h ON h.pid=n.pid AND h.mid=n.mid AND h.rva=n.rva AND h.revision=:rev
            WHERE child.id=:pid AND child.ready=1 AND parent.ready=1 AND parent.profile=child.profile""",
            dict(pid=pid, mid=mid, rva=rva, rev=copied["revision"], text=copied["text"],
                 label=copied["group"])).fetchone()
        if not row or row["inherited"] not in (0, 1):
            return None
        pid = row["id"]
        if pid in seen or not isinstance(pid, str) or not re.fullmatch("[a-f0-9]{32}", pid):
            return None
        if not row["inherited"]:
            return pid
        seen.add(pid)
    return None


def history(db, pid, mid, rva, cursor=None, limit=60):
    """Archived notes only. The bound revision excludes later edits from every page."""
    rva = hexadecimal(rva)
    lookup(db, pid, mid, rva)
    context = ("history", pid, mid, rva)
    if not 1 <= limit <= 200:
        raise ValueError("Choose 1 to 200 results.")
    before = unpack_cursor(context, cursor, 1)[0] if cursor else note(db, pid, mid, rva)["revision"]
    rows = db.execute("""SELECT revision,text,label,updated,inherited FROM note_history
        WHERE pid=? AND mid=? AND rva=? AND revision<? ORDER BY revision DESC LIMIT ?""",
                      (pid, mid, rva, before, limit + 1)).fetchall()
    return {"items": [dict(revision=r[0], text=r[1], group=r[2], updated=r[3], inherited=bool(r[4]))
                      for r in rows[:limit]],
            "next": pack_cursor(context, rows[limit-1][0]) if len(rows) > limit else None}


def save_note(db, pid, module, rva, revision, text, group=""):
    if type(revision) is not int or not isinstance(text, str) or not isinstance(group, str):
        raise ValueError("Invalid note.")
    if len(text) > 16000 or len(group) > 120 or "\0" in text or any(ord(x) < 32 for x in group):
        raise ValueError("Check the note length and group name.")
    rva, group = hexadecimal(rva), group.strip()
    lookup(db, pid, module, rva)
    prev = note(db, pid, module, rva)
    if prev["revision"] != revision:
        raise Conflict("The saved note changed. Reopen it before saving.")
    if (prev["text"], prev["group"]) == (text, group) and not prev["inherited"]:
        return prev
    now = stamp()
    db.execute("""INSERT OR IGNORE INTO note_history SELECT * FROM notes
             WHERE pid=? AND mid=? AND rva=?""", (pid, module, rva))
    db.execute("INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?,?,?,0)",
               (pid, module, rva, revision + 1, text, group, now))
    db.execute("UPDATE projects SET updated=?,revision=revision+? WHERE id=?",
               (now, int(group != prev["group"]), pid))
    return note(db, pid, module, rva)


def select(db, pid, module, rva=None):
    member(db, pid, module)
    if rva is not None:
        rva = hexadecimal(rva)
        row = lookup(db, pid, module, rva)
        if row["status"] == "pending":
            db.execute("UPDATE functions SET priority=? WHERE fid=?", (time.time_ns(), row["fid"]))
    db.execute("UPDATE projects SET selected_module=?,selected_rva=?,updated=? WHERE id=?",
               (module, rva, stamp(), pid))
    _active(db, pid)
    return {"selection": {"module": module, "rva": rva}}


def _import_implementation(db, pid, fn, outgoing):
    """Offer a separate body, never replace the import or credit it as local code."""
    if (fn["status"] != "partial" or not fn["thunk"] or fn["size"] != 1
            or fn["reason"] not in ("external-placeholder", "no-instruction-listing")
            or outgoing["next"] or len(outgoing["items"]) != 1):
        return None
    edge = outgoing["items"][0]
    target = edge.get("target")
    if (edge["kind"] != "import" or edge.get("computed") or edge.get("transfer") != "thunk"
            or edge["status"] != "linked" or not target or target["module"] == fn["mid"]
            or edge["truncated"] or edge["conflicts"] or len(edge["candidates"]) != 1):
        return None
    candidate = edge["candidates"][0]
    if (candidate.get("mid"), candidate.get("rva")) != (target["module"], target["rva"]):
        return None
    # Check membership and the existing full body in this read transaction.
    # Keep the payload on disk until the user explicitly follows the link.
    row = db.execute("""SELECT m.sha256 FROM bindings b JOIN projects p ON p.id=b.pid
        JOIN members s ON s.pid=p.id AND s.mid=b.target_mid
        JOIN modules m ON m.mid=s.mid AND m.profile=p.profile
        JOIN functions f ON f.mid=s.mid AND f.rva=b.target_rva
        JOIN bodies t USING(fid)
        WHERE p.id=? AND p.linked=1 AND b.status='linked' AND b.eid=?
          AND b.target_mid=? AND b.target_rva=? AND f.status='ok' AND f.thunk=0""",
        (pid, edge["id"], target["module"], target["rva"])).fetchone()
    return dict(target, module_sha256=row[0]) if row else None


def detail(db, pid, module, rva, refine=True):
    from .deep_facts import refine as properties
    from .deep_facts_observations import body_observations
    from .deep_graph import edges
    rva = hexadecimal(rva)
    fn = lookup(db, pid, module, rva)
    data = body(db, pid, module, rva)
    # The detail window is also used to check another function's evidence.
    # Read identity from this snapshot's module, never from a cached body.
    image = (member(db, pid, module) if data is not None and refine else
             one(db, "SELECT sha256,architecture,format FROM modules WHERE mid=?", module))
    if data is not None:
        architecture = image["architecture"] if refine else None
        data["observations"] = body_observations(data, architecture=architecture, enabled=refine)
        data["facts"] = properties(data, enabled=refine)
    incoming = edges(db, pid, module, rva, direction="in", limit=20)
    outgoing = edges(db, pid, module, rva, direction="out", limit=20)
    if data is not None and refine is True and 2 <= len(outgoing["items"]) <= 4:
        from .deep_facts_results import with_result_chain
        data["observations"] = with_result_chain(db, pid, image, fn, data, outgoing, enabled=True)
    if data is not None and refine is True and len(outgoing["items"]) == 1:
        from .deep_facts_arguments import with_argument_path
        data["observations"] = with_argument_path(db, pid, image, fn, data, outgoing, enabled=True)
    row = dict(_row(fn), module_sha256=image["sha256"], architecture=image["architecture"], format=image["format"])
    annotation = note(db, pid, module, rva)
    if annotation["inherited"]:
        origin = _note_origin(db, pid, module, rva, annotation)
        if origin:
            annotation["origin_project"] = origin
    return {"function": row, "body": data, "note": annotation,
            "implementation": _import_implementation(db, pid, fn, outgoing),
            "incoming": incoming["items"], "outgoing": outgoing["items"],
            "more_incoming": incoming["next"], "more_outgoing": outgoing["next"]}
