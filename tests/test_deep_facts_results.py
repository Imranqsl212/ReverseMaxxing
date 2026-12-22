# SPDX-License-Identifier: MIT
"""Caller evidence must agree with the selected module, existing edges and bodies."""
from copy import deepcopy
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch
import zlib

TESTS = Path(__file__).resolve().parent
SOURCE = TESTS.parent / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), str(TESTS), *sys.path]):
    from service import deep_compare, deep_facts, deep_facts_results, deep_graph, deep_views
    from service.deep_facts_results import with_result_chain
    from service.deep_index import SCHEMA_SQL, dump, identity
    from service.deep_store import member
    from test_deep_facts_observations import Body, literal, parameter


PID = "exercise"
ARCH = "arm64"
SHA = "a" * 64
MID = identity("sample", SHA, ARCH, "Mach-O")


def insert(db, table, **fields):
    sql = f"INSERT INTO {table}({','.join(fields)}) VALUES({','.join('?' for _ in fields)})"
    return db.execute(sql, tuple(fields.values())).lastrowid


def make_db():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript(SCHEMA_SQL)
    insert(db, "projects", id=PID, name="local", profile="sample", created=0, updated=0,
           status="complete", phase="summary", bytes=1024, files=1, ready=1, linked=1)
    return db


def fixture():
    parts = [Body(a, 32) for a in (0x1100, 0x1200, 0x1300)]
    caller, first, second = parts
    first.end(first.op("INT_DIV", 32, parameter(0, 32), literal(7, 32)))
    second.end(second.op("INT_ADD", 32, parameter(0, 32), literal(3, 32)))
    a, b = [caller.op("CALL", 32, {"bits": 64}, parameter(0, 32), target=target["address"], mnemonic="bl")
            for target in (first, second)]
    mixed = caller.op("INT_ADD", 32, a, caller.op("INT_MULT", 32, b, literal(4, 32)))
    caller.end(caller.op("COPY", 32, mixed))
    for body in parts:
        for key in ("module", "module_sha256", "architecture"):
            body.pop(key)
    return parts


def add_module(db, parts, digest=SHA, *, base=0x1000, arch=ARCH, profile="sample", fmt="Mach-O"):
    mid = identity(profile, digest, arch, fmt)
    insert(db, "modules", mid=mid, sha256=digest, size=512, format=fmt, architecture=arch, profile=profile,
           metadata=dump({"imagebase": hex(base)}), stage="complete", known=len(parts), successful=len(parts))
    insert(db, "members", pid=PID, mid=mid, name="exercise", rank=0, reused=0)
    starts = {part["address"]: part["rva"] for part in parts}
    calls = []
    for i, body in enumerate(parts):
        fid = insert(db, "functions", mid=mid, rva=body["rva"], address=body["address"],
                     name=body.get("name", f"fn{i}"), size=12, namespace="", signature="", exported=1,
                     thunk=0, entry=0, status="ok")
        insert(db, "bodies", fid=fid, payload=zlib.compress(dump(body).encode()))
        ops = {op["id"]: op for op in body["high_operations"]}
        for operands in body["flow"]["operations"]:
            op = ops[operands["id"]]
            if op["opcode"] == "CALL" and operands.get("target") in starts:
                calls.append(dict(source=body["rva"], site=hex(int(op["address"], 16) - base),
                                  target=starts[operands["target"]], kind="direct"))
    for link in calls:
        insert(db, "edges", mid=mid, **link, symbol="", library="", raw=dump(link))
    db.commit()
    return mid


def details(db, refine=True, mid=MID, rva="0x100"):
    return deep_views.detail(db, PID, mid, rva, refine=refine)


def chains(view):
    return [item for item in view["body"]["observations"]["items"] if item["kind"] == "call-result-arithmetic"]


def trace_detail(db, **options):
    log = []
    db.set_trace_callback(log.append)
    try:
        result = details(db, **options)
    finally:
        db.set_trace_callback(None)
    return result, [line for line in log if "length(b.payload)" in line]


class DirectResults(unittest.TestCase):
    def setUp(self):
        self.db = make_db()
        self.addCleanup(self.db.close)
        self.parts = fixture()
        add_module(self.db, self.parts)

    def update(self, ix, data):
        self.db.execute("UPDATE bodies SET payload=? WHERE fid=?", (zlib.compress(dump(data).encode()), ix+1))
        self.db.commit()

    def test_bound_two_lookups_and_full_path(self):
        old = self.db.total_changes
        result, statements = trace_detail(self.db)
        self.assertEqual(len(statements), 2)
        self.assertEqual(self.db.total_changes, old)
        chain, = chains(result)
        self.assertEqual((chain["module"], chain["module_sha256"], chain["rva"]), (MID, SHA, "0x100"))
        self.assertEqual(chain["scope"], "operation-use-only")
        self.assertEqual(chain["output_bits"], 32)
        self.assertEqual([event["site"] for event in chain["calls"]], ["0x100", "0x104"])
        first, second = chain["calls"]
        self.assertEqual(first["target"], {"module": MID, "rva": "0x200", "address": "0x1200"})
        self.assertEqual(first["witnesses"][0]["opcode"], "INT_DIV")
        self.assertEqual(first["witnesses"][0]["divisor"], "0x7")
        self.assertEqual(first["path"][0]["target"], first["returns"][0]["operation"])
        self.assertTrue(first["returns"][0]["contributes"])
        self.assertEqual(second["witnesses"], [])
        self.assertEqual(second["path"], [])
        self.assertEqual({r["operation"] for r in chain["sites"] + chain["calls"]},
                         {step["source"] for step in chain["path"]})
        self.assertNotIn("signed", chain)
        self.assertNotIn("inferred", chain)
        self.assertEqual(result["body"]["facts"]["values"][0]["status"], "unknown")
        self.assertEqual(deep_views.body(self.db, PID, MID, "0x100"), self.parts[0])

    def test_disabled_after_enabled_and_cached_data(self):
        previous = details(self.db)
        self.assertEqual(len(chains(previous)), 1)
        for enabled in (False, None, 0):
            result, lookups = trace_detail(self.db, refine=enabled)
            self.assertEqual(lookups, [])
            self.assertEqual(result["body"]["observations"]["items"], [])
            self.assertFalse(result["body"]["facts"]["enabled"])
        injected = dict(self.parts[0], observations=previous["body"]["observations"])
        self.update(0, injected)
        self.assertEqual(chains(details(self.db, False)), [])
        self.assertEqual(with_result_chain(None, None, None, None, injected, None, enabled=False)["items"], [])

    def test_type_and_comparison_consumers_ignore_operation_only_evidence(self):
        view = details(self.db)
        original = deep_views.body(self.db, PID, MID, "0x100")
        current = view["body"]
        self.assertEqual(len(chains(view)), 1)
        self.assertEqual(current["type_info"], original["type_info"])
        self.assertEqual(current["parameters"], original["parameters"])
        self.assertEqual(current["facts"], deep_facts.refine(original))
        self.assertEqual(deep_facts.refine(current), current["facts"])
        self.assertTrue(all(v["inferred"]["signed"] is None for v in current["facts"]["values"]))
        before = dict(current, name="combined_amount", module_sha256=SHA)
        before.pop("observations")
        after = dict(current, name="combined_amount", module_sha256="b" * 64)
        report = deep_compare.compare(before, after)
        self.assertNotEqual(report["status"], "changed")
        self.assertNotIn("types", [item["kind"] for item in report["differences"]])
        self.assertEqual(report["replay"]["status"], "absent")

    def test_no_candidate_search(self):
        plan = self.db.execute("EXPLAIN QUERY PLAN " + deep_facts_results._LOOKUP,
                               (PID, MID, "0x200", 65536)).fetchall()
        self.assertTrue(all("SEARCH" in row["detail"] for row in plan), [row["detail"] for row in plan])
        self.assertTrue(any("mid=? AND rva=?" in row["detail"] for row in plan))
        checked = self.db.execute("EXPLAIN QUERY PLAN " + deep_facts_results._EDGE_CHECK,
                                  (MID, "0x100")).fetchall()
        self.assertTrue(all("SEARCH" in row["detail"] and "edge_source" in row["detail"] for row in checked))

    def test_unsupported_shape_never_reads_another_body(self):
        for code in ("LOAD", "STORE", "INT_AND", "INT_ZEXT", "SUBPIECE", "CAST", "CALLIND"):
            data = deepcopy(self.parts[0])
            data["high_operations"][2]["opcode"] = code
            self.update(0, data)
            result, lookups = trace_detail(self.db)
            self.assertEqual((chains(result), lookups), ([], []), code)

    def test_empty_or_missing_links(self):
        for query in ("DELETE FROM edges WHERE eid=1", "DELETE FROM edges"):
            self.db.execute(query)
            result, lookups = trace_detail(self.db)
            self.assertEqual((chains(result), lookups), ([], []))

    def test_same_address_other_module_is_not_substituted(self):
        other = add_module(self.db, self.parts, "b"*64)
        self.db.execute("DELETE FROM bodies WHERE fid=2")
        self.assertEqual(chains(details(self.db)), [])
        second, = chains(details(self.db, mid=other))
        self.assertTrue(all(c["target"]["module"] == other for c in second["calls"]))

    def test_stale_reference_and_offset(self):
        for column, bad in (("site", "0x10c"), ("target", "0x300")):
            self.db.execute("SAVEPOINT start")
            self.db.execute(f"UPDATE edges SET {column}=? WHERE eid=1", (bad,))
            result, queries = trace_detail(self.db)
            self.assertEqual((chains(result), queries), ([], []))
            self.db.execute("ROLLBACK TO start")

    def test_wrong_base_without_lookup(self):
        for meta in ({"imagebase": "0x0"}, {"imagebase": "0x2000"}, {}):
            self.db.execute("UPDATE modules SET metadata=?", (dump(meta),))
            result, lookups = trace_detail(self.db)
            self.assertEqual((chains(result), lookups), ([], []))

    def test_stale_member_identity(self):
        for column, value in (("profile", "other"), ("sha256", "0" * 64), ("architecture", "invalid")):
            self.db.execute("SAVEPOINT change")
            self.db.execute(f"UPDATE modules SET {column}=?", (value,))
            result, lookups = trace_detail(self.db)
            self.assertEqual((chains(result), lookups), ([], []))
            self.db.execute("ROLLBACK TO change")

    def test_cached_body_identity_must_match_selected_member(self):
        for i in (0, 1, 2):
            for key, wrong in (("module", "e" * 64), ("module_sha256", "f" * 64),
                               ("architecture", "x86-64"), ("imagebase", "0x3000")):
                self.update(i, dict(self.parts[i], **{key: wrong}))
                self.assertEqual(chains(details(self.db)), [], (i, key))
                self.update(i, self.parts[i])

    def test_x86_and_signed_relative_offset(self):
        parts = deepcopy(self.parts)
        for body in parts:
            body["rva"] = hex(int(body["address"], 16) - 0x2000)
            body["imagebase"] = "0x2000"
        for item in parts[0]["instructions"][:2]:
            item["mnemonic"] = "CALL"
        mid = add_module(self.db, parts, "d"*64, base=0x2000, arch="x86-64", fmt="PE")
        view = details(self.db, mid=mid, rva=parts[0]["rva"])
        chain, = chains(view)
        self.assertEqual(chain["calls"][0]["site"], "-0xf00")
        self.assertEqual(chain["calls"][0]["target"]["rva"], "-0xe00")
        self.assertEqual(chain["calls"][0]["address"], "0x1100")

    def test_forged_call_instruction(self):
        for mnemonic in ("blr", "call", "nop", "ret"):
            data = deepcopy(self.parts[0])
            data["instructions"][0]["mnemonic"] = mnemonic
            self.update(0, data)
            result, queries = trace_detail(self.db)
            self.assertEqual((chains(result), queries), ([], []))

    def test_conflicting_callee_does_not_count_as_unsigned_evidence(self):
        changed = deepcopy(self.parts[1])
        changed["type_info"]["variables"][0]["source"] = "user"
        self.update(1, changed)
        self.assertEqual(chains(details(self.db)), [])
        self.update(1, self.parts[1])
        mixed = deepcopy(self.parts[1])
        mixed.op("INT_SDIV", 32, parameter(0, 32), literal(2, 32))
        self.update(1, mixed)
        self.assertEqual(chains(details(self.db)), [])

    def test_duplicate_site_or_cross_image(self):
        image = member(self.db, PID, MID)
        fn = deep_views.lookup(self.db, PID, MID, "0x100")
        body = details(self.db)["body"]
        body["observations"]["items"] = []
        outgoing = deep_graph.edges(self.db, PID, MID, "0x100")
        for change in ({"target": dict(outgoing["items"][0]["target"], module="e" * 64)},
                       {"site": "0x104"}, {"computed": True}, {"kind": "import"}, {"status": "possible"},
                       {"truncated": True}, {"candidates": [{}]}, {"conflicts": [{}]}):
            bad = deepcopy(outgoing)
            bad["items"][0].update(change)
            with patch.object(deep_facts_results, "_read", side_effect=AssertionError):
                self.assertEqual(with_result_chain(self.db, PID, image, fn, body, bad, enabled=True)["items"], [])

    def test_more_than_four_or_incomplete_page_stops_before_query(self):
        image = member(self.db, PID, MID)
        fn = deep_views.lookup(self.db, PID, MID, "0x100")
        body = details(self.db)["body"]
        body["observations"]["items"] = []
        outgoing = deep_graph.edges(self.db, PID, MID, "0x100")
        with patch.object(deep_facts_results, "_read", side_effect=AssertionError):
            for bad in (dict(outgoing, next="more"), dict(outgoing, items=outgoing["items"] * 3)):
                self.assertEqual(with_result_chain(self.db, PID, image, fn, body, bad, enabled=True)["items"], [])

    def test_width_and_cast_boundaries(self):
        for field, value in (("path", ["CAST"]), ("bits", 64)):
            changed = deepcopy(self.parts[0])
            changed["flow"]["operations"][0]["inputs"][1][field] = value
            self.update(0, changed)
            result, lookups = trace_detail(self.db)
            self.assertEqual((chains(result), lookups), ([], []))

    def test_valid_wide_argument_rejected_before_query(self):
        caller = Body(0x1100, 64)
        a, b = [caller.op("CALL", 32, {"bits": 64}, parameter(0), target=target["address"], mnemonic="bl")
                for target in self.parts[1:]]
        caller.end(caller.op("INT_ADD", 32, a, b))
        self.update(0, caller)
        result, lookups = trace_detail(self.db)
        self.assertEqual((chains(result), lookups), ([], []))

    def test_disagreement_or_stale_bodies(self):
        for field, value in (("status", "partial"), ("address", "0x2200"), ("rva", "0x600")):
            changed = dict(self.parts[1], **{field: value})
            self.update(1, changed)
            self.assertEqual(chains(details(self.db)), [])
        for code in ("INT_ADD", "INT_SDIV", "LOAD", "CAST", "SUBPIECE", "CALLIND"):
            changed = deepcopy(self.parts[1])
            changed["high_operations"][0]["opcode"] = code
            self.update(1, changed)
            self.assertEqual(chains(details(self.db)), [], code)

    def test_oversized_or_malformed_target(self):
        for malformed in (b"bad", b"0" * 65537, zlib.compress(b" " * 262145),
                          zlib.compress(b"{}") + b"extra", zlib.compress(b"{")):
            self.db.execute("UPDATE bodies SET payload=? WHERE fid=2", (malformed,))
            self.assertEqual(chains(details(self.db)), [])

    def test_existing_observations_have_priority(self):
        image = member(self.db, PID, MID)
        fn = deep_views.lookup(self.db, PID, MID, "0x100")
        body = details(self.db)["body"]
        page = deep_graph.edges(self.db, PID, MID, "0x100")
        prior = body["observations"]
        first = dict(kind="input-mask", parameter=0, retained_bits=8)
        prior["items"] = [first]
        added = with_result_chain(self.db, PID, image, fn, body, page, enabled=True)
        self.assertEqual(added["items"][0], first)
        self.assertEqual(added["items"][1]["kind"], "call-result-arithmetic")
        self.assertEqual(prior["items"], [first])
        for entries in ([first] * 16, [dict(kind="prior", value="x" * 32500)]):
            prior["items"] = entries
            unchanged = with_result_chain(self.db, PID, image, fn, body, page, enabled=True)
            self.assertIs(unchanged, prior)

    def test_no_change_for_unrelated_function(self):
        result, queries = trace_detail(self.db, rva="0x200")
        self.assertEqual((queries, chains(result)), ([], []))


if __name__ == "__main__":
    unittest.main()
