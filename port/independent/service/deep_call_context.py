# SPDX-License-Identifier: MIT
"""Replay selected indexed calls against current bytes and project-local exports.

Suggestions only choose names for a query. They never establish a path. A proof
is local to the selected call or the explicitly bounded set of indexed sites.
"""
from __future__ import annotations

import asyncio
import threading

from . import deep_call_checks, deep_calls, deep_catalog as catalog, deep_context as solver
from .deep_index import identity
from .deep_store import member, project

_MAX_ROWS = 4096
_MAX_NEIGHBORS = 24
_MAX_OPTIONS = 128
_MAX_HASH_BYTES = 384 << 20


class Stale(ValueError):
    """The selected site or its supplying catalog changed during a lookup."""


def _rows(db, cid, rid, names, selection):
    # Bound both fan-out and reply size. A callee can only supply anchors,
    # never a second focus when checking an explicitly chosen instruction.
    fields = """SELECT s.rva AS owner,a.site,a.thunk AS target,a.bytes,
        b.symbol,b.library,b.version FROM api_stubs b
        JOIN api_sites a ON a.rid=b.rid AND a.thunk=b.thunk
        JOIN catalog_starts s ON s.cid=? AND s.seq=a.seq"""
    if not selection:
        terms = ",".join("?" for _ in names)
        return list(db.execute(fields + " WHERE b.rid=? AND b.symbol IN (" + terms + ") LIMIT ?",
                               (cid, rid, *names, _MAX_ROWS+1))), False
    start = db.execute("SELECT seq FROM catalog_starts WHERE cid=? AND rva=?",
                       (cid, selection["owner"])).fetchone()
    if not start:
        raise Stale("Open this call again.")
    seq = start[0]
    children = [row[0] for row in db.execute("""SELECT dst FROM range_calls
        WHERE rid=? AND src=? ORDER BY link LIMIT ?""", (rid, seq, _MAX_NEIGHBORS+1))]
    rows = []
    for index in dict.fromkeys([seq, *children[:_MAX_NEIGHBORS]]):
        rows.extend(db.execute(fields + " WHERE a.rid=? AND a.seq=? ORDER BY a.siteid LIMIT ?",
                               (cid, rid, index, _MAX_ROWS+1-len(rows))))
        if len(rows) > _MAX_ROWS:
            break
    if not any(_selected(row, selection, names[0]) for row in rows):
        raise Stale("This call has no matching instruction in the selected index.")
    return rows, len(children) > _MAX_NEIGHBORS


def _selected(row, selection, symbol):
    return (row["owner"], row["site"], row["target"], row["symbol"]) == (
        selection["owner"], selection["site"], selection["thunk"], symbol)


def _options(db, pid, mid, rows, symbol):
    # Order a bounded set of suggestions using names only. Fetch all spelling
    # matches in chunks. The full declaration checks apply to the query itself.
    choices = {}
    for row in rows:
        name = row["symbol"]
        if name != symbol and solver._LABEL.fullmatch(name):
            choices.setdefault(name, row)
    names, exported = list(choices), set()
    for first in range(0,len(names),256):
        chunk = names[first:first+256]
        params = ",".join("?" for _ in chunk)
        query = """SELECT DISTINCT e.symbol FROM catalog_symbols e
            JOIN catalog_state c USING(cid) JOIN members m USING(mid)
            WHERE e.kind='exports' AND e.symbol IN (""" + params + """)
            AND c.profile=? AND m.pid=? AND m.mid<>?"""
        exported.update(item[0] for item in db.execute(query, (*chunk,catalog.Catalog.profile,pid,mid)))
    names.sort(key=lambda k: k not in exported)
    return [dict(symbol=k, owner=choices[k]["owner"], site=choices[k]["site"], exported=k in exported)
            for k in names[:_MAX_OPTIONS]], len(names) > _MAX_OPTIONS


def _bindings(db, pid, mid, rows):
    providers, states, ready = [], {}, True
    seen = set()
    for row in rows:
        key = row["symbol"], row["library"], row["version"]
        if key in seen:
            continue
        seen.add(key)
        if len(seen) > 7:
            return [], {}, False
        matches = catalog.providers(db, pid, mid, *key)
        states[key[0]] = matches["status"]
        if matches["truncated"] or (matches["status"] == "ambiguous" and len(matches["candidates"]) < 2):
            ready = False
        for item in matches["candidates"]:
            if (not item["rva"] or any(text and not solver._LABEL.fullmatch(text)
                                      for text in (item["library"],item["version"]))):
                ready = False
                continue
            providers.append(dict(module=item["mid"], rva=item["rva"], library=item["library"],
                                  version=item["version"], symbol=item["symbol"],
                                  complete=item["catalog_status"] == "ready"))
    return providers, states, ready


def _snapshot(store, pid, mid, symbol, anchors, selection):
    with store.db() as db:
        db.execute("BEGIN")
        module = member(db, pid, mid)
        pr = project(db, pid)
        files = db.execute("""SELECT idx,kind,status,sha256,size,received
            FROM files WHERE pid=? ORDER BY idx LIMIT 4097""", (pid,))
        inventory = solver.declared_scope(dict(ready=bool(pr["ready"]), total=pr["files"],
                                               files=[dict(row) for row in files]))
        result = dict(project=pid, module=mid, digest=module["sha256"], symbol=symbol, anchors=anchors,
                      selection=selection, selection_only=bool(selection), global_unique=None, partial=True,
                      options=[], coverage={}, inventory=inventory, bindings={}, verified=[])
        def stop(reason):
            result["result"] = dict(status="unknown", reason=reason, role=None, provider=None,
                                    candidates=[], path=[], witnesses=[], partial=True, scope="static-path")
            return result, None

        if (module["format"], module["architecture"]) != ("ELF", "x86-64"):
            return stop("unsupported-image")
        state = catalog._state(db, mid)
        if not state or state["status"] != "ready":
            return stop("pending-catalog")
        cid = state["cid"]
        info = db.execute("""SELECT r.rid,r.status,r.skipped,r.limited,a.status AS imports,a.omitted,a.clipped
            FROM range_state r JOIN api_state a USING(rid) WHERE r.cid=? AND r.profile=?""",
                          (cid,deep_calls.PROFILE)).fetchone()
        if not info:
            return stop("missing-index")
        names = [symbol, *anchors]
        rows, truncated = _rows(db, cid, info["rid"], names, selection)
        result["coverage"] = dict(status=info["status"], imports=info["imports"], skipped=info["skipped"],
                                  limited=info["limited"], omitted=info["omitted"], clipped=info["clipped"],
                                  neighbors_clipped=truncated, options_clipped=False)
        if len(rows) > _MAX_ROWS:
            return stop("input-limit")
        if not anchors:
            result["options"], result["coverage"]["options_clipped"] = _options(db,pid,mid,rows,symbol)
            return stop("select-anchors")
        rows = [r for r in rows if r["symbol"] in anchors or r["symbol"] == symbol and
                (not selection or _selected(r,selection,symbol))]
        if any(value and not solver._LABEL.fullmatch(value) for r in rows
               for value in (r["library"],r["version"])):
            return stop("unsupported-name")
        providers, statuses, ready = _bindings(db, pid, mid, rows)
        result["bindings"] = statuses
        # A supplier absent from a still-indexing image is not negative evidence.
        pending = db.execute("""SELECT 1 FROM members s JOIN modules m USING(mid)
            LEFT JOIN catalog_state c ON c.mid=s.mid AND c.profile=?
            WHERE s.pid=? AND m.format=? AND m.architecture=? AND (c.status IS NULL OR c.status!='ready')
            LIMIT 1""", (catalog.Catalog.profile,pid,module["format"],module["architecture"])).fetchone()
        covered = (info["status"] == "indexed" and info["imports"] == "available"
                   and not info["omitted"] and not info["clipped"])
        scope = dict(emitter=mid, references=bool(selection) or covered, providers=ready and not pending)
        owners = sorted({r["owner"] for r in rows}, key=lambda addr: int(addr,16))
        if len(owners) > 48 or len(owners) * module["size"] > _MAX_HASH_BYTES:
            return stop("frame-limit")
        records = [dict(r) for r in rows]
        if len({r["site"] for r in records}) != len(records):
            return stop("conflicting-observation")
        if selection:
            result["revision"] = deep_call_checks.revision(db,pid,mid)
        return result, (owners,records,providers,scope)


def _frame(view, response, rows):
    if (view["module"],view["digest"]) != (response["module"],response["digest"]):
        raise Stale("The selected image changed.")
    frame = solver.preview_frame(view)
    code = {r["rva"]: r for r in view["instructions"]}
    edges = {edge["site"]: edge for edge in view["edges"]}
    for row in rows:
        if row["owner"] != frame["owner"]:
            continue
        edge = edges.get(row["site"], {})
        stub = edge.get("import") or {}
        if (edge.get("source") != row["owner"] or code.get(row["site"],{}).get("bytes") != row["bytes"]
                or stub.get("thunk") != row["target"] or
                any(stub.get(k) != row[k] for k in ("symbol","library","version"))):
            raise Stale("A recorded call could not be matched to the current instruction and import.")
    return frame


async def search(store, pid, module, symbol, anchors, selection=None):
    if ((not selection and not anchors) or (anchors and not 2 <= len(anchors) <= 6)
            or len({symbol, *anchors}) != len(anchors)+1):
        raise ValueError("Choose a call and two to six distinct additional symbols.")
    args = store,pid,module,symbol,anchors,selection
    response, snapshot = await asyncio.to_thread(_snapshot,*args)
    if snapshot is None:
        return response
    owners, rows, providers, coverage = snapshot
    frames, verified = [], []
    for owner in owners:
        view = await catalog.preview(store,pid,module,owner,unwind=True)
        if view["rva"] != owner:
            raise Stale("The selected start changed.")
        if not view.get("fragmentable"):
            continue
        frames.append(_frame(view,response,rows))
        verified.append(dict(owner=owner,fingerprint=view["fingerprint"],origin=view["origin"]))
    current, final = await asyncio.to_thread(_snapshot,*args)
    if response != current or snapshot != final:
        raise Stale("The selected evidence changed. Refresh the call sites.")
    response["verified"] = verified
    intent = dict(emitter=module,role="selected",symbol=symbol,anchors=anchors)
    references = [dict(r,complete=True) for r in rows]
    stop = threading.Event()
    try:
        proof = await asyncio.to_thread(solver.resolve,intent,references,frames,providers,coverage,
                                        cancelled=stop.is_set)
    finally:
        stop.set()
    for witness in proof["witnesses"]:
        witness["bytes"] = next(r["bytes"] for r in rows if r["site"] == witness["site"])
        witness["binding"] = response["bindings"][witness["symbol"]]
    response["result"] = proof
    if selection:
        response["token"] = identity("call-check/1",response)
    return response
