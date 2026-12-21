"""Portable project JSON contains only the user's explicitly transferable data."""
import base64
import binascii
import json
from hashlib import sha256
from typing import Literal

from pydantic import Field, JsonValue

from .models import Annotation, DraftSource15, DraftStep15, Model, SavedPipeline
from .storage import AmbiguousNote, note_address
from .workspace import validate_transfer

LIMIT = 64 * 1024 * 1024
# Reader v2 counts the final UTF-8 document, including base64 padding per
# binary, the layout and every annotation. Keep the raw byte budget separate.
JSON_LIMIT = 108 * 1024 * 1024
LEGACY_JSON_LIMIT = 96 * 1024 * 1024
FILE_COUNT = 100
NOTE_COUNT = 10_000
CURRENT = "rmx-portable-project-v2"


class PortableBinary(Model):
    name: str = Field(min_length=1, max_length=255)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    data: str = Field(max_length=90 * 1024 * 1024)
    annotations: list[Annotation] = Field(default_factory=list, max_length=NOTE_COUNT)


class PortableProject(Model):
    format: Literal["rmx-portable-project-v1", "rmx-portable-project-v2"]
    name: str = Field(min_length=1, max_length=120)
    layout: dict[str, JsonValue] = Field(default_factory=dict)
    binaries: list[PortableBinary] = Field(max_length=FILE_COUNT)
    pipeline: SavedPipeline | None = None


def _notes(records):
    result = []
    for item in records:
        result.append(Annotation(address=item["address"], name=item["name"],
                                 comment=item["comment"], bookmark=bool(item["bookmark"])))
    return result


def manifest(store, project_id):
    """A summary without embedded files, conversations, provider settings or cache."""
    project, notes, _ = store.project_snapshot(project_id)
    files = []
    for item in project["binaries"]:
        files.append({"name": item["name"], "size": item["size"], "sha256": item["sha256"],
                      "annotations": [note.model_dump() for note in _notes(notes[item["id"]])]})
    return {"format": "rmx-project-manifest-v1", "name": project["name"], "binaries": files}


def _check_file(data, expected, remaining):
    if not data or len(data) > remaining:
        raise ValueError("Invalid file size or project transfer limit exceeded")
    if sha256(data).hexdigest() != expected:
        raise ValueError("File contents do not match the recorded SHA-256")
    return remaining - len(data)


def _for_library15(project):
    """Enforce the older importer's limits before offering a file to save.

    This is a lossless transfer. A Studio-only document must never silently
    disappear from a project just to make it open on a different host.
    """
    if len(json.dumps(project["layout"])) > 200_000:
        raise ValueError("The layout exceeds the 1.5 limit. Use the regular Studio export to keep all panels.")
    pipeline = project.get("pipeline")
    if pipeline is not None:
        try:
            for row in pipeline["operations"]:
                DraftStep15.model_validate(row, strict=True)
            if pipeline.get("origin") is not None:
                DraftSource15.model_validate(pipeline["origin"], strict=True)
        except ValueError:
            raise ValueError("This draft uses Studio fields. Use the regular export to keep it intact.") from None
    # The original application accepted only these executable headers. Check
    # the first bytes of an already verified entry, never execute the contents.
    supported = {b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe"}
    for entry in project["binaries"]:
        prefix = base64.b64decode(entry["data"][:8], validate=True)
        if not (prefix.startswith((b"\x7fELF", b"MZ")) or prefix[:4] in supported):
            raise ValueError("File format not supported by 1.5. Use the regular Studio export.")
    return project


def export_project(store, project_id, *, for_15=False):
    project, notes, saved = store.project_snapshot(project_id)
    validate_transfer(project["layout"])
    entries = project["binaries"]
    if len(entries) > FILE_COUNT or sum(item["size"] for item in entries) > LIMIT:
        raise ValueError("Project exceeds the portable file count or total size limit")
    pipeline = SavedPipeline.model_validate_json(saved) if saved else None
    # 1.5/v2 transfers intentionally omit database IDs on file records. Only the
    # byte editor has a local ID to disambiguate identical file records. Carry
    # its position in this ordered array so a copy opens the same annotations.
    origin = pipeline.origin if pipeline else None
    if origin and origin.get("kind") == "bytes" and origin.get("binary_id"):
        indices = [i for i, entry in enumerate(entries)
                   if entry["sha256"] == origin.get("binary_sha256")]
        if len(indices) > 1:
            for i in indices:
                if entries[i]["id"] == origin["binary_id"]:
                    origin["rmxFileIndexV1"] = i
                    break
    files = []
    remaining = LIMIT
    for entry in entries:
        raw = notes[entry["id"]]
        if len({note_address(n["address"]) for n in raw}) != len(raw):
            raise AmbiguousNote("В файле несколько заметок с одним адресом. "
                                "Сохраните полный манифест 1.5 с обеими записями.")
        path = store.path(entry["id"])
        if not path.is_file() or path.stat().st_size != entry["size"]:
            raise ValueError("A stored file is missing or its size changed")
        with path.open("rb") as content:
            data = content.read(remaining + 1)
        remaining = _check_file(data, entry["sha256"], remaining)
        files.append(PortableBinary(name=entry["name"], sha256=entry["sha256"],
                                    data=base64.b64encode(data).decode("ascii"),
                                    annotations=_notes(notes[entry["id"]])))
    document = PortableProject(format=CURRENT, name=project["name"], layout=project["layout"],
                               binaries=files, pipeline=pipeline)
    result = document.model_dump(mode="json")
    return _for_library15(result) if for_15 else result


def unpack_project(project):
    """Decode a validated transfer without creating records or starting analysis."""
    doc = PortableProject.model_validate(project)
    validate_transfer(doc.layout)
    remaining = LIMIT
    files = []
    for item in doc.binaries:
        if len({note_address(n.address) for n in item.annotations}) != len(item.annotations):
            raise ValueError("В документе несколько заметок с одним адресом. Проект не импортирован.")
        if len(item.data) > 4 * ((remaining + 2) // 3):
            raise ValueError("Project exceeds the portable size limit")
        try:
            data = base64.b64decode(item.data, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError("Invalid base64 file data") from error
        remaining = _check_file(data, item.sha256, remaining)
        files.append((item.name, data, item.annotations))
    return doc, files


def import_project(store, project):
    """Validate all fields and all file contents before creating any records."""
    doc, files = unpack_project(project)
    return store.restore_project(doc.name, doc.layout, files, doc.pipeline)

