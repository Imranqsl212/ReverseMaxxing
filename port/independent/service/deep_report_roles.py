# SPDX-License-Identifier: MIT
"""Disambiguate one same-name export and its verified import thunk.

A symbol spelling or a preferred file name cannot choose between the two.
Require the same declared relationship, in the same direction, on both
sides. A role match selects a candidate only. The caller still has to
compare independently indexed bodies and keep unresolved observations.
"""
import json
import re

from .deep_index import identity


_SYMBOLS = """
    SELECT s.mid,m.sha256,m.profile,m.architecture,m.format,m.stage,m.incomplete,m.blocked,
           CASE WHEN length(CAST(m.metadata AS blob))<=65536 THEN m.metadata END AS metadata,
           f.rva,f.namespace,f.exported,f.thunk,p.profile AS project_profile,p.ready,p.linked
    FROM members AS s JOIN projects AS p ON p.id=s.pid
    CROSS JOIN modules AS m ON m.mid=s.mid
    CROSS JOIN functions AS f INDEXED BY by_name ON f.mid=s.mid AND f.name=?
    WHERE s.pid=? LIMIT 3"""
_IMPORT = """
    SELECT e.eid,e.site,e.target,e.kind,e.symbol,e.library,
           CASE WHEN length(CAST(e.raw AS blob))<=8192 THEN e.raw END AS raw,
           b.status,b.target_mid,b.target_rva,
           CASE WHEN length(CAST(b.candidates AS blob))<=16384 THEN b.candidates END AS info
    FROM edges AS e INDEXED BY edge_source
    LEFT JOIN bindings AS b ON b.pid=? AND b.eid=e.eid
    WHERE e.mid=? AND e.source=? ORDER BY e.eid LIMIT 2"""


def _record(text):
    try:
        obj = json.loads(text) if isinstance(text, str) else None
    except (ValueError, RecursionError):
        return {}
    return obj if isinstance(obj, dict) else {}


def _single(items):
    if isinstance(items, list) and len(items) == 1 and isinstance(items[0], dict):
        return items[0]
    return {}


def _compatible(row, fn, image):
    return (row["linked"] and row["ready"] and row["stage"] in ("bodies", "complete")
            and not row["blocked"] and not row["incomplete"] and row["namespace"] == fn["namespace"]
            and row["project_profile"] == row["profile"] == image["profile"]
            and row["format"] == image["format"] and row["architecture"] == image["architecture"]
            and isinstance(row["sha256"], str) and re.fullmatch("[0-9a-f]{64}", row["sha256"])
            and row["mid"] == identity(row["profile"], row["sha256"], row["architecture"], row["format"]))


def _link(edge, source, dest, name, library):
    raw, binding = _record(edge["raw"]), _record(edge["info"])
    place = source["rva"]
    goal = dest["mid"], dest["rva"]
    if (edge["kind"] != "import" or edge["target"] is not None or edge["site"] != place
            or edge["symbol"] != name or edge["library"] != library or edge["status"] != "linked"
            or (edge["target_mid"], edge["target_rva"]) != goal
            or raw.get("kind") != "import" or raw.get("origin") != "Ghidra thunk"
            or raw.get("computed") is not False or raw.get("target") is not None
            or any(raw.get(key) != place for key in ("source", "site", "via_thunk"))
            or binding.get("status") != "linked" or binding.get("truncated") is not False
            or binding.get("conflicts") != []
            or (binding.get("target_mid"), binding.get("target_rva")) != goal):
        return None
    supplier = _single(binding.get("candidates"))
    declaration = _single(binding.get("declarations"))
    if ((supplier.get("mid"), supplier.get("rva")) != goal
            or supplier.get("catalog_status") != "ready" or supplier.get("known_function") is not True
            or supplier.get("library_origin") != "install-name"
            or supplier.get("architecture") != dest["architecture"] or supplier.get("format") != dest["format"]):
        return None
    version = raw.get("version")
    if not isinstance(version, str):
        return None
    # Ordinals, case folding and library aliases require separate evidence.
    for record in (raw, supplier, declaration):
        if (record.get("symbol") != name or record.get("library") != library
                or record.get("version") != version or record.get("ordinal") is not None):
            return None
    return version


def _pair(db, pid, fn, image):
    # Bound the additional name lookups even on a very large application.
    if db.execute("SELECT 1 FROM members WHERE pid=? LIMIT 1 OFFSET 128", (pid,)).fetchone():
        return None
    rows = db.execute(_SYMBOLS, (fn["name"], pid)).fetchall()
    if len(rows) != 2 or any(not _compatible(row, fn, image) for row in rows):
        return None
    roles = {(row["thunk"], row["exported"]):row for row in rows}
    if set(roles) != {(1, 0), (0, 1)}:
        return None
    source, dest = roles[1, 0], roles[0, 1]
    importer, provider = (_record(row["metadata"]) for row in (source, dest))
    owner, library = importer.get("install_name"), provider.get("install_name")
    dependencies = importer.get("dependencies")
    if (source["mid"] == dest["mid"] or owner == library or not isinstance(dependencies, list)
            or any(not isinstance(label, str) or not label or len(label) > 512 for label in (owner, library))
            or dependencies.count(library) != 1):
        return None
    # Inspect all edge kinds. A second outgoing edge prevents selection.
    edges = db.execute(_IMPORT, (pid, source["mid"], source["rva"])).fetchall()
    if len(edges) != 1:
        return None
    version = _link(edges[0], source, dest, fn["name"], library)
    if version is None:
        return None
    evidence = dict(thunk=dict(module=source["mid"], rva=source["rva"]),
                    export=dict(module=dest["mid"], rva=dest["rva"]), edge=edges[0]["eid"])
    return (owner, library, version), evidence


def resolve(db, pid, other, fn, image, options):
    """Resolve only this exact two-way collision. Return no preference otherwise."""
    role = {(1, 0):"thunk", (0, 1):"export"}.get((fn["thunk"], fn["exported"]))
    if len(options) != 2 or not role or options[0]["module"] == options[1]["module"]:
        return None
    left = _pair(db, pid, fn, image)
    if not left or left[1][role] != dict(module=fn["mid"], rva=fn["rva"]):
        return None
    right = _pair(db, other, fn, image)
    if not right or left[0] != right[0]:
        return None
    for row in options:
        if right[1][role] == dict(module=row["module"], rva=row["rva"]):
            return row, dict(role=role, before=left[1], after=right[1])
    return None
