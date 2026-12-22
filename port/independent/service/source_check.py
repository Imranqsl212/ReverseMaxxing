# SPDX-License-Identifier: MIT
"""Check a small set of quoted rows against the current, local file and its saved analysis."""
import hashlib
from collections import Counter
from typing import Literal

from pydantic import Field, StrictInt, StrictBool

from .copilot import _label, _listing, _mapped_tokens, _short_row, origin
from .models import Model
from .program import MAP_KEY, SRC_KEY
from .study_sheet import handout, sample_source

ADDRESS = r"^0x(?:0|[1-9a-f][0-9a-f]{0,15})$"
DIGEST = r"^[a-f0-9]{64}$"


class Reference(Model):
    kind: Literal["source","asm","function","index","excerpt","edge"]
    address: str = Field(pattern=ADDRESS)
    name: str | None = Field(None, max_length=160)
    line: StrictInt | None = Field(None, ge=1, le=1_000_000)
    text: str | None = Field(None, max_length=320)
    target: str | None = Field(None, pattern=ADDRESS)
    target_name: str | None = Field(None, max_length=160)
    instruction: str | None = Field(None, pattern=ADDRESS)
    source_line: StrictInt | None = Field(None, ge=1, le=1_000_000)
    offset: StrictInt | None = Field(None, ge=0, le=50_000_000)
    length: StrictInt | None = Field(None, ge=1, le=22000)
    excerpt_sha256: str | None = Field(None, pattern=DIGEST)


class Origin(Model):
    key: str = Field(pattern=DIGEST)
    owner: str | None = Field(pattern=ADDRESS)
    engine: str | None = Field(max_length=160)


class SourceCheck(Model):
    origin: Origin | None = None
    file: str | None = Field(None, pattern=DIGEST)
    items: list[Reference] = Field(min_length=1,max_length=12)
    worksheet: StrictBool = False
    locale: Literal["en","ru"] = "en"


def file_matches(store, bid, expected):
    """Re-read the artifact without starting an analyzer or executing the file."""
    try:
        if store.digest(bid) != expected:
            return False
        path = store.path(bid)
        if path.is_symlink() or not path.is_file() or path.stat().st_size != store.binary(bid)["size"]:
            return False
        with path.open("rb") as src:
            return hashlib.file_digest(src, "sha256").hexdigest() == expected
    except (ValueError, OSError, KeyError):
        return False


def lesson_source(store, bid):
    """Return original classroom code only for an exact, still-present sample."""
    item = store.binary(bid)
    if not 0 < item.get("size", 0) <= 2_000_000:
        return None
    digest = item["sha256"]
    lesson = sample_source(digest, True)
    if lesson is None or not file_matches(store, bid, digest):
        return None
    _, filename, code, _ = lesson
    return {"file": filename, "text": code, "sha256": digest}


def check(store, bid, spec, function_schema):
    digest = store.digest(bid)
    if spec.origin:
        owner = spec.origin.owner
        schema = function_schema if owner else [MAP_KEY, SRC_KEY]
        if (not spec.file or not spec.origin.engine
                or origin(store.binary(bid), schema, owner) != spec.origin.model_dump()
                or (owner and any(item.address != owner or item.kind not in ("source","asm","function")
                                  for item in spec.items))):
            return {"bound":False, "file_matches":False, "matches":[False]*len(spec.items)}
    if (spec.file and spec.file != digest) or not file_matches(store,bid,digest):
        return {"bound":False, "file_matches":False, "matches":[False]*len(spec.items)}
    graph = {}
    if any(item.kind in ("edge","index","excerpt") for item in spec.items):
        rows = (store.cached(digest, MAP_KEY) or {}).get("nodes", [])
        counts = Counter(n["address"] for n in rows)
        graph = {n["address"]:n for n in rows if counts[n["address"]] == 1}
    cards, excerpts = {}, {}

    def match(item):
        key = item.address
        if item.kind in ("edge","index","excerpt"):
            node = graph.get(key)
            if not node or _label(node["name"]) != item.name:
                return False
            if item.kind == "edge":
                target = graph.get(item.target)
                return bool(target and item.target in node.get("calls", []) and
                            _label(target["name"]) == item.target_name)
            if item.kind == "index":
                return True
        if key not in cards:
            cards[key] = store.cached(digest, f"function:{function_schema}:{key}") or {}
        card = cards[key]
        # A selected-function quote belongs to this version of the card. An
        # independent program excerpt can have the same text after it expires.
        if spec.origin and spec.origin.owner and not card:
            return False
        if not isinstance(card, dict) or (card and card.get("address") != key):
            return False
        if item.kind == "function":
            return bool(card and item.name and _label(card.get("name")) == item.name)
        if item.kind == "asm":
            if not isinstance(card.get("instructions"), list):
                return False
            listing = _listing(card["instructions"])
            if not (_short_row(item.text) and listing.get(item.instruction) == item.text):
                return False
            if not item.source_line:
                return True
            if not isinstance(card.get("pseudocode"), str) or not isinstance(card.get("line_map"), list):
                return False
            lines = card["pseudocode"].replace("\r\n","\n").split("\n")
            return item.instruction in _mapped_tokens(card,lines,listing).get(item.source_line,{}).values()
        if not card:
            if key not in excerpts:
                excerpts[key] = store.cached(digest, SRC_KEY + key) or {}
            source = excerpts[key]
            if not isinstance(source, dict) or source.get("address") != key:
                return False
            code = source.get("code","")
        else:
            code = card.get("pseudocode","")
        if not isinstance(code, str):
            return False
        if item.kind == "excerpt":
            if item.offset is None or not item.length or not item.excerpt_sha256:
                return False
            sample = code[item.offset:item.offset + item.length]
            return len(sample) == item.length and hashlib.sha256(sample.encode()).hexdigest() == item.excerpt_sha256
        rows = code.replace("\r\n","\n").split("\n")
        return bool(item.line and item.line <= len(rows) and _short_row(item.text)
                    and rows[item.line-1] == item.text)

    matches = [match(item) for item in spec.items]
    result = {"bound":bool(spec.file), "file_matches":True, "matches":matches}
    if spec.worksheet and result["bound"] and all(matches):
        result["worksheet"] = handout(digest, spec.items, spec.locale)
    return result
