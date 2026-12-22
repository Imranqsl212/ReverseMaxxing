# SPDX-License-Identifier: MIT
"""Project-local review notebook. Never included in a legacy project export."""
from hashlib import file_digest
import json
import os
from pathlib import Path
import re
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import Field, StrictBool, model_serializer, model_validator

from .models import Model

ID = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Decision = Literal["confirmed", "disputed", "unresolved"]
Positive = Annotated[int, Field(strict=True, ge=1, le=2**53-1)]
Coord = Annotated[int, Field(ge=0, le=2**31-1)]
Short = Annotated[str, Field(max_length=500)]
Line = Annotated[int, Field(strict=True, ge=0, le=100_000)]


def engine_id():
    root = os.getenv("GHIDRA_INSTALL_DIR")
    if not root:
        return "Ghidra 12.1.4"  # Pinned kit in the isolated service tests.
    try:
        props = (Path(root) / "Ghidra/application.properties").read_text(encoding="utf-8")
        match = re.search(r"(?m)^application.version=([\w.-]{1,64})$", props)
        return "Ghidra " + match[1] if match else ""
    except (OSError, UnicodeError):
        return ""


def artifact_state(store, project_id, binary_id):
    item = store.binary(binary_id)
    if item["project_id"] != project_id:
        raise KeyError("Binary")
    version = (item.get("metadata") or {}).get("analysis_engine") or ""
    result = {"sha256": item["sha256"], "engine": version}
    try:
        path = store.path(binary_id)
        if not path.is_file():
            return dict(result, state="missing")
        with path.open("rb") as f:
            if os.fstat(f.fileno()).st_size != item["size"] or file_digest(f, "sha256").hexdigest() != item["sha256"]:
                return dict(result, state="stale")
    except (OSError, ValueError):
        return dict(result, state="missing")
    if not version or item["status"] != "ready":
        return dict(result, state="unknown")
    return dict(result, state="ok" if version == engine_id() else "stale")


class Ref(Model):
    sha256: Digest
    engine: str = Field(max_length=128)
    rva: str | None = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    size: int | None = Field(ge=0, le=2**53-1)
    digest: Digest | None
    state: Literal["indexed", "missing", "ambiguous", "stale", "partial"]


class Example(Model):
    origin: Literal["user", "fixture", "prediction"]
    input: Short
    a: Short
    b: Short


class Review(Model):
    format: Literal["rmx-evidence-v1"]
    id: ID
    revision: Positive
    group: Literal["sections", "functions", "imports", "exports"]
    item: str = Field(min_length=1, max_length=512)
    segment: str = Field(max_length=128)
    refs: tuple[Ref, Ref]
    observation: str = Field(max_length=2000)
    interpretation: str = Field(max_length=6000)
    decision: Decision
    example: Example | None


class Feedback(Model):
    format: Literal["rmx-feedback-v1"]
    id: ID
    reviewId: ID
    revision: Positive
    hashes: tuple[Digest, Digest]
    decision: Decision
    text: str = Field(min_length=1, max_length=4000)


class Anchor(Model):
    """Exact citation within one local engine view. No source text is stored."""
    pane: Literal["Source", "ASM"]
    line: int = Field(strict=True, ge=1, le=100_000)
    instruction: str | None = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    view: Digest

    @model_validator(mode="after")
    def location(self):
        if (self.pane == "ASM") != (self.instruction is not None):
            raise ValueError("A listing citation needs an instruction address")
        if self.pane == "ASM" and self.line > 4096:
            raise ValueError("Instruction outside the listing")
        return self


class Card(Model):
    review: Review
    files: tuple[str, str]
    pane: Literal["Source", "ASM", "Map", "Notes", "Info"]
    zoom: int = Field(ge=10, le=26)
    scroll: tuple[Coord, Coord]
    feedback: list[Feedback] = Field(max_length=128)
    addresses: tuple[str, str] = ("", "")
    lines: tuple[Line, Line] = (0, 0)
    manual: tuple[StrictBool, StrictBool] = (False, False)
    anchors: tuple[Anchor | None, Anchor | None] = (None, None)

    @model_serializer(mode="wrap")
    def compact(self, handler):
        # Preserve the old representation until a new feature is used.
        result = handler(self)
        for key in ("lines", "manual", "anchors"):
            if not any(getattr(self, key)):
                result.pop(key, None)
        return result

    @model_validator(mode="after")
    def scope(self):
        if self.files[0] == self.files[1] or not all(re.fullmatch(r"[\w-]{1,160}", x) for x in self.files):
            raise ValueError("Expected two distinct files")
        if any(x and not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", x) for x in self.addresses):
            raise ValueError("Invalid location")
        for i, ref in enumerate(self.review.refs):
            if self.anchors[i] or self.manual[i] or self.lines[i]:
                if (self.review.group != "functions" or ref.state != "indexed"
                        or not ref.engine.strip() or not ref.rva):
                    raise ValueError("Expected an indexed function for this location")
        if len({f.model_dump_json() for f in self.feedback}) != len(self.feedback):
            raise ValueError("Duplicate feedback")
        hashes = tuple(ref.sha256 for ref in self.review.refs)
        if any(f.reviewId != self.review.id or f.hashes != hashes or f.revision > self.review.revision
               or not f.text.strip() for f in self.feedback):
            raise ValueError("Feedback does not match review")
        return self


class Notebook(Model):
    revision: int = Field(strict=True, ge=0, le=2**53-2)
    cards: list[Card] = Field(max_length=128)
    tabs: list[ID] = Field(max_length=2)
    pins: list[ID] = Field(max_length=2)
    active: ID | None

    @model_validator(mode="after")
    def locations(self):
        ids = {c.review.id for c in self.cards}
        if len(ids) != len(self.cards) or not ids.issuperset(self.tabs + self.pins):
            raise ValueError("Unknown review")
        if self.active and self.active not in self.tabs:
            raise ValueError("Unknown tab")
        return self


def read(store, pid):
    with store.db() as db:
        row = db.execute("""SELECT r.payload FROM projects p
                            LEFT JOIN review_notebooks r ON r.project_id=p.id WHERE p.id=?""", (pid,)).fetchone()
    if not row:
        raise KeyError("Project")
    return Notebook.model_validate_json(row[0]) if row[0] else Notebook(
        revision=0, cards=[], tabs=[], pins=[], active=None)


def _same_evidence(previous, current):
    return previous.get("manual") == current.get("manual") and all(
        previous["review"][key] == current["review"][key]
        for key in ("item", "segment", "group", "refs"))


def save(store, pid, book):
    saved = book.model_copy(update={"revision": book.revision + 1})
    payload = saved.model_dump_json()
    if len(payload.encode()) > 4 * 1024 * 1024:
        raise ValueError("Review notebook exceeds 4 MiB")
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM projects WHERE id=?", (pid,)).fetchone():
            raise KeyError("Project")
        row = db.execute("SELECT payload FROM review_notebooks WHERE project_id=?", (pid,)).fetchone()
        previous = json.loads(row[0]) if row else {"revision": 0, "cards": []}
        if previous["revision"] != book.revision:
            raise HTTPException(409, "Newer local reviews exist")
        files = dict(db.execute("SELECT id,sha256 FROM binaries WHERE project_id=?", (pid,)))
        old = {c["review"]["id"]: c for c in previous["cards"]}
        for card in book.cards:
            prior = old.pop(card.review.id, None)
            current = card.model_dump(mode="json")
            for i, (bid, ref) in enumerate(zip(card.files, card.review.refs)):
                if files.get(bid) == ref.sha256:
                    continue
                if prior and prior["files"][i] == bid and prior["review"]["refs"][i]["sha256"] == ref.sha256:
                    continue
                # Keep both explanations after a conflict even if the record
                # disappeared. Only an unresolved copy of an already stored
                # pair in this project can inherit the missing reference.
                if (not prior and bid not in files and not card.feedback
                        and card.review.decision == "unresolved" and any(
                            source["files"] == current["files"] and _same_evidence(source, current)
                            for source in previous["cards"])):
                    continue
                raise ValueError("File does not belong to this review")
            if prior:
                original = prior["review"]
                updated = current["review"]
                if not _same_evidence(prior, current):
                    raise ValueError("Create a new review to change evidence")
                changed = original != updated or prior.get("anchors") != current.get("anchors")
                if changed and original["revision"] >= card.review.revision:
                    raise ValueError("Review revision must advance")
                if any(x not in current["feedback"] for x in prior["feedback"]):
                    raise ValueError("Existing feedback must be retained")
        if old:
            raise ValueError("Existing reviews must be retained")
        db.execute("""INSERT INTO review_notebooks(project_id,payload) VALUES (?,?)
                      ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload""", (pid, payload))
    return {"revision": saved.revision}
