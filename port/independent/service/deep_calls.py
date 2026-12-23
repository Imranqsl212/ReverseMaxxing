# SPDX-License-Identifier: MIT
"""Imported call sites in committed ELF frames, independent of the engine graph."""
from __future__ import annotations

import json
import re

from . import deep_catalog as catalog, deep_engine_ranges as reader
from .deep_index import dump, hexadecimal, pack_cursor, unpack_cursor
from .deep_store import member, project

PROFILE = reader.IMPORT_PROFILE
FOREIGN_PROFILE = "A saved range index uses another decoder profile. Its calls are excluded."
TABLES = """
CREATE TABLE IF NOT EXISTS api_state(
    rid INTEGER PRIMARY KEY REFERENCES range_state(rid), status TEXT NOT NULL, stubs INTEGER NOT NULL,
    omitted INTEGER NOT NULL, reason TEXT NOT NULL, digest TEXT NOT NULL,
    sites INTEGER NOT NULL DEFAULT 0, clipped INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS api_stubs(
    rid INTEGER NOT NULL REFERENCES api_state(rid), thunk TEXT NOT NULL, symbol TEXT NOT NULL,
    library TEXT NOT NULL, version TEXT NOT NULL, proof TEXT NOT NULL,
    PRIMARY KEY(rid,thunk)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS api_sites(
    siteid INTEGER PRIMARY KEY, rid INTEGER NOT NULL, seq INTEGER NOT NULL, site TEXT NOT NULL,
    address TEXT NOT NULL, thunk TEXT NOT NULL, bytes TEXT NOT NULL, text TEXT NOT NULL, origin TEXT NOT NULL,
    FOREIGN KEY(rid,seq) REFERENCES range_rows(rid,seq),
    FOREIGN KEY(rid,thunk) REFERENCES api_stubs(rid,thunk),
    UNIQUE(rid,seq,site)
);
CREATE INDEX IF NOT EXISTS api_scan ON api_sites(rid,siteid);
CREATE INDEX IF NOT EXISTS api_symbol ON api_sites(rid,thunk,siteid);
"""


def begin(db, rid, info):
    if info["profile"] != PROFILE:
        return
    meta = info["plt"]
    if meta["status"] not in ("available", "partial", "unavailable"):
        raise ValueError("Unexpected import status.")
    db.execute("""INSERT OR IGNORE INTO api_state(rid,status,stubs,omitted,reason,digest)
                  VALUES(?,?,?,?,?,?)""", (rid, meta["status"], meta["stubs"], meta["omitted"],
                                           meta["reason"], meta["digest"]))
    if db.execute("SELECT digest FROM api_state WHERE rid=?", (rid,)).fetchone()[0] != meta["digest"]:
        raise ValueError("The import stub inventory changed.")


def _checked_stub(db, state, stub):
    rid = state["rid"]
    for name in ("slot", "thunk", "relocation"):
        if stub[name] != hexadecimal(stub[name]):
            raise ValueError("Unexpected import offset.")
    proof = dump(stub)
    if len(proof.encode()) > 16384:
        raise ValueError("The import record is too large.")
    thunk = stub["thunk"]
    old = db.execute("SELECT proof FROM api_stubs WHERE rid=? AND thunk=?", (rid,thunk)).fetchone()
    if old is not None:
        if old[0] != proof:
            raise ValueError("One stub cannot refer to conflicting import records.")
        return
    decl = db.execute("""SELECT library,version FROM catalog_symbols
                     WHERE cid=? AND kind='imports' AND symbol=? AND origin='ELF .dynsym' LIMIT 2""",
                      (state["cid"],stub["symbol"])).fetchall()
    if len(decl) != 1 or tuple(decl[0]) != (stub["library"],stub["version"]):
        raise ValueError("The call does not match a unique import declaration.")
    db.execute("INSERT INTO api_stubs VALUES(?,?,?,?,?,?)",
               (rid,thunk,stub["symbol"],stub["library"],stub["version"],proof))


def commit(db, state, batch, starts):
    """Atomically accept import sites alongside the source rows and their direct edges."""
    if state["profile"] != PROFILE:
        return
    sites, clipped = batch["imports"], batch["imports_omitted"]
    if len(sites) > 512 or type(clipped) is not int or clipped < 0:
        raise ValueError("Unexpected import page size.")
    if not sites and not clipped:
        return
    rid = state["rid"]
    meta = db.execute("SELECT metadata FROM catalog_state WHERE cid=?", (state["cid"],)).fetchone()
    base = int(json.loads(meta[0])["imagebase"], 16)
    prepared, rows = {}, []
    wide = state["snapshot"].startswith((reader.WIDE_PREFIX, reader.STREAM_PREFIX))
    sizes = {row["seq"]: row.get("size") for row in batch["items"]} if wide else {}
    for item in sites:
        seq = item["source_seq"]
        site, stub = hexadecimal(item["site"]), item["stub"]
        thunk = hexadecimal(stub["thunk"])
        instruction = bytes.fromhex(item["bytes"])
        at = int(site,16)
        length = min(sizes.get(seq) or 0, reader._WIDE_BYTES) if wide else reader._MAX_BYTES
        start = int(item["source"], 16)
        if (not batch["first"] <= seq <= batch["last"] or starts.get(seq) != item["source"]
                or not start <= at <= start + length - 5
                or int(hexadecimal(item["address"]),16) != base + at
                or len(instruction) != 5 or instruction[0] != 0xe8
                or at + 5 + int.from_bytes(instruction[1:], "little", signed=True) != int(thunk,16)):
            raise ValueError("The imported call does not match its recorded instruction.")
        if thunk not in prepared:
            _checked_stub(db, state, stub)
            prepared[thunk] = stub
        elif prepared[thunk] != stub:
            raise ValueError("Conflicting stubs within one page.")
        rows.append((rid,seq,site,item["address"],thunk,item["bytes"],item["text"],item["origin"]))
    db.executemany("""INSERT INTO api_sites(rid,seq,site,address,thunk,bytes,text,origin)
                      VALUES(?,?,?,?,?,?,?,?)""", rows)
    db.execute("UPDATE api_state SET sites=sites+?,clipped=clipped+? WHERE rid=?", (len(rows),clipped,rid))


def _evidence(db, pid, mid, stub):
    # A shared image may have different candidate suppliers in every project.
    links = catalog.providers(db, pid, mid, stub["symbol"], stub["library"], stub["version"])
    fields = ("mid", "rva", "library", "version", "symbol", "origin", "known_function")
    candidates = [{key: item[key] for key in fields} for item in links["candidates"][:3]]
    return dict(stub, status=links["status"], reason=links["reason"], target_mid=links["target_mid"],
                target_rva=links["target_rva"], candidates=candidates,
                target_known=bool(links["target_mid"] and candidates and candidates[0]["known_function"]),
                truncated=bool(links["truncated"] or len(links["candidates"]) > len(candidates)))


def _scope(db, pid, module):
    project(db, pid)
    if module is not None:
        member(db, pid, module)
    rows = db.execute("""SELECT s.mid,s.name,m.sha256,m.format,m.architecture,c.cid,c.status AS catalog,
            r.rid,r.status AS state,a.sites,a.status,a.omitted,a.clipped,a.reason,
            old.rid AS legacy, EXISTS(SELECT 1 FROM range_state alt WHERE alt.cid=c.cid) AS has_index
            FROM members s JOIN modules m USING(mid)
            LEFT JOIN catalog_state c ON c.mid=s.mid AND c.profile=?
            LEFT JOIN range_state r ON r.cid=c.cid AND r.profile=?
            LEFT JOIN api_state a USING(rid)
            LEFT JOIN range_state old ON old.cid=c.cid AND old.profile=?
            WHERE s.pid=? AND (? IS NULL OR s.mid=?) ORDER BY r.rid""",
                      (catalog.Catalog.profile, PROFILE, reader.RANGE_PROFILE, pid, module, module))
    processed = total = pending = skipped = clipped = legacy = foreign = 0
    ready = []
    for row in rows:
        total += 1
        if row["legacy"] and row["rid"] is None:
            legacy += 1
        elif row["rid"] is None and row["has_index"]:
            foreign += 1
        elif (row["format"] != "ELF" or row["architecture"] != "x86-64" or row["catalog"] in ("skipped","partial")
              or row["status"] == "unavailable" or row["state"] == "unavailable" or
              row["catalog"] == "ready" and not row["rid"] and not reader.supported(db, pid, row["mid"])):
            skipped += 1
        elif not row["state"] or row["state"] == "running":
            pending += 1
        elif row["state"] == "indexed":
            processed += 1
        if row["sites"]:
            ready.append(row)
        if row["clipped"] or row["omitted"] or row["status"] == "partial" or row["state"] == "partial":
            clipped += 1
    reasons = []
    if pending:
        reasons.append("Background indexing is still in progress.")
    if foreign:
        reasons.append(FOREIGN_PROFILE)
    if legacy:
        reasons.append("A previous direct-call index did not record imported call sites.")
    if skipped:
        reasons.append("Some images have no supported ELF x86-64 import table or frame index.")
    if clipped:
        reasons.append("Some declarations or sites were omitted or could not be verified.")
    if pending:
        status = "pending"
    elif not processed and not ready:
        status = "unavailable"
    elif skipped or clipped or legacy or foreign:
        status = "partial"
    else:
        status = "indexed"
    result = dict(status=status, partial=True, processed=processed, modules=total,
                  reason=reasons[0] if reasons else "", limits=[*reasons,
                  "Only direct calls through verified import stubs in decoded ELF frames are included.",
                  "An export match does not identify the library loaded at runtime."])
    return result, ready


def page(db, pid, q="", module=None, cursor=None, limit=24):
    """Keyset paging in module pass order. Fix site membership at the initial high-water mark."""
    if (type(limit) is not int or not 1 <= limit <= 60 or not isinstance(q, str)
            or len(q) > 256 or any(ord(c) < 32 for c in q)):
        raise ValueError("Use a search term of up to 256 characters and a page size from 1 to 60.")
    query = q.strip().lower()
    context = ("api-calls", PROFILE, pid, module, query)
    clause = "(instr(lower(b.symbol),?) OR instr(lower(b.library),?) OR instr(lower(b.version),?))"
    return _page(db, pid, module, cursor, limit, context, clause if query else "", (query,)*3 if query else ())


def action_page(db, pid, groups, module=None, cursor=None, limit=24):
    """Find candidate call sites by grouped terms, without asserting a semantic match."""
    if (type(limit) is not int or not 1 <= limit <= 24
            or not isinstance(groups,list) or not 1 <= len(groups) <= 3):
        raise ValueError("Choose one to three groups and a page size from 1 to 24.")
    clauses, terms = [], []
    for group in groups:
        if (not isinstance(group,list) or not 1 <= len(group) <= 4
                or not all(isinstance(word,str) and re.fullmatch("[a-z][a-z0-9]{2,23}",word) for word in group)
                or len(set(group)) != len(group)):
            raise ValueError("Choose up to four distinct terms per group.")
        # Only literal fragments of the imported symbol qualify. A matching
        # library name, version, or a different call in the same file cannot
        # complete a group. Terms always travel as bound parameters.
        clauses.append("(" + " OR ".join("instr(lower(b.symbol),?)" for _ in group) + ")")
        terms.extend(group)
    if len(set(map(frozenset,groups))) != len(groups):
        raise ValueError("Use distinct groups of words.")
    context = ("action-calls/1", PROFILE, pid, module, groups)
    result = _page(db, pid, module, cursor, limit, context, " AND ".join(clauses), terms)
    return dict(result, project=pid, module=module, groups=groups, cursor=cursor, selection_only=True)


def _page(db, pid, module, cursor, limit, context, clause, terms):
    result, modules = _scope(db, pid, module)
    if cursor:
        high, rid, after, start, total = unpack_cursor(context, cursor, 5)
    else:
        high = db.execute("SELECT coalesce(max(siteid),0) FROM api_sites").fetchone()[0]
        rid, after, start, total = 0, 0, 1, 0
    # Hundreds of import stubs may represent tens of thousands of sites.
    # Evaluate text once per stub, then visit matching ids in the existing
    # covering index. A blank query still walks the append order directly.
    where = """
        FROM api_stubs b CROSS JOIN api_sites a INDEXED BY api_symbol
        WHERE b.rid=? AND a.rid=b.rid AND a.thunk=b.thunk AND a.siteid<=? AND """ + clause
    fetch = """SELECT x.*,s.proof,
        (SELECT rva FROM catalog_starts WHERE cid=? AND seq=x.seq) AS source
        FROM api_sites x JOIN api_stubs s ON s.rid=x.rid AND s.thunk=x.thunk """
    if clause:
        sql = (fetch + " WHERE x.siteid IN (SELECT a.siteid " + where
               + " AND a.siteid>? ORDER BY a.siteid LIMIT ?) ORDER BY x.siteid")
    else:
        sql = fetch + " WHERE x.rid=? AND x.siteid<=? AND x.siteid>? ORDER BY x.siteid LIMIT ?"
    # Read at most a page of instruction text. Never transfer all sites to count matches.
    matches = []
    for row in modules:
        current = row["rid"]
        args = (current, high, *terms)
        if not cursor:
            total += db.execute("SELECT count(*)" + where, args).fetchone()[0] if clause else row["sites"]
        if current < rid or len(matches) > limit:
            continue
        for site in db.execute(sql, (row["cid"], *args, after if current == rid else 0, limit+1-len(matches))):
            matches.append((row,site))
    items, resolved = [], {}
    for row, site in matches[:limit]:
        key = row["rid"],site["thunk"]
        if key not in resolved:
            resolved[key] = _evidence(db, pid, row["mid"], json.loads(site["proof"]))
        data = {k: site[k] for k in ("source","site","address","bytes","text","origin")}
        data["import"] = resolved[key]
        items.append(dict(data, module=row["mid"], module_name=row["name"], digest=row["sha256"]))
    current = pack_cursor(context,high,rid,after,start,total)
    following = None
    if len(matches) > limit:
        row,site = matches[limit-1]
        following = pack_cursor(context,high,row["rid"],site["siteid"],start+limit,total)
    return dict(result, items=items, total=total, next=following, start=start, start_cursor=current)
