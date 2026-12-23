# SPDX-License-Identifier: MIT
"""Persist the initial loader catalog independently of the analysis index.

A module can be shared by several builds. A catalog's transaction cursor
belongs to its immutable module and parser profile, while a reader's page
cursor is also bound to the project and the last visible committed row.
Candidate observations never enter the engine's functions or coverage tables.
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import time

from . import deep_inputs as intake
from .deep_engine_symbols import Catalog
from .deep_index import dump, hexadecimal, pack_cursor, stamp, unpack_cursor


TABLES = """
CREATE TABLE IF NOT EXISTS catalog_state(
    cid INTEGER PRIMARY KEY, mid TEXT NOT NULL REFERENCES modules(mid), profile TEXT NOT NULL,
    status TEXT NOT NULL, phase TEXT NOT NULL, cursor TEXT, snapshot TEXT NOT NULL,
    metadata TEXT NOT NULL, indexed TEXT NOT NULL, updated INTEGER NOT NULL,
    UNIQUE(mid,profile)
);
CREATE TABLE IF NOT EXISTS catalog_starts(
    cid INTEGER NOT NULL REFERENCES catalog_state(cid), seq INTEGER NOT NULL,
    rva TEXT NOT NULL, name TEXT NOT NULL, extent INTEGER, origins TEXT NOT NULL,
    PRIMARY KEY(cid,seq)
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS catalog_rva ON catalog_starts(cid,rva);
CREATE TABLE IF NOT EXISTS catalog_symbols(
    cid INTEGER NOT NULL REFERENCES catalog_state(cid), kind TEXT NOT NULL, seq INTEGER NOT NULL,
    symbol TEXT NOT NULL, library TEXT NOT NULL, version TEXT NOT NULL, ordinal INTEGER,
    rva TEXT, origin TEXT NOT NULL, PRIMARY KEY(cid,kind,seq)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS catalog_name ON catalog_symbols(kind,symbol,cid);
CREATE INDEX IF NOT EXISTS catalog_ordinal ON catalog_symbols(kind,ordinal,cid) WHERE ordinal IS NOT NULL;
CREATE TABLE IF NOT EXISTS catalog_dependencies(
    cid INTEGER NOT NULL REFERENCES catalog_state(cid), seq INTEGER NOT NULL,
    library TEXT NOT NULL, details TEXT NOT NULL, PRIMARY KEY(cid,seq), UNIQUE(cid,library)
) WITHOUT ROWID;
"""

_KINDS = ("dependencies", "imports", "exports", "starts")
_ZERO = dict.fromkeys(_KINDS, 0)
_BATCH = 512


def _member(db, pid, mid):
    row = db.execute("""SELECT m.*,s.name,p.status AS project_status FROM members s
        JOIN modules m USING(mid) JOIN projects p ON p.id=s.pid WHERE s.pid=? AND s.mid=?""",
                     (pid, mid)).fetchone()
    if row is None:
        raise KeyError("Unknown project module.")
    return row


def _state(db, mid):
    return db.execute("SELECT * FROM catalog_state WHERE mid=? AND profile=?", (mid, Catalog.profile)).fetchone()


def next_module(db, pid):
    """The first missing or interrupted loader catalog in project order."""
    row = db.execute("""SELECT s.mid FROM members s LEFT JOIN catalog_state c
          ON s.mid=c.mid AND c.profile=? WHERE s.pid=? AND (c.status IS NULL OR c.status='queued')
          ORDER BY s.rank,s.mid LIMIT 1""", (Catalog.profile, pid)).fetchone()
    return row["mid"] if row else None


def _pending(module):
    return {"profile": Catalog.profile, "format": module["format"], "architecture": module["architecture"],
            "status": "queued", "partial": True, "reasons": ["catalog-pending"], "counts": dict(_ZERO),
            "indexed": dict(_ZERO), "snapshot": "", "imagebase": None, "executable": [], "dependencies": [],
            "install_name": "", "install_version": "", "timings_ms": {}}


def _summary(module, state):
    if state is None:
        return _pending(module)
    value = json.loads(state["metadata"])
    value.update(status=state["status"], indexed=json.loads(state["indexed"]), phase=state["phase"],
                 updated=state["updated"])
    if state["status"] == "queued":
        value.update(partial=True, reasons=[*value["reasons"], "catalog-pending"])
    return value


def summary(db, pid, mid):
    """Counts describe the parsed input. Indexed counts describe committed pages."""
    return _summary(_member(db, pid, mid), _state(db, mid))


def _public_row(kind, record, base):
    if kind == "dependencies":
        return json.loads(record["details"])
    rva = record["rva"]
    address = hex(base + int(rva, 16)) if rva is not None else None
    if kind == "starts":
        origins = json.loads(record["origins"])
        extent = record["extent"]
        return {"rva": rva, "address": address, "name": record["name"], "status": "candidate",
                "size": None if extent == -1 else extent, "size_conflict": extent == -1,
                "origin": origins[0], "origins": origins}
    location = ("import-slot" if rva else "unavailable") if kind == "imports" else "export"
    return {"rva": rva, "address": address, "address_kind": location, "symbol": record["symbol"],
            "library": record["library"], "version": record["version"], "ordinal": record["ordinal"],
            "origin": record["origin"]}


def page(db, pid, mid, kind, cursor=None, limit=60, start=1, rva=None):
    if (kind not in _KINDS or type(limit) is not int or not 1 <= limit <= 1024
            or type(start) is not int or not 1 <= start < (1 << 63)):
        raise ValueError("Choose a catalog view, first row and a page of 1 to 1024 items.")
    module = _member(db, pid, mid)
    state = _state(db, mid)
    metadata = _summary(module, state)
    metadata.update(module=mid, digest=module["sha256"])
    context = (pid, mid, Catalog.profile, metadata["snapshot"], kind)
    visible = metadata["indexed"][kind]
    if rva is not None:
        if kind != "starts" or cursor is not None or start != 1:
            raise ValueError("Choose either a candidate RVA, a row or a page cursor.")
        exact = hexadecimal(rva)
        row = db.execute("SELECT seq FROM catalog_starts WHERE cid=? AND rva=? AND seq<=?",
                         (state["cid"] if state else None, exact, visible)).fetchone()
        if row is None:
            raise KeyError("Unknown loader start in this module.")
        start = row["seq"]
    end, last = unpack_cursor(context, cursor, 2) if cursor is not None else (visible, min(start - 1, visible))
    if not 0 <= last <= end <= visible:
        raise ValueError("The catalog page is outside this snapshot.")
    first = last + 1
    items = []
    if last < end:
        if kind == "starts":
            statement, params = "SELECT * FROM catalog_starts WHERE cid=?", (state["cid"],)
        elif kind == "dependencies":
            statement, params = "SELECT * FROM catalog_dependencies WHERE cid=?", (state["cid"],)
        else:
            statement = "SELECT * FROM catalog_symbols WHERE cid=? AND kind=?"
            params = (state["cid"], kind)
        rows = db.execute(statement + " AND seq>? AND seq<=? ORDER BY seq LIMIT ?", (*params, last, end, limit))
        base = int(metadata["imagebase"], 16)
        size = 0
        for row in rows:
            if row["seq"] != last + 1:
                raise ValueError("A saved loader page has a missing observation.")
            item = _public_row(kind, row, base)
            items.append(item)
            last = row["seq"]
            size += len(dump(item).encode())
            if size >= 1 << 20:
                break
        if not items:
            raise ValueError("The saved catalog page is unavailable.")
    return {"metadata": metadata, "items": items, "start": first, "total": end,
            "next": pack_cursor(context, end, last) if last < end else None}


# Cross-module preview search uses loader starts only. An ordinary engine
# function, a frame declaration and a call site have different denominators.
_SEARCH_ROWS = 16_384
_SEARCH_MODULES = 256


def early(db, pid):
    """Sum published counters. Do not read symbols, instructions or engine bodies."""
    from . import deep_calls, deep_engine_ranges
    profile = deep_engine_ranges.RANGE_PROFILE
    result = dict(_ZERO, catalogs=0, incomplete=0, frames=0, direct=0, sites=0, limited=0,
                  range_modules=0, import_modules=0, foreign_modules=0, catalog_profile=Catalog.profile,
                  decoder_profile=profile if re.fullmatch(r"deep-ranges/1/Capstone-[\w.+-]{1,32}", profile) else None)
    policies = set()
    for row in db.execute("""SELECT c.indexed,c.status,coalesce(r.processed,l.processed,0) AS frames,
            coalesce(r.snapshot,l.snapshot,'') AS range_snapshot,
            coalesce(r.edges,l.edges,0) AS direct,coalesce(a.sites,0) AS sites,
            coalesce(r.limited,l.limited,0) AS limited,a.status AS imports_status,
            coalesce(r.status,l.status) AS range_status,
            r.rid IS NULL AND l.rid IS NULL AND EXISTS(
                SELECT 1 FROM range_state other WHERE other.cid=c.cid) AS foreign_only
            FROM members s JOIN catalog_state c ON c.mid=s.mid AND c.profile=?
            LEFT JOIN range_state r ON r.cid=c.cid AND r.profile=?
            LEFT JOIN range_state l ON l.cid=c.cid AND l.profile=?
            LEFT JOIN api_state a ON a.rid=r.rid WHERE s.pid=?""",
                          (Catalog.profile, deep_calls.PROFILE, deep_engine_ranges.RANGE_PROFILE, pid)):
        counts = json.loads(row["indexed"])
        for field in _ZERO:
            result[field] += counts[field]
        result["catalogs"] += row["status"] in ("ready", "partial")
        result["incomplete"] += row["status"] != "ready"
        result["foreign_modules"] += row["foreign_only"]
        if row["frames"] or row["range_status"] == "indexed":
            policies.add(next((prefix for prefix in (deep_engine_ranges.STREAM_PREFIX,
                                                     deep_engine_ranges.WIDE_PREFIX)
                               if row["range_snapshot"].startswith(prefix)), ""))
            result["range_modules"] += 1
            result["import_modules"] += row["imports_status"] in ("available", "partial")
        for field in ("frames", "direct", "sites", "limited"):
            result[field] += row[field]
    # A mixed project may span application updates. Only compare initial
    # references between reports made with the same traversal limits.
    if len(policies) > 1:
        result["decoder_profile"] = None
    elif policies and "" not in policies and result["decoder_profile"]:
        result["decoder_profile"] += "/" + policies.pop().rstrip("/")
    return result


def _start_scope(db, pid, module, offset):
    """Bind navigation to the committed start count of *each* immutable image.

    This stream never pulls all start names into memory. An advancing producer
    invalidates the multi-image cursor rather than inserting rows behind it.
    """
    from .deep_store import member, project
    if module is None:
        project(db, pid)
    else:
        member(db, pid, module)
    sql = """SELECT s.mid,s.name,m.architecture,c.cid,c.snapshot,c.indexed
             FROM members s JOIN modules m USING(mid)
             JOIN catalog_state c ON c.mid=s.mid AND c.profile=? WHERE s.pid=?"""
    params = [Catalog.profile, pid]
    if module:
        sql += " AND s.mid=?"
        params.append(module)
    digest = hashlib.sha256()
    total, selected = 0, []
    for row in db.execute(sql + " ORDER BY s.rank,s.mid", params):
        count = json.loads(row["indexed"])["starts"]
        if not count:
            continue
        digest.update(dump([row["mid"], row["cid"], row["snapshot"], count]).encode())
        if total + count > offset and len(selected) < _SEARCH_MODULES:
            selected.append((row, total, count))
        total += count
    return total, selected, digest.hexdigest()


def starts(db, pid, q="", module=None, cursor=None, limit=24, start=1):
    """Return a bounded slice of committed catalog starts in module and sequence order.

    Rows refer to the unfiltered catalog. Both exact RVA probes and ordinal
    jumps use existing indexes. If a name scan ends early, advance its cursor
    even when it found no matches.
    """
    if (type(start) is not int or not 1 <= start < 1 << 63 or type(limit) is not int
            or not 1 <= limit <= 60 or not isinstance(q, str) or len(q) > 128
            or any(not c.isprintable() for c in q) or cursor is not None and start != 1):
        raise ValueError("Choose a start, one line to search and a page of 1 to 60 entries.")
    query = q.strip().casefold()
    exact = hexadecimal(query) if query.startswith(("0x", "-0x")) else None
    scope = ("loader-starts/1", Catalog.profile, pid, module, query)
    if cursor is not None:
        offset, first, second = unpack_cursor(scope, cursor, 3)
    else:
        offset = start - 1
    total, modules, stamp = _start_scope(db, pid, module, offset)
    marker = int(stamp[:15], 16), int(stamp[15:30], 16)
    if cursor is not None and ((first, second) != marker or offset > total):
        raise ValueError("The loader catalog changed. Refresh the results.")
    items = []
    result = dict(snapshot=stamp, items=items, scanned=0, start=offset+1, total=total,
                  start_cursor=pack_cursor(scope, offset, *marker) if offset <= total else None,
                  limited=False, next=None)
    for row, previous, count in modules:
        after = max(offset - previous, 0)
        imagebase = None
        if exact is not None:
            rows = db.execute("""SELECT * FROM catalog_starts
                WHERE cid=? AND rva=? AND seq>? AND seq<=?""", (row["cid"], exact, after, count))
            offset = previous + count
            result["scanned"] += 1
        else:
            maximum = min(count, after + _SEARCH_ROWS - result["scanned"])
            rows = db.execute("""SELECT * FROM catalog_starts
                WHERE cid=? AND seq>? AND seq<=? ORDER BY seq""", (row["cid"], after, maximum))
        for entry in rows:
            seq = entry["seq"]
            if exact is None:
                if previous + seq != offset + 1:
                    raise ValueError("The saved start sequence is incomplete.")
                result["scanned"] += 1
                offset += 1
                if query and query not in entry["name"].casefold():
                    continue
            if imagebase is None:
                metadata, = db.execute("SELECT metadata FROM catalog_state WHERE cid=?", (row["cid"],)).fetchone()
                imagebase = int(json.loads(metadata)["imagebase"], 16)
            item = _public_row("starts", entry, imagebase)
            items.append(dict(item, module=row["mid"], module_name=row["name"], architecture=row["architecture"],
                              row=previous + seq, module_row=seq))
            if len(items) == limit:
                break
        if len(items) == limit or result["scanned"] >= _SEARCH_ROWS:
            break
        if offset < previous + count:
            raise ValueError("The saved start sequence is incomplete.")
    if offset < total:
        result.update(next=pack_cursor(scope, offset, *marker), limited=len(items) < limit)
    return result


def _phase(counts, indexed):
    return next((k for k in _KINDS if indexed[k] < counts[k]), "")


def _outcome(metadata, phase):
    if phase:
        return "queued"
    if not any(metadata["counts"].values()) and metadata["partial"]:
        return "skipped"
    return "partial" if metadata["partial"] else "ready"


def _log(db, pid, mid, stage, outcome, start, *, count=0, cursor=None, following=None, timings=None, reason=""):
    db.execute("""INSERT INTO jobs(pid,mid,stage,stamp,cursor,next,count,outcome,reason,duration,timings)
                  VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
               (pid, mid, stage, stamp(), cursor, following, count, outcome, reason,
                round((time.monotonic() - start) * 1000, 3), dump(timings or {})))


def _initialize(store, pid, mid, metadata, start):
    with store.db(write=True) as db:
        module = _member(db, pid, mid)
        if module["project_status"] != "running":
            return None
        state = _state(db, mid)
        phase = _phase(metadata["counts"], _ZERO)
        if state is None:
            status = _outcome(metadata, phase)
            db.execute("""INSERT INTO catalog_state(mid,profile,status,phase,snapshot,metadata,indexed,updated)
                          VALUES(?,?,?,?,?,?,?,?)""",
                       (mid, Catalog.profile, status, phase, metadata["snapshot"], dump(metadata), dump(_ZERO), stamp()))
        elif state["status"] != "queued":
            return state
        elif state["snapshot"] != metadata["snapshot"]:
            # A different partial parse cannot be appended to pages observed
            # earlier. Preserve every row and make this limitation explicit.
            status = "partial"
            saved = json.loads(state["metadata"])
            saved.update(partial=True, reasons=[*saved["reasons"], "catalog-snapshot-changed"])
            db.execute("UPDATE catalog_state SET status=?,metadata=?,updated=? WHERE cid=?",
                       (status, dump(saved), stamp(), state["cid"]))
        else:
            status = "queued"
        _log(db, pid, mid, "catalog", status, start, timings=metadata["timings_ms"],
             reason=", ".join(metadata["reasons"])[:500])
        return _state(db, mid)


def _write(db, cid, kind, start, items):
    if kind == "starts":
        db.executemany("INSERT INTO catalog_starts VALUES(?,?,?,?,?,?)", (
            (cid, i, hexadecimal(x["rva"]), x["name"], -1 if x["size_conflict"] else x["size"], dump(x["origins"]))
            for i, x in enumerate(items, start + 1)))
    elif kind == "dependencies":
        db.executemany("INSERT INTO catalog_dependencies VALUES(?,?,?,?)", (
            (cid, i, x["library"], dump(x)) for i, x in enumerate(items, start + 1)))
    else:
        db.executemany("INSERT INTO catalog_symbols VALUES(?,?,?,?,?,?,?,?,?)", (
            (cid, kind, i, x["symbol"], x["library"], x["version"], x["ordinal"],
             hexadecimal(x["rva"]) if x["rva"] is not None else None, x["origin"])
            for i, x in enumerate(items, start + 1)))


def _commit(store, pid, mid, job, result, start):
    phase, cursor = job["phase"], job["cursor"]
    items, following = result["items"], result["next"]
    indexed = json.loads(job["indexed"])
    metadata = json.loads(job["metadata"])
    expected = metadata["counts"][phase]
    first = indexed[phase]
    indexed[phase] += len(items)
    if (not items or indexed[phase] > expected or (following is None) != (indexed[phase] == expected)
            or (following is not None and following == cursor)):
        raise ValueError("The loader catalog cursor did not advance consistently.")
    next_phase = _phase(metadata["counts"], indexed)
    status = _outcome(metadata, next_phase)
    with store.db(write=True) as db:
        if _member(db, pid, mid)["project_status"] != "running":
            return None
        state = _state(db, mid)
        if state is None or any(state[k] != job[k] for k in ("cid", "status", "phase", "cursor", "snapshot", "indexed")):
            return None
        _write(db, state["cid"], phase, first, items)
        db.execute("""UPDATE catalog_state SET status=?,phase=?,cursor=?,indexed=?,updated=? WHERE cid=?""",
                   (status, next_phase, following, dump(indexed), stamp(), state["cid"]))
        _log(db, pid, mid, "catalog." + phase, "committed", start, count=len(items),
             cursor=cursor, following=following)
        db.execute("UPDATE projects SET updated=? WHERE id=?", (stamp(), pid))
        return _state(db, mid)


def run(store, pid, job, cancelled=None):
    """Run one module on a background thread. Each page has its own transaction."""
    mid = job["mid"]
    cancelled = cancelled or (lambda: False)
    with store.db() as db:
        module = _member(db, pid, mid)
        if any(module[key] != job[key] for key in ("sha256", "size", "profile")):
            raise ValueError("The loader catalog job belongs to a different module.")
        state = _state(db, mid)
        if state is not None and state["status"] != "queued":
            return _summary(module, state)
        if module["project_status"] != "running":
            return None
    if cancelled():
        return None
    start = time.monotonic()
    intake.space(store.root, min(256 << 20, max(2 << 20, 2 * module["size"])))
    try:
        with Catalog(store.blob(job), module["sha256"], cancelled) as catalog:
            if cancelled():
                return None
            metadata = catalog.summary()
            metadata["architecture"] = module["architecture"]
            state = _initialize(store, pid, mid, metadata, start)
            while state is not None and state["status"] == "queued":
                if cancelled():
                    return None
                start = time.monotonic()
                intake.space(store.root, 4 << 20)
                result = catalog.page(state["phase"], cursor=state["cursor"], limit=_BATCH)
                if cancelled():
                    return None
                state = _commit(store, pid, mid, state, result, start)
            return _summary(module, state) if state is not None else None
    except InterruptedError:
        return None
    except (OSError, ValueError, sqlite3.Error):
        # A failed optional catalog never discards committed rows or marks
        # Ghidra's independent import and function queue as completed.
        if cancelled():
            return None
        metadata = _pending(module)
        metadata["reasons"] = ["catalog-unavailable"]
        state = _initialize(store, pid, mid, metadata, start)
        return _summary(module, state) if state is not None else None


def candidate(db, pid, mid, rva):
    """Find an observed start without adding it to the engine's functions."""
    _member(db, pid, mid)
    state = _state(db, mid)
    if state is None:
        return None
    row = db.execute("SELECT * FROM catalog_starts WHERE cid=? AND rva=?",
                     (state["cid"], hexadecimal(rva))).fetchone()
    if row is None:
        return None
    return _public_row("starts", row, int(json.loads(state["metadata"])["imagebase"], 16))


def providers(db, pid, mid, symbol, library="", version="", ordinal=None):
    """Match loader declarations only, preserving both sides and conflicts.

    A 'linked' result concerns the declared dependency and export. It does
    not prove that a computed call executed or that this module was loaded.
    """
    module = _member(db, pid, mid)
    if (any(not isinstance(v, str) or len(v) > 1024 for v in (symbol, library, version))
            or ordinal is not None and (type(ordinal) is not int or not 0 <= ordinal < 1 << 32)):
        raise ValueError("Invalid import declaration.")
    state = _state(db, mid)
    candidates, conflicts, declarations = [], [], []
    result = {"candidates": candidates, "conflicts": conflicts, "declarations": declarations,
              "truncated": False, "target_mid": None, "target_rva": None}

    def answer(status, reason):
        if status == "linked":
            result.update(target_mid=candidates[0]["mid"], target_rva=candidates[0]["rva"])
        return dict(result, status=status, reason=reason)

    pe = module["format"] == "PE"
    if pe and ordinal is not None and re.fullmatch(r"Ordinal_(0[xX][0-9a-fA-F]+|[0-9]+)", symbol):
        symbol = ""
    if not symbol and ordinal is None:
        return answer("unresolved", "An import name or ordinal is required.")
    if module["format"] == "ELF" and "@" in symbol:
        symbol, declared = symbol.split("@", 1)
        if version and version != declared.lstrip("@"):
            return answer("unresolved", "The requested symbol versions disagree.")
        version = declared.lstrip("@")

    def key(name):
        return name.casefold() if pe else name

    library = library.replace("\\", "/").rsplit("/", 1)[-1]
    where, lookup = ("symbol=?", symbol) if symbol else ("ordinal=?", ordinal)
    if state is not None:
        records = db.execute("""SELECT symbol,library,version,ordinal,origin,rva FROM catalog_symbols
                WHERE kind='imports' AND cid=? AND """ + where + " ORDER BY seq LIMIT 65",
                             (state["cid"], lookup)).fetchall()
        result["truncated"] |= len(records) > 64
        for item in records[:64]:
            if library and item["library"] and key(library) != key(item["library"]):
                continue
            if version and item["version"] and version != item["version"]:
                continue
            if ordinal is not None and item["ordinal"] != ordinal:
                continue
            declarations.append(dict(item))

    lib_names = {key(x["library"]) for x in declarations if x["library"]}
    versions = {x["version"] for x in declarations if x["version"]}
    if not library and len(lib_names) == 1:
        library = next(x["library"] for x in declarations if x["library"])
    if not version and len(versions) == 1:
        version = next(iter(versions))
    linked_input = (bool(declarations) and bool(library)
                    and all(key(x["library"]) == key(library) and x["version"] == version for x in declarations))
    records = db.execute("""SELECT c.mid,c.status,s.name,m.architecture,m.format,
        e.symbol,e.library,e.version,e.ordinal,e.rva,e.origin,f.signature,f.fid
        FROM catalog_symbols e JOIN catalog_state c USING(cid) JOIN members s USING(mid)
        JOIN modules m USING(mid) LEFT JOIN functions f ON f.mid=c.mid AND f.rva=e.rva
        WHERE s.pid=? AND s.mid!=? AND c.profile=? AND e.kind='exports' AND e.""" + where
        + " ORDER BY c.mid,e.seq LIMIT 65", (pid, mid, Catalog.profile, lookup)).fetchall()
    result["truncated"] |= len(records) > 64
    seen = set()
    for item in records[:64]:
        supplier = item["library"] or item["name"]
        row = {k: item[k] for k in ("mid", "symbol", "version", "ordinal", "rva", "origin", "architecture", "format")}
        row.update(library=supplier, library_origin="install-name" if item["library"] else "file-name",
                   known_function=item["fid"] is not None, catalog_status=item["status"])
        if item["signature"]:
            row.update(signature=item["signature"], signature_origin="Ghidra")
        reasons = []
        if module["architecture"] != item["architecture"]:
            reasons.append("architecture")
        if module["format"] != item["format"]:
            reasons.append("format")
        if library and key(supplier) != key(library):
            reasons.append("library")
        if ordinal is not None and ordinal != item["ordinal"]:
            reasons.append("ordinal")
        if version and version != item["version"]:
            reasons.append("version")
        if reasons:
            conflicts.append(dict(row, mismatches=reasons))
            continue
        identity = item["mid"], item["rva"], item["version"]
        if identity not in seen:
            candidates.append(row)
            seen.add(identity)
    if result["truncated"]:
        return answer("ambiguous", "The declaration set exceeded the bounded lookup.")
    if not candidates:
        return answer("unresolved", "No compatible supplier declaration is available in this project.")
    if len(candidates) > 1 or len(lib_names) > 1 or len(versions) > 1:
        return answer("ambiguous", "Several supplier or import declarations are compatible.")
    if not linked_input:
        return answer("possible", "The importing module does not explicitly bind this symbol to one supplier.")
    if state["status"] != "ready" or candidates[0]["catalog_status"] != "ready":
        return answer("possible", "The importer or supplier catalog is incomplete.")
    if candidates[0]["version"] != version:
        return answer("possible", "The importer did not select the supplier's specific symbol version.")
    if candidates[0]["library_origin"] != "install-name":
        return answer("possible", "The file name matches but the module has no declared library identity.")
    if db.execute("""SELECT 1 FROM members s JOIN modules m USING(mid) LEFT JOIN catalog_state c
            ON c.mid=s.mid AND c.profile=? WHERE s.pid=? AND m.format=? AND m.architecture=?
            AND (c.status IS NULL OR c.status='queued') LIMIT 1""",
                  (Catalog.profile, pid, module["format"], module["architecture"])).fetchone():
        return answer("possible", "Additional modules are awaiting their declaration catalogs.")
    return answer("linked", "A declared supplier and one compatible export agree.")


def missing(db, pid, mid, cursor=None, limit=60, start=1):
    """Page committed starts that lack an exact engine entry in this snapshot.

    An unwind start can denote part of a function already indexed elsewhere.
    These observations are candidates, including while the engine is pending.
    """
    if type(limit) is not int or not 1 <= limit <= 1024 or type(start) is not int or not 1 <= start < 1 << 63:
        raise ValueError("Choose a first candidate row and a page of 1 to 1024 items.")
    module = _member(db, pid, mid)
    state = _state(db, mid)
    metadata = _summary(module, state)
    visible = metadata["indexed"]["starts"]
    known = module["known"]
    cid = state["cid"] if state else None
    where = """FROM catalog_starts a WHERE a.cid=? AND a.seq>? AND a.seq<=?
        AND NOT EXISTS(SELECT 1 FROM functions f WHERE f.mid=? AND f.rva=a.rva)"""
    if not visible or not known:
        total = visible
    elif known < visible:
        matched = db.execute("""SELECT count(*) FROM functions f WHERE f.mid=? AND EXISTS(
            SELECT 1 FROM catalog_starts a WHERE a.cid=? AND a.rva=f.rva AND a.seq<=?)""",
                             (mid, cid, visible)).fetchone()[0]
        total = visible - matched
    else:
        total = db.execute("SELECT count(*) " + where, (cid, 0, visible, mid)).fetchone()[0]
    metadata.update(missing=total, engine_known=known, engine_stage=module["stage"])
    context = (pid, mid, Catalog.profile, metadata["snapshot"], "missing", visible, known, total)
    if cursor is None:
        last, seen = 0, min(start - 1, total)
    else:
        last, seen = unpack_cursor(context, cursor, 2)
        if not 0 < seen <= last <= visible or seen >= total:
            raise ValueError("The candidate page is outside this snapshot.")
    first = seen + 1
    items = []
    if seen < total:
        base = int(metadata["imagebase"], 16)
        rows = db.execute("SELECT a.* " + where + " ORDER BY a.seq LIMIT ? OFFSET ?",
                          (cid, last, visible, mid, limit, seen if cursor is None else 0))
        size = 0
        for record in rows:
            item = _public_row("starts", record, base)
            items.append(item)
            size += len(dump(item).encode())
            seen += 1
            last = record["seq"]
            if size >= 1 << 20:
                break
        if not items or seen > total:
            raise ValueError("The candidate page changed. Refresh the results.")
    return {"metadata": metadata, "items": items, "start": first, "total": total,
            "next": pack_cursor(context, last, seen) if seen < total else None}


async def preview(store, pid, mid, rva, *, unwind=False, label=None):
    """Show an exact committed start using an optional lightweight decoder."""
    from .deep_preview import preview as observe
    return await observe(store, pid, mid, rva, unwind=unwind, label=label)
