# SPDX-License-Identifier: MIT
"""Search only static, forward direct calls in one ELF frame index.

The selected entry may include guarded jump-table arms missing from the early
index. Subsequent frames use that index for discovery. Re-open every source
on the proposed path and check its exact call before returning any steps.
No module loading, engine requests, new symbols or persistent conclusions.
"""
from __future__ import annotations

from collections import deque
import asyncio
import json
import re
import threading

from . import deep_calls, deep_catalog, deep_ranges
from .deep_index import hexadecimal

_FRAMES = 256
_EDGES = 4096
_FANOUT = 256
_DEPTH = 6
_GAPS = 5


class Stale(ValueError):
    """The original checked listing must still be available."""


def _term(text):
    if not isinstance(text, str) or len(text) > 128 or not text.isprintable() or len(text.strip()) < 2:
        raise ValueError("Enter a function name, import name or relative address.")
    text = text.strip().casefold()
    if text.startswith(("0x", "-0x")):
        if not re.fullmatch(r"-?0x[0-9a-f]{1,16}", text):
            raise ValueError("Use a hexadecimal relative address.")
        return None, hexadecimal(text)
    return text, None


def _limit(result, reason, node=None):
    if reason not in result["limits"]:
        result["limits"].append(reason)
    if node:
        result["counts"]["skipped"] += 1
        point = dict(module=result["module"], rva=node[0], name=node[1], reason=reason)
        if len(result["gaps"]) < _GAPS and point not in result["gaps"]:
            result["gaps"].append(point)


def _from_preview(frame, result, node):
    """Prefer this exact listing, including rechecked switch destinations."""
    if not frame["extent"]["complete"]:
        _limit(result, "incomplete", node)
    for edge in frame["edges"]:
        imported = edge.get("import")
        if imported:
            yield edge["site"], None, imported["symbol"], imported["thunk"]
        elif edge["kind"] == "direct" and edge.get("target"):
            yield edge["site"], edge["target"], edge.get("name") or "", None
        elif edge["kind"] == "computed":
            _limit(result, "indirect", node)
        else:
            _limit(result, "incomplete", node)


def _from_index(db, state, result, node):
    """Read only bounded adjacency lists. A reported site still needs replay."""
    if not state:
        _limit(result, "pending", node)
        return
    rid, cid = state["rid"], state["cid"]
    item = db.execute("""SELECT s.seq,r.observation FROM catalog_starts s
        LEFT JOIN range_rows r ON r.rid=? AND r.seq=s.seq WHERE s.cid=? AND s.rva=?""",
                      (rid, cid, node[0])).fetchone()
    if not item or item["observation"] is None:
        _limit(result, "pending" if state["status"] == "running" else "incomplete", node)
        return
    seq = item["seq"]
    observation = json.loads(item["observation"])
    if observation.get("computed"):
        _limit(result, "indirect", node)
    if observation.get("reason") or observation.get("unknown"):
        _limit(result, "incomplete", node)
    direct = db.execute("""SELECT e.site,t.rva,coalesce(f.name,t.name),NULL FROM range_calls e
        JOIN catalog_starts t ON t.cid=? AND t.seq=e.dst
        LEFT JOIN functions f ON f.mid=? AND f.rva=t.rva
        WHERE e.rid=? AND e.src=? ORDER BY e.link LIMIT ?""",
                        (cid, result["module"], rid, seq, _FANOUT + 1))
    sites = {row[0]: tuple(row) for row in direct}
    if state["profile"] == deep_calls.PROFILE:
        imports = db.execute("""SELECT e.site,NULL,b.symbol,e.thunk FROM api_sites e
            JOIN api_stubs b ON b.rid=e.rid AND b.thunk=e.thunk
            WHERE e.rid=? AND e.seq=? ORDER BY e.site LIMIT ?""", (rid, seq, _FANOUT + 1))
        # An import stub may also have a frame. Keep the declared boundary.
        sites.update((row[0], tuple(row)) for row in imports)
    else:
        _limit(result, "unsupported")
    yield from sorted(sites.values(), key=lambda entry: int(entry[0], 16))


def _walk(store, root, result, query, cancelled):
    """Take a short read snapshot. Never hold it through a decoder call."""
    text, rva = query
    counts = result["counts"]
    source = root["rva"], root["candidate"].get("name") or ""
    queue = deque([(source, ())])
    seen = {source[0]}
    fallback = ()
    with store.db() as db:
        db.execute("BEGIN")
        member = deep_catalog._member(db, result["project"], root["module"])
        catalog = deep_catalog._state(db, root["module"])
        if not catalog or member["sha256"] != root["digest"]:
            raise Stale("The source changed. Open the frame again.")
        state = deep_ranges._state(db, catalog["cid"])
        if state is None or state["status"] == "running":
            _limit(result, "pending")
        elif state["status"] != "indexed":
            _limit(result, "incomplete")
        while queue:
            if cancelled():
                raise InterruptedError("Stopped the local frame search.")
            node, path = queue.popleft()
            if counts["frames"] >= _FRAMES:
                _limit(result, "budget", node)
                return fallback
            counts["frames"] += 1
            choices = (_from_index(db, state, result, node) if path
                       else _from_preview(root, result, node))
            for ordinal, (site, target, name, thunk) in enumerate(choices):
                if ordinal >= _FANOUT or counts["edges"] >= _EDGES:
                    _limit(result, "budget", node)
                    if counts["edges"] >= _EDGES:
                        return fallback
                    break
                counts["edges"] += 1
                counts["imports"] += int(thunk is not None)
                step = node, site, target, name, thunk
                if (rva is not None and target == rva) or (text is not None and text == name.casefold()):
                    return (*path, step)
                if not fallback and text is not None and text in name.casefold():
                    # A nearer prefix can refer to a completely different API.
                    fallback = (*path, step)
                if target and target not in seen:
                    if len(path)+1 < _DEPTH:
                        seen.add(target)
                        queue.append(((target, name), (*path, step)))
                    else:
                        _limit(result, "budget", (target, name))
    return fallback


def _replay(frame, point, digest):
    """Require a unique instruction, matching operands and target in the decoded listing."""
    node, site, target, name, thunk = point
    if (frame.get("status") != "preview" or not frame.get("fingerprint")
            or frame["rva"] != node[0] or frame["digest"] != digest):
        return None
    calls = [edge for edge in frame["edges"] if edge["site"] == site and edge["source"] == node[0]]
    rows = [row for row in frame["instructions"] if row["rva"] == site]
    if len(calls) != 1 or len(rows) != 1:
        return None
    edge, row = calls[0], rows[0]
    raw = bytes.fromhex(row["bytes"])
    if (len(raw) != 5 or raw[0] != 0xe8 or row["mnemonic"].lower() != "call"
            or int(row["address"], 16) != int(frame["imagebase"], 16) + int(site, 16)
            or int(site, 16) + 5 + int.from_bytes(raw[1:], "little", signed=True) != int(thunk or target, 16)):
        return None
    imported = edge.get("import")
    if thunk:
        if not imported or (imported["thunk"], imported["symbol"]) != (thunk, name):
            return None
        imported = dict(imported)
        supplier = imported["target_mid"]
        imported["target_known"] = bool(supplier and any(
            c["mid"] == supplier and c["rva"] == imported["target_rva"] and c["known_function"]
            for c in imported["candidates"]))
    elif (imported or edge["kind"] != "direct" or edge.get("target") != target
          or (edge.get("name") or "") != name):
        return None
    return {
        "module": frame["module"], "source": node[0], "source_name": node[1],
        "site": site, "address": row["address"], "bytes": row["bytes"], "text": row["text"],
        "kind": "import" if thunk else "direct", "origin": edge["origin"], "target": target,
        "name": name, "thunk": thunk, "import": imported, "fingerprint": frame["fingerprint"],
    }


async def search(store, pid, module, rva, fingerprint, q):
    query = _term(q)
    root = await deep_catalog.preview(store, pid, module, rva, unwind=True)
    if (not fingerprint or root.get("fingerprint") != fingerprint or root["status"] != "preview"
            or root["module"] != module or root["rva"] != hexadecimal(rva)):
        raise Stale("The selected listing changed. Open the frame again.")
    result = dict(project=pid, module=module, rva=root["rva"], digest=root["digest"], q=q,
                  fingerprint=fingerprint, origin=root["origin"], status="unknown", partial=True, match=None,
                  counts=dict(frames=0, edges=0, imports=0, skipped=0),
                  limits=["static-only", "single-image"], steps=[], gaps=[])
    stop = threading.Event()
    try:
        path = await asyncio.to_thread(_walk, store, root, result, query, stop.is_set)
    finally:
        stop.set()
    if not path:
        if "budget" in result["limits"]:
            result["status"] = "limited"
        elif "pending" in result["limits"] and not result["counts"]["edges"]:
            result["status"] = "unavailable"
        _limit(result, "no-match")
        return result
    checked = []
    for index, choice in enumerate(path):
        frame = root if not index else await deep_catalog.preview(
            store, pid, module, choice[0][0], unwind=True)
        step = _replay(frame, choice, root["digest"])
        if not step:
            _limit(result, "replay-mismatch", choice[0])
            result["status"] = "limited"
            return result
        checked.append(step)
    endpoint = checked[-1]["import"]
    if endpoint and endpoint["status"] != "linked":
        _limit(result, "provider-unresolved")
    match = "address" if query[1] is not None else (
        "name" if checked[-1]["name"].casefold() == query[0] else "contains")
    return dict(result, status="found", match=match, steps=checked)
