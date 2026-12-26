# SPDX-License-Identifier: MIT
"""The project library from ReverseMaxxing 1.5, shared by both document formats.

The application uses one database. Its v1–3 schema and basic operations come
from 1.5. Keep migrations additive so the original can remain a rollback copy.
The Studio subclass adds validated transfers, layout protection and history.
"""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sqlite3
import time
import uuid

from .config import DATA_DIR
from .workspace import MAX_LAYOUT


# Only constant DDL/DML appears here. Run each statement separately because
# sqlite3.executescript commits an existing transaction before it begins.
_SCHEMA = """
CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO migrations VALUES(1);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL,
    created REAL NOT NULL, layout TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS binaries(id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
    name TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
    status TEXT NOT NULL, metadata TEXT, error TEXT, created REAL NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE INDEX IF NOT EXISTS binary_project ON binaries(project_id);
CREATE TABLE IF NOT EXISTS annotations(binary_id TEXT NOT NULL, address TEXT NOT NULL,
    name TEXT, comment TEXT NOT NULL, bookmark INTEGER NOT NULL,
    PRIMARY KEY(binary_id,address));
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, binary_id TEXT NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS pipelines(project_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
INSERT OR IGNORE INTO migrations VALUES(2);
CREATE TABLE IF NOT EXISTS debug_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS debug_session_events ON debug_events(session_id,sequence);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations(id INTEGER PRIMARY KEY AUTOINCREMENT, binary_id TEXT, role TEXT NOT NULL, content TEXT NOT NULL, created REAL NOT NULL);
"""

_UPGRADES = {
    "projects": {"layout": "TEXT NOT NULL DEFAULT '{}'"},
    "binaries": {"metadata": "TEXT", "error": "TEXT"},
    "jobs": {"progress": "INTEGER NOT NULL DEFAULT 0"},
    "pipelines": {"revision": "INTEGER NOT NULL DEFAULT 1"},
    "conversations": {"binary_id": "TEXT"},
}


def _encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def _layout(value):
    if not isinstance(value, dict):
        raise ValueError("Expected a layout object")
    encoded = _encode(value)
    if len(encoded) > MAX_LAYOUT:
        raise ValueError("Project layout is too large")
    return encoded


def _directory(path):
    if path.is_symlink():
        raise ValueError("Unexpected link in the project library")
    path.mkdir(mode=0o700, exist_ok=True)
    return path


def _digest(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
        raise ValueError("Invalid file digest")
    return value


def _required(row, what):
    if row is None:
        raise KeyError(what + " not found")
    return row


def _new_project(db, name, layout):
    name = name.strip()
    if not name or len(name) > 120:
        raise ValueError("Choose a project name of 1 to 120 characters")
    info = {"id": uuid.uuid4().hex, "name": name, "created": time.time()}
    db.execute("INSERT INTO projects (id,name,created,layout) VALUES (:id,:name,:created,:layout)",
               {**info, "layout": _layout(layout)})
    return info


def _file_info(row, compact=False):
    out = dict(row)
    raw = out["metadata"]
    if raw is not None:
        out["metadata"] = {"format": raw} if compact else json.loads(raw)
    return out


class Library15:
    """Project, file index, job, conversation and settings storage for a local profile."""

    def __init__(self, root: Path = DATA_DIR):
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self._database = self.root / "library.sqlite3"
        for name in ("artifacts", "cache"):
            _directory(self.root / name)
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            for statement in _SCHEMA.split(";"):
                if statement.strip():
                    db.execute(statement)
            for table, changes in _UPGRADES.items():
                names = {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
                for name, declaration in changes.items():
                    if name not in names:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {declaration}")
            db.execute("INSERT OR IGNORE INTO migrations(version) VALUES(3)")
            db.execute("CREATE INDEX IF NOT EXISTS chat_file_id ON conversations(binary_id,id)")
            db.execute("CREATE INDEX IF NOT EXISTS projects_created ON projects(created)")
            db.execute("CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created)")
            db.execute("""UPDATE jobs SET status='interrupted',message='Service restarted. Retry analysis.'
                          WHERE status IN ('running','queued')""")
            db.execute("UPDATE binaries SET status='interrupted' WHERE status IN ('analyzing','importing')")
            self._extend_schema(db)

    @staticmethod
    def _extend_schema(db):
        """Subclasses install additional tables inside the same transaction."""

    @contextmanager
    def db(self):
        if self._database.is_symlink():
            raise ValueError("Invalid library database path")
        db = sqlite3.connect(self._database, timeout=20)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            with db:
                yield db
        finally:
            db.close()

    def projects(self, compact=False):
        # The original API includes layout JSON. A library list needs neither
        # editor state nor a copy of every lesson, including those never opened.
        fields = "p.id,p.name,p.created" if compact else "p.id,p.name,p.created,p.layout"
        with self.db() as db:
            return [
                dict(r)
                for r in db.execute(f"""
                    SELECT {fields}, (SELECT count(*) FROM binaries b WHERE b.project_id=p.id) binary_count
                    FROM projects p ORDER BY p.created DESC, p.rowid DESC
                """)
            ]

    def create_project(self, name):
        with self.db() as db:
            return _new_project(db, name, {})

    def _project(self, db, project_id, compact):
        row = db.execute("SELECT id,name,created,layout FROM projects WHERE id=?", (project_id,)).fetchone()
        project = dict(_required(row, "Project"))
        project["layout"] = json.loads(project["layout"])
        project["binaries"] = self._files(db, project_id, compact)
        return project

    def project(self, project_id, compact=False):
        with self.db() as db:
            db.execute("BEGIN")
            return self._project(db, project_id, compact)

    @staticmethod
    def _files(db, project_id, compact):
        metadata = "json_extract(metadata,'$.format')" if compact else "metadata"
        rows = db.execute(f"""
            SELECT id,project_id,name,sha256,size,status,{metadata} AS metadata,error,created
            FROM binaries WHERE project_id=? ORDER BY created,rowid
        """, (project_id,))
        return [_file_info(row, compact) for row in rows]

    def binaries(self, project_id, compact=False):
        with self.db() as db:
            return self._files(db, project_id, compact)

    def binary(self, binary_id):
        with self.db() as db:
            row = db.execute("""SELECT id,project_id,name,sha256,size,status,metadata,error,created
                                FROM binaries WHERE id=?""", (binary_id,)).fetchone()
            return _file_info(_required(row, "Binary"))

    def digest(self, binary_id):
        with self.db() as db:
            row = db.execute("SELECT sha256 FROM binaries WHERE id=?", (binary_id,)).fetchone()
            return _digest(_required(row, "Binary")["sha256"])

    def analysis_identity(self, binary_id):
        """Read the content hash and engine in the same snapshot, without loading all symbols."""
        with self.db() as db:
            row = db.execute("""SELECT sha256,json_extract(metadata, '$.analysis_engine') AS engine
                                FROM binaries WHERE id=?""", (binary_id,)).fetchone()
            _required(row, "Binary")
            return _digest(row["sha256"]), row["engine"]

    def update_binary(self, binary_id, status, metadata=None, error=None):
        value = None if metadata is None else _encode(metadata)
        with self.db() as db:
            changed = db.execute("""UPDATE binaries SET status=?,metadata=COALESCE(?,metadata),error=?
                                    WHERE id=?""", (status, value, error, binary_id))
            if not changed.rowcount:
                raise KeyError("Binary not found")

    def annotations(self, binary_id):
        with self.db() as db:
            rows = db.execute("""SELECT binary_id,address,name,comment,bookmark
                                 FROM annotations WHERE binary_id=? ORDER BY address""", (binary_id,))
            return [dict(row) for row in rows]

    def setting(self, key, default=None):
        with self.db() as db:
            row = db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def save_setting(self, key, value):
        with self.db() as db:
            db.execute("""INSERT INTO settings(key,value) VALUES (?,?)
                          ON CONFLICT(key) DO UPDATE SET value=excluded.value""", (key, _encode(value)))

    def new_job(self, binary_id, kind):
        job = {
            "id": uuid.uuid4().hex,
            "binary_id": binary_id,
            "kind": kind,
            "status": "queued",
            "message": "Waiting for worker",
            "progress": 0,
            "created": time.time(),
        }
        with self.db() as db:
            _required(db.execute("SELECT 1 FROM binaries WHERE id=?", (binary_id,)).fetchone(), "Binary")
            db.execute(
                "INSERT INTO jobs(id,binary_id,kind,status,message,progress,created) VALUES(:id,:binary_id,:kind,:status,:message,:progress,:created)", job
            )
        return job

    def jobs(self, *, active_for=None, limit=None):
        with self.db() as db:
            query = "SELECT id,binary_id,kind,status,message,progress,created FROM jobs"
            params = []
            if active_for is not None:
                query += " WHERE binary_id=? AND status IN ('queued','running')"
                params.append(active_for)
            query += " ORDER BY created DESC,rowid DESC"
            if limit is not None:
                query += " LIMIT ?"
                params.append(limit)
            rows = db.execute(query, params)
            return [dict(row) for row in rows]

    def update_job(self, job_id, status, message, progress):
        with self.db() as db:
            changed = db.execute("UPDATE jobs SET status=?,message=?,progress=? WHERE id=?",
                                 (status, message, progress, job_id))
            if not changed.rowcount:
                raise KeyError("Job not found")
