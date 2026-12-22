# SPDX-License-Identifier: MIT
"""Optional, read-only export layout. No changes to edges or manual labels."""
from collections import OrderedDict
import hashlib
from threading import Lock

from . import deep_catalog as catalog, deep_layout as method
from .deep_index import dump, hexadecimal, identity, pack_cursor, unpack_cursor


WINDOW = 2048
_MAX_RESPONSE = 512 << 10


class PartitionCache:
    """Keep two cut lists per Studio service. Never retain SQL rows or a connection."""

    def __init__(self):
        self._cuts = OrderedDict()
        self._lock = Lock()

    def clear(self):
        with self._lock:
            self._cuts.clear()

    def resolve(self, key, compute):
        with self._lock:
            if key in self._cuts:
                self._cuts.move_to_end(key)
                return self._cuts[key]
        # No synchronization around expensive work or unrelated reads. Independent
        # first requests can compute the same immutable partition concurrently.
        result = tuple(compute())
        with self._lock:
            self._cuts[key] = result
            if len(self._cuts) > 2:
                self._cuts.popitem(last=False)
        return result


def _candidates(db, state, metadata, module, start, count, engine):
    """Resolve one bounded slice of declarations. Keep aliases in the underlying list."""
    chosen = {}
    unavailable = 0
    rows = db.execute("""SELECT c.*, s.seq AS start_seq,
                    f.name AS engine_name, f.exported, f.thunk
             FROM catalog_symbols c
             LEFT JOIN catalog_starts s ON s.cid=c.cid AND s.rva=c.rva AND s.seq<=?
             LEFT JOIN functions f ON f.mid=? AND f.rva=c.rva
             WHERE c.cid=? AND c.kind='exports' AND c.seq>=? AND c.seq<?
             ORDER BY c.seq""", (metadata["indexed"]["starts"], module["mid"],
                                  state["cid"], start, start + count))
    base = int(metadata["imagebase"], 16) if count else 0
    stamp = hashlib.sha256()
    index = start
    for row in rows:
        if row["seq"] != index:
            raise ValueError("The saved export page has a missing declaration.")
        index += 1
        stamp.update(dump(dict(row)).encode())
        stamp.update(b"\n")
        if row["rva"] is None or hexadecimal(row["rva"]).startswith("-"):
            unavailable += 1
            continue
        position = int(row["rva"], 16)
        if position in chosen:
            chosen[position]["aliases"] += 1
            continue
        eligible = (bool(row["exported"]) and not row["thunk"]) if engine else row["start_seq"] is not None
        name = row["engine_name"] if engine and eligible else row["symbol"]
        chosen[position] = dict(catalog._public_row("exports", row, base), seq=row["seq"],
                                aliases=0, name=name, start_seq=row["start_seq"], eligible=eligible)
    if index != start + count:
        raise ValueError("The export index changed. Request the catalog again.")
    values = [chosen[k] for k in sorted(chosen) if chosen[k]["eligible"]]
    for row in values:
        del row["eligible"]
    return (values, stamp.hexdigest(),
            dict(unique=len(chosen), aliases=count - unavailable - len(chosen),
                 unavailable=unavailable, eligible=len(values)))


def _describe(entries, snapshot, region, cache):
    def compute():
        return method.families([(int(x["rva"], 16), x["name"]) for x in entries])

    # Revalidate the entire window including declarations, names, eligibility,
    # aliases and start sequences before looking up any previous computation.
    cuts = cache.resolve(snapshot, compute) if cache is not None else compute()
    sections, selected, details = [], None, []
    for item in cuts:
        lo, hi = item["start"], item["end"]
        group = dict(id=identity(snapshot, lo, hi), first=entries[lo]["rva"], last=entries[hi - 1]["rva"],
                     term=item["term"], alternatives=list(item["alternatives"]), support=item["support"], count=hi - lo)
        sections.append(group)
        if group["id"] == region:
            selected = group
            details = [dict(e, supports=item["term"] in method.terms(e["name"])) for e in entries[lo:hi]]
    if region is not None and selected is None:
        raise ValueError("The export group no longer belongs to this snapshot.")
    return sections, selected, details


def page(db, pid, mid, start=1, limit=12, cursor=None, region=None, *, cache=None):
    if (type(start) is not int or not 1 <= start < 2**53 or (start - 1) % WINDOW or
            type(limit) is not int or not 1 <= limit <= 60):
        raise ValueError("Choose the first export in a window and 1 to 60 rows.")
    module = catalog._member(db, pid, mid)
    state = catalog._state(db, mid)
    if state is None:
        raise KeyError("The loader catalog is not ready for this module.")
    metadata = catalog._summary(module, state)
    indexed = metadata["indexed"]
    visible = indexed["exports"]
    if start > max(1, visible):
        raise ValueError("The requested export window is unavailable.")
    count = min(WINDOW, visible - start + 1)
    engine = module["stage"] in ("edges", "bodies", "complete")
    source = "engine" if engine else "catalog"
    entries, stamp, counts = _candidates(db, state, metadata, module, start, count, engine)
    window = dict(start=start, count=count, previous=start - WINDOW if start > 1 else None,
                  next=start + WINDOW if start + WINDOW <= visible else None)
    partial = bool(metadata["partial"] or module["incomplete"] or module["blocked"]
                   or not engine or visible > count or visible < metadata["counts"]["exports"])
    snapshot = identity(method.PROFILE, pid, mid, module["sha256"], source, partial,
                        metadata["profile"], metadata["snapshot"], indexed, window, stamp)
    sections, selected, details = _describe(entries, snapshot, region, cache)
    counts.update(grouped=sum(group["count"] for group in sections), regions=len(sections))
    values = details if selected else sections
    context = (snapshot, region)
    offset = unpack_cursor(context, cursor, 1)[0] if cursor is not None else 0
    if offset and offset >= len(values):
        raise ValueError("The group page does not exist in this window.")
    items = []
    size = 0
    for value in values[offset:offset + limit]:
        size += len(dump(value).encode())
        if size > _MAX_RESPONSE:
            if not items:
                raise ValueError("A saved export name exceeds the page budget.")
            break
        items.append(value)
    end = offset + len(items)
    return dict(project=pid, module=mid, digest=module["sha256"], profile=method.PROFILE,
                snapshot=snapshot, catalog_snapshot=metadata["snapshot"], catalog_profile=metadata["profile"],
                indexed=indexed, partial=partial, source=source, window=window, counts=counts,
                region=selected, items=items, start=offset + 1, total=len(values),
                next=pack_cursor(context, end) if end < len(values) else None)
