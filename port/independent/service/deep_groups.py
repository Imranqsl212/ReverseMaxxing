# SPDX-License-Identifier: MIT
"""Structural groups are suggestions. Weak connectivity is shown separately."""
from array import array
from math import log2
import sqlite3
from time import monotonic

from .deep_index import pack_cursor, stamp, unpack_cursor
from .deep_inputs import space
from .deep_store import _counter, project


class Forest:
    """Compact disjoint sets for the dense ordinals in this project."""
    def __init__(self, count):
        self.parent = array("I", range(count + 1))
        self.sizes = array("I", [1]) * (count + 1)

    def root(self, i):
        while self.parent[i] != i:
            self.parent[i] = self.parent[self.parent[i]]
            i = self.parent[i]
        return i

    def join(self, i, j, limit=None):
        i, j = self.root(i), self.root(j)
        if i == j or (limit and self.sizes[i] + self.sizes[j] > limit):
            return
        if (self.sizes[i], -i) < (self.sizes[j], -j):
            i, j = j, i
        self.parent[j] = i
        self.sizes[i] += self.sizes[j]


def _temporary_graph(db, pid):
    # Dense ordinals keep the memory cost independent of other projects.
    db.execute("CREATE TEMP TABLE nodes(i INTEGER PRIMARY KEY, fid INTEGER UNIQUE, shared INTEGER)")
    db.execute("""INSERT INTO nodes(fid,shared)
               SELECT f.fid, (f.thunk OR f.name IN ('malloc','free','memmove','memset','memcpy',
               'strlen','printf','fprintf','operator new','operator delete'))
               FROM functions f JOIN members m USING(mid) WHERE m.pid=? ORDER BY m.rank,m.mid,f.fid""", (pid,))
    db.execute("""CREATE TEMP TABLE graph AS
            SELECT a.i AS src,z.i AS dst,
                (f.mid=t.mid AND (f.namespace='' OR t.namespace='' OR f.namespace=t.namespace)) AS local
            FROM members m JOIN edges e ON e.mid=m.mid
            LEFT JOIN bindings b ON b.eid=e.eid AND b.pid=m.pid
            JOIN functions f ON f.mid=e.mid AND f.rva=e.source
            JOIN functions t ON t.mid=coalesce(b.target_mid,e.mid) AND t.rva=coalesce(b.target_rva,e.target)
            JOIN nodes a ON a.fid=f.fid JOIN nodes z ON z.fid=t.fid
            WHERE m.pid=? AND f.fid<>t.fid GROUP BY a.i,z.i""", (pid,))


def _assign(db, count, cancelled):
    component, cluster = Forest(count), Forest(count)
    degree = array("I", [0]) * (count + 1)
    # Keep widely shared helpers visible without letting a logging routine
    # join unrelated workflows. A sequence of repeated calls counts once.
    threshold = max(8, int(log2(max(2, count))))
    for i, (src, dst) in enumerate(db.execute("SELECT src,dst FROM graph")):
        if i % 4096 == 0 and cancelled():
            raise InterruptedError
        component.join(src, dst)
        degree[dst] += 1
    helpers = bytearray(count + 1)
    for i, shared in db.execute("SELECT i,shared FROM nodes"):
        helpers[i] = bool(shared or degree[i] >= threshold)
    for i, (src, dst) in enumerate(db.execute("SELECT src,dst FROM graph WHERE local ORDER BY src,dst")):
        if i % 4096 == 0 and cancelled():
            raise InterruptedError
        if not helpers[src] and not helpers[dst]:
            cluster.join(src, dst, limit=256)
    db.execute("CREATE TEMP TABLE parts(fid INTEGER PRIMARY KEY, component TEXT, cluster TEXT, shared INTEGER)")

    def records():
        for i, fid in db.execute("SELECT i,fid FROM nodes"):
            if i % 4096 == 0 and cancelled():
                raise InterruptedError
            yield fid, f"cc.{component.root(i)}", f"set.{cluster.root(i)}", helpers[i]

    db.executemany("INSERT INTO parts VALUES(?,?,?,?)", records())
    return threshold, sum(helpers)


def build(store, pid, cancelled=lambda: False):
    """Prepare in temporary tables without a write lock, publish one consistent partition."""
    start = monotonic()
    with store.db() as db:
        state = project(db, pid)
        if state["status"] != "running" or not state["linked"] or state["grouped"]:
            return False
        count, edge_count = db.execute("""SELECT coalesce(sum(known),0),coalesce(sum(direct+other),0)
                  FROM modules JOIN members USING(mid) WHERE pid=?""", (pid,)).fetchone()
        space(store.root, count * 640 + edge_count * 160)
        db.set_progress_handler(lambda: int(cancelled()), 20_000)
        try:
            db.execute("BEGIN")
            _temporary_graph(db, pid)
            cutoff, helpers = _assign(db, count, cancelled)
            db.execute("CREATE TEMP TABLE sets(key TEXT PRIMARY KEY, kind TEXT, size INTEGER, anchor INTEGER)")
            db.execute("""INSERT INTO sets SELECT component,'component',count(*),min(fid)
                        FROM parts GROUP BY component""")
            db.execute("""INSERT INTO sets SELECT cluster,
                        CASE WHEN max(shared)=1 THEN 'shared' ELSE 'group' END,count(*),min(fid)
                        FROM parts GROUP BY cluster""")
            db.commit()
            if cancelled():
                return False
            db.execute("BEGIN IMMEDIATE")
            state = project(db, pid)
            if state["status"] != "running" or not state["linked"] or state["grouped"] or cancelled():
                return False
            # Manual corrections remain a separate overlay, even after recomputation.
            db.execute("DELETE FROM assignments WHERE pid=?", (pid,))
            db.execute("DELETE FROM groups WHERE pid=?", (pid,))
            db.execute("INSERT INTO assignments SELECT ?,fid,component,cluster FROM parts", (pid,))
            db.execute("""INSERT INTO groups(pid,key,name,kind,size,anchors,reason)
                SELECT ?,s.key,CASE WHEN f.namespace<>'' THEN f.namespace || ' · ' || f.name ELSE f.name END,
                    s.kind,s.size,s.anchor,CASE s.kind
                    WHEN 'component' THEN 'Weak connectivity across indexed static calls.'
                    WHEN 'shared' THEN 'Import stub, library helper or shared destination.'
                    ELSE 'Suggested from local calls and namespaces. Groups have at most 256 members.' END
                FROM sets s JOIN functions f ON f.fid=s.anchor ORDER BY s.size DESC,s.kind,s.anchor""", (pid,))
            db.execute("UPDATE projects SET grouped=1,revision=revision+1,updated=? WHERE id=?", (stamp(), pid))
            _counter(db, pid, None, "groups", "committed", count=count, duration=(monotonic()-start)*1000,
                     timings={"fan_in_cutoff": cutoff, "shared": helpers})
            db.commit()
            return True
        except (InterruptedError, sqlite3.OperationalError):
            if not cancelled():
                raise
            return False
        finally:
            db.set_progress_handler(None, 0)
            if db.in_transaction:
                db.rollback()


def groups(db, pid, cursor=None, limit=60):
    if not 1 <= limit <= 200:
        raise ValueError("Choose 1 to 200 groups.")
    pr = project(db, pid)
    context = ("groups", pid, pr["revision"])
    start = unpack_cursor(context, cursor, 1)[0] if cursor else 0
    # Notes are sparse compared with the full index. Recompute the overlay
    # on request. A user change does not invalidate the raw graph or bodies.
    changes = db.execute("SELECT 1 FROM notes WHERE pid=? AND label<>'' LIMIT 1", (pid,)).fetchone()
    if changes:
        rows = db.execute("""WITH moved AS (
                SELECT a.cluster AS key,count(*) AS removed FROM notes n
                JOIN functions f USING(mid,rva) JOIN assignments a ON a.fid=f.fid AND a.pid=n.pid
                WHERE n.pid=? AND n.label<>'' GROUP BY a.cluster),
            combined AS (
                SELECT g.key,g.name,g.kind,g.size-coalesce(m.removed,0) AS amount,g.reason
                FROM groups g LEFT JOIN moved m ON m.key=g.key WHERE g.pid=?
                UNION ALL SELECT 'manual:'||label,label,'manual',count(*),'Local annotation.'
                FROM notes WHERE pid=? AND label<>'' GROUP BY label)
            SELECT * FROM combined WHERE amount>0 ORDER BY amount DESC,kind,key LIMIT ? OFFSET ?""",
                          (pid, pid, pid, limit + 1, start)).fetchall()
    else:
        rows = db.execute("""SELECT key,name,kind,size AS amount,reason FROM groups
                  WHERE pid=? ORDER BY gid LIMIT ? OFFSET ?""", (pid, limit+1, start)).fetchall()
    result = []
    for row in rows[:limit]:
        if row["kind"] == "manual":
            sql = """SELECT f.mid AS module,f.rva,f.name,s.name AS module_name FROM notes n
                JOIN functions f USING(mid,rva) JOIN members s USING(pid,mid)
                WHERE n.pid=? AND n.label=? ORDER BY f.fid LIMIT 3"""
            params = (pid, row["name"])
        else:
            part = "component" if row["kind"] == "component" else "cluster"
            sql = """SELECT f.mid AS module,f.rva,f.name,s.name AS module_name FROM assignments a
                JOIN functions f ON f.fid=a.fid JOIN members s ON s.pid=a.pid AND s.mid=f.mid
                LEFT JOIN notes n ON n.pid=s.pid AND n.mid=f.mid AND n.rva=f.rva
                WHERE a.pid=? AND a.""" + part + "=?"
            if part == "cluster":
                sql += " AND coalesce(n.label,'')=''"
            sql += " ORDER BY a.fid LIMIT 3"
            params = (pid, row["key"])
        anchors = [dict(x) for x in db.execute(sql, params)]
        name = row["name"]
        if changes and row["kind"] == "group" and anchors:
            name = anchors[0]["name"]
        result.append({"id": row["key"], "name": name, "size": row["amount"], "kind": row["kind"],
                       "reason": row["reason"], "anchors": anchors})
    return {"items": result, "start": start+1,
            "next": pack_cursor(context, start+limit) if len(rows) > limit else None}
