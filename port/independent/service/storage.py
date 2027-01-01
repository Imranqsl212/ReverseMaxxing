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
import stat
import tempfile
import time
import unicodedata
import uuid

from library import previous_entry
from .config import SCHEMA_VERSION
from .core15 import Library15, _digest, _directory, _encode, _layout, _new_project, _required
from .models import Annotation, SavedPipeline
from .workspace import MAX_LAYOUT, SECTIONS, validate_transfer


TYPE_HINTS = "rmxTypeHintsV1"
HINT_FORMAT = "rmx.type-hints/1"
HINT_ADDRESS_LIMIT = 4096


def _same_stat(first, second):
    return all(getattr(first, key) == getattr(second, key) for key in
               ("st_dev", "st_ino", "st_mode", "st_size", "st_mtime_ns", "st_ctime_ns"))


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


def _hint_address(value):
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", value):
        raise ValueError("Invalid function address")
    return note_address(value)


def validate_hint_text(value):
    if (not isinstance(value, str) or len(value) > 512 or
            re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]", value)):
        raise ValueError("Use a single line of up to 512 characters for the type hint.")
    return value


def has_hint_transfer(layout):
    section = layout.get(TYPE_HINTS)
    return isinstance(section, dict) and section.get("format") == HINT_FORMAT


def _legacy_hints(db, pid, layout):
    """Read annotations preserved by an earlier client without changing its layout.

    Validate the entire ordered list using the portable import rules. Never
    choose an owner by digest alone or overwrite an existing revision.
    """
    from types import SimpleNamespace
    from .project_io import _unpack_hints

    files = [SimpleNamespace(**dict(r)) for r in db.execute(
        "SELECT id,name,sha256 FROM binaries WHERE project_id=? ORDER BY created,rowid", (pid,))]
    clean, groups = _unpack_hints(SimpleNamespace(layout=layout, binaries=files))
    conflict = db.execute("""SELECT 1 FROM type_hints h JOIN binaries b ON b.id=h.binary_id
                             WHERE b.project_id=? LIMIT 1""", (pid,)).fetchone()
    if conflict:
        raise AmbiguousNote("Conflicting type-hint records. Preserve the original library.")
    return clean, {files[i].id: group for i, group in groups.items()}


def _write_hint(db, pid, bid, digest, address, text, revision):
    # A cleared hint keeps its revision so an old create/undo cannot win later.
    db.execute("""INSERT INTO type_hints(project_id,binary_id,sha256,address,text,revision)
                  VALUES (?,?,?,?,?,?)
                  ON CONFLICT(binary_id,address) DO UPDATE SET
                      text=excluded.text,revision=excluded.revision""",
               (pid, bid, digest, _hint_address(address), validate_hint_text(text), revision))
    return {"text": text, "revision": revision}


def _transfer_hints(db, project):
    """Add to the outgoing portable copy only. Reader preserves unknown layout sections."""
    layout = project["layout"]
    if has_hint_transfer(layout):
        # A cleared local row is also a revision. Never resurrect a portable
        # value just because the conflicting local text is now empty.
        _legacy_hints(db, project["id"], layout)
        return
    owners = {entry["id"]: (i, entry) for i, entry in enumerate(project["binaries"])}
    groups, budget = {}, MAX_LAYOUT
    rows = db.execute("""SELECT h.* FROM type_hints h JOIN binaries b ON b.id=h.binary_id
                         WHERE b.project_id=? AND h.text!='' ORDER BY h.binary_id,h.address""",
                      (project["id"],))
    for row in rows:
        index, entry = owners[row["binary_id"]]
        if row["project_id"] != project["id"] or row["sha256"] != entry["sha256"]:
            raise AmbiguousNote("A type hint belongs to a different build. The library is unchanged.")
        if TYPE_HINTS in layout:
            raise ValueError("The project already has a different type-hint section. Keep a library backup.")
        # Bound allocation before the final, exact layout-length check.
        budget -= len(row["text"]) + len(row["address"]) + 20
        if budget < 0:
            raise ValueError("Type hints exceed the project transfer limit. Keep a library backup.")
        group = groups.setdefault(index, dict(index=index, name=entry["name"], sha256=entry["sha256"], hints=[]))
        group["hints"].append(dict(address=_hint_address(row["address"]), text=validate_hint_text(row["text"])))
    if groups:
        layout[TYPE_HINTS] = {"format": HINT_FORMAT, "files": [groups[i] for i in sorted(groups)]}
        _layout(layout)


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
        db.execute("""CREATE INDEX IF NOT EXISTS annotation_address
                      ON annotations(binary_id,address COLLATE NOCASE)""")
        db.execute("""CREATE TABLE IF NOT EXISTS type_hints(
            project_id TEXT NOT NULL REFERENCES projects(id),
            binary_id TEXT NOT NULL REFERENCES binaries(id), sha256 TEXT NOT NULL,
            address TEXT NOT NULL, text TEXT NOT NULL, revision INTEGER NOT NULL,
            PRIMARY KEY(binary_id,address))""")
        db.execute("""CREATE TABLE IF NOT EXISTS review_notebooks(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), payload TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS pipeline_history(
            project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, replaced REAL NOT NULL, source TEXT NOT NULL,
            PRIMARY KEY(project_id, revision))""")

    def project_snapshot(self, project_id, compact=True, *, include_type_hints=False):
        """Read every editable part in one snapshot. Release SQLite before file I/O."""
        with self.db() as db:
            db.execute("BEGIN")
            project = self._project(db, project_id, compact)
            if include_type_hints:
                _transfer_hints(db, project)
            elif has_hint_transfer(project["layout"]):
                # An older client may have kept a complete portable layout.
                # Omit its recognized extension from the classic manifest.
                del project["layout"][TYPE_HINTS]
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
                # Never accept an injected transfer section via a panel update.
                # Keep an unfamiliar section from an older library verbatim.
                if TYPE_HINTS in layout and (TYPE_HINTS not in saved or layout[TYPE_HINTS] != saved[TYPE_HINTS]):
                    raise ValueError("Type hints cannot be changed through the layout.")
                if TYPE_HINTS in saved:
                    layout[TYPE_HINTS] = saved[TYPE_HINTS]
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

    def restore_project(self, name, layout, files, pipeline, *, type_hints=None):
        """Persist one fully validated transfer, including notes, in one transaction."""
        with self._import() as (db, published):
            pid = _new_project(db, name, layout)["id"]
            for index, (filename, data, notes) in enumerate(files):
                binary = self._put(db, published, pid, filename, data, "imported")
                if type_hints and index in type_hints:
                    group = type_hints[index]
                    if binary["name"] != group.name or binary["sha256"] != group.sha256:
                        raise ValueError("Type hints do not match the project file.")
                    for hint in group.hints:
                        _write_hint(db, pid, binary["id"], binary["sha256"], hint.address, hint.text, 1)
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

    @staticmethod
    def _hint_row(db, pid, bid, key, digest):
        row = db.execute("""SELECT b.sha256,b.size,h.project_id AS owner,h.sha256 AS build,
                            h.text,h.revision,p.layout FROM binaries b JOIN projects p ON p.id=b.project_id
                            LEFT JOIN type_hints h
                            ON h.binary_id=b.id AND h.address=? WHERE b.id=? AND b.project_id=?""",
                         (key, bid, pid)).fetchone()
        _required(row, "Binary")
        if ((digest is not None and _digest(digest) != row["sha256"]) or
                (row["owner"] is not None and (row["owner"] != pid or row["build"] != row["sha256"]))):
            raise AmbiguousNote("Type hint and selected build do not match. Reopen the file.")
        result = dict(row)
        layout = json.loads(result.pop("layout"))
        if has_hint_transfer(layout):
            clean, groups = _legacy_hints(db, pid, layout)
            result["transfer"] = (clean, groups)
            if bid in groups:
                for hint in groups[bid].hints:
                    if note_address(hint.address) == key:
                        result.update(text=hint.text, revision=1)
                        break
        elif TYPE_HINTS in layout:
            # Preserve future descriptors verbatim. A conflicting edit would
            # make the portable project impossible to export in this version.
            result["reserved"] = True
        return result

    def matches_artifact(self, digest, *, size=None, limit=None):
        """Verify the stored bytes, including same-size edits with a restored mtime.

        Run outside database transactions. A path changed during the read does
        not validate a different file now occupying the same location.
        """
        try:
            path = self._artifact(digest)
            initial = path.stat(follow_symlinks=False)
            if not stat.S_ISREG(initial.st_mode):
                return False
            with path.open("rb") as f:
                info = os.fstat(f.fileno())
                if ((size is not None and info.st_size != size)
                        or (limit is not None and info.st_size > limit)):
                    return False
                if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                    return False
                # On Windows path stat and descriptor stat can expose different
                # timestamps. Compare like with like, including a second open
                # of the current path, instead of comparing the two APIs.
                with path.open("rb") as current:
                    other = os.fstat(current.fileno())
                    if not _same_stat(info, other):
                        return False
                    if not info.st_ino and hashlib.file_digest(current, "sha256").hexdigest() != digest:
                        return False
                return (_same_stat(info, os.fstat(f.fileno())) and
                        _same_stat(initial, path.stat(follow_symlinks=False)))
        except (OSError, ValueError):
            pass
        return False

    def _check_hint_file(self, row):
        if self.matches_artifact(row["sha256"], size=row["size"]):
            return
        raise AmbiguousNote("The stored file changed or is missing. Existing type hints are preserved.")

    def type_hint(self, project_id, binary_id, address, *, sha256=None):
        key = _hint_address(address)
        with self.db() as db:
            db.execute("BEGIN")
            row = self._hint_row(db, project_id, binary_id, key, sha256)
        if row["text"]:
            self._check_hint_file(row)
        result = {"text": row["text"] or "", "revision": row["revision"] or 0}
        if row.get("reserved"):
            result["read_only"] = True
        return result

    def type_hint_addresses(self, project_id, binary_id, *, sha256=None):
        """List saved locations without returning user text or scanning function results."""
        addresses = []
        with self.db() as db:
            db.execute("BEGIN")
            owner = self._hint_row(db, project_id, binary_id, None, sha256)
            if owner.get("transfer"):
                group = owner["transfer"][1].get(binary_id)
                if group:
                    addresses = sorted(_hint_address(h.address) for h in group.hints)
            rows = db.execute("""SELECT project_id,sha256,address FROM type_hints
                                 WHERE binary_id=? AND text!='' ORDER BY address LIMIT ?""",
                              (binary_id, HINT_ADDRESS_LIMIT + 1))
            for row in rows:
                if row["project_id"] != project_id or row["sha256"] != owner["sha256"]:
                    raise AmbiguousNote("Type hint and selected build do not match. Reopen the file.")
                addresses.append(_hint_address(row["address"]))
        # An empty index says nothing about the bytes on disk.
        if addresses:
            self._check_hint_file(owner)
        return {"addresses": addresses[:HINT_ADDRESS_LIMIT], "partial": len(addresses) > HINT_ADDRESS_LIMIT}

    def save_type_hint(self, project_id, binary_id, address, text, revision, *, sha256=None, catalog=None):
        key = _hint_address(address)
        validate_hint_text(text)
        if type(revision) is not int or not 0 <= revision < 2**53 - 1:
            raise ValueError("Invalid type hint revision")
        with self.db() as db:
            db.execute("BEGIN")
            current = self._hint_row(db, project_id, binary_id, key, sha256)
        if current.get("reserved"):
            raise AmbiguousNote("Unsupported type-hint format. Open the project in the version that saved it.")
        if (current["revision"] or 0) != revision:
            return None
        digest = current["sha256"]
        self._check_hint_file(current)
        # Live edits use the same catalog as navigation, after validating
        # ownership. Clearing old text must still work after reanalysis.
        if text and catalog is not None:
            if sum(note_address(f["address"]) == key for f in catalog(binary_id)) != 1:
                raise AmbiguousNote("No unique function for this type hint. Reopen the file.")
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            current = self._hint_row(db, project_id, binary_id, key, digest)
            if current.get("reserved"):
                raise AmbiguousNote("Unsupported type-hint format. Preserve the original library.")
            if (current["revision"] or 0) != revision:
                return None
            if current.get("transfer"):
                # Migrate on the first confirmed edit only. A failed edit rolls
                # back all inserts and the removal of the portable copy.
                clean, groups = current["transfer"]
                for owner, group in groups.items():
                    for hint in group.hints:
                        _write_hint(db, project_id, owner, group.sha256, hint.address, hint.text, 1)
                db.execute("UPDATE projects SET layout=? WHERE id=?", (_layout(clean), project_id))
            return _write_hint(db, project_id, binary_id, digest, key, text, revision + 1)

    @staticmethod
    def _matching_notes(db, binary_id, address):
        # Historical records can use mixed hex case and any number of leading
        # zeros up to 16 digits. A NOCASE index keeps this a bounded lookup.
        # Recheck the canonical spelling in Python, including the 0x prefix.
        digits = address[2:]
        spellings = ["0x" + digits.zfill(width) for width in range(len(digits), 17)]
        slots = ",".join("?" for _ in spellings)
        rows = db.execute(f"""SELECT address,name,comment,bookmark FROM annotations
                             WHERE binary_id=? AND address COLLATE NOCASE IN ({slots})""",
                          (binary_id, *spellings))
        return [dict(row) for row in rows if note_address(row["address"]) == address]

    def function_context(self, binary_id, address):
        """Read provenance and the unique annotation in the same snapshot."""
        address = _hint_address(address)
        with self.db() as db:
            db.execute("BEGIN")
            row = db.execute("""SELECT sha256,json_extract(metadata, '$.analysis_engine') AS engine
                                FROM binaries WHERE id=?""", (binary_id,)).fetchone()
            _required(row, "Binary")
            matches = self._matching_notes(db, binary_id, address)
            return _digest(row["sha256"]), row["engine"], matches[0] if len(matches) == 1 else None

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
            matches = self._matching_notes(db, binary_id, address)
            if len(matches) > 1:
                raise AmbiguousNote("У этого адреса несколько заметок. Записи сохранены без изменений.")
            # A previous project may rely on letter case and leading zeros in its exported notes.
            key = matches[0]["address"] if matches else note.address
            if expected is not ...:
                # Compare in the write transaction, after resolving equivalent
                # addresses. Require the original spelling and exact line endings.
                current = matches[0] if matches else None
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

