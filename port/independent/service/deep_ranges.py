# SPDX-License-Identifier: MIT
"""Optional early ELF references, separate from the engine graph and its counters."""
import json
import sqlite3
from time import monotonic

from . import deep_calls, deep_catalog as catalog, deep_engine_ranges as reader, deep_inputs
from .deep_index import dump, hexadecimal, pack_cursor, stamp, unpack_cursor

TABLES = """
CREATE TABLE IF NOT EXISTS range_state(
    rid INTEGER PRIMARY KEY, cid INTEGER NOT NULL REFERENCES catalog_state(cid), profile TEXT NOT NULL,
    snapshot TEXT NOT NULL, origin TEXT NOT NULL, total INTEGER NOT NULL, processed INTEGER NOT NULL DEFAULT 0,
    edges INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, limited INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL, reason TEXT NOT NULL, UNIQUE(cid,profile)
);
CREATE TABLE IF NOT EXISTS range_rows(
    rid INTEGER NOT NULL REFERENCES range_state(rid), seq INTEGER NOT NULL, observation TEXT NOT NULL,
    PRIMARY KEY(rid,seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS range_calls(
    link INTEGER PRIMARY KEY, rid INTEGER NOT NULL REFERENCES range_state(rid),
    src INTEGER NOT NULL, dst INTEGER NOT NULL, site TEXT NOT NULL,
    address TEXT NOT NULL, bytes TEXT NOT NULL, text TEXT NOT NULL,
    UNIQUE(rid,src,site)
);
CREATE INDEX IF NOT EXISTS range_out ON range_calls(rid,src,link);
CREATE INDEX IF NOT EXISTS range_in ON range_calls(rid,dst,link);
"""


def _state(db, cid):
    # Existing direct-only projects keep their exact snapshot, including the
    # continuation token. Fresh passes add the supplementary import index.
    return db.execute("""SELECT * FROM range_state WHERE cid=? AND profile IN (?,?)
                      ORDER BY (profile=?) DESC LIMIT 1""",
                      (cid, deep_calls.PROFILE, reader.RANGE_PROFILE, deep_calls.PROFILE)).fetchone()


def waiting(db, pid):
    """List unfinished ELF passes in project priority order, skipping unsupported images."""
    rows = db.execute("""SELECT s.mid FROM members s JOIN catalog_state c ON s.mid=c.mid AND c.profile=?
        LEFT JOIN range_state r ON r.cid=c.cid AND r.profile IN (?,?)
        JOIN modules m ON m.mid=s.mid WHERE s.pid=? AND m.format='ELF' AND c.status='ready'
        AND (r.rid IS NULL OR r.status='running') ORDER BY s.rank,s.mid""",
                      (catalog.Catalog.profile, reader.RANGE_PROFILE, deep_calls.PROFILE, pid))
    return [mid for (mid,) in rows if reader.supported(db, pid, mid)]


def _record(db, pid, mid, start, *, first, last, outcome, reason="", timings=None, more=None):
    from .deep_store import _counter
    _counter(db, pid, mid, "ranges", outcome, cursor=str(first), next_cursor=str(more) if more else None,
             count=max(0, last-first+1), duration=(monotonic()-start)*1000, reason=reason, timings=timings)
    db.execute("UPDATE projects SET updated=? WHERE id=?", (stamp(),pid))


def _begin(store, pid, mid, info, start):
    with store.db(True) as db:
        if catalog._member(db, pid, mid)["project_status"] != "running":
            return None
        initial = catalog._state(db, mid)
        if not initial or initial["snapshot"] != info["catalog"] or info["module"] != mid:
            raise ValueError("The declaration snapshot changed.")
        cid = initial["cid"]
        db.execute("""INSERT OR IGNORE INTO range_state(cid,profile,snapshot,origin,total,status,reason)
                  VALUES(?,?,?,?,?,'running','')""",
                   (cid, info["profile"], info["snapshot"], info["origin"], info["total"]))
        row = _state(db, cid)
        if row["snapshot"] != info["snapshot"] or row["total"] != info["total"]:
            raise ValueError("The reference snapshot changed.")
        deep_calls.begin(db, row["rid"], info)
        _record(db, pid, mid, start, first=row["processed"]+1, last=row["processed"], outcome="opened",
                timings=info["timings_ms"], more=row["processed"]+1)
        return dict(row)


def _commit(store, pid, mid, state, batch, started):
    first, last, items, links = batch["first"], batch["last"], batch["items"], batch["edges"]
    if (not items or len(items)>512 or batch["snapshot"] != state["snapshot"]
            or first != state["processed"]+1 or last != state["processed"]+len(items)
            or last > state["total"] or batch["next"] != (last if last < state["total"] else None)
            or any(i["seq"] != seq for seq,i in enumerate(items,first))):
        raise ValueError("The direct reference page does not continue the saved sequence.")
    with store.db(True) as db:
        if catalog._member(db, pid, mid)["project_status"] != "running":
            return False
        rid = state["rid"]
        row = _state(db, state["cid"])
        if not row or row["processed"] != state["processed"] or row["status"] != "running":
            return False
        starts = dict(db.execute("""SELECT seq,rva FROM catalog_starts
                                WHERE cid=? AND seq BETWEEN ? AND ?""", (state["cid"], first, last)))
        if any(starts.get(i["seq"]) != i["rva"] for i in items):
            raise ValueError("The candidate no longer matches the declaration.")
        def insert_edges(edges):
            targets = starts.copy()
            for edge in edges:
                target = edge["target_seq"]
                if target not in targets:
                    record = db.execute("SELECT rva FROM catalog_starts WHERE cid=? AND seq=?",
                                        (state["cid"],target)).fetchone()
                    targets[target] = record[0] if record else None
                if (edge["kind"] != "direct" or not first <= edge["source_seq"] <= last
                        or starts[edge["source_seq"]] != edge["source"] or not targets[target]
                        or targets[target] != edge["target"]):
                    raise ValueError("Unbound candidate call.")
            db.executemany("""INSERT INTO range_calls(rid,src,dst,site,address,bytes,text) VALUES(?,?,?,?,?,?,?)""",
                           ((rid, e["source_seq"], e["target_seq"], e["site"], e["address"], e["bytes"], e["text"])
                            for e in edges))

        db.executemany("INSERT INTO range_rows VALUES(?,?,?)",
                       ((rid, item["seq"], dump(item)) for item in items))
        deep_calls.commit(db, state, batch, starts)
        insert_edges(links)
        count = len(links)
        expected = items[-1].get("continued", 0)
        if expected or "continuation" in batch:
            if not state["snapshot"].startswith(reader.STREAM_PREFIX) or not expected:
                raise ValueError("Unexpected continuation policy.")
            for edges, sites in batch.get("continuation", ()):
                length = len(edges) + len(sites)
                if (not 0 < length <= min(expected, reader._IMPORT_BATCH)
                        or any(item["source_seq"] != last for item in edges + sites)):
                    raise ValueError("Invalid continuation page.")
                deep_calls.commit(db, state, dict(batch, imports=sites, imports_omitted=0), starts)
                insert_edges(edges)
                count += len(edges)
                expected -= length
            if expected or count != sum(item["matched"] for item in items):
                raise ValueError("The saved call count would be incomplete.")
        skipped = sum(x["status"] == "skipped" for x in items)
        limited = sum(x["status"] == "partial" for x in items)
        db.execute("""UPDATE range_state SET processed=?,edges=edges+?,skipped=skipped+?,limited=limited+?,
                  status=? WHERE rid=?""", (last, count, skipped, limited,
                                             "indexed" if last == state["total"] else "running", rid))
        _record(db, pid, mid, started, first=first, last=last, outcome="committed",
                timings=batch["timings_ms"], more=last+1 if batch["next"] else None)
    state["processed"] = last
    return True


def run(store, pid, mid, cancelled=lambda: False, *, batch_size=128):
    """Preserve every committed source. A decoder failure cannot disable the normal pass."""
    started = monotonic()
    profile = deep_calls.PROFILE
    try:
        with store.db() as db:
            if catalog._member(db, pid, mid)["project_status"] != "running" or not reader.supported(db,pid,mid):
                return False
            initial = catalog._state(db, mid)
            last = _state(db, initial["cid"])
            if last and last["status"] != "running":
                return True
            if last:
                profile = last["profile"]
        # Resume the exact policy that produced the saved rows, even if an
        # earlier version stopped just after storing its snapshot.
        streaming = last is None or last["snapshot"].startswith(reader.STREAM_PREFIX)
        wide = streaming or last["snapshot"].startswith(reader.WIDE_PREFIX)
        with reader.RangeReader(store, pid, mid, cancelled, collect_imports=profile == deep_calls.PROFILE,
                                wide=wide, stream_calls=streaming) as stream:
            state = _begin(store,pid,mid,stream.summary(),started)
            if not state:
                return False
            started = monotonic()
            for batch in stream.batches(after=state["processed"], limit=batch_size):
                if cancelled():
                    return False
                # Reserve additional room for the rows and indexes of a
                # dense frame before beginning its atomic transaction.
                extra = batch["items"][-1].get("continued", 0)
                deep_inputs.space(store.root, (8 << 20) + extra * 4096)
                if not _commit(store,pid,mid,state,batch,started):
                    return False
                started = monotonic()
            return True
    except InterruptedError:
        return False
    except (OSError, ValueError, sqlite3.IntegrityError) as exc:
        if cancelled():
            return False
        reason = str(exc)[:256] if isinstance(exc, reader.Unavailable) else "The local range index is incomplete."
        with store.db(True) as db:
            if catalog._member(db, pid, mid)["project_status"] != "running":
                return False
            info = catalog._state(db, mid)
            if not info:
                return False
            db.execute("""INSERT INTO range_state(cid,profile,snapshot,origin,total,status,reason)
                 VALUES(?,?,'','',?,'unavailable',?) ON CONFLICT(cid,profile)
                 DO UPDATE SET status='partial',reason=excluded.reason""",
                       (info["cid"],profile,json.loads(info["indexed"])["starts"],reason))
            _record(db,pid,mid,started,first=1,last=0,outcome="unavailable",reason=reason)
        return True


def page(db, pid, mid, rva=None, direction="out", cursor=None, limit=60):
    """Return one local neighborhood. The upper bound freezes membership during an active pass."""
    if direction not in ("in","out") or not 1 <= limit <= 200:
        raise ValueError("Choose a direction and 1 to 200 results.")
    initial = catalog.summary(db,pid,mid)
    cat = catalog._state(db,mid)
    state = _state(db,cat["cid"]) if cat else None
    pending = not cat or cat["status"]=="queued" or reader.supported(db,pid,mid)
    base = dict(status="pending" if pending else "unavailable", partial=True,
                total=initial["indexed"]["starts"], processed=0, edges=0, skipped=0, limited=0,
                reason="" if pending else "The local decoder requires a complete, supported ELF unwind table.",
                origin="", source=None, items=[], next=None)
    if not state:
        if cat and db.execute("SELECT 1 FROM range_state WHERE cid=? LIMIT 1", (cat["cid"],)).fetchone():
            base.update(status="unavailable", reason=deep_calls.FOREIGN_PROFILE)
        return base
    for key in ("status","total","processed","edges","skipped","limited","reason","origin"):
        base[key]=state[key]
    if rva is None:
        return base
    rva=hexadecimal(rva)
    pos=db.execute("SELECT seq FROM catalog_starts WHERE cid=? AND rva=?", (cat["cid"], rva)).fetchone()
    if not pos:
        raise KeyError("Unknown declaration.")
    seq=pos[0]
    rid=state["rid"]
    row=db.execute("SELECT observation FROM range_rows WHERE rid=? AND seq=?", (rid,seq)).fetchone()
    base["source"]=json.loads(row[0]) if row else None
    context=("range",pid,mid,state["snapshot"],rva,direction)
    field="src" if direction=="out" else "dst"
    if cursor:
        after,high=unpack_cursor(context,cursor,2)
    else:
        after=0
        high=db.execute(f"SELECT coalesce(max(link),0) FROM range_calls WHERE rid=? AND {field}=?",
                        (rid,seq)).fetchone()[0]
    rows=db.execute(f"""SELECT e.*, s.rva AS source, t.rva AS target FROM range_calls e
             JOIN catalog_starts s ON s.cid=? AND s.seq=e.src JOIN catalog_starts t ON t.cid=s.cid AND t.seq=e.dst
             WHERE e.rid=? AND e.{field}=? AND e.link>? AND e.link<=? ORDER BY e.link LIMIT ?""",
                    (cat["cid"],rid,seq,after,high,limit+1)).fetchall()
    base["items"]=[dict(source=r["source"],target=r["target"],site=r["site"],address=r["address"],
                        bytes=r["bytes"],text=r["text"],kind="direct",origin=state["origin"]) for r in rows[:limit]]
    if direction == "out":
        # A widely used target can have tens of thousands of callers. Reuse
        # the indexed incoming query with a one-link window. The destination,
        # project, module and snapshot must all match on the return trip.
        for row, item in zip(rows, base["items"]):
            incoming = ("range", pid, mid, state["snapshot"], item["target"], "in")
            item["incoming_cursor"] = pack_cursor(incoming, row["link"] - 1, row["link"])
    if len(rows)>limit:
        base["next"]=pack_cursor(context,rows[limit-1]["link"],high)
    return base
