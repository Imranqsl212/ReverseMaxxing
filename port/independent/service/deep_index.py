# SPDX-License-Identifier: MIT
"""Deep v1 on-disk index. Function pages are append-only within one engine profile."""
from __future__ import annotations

import base64
import binascii
import hashlib
import heapq
import json
import re
import time

# Keep the original Reader/Studio database and transfer schema independent.
# Version the physical schema separately from the interpretation of observations.
SCHEMA = 1
# Version 3 binds supplemental High calls to the instruction's owning block.
# Stored v2 bodies stay viewable, but cannot seed a mixed-version pass.
PROFILE = "studio-deep/3"
COMPACT_SUFFIX = "/compact-900m-v1"
SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT REFERENCES projects(id),
    profile TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
    status TEXT NOT NULL, phase TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL, files INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
    selected_module TEXT, selected_rva TEXT, link_cursor INTEGER NOT NULL DEFAULT 0,
    linked INTEGER NOT NULL DEFAULT 0, grouped INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files(
    pid TEXT NOT NULL REFERENCES projects(id), idx INTEGER NOT NULL,
    path TEXT NOT NULL, size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
    sha256 TEXT, PRIMARY KEY(pid,idx), UNIQUE(pid,path)
);
CREATE TABLE IF NOT EXISTS modules(
    mid TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size INTEGER NOT NULL, format TEXT NOT NULL,
    architecture TEXT NOT NULL, profile TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'open',
    cursor TEXT, snapshot TEXT, metadata TEXT NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL DEFAULT '', blocked INTEGER NOT NULL DEFAULT 0,
    incomplete INTEGER NOT NULL DEFAULT 0, known INTEGER NOT NULL DEFAULT 0,
    successful INTEGER NOT NULL DEFAULT 0, partial INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
    direct INTEGER NOT NULL DEFAULT 0, other INTEGER NOT NULL DEFAULT 0,
    coverage TEXT NOT NULL DEFAULT '{}', last_job INTEGER, imports INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS modules_by_size ON modules(size);
CREATE TABLE IF NOT EXISTS partial_sources(
    mid TEXT PRIMARY KEY REFERENCES modules(mid), checked INTEGER NOT NULL, placeholders INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members(
    pid TEXT NOT NULL REFERENCES projects(id), mid TEXT NOT NULL REFERENCES modules(mid),
    name TEXT NOT NULL, rank INTEGER NOT NULL, reused INTEGER NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(pid,mid)
);
CREATE INDEX IF NOT EXISTS member_order ON members(pid,rank,mid);
CREATE TABLE IF NOT EXISTS origins(
    pid TEXT NOT NULL, idx INTEGER NOT NULL, mid TEXT NOT NULL, offset INTEGER NOT NULL,
    PRIMARY KEY(pid,idx,offset), FOREIGN KEY(pid,idx) REFERENCES files(pid,idx),
    FOREIGN KEY(pid,mid) REFERENCES members(pid,mid)
);
CREATE INDEX IF NOT EXISTS aliases ON origins(pid,mid,idx);
CREATE TABLE IF NOT EXISTS jobs(
    jid INTEGER PRIMARY KEY, pid TEXT NOT NULL, mid TEXT, stage TEXT NOT NULL,
    stamp INTEGER NOT NULL, cursor TEXT, next TEXT, count INTEGER NOT NULL,
    outcome TEXT NOT NULL, reason TEXT NOT NULL, duration REAL NOT NULL, timings TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS recent_jobs ON jobs(pid,jid);
CREATE TABLE IF NOT EXISTS functions(
    fid INTEGER PRIMARY KEY, mid TEXT NOT NULL REFERENCES modules(mid),
    rva TEXT NOT NULL, address TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
    namespace TEXT NOT NULL, signature TEXT NOT NULL, exported INTEGER NOT NULL,
    thunk INTEGER NOT NULL, entry INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    priority INTEGER NOT NULL DEFAULT 0, completed INTEGER, reason TEXT NOT NULL DEFAULT '',
    UNIQUE(mid,rva)
);
CREATE INDEX IF NOT EXISTS in_module ON functions(mid,fid);
CREATE INDEX IF NOT EXISTS by_address ON functions(address);
CREATE INDEX IF NOT EXISTS by_name ON functions(mid,name,fid);
CREATE INDEX IF NOT EXISTS function_identity ON functions(name,namespace,mid,fid);
CREATE INDEX IF NOT EXISTS next_body ON functions(mid,priority DESC,fid) WHERE status='pending';
CREATE INDEX IF NOT EXISTS urgent ON functions(priority DESC,mid) WHERE priority>0;
CREATE TABLE IF NOT EXISTS spans(
    mid TEXT NOT NULL, lo TEXT NOT NULL, hi TEXT NOT NULL, fid INTEGER NOT NULL,
    PRIMARY KEY(mid,lo,hi,fid)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS exports(
    mid TEXT NOT NULL, symbol TEXT NOT NULL, ordinal INTEGER, version TEXT NOT NULL,
    rva TEXT NOT NULL, origin TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS exported_symbol ON exports(symbol,mid);
CREATE INDEX IF NOT EXISTS exported_number ON exports(ordinal,mid) WHERE ordinal IS NOT NULL;
CREATE TABLE IF NOT EXISTS bodies(
    fid INTEGER PRIMARY KEY REFERENCES functions(fid), payload BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS edges(
    eid INTEGER PRIMARY KEY, mid TEXT NOT NULL, source TEXT NOT NULL, site TEXT NOT NULL,
    target TEXT, kind TEXT NOT NULL, symbol TEXT NOT NULL, library TEXT NOT NULL, raw TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS edge_source ON edges(mid,source,eid);
CREATE INDEX IF NOT EXISTS edge_target ON edges(mid,target,eid) WHERE target IS NOT NULL;
CREATE INDEX IF NOT EXISTS external_edges ON edges(mid,eid) WHERE target IS NULL;
CREATE TABLE IF NOT EXISTS bindings(
    pid TEXT NOT NULL, eid INTEGER NOT NULL REFERENCES edges(eid),
    target_mid TEXT, target_rva TEXT, status TEXT NOT NULL, reason TEXT NOT NULL,
    candidates TEXT NOT NULL, PRIMARY KEY(pid,eid)
);
CREATE INDEX IF NOT EXISTS bound_in ON bindings(pid,target_mid,target_rva,eid);
CREATE TABLE IF NOT EXISTS notes(
    pid TEXT NOT NULL, mid TEXT NOT NULL, rva TEXT NOT NULL, revision INTEGER NOT NULL,
    text TEXT NOT NULL, label TEXT NOT NULL, updated INTEGER NOT NULL, inherited INTEGER NOT NULL,
    PRIMARY KEY(pid,mid,rva), FOREIGN KEY(pid,mid) REFERENCES members(pid,mid)
);
CREATE TABLE IF NOT EXISTS note_history(
    pid TEXT NOT NULL, mid TEXT NOT NULL, rva TEXT NOT NULL, revision INTEGER NOT NULL,
    text TEXT NOT NULL, label TEXT NOT NULL, updated INTEGER NOT NULL, inherited INTEGER NOT NULL,
    PRIMARY KEY(pid,mid,rva,revision)
);
CREATE TABLE IF NOT EXISTS groups(
    gid INTEGER PRIMARY KEY, pid TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, size INTEGER NOT NULL, anchors TEXT NOT NULL, reason TEXT NOT NULL,
    UNIQUE(pid,key)
);
CREATE TABLE IF NOT EXISTS assignments(
    pid TEXT NOT NULL, fid INTEGER NOT NULL, component TEXT NOT NULL, cluster TEXT NOT NULL,
    PRIMARY KEY(pid,fid)
);
CREATE INDEX IF NOT EXISTS cluster_members ON assignments(pid,cluster,fid);
CREATE INDEX IF NOT EXISTS component_members ON assignments(pid,component,fid);
CREATE TABLE IF NOT EXISTS questions(
    seq INTEGER PRIMARY KEY, pid TEXT NOT NULL REFERENCES projects(id), qid TEXT NOT NULL,
    request TEXT NOT NULL, receipt TEXT NOT NULL, dependencies TEXT NOT NULL, version TEXT NOT NULL,
    updated INTEGER NOT NULL, UNIQUE(pid,qid)
);
CREATE INDEX IF NOT EXISTS saved_questions ON questions(pid,seq);
CREATE TABLE IF NOT EXISTS call_checks(
    seq INTEGER PRIMARY KEY, pid TEXT NOT NULL REFERENCES projects(id), qid TEXT NOT NULL,
    request TEXT NOT NULL, receipt TEXT NOT NULL, version TEXT NOT NULL,
    updated INTEGER NOT NULL, UNIQUE(pid,qid)
);
CREATE INDEX IF NOT EXISTS saved_calls ON call_checks(pid,seq);
"""


def stamp():
    return time.time_ns() // 1_000_000


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":"), sort_keys=True)


def identity(*keys):
    return hashlib.sha256(dump(keys).encode()).hexdigest()


def hexadecimal(value):
    if not isinstance(value, str) or not re.fullmatch(r"-?0x[0-9a-fA-F]{1,16}", value):
        raise ValueError("Choose a hexadecimal function offset.")
    return hex(int(value, 16))


def positions(pair):
    """Fixed-length keys sort full-width signed relative offsets without REAL conversion."""
    if len(pair) != 2:
        raise ValueError("Invalid function range.")
    lo, hi = (int(x, 16) for x in pair)
    if not -(1 << 64) < lo < hi <= 1 << 64:
        raise ValueError("Invalid function range.")
    return lo, hi


def sort_key(offset):
    return format((1 << 64) + offset, "017x")


def offset(key):
    return int(key, 16) - (1 << 64)


def union(ranges):
    merged = []
    for start, end in sorted(positions(pair) for pair in ranges):
        if not merged or start > merged[-1][1]:
            merged.append([start, end])
        else:
            merged[-1][1] = max(end, merged[-1][1])
    return merged


def coverage(executable, ordered_spans):
    """Stream a union and a second union for multiply attributed executable bytes.

    Function spans are ordered by start. They can overlap, cross several code
    sections or share the same tail. Gaps are not presumed to be missing code.
    """
    areas = union(executable)
    total = sum(end - start for start, end in areas)
    gaps, count, covered, overlap = [], 0, 0, 0
    finish = [lo for lo, _ in areas]
    shared = finish.copy()

    def gap(start, end):
        nonlocal count
        if start < end:
            count += 1
            heapq.heappush(gaps, (end - start, -start))
            if len(gaps) > 3:
                heapq.heappop(gaps)

    first, previous = 0, None
    for lo, hi in ordered_spans:
        if hi <= lo or (previous is not None and lo < previous):
            raise ValueError("Coverage requires sorted, nonempty intervals.")
        previous = lo
        while first < len(areas) and areas[first][1] <= lo:
            first += 1
        for i in range(first, len(areas)):
            start, end = areas[i]
            if start >= hi:
                break
            a, b = max(start, lo), min(end, hi)
            gap(finish[i], a)
            overlap += max(0, min(b, finish[i]) - max(a, shared[i]))
            shared[i] = max(shared[i], min(b, finish[i]))
            covered += max(0, b - max(a, finish[i]))
            finish[i] = max(finish[i], b)
    for pos, (_, end) in zip(finish, areas):
        gap(pos, end)
    return {"executable": total, "covered": covered, "overlap": overlap, "unknown": total - covered,
            "gap_count": count, "gaps": [{"rva": hex(-at), "size": length} for length, at in sorted(gaps, reverse=True)]}


def pack_cursor(context, *values):
    raw = dump([identity(*context)[:24], *values]).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def unpack_cursor(context, cursor, count):
    if not isinstance(cursor, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,480}", cursor):
        raise ValueError("Invalid page cursor.")
    try:
        row = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        if (not isinstance(row, list) or len(row) != count + 1 or row[0] != identity(*context)[:24]
                or any(type(x) is not int or not 0 <= x < 1 << 63 for x in row[1:])):
            raise ValueError
    except (ValueError, binascii.Error, UnicodeError):
        raise ValueError("This page belongs to a different snapshot. Refresh the results.") from None
    return row[1:]
