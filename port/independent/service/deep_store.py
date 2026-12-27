# SPDX-License-Identifier: MIT
"""Transactional Deep Analysis store, separate from the legacy transfer database."""
from __future__ import annotations

from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import threading
import uuid
import zlib

from . import deep_catalog, deep_inputs as intake
from .deep_index import (COMPACT_SUFFIX, PROFILE, SCHEMA, SCHEMA_SQL, coverage, dump, hexadecimal,
                          identity, offset, positions, sort_key, stamp)


class SnapshotChanged(ValueError):
    """The newly opened engine reports a different snapshot for this module."""


def _compact_host():
    if sys.platform != "darwin":
        return False
    try:
        ram = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, ValueError, OSError):
        return False
    return 0 < ram <= 8 << 30


def one(db, query, *inputs):
    row = db.execute(query, inputs).fetchone()
    if row is None:
        raise KeyError("Deep record")
    return row


def project(db, pid):
    return one(db, "SELECT * FROM projects WHERE id=?", pid)


def member(db, pid, mid):
    return one(db, """SELECT m.*,s.name,s.rank,s.resolved,s.reused FROM members s
                JOIN modules m USING(mid) WHERE s.pid=? AND s.mid=?""", pid, mid)


def _active(db, pid):
    db.execute("INSERT OR REPLACE INTO settings VALUES('active',?)", (pid,))


def _private_folder(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise RuntimeError("Deep storage requires a private local folder.")
    return root


def _counter(db, pid, mid, stage, outcome, *, cursor=None, next_cursor=None, count=0,
             duration=0, timings=None, reason=""):
    return db.execute("""INSERT INTO jobs(pid,mid,stage,stamp,cursor,next,count,outcome,
        reason,duration,timings) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                      (pid, mid, stage, stamp(), cursor, next_cursor, count, outcome,
                       reason, round(duration, 3), dump(timings or {}))).lastrowid


def available(row):
    return row["known"] - row["successful"] - row["partial"] - row["errors"] - row["skipped"]


class DeepStore:
    """One writer per committed page. Never keep a transaction open during an engine request."""

    def __init__(self, home, engine, *, profile=PROFILE):
        from . import deep_calls, deep_declarations, deep_fragments, deep_ranges
        self.root = _private_folder(Path(home) / "deep-v1")
        self.pending = _private_folder(self.root / "upload")
        self.blobs = _private_folder(self.root / "objects")
        self.database = self.root / "index.sqlite3"
        self.profile = profile + "/" + engine
        self.compact_profile = self.profile + COMPACT_SUFFIX
        self.lock = threading.RLock()
        if self.database.is_symlink():
            raise RuntimeError("Choose a local index file.")
        with self.db() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, SCHEMA):
                raise RuntimeError("A newer Deep Analysis index requires a compatible application.")
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA_SQL + deep_catalog.TABLES + deep_ranges.TABLES + deep_calls.TABLES
                             + deep_fragments.TABLES + deep_declarations.TABLES
                             + f"\nPRAGMA user_version={SCHEMA};\nCOMMIT;")

    @contextmanager
    def db(self, write=False):
        db = sqlite3.connect(self.database, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA temp_store=FILE")
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
            if db.in_transaction:
                db.commit()
        finally:
            db.close()  # Rolls back any uncommitted writes after an exception.

    def recover(self):
        with self.db(True) as db:
            db.execute("""UPDATE projects SET status='paused',reason='Studio closed during analysis.',
                updated=? WHERE status IN ('running','queued')""", (stamp(),))

    def create(self, name, files, base=None, memory="standard"):
        if memory not in ("auto", "compact", "standard"):
            raise ValueError("Choose auto, compact or standard memory.")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120 or any(ord(c) < 32 for c in name):
            raise ValueError("Use a project name of up to 120 characters.")
        total, largest = intake.validate_selection(files)
        # Inventory-only files may be much larger than all native images combined.
        # Reserve space for inspection, then recheck the actual native sizes.
        free = intake.space(self.root, min(total, intake.PROBE * len(files)) + intake.INSPECTION_OVERHEAD)
        pid = uuid.uuid4().hex
        now = stamp()
        with self.db(True) as db:
            profile = self.compact_profile if memory == "compact" or memory == "auto" and _compact_host() else self.profile
            if base is not None:
                previous = project(db, base)
                if not previous["ready"]:
                    raise ValueError("Finish importing the earlier build first.")
                if memory == "auto" and previous["profile"] in (self.profile, self.compact_profile):
                    profile = previous["profile"]
            db.execute("""INSERT INTO projects(id,name,base,profile,created,updated,status,phase,bytes,files)
                VALUES(?,?,?,?,?,?,'uploading','inventory',?,?)""",
                       (pid, name.strip(), base, profile, now, now, total, len(files)))
            db.executemany("""INSERT INTO files(pid,idx,path,size,kind,status) VALUES(?,?,?,?,?,?)""",
                           ((pid, i, f["path"], f["size"], "" if f["size"] else "empty",
                             "waiting" if f["size"] else "inventory") for i, f in enumerate(files)))
            _active(db, pid)
        return {"id": pid, "bytes": total, "free": free, "chunk": intake.CHUNK,
                "estimate": total + intake.WORKING_COPIES * largest, "reserve": intake.RESERVE}

    def _publish(self, db, pid, row, draft, kind, profile):
        idx, size = row["idx"], row["size"]
        intake.normal_file(draft, size)
        with draft.open("rb") as stream:
            try:
                slices = intake.inspect(stream, kind, size)
            except ValueError as exc:
                managed = str(exc).startswith("Managed PE")
                db.execute("""UPDATE files SET status=?,kind=?,reason=?,received=size
                    WHERE pid=? AND idx=?""", ("inventory" if managed else "unsupported",
                                               "managed" if managed else kind, str(exc), pid, idx))
                return
            digest = None if len(slices) == 1 and slices[0].size == size else intake.copy_range(stream, 0, size)
            for part in slices:
                # Size is only a cheap hint. Matching bytes save a disk write,
                # while module identity and note reuse still include the profile.
                check = (part.size <= intake.COPY_BLOCK or
                         db.execute("SELECT 1 FROM modules WHERE size=? LIMIT 1", (part.size,)).fetchone() is not None)
                sha = intake.store_slice(stream, part, self.blobs, check_existing=check)
                mid = identity(profile, sha, part.architecture, part.format)
                changed = db.execute("""INSERT OR IGNORE INTO modules(mid,sha256,size,format,architecture,profile)
                                   VALUES(?,?,?,?,?,?)""",
                                     (mid, sha, part.size, part.format, part.architecture, profile))
                db.execute("""INSERT OR IGNORE INTO members(pid,mid,name,rank,reused) VALUES(?,?,?,?,?)""",
                           (pid, mid, row["path"].split("/")[-1], idx, int(not changed.rowcount)))
                db.execute("INSERT INTO origins VALUES(?,?,?,?)", (pid, idx, mid, part.offset))
                if not digest:
                    digest = sha
            db.execute("""UPDATE files SET status='stored',kind=?,sha256=?,received=size
                       WHERE pid=? AND idx=?""", (kind, digest, pid, idx))

    def chunk(self, pid, idx, position, data):
        if (type(idx) is not int or type(position) is not int or not 0 <= idx < intake.MAX_FILES
                or not 0 <= position < (1 << 53) or not 0 < len(data) <= intake.CHUNK):
            raise ValueError("Invalid file block.")
        with self.lock:
            complete = False
            with self.db(True) as db:
                state = project(db, pid)
                if state["status"] != "uploading" or state["profile"] not in (self.profile, self.compact_profile):
                    raise ValueError("This intake is closed.")
                row = one(db, "SELECT * FROM files WHERE pid=? AND idx=?", pid, idx)
                end = position + len(data)
                if (row["status"] not in ("waiting", "copying") or row["received"] != position
                        or end > row["size"] or (position == 0 and end < min(intake.PROBE, row["size"]))):
                    raise ValueError("Unexpected block offset or size. Check the selected files.")
                kind = row["kind"] if position else intake.identify(data, row["path"])
                if kind not in intake.NATIVE:
                    db.execute("""UPDATE files SET kind=?,status='inventory',received=?,
                        reason='Only the file prefix was inspected.' WHERE pid=? AND idx=?""",
                               (kind, end, pid, idx))
                    return {"offset": end, "done": True, "kind": kind}
                intake.space(self.root, row["size"] * 2 - position)
                # No user-supplied path ever reaches the file system.
                draft = self.pending / f"{state['id']}-{idx}.part"
                if draft.is_symlink():
                    raise ValueError("Invalid local upload.")
                flags = os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
                if not position:
                    flags |= os.O_CREAT
                with os.fdopen(os.open(draft, flags, 0o600), "r+b") as writer:
                    st = os.fstat(writer.fileno())
                    if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_size < position:
                        raise ValueError("The pending block is unavailable.")
                    # A crash may have left the last write past the committed offset.
                    writer.seek(position)
                    writer.write(data)
                    writer.truncate(end)
                    writer.flush()
                    if end == row["size"]:
                        os.fsync(writer.fileno())
                complete = end == row["size"]
                if complete:
                    self._publish(db, pid, row, draft, kind, state["profile"])
                else:
                    db.execute("UPDATE files SET kind=?,status='copying',received=? WHERE pid=? AND idx=?",
                               (kind, end, pid, idx))
            if complete:
                draft.unlink(missing_ok=True)
            return {"offset": end, "done": complete, "kind": kind}

    def activate(self, pid):
        with self.db(True) as db:
            project(db, pid)
            _active(db, pid)
        return {"active": pid}

    def transition(self, pid, action):
        """Only explicit user actions restart a stopped or interrupted project."""
        with self.db(True) as db:
            row = project(db, pid)
            old, phase, ready = row["status"], row["phase"], row["ready"]
            if action in ("start", "resume") and row["profile"] not in (self.profile, self.compact_profile):
                raise ValueError("This engine profile changed. Import another revision to preserve old results.")
            if action == "start" and old == "uploading":
                if db.execute("SELECT 1 FROM files WHERE pid=? AND status IN ('waiting','copying') LIMIT 1",
                              (pid,)).fetchone():
                    raise ValueError("Transfer all selected files before starting.")
                ready = 1
                status, phase = "queued", "open"
                # Only identical content and the same profile may inherit an annotation.
                if row["base"]:
                    db.execute("""INSERT INTO notes
                        SELECT ?,n.mid,n.rva,n.revision,n.text,n.label,?,1 FROM notes n
                        JOIN members s ON s.pid=? AND s.mid=n.mid WHERE n.pid=?""",
                               (pid, stamp(), pid, row["base"]))
            elif action == "resume" and ready and old in ("paused", "partial", "cancelled", "error"):
                db.execute("""UPDATE modules SET blocked=0,reason=CASE WHEN incomplete THEN reason ELSE '' END
                    WHERE blocked AND mid IN (SELECT mid FROM members WHERE pid=?)""", (pid,))
                status = "queued"
            elif action in ("pause", "cancel") and old in ("queued", "running", "paused", "uploading"):
                if action == "pause" and not ready:
                    raise ValueError("Finish uploading before pausing analysis.")
                status = "paused" if action == "pause" else "cancelled"
            elif (action, old) in {("pause", "paused"), ("cancel", "cancelled"), ("start", "queued"),
                                   ("start", "running"), ("resume", "queued"), ("resume", "running")}:
                return
            else:
                raise ValueError("The project state changed. Refresh before continuing.")
            db.execute("UPDATE projects SET status=?,phase=?,ready=?,reason='',updated=? WHERE id=?",
                       (status, phase, ready, stamp(), pid))
            _active(db, pid)
            _counter(db, pid, None, action, status)

    def state(self, pid):
        with self.db() as db:
            return dict(project(db, pid))

    def queue(self):
        with self.db() as db:
            return [r[0] for r in db.execute("SELECT id FROM projects WHERE status='queued' ORDER BY updated,id")]

    def begin(self, pid):
        with self.db(True) as db:
            return bool(db.execute("UPDATE projects SET status='running',updated=? WHERE id=? AND status='queued'",
                                   (stamp(), pid)).rowcount)

    def stop(self, pid, status, reason):
        with self.db(True) as db:
            db.execute("""UPDATE projects SET status=?,reason=?,updated=?
                WHERE id=? AND status IN ('queued','running')""", (status, reason, stamp(), pid))
            _counter(db, pid, None, "stop", status, reason=reason)

    def blob(self, job):
        if not re.fullmatch("[a-f0-9]{64}", job["sha256"]):
            raise ValueError("Invalid module identity.")
        path = self.blobs / job["sha256"]
        intake.normal_file(path, job["size"])
        return path

    def next_job(self, pid, current=None, batch=8):
        """Choose a bounded unit. A user selection takes precedence over background pages."""
        with self.db() as db:
            db.execute("BEGIN")
            pr = project(db, pid)
            if pr["status"] != "running":
                return None
            urgent = db.execute("""SELECT f.mid,f.rva FROM functions f JOIN members s USING(mid)
                JOIN modules m USING(mid) WHERE s.pid=? AND f.priority>0 AND f.status='pending'
                AND m.blocked=0 ORDER BY f.priority DESC LIMIT 1""", (pid,)).fetchone()
            if urgent:
                row = member(db, pid, urgent["mid"])
                return dict(row, action="bodies", rvas=[urgent["rva"]])
            # Catalog all modules before spending hours on the first large image.
            # Finish small modules while resident, avoiding a needless second load.
            row = db.execute("""SELECT m.* FROM members s JOIN modules m USING(mid)
                WHERE s.pid=? AND NOT m.blocked AND m.stage!='complete'
                ORDER BY CASE WHEN m.mid=? AND (m.stage!='bodies' OR m.known<=64) THEN 0
                              WHEN m.stage!='bodies' THEN 1 WHEN m.mid=? THEN 2 ELSE 3 END,
                         s.rank,m.mid LIMIT 1""", (pid, current, current)).fetchone()
            if (not row or row["stage"] == "bodies") and not pr["grouped"]:
                # A small resident module can be ready for bodies before
                # another module has contributed any edges or declarations.
                outstanding = db.execute("""SELECT 1 FROM members s JOIN modules m USING(mid)
                    WHERE s.pid=? AND m.stage IN ('open','functions','edges') AND m.blocked=0 LIMIT 1""",
                                         (pid,)).fetchone()
                if not outstanding:
                    if not pr["linked"]:
                        return {"action": "link", "cursor": pr["link_cursor"]}
                    return {"action": "groups"}
            if not row:
                return {"action": "finish"}
            job = dict(row, action=row["stage"])
            if job["stage"] == "bodies":
                job["rvas"] = [x[0] for x in db.execute("""SELECT rva FROM functions
                    WHERE mid=? AND status='pending' ORDER BY priority DESC,fid LIMIT ?""",
                                                       (row["mid"], min(16, max(1, batch))))]
                if not job["rvas"]:
                    raise RuntimeError("The body queue needs a consistency check.")
            return job

    def set_phase(self, pid, phase):
        with self.db(True) as db:
            db.execute("UPDATE projects SET phase=?,updated=? WHERE id=? AND status='running' AND phase<>?",
                       (phase, stamp(), pid, phase))

    @staticmethod
    def _invalidate_links(db, mid):
        # A previously blocked supplier may now contribute a target to an older
        # caller. The caller's edges and body are immutable. Its project-specific
        # resolution (including earlier negative results) needs a fresh pass.
        affected = db.execute("""SELECT p.id FROM projects p JOIN members s ON s.pid=p.id
             WHERE s.mid=? AND (p.linked OR p.link_cursor>0 OR p.grouped)""", (mid,)).fetchall()
        for (pid,) in affected:
            for table in ("bindings", "assignments", "groups"):
                db.execute(f"DELETE FROM {table} WHERE pid=?", (pid,))
            db.execute("UPDATE members SET resolved=0 WHERE pid=?", (pid,))
            db.execute("""UPDATE projects SET linked=0,link_cursor=0,grouped=0,revision=revision+1,
                updated=? WHERE id=?""", (stamp(), pid))

    @staticmethod
    def _functions(db, mid, items):
        for fn in items:
            rva = hexadecimal(fn["rva"])
            fid = db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,
                                exported,thunk,entry) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                             (mid, rva, hexadecimal(fn["address"]), fn["name"], fn.get("size", 0),
                              fn.get("namespace", ""), fn.get("signature", ""), bool(fn.get("exported")),
                              bool(fn.get("thunk")), bool(fn.get("entry_point")))).lastrowid
            spans = {positions(pair) for pair in fn.get("ranges", ())}
            db.executemany("INSERT INTO spans VALUES(?,?,?,?)",
                           ((mid, sort_key(lo), sort_key(hi), fid) for lo, hi in spans))
            db.executemany("INSERT INTO exports VALUES(?,?,?,?,?,?)",
                           ((mid, exp.get("symbol") or "", exp.get("ordinal"), exp.get("version") or "",
                             rva, exp.get("origin") or "") for exp in fn.get("exports", ())))
        db.execute("UPDATE modules SET known=known+? WHERE mid=?", (len(items), mid))

    @staticmethod
    def _edges(db, mid, items):
        direct = 0
        for edge in items:
            src = hexadecimal(edge["source"])
            one(db, "SELECT 1 FROM functions WHERE mid=? AND rva=?", mid, src)
            target = edge.get("target")
            if target is not None:
                target = hexadecimal(target)
                if (edge["kind"] != "direct" or not db.execute(
                        "SELECT 1 FROM functions WHERE mid=? AND rva=?", (mid, target)).fetchone()):
                    target = None  # Preserve the original candidate in the raw observation.
            db.execute("INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw) VALUES(?,?,?,?,?,?,?,?)",
                       (mid, src, hexadecimal(edge["site"]), target, edge["kind"],
                        edge.get("symbol") or "", edge.get("library") or "", dump(edge)))
            direct += int(target is not None)
        db.execute("UPDATE modules SET direct=direct+?,other=other+? WHERE mid=?", (direct, len(items)-direct, mid))

    @staticmethod
    def _bodies(db, mid, items, jid, rvas):
        if not items or len(items) > len(rvas) or [hexadecimal(x["rva"]) for x in items] != rvas[:len(items)]:
            raise ValueError("Returned body offsets do not match this task.")
        counts = {"ok": 0, "partial": 0, "error": 0, "skipped": 0}
        checked = placeholders = 0
        for body in items:
            status = body["status"]
            if status not in counts:
                raise ValueError("Unknown function status.")
            fn = one(db, "SELECT * FROM functions WHERE mid=? AND rva=?", mid, hexadecimal(body["rva"]))
            if fn["status"] != "pending":
                raise ValueError("The function already has a committed observation.")
            if body.get("address") and hexadecimal(body["address"]) != fn["address"]:
                raise ValueError("A body belongs to a different image address.")
            counts[status] += 1
            if status == "partial" and isinstance(body.get("external_slot"), bool):
                checked += 1
                if body["external_slot"] and body.get("reason") == "external-placeholder":
                    if not (fn["thunk"] and fn["size"] == 1 and body.get("thunk") is True
                            and body.get("instructions") == [] and not body.get("listing_clipped")
                            and "external-placeholder" in body.get("evidence_limits", ())):
                        raise ValueError("Inconsistent external placeholder.")
                    placeholders += 1
            db.execute("INSERT INTO bodies VALUES(?,?)", (fn["fid"], zlib.compress(dump(body).encode(), 3)))
            db.execute("UPDATE functions SET priority=0,status=?,reason=?,completed=? WHERE fid=?",
                       (status, str(body.get("reason") or "")[:500], jid, fn["fid"]))
        db.execute("""UPDATE modules SET successful=successful+?,partial=partial+?,errors=errors+?,
                    skipped=skipped+? WHERE mid=?""", (*counts.values(), mid))
        if checked:
            db.execute("""INSERT INTO partial_sources(mid,checked,placeholders) VALUES(?,?,?)
                       ON CONFLICT(mid) DO UPDATE SET checked=checked+excluded.checked,
                       placeholders=placeholders+excluded.placeholders""", (mid, checked, placeholders))

    @staticmethod
    def _measure(db, mid, metadata):
        spans = db.execute("SELECT lo,hi FROM spans WHERE mid=? ORDER BY lo,hi", (mid,))
        result = coverage(metadata["executable"], ((offset(lo), offset(hi)) for lo, hi in spans))
        db.execute("UPDATE modules SET coverage=? WHERE mid=?", (dump(result), mid))

    def commit_page(self, pid, job, result, duration):
        """Commit exactly one cursor and all its rows, or none of them."""
        stage, action, mid = job["stage"], job["action"], job["mid"]
        items, nxt = result["items"], result["next"]
        with self.db(True) as db:
            row = member(db, pid, mid)
            if (project(db, pid)["status"] != "running" or row["last_job"] != job["last_job"]
                    or row["stage"] != stage or row["cursor"] != job["cursor"]):
                return False  # Interrupted, superseded or replayed response.
            if row["snapshot"] and row["snapshot"] != result["snapshot"]:
                raise SnapshotChanged("Analysis changed after reopening. The original snapshot was preserved.")
            advanced = bool(items) or (action == "edges" and result.get("scanned", 0) > 0)
            if nxt is not None and (not advanced or nxt == job["cursor"] or action not in ("functions", "edges")):
                raise ValueError("The engine did not advance its page cursor.")
            if action in ("functions", "edges") and items:
                self._invalidate_links(db, mid)
            reasons = str(row["reason"] or "")
            if result.get("partial"):
                reasons = ", ".join(sorted(set(filter(None, reasons.split(", "))) |
                                           set(result.get("reasons") or ["partial engine result"])))[:500]
            jid = _counter(db, pid, mid, action, "partial" if result.get("partial") else "committed",
                           cursor=job["cursor"] if action == stage else None, next_cursor=nxt,
                           count=len(items), duration=duration, timings=result.get("timings_ms"), reason=reasons)
            cursor = job["cursor"]
            if action == "open":
                if not result.get("snapshot"):
                    raise ValueError("An import must identify the engine snapshot.")
                meta = {k: v for k, v in result.items() if k not in ("items", "timings_ms", "loaded", "next")}
                db.execute("UPDATE modules SET snapshot=?,metadata=? WHERE mid=?",
                           (result["snapshot"], dump(meta), mid))
                stage = "functions"
            elif action == "functions":
                self._functions(db, mid, items)
                cursor = nxt
                if nxt is None:
                    self._measure(db, mid, json.loads(row["metadata"]))
                    stage = "edges"
            elif action == "edges":
                self._edges(db, mid, items)
                cursor = nxt
                if nxt is None:
                    stage = "bodies"
            elif action == "bodies":
                self._bodies(db, mid, items, jid, job["rvas"])
            else:
                raise ValueError("Unknown stage.")
            if stage == "bodies" and not available(member(db, pid, mid)):
                stage = "complete"
            db.execute("""UPDATE modules SET stage=?,cursor=?,last_job=?,reason=?,
                incomplete=MAX(incomplete,?),imports=imports+? WHERE mid=?""",
                       (stage, cursor, jid, reasons, int(bool(result.get("partial"))),
                        int(bool(result.get("loaded"))), mid))
            db.execute("UPDATE projects SET updated=? WHERE id=?", (stamp(), pid))
            return True

    def failure(self, pid, job, duration, reason):
        with self.db(True) as db:
            mid = job["mid"]
            current = member(db, pid, mid)
            if current["last_job"] != job["last_job"] or project(db, pid)["status"] != "running":
                return
            jid = _counter(db, pid, mid, job["action"], "blocked", duration=duration,
                           reason=reason, cursor=job.get("cursor"))
            db.execute("UPDATE modules SET reason=?,blocked=1,last_job=? WHERE mid=?", (reason, jid, mid))

    def finish(self, pid):
        with self.db(True) as db:
            state = project(db, pid)
            if state["status"] != "running":
                return False
            count, unfinished = db.execute("""SELECT count(*),sum(m.stage!='complete' OR m.blocked
                  OR m.incomplete OR m.errors OR m.partial OR m.skipped OR m.known=0)
                  FROM members s JOIN modules m USING(mid) WHERE s.pid=?""", (pid,)).fetchone()
            bad = db.execute("SELECT COUNT(*) FROM files WHERE pid=? AND status='unsupported'", (pid,)).fetchone()[0]
            causes = []
            if not count:
                causes.append("No supported native modules.")
            if bad:
                causes.append(f"Unsupported or damaged images: {bad}.")
            if unfinished:
                causes.append(f"Modules with unfinished or partial results: {unfinished}.")
            if not state["linked"] or not state["grouped"]:
                causes.append("Project relationships are still pending.")
            status, reason = ("partial" if causes else "complete"), " ".join(causes)
            db.execute("UPDATE projects SET status=?,phase='summary',reason=?,updated=? WHERE id=?",
                       (status, reason, stamp(), pid))
            _counter(db, pid, None, "summary", status, reason=reason)
            return status == "complete"
