# SPDX-License-Identifier: MIT
"""A local, resumable index of saved function catalogs and recorded memory accesses.

The reader queries compact rows only. An explicit step reads a bounded batch of
committed bodies and releases the read transaction before unpacking anything.
Publication uses a short nonwaiting transaction independent of engine work.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import time
import zlib

from . import deep_inputs
from .deep_facts import refine
from .deep_index import dump, identity, pack_cursor, unpack_cursor


PROFILE = "declarations/1"
TABLES = """
CREATE TABLE IF NOT EXISTS declaration_runs(
    did INTEGER PRIMARY KEY AUTOINCREMENT, mid TEXT NOT NULL, version TEXT NOT NULL,
    serial INTEGER NOT NULL DEFAULT 0, after_fid INTEGER NOT NULL DEFAULT 0,
    indexed INTEGER NOT NULL DEFAULT 0, partial INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0, charge INTEGER NOT NULL DEFAULT 0,
    pass_start INTEGER NOT NULL DEFAULT 0, pass_target INTEGER NOT NULL DEFAULT 0,
    stalled INTEGER NOT NULL DEFAULT -1
);
CREATE INDEX IF NOT EXISTS declaration_latest ON declaration_runs(mid,did);
CREATE TABLE IF NOT EXISTS declaration_sources(
    bid INTEGER PRIMARY KEY, did INTEGER NOT NULL REFERENCES declaration_runs(did),
    fid INTEGER NOT NULL, fingerprint BLOB NOT NULL, UNIQUE(did,fid)
);
CREATE TABLE IF NOT EXISTS declaration_items(
    rid INTEGER PRIMARY KEY AUTOINCREMENT, did INTEGER NOT NULL REFERENCES declaration_runs(did),
    bid INTEGER NOT NULL REFERENCES declaration_sources(bid), kind INTEGER NOT NULL,
    token BLOB, search TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS declaration_order ON declaration_items(did,kind,rid);
CREATE INDEX IF NOT EXISTS declaration_matching ON declaration_items(did,kind,token,rid)
    WHERE token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS declaration_shapes ON declaration_items(did,token) WHERE kind=1;
"""

_KINDS = {"functions": 0, "types": 1, "uses": 2, "fields": 3}
_TYPE_KINDS = {"scalar", "pointer", "array", "alias", "struct", "union", "enum", "function"}
_KEY = re.compile("[0-9a-f]{64}")
_FIDS = 256
_MODULES = 32
_PAGE_SCAN = 4096
_PAGE_BYTES = 256 * 1024
_PACKED = 512 * 1024
_EXPANDED = 2 * 1024 * 1024
_BATCH_INPUT = 1536 * 1024
_BODY_BYTES = 64 * 1024
_BATCH_BYTES = 512 * 1024
_BODY_ROWS = 128
_BATCH_ROWS = 1024
_SPACE = 32 * 1024 * 1024
_GRAPH_NODES = 64
_MEMBERS = 64
_TYPE_BUDGET = 1024
_BAD = (TypeError, ValueError, KeyError, AttributeError, IndexError, OverflowError, RecursionError, zlib.error)


def _number(value, high=(1 << 32) - 1):
    return value if type(value) is int and 0 <= value <= high else None


def _text(value, length=200):
    if not isinstance(value, str):
        return ""
    return "".join(ch if ch.isprintable() else " " for ch in value[:length])


def _origin(variable):
    role = {"user": "manual", "imported": "imported", "model": "model",
            "analysis": "engine", "inferred": "engine"}.get(variable.get("source"), "unknown")
    return "symbols" if role == "imported" and variable.get("dwarf") else role


def _unpack(blob):
    if not blob or len(blob) > _PACKED:
        raise ValueError("No bounded function observation")
    decoder = zlib.decompressobj()
    raw = decoder.decompress(blob, _EXPANDED + 1)
    if not decoder.eof or decoder.unused_data or len(raw) > _EXPANDED:
        raise ValueError("Incomplete or oversized function observation")
    return json.loads(raw)


def _fingerprint(row):
    values = (row[key] for key in ("fid", "rva", "address", "name", "signature", "status", "completed"))
    return bytes.fromhex(identity(*values))


def _empty():
    return dict(known=0, available=0, indexed=0, partial=0, skipped=0, remaining=0,
                pending=0, bytes=0, complete=False)


def _scope(db, pid, module, start=0, through=None):
    """Derive membership from the current project, never from a cursor or a client key."""
    project = db.execute("SELECT profile, ready FROM projects WHERE id=?", (pid,)).fetchone()
    if not project:
        raise KeyError("Project")
    sql = """SELECT s.name AS module_name,s.rank,m.mid,m.profile,m.sha256,m.snapshot,m.format,
                    m.architecture,m.stage,m.known,
                    m.successful+m.partial+m.errors+m.skipped AS available,
                    d.did,d.version,d.serial,d.after_fid,d.indexed,d.partial,d.skipped,d.charge,
                    d.pass_start,d.pass_target,d.stalled
             FROM members s JOIN modules m ON m.mid=s.mid
             LEFT JOIN declaration_runs d ON d.did=(
               SELECT did FROM declaration_runs WHERE mid=s.mid ORDER BY did DESC LIMIT 1)
             WHERE s.pid=?"""
    params = [pid]
    if module is not None:
        sql += " AND s.mid=?"
        params.append(module)
    marker = hashlib.sha256(dump([PROFILE, pid, project["profile"]]).encode())
    totals, eligible, next_index, first = _empty(), [], None, None
    loaded, finalized = False, bool(project["ready"])
    for index, row in enumerate(db.execute(sql + " ORDER BY s.rank,s.mid", params)):
        loaded = True
        version = identity(PROFILE, row["mid"], row["profile"], row["sha256"], row["snapshot"],
                           row["format"], row["architecture"])
        valid = row["version"] == version and 0 <= row["indexed"] <= row["available"]
        did = row["did"] if valid else 0
        active = did if through is None or did <= through else 0
        marker.update(dump([index, row["rank"], version, active]).encode())
        indexed = row["indexed"] if valid else 0
        totals["known"] += row["known"]
        totals["available"] += row["available"]
        totals["indexed"] += indexed
        finalized &= row["stage"] == "complete"
        if valid:
            totals["partial"] += row["partial"]
            totals["skipped"] += row["skipped"]
            totals["bytes"] += row["charge"]
        if first is None and indexed < row["available"] and (not valid or row["stalled"] != row["available"]):
            first = dict(mid=row["mid"], version=version, did=did, available=row["available"],
                         serial=row["serial"] if valid else 0, after=row["after_fid"] if valid else 0,
                         indexed=indexed, pass_start=row["pass_start"] if valid else 0,
                         pass_target=row["pass_target"] if valid and row["after_fid"] else row["available"])
        if index >= start and active:
            if len(eligible) < _MODULES:
                eligible.append((index, active, row["mid"], _text(row["module_name"], 384)))
            elif next_index is None:
                next_index = index
    if module is not None and not loaded:
        raise KeyError("Project module")
    totals["remaining"] = totals["available"] - totals["indexed"]
    totals["pending"] = max(0, totals["known"] - totals["available"])
    totals["complete"] = bool(finalized and not totals["remaining"] and not totals["pending"])
    return totals, first, eligible, next_index, marker.hexdigest()[:30]


class _Graph:
    """Normalize links in traversal order. Local indices never identify another body's type."""

    def __init__(self, record, version, source):
        self.nodes, self.links, self.keys = [], [], []
        self.partial = bool(record.get("partial"))
        self.slots = _MEMBERS
        self.work = _TYPE_BUDGET
        types = record.get("types", [])
        if not isinstance(types, list):
            types = []
            self.partial = True
        self.size = min(len(types), _GRAPH_NODES)
        self.partial |= len(types) > self.size
        for item in types[:self.size]:
            self._add(item)
        # Do not merge different local namesakes whose private type paths
        # the recorder intentionally omitted. An incomplete closure is local.
        shapes = [None if self.partial else self._shape(i) for i in range(self.size)]
        known = [s for s in shapes if s is not None]
        ambiguous = len(known) != len(set(known))
        for i, shape in enumerate(shapes):
            shared = shape is not None and not ambiguous
            self.keys.append(identity(version, "shape", shape) if shared else identity(version, source, i))
            self.nodes[i]["scope"] = "shape" if shared else "body"

    def _link(self, ref, role, index=None, **meta):
        if self.slots <= 0:
            self.partial = True
            return
        self.slots -= 1
        if _number(ref, self.size - 1) is None:
            self.partial = True
            ref = None
        self.links[-1].append(dict(role=role, index=index, ref=ref, **meta))

    def _add(self, item):
        if not isinstance(item, dict):
            self.partial, item = True, {}
        kind = item.get("kind")
        if kind not in _TYPE_KINDS:
            self.partial, kind = True, "unknown"
        name = _text(item.get("name"))
        size = _number(item.get("size"))
        signed, debug = item.get("signed"), item.get("debug")
        if size is None or not name or item.get("name") != name:
            self.partial = True
        data = dict(name=name, type_kind=kind, size=size, signed=signed if type(signed) is bool else None,
                    debug=debug if debug in ("DWARF", "PDB") else None, count=_number(item.get("count")),
                    element_size=_number(item.get("element_size")))
        self.nodes.append(data)
        self.links.append([])
        if kind in ("array", "pointer", "alias"):
            self._link(item.get("target"), "target")
            if kind == "array" and (data["count"] is None or not data["element_size"] or
                                    data["count"] * data["element_size"] != size):
                self.partial = True
        if kind in ("struct", "union", "function", "enum"):
            if kind == "function":
                self._link(item.get("return_ref"), "prototype-return")
                data["variadic"] = item.get("variadic") if type(item.get("variadic")) is bool else None
                self.partial |= data["variadic"] is None
            if kind == "enum":
                data["values"] = []
            group = {"enum": "values", "function": "parameters"}.get(kind, "members")
            details = item.get(group, [])
            if not isinstance(details, list):
                self.partial, details = True, []
            if len(details) != data["count"] or len(details) > self.slots:
                self.partial = True
            for i, entry in enumerate(details[:self.slots]):
                if not isinstance(entry, dict):
                    self.partial = True
                    continue
                label = _text(entry.get("name"))
                if label != entry.get("name"):
                    self.partial = True
                if kind == "enum":
                    value = entry.get("value")
                    self.slots -= 1
                    if isinstance(value, str) and re.fullmatch(r"-?[0-9]{1,21}", value):
                        data["values"].append(dict(name=label, value=value))
                    else:
                        self.partial = True
                elif kind == "function":
                    self._link(entry.get("ref"), "prototype-parameter", i, name=label)
                else:
                    offset, length = _number(entry.get("offset")), _number(entry.get("size"))
                    if offset is None or length is None or size is None or offset + length > size:
                        self.partial = True
                        continue
                    info = dict(name=label, offset=offset, size=length)
                    if "bits" in entry or "bit_offset" in entry:
                        start, bits = _number(entry.get("bit_offset")), _number(entry.get("bits"))
                        if start is None or not bits or start + bits > length * 8:
                            self.partial = True
                            continue
                        info.update(bit_offset=start, bits=bits)
                    self._link(entry.get("ref"), "member", i, **info)

    def _shape(self, root):
        order, ids, nodes = [root], {root: 0}, []
        for index in order:
            self.work -= 1 + len(self.links[index])
            if self.work < 0:
                return None
            links = []
            for edge in self.links[index]:
                ref = edge["ref"]
                if ref not in ids:
                    ids[ref] = len(order)
                    order.append(ref)
                links.append(dict(edge, ref=ids[ref]))
            nodes.append([self.nodes[index], links])
        return identity(nodes)

    def describe(self, index):
        if _number(index, self.size - 1) is None:
            return dict(type_key=None, type_kind="unknown", type_name="", scope=None, size=None)
        node = self.nodes[index]
        return dict(type_key=self.keys[index], type_kind=node["type_kind"], type_name=node["name"],
                    scope=node["scope"], size=node["size"])

    def definitions(self):
        for index, (node, edges, key) in enumerate(zip(self.nodes, self.links, self.keys)):
            members, target, result, args = [], None, None, []
            for edge in edges:
                info = self.describe(edge["ref"])
                if edge["role"] == "target":
                    target = info["type_key"]
                elif edge["role"] == "prototype-return":
                    result = info["type_key"]
                elif edge["role"] == "prototype-parameter":
                    args.append(dict(name=edge["name"], type_key=info["type_key"]))
                else:
                    members.append(dict({k: v for k, v in edge.items() if k not in ("ref", "role")},
                                        type_key=info["type_key"]))
            row = dict(node, origin="engine", catalog_index=index, type_key=key,
                       partial=self.partial or len(members) > 12 or len(args) > 12,
                       members=members[:12], target_key=target)
            if node["type_kind"] == "function":
                row.update(return_key=result, arguments=args[:12])
            if node["type_kind"] == "enum" and len(node["values"]) > 12:
                row.update(values=node["values"][:12], partial=True)
            yield row

    def uses(self):
        for owner, links in enumerate(self.links):
            for edge in links:
                row = self.describe(edge["ref"])
                yield dict(row, name=edge.get("name", ""), origin="engine", role=edge["role"],
                           index=edge["index"], owner_key=self.keys[owner],
                           owner_name=self.nodes[owner]["name"], offset=edge.get("offset"),
                           member_size=edge.get("size"), partial=self.partial or not row["type_key"])


def _variables(body, record, graph, reasons):
    variables = record.get("variables", [])
    if not isinstance(variables, list):
        variables = []
        reasons.add("catalog-partial")
    roles = {"return": [], "parameter": [], "local": []}
    if len(variables) > 256:
        reasons.add("catalog-partial")
    for variable in variables[:256]:
        if not isinstance(variable, dict) or variable.get("role") not in roles:
            reasons.add("catalog-partial")
            continue
        role = variable["role"]
        info = graph.describe(variable.get("ref"))
        if not info["type_key"]:
            reasons.add("catalog-partial")
        roles[role].append(dict(info, role=role, index=None, origin=_origin(variable),
                                name=_text(variable.get("name")), owner_key=None,
                                partial=graph.partial or info["type_key"] is None))
    if len(roles["return"]) != 1:
        reasons.add("missing-return")
    n = len(roles["parameter"])
    counts, params = body.get("parameter_counts") or {}, body.get("parameters") or []
    ordered = (type(counts.get("high")) is int and counts["high"] == n
               and type(counts.get("database")) is int and counts["database"] in (0, n)
               and isinstance(params, list) and len(params) == n
               and all(isinstance(p, dict) and _number(p.get("index")) == i for i, p in enumerate(params)))
    if not ordered:
        reasons.add("parameter-order")
    for i, row in enumerate(roles["parameter"]):
        if ordered:
            row["index"] = i
        else:
            row["partial"] = True
    return roles, ordered


def _accesses(body, params, ordered, reasons):
    source = body.get("accesses")
    if not isinstance(source, dict) or not isinstance(source.get("items"), list):
        reasons.add("accesses-unavailable")
        return
    if source.get("partial") or source.get("unresolved"):
        reasons.add("accesses-partial")
    if not source["items"]:
        return
    facts = refine(body)
    if len(facts["fields"]) != len(source["items"]):
        reasons.add("accesses-partial")
    for entry in facts["fields"]:
        position = entry["parameter"]
        base = params[position] if ordered and position < len(params) else {}
        layout = entry.get("layout") if base.get("type_key") and not base["partial"] else None
        if layout and layout["status"] not in ("exact", "indexed", "relative"):
            layout = None
        name = ""
        if layout:
            name = next((_text(step["name"]) for step in reversed(layout["path"])
                         if step["kind"] == "member"), "")
        site = {key: entry[key] for key in ("operation", "opcode", "address", "lines", "parameter",
                                            "size", "offset", "scale", "overlap", "read_write")}
        yield dict(site, name=name, origin="operation", access=entry["kind"],
                   type_key=base.get("type_key"), type_name=base.get("type_name", ""),
                   layout=layout, partial=bool(facts["partial"] or not base))


def _item(kind, row, owner):
    terms = [row.get(k) for k in ("name", "type_name", "owner_name", "role", "access", "type_kind", "origin")]
    terms = [owner, *[t for t in terms if t]]
    if kind == "functions":
        terms.append(row["signature"])
        terms.extend(v["type_name"] for v in [row["return"], *row["parameters"]] if v)
    elif kind == "types":
        terms.extend(field["name"] for field in row["members"])
    if row.get("offset") is not None:
        terms.extend([str(row["offset"]), hex(row["offset"])])
    search = "\n".join(terms).casefold()[:1024]
    data = dump({k: v for k, v in row.items() if k != "type_key"})
    token = bytes.fromhex(row["type_key"]) if row.get("type_key") else None
    # Charge index keys and row overhead as well as UTF-8 data, including
    # duplicate type candidates. Physical growth is checked at publication.
    cost = len(search.encode()) + len(data.encode()) + (320 if token else 192)
    return cost, (_KINDS[kind], token, search, data)


def _links(row, available):
    """Omitted definitions must not leave clickable, unresolvable type links."""
    for item in [row, *row.get("members", ()), *row.get("arguments", ())]:
        for key in ("target_key", "return_key", "owner_key", "type_key"):
            if item.get(key) and item[key] not in available:
                item[key] = None
                row["partial"] = True
                if key == "type_key" and "scope" in item:
                    item["scope"] = None


def _records(source, blob, version):
    """Build rows for one recorded body, preserving independent failures."""
    reasons, records, charge = set(), [], 256
    name, signature = _text(source["name"]), _text(source["signature"], 512)
    function = {"name": name, "signature": signature, "origin": "engine",
                "return": None, "parameters": [], "parameter_count": None, "locals_count": None}
    if name != source["name"] or signature != source["signature"]:
        reasons.add("label-limit")
    if source["status"] != "ok":
        reasons.add("body-partial")
    skipped = False
    try:
        if source["status"] not in ("ok", "partial") or not blob:
            raise ValueError("Unavailable body")
        body = _unpack(blob)
        if (body["address"] != source["address"] or body["rva"] != source["rva"]
                or body["status"] != source["status"]):
            raise ValueError("Stale body")
        record = body.get("type_info")
        if not isinstance(record, dict):
            reasons.add("catalog-unavailable")
            record = {}
        graph = _Graph(record, version, _fingerprint(source).hex())
        if graph.partial:
            reasons.add("catalog-partial")
        variables, ordered = _variables(body, record, graph, reasons)
        params, results = variables["parameter"], variables["return"]
        if len(params) > 16:
            reasons.add("parameter-limit")
        function.update(parameters=params[:16], parameter_count=len(params) if ordered else None,
                        locals_count=len(variables["local"]))
        function["return"] = results[0] if len(results) == 1 else None
        header, _ = _item("functions", function, name)
        charge += header + 512
        definitions, available, estimate = [], set(), charge
        for node in graph.definitions():
            cost, _ = _item("types", node, name)
            if estimate + cost > _BODY_BYTES or len(definitions) + 1 >= _BODY_ROWS:
                reasons.add("body-limit")
                continue
            definitions.append(node)
            available.add(node["type_key"])
            estimate += cost
        fields = list(_accesses(body, params, ordered, reasons))
        for row in [*results, *params]:
            _links(row, available)
        for kind, entries in (("types", definitions), ("uses", results), ("uses", params),
                              ("fields", fields), ("uses", graph.uses()), ("uses", variables["local"])):
            for row in entries:
                _links(row, available)
                cost, item = _item(kind, row, name)
                if charge + cost > _BODY_BYTES or len(records) + 1 >= _BODY_ROWS:
                    reasons.add("body-limit")
                    break
                records.append(item)
                charge += cost
        charge -= header + 512
    except _BAD:
        reasons.add("body-unavailable")
        skipped, records, charge = True, [], 256
        function.update(parameters=[], parameter_count=None, locals_count=None)
        function["return"] = None
    function.update(partial=bool(reasons), reasons=sorted(reasons))
    cost, item = _item("functions", function, name)
    if charge + cost > _BODY_BYTES:
        raise ValueError("A declaration record exceeded its size limit.")
    return dict(fid=source["fid"], fingerprint=_fingerprint(source), rows=[item, *records],
                charge=charge+cost, partial=int(bool(reasons)), skipped=int(skipped))


class _Stop(Exception):
    pass


def _stop_if_requested(cancelled):
    if cancelled and cancelled():
        raise _Stop("cancelled")


def _reserve(store):
    try:
        deep_inputs.space(store.root, _SPACE)
    except (OSError, RuntimeError):
        raise _Stop("low-space") from None


def _batch(db, state, limit, cancelled):
    """Scan only a small fid interval, including any pending or previously processed rows."""
    rows = db.execute("""SELECT f.fid,f.rva,f.address,f.name,f.signature,f.status,f.completed,
                                d.fingerprint,length(b.payload) AS packed
           FROM functions f LEFT JOIN declaration_sources d ON d.did=? AND d.fid=f.fid
           LEFT JOIN bodies b ON b.fid=f.fid
           WHERE f.mid=? AND f.fid>? ORDER BY f.fid LIMIT ?""",
                      (state["did"], state["mid"], state["after"], _FIDS+1)).fetchall()
    staged, count, packed = [], 0, 0
    for row in rows[:_FIDS]:
        _stop_if_requested(cancelled)
        if row["fingerprint"] is not None or row["status"] == "pending":
            staged.append((row, None, False))
            continue
        size = row["packed"] or 0
        if count >= limit or (0 < size <= _PACKED and packed + size > _BATCH_INPUT):
            break
        blob = None
        if row["status"] in ("ok", "partial") and 0 < size <= _PACKED:
            blob = db.execute("SELECT payload FROM bodies WHERE fid=?", (row["fid"],)).fetchone()[0]
            packed += size
        staged.append((row, blob, True))
        count += 1
    return staged, len(staged) == len(rows)


def _prepare(state, staged, exhausted, cancelled):
    bundle, used, count, scanned = [], 0, 0, 0
    after = state["after"]
    deadline = time.monotonic() + .075
    for row, blob, fresh in staged:
        _stop_if_requested(cancelled)
        if fresh:
            if bundle and time.monotonic() >= deadline:
                break
            record = _records(row, blob, state["version"])
            if used + record["charge"] > _BATCH_BYTES or count + len(record["rows"]) > _BATCH_ROWS:
                break
            bundle.append(record)
            used += record["charge"]
            count += len(record["rows"])
        after = row["fid"]
        scanned += 1
    wrapped = exhausted and scanned == len(staged)
    return dict(records=bundle, after=0 if wrapped else after, wrapped=wrapped, charge=used, scanned=scanned)


def _publish(db, pid, expected, batch, cancelled):
    db.execute("PRAGMA busy_timeout=0")
    db.execute("BEGIN IMMEDIATE")
    _, current, *_ = _scope(db, pid, expected["mid"])
    if not current or any(current[k] != expected[k] for k in ("version", "did", "serial", "after")):
        raise _Stop("stale")
    records = batch["records"]
    if records:
        marks = {record["fid"]: record["fingerprint"] for record in records}
        slots = ",".join("?" for _ in marks)
        rows = db.execute(f"""SELECT fid,rva,address,name,signature,status,completed FROM functions
                               WHERE mid=? AND fid IN ({slots})""", (current["mid"], *marks))
        if marks != {r["fid"]: _fingerprint(r) for r in rows}:
            raise _Stop("stale")
    pages = db.execute("PRAGMA main.page_count").fetchone()[0]
    did = current["did"] or db.execute(
        "INSERT INTO declaration_runs(mid,version) VALUES(?,?)", (current["mid"], current["version"])).lastrowid
    for record in records:
        _stop_if_requested(cancelled)
        bid = db.execute("INSERT INTO declaration_sources(did,fid,fingerprint) VALUES(?,?,?)",
                         (did, record["fid"], record["fingerprint"])).lastrowid
        db.executemany("""INSERT INTO declaration_items(did,bid,kind,token,search,data)
                          VALUES(?,?,?,?,?,?) ON CONFLICT(did,token) WHERE kind=1 DO NOTHING""",
                       ((did, bid, *row) for row in record["rows"]))
    total = expected["indexed"] + len(records)
    start, target, stalled = expected["pass_start"], expected["pass_target"], -1
    if batch["wrapped"]:
        # A priority request can finish an earlier fid after we passed it.
        # Rescan from the start before declaring a counter discrepancy.
        if total < current["available"] and start == total and current["available"] == target:
            stalled = target
        start, target = total, current["available"]
    db.execute("""UPDATE declaration_runs SET after_fid=?,serial=serial+1,indexed=?,
                  partial=partial+?,skipped=skipped+?,charge=charge+?,pass_start=?,pass_target=?,stalled=?
                  WHERE did=?""", (batch["after"], total, sum(r["partial"] for r in records),
                                   sum(r["skipped"] for r in records), batch["charge"], start, target, stalled, did))
    growth = db.execute("PRAGMA main.page_count").fetchone()[0] - pages
    if growth * db.execute("PRAGMA main.page_size").fetchone()[0] > 4 * 1024 * 1024:
        raise _Stop("limit")
    _stop_if_requested(cancelled)


def advance(store, pid, module=None, *, limit=32, enabled=True, cancelled=None):
    """Publish one bounded batch. Busy, stale or interrupted work can be retried."""
    answer = dict(profile=PROFILE, enabled=enabled is True, status="disabled", module=module,
                  progress=_empty(), scanned=0, written=0, bytes_written=0, limited=False)
    if enabled is not True:
        return answer
    if not _number(limit, 64):
        raise ValueError("Choose a step of 1 through 64 functions.")
    try:
        _stop_if_requested(cancelled)
        with store.db() as db:
            db.execute("BEGIN")
            totals, current, *_ = _scope(db, pid, module)
            answer["progress"] = totals
            if current is None:
                return dict(answer, status="stalled" if totals["remaining"] else "caught-up")
            answer["module"] = current["mid"]
            _reserve(store)
            staged, exhausted = _batch(db, current, limit, cancelled)
        batch = _prepare(current, staged, exhausted, cancelled)
        _stop_if_requested(cancelled)
        _reserve(store)
        with store.db() as db:
            _publish(db, pid, current, batch, cancelled)
    except _Stop as exc:
        return dict(answer, status=str(exc), limited=str(exc) in ("limit", "low-space"))
    except sqlite3.OperationalError as exc:
        status = {sqlite3.SQLITE_BUSY: "busy", sqlite3.SQLITE_LOCKED: "busy",
                  sqlite3.SQLITE_FULL: "low-space"}.get(getattr(exc, "sqlite_errorcode", 0) & 255)
        if not status:
            raise
        return dict(answer, status=status, limited=status == "low-space")
    with store.db() as db:
        db.execute("BEGIN")
        totals, pending, *_ = _scope(db, pid, module)
    status = ("advanced" if pending else "stalled") if totals["remaining"] else "caught-up"
    return dict(answer, progress=totals, scanned=batch["scanned"], written=len(batch["records"]),
                bytes_written=batch["charge"], status=status, limited=bool(totals["remaining"]))


def _item_at(db, rid, did, mid, module_name, kind):
    row = db.execute("""SELECT i.token,i.data,s.fingerprint,f.fid,f.name,f.signature,
                               f.status,f.completed,f.rva,f.address
                          FROM declaration_items i JOIN declaration_sources s ON s.bid=i.bid AND s.did=i.did
                          JOIN functions f ON f.fid=s.fid
                         WHERE i.rid=? AND i.did=? AND i.kind=? AND f.mid=?""", (rid, did, _KINDS[kind], mid)).fetchone()
    if not row or row["fingerprint"] != _fingerprint(row):
        raise ValueError("A declaration source changed. Refresh the project.")
    ref = dict(module=mid, module_name=module_name, rva=row["rva"], address=row["address"],
               name=_text(row["name"]), status=row["status"])
    return dict(json.loads(row["data"]), ref=ref, kind=kind,
                type_key=row["token"].hex() if row["token"] else None)


def page(db, pid, kind="functions", module=None, q="", type_key=None, cursor=None, limit=40, *, enabled=True):
    """Use a read transaction. The cursor freezes both publication and project membership."""
    answer = dict(profile=PROFILE, enabled=enabled is True, kind=kind, status="disabled",
                  progress=_empty(), items=[], next=None, snapshot=None, scanned=0, limited=False)
    if enabled is not True:
        return answer
    if (not isinstance(kind, str) or kind not in _KINDS or not _number(limit, 100)
            or not isinstance(q, str) or len(q) > 128 or any(not ch.isprintable() for ch in q)):
        raise ValueError("Choose a declaration view, a single search line and a page of 1 through 100 rows.")
    if type_key is not None and (kind == "functions" or not isinstance(type_key, str) or not _KEY.fullmatch(type_key)):
        raise ValueError("Choose a recorded type in this image.")
    query = q.strip().casefold()
    scope = (PROFILE, pid, module, kind, query, type_key)
    high, runs = db.execute("""SELECT coalesce((SELECT max(rid) FROM declaration_items),0),
                               coalesce((SELECT max(did) FROM declaration_runs),0)""").fetchone()
    ceiling, through, start, after = high, runs, 0, 0
    if cursor is not None:
        ceiling, through, start, after, first, second = unpack_cursor(scope, cursor, 6)
        if ceiling > high or through > runs or after > ceiling:
            raise ValueError("This page no longer exists. Refresh the results.")
    totals, _, modules, following, signature = _scope(db, pid, module, start, through)
    stamp = (int(signature[:15], 16), int(signature[15:], 16))
    if cursor is not None and stamp != (first, second):
        raise ValueError("The project snapshot changed. Refresh the declarations.")
    answer.update(status="ready", progress=totals, snapshot=identity(PROFILE, signature, through, ceiling))
    budget = _PAGE_BYTES - 2048

    def more(position, previous, *, limited=False):
        return dict(answer, next=pack_cursor(scope, ceiling, through, position, previous, *stamp),
                    limited=limited)

    for position, did, mid, module_name in modules:
        previous = after if position == start else 0
        while True:
            remaining = _PAGE_SCAN - answer["scanned"]
            if remaining <= 0:
                return more(position, previous, limited=True)
            size = min(256 if query else limit+1, remaining)
            key_filter = " AND token=?" if type_key else ""
            args = [did, _KINDS[kind], previous, ceiling]
            if type_key:
                args.append(bytes.fromhex(type_key))
            rows = db.execute("""SELECT rid,search FROM declaration_items
                                  WHERE did=? AND kind=? AND rid>? AND rid<=?""" + key_filter +
                              " ORDER BY rid LIMIT ?", (*args, size+1)).fetchall()
            for row in rows[:size]:
                if not query or query in row["search"]:
                    if len(answer["items"]) == limit:
                        return more(position, previous)
                    item = _item_at(db, row["rid"], did, mid, module_name, kind)
                    cost = len(dump(item).encode()) + 2
                    if cost > budget:
                        if not answer["items"]:
                            raise ValueError("An indexed record exceeds the page limit.")
                        return more(position, previous, limited=True)
                    budget -= cost
                    answer["items"].append(item)
                answer["scanned"] += 1
                previous = row["rid"]
            if len(rows) <= size:
                break
    return more(following, 0, limited=True) if following is not None else answer
