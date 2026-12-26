# SPDX-License-Identifier: MIT
"""Local bookmarks for exact static call questions, with shareable name-free receipts."""
from __future__ import annotations

import hashlib
import json

from . import deep_calls, deep_catalog
from .deep_index import dump, identity, pack_cursor, stamp, unpack_cursor
from .deep_store import one, project
from .deep_views import Conflict


def _declarations(db, pid):
    # Every member can acquire new compatible exports. Read the sorted
    # inventory once within this snapshot, never across requests or projects.
    declarations = db.execute("""SELECT m.mid,c.status,c.snapshot FROM members m
        LEFT JOIN catalog_state c ON c.mid=m.mid AND c.profile=?
        WHERE m.pid=? ORDER BY m.mid""", (deep_catalog.Catalog.profile,pid))
    return [tuple(row) for row in declarations]


_STATS = """SELECT c.mid,r.snapshot,r.processed,r.status,r.skipped,r.limited,
                   a.digest,a.sites,a.clipped,a.omitted,a.status
            FROM catalog_state c JOIN range_state r USING(cid) JOIN api_state a USING(rid)
            WHERE c.profile=? AND r.profile=? AND """


def revision(db, pid, module):
    # Only the selected image's reference index affects this lookup.
    declarations = _declarations(db,pid)
    row = db.execute(_STATS + "c.mid=?",
                     (deep_catalog.Catalog.profile,deep_calls.PROFILE,module)).fetchone()
    return identity("call-check/2", pid, module, declarations, row[1:] if row else None)


def _page_revision(pid, module, encoded_inputs, stats):
    # Same canonical JSON array as revision(), including its original schema
    # tag. Avoid re-encoding the entire inventory for every distinct image.
    prefix = dump(("call-check/2", pid, module))[:-1]
    digest = hashlib.sha256((prefix + ",").encode())
    digest.update(encoded_inputs)
    digest.update(("," + dump(stats) + "]").encode())
    return digest.hexdigest()


def _versions(db, pid, modules):
    if not modules:
        return {}
    if len(modules)==1:
        mid = next(iter(modules))
        return {mid:revision(db,pid,mid)}
    # A page has at most 40 distinct images. Don't include the lookahead
    # record, and preserve the null entry for any image still in the queue.
    encoded = dump(_declarations(db,pid)).encode()
    placeholders = ",".join("?" for _ in modules)
    rows = db.execute(_STATS + f"c.mid IN ({placeholders})",
                      (deep_catalog.Catalog.profile,deep_calls.PROFILE,*modules))
    stats = {r[0]:r[1:] for r in rows}
    return {mid:_page_revision(pid,mid,encoded,stats.get(mid)) for mid in modules}


def _public(answer):
    # Do not serialize the search terms, literal instructions, labels or a
    # provider's display name. Include only a path that the service replayed.
    result = answer["result"]
    sites = []
    for row in result["witnesses"]:
        p = row["provider"]
        sites.append(dict(owner=row["owner"], site=row["site"], thunk=row["target"], focus=row["focus"],
                          binding=row["binding"], provider=dict(module=p["module"], rva=p["rva"])))
    path = [{k: s[k] for k in ("owner","start","end","kind","next")} for s in result["path"]]
    point = {k: answer["selection"][k] for k in ("owner","site","thunk")}
    fields = ("status","imports","skipped","limited","omitted","clipped","neighbors_clipped","options_clipped")
    coverage = {k: answer["coverage"][k] for k in fields if k in answer["coverage"]}
    return dict(scope="selected-static-path", partial=True, status=result["status"], reason=result["reason"],
                module=answer["module"], digest=answer["digest"], selection=point,
                additional_calls=len(answer["anchors"]), witnesses=sites, path=path,
                coverage=coverage, runtime="unknown", global_unique=None)


def _key(pid, query):
    return identity("selected-call/1",pid,dict(query,anchors=sorted(query["anchors"])))


def _matches(pid, row, query, receipt):
    # The saved id names one exact question. A new answer is allowed, a
    # different selection or set of anchors requires its own saved id.
    try:
        return (_key(pid,query) == row["qid"] and query["module"] == receipt["module"]
                and query["selection"] == receipt["selection"]
                and len(query["anchors"]) == receipt["additional_calls"])
    except (TypeError, KeyError, ValueError):
        return False


def save(store, pid, answer, expected):
    # Called only with a fresh, server-computed answer. The client passes a
    # request and a consistency token, never the evidence to be persisted.
    if (not expected or answer["project"] != pid or not answer["selection"] or not answer["anchors"]
            or answer.get("token") != expected):
        raise Conflict("Check the selected call again before saving.")
    query = {k: answer[k] for k in ("module","symbol","selection","anchors")}
    key = _key(pid,query)
    public = _public(answer)
    with store.db(True) as db:
        version = revision(db,pid,query["module"])
        if version != answer["revision"]:
            raise Conflict("The call inventory changed. Check the selection again.")
        now = stamp()
        db.execute("""INSERT INTO call_checks(pid,qid,request,receipt,version,updated)
            VALUES(?,?,?,?,?,?) ON CONFLICT(pid,qid) DO UPDATE SET request=excluded.request,
            receipt=excluded.receipt,version=excluded.version,updated=excluded.updated""",
                   (pid,key,dump(query),dump(public),version,now))
        db.execute("UPDATE projects SET updated=? WHERE id=?", (now,pid))
    return dict(id=key,project=pid,token=expected,updated=now,status=public["status"])


def saved(db, pid, cursor=None, limit=20, *, public=False):
    # The API and report export already hold a read snapshot. Keep standalone
    # readers consistent too, without committing or rolling back caller data.
    if db.in_transaction:
        return _saved(db, pid, cursor, limit, public)
    with db:
        db.execute("BEGIN")
        return _saved(db, pid, cursor, limit, public)


def _saved(db, pid, cursor, limit, public):
    project(db,pid)
    if type(limit) is not int or not 1 <= limit <= 40:
        raise ValueError("Choose a page size from 1 to 40.")
    scope = "saved-calls",pid,public
    before = unpack_cursor(scope,cursor,1)[0] if cursor else (1 << 63)-1
    rows = db.execute("""SELECT * FROM call_checks WHERE pid=? AND seq<? ORDER BY seq DESC LIMIT ?""",
                      (pid,before,limit+1)).fetchall()
    decoded = []
    for row in rows[:limit]:
        receipt = json.loads(row["receipt"])
        query = json.loads(row["request"])
        matches = _matches(pid,row,query,receipt)
        if not matches and not public:
            raise Conflict("The stored request no longer matches this saved call.")
        decoded.append((row,receipt,query,matches))
    versions = _versions(db,pid,dict.fromkeys(receipt["module"] for _,receipt,_,_ in decoded))
    items = []
    for row,receipt,query,matches in decoded:
        changed = not matches or row["version"] != versions[receipt["module"]]
        if public:
            items.append(dict(receipt, stale=changed))
        else:
            items.append(dict(id=row["qid"],project=pid,request=query,
                              digest=receipt["digest"],status=receipt["status"],updated=row["updated"],stale=changed))
    next_page = pack_cursor(scope,rows[limit-1]["seq"]) if len(rows) > limit else None
    return dict(items=items,next=next_page)


def reopen(db, pid, qid):
    """Reacquire one exact site without paging through an entire symbol search."""
    row = one(db,"SELECT * FROM call_checks WHERE pid=? AND qid=?",pid,qid)
    query, receipt = json.loads(row["request"]), json.loads(row["receipt"])
    if not _matches(pid,row,query,receipt):
        raise Conflict("The stored request no longer matches this saved call.")
    mid, point = query["module"], query["selection"]
    info, modules = deep_calls._scope(db,pid,mid)
    if len(modules) != 1 or modules[0]["sha256"] != receipt["digest"]:
        raise Conflict("The image for this call is unavailable.")
    module = modules[0]
    current = db.execute("""SELECT a.*,b.proof,s.rva AS source FROM catalog_starts s
        JOIN api_sites a ON a.seq=s.seq AND a.rid=?
        JOIN api_stubs b ON b.rid=a.rid AND b.thunk=a.thunk
        WHERE s.cid=? AND s.rva=? AND a.site=? AND b.symbol=? AND a.thunk=?""",
                         (module["rid"],module["cid"],point["owner"],point["site"],
                          query["symbol"],point["thunk"])).fetchone()
    if not current:
        raise Conflict("This saved call is not present in the current index.")
    proof = deep_calls._evidence(db,pid,mid,json.loads(current["proof"]))
    item = {k: current[k] for k in ("source","site","address","bytes","text","origin")}
    item["import"] = proof
    item.update(module=mid,module_name=module["name"],digest=module["sha256"])
    page = dict(info,items=[item],total=1,start=1,next=None,start_cursor=None)
    current_revision = revision(db,pid,mid)
    return dict(id=qid,project=pid,request=query,digest=receipt["digest"],page=page,
                revision=current_revision, stale=current_revision != row["version"])
