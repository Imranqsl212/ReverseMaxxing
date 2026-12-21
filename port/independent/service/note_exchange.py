# SPDX-License-Identifier: MIT
"""Review notes from Reader, Studio or 1.5 without replacing a local project."""
from collections import Counter, defaultdict
from hashlib import file_digest
import hmac
import json
import secrets
from typing import Literal

from pydantic import Field

from . import project_io
from .models import Annotation, Model
from .storage import AmbiguousNote, _save_note, note_address


# No imported document, original note or undo state is written to a log or
# history table. A review is valid only for this process and this project.
_SESSION = secrets.token_bytes()
MAX_CHANGES = 10_000
MAX_PREVIEW = 8 * 1024 * 1024


class Record(Model):
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(ge=1, le=128 * 1024 * 1024, strict=True)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    annotations: list[Annotation] = Field(max_length=project_io.NOTE_COUNT)


class Summary(Model):
    format: Literal["rmx-project-manifest-v1"]
    name: str = Field(min_length=1, max_length=120)
    binaries: list[Record] = Field(max_length=project_io.FILE_COUNT)


class Change(Model):
    file_id: str = Field(min_length=1, max_length=255)
    name: str = Field(min_length=1, max_length=255)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    before: Annotation | None
    after: Annotation | None
    seal: str = Field(pattern=r"^[a-f0-9]{64}$")


class Batch(Model):
    changes: list[Change] = Field(min_length=1, max_length=MAX_CHANGES)


def _content(pid, fields):
    return json.dumps([pid, fields], sort_keys=True, ensure_ascii=False, allow_nan=False,
                      separators=(",", ":")).encode()


def _reviewed(pid, **fields):
    # Bind both versions to the selected local file. A reversed change is
    # issued only after a successful compare-and-set, including for additions.
    return {**fields, "seal": hmac.digest(_SESSION, _content(pid, fields), "sha256").hex()}


def _legacy_id(value):
    # JSON object keys are strings. Reader also accepts safe integer file IDs.
    if isinstance(value, str) and 0 < len(value) <= 200:
        return value
    if type(value) is int and abs(value) < 2**53:
        return str(value)
    return None


def _reject(reason, count):
    # The UI can show the reason and affected count without exposing any note.
    raise ValueError(f"1.5 manifest: {reason} ({count})")


def _legacy_notes(rows, bid):
    if not isinstance(rows, list):
        _reject("invalid note list", 1)
    if len(rows) > project_io.NOTE_COUNT:
        _reject("too many notes", len(rows))
    result, errors = [], Counter()
    for row in rows:
        if not isinstance(row, dict) or not any(key in row for key in ("name", "comment", "bookmark")):
            errors["unsupported note"] += 1
            continue
        if "binary_id" in row and _legacy_id(row["binary_id"]) != bid:
            errors["file ID does not match"] += 1
            continue
        # Only the four editable fields travel through Review. Preserve any
        # legacy metadata in the original manifest, as Reader does on export.
        fields = {key: row[key] for key in Annotation.model_fields if key in row}
        bookmark = fields.get("bookmark")
        if type(bookmark) is int and bookmark in (0, 1):
            fields["bookmark"] = bool(bookmark)
        try:
            result.append(Annotation.model_validate(fields, strict=True))
        except ValueError:
            errors["unsupported note"] += 1
    if errors:
        raise ValueError("1.5 manifest: " + ", ".join(f"{key} ({n})" for key, n in errors.items()))
    addresses = Counter(note_address(note.address) for note in result)
    duplicates = sum(n for n in addresses.values() if n > 1)
    if duplicates:
        _reject("duplicate address", duplicates)
    return result


def _classic(project):
    files = project.get("binaries")
    notes = project.get("annotations", {})
    if not isinstance(files, list) or not isinstance(notes, dict):
        _reject("invalid file index", 1)
    if len(files) > project_io.FILE_COUNT:
        _reject("too many files", len(files))
    ids = [_legacy_id(item.get("id")) if isinstance(item, dict) else None for item in files]
    if None in ids:
        _reject("invalid file ID", ids.count(None))
    counts = Counter(ids)
    duplicates = sum(n for n in counts.values() if n > 1)
    if duplicates:
        _reject("duplicate file ID", duplicates)
    orphans = sum(len(rows) if isinstance(rows, list) and rows else 1
                  for key, rows in notes.items() if key not in counts)
    if orphans:
        _reject("unknown file ID", orphans)
    records = []
    for item, bid in zip(files, ids, strict=True):
        # Sparse 1.5 manifests may place each list inline, in the file-ID
        # index, or in both locations. Never guess between conflicting edits.
        inline = item.get("annotations")
        annotations = _legacy_notes(notes.get(bid, []), bid)
        if inline is not None:
            original = _legacy_notes(inline, bid)
            if bid in notes and original != annotations:
                different = sum(a != b for a, b in zip(original, annotations))
                _reject("note lists disagree", different + abs(len(original) - len(annotations)))
            annotations = original
        records.append(Record(name=item.get("name"), size=item.get("size"),
                              sha256=item.get("sha256"), annotations=annotations))
    return Summary(format="rmx-project-manifest-v1", name=project.get("name"), binaries=records)


def _document(raw):
    try:
        value = json.loads(raw)
    except (ValueError, RecursionError):
        raise ValueError("Choose a project or manifest JSON file") from None
    if not isinstance(value, dict):
        raise ValueError("Choose a project or manifest JSON file")
    if value.get("format") == "rmx-project-manifest-v1":
        if isinstance(value.get("project"), dict) and "binaries" not in value:
            return _classic(value["project"])
        return Summary.model_validate(value)
    doc, files = project_io.unpack_project(value)
    return Summary(format="rmx-project-manifest-v1", name=doc.name, binaries=[
        Record(name=entry.name, size=len(data), sha256=entry.sha256, annotations=annotations)
        for entry, (_, data, annotations) in zip(doc.binaries, files, strict=True)
    ])


def _checked_file(store, item):
    path = store._artifact(item["sha256"])
    try:
        if not path.is_file() or path.stat().st_size != item["size"]:
            return False
        with path.open("rb") as stream:
            return file_digest(stream, "sha256").hexdigest() == item["sha256"]
    except OSError:
        return False


def _index(rows):
    grouped = defaultdict(list)
    for row in rows:
        grouped[note_address(row["address"])].append(row)
    return grouped


def _value(note):
    return Annotation.model_validate({key:note[key] for key in ("address","comment","name","bookmark")}).model_dump()


def preview(store, pid, raw):
    doc = _document(raw)
    project, notes, _ = store.project_snapshot(pid)
    targets = defaultdict(list)
    for item in project["binaries"]:
        targets[(item["sha256"], item["size"])].append(item)
    # A file without notes is still a sibling. Its presence can make a
    # content-only match ambiguous even when there is just one destination.
    sources = Counter((r.sha256, r.size) for r in doc.binaries)
    names = Counter((r.sha256, r.size, r.name) for r in doc.binaries)
    pairs, skipped, changes = [], [], []
    for record in doc.binaries:
        if not record.annotations:
            continue
        keys = {note_address(n.address) for n in record.annotations}
        if len(keys) != len(record.annotations):
            raise ValueError("Multiple notes share an address in the incoming file")
        matches = targets[(record.sha256, record.size)]
        if len(matches) > 1 or sources[(record.sha256, record.size)] > 1:
            matches = [item for item in matches if item["name"] == record.name]
        if len(matches) != 1 or names[(record.sha256, record.size, record.name)] != 1:
            reason = "ambiguous" if targets[(record.sha256, record.size)] else "missing"
            skipped.append({"name":record.name, "reason":reason, "count":len(keys)})
            continue
        pairs.append((record, matches[0]))
    # One incoming file per destination. Never merge two independent copies by accident.
    counts = Counter(item["id"] for _, item in pairs)
    unchanged = total = 0
    for record, item in pairs:
        bid = item["id"]
        if counts[bid] != 1 or not _checked_file(store, item):
            skipped.append({"name":record.name, "reason":"ambiguous" if counts[bid] != 1 else "unavailable",
                            "count":len(record.annotations)})
            continue
        groups = _index(notes[bid])
        for note in record.annotations:
            existing = groups[note_address(note.address)]
            if len(existing) > 1:
                skipped.append({"name":record.name, "reason":"duplicate", "count":1})
                continue
            before = _value(existing[0]) if existing else None
            after = note.model_dump()
            if before:
                after["address"] = before["address"]
            if before == after:
                unchanged += 1
                continue
            change = _reviewed(pid, file_id=bid, sha256=item["sha256"], name=item["name"],
                               before=before, after=after)
            total += len(_content(pid, change))
            if len(changes) >= MAX_CHANGES or total > MAX_PREVIEW:
                raise ValueError("Note preview exceeds 10,000 changes or 8 MiB. Use a smaller manifest.")
            changes.append(change)
    return {"name":doc.name, "changes":changes, "unchanged":unchanged, "skipped":skipped}

def apply(store, pid, batch):
    """Apply an explicit selection as one transaction, leaving other records alone."""
    by_file = defaultdict(list)
    checked = set()
    for change in batch.changes:
        data = _content(pid, change.model_dump(exclude={"seal"}))
        if not hmac.compare_digest(change.seal, hmac.digest(_SESSION, data, "sha256").hex()):
            raise AmbiguousNote("Preview expired or changed. Review the file again.")
        address = note_address((change.before or change.after).address)
        key = (change.file_id, address)
        if key in checked:
            raise ValueError("Select a note once")
        checked.add(key)
        by_file[change.file_id].append((address, change))
    # No file I/O under the write lock. Recheck each local record in SQLite below.
    for bid, entries in by_file.items():
        file = store.binary(bid)
        if file["project_id"] != pid or file["sha256"] != entries[0][1].sha256 or not _checked_file(store, file):
            raise AmbiguousNote("The project file changed. Review the file again.")
    undo = []
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        for bid, entries in by_file.items():
            record = db.execute("SELECT sha256,name FROM binaries WHERE id=? AND project_id=?", (bid,pid)).fetchone()
            rows = db.execute("SELECT * FROM annotations WHERE binary_id=?", (bid,))
            groups = _index(rows)
            for address, change in entries:
                if not record or record["sha256"] != change.sha256 or record["name"] != change.name:
                    raise AmbiguousNote("File changed. Review again.")
                existing = groups[address]
                before = change.before.model_dump() if change.before else None
                after = change.after.model_dump() if change.after else None
                if len(existing)>1 or (_value(existing[0]) if existing else None) != before:
                    raise AmbiguousNote("Another edit changed these notes. Nothing was written. Review again.")
                if after is None:
                    db.execute("DELETE FROM annotations WHERE binary_id=? AND address=?", (bid, before["address"]))
                else:
                    _save_note(db, bid, after)
                undo.append(_reviewed(pid, file_id=bid, sha256=change.sha256, name=change.name,
                                      before=after, after=before))
    return {"count":len(undo), "undo":undo}
