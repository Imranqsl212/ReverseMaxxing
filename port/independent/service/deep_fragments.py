# SPDX-License-Identifier: MIT
"""Optional isolated rendering of a paused ELF frame.

Only a locally verified preview can supply the bytes, never the REST caller.
A different address space, incomplete control flow and absent data make this
strictly weaker than a module read. Keep it outside bodies, counts and links.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re

from . import deep_addresses, deep_catalog, deep_inputs
from .deep_index import dump, hexadecimal, identity, stamp

TABLES = """
CREATE TABLE IF NOT EXISTS fragments(
    recipe TEXT NOT NULL, mid TEXT NOT NULL REFERENCES modules(mid), rva TEXT NOT NULL,
    fingerprint TEXT NOT NULL, checksum TEXT NOT NULL, rendering BLOB NOT NULL, saved TEXT NOT NULL,
    PRIMARY KEY(recipe,mid,rva)
) WITHOUT ROWID;
"""
RECIPE = "elf64-checked-frame/1"
_MAX_BYTES = 2 << 20
_MAX_RECORDS = 64
_MAX_TOTAL = 32 << 20


class Busy(RuntimeError):
    """A full analysis or another view owns the worker."""


def _check(value):
    if not value:
        raise ValueError("This frame could not be verified against the selected instructions.")


def _source(store, db, pid, mid):
    row = deep_catalog._member(db, pid, mid)
    if (row["project_status"] != "paused" or
            db.execute("SELECT 1 FROM projects WHERE status IN ('running','queued') LIMIT 1").fetchone()):
        raise Busy("Pause the active analysis before requesting a fragment.")
    _check(row["format"] == "ELF" and row["architecture"] == "x86-64")
    _check(row["profile"] in (store.profile, store.compact_profile))
    path = store.blob(row)
    info = path.lstat()
    # Detect a replacement between digest verification and the cache transaction.
    return row["sha256"], row["profile"], info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _inspect(store, pid, mid):
    with store.db() as db:
        db.execute("BEGIN")
        return _source(store, db, pid, mid)


def snapshot(preview, mid, rva, digest):
    """Reduce the trusted preview to address-bound bytes for the private worker."""
    _check(preview.get("module") == mid and preview.get("rva") == rva and preview.get("digest") == digest)
    _check(preview.get("fragmentable") is True and preview.get("unwind") is True and
           preview.get("status") == "preview" and preview.get("partial") is True)
    _check(preview["fingerprint"] == deep_addresses.fingerprint(preview))
    extent = preview["extent"]
    size = extent["size"]
    _check(extent["rva"] == rva and type(size) is int and 0 < size <= 16384)
    base, start = int(preview["imagebase"], 16), int(preview["address"], 16)
    _check(0 <= base <= start < start+size <= 1 << 64 and base+int(rva, 16) == start)
    _check(int(extent["end"], 16) + base == start+size)
    listing = preview["instructions"]
    _check(0 < len(listing) <= 2048 and listing[0]["address"] == hex(start))
    expected, count, gaps = start, 0, 0
    rows = []
    for item in listing:
        address, raw = int(item["address"], 16), item["bytes"]
        _check(re.fullmatch(r"[0-9a-f]{2}( [0-9a-f]{2}){0,14}", raw))
        _check(expected <= address and address == int(item["rva"], 16) + base)
        gaps += expected < address
        length = len(bytes.fromhex(raw))
        expected, count = address + length, count + length
        rows.append(dict(address=hex(address), bytes=raw))
    _check(expected <= start+size and gaps < 256 and count == extent["decoded_bytes"])
    return dict(rva=rva, address=hex(start), imagebase=hex(base), instructions=rows)


def _rendered(row, packet):
    _check(isinstance(row, dict) and row.get("status") in ("ok", "partial") and not row.get("listing_clipped"))
    _check(all(row.get(k) == packet[k] for k in ("rva", "address", "imagebase")))
    text, listing = row.get("pseudocode"), row.get("instructions")
    _check(isinstance(text, str) and text.strip() and len(text) <= 100000)
    _check(isinstance(row.get("line_map"), list) and isinstance(listing, list) and
           len(listing) == len(packet["instructions"]))
    for a, b in zip(listing, packet["instructions"]):
        _check(isinstance(a, dict) and isinstance(a.get("text"), str) and
               a.get("address") == b["address"] and a.get("bytes") == b["bytes"])
    limits = row.get("evidence_limits", [])
    _check(isinstance(limits, list) and all(isinstance(s, str) for s in limits))
    keep = ("rva", "address", "imagebase", "pseudocode", "instructions", "line_map", "evidence_limits",
            "skipped_lines", "clipped", "listing_clipped")
    body = {k: row[k] for k in keep if k in row}
    return dict(body, status="partial", reason="unwind-fragment",
                incomplete=bool(row.get("incomplete", row["status"] == "partial") or row.get("clipped")))


def _lookup(store, pid, mid, rva, source, recipe, fingerprint, packet):
    with store.db() as db:
        db.execute("BEGIN")
        _check(_source(store, db, pid, mid) == source)
        row = db.execute("""SELECT rendering,checksum FROM fragments
            WHERE recipe=? AND mid=? AND rva=? AND fingerprint=? AND length(rendering)<=?""",
                         (recipe, mid, rva, fingerprint, _MAX_BYTES)).fetchone()
    if row and isinstance(row[0], bytes) and hashlib.sha256(row[0]).hexdigest() == row[1]:
        try:
            return _rendered(json.loads(row[0]), packet)
        except (TypeError, ValueError, KeyError, RecursionError):
            pass
    return None


def _save(store, pid, mid, rva, source, recipe, fingerprint, body):
    raw = dump(body).encode()
    _check(len(raw) <= _MAX_BYTES)
    deep_inputs.space(store.root, len(raw)*3 + (8 << 20))
    with store.db(True) as db:
        _check(_source(store, db, pid, mid) == source)
        # Bound this disposable cache alone. Never remove a note, body or job.
        db.execute("INSERT OR REPLACE INTO fragments VALUES(?,?,?,?,?,?,?)",
                   (recipe, mid, rva, fingerprint, hashlib.sha256(raw).hexdigest(), raw, stamp()))
        total = 0
        saved = db.execute("""SELECT recipe,mid,rva,length(rendering) FROM fragments
            ORDER BY (recipe=? AND mid=? AND rva=?) DESC,saved DESC,mid,rva,recipe""", (recipe, mid, rva)).fetchall()
        for n, row in enumerate(saved):
            total += row[3]
            if n >= _MAX_RECORDS or total > _MAX_TOTAL:
                db.execute("DELETE FROM fragments WHERE recipe=? AND mid=? AND rva=?", tuple(row[:3]))


async def read(store, pid, mid, rva, worker):
    """Read-only with respect to project progress. Recheck the object even on a warm hit."""
    rva = hexadecimal(rva)
    source = await asyncio.to_thread(_inspect, store, pid, mid)
    image = await deep_catalog.preview(store, pid, mid, rva, unwind=True)
    data = snapshot(image, mid, rva, source[0])
    key = identity(RECIPE, source[1], "x86:LE:64:default", "gcc")
    fingerprint = image["fingerprint"]
    scope = (store, pid, mid, rva, source, key, fingerprint)
    body = await asyncio.to_thread(_lookup, *scope, data)
    cached = body is not None
    if not cached:
        body = _rendered(await worker(data), data)
        await asyncio.to_thread(_save, *scope, body)
    limits = ["frame-only", "no-context"]
    if not image["extent"]["complete"]:
        limits.append("unmapped-gaps")
    if body["incomplete"]:
        limits.append("partial-decompile")
    if image["edges"]:
        limits.append("unresolved-targets")
    return dict(module=mid, digest=source[0], rva=rva, address=data["address"], fingerprint=fingerprint,
                status="partial", partial=True, source="unwind-fragment", limits=limits, cached=cached, body=body)
