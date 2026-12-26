# SPDX-License-Identifier: MIT
"""Find exact requested labels without a known starting function.

A byte hit is never an answer. Prefilter read-only text and RIP-relative
addresses, map them to the nearest preceding loader start, then insist on
a verified frame and the very same observation used by the preview panel.
Cursors contain no query text. No writes or analysis worker are required.
"""
from __future__ import annotations

import asyncio
from bisect import bisect_left
import hashlib
import os
import re
import stat
import struct
import threading

from . import deep_addresses as addresses, deep_catalog as catalog, deep_preview as preview
from . import deep_registrations as registry
from .deep_engine_symbols import _File, _Invalid
from .deep_index import dump, pack_cursor, unpack_cursor

_MODULES = 32
_RESULTS = 32
_SITES = 256
_FRAMES = 24
_PAGE_BYTES = 192 << 20
_IMAGE_BYTES = 512 << 20
_CODE_CHUNK = 64 << 10
_DECODE_LIMIT = 1 << 18
_LEA = re.compile(rb"(?=[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d].{4})",re.DOTALL)
_SCOPE = """SELECT s.mid,coalesce(f.path,s.name) AS name,s.rank,m.sha256,m.size,m.format,m.architecture,
           c.status,c.snapshot,c.updated,c.cid
           FROM members s JOIN modules m ON m.mid=s.mid
           LEFT JOIN files f ON f.pid=s.pid AND f.idx=s.rank
           LEFT JOIN catalog_state c ON c.mid=m.mid AND c.profile=?
           WHERE s.pid=?"""


def _stop(cancelled):
    if cancelled():
        raise InterruptedError("Label search cancelled.")


def _snapshot(store, pid, module, cancelled):
    sql, params = _SCOPE, (catalog.Catalog.profile, pid)
    if module is not None:
        sql += " AND s.mid=?"
        params += (module,)
    sql += " ORDER BY s.rank,s.mid"
    digest = hashlib.sha256()
    total = eligible = 0
    with store.db() as db:
        db.execute("BEGIN")
        if not db.execute("SELECT 1 FROM projects WHERE id=?", (pid,)).fetchone():
            raise KeyError("Unknown project.")
        for row in db.execute(sql, params):
            if total % 128 == 0:
                _stop(cancelled)
            digest.update(dump(tuple(row)).encode())
            total += 1
            if _supported(row) and row["status"] in ("ready", "partial"):
                eligible += 1
    if module is not None and not total:
        raise KeyError("Unknown project module.")
    return sql, params, digest.hexdigest(), dict(modules=total, eligible=eligible)


def _supported(row):
    return row["format"] == "ELF" and row["architecture"] == "x86-64"


def _slots(file, base, match, cancelled):
    """Candidate RELA destinations. The preview independently checks the whole record."""
    if not registry._NAME.fullmatch(match.needle):
        return [], False
    try:
        loads, tags, lo, hi = registry._layout(file, base)
    except _Invalid:
        return [], False
    size = tags[8]
    pos = registry._offset(loads, tags[7], size, 4)
    if pos is None or size % 24 or size > 49152*24:
        return [], True
    result = []
    for offset in range(0, size, 24*1024):
        _stop(cancelled)
        block = file.read(pos+offset, min(24*1024, size-offset))
        for target, info, addend in struct.iter_unpack("<QQq", block):
            if info == 8 and addend in match.positions and lo <= target < hi and target % 8 == 0:
                if len(result) == _SITES:
                    return sorted(result), True
                result.append(target)
    return sorted(result), False


def _possible(block, index, target, slots):
    if not slots or target % 8 or block[index:index+3] != b"\x48\x8d\x15":
        return False
    possible = [m[1][0] for m in registry._COUNT.finditer(block, max(0,index-48),index)]
    if not possible:
        return False
    start = bisect_left(slots, target)
    for slot in slots[start:]:
        distance = slot-target
        if distance >= registry._MAX_BYTES:
            break
        if any(distance % step == 0 and distance//step < max(possible) for step in range(16,257,8)):
            return True
    return False


def _sites(file, row, base, match, cancelled):
    slots, clipped = _slots(file, base, match, cancelled)
    sites = set()
    consumed = 0
    decoded = 0
    for va, pos, length in preview._regions(file, row, base):
        if va < base or pos+length > file.length or consumed+length > file.length:
            clipped = True
            continue
        consumed += length
        # Disjoint start positions, with look-behind for the table length and
        # look-ahead for instructions spanning adjacent read blocks.
        chunk = _CODE_CHUNK-64
        for offset in range(0,length,chunk):
            _stop(cancelled)
            lo, hi = max(0,offset-48), min(length,offset+chunk+6)
            block = file.read(pos+lo, hi-lo)
            for hit in _LEA.finditer(block,offset-lo):
                if decoded >= _DECODE_LIMIT:
                    return sorted(sites), True
                if decoded % 1024 == 0:
                    _stop(cancelled)
                decoded += 1
                i = hit.start()
                address = va+lo+i
                detail = addresses._rip(block[i:i+7],address)
                if not detail:
                    continue
                _, target = detail
                if target in match.positions or _possible(block,i,target,slots):
                    if len(sites) == _SITES:
                        return sorted(sites), True
                    sites.add(address-base)
    return sorted(sites), clipped


def _scan(store, row, base, label, cancelled):
    path = store.blob(row)
    flags = os.O_RDONLY | getattr(os,"O_NOFOLLOW",0) | getattr(os,"O_BINARY",0)
    with os.fdopen(os.open(path,flags),"rb") as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_size != row["size"]:
            raise ValueError("Module changed.")
        match = addresses.Label(label)
        digest = hashlib.sha256()
        offset = 0
        while offset < row["size"]:
            _stop(cancelled)
            block = stream.read(min(1 << 20, row["size"]-offset))
            if not block:
                raise ValueError("Module changed.")
            match.feed(offset,block)
            digest.update(block)
            offset += len(block)
        if digest.hexdigest() != row["sha256"]:
            raise ValueError("Module changed.")
        sites, clipped = [], match.clipped
        if match.offsets:
            file = _File(stream,set(),cancelled)
            match.bind(file)
            if match.positions:
                sites, limit = _sites(file,row,base,match,cancelled)
                clipped |= limit
        after = path.lstat()
        if (not os.path.samestat(before,after) or before.st_size != after.st_size or
                before.st_mtime_ns != after.st_mtime_ns or before.st_ctime_ns != after.st_ctime_ns):
            raise ValueError("Module changed.")
        return len(match.positions), sites, clipped


def _preceding(db, cid, site, n):
    # The loader catalog is ordered by preferred address. Use its existing
    # primary key rather than converting 64-bit hex strings to SQLite REALs.
    first, last, result = 1, n, None
    while first <= last:
        middle = (first+last)//2
        item = db.execute("SELECT rva,name,origins FROM catalog_starts WHERE cid=? AND seq=?",
                          (cid,middle)).fetchone()
        if item is None:
            raise ValueError("The catalog changed.")
        if int(item["rva"],16) <= site:
            result, first = item, middle+1
        else:
            last = middle-1
    if (result is not None and site-int(result["rva"],16) < preview._FRAME_BYTES and
            '"ELF .eh_frame_hdr"' in result["origins"]):
        return result
    return None


def _evidence(store, pid, row, label, sites, offset, cancelled, capacity, budget):
    # Each fresh preview re-verifies the selected object. Cap total page
    # work, keep the exact next candidate even across empty result pages.
    with store.db() as db:
        db.execute("BEGIN")
        n = db.execute("SELECT max(seq) FROM catalog_starts WHERE cid=?", (row["cid"],)).fetchone()[0] or 0
        frames = []
        for site in sites[offset:]:
            _stop(cancelled)
            frames.append(_preceding(db,row["cid"],site,n))
    answer = []
    reasons = set()
    current = evidence = None
    for index, frame in enumerate(frames,offset):
        _stop(cancelled)
        if len(answer) == capacity:
            return answer, reasons, index
        if frame is None:
            reasons.add("unresolved")
            continue
        rva = frame["rva"]
        if current != rva:
            if (budget["frames"] and (budget["frames"]>=_FRAMES or
                    budget["reads"]+row["size"]>_PAGE_BYTES)):
                return answer, reasons, index
            budget["frames"] += 1
            budget["reads"] += row["size"]
            current = rva
            result = preview._serial(store,pid,row["mid"],rva,cancelled,True,addresses.Label(label))
            evidence = {}
            if result.get("digest") != row["sha256"] or result.get("module") != row["mid"]:
                raise ValueError("The selected module changed.")
            if result["status"] == "preview" and not result["origin"].startswith("Capstone "):
                reasons.add("decoder")
            if result.get("fingerprint") and result["status"] == "preview":
                for ref in result["references"]:
                    if ref.get("kind") not in ("checked-label","table-label") or ref.get("label") != label:
                        continue
                    item = dict(module=row["mid"],digest=row["sha256"],path=row["name"],rva=rva,
                                site=ref["site"],name=frame["name"],kind=ref["kind"],
                                fingerprint=result["fingerprint"],via=ref.get("via"))
                    if ref["kind"] == "table-label":
                        item["record"] = ref["record"]
                    evidence[int(ref["site"],16)] = item
        item = evidence.get(sites[index])
        if item:
            answer.append(item)
        else:
            reasons.add("unresolved")
    return answer, reasons, None


def _run(store, pid, label, module, cursor, cancelled):
    _stop(cancelled)
    addresses.Label(label)
    sql, params, signature, scope = _snapshot(store,pid,module,cancelled)
    context = ("project-label/1",pid,module,label,signature)
    first, offset = unpack_cursor(context,cursor,2) if cursor is not None else (0,0)
    if (cursor is not None and first >= scope["modules"]) or offset >= _SITES:
        raise ValueError("Invalid page cursor.")
    with store.db() as db:
        records = db.execute(sql+" LIMIT ? OFFSET ?", (*params,_MODULES,first)).fetchall()
    items, reasons = [], {"static-only"}
    page = dict(visited=0,checked=0,skipped=0,locations=0,candidates=0,limited=0)
    budget = {"frames":0,"reads":0}
    index = first
    for row in records:
        _stop(cancelled)
        if len(items) == _RESULTS or budget["frames"] >= _FRAMES or (
                budget["reads"] and budget["reads"]+row["size"] > _PAGE_BYTES):
            break
        page["visited"] += 1
        if not _supported(row):
            reasons.add("unsupported")
        elif row["status"] not in ("ready","partial"):
            reasons.add("pending" if row["status"] in (None,"queued") else "partial-index")
        elif row["size"] > _IMAGE_BYTES:
            reasons.add("read-limit")
            page["limited"] += 1
        else:
            try:
                with store.db() as db:
                    meta = catalog.summary(db,pid,row["mid"])
                if meta["partial"]:
                    reasons.add("partial-index")
                base = int(meta["imagebase"],16)
                budget["reads"] += row["size"]
                locations, sites, clipped = _scan(store,row,base,label,cancelled)
                if offset > len(sites):
                    raise ValueError("Invalid candidate offset.")
                selected, notices, resume = _evidence(store,pid,row,label,sites,offset,cancelled,
                                                       _RESULTS-len(items),budget)
            except InterruptedError:
                raise
            except _Invalid:
                page["limited"] += 1
                reasons.add("read-limit")
            except (OSError, ValueError, KeyError):
                reasons.add("changed")
            else:
                reasons |= notices
                if clipped:
                    reasons.add("read-limit")
                    page["limited"] += 1
                if locations and not sites:
                    reasons.add("unresolved")
                items.extend(selected)
                page["checked"] += 1
                page["locations"] += locations
                page["candidates"] += (len(sites) if resume is None else resume)-offset
                if resume is not None:
                    offset = resume
                    break
        index += 1
        offset = 0
    page["skipped"] = page["visited"] - page["checked"]
    if signature != _snapshot(store,pid,module,cancelled)[2]:
        raise ValueError("The catalog changed. Refresh the results.")
    following = pack_cursor(context,index,offset) if index < scope["modules"] else None
    return dict(items=items,next=following,page=page,scope=scope,limits=sorted(reasons),partial=True)


async def search(store, pid, label, module=None, cursor=None):
    stopped = threading.Event()
    try:
        return await asyncio.to_thread(_run,store,pid,label,module,cursor,stopped.is_set)
    finally:
        stopped.set()
