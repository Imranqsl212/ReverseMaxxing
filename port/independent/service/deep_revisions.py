# SPDX-License-Identifier: MIT
"""Recheck a completed local intake and create a paused, independently keyed revision."""
from __future__ import annotations

import json
import tempfile

from . import deep_inputs as intake
from .deep_index import PROFILE, identity, stamp
from .deep_store import project


class Changed(ValueError):
    """The selected snapshot changed during local verification."""


def _require(ok):
    if not ok:
        raise Changed("The selected project changed. Refresh before creating a revision.")


def _check(stopped):
    if stopped():
        raise InterruptedError("Revision check stopped.")


def _source(db, pid, expected):
    row = project(db, pid)
    _require(row["profile"] == expected and row["ready"] and row["status"] not in ("running", "queued"))
    modules, largest = db.execute("""SELECT count(*),max(m.size) FROM members s
        JOIN modules m USING(mid) WHERE s.pid=?""", (pid,)).fetchone()
    if not modules:
        raise ValueError("The project has no stored native images.")
    return row["name"], row["files"], row["bytes"], modules, largest


def _images(db, pid):
    return db.execute("""SELECT m.mid,m.sha256,m.size,m.format,m.architecture,m.profile
        FROM members s JOIN modules m USING(mid) WHERE s.pid=? ORDER BY s.mid""", (pid,))


def _check_images(store, pid, expected, stopped, receipt):
    # An engine may write other projects during a long check. Release every
    # read transaction before touching an image, including on cancellation.
    after = ""
    count = 0
    while True:
        _check(stopped)
        with store.db() as db:
            page = db.execute("""SELECT m.mid,m.sha256,m.size,m.format,m.architecture,m.profile
                FROM members s JOIN modules m USING(mid)
                WHERE s.pid=? AND s.mid>? ORDER BY s.mid LIMIT 128""", (pid, after)).fetchall()
        if not page:
            return count
        for item in page:
            _check(stopped)
            mid, digest, size, kind, arch, profile = tuple(item)
            _require(profile == expected and mid == identity(profile, digest, arch, kind))
            mark = intake.verify_slice(store.blob(item), size, digest, stopped, expected=(kind, arch))
            receipt.write((json.dumps([mid, *mark]) + "\n").encode("ascii"))
            count += 1
            after = mid


def _copy_members(db, store, pid, new, profile, receipt, stopped):
    receipt.seek(0)
    count = 0
    for image in _images(db, pid):
        _check(stopped)
        mid, digest, size, kind, arch, _ = tuple(image)
        line = receipt.readline()
        _require(line and json.loads(line) == [mid, *intake.file_identity(store.blob(image).lstat())])
        key = identity(profile, digest, arch, kind)
        added = db.execute("""INSERT OR IGNORE INTO modules(mid,sha256,size,format,architecture,profile)
            VALUES(?,?,?,?,?,?)""", (key, digest, size, kind, arch, profile))
        if not added.rowcount:
            _require(db.execute("""SELECT 1 FROM modules WHERE mid=? AND sha256=? AND size=?
                AND format=? AND architecture=? AND profile=?""", (key, digest, size, kind, arch, profile)).fetchone())
        db.execute("""INSERT INTO members(pid,mid,name,rank,reused)
            SELECT ?,?,name,rank,? FROM members WHERE pid=? AND mid=?""", (new, key, int(not added.rowcount), pid, mid))
        copied = db.execute("""INSERT INTO origins(pid,idx,mid,offset)
            SELECT ?,idx,?,offset FROM origins WHERE pid=? AND mid=?""", (new, key, pid, mid))
        _require(copied.rowcount > 0)
        count += 1
    _require(not receipt.read(1))
    return count


def rebuild(store, pid, expected, memory, stopped):
    """The previous profile keeps its notes, work queue and results.

    Disconnected or repeated requests never create a second destination.
    A successful request leaves analysis paused and the active project alone.
    """
    if memory not in ("compact", "standard"):
        raise ValueError("Select a memory profile.")
    target = store.compact_profile if memory == "compact" else store.profile
    if expected == target:
        raise ValueError("This project already uses the selected profile.")
    new = identity("stored-revision/1", pid, expected, target)[:32]
    _check(stopped)
    with store.db() as db:
        db.execute("BEGIN")
        before = _source(db, pid, expected)
    name, files, size, modules, largest = before
    reserve = (32 << 20) + 3 * largest + modules * 1024 + files * 512
    intake.space(store.root, reserve)
    with tempfile.SpooledTemporaryFile(max_size=256 << 10, dir=store.root) as receipt:
        _require(_check_images(store, pid, expected, stopped, receipt) == modules)
        _check(stopped)
        intake.space(store.root, reserve)
        with store.db(True) as db:
            _require(before == _source(db, pid, expected))
            existing = db.execute("SELECT base,profile,ready FROM projects WHERE id=?", (new,)).fetchone()
            if existing:
                _require(tuple(existing) == (pid, target, 1))
            else:
                now = stamp()
                suffix = " · v" + PROFILE.rsplit("/", 1)[-1] + (" · 900 MiB" if memory == "compact" else " · 1800 MiB")
                title = name[:120 - len(suffix)].rstrip() + suffix
                db.execute("""INSERT INTO projects(id,name,base,profile,created,updated,status,phase,bytes,files,ready)
                    VALUES(?,?,?,?,?,?,'paused','open',?,?,1)""", (new, title, pid, target, now, now, size, files))
                copied = db.execute("""INSERT INTO files(pid,idx,path,size,received,kind,status,reason,sha256)
                    SELECT ?,idx,path,size,received,kind,status,reason,sha256 FROM files WHERE pid=?
                    AND status IN ('stored','unsupported','inventory')""", (new, pid))
                _require(copied.rowcount == files)
                _require(_copy_members(db, store, pid, new, target, receipt, stopped) == modules)
            _check(stopped)
    return dict(id=new, base=pid, profile=target, modules=modules, created=existing is None)
