"""SQLite project records and local content-addressed files.

A binary record belongs to one project. Multiple records can share immutable file
bytes and computed results. Each record keeps its own notes and conversation.
"""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import time
import unicodedata
import uuid

from library import previous_entry
from .config import SCHEMA_VERSION
from .core15 import Library15, _digest, _directory, _encode, _layout, _new_project, _required
from .models import Annotation, SavedPipeline
from .workspace import SECTIONS, validate_transfer


@contextmanager
def _staged_file(folder, data):
    # Close the handle before publication. Windows may refuse to link or rename
    # a file with an open temporary handle.
    part = tempfile.NamedTemporaryFile(dir=folder, delete=False)
    draft = Path(part.name)
    try:
        with part:
            part.write(data)
            part.flush()
            os.fsync(part.fileno())
        yield draft
    finally:
        draft.unlink(missing_ok=True)


class AmbiguousNote(ValueError):
    """A library can contain two historical spellings for one address."""


def note_address(address):
    return hex(int(address, 16)) if isinstance(address, str) and re.fullmatch(
        r"0x[0-9a-fA-F]{1,16}", address) else address


def _save_note(db, binary_id, annotation):
    value = Annotation.model_validate(annotation).model_dump()
    db.execute("""
        INSERT INTO annotations (binary_id,address,name,comment,bookmark)
        VALUES (:binary_id,:address,:name,:comment,:bookmark)
        ON CONFLICT(binary_id,address) DO UPDATE SET name=excluded.name,
            comment=excluded.comment, bookmark=excluded.bookmark
    """, {**value, "binary_id": binary_id})
    return value


class Store(Library15):
    """The Studio extensions run on the same library and transaction boundary."""

    @staticmethod
    def _extend_schema(db):
        db.execute("""CREATE TABLE IF NOT EXISTS review_notebooks(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), payload TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS pipeline_history(
            project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, replaced REAL NOT NULL, source TEXT NOT NULL,
            PRIMARY KEY(project_id, revision))""")

    def project_snapshot(self, project_id, compact=True):
        """Read every editable part in one snapshot. Release SQLite before file I/O."""
        with self.db() as db:
            db.execute("BEGIN")
            project = self._project(db, project_id, compact)
            notes = {entry["id"]: [] for entry in project["binaries"]}
            for row in db.execute("""SELECT a.binary_id,a.address,a.name,a.comment,a.bookmark
                  FROM annotations a JOIN binaries b ON a.binary_id=b.id
                  WHERE b.project_id=? ORDER BY a.binary_id,a.address""", (project_id,)):
                notes[row["binary_id"]].append(dict(row))
            doc = db.execute("SELECT payload FROM pipelines WHERE project_id=?", (project_id,)).fetchone()
            return project, notes, doc[0] if doc else None

    def search_notes(self, project_id, query, starred, page):
        """Search saved text only, without opening files, layouts or conversations."""
        def fold(value):
            return unicodedata.normalize("NFKC", value).casefold()

        term = fold(query.strip())
        address = note_address(term)
        by_address = bool(re.fullmatch(r"0x[0-9a-f]{1,16}", term))
        size, skip = 20, 20 * page
        result = []
        with self.db() as db:
            db.execute("BEGIN")
            _required(db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone(), "Project")
            # Traverse file and annotation keys, keeping at most one page of text in memory.
            rows = db.execute("""SELECT a.binary_id, b.name AS file, b.status='ready' AS ready,
                    a.address, a.name, a.comment, a.bookmark
                FROM binaries b JOIN annotations a ON a.binary_id=b.id
                WHERE b.project_id=? AND (NOT ? OR a.bookmark)
                    AND (a.bookmark OR a.comment!='' OR coalesce(a.name,'')!='')
                ORDER BY b.rowid, a.address""", (project_id, starred))
            for row in rows:
                if term and not (by_address and note_address(row["address"]) == address) and not any(
                        term in fold(row[key] or "") for key in ("address", "name", "file", "comment")):
                    continue
                if skip:
                    skip -= 1
                    continue
                if len(result) == size:
                    return {"items": result, "more": True}
                result.append({**row, "ready": bool(row["ready"]), "bookmark": bool(row["bookmark"])})
        return {"items": result, "more": False}

    def save_layout(self, project_id, layout):
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT layout FROM projects WHERE id=?", (project_id,)).fetchone()
            saved = json.loads(_required(row, "Project")["layout"])
            # 1.5 sends the entire pane layout and does not know about assembly revisions.
            if isinstance(layout, dict):
                layout = dict(layout)
                for key in SECTIONS:
                    if key in saved:
                        layout[key] = saved[key]
                validate_transfer(layout)
            db.execute("UPDATE projects SET layout=? WHERE id=?", (_layout(layout), project_id))

    def _artifact(self, digest):
        path = _directory(self.root / "artifacts") / _digest(digest)
        if path.is_symlink():
            raise ValueError("Invalid stored file path")
        return path

    def path(self, binary_id):
        return self._artifact(self.digest(binary_id))

    @contextmanager
    def _import(self):
        # Serialize publishers. Roll back only files created by this transaction,
        # while the writer lock is still held. Shared files must never be removed.
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            published = []
            try:
                yield db, published
                db.commit()
            except BaseException:
                for path in published:
                    path.unlink(missing_ok=True)
                raise

    def _put(self, db, published, project_id, name, data, status):
        name = name.replace("\\", "/").rsplit("/", 1)[-1]
        if not name or "\0" in name or len(name) > 255:
            raise ValueError("Invalid file name")
        if not isinstance(data, (bytes, bytearray)) or not data:
            raise ValueError("Expected a non-empty file")
        data = bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        destination = self._artifact(digest)
        if destination.exists():
            if not destination.is_file() or destination.stat().st_size != len(data):
                raise ValueError("The stored file has a different size")
            with destination.open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() != digest:
                    raise ValueError("The stored file has changed")
        else:
            referenced = db.execute("SELECT 1 FROM binaries WHERE sha256=? LIMIT 1", (digest,)).fetchone()
            with _staged_file(destination.parent, data) as draft:
                os.link(draft, destination)
                if referenced is None:
                    published.append(destination)
        record = dict(id=uuid.uuid4().hex, name=name, project_id=project_id, sha256=digest,
                      size=len(data), status=status, created=time.time())
        db.execute("""
            INSERT INTO binaries (id,name,project_id,sha256,size,status,created)
            VALUES (:id,:name,:project_id,:sha256,:size,:status,:created)
        """, record)
        return record

    def import_binary(self, project_id, name, data):
        with self._import() as (db, published):
            _required(db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone(), "Project")
            return self._put(db, published, project_id, name, data, "importing")

    def project_from_file(self, name, filename, data):
        """Do not leave empty projects behind after a failed file import."""
        with self._import() as (db, published):
            project = _new_project(db, name, {})
            return self._put(db, published, project["id"], filename, data, "importing")

    def restore_project(self, name, layout, files, pipeline):
        """Persist one fully validated transfer, including notes, in one transaction."""
        with self._import() as (db, published):
            pid = _new_project(db, name, layout)["id"]
            for filename, data, notes in files:
                binary = self._put(db, published, pid, filename, data, "imported")
                addresses = set()
                for note in notes:
                    address = note_address(Annotation.model_validate(note).address)
                    if address in addresses:
                        raise ValueError("Две заметки с одним адресом в одном файле. Проверьте проект.")
                    addresses.add(address)
                    _save_note(db, binary["id"], note)
            if pipeline is not None:
                payload = SavedPipeline.model_validate(pipeline).model_dump_json()
                db.execute("INSERT INTO pipelines(project_id,payload) VALUES (?,?)", (pid, payload))
        return self.project(pid)

    def annotate(self, binary_id, annotation, *, expected=..., undo_creation=False):
        """Return a row or removal receipt, or None if a supplied snapshot is stale.

        Only a legacy call omits expected. Explicit None means create only.
        """
        note = Annotation.model_validate(annotation)
        address = note_address(note.address)
        if undo_creation and (expected is ... or expected is None):
            raise ValueError("Undo needs the exact saved version.")
        if expected is not ... and expected is not None:
            expected = Annotation.model_validate(expected).model_dump()
            if note_address(expected["address"]) != address:
                raise ValueError("Адрес заметки не совпадает с адресом сохранённой версии.")
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            _required(db.execute("SELECT 1 FROM binaries WHERE id=?", (binary_id,)).fetchone(), "Binary")
            rows = db.execute("SELECT address FROM annotations WHERE binary_id=?", (binary_id,))
            matches = [row[0] for row in rows if note_address(row[0]) == address]
            if len(matches) > 1:
                raise AmbiguousNote("У этого адреса несколько заметок. Записи сохранены без изменений.")
            # A previous project may rely on letter case and leading zeros in its exported notes.
            key = matches[0] if matches else note.address
            if expected is not ...:
                # Compare in the write transaction, after resolving equivalent
                # addresses. Require the original spelling and exact line endings.
                row = db.execute("""SELECT address,name,comment,bookmark FROM annotations
                                    WHERE binary_id=? AND address=?""", (binary_id, key)).fetchone()
                current = None if row is None else dict(row)
                if current != expected:
                    return None
                if undo_creation:
                    db.execute("DELETE FROM annotations WHERE binary_id=? AND address=?", (binary_id, key))
                    return {"removed": True}
            return _save_note(db, binary_id, note.model_copy(update={"address":key}))

    def cache_path(self, digest, key, *, for_write=False):
        folder = _directory(self.root / "cache") / _digest(digest)
        if folder.is_symlink():
            raise ValueError("Invalid cache location")
        current = hashlib.sha256(f"{SCHEMA_VERSION}:{key}".encode()).hexdigest()
        target = folder / f"{current}.json"
        if target.is_symlink():
            raise ValueError("Invalid cache file")
        if for_write:
            _directory(folder)
        elif not target.exists():
            old = previous_entry(folder, key)
            if old is not None:
                return old
        return target

    def cached(self, digest, key):
        target = self.cache_path(digest, key)
        try:
            return json.loads(target.read_bytes())
        except (OSError, ValueError, RecursionError):
            return None

    def cache(self, digest, key, value):
        target = self.cache_path(digest, key, for_write=True)
        content = _encode(value).encode()
        with _staged_file(target.parent, content) as draft:
            # A competing handle can briefly block replacement on Windows.
            # Retry only publication, keeping the last complete result visible.
            for delay in (0.01, 0.03, 0.09):
                try:
                    draft.replace(target)
                    return
                except PermissionError as error:
                    if getattr(error, "winerror", None) not in (5, 32):
                        raise
                    time.sleep(delay)
            draft.replace(target)

