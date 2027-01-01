# SPDX-License-Identifier: MIT
"""Shareable observations use digests and offsets. Private notes and code stay local."""
from __future__ import annotations

import hashlib
import json
import re

from . import deep_catalog, deep_compare, deep_graph, deep_views
from .deep_index import dump, hexadecimal, pack_cursor, unpack_cursor
from .deep_inputs import MAX_MANIFEST, verify_slice
from .deep_store import member, one, project

FORMAT = "rmx-deep-manifest-v1"


def _images(db, pid):
    return db.execute("""SELECT m.mid,m.sha256,m.size,m.format,m.architecture,m.known,m.successful,
              m.partial,m.errors,m.skipped,m.coverage,m.incomplete,m.stage,m.direct,m.other,s.resolved,
              m.snapshot FROM members s JOIN modules m USING(mid) WHERE s.pid=? ORDER BY m.mid""", (pid,))


def _image_key(row):
    return [row["sha256"], row["architecture"], row["format"]]


def _digest(keys):
    return hashlib.sha256(dump(sorted(keys)).encode()).hexdigest()


def _public_ref(ref):
    return {"module": ref["module"], "rva": ref["rva"]} if ref else None


def report(db, pid):
    from . import deep_call_checks, deep_questions
    summary = deep_views.status(db, pid)
    public = {k: summary[k] for k in ("profile", "status", "phase", "files", "bytes", "modules",
                                       "loaded", "indexed", "linked", "selection", "external_placeholders",
                                       *deep_views.FIELDS)}
    public["gaps"] = [{k: gap[k] for k in ("module", "rva", "size")} for gap in summary["gaps"]]
    public["early"] = deep_catalog.early(db, pid)
    # Do not copy free-form module metadata, raw diagnostics or user titles.
    result = {"format": FORMAT, "summary": public, "images": [], "observations": [], "references": [],
              "counts_scope": "Engine totals count detected functions. Early starts can be fragments. "
                              "Byte counts use the union of attributed executable ranges.",
              "reference_scope": "Selected function, up to 20 incoming and 20 outgoing static calls.",
              "omitted": ["file contents", "source and pseudocode", "names and paths", "notes", "conversation"]}
    for row in _images(db, pid):
        result["images"].append(_image_key(row))
        if len(result["observations"]) < 10_000:
            entry = {k: row[k] for k in ("mid", "size", "known", "successful", "partial", "errors", "skipped",
                                          "incomplete", "stage", "snapshot", "direct", "other", "resolved")}
            entry.update(coverage=json.loads(row["coverage"]))
            result["observations"].append(entry)
    result["observations_clipped"] = len(result["observations"]) < len(result["images"])
    result["inventory"] = _digest(result["images"])
    target = summary["selection"]
    if target and target["rva"] is not None:
        for direction in ("in", "out"):
            page = deep_graph.edges(db, pid, **target, direction=direction, limit=20)
            result["more_" + direction] = bool(page["next"])
            for row in page["items"]:
                result["references"].append({"source": _public_ref(row["source"]), "site": row["site"],
                     "target": _public_ref(row["target"]), "kind": row["kind"], "status": row["status"],
                     "alternatives": len(row["candidates"]), "clipped": row["truncated"]})
    checks = deep_questions.saved(db, pid, limit=20, public=True)
    result.update(questions=checks["items"], questions_clipped=bool(checks["next"]))
    paths = deep_call_checks.saved(db, pid, limit=20, public=True)
    result.update(call_checks=paths["items"], call_checks_clipped=bool(paths["next"]))
    if len(dump(result).encode()) > MAX_MANIFEST:
        result.update(call_checks=[], call_checks_clipped=bool(paths["items"]))
    if len(dump(result).encode()) > MAX_MANIFEST:
        result.update(questions=[], questions_clipped=bool(checks["items"]))
    if len(dump(result).encode()) > MAX_MANIFEST:
        result.update(observations=[], observations_clipped=True)
    if len(dump(result).encode()) > MAX_MANIFEST:
        raise ValueError("The selected manifest is too large. Choose a smaller module set.")
    return result


def verify(db, pid, data):
    if (not isinstance(data, dict) or data.get("format") != FORMAT or not isinstance(data.get("summary"), dict)
            or not isinstance(data.get("images"), list)):
        raise ValueError("Choose a Deep Analysis manifest.")
    expected = set()
    for key in data["images"]:
        if (not isinstance(key, list) or len(key) != 3 or not all(isinstance(s, str) for s in key)
                or not re.fullmatch("[0-9a-f]{64}", key[0]) or not 1 <= len(key[1]) <= 64
                or key[2] not in ("ELF", "PE", "Mach-O")):
            raise ValueError("Invalid image identity in manifest.")
        expected.add(tuple(key))
    if len(expected) != len(data["images"]) or data.get("inventory") != _digest(expected):
        raise ValueError("The recorded module inventory has changed.")
    actual = {tuple(_image_key(row)) for row in _images(db, pid)}
    return {"matches": actual == expected and bool(expected),
            "profile_matches": project(db, pid)["profile"] == data["summary"].get("profile"),
            "missing": sorted(k[0] for k in expected - actual), "extra": sorted(k[0] for k in actual - expected),
            "matched": len(actual & expected), "modules": len(expected)}


def _progress(recorded, local, early):
    """Compare selected counters at a single read snapshot. Report values are claims."""
    def count(value):
        return type(value) is int and 0 <= value <= 2**63 - 1

    result = {}
    def include(previous, current, fields):
        for key in fields:
            if count(previous.get(key)) and count(current.get(key)):
                result[key] = [str(previous[key]), str(current[key])]

    outcomes = ("successful", "partial", "errors", "skipped", "remaining")
    for source in (recorded, local):
        if (not all(count(source.get(key)) for key in ("known", *outcomes))
                or source["known"] != sum(source[key] for key in outcomes)):
            break
    else:
        include(recorded, local, ("known", *outcomes))
    include(recorded, local, ("links", "unresolved"))
    coverage = ("covered", "unknown", "executable")
    if all(all(count(d.get(k)) for k in coverage) and d["covered"] + d["unknown"] == d["executable"]
           for d in (recorded, local)):
        include(recorded, local, coverage)
    prior = recorded.get("early")
    if isinstance(prior, dict) and prior.get("catalog_profile") == early["catalog_profile"]:
        include(prior, early, ("starts",))
        if early["decoder_profile"] and prior.get("decoder_profile") == early["decoder_profile"]:
            for key, fields in (("range_modules", ("frames", "direct", "limited")), ("import_modules", ("sites",))):
                if all(count(d.get(key)) and d[key] > 0 for d in (prior, early)):
                    include(prior, early, fields)
    return result


def verify_local(store, pid, data, stopped):
    """Check each matching image against the actual staged bytes, with bounded reads.

    The manifest never supplies a filesystem path. The index snapshot is released
    before scanning images to avoid pinning the WAL during background analysis.
    """
    with store.db() as db:
        db.execute("BEGIN")
        result = verify(db, pid, data)
        expected = set(map(tuple, data["images"]))
        records = [(row["sha256"], row["size"]) for row in _images(db, pid)
                   if tuple(_image_key(row)) in expected]
        progress = None
        if result["matches"] and result["profile_matches"]:
            progress = _progress(data["summary"], deep_views.status(db, pid), deep_catalog.early(db, pid))
    missing, changed = [], []
    for digest, size in records:
        if stopped():
            raise InterruptedError("Check stopped.")
        try:
            path = store.blob({"sha256": digest, "size": size})
            verify_slice(path, size, digest, stopped)
        except InterruptedError:
            raise
        except OSError:
            missing.append(digest)
        except ValueError:
            changed.append(digest)
    result["matches"] = result["matches"] and not missing and not changed
    result["matched"] -= len(missing) + len(changed)
    if result["matches"] and progress:
        result["progress"] = progress
    return dict(result, unavailable=sorted(missing), changed=sorted(changed))


def _alternatives(db, pid, fn, other):
    """Search for a counterpart without assuming equal addresses across revisions."""
    if db.execute("SELECT 1 FROM members WHERE pid=? AND mid=?", (other, fn["mid"])).fetchone():
        return [deep_views.reference(db, other, fn["mid"], fn["rva"])], None
    if not fn["name"] or re.fullmatch(r"(?:FUN|thunk_FUN|SUB|LAB)_[0-9a-f]+", fn["name"], re.I):
        return [], None
    module = member(db, pid, fn["mid"])
    rows = db.execute("""SELECT f.mid AS module,f.rva,f.address,f.name,s.name AS module_name
             FROM members s JOIN modules m USING(mid) JOIN functions f USING(mid)
             WHERE s.pid=? AND m.format=? AND m.architecture=? AND f.name=? AND f.namespace=?
             ORDER BY (s.name=?) DESC,s.rank,f.fid LIMIT 17""",
                      (other, module["format"], module["architecture"], fn["name"],
                       fn["namespace"], module["name"])).fetchall()
    options = [dict(row) for row in rows]
    if len(options) == 2:
        from .deep_report_roles import resolve
        preference = resolve(db, pid, other, fn, module, options)
        if preference:
            return [preference[0]], preference[1]
    return options, None


def _surroundings(db, pid, ref):
    result = {}
    for direction, name, end in (("in", "callers", "source"), ("out", "callees", "target")):
        edges = deep_graph.edges(db, pid, ref["module"], ref["rva"], direction=direction, limit=32)
        result[name] = [edge[end]["name"] for edge in edges["items"]
                        if edge["status"] == "linked" and edge[end] and
                        not re.match(r"^(?:FUN|thunk_FUN|SUB|LAB)_", edge[end]["name"])]
    return result


def _observed(db, pid, ref):
    if not ref:
        return None
    record = deep_views.body(db, pid, ref["module"], ref["rva"])
    if not record:
        return None
    return dict(record, name=ref["name"], rva=ref["rva"],
                module_sha256=member(db, pid, ref["module"])["sha256"],
                correspondence={"relationship": "unique", "alternatives": 0, **_surroundings(db, pid, ref)})


def _targets(db, pid, ref):
    rows = db.execute("""SELECT e.symbol,e.kind,b.status,b.target_mid,b.target_rva FROM edges e
                        LEFT JOIN bindings b ON b.eid=e.eid AND b.pid=?
                        WHERE e.mid=? AND e.source=? AND e.target IS NULL ORDER BY e.eid LIMIT 257""",
                      (pid, ref["module"], ref["rva"])).fetchall()
    return [tuple(x) for x in rows]


def _match(db, pid, other, fn, support=None, details=False):
    before = deep_views.reference(db, pid, fn["mid"], fn["rva"])
    options, roles = _alternatives(db, pid, fn, other)
    after = options[0] if len(options) == 1 else None
    row = {"before": before, "after": after, "alternatives": options[:16] if not after else [],
           "truncated": len(options) > 16, "status": "unknown", "conflicts": [], "evidence": [],
           "limits": [], "differences": [], "suggestion": "Check the calling and called functions in both builds."}
    if not after:
        row["conflicts"] = ["No unique candidate. A function may have moved, split or been inlined."]
        return row
    if roles:
        row["role_match"] = roles
        row["evidence_keys"] = ["binding-role"]
        row["evidence"].append("Both builds link the import thunk to the declared export. The selected roles agree.")
    if before["module"] == after["module"]:
        from .deep_page_hints import LOCAL_EVIDENCE
        left, right = (_targets(db, arm, before) for arm in (pid, other))
        row["evidence"] = [LOCAL_EVIDENCE]
        if left != right or len(left) > 256:
            row.update(status="review", conflicts=["External bindings differ or the local review is incomplete."])
        elif not project(db, pid)["linked"] or not project(db, other)["linked"]:
            row["limits"] = ["Bindings are still pending."]
        else:
            row.update(status="stable", limits=[deep_compare.DIRECT_SCOPE])
        return deep_compare.with_dependencies(db, pid, other, row) if details else row
    if not details:
        if not roles:
            row["evidence"].append("One candidate shares the symbol, namespace and architecture.")
        row.update(status="review", limits=["Open the pair for the body and data-flow comparison."])
        return row
    left, right = _observed(db, pid, before), _observed(db, other, after)
    if not left or not right:
        row["conflicts"] = ["Both indexed bodies are required."]
        return row
    extra = None
    if support:
        candidates, extra_roles = _alternatives(db, pid, fn, support)
        extra = _observed(db, support, candidates[0]) if len(candidates) == 1 else None
        if extra and extra_roles:
            row["support_role_match"] = extra_roles
    compared = deep_compare.compare(left, right, support=extra)
    compared["evidence"].extend(row["evidence"])
    compared["evidence_keys"].extend(row.get("evidence_keys", ()))
    row.update(compared)
    if support and not extra:
        row["limits"].append("No unique indexed supporting body.")
    return row


def inventory_changes(db, pid, other, side="before", cursor=None, limit=60):
    """List named functions without a same-name candidate in the other index.

    Renames, inlining and incomplete catalogs can produce the same result.
    A missing name is never proof that a function was added or removed.
    """
    project(db, pid)
    project(db, other)
    if pid == other or side not in ("before", "after") or not 1 <= limit <= 200:
        raise ValueError("Choose two builds, a side, and 1 to 200 results.")
    source, target = (pid, other) if side == "before" else (other, pid)
    context = ("inventory-changes", pid, other, side)
    if cursor:
        high, last = unpack_cursor(context, cursor, 2)
    else:
        high = db.execute("SELECT coalesce(max(fid),0) FROM functions").fetchone()[0]
        last = 0

    def ready(p):
        info = project(db, p)
        modules = db.execute("""SELECT count(*),sum(m.stage IN ('open','functions') OR m.incomplete OR m.blocked)
            FROM members s JOIN modules m USING(mid) WHERE s.pid=?""", (p,)).fetchone()
        unsupported = db.execute("SELECT 1 FROM files WHERE pid=? AND status='unsupported' LIMIT 1", (p,)).fetchone()
        return bool(info["ready"] and modules[0] and not modules[1] and not unsupported)

    rows = db.execute("""SELECT f.fid,f.mid AS module,f.rva,f.name,f.address,s.name AS module_name
        FROM functions f JOIN members s ON s.mid=f.mid JOIN modules m ON m.mid=f.mid
        WHERE s.pid=? AND f.fid>? AND f.fid<=? AND f.name!=''
          AND lower(f.name) NOT GLOB 'fun_*' AND lower(f.name) NOT GLOB 'thunk_fun_*'
          AND lower(f.name) NOT GLOB 'sub_*' AND lower(f.name) NOT GLOB 'lab_*'
          AND NOT EXISTS (
            SELECT 1 FROM functions g JOIN modules n ON n.mid=g.mid
            JOIN members t ON t.mid=g.mid AND t.pid=?
            WHERE g.name=f.name AND g.namespace=f.namespace AND g.fid<=?
              AND n.architecture=m.architecture AND n.format=m.format)
        ORDER BY f.fid LIMIT ?""", (source, last, high, target, high, limit+1)).fetchall()
    items = [{k: r[k] for k in ("module", "rva", "name", "address", "module_name")} for r in rows[:limit]]
    return dict(projects=dict(current=pid, other=other), side=side, items=items,
                catalogs_ready=ready(pid) and ready(other),
                next=pack_cursor(context, high, rows[limit-1]["fid"]) if len(rows) > limit else None)


def comparison(db, pid, other, module=None, rva=None, support=None, cursor=None, limit=60):
    project(db, other)
    if other == pid or support in (pid, other):
        raise ValueError("Select different builds.")
    if support:
        project(db, support)
    # Identical module bytes can bind different imports in each build.
    projects = {"current": pid, "other": other, "support": support}
    if module or rva:
        if not module or not rva:
            raise ValueError("Select both a module and a function.")
        fn = deep_views.lookup(db, pid, module, hexadecimal(rva))
        row = _match(db, pid, other, fn, support=support, details=True)
        before, after = row["before"], row["after"]
        if before and after and not row["alternatives"] and not row["truncated"]:
            left = deep_views.body(db, pid, before["module"], before["rva"])
            right = deep_views.body(db, other, after["module"], after["rva"])
            byte_check = deep_compare.listing_bytes(left, right)
        else:
            byte_check = dict(status="unknown", scope="recorded-instruction-bytes")
        # Keep byte evidence, structural observations and runtime evidence separate.
        structural = ("different" if row["differences"] else "no-reported-difference"
                      if before and after and (before["module"] == after["module"] or
                      row.get("correspondence") == "plausible") else "unknown")
        row["explanation"] = dict(bytes=byte_check,
            structure=dict(status=structural, differences=row["differences"]),
            behavior=row.get("replay", dict(status="absent")),
            optimization="possible" if byte_check["status"] == "different" else "unknown")
        return dict(row, projects=projects)
    pr = project(db, pid)
    context = ("comparison", pid, other, pr["revision"])
    if not 1 <= limit <= 200:
        raise ValueError("Choose 1 to 200 comparisons.")
    if cursor:
        high, last = unpack_cursor(context, cursor, 2)
    else:
        high = db.execute("SELECT coalesce(max(fid),0) FROM functions").fetchone()[0]
        last = 0
    rows = db.execute("""SELECT f.* FROM members s JOIN functions f USING(mid)
               WHERE s.pid=? AND f.fid>? AND f.fid<=? ORDER BY f.fid LIMIT ?""",
                      (pid, last, high, limit+1)).fetchall()
    from .deep_page_hints import decorate
    page = {"projects": projects, "items": [_match(db, pid, other, r) for r in rows[:limit]],
            "next": pack_cursor(context, high, rows[limit-1]["fid"]) if len(rows) > limit else None}
    return decorate(db, pid, other, support, page)
