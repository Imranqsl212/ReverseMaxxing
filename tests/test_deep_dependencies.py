# SPDX-License-Identifier: MIT
"""Controlled, same-image call binding comparisons, independent of code-name labels."""
from copy import deepcopy
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

TESTS = Path(__file__).resolve().parent
SOURCE = TESTS.parent / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service import deep_compare, deep_dependencies, deep_reports
    from service.deep_index import SCHEMA_SQL, dump, identity


def insert(db, table, **fields):
    sql = f"INSERT INTO {table}({','.join(fields)}) VALUES({','.join('?' for _ in fields)})"
    return db.execute(sql, tuple(fields.values())).lastrowid


def function(db, mid, offset, *, thunk=False):
    insert(db, "functions", mid=mid, rva=hex(offset), address=hex(offset), name="same",
           size=8, namespace="", signature="", exported=1, thunk=int(thunk), entry=0, status="ok")


def image(db, key, *projects, arch="arm64", profile="local"):
    sha = identity("demo", key)
    mid = identity(profile, sha, arch, "Mach-O")
    insert(db, "modules", mid=mid, sha256=sha, architecture=arch, format="Mach-O", profile=profile,
           size=0x20000, known=1, stage="complete")
    for pid in projects:
        insert(db, "members", pid=pid, mid=mid, name="same", rank=0, reused=0)
    function(db, mid, 0x10)
    return mid


def call(db, mid, source, site, target=None, *, bridge=False, computed=False):
    raw = dict(source=hex(source), site=hex(site), target=hex(target) if target else None,
               kind="direct" if target else "import", symbol="same", library="sample")
    meta = dict(raw, computed=computed, origin="Ghidra thunk" if bridge else "Ghidra call instruction",
                via_thunk=hex(source) if bridge else None)
    return insert(db, "edges", mid=mid, raw=dump(meta), **raw)


def connect(db, eid, pid, mid, target=0x10, *, candidates=1, status="linked", declared=True):
    candidate = dict(mid=mid, rva=hex(target), known_function=True, catalog_status="ready",
                     library_origin="install-name" if declared else "file-name")
    info = dict(status=status, candidates=[candidate]*candidates)
    insert(db, "bindings", pid=pid, eid=eid, status=status, target_mid=mid, target_rva=hex(target),
           reason="sample", candidates=dump(info))


def fixture():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript(SCHEMA_SQL)
    for pid in ("A", "B"):
        insert(db, "projects", id=pid, name="local", profile="local", created=0, updated=0,
               status="complete", phase="summary", bytes=1024, files=2, ready=1, linked=1)
    shared = image(db, "editor", "A", "B")
    a, b = image(db, "left", "A"), image(db, "right", "B")
    return db, shared, a, b


class Comparison(unittest.TestCase):
    def setUp(self):
        self.db, self.mid, self.a, self.b = fixture()
        self.addCleanup(self.db.close)
        # Deadline behavior has its own deterministic test. Scheduler latency
        # must not change the expected result of the operation-level fixtures.
        self.enterContext(patch.object(deep_dependencies, "monotonic", return_value=0))

    def check(self, status, at="0x10"):
        row = deep_dependencies.bindings(self.db, "A", "B", self.mid, at)
        self.assertEqual(row["status"], status)
        self.assertLess(len(dump(row).encode()), 8192)
        return row

    def external(self, source=0x10, offset=0x10, **kwargs):
        eid = call(self.db, self.mid, source, offset, **kwargs)
        connect(self.db, eid, "A", self.a)
        connect(self.db, eid, "B", self.b)
        return eid

    def test_reproduction_direct_import_already_under_review(self):
        self.external()
        before = deep_reports.comparison(self.db, "A", "B", self.mid, "0x10")
        self.assertEqual(before["status"], "review")
        row = self.check("review")
        self.assertEqual(row["different"], 1)
        self.assertEqual(row["changes"][0]["path"], [])

    def test_shared_body_transitive_change_is_localized_without_claiming_behavior(self):
        function(self.db, self.mid, 0x20)
        first = call(self.db, self.mid, 0x10, 0x14, 0x20)
        last = self.external(0x20, 0x24)
        with patch.object(deep_dependencies, "bindings", side_effect=AssertionError):
            original = deep_reports.comparison(self.db, "A", "B", limit=1)["items"][0]
        self.assertEqual(original["status"], "stable")
        self.assertNotIn("dependencies", original)
        current = deepcopy(original)
        extended = deep_reports.comparison(self.db, "A", "B", self.mid, "0x10")
        expected = deep_compare.with_dependencies(self.db, "A", "B", original)
        explanation = extended.pop("explanation")
        self.assertEqual(explanation["bytes"]["status"], "unknown")
        self.assertEqual(explanation["behavior"]["status"], "absent")
        self.assertEqual(extended, dict(expected, projects={"current": "A", "other": "B", "support": None}))
        self.assertEqual(extended["dependencies"]["local_status"], "stable")
        self.assertEqual(extended["status"], "review")
        self.assertNotIn("replay", extended)
        self.assertNotIn("facts", extended)
        self.assertNotIn(deep_compare.DIRECT_SCOPE, extended["limits"])
        self.assertIs(deep_compare.with_dependencies(self.db, "A", "B", extended), extended)
        self.assertEqual(original, current)
        changed = self.check("review")["changes"][0]
        self.assertEqual(changed["path"], [dict(id=first, kind="direct", site="0x14",
                         source=dict(module=self.mid, rva="0x10"), target=dict(module=self.mid, rva="0x20"))])
        self.assertEqual(changed["call"]["id"], last)
        self.assertEqual(changed["call"]["site"], "0x24")
        self.assertEqual(changed["before"], dict(module=self.a, rva="0x10"))
        self.assertEqual(changed["after"], dict(module=self.b, rva="0x10"))
        self.assertEqual(extended["dependencies"]["changes"], [changed])
        self.assertEqual(dict(extended, explanation=explanation),
                         deep_reports.comparison(self.db, "A", "B", self.mid, "0x10"))

    def test_explicit_loader_thunk_keeps_all_three_sites(self):
        function(self.db, self.mid, 0x20)
        function(self.db, self.mid, 0x30, thunk=True)
        call(self.db, self.mid, 0x10, 0x14, 0x20)
        call(self.db, self.mid, 0x20, 0x24, 0x30)
        self.external(0x30, 0x30, bridge=True)
        change = self.check("review")["changes"][0]
        self.assertEqual([p["site"] for p in change["path"]], ["0x14","0x24"])
        self.assertEqual(change["call"]["site"], "0x30")
        detail = deep_reports.comparison(self.db, "A", "B", self.mid, "0x10")
        self.assertEqual(detail["dependencies"]["changes"], [change])
        self.assertEqual(detail["status"], "review")
        self.assertNotIn("changed", detail["status"])
        self.db.execute("UPDATE functions SET thunk=0")
        self.assertEqual(self.check("same")["examined"], 2)

    def test_marked_thunk_without_bridge_record(self):
        function(self.db, self.mid, 0x20)
        function(self.db, self.mid, 0x30, thunk=True)
        call(self.db, self.mid, 0x10, 0x14, 0x20)
        call(self.db, self.mid, 0x20, 0x24, 0x30)
        self.external(0x30, 0x30)
        self.check("unknown")
        call(self.db, self.mid, 0x30, 0x34, 0x10)
        self.assertIn("uncertain-thunk", self.check("unknown")["limit_keys"])

    def test_rejected_thunk_reads_share_the_same_edge_budget(self):
        function(self.db, self.mid, 0x20)
        call(self.db, self.mid, 0x10, 0x14, 0x20)
        for index in range(2):
            thunk = 0x300 + index * 0x10
            function(self.db, self.mid, thunk, thunk=True)
            call(self.db, self.mid, 0x20, 0x24 + 4*index, thunk)
            self.external(thunk, thunk, bridge=True)
            call(self.db, self.mid, thunk, thunk + 4, 0x10)
        for index in range(59):
            call(self.db, self.mid, 0x20, 0x30 + 4*index, 0x10)
        result = self.check("unknown")
        self.assertIn("dependency-bound", result["limit_keys"])
        self.assertIn("uncertain-thunk", result["limit_keys"])
        self.assertEqual(result["examined"], 62)
        self.assertEqual(result["nodes"], 3)

    def test_same_provider_and_site(self):
        supplier = image(self.db, "unchanged", "A", "B")
        eid = call(self.db, self.mid, 0x10, 0x10)
        for pid in ("A", "B"):
            connect(self.db, eid, pid, supplier)
        self.assertFalse(self.check("same")["changes"])

    def test_same_provider_different_location(self):
        supplier = image(self.db, "unchanged", "A", "B")
        function(self.db, supplier, 0x20)
        eid = call(self.db, self.mid, 0x10, 0x10)
        connect(self.db, eid, "A", supplier)
        connect(self.db, eid, "B", supplier, 0x20)
        self.check("review")

    def test_shared_import_can_itself_have_a_new_binding(self):
        supplier = image(self.db, "shared", "A", "B")
        first = call(self.db, self.mid, 0x10, 0x10)
        for pid in ("A", "B"):
            connect(self.db, first, pid, supplier)
        second = call(self.db, supplier, 0x10, 0x14)
        connect(self.db, second, "A", self.a)
        connect(self.db, second, "B", self.b)
        self.assertEqual(self.check("review")["changes"][0]["call"]["source"]["module"], supplier)

    def test_unknown_projects_and_locations(self):
        self.check("unknown", "0x11")
        self.check("unknown", "-0x10")
        self.check("unknown", "0x010")
        self.db.execute("UPDATE projects SET linked=0 WHERE id='B'")
        self.check("unknown")

    def test_wrong_project_membership(self):
        eid = call(self.db, self.mid, 0x10, 0x10)
        connect(self.db, eid, "A", self.b)
        connect(self.db, eid, "B", self.a)
        self.check("unknown")

    def test_stale_equal_virtual_addresses_rejected(self):
        self.external()
        point = dict(module=self.mid, rva="0x10", address="0x20")
        local = dict(before=point, after=point, status="stable", conflicts=[], limits=[], suggestion="Check")
        extended = deep_compare.with_dependencies(self.db, "A", "B", local)
        self.assertEqual(extended["status"], "unknown")
        self.assertEqual(extended["dependencies"]["changes"], [])
        self.assertIn("shared-entry-unavailable", extended["dependencies"]["limit_keys"])

    def test_rejected_providers(self):
        for case in (dict(status="ambiguous"), dict(status="possible"), dict(candidates=0),
                     dict(candidates=2), dict(declared=False), dict(target=0x18)):
            with self.subTest(case=case):
                eid = call(self.db, self.mid, 0x10, 0x10)
                connect(self.db, eid, "A", self.a)
                connect(self.db, eid, "B", self.b, **case)
                self.check("unknown")
                self.db.execute("DELETE FROM bindings")
                self.db.execute("DELETE FROM edges")

    def test_wrong_architecture_or_profile(self):
        for settings in (dict(arch="x86-64"), dict(profile="another")):
            bad = image(self.db, repr(settings), "B", **settings)
            eid = call(self.db, self.mid, 0x10, 0x10)
            connect(self.db, eid, "A", self.a)
            connect(self.db, eid, "B", bad)
            self.check("unknown")
            self.db.execute("DELETE FROM bindings")
            self.db.execute("DELETE FROM edges")

    def test_duplicate_and_computed_sites(self):
        self.external(computed=True)
        self.check("unknown")
        self.external()
        self.assertIn("multiple-targets", self.check("unknown")["limit_keys"])

    def test_one_valid_site_does_not_hide_gaps_elsewhere(self):
        self.external()
        self.external(offset=0x14, computed=True)
        row = self.check("review")
        self.assertEqual(row["different"], 1)
        self.assertIn("unresolved-link", row["limit_keys"])

    def test_oversized_or_corrupt_records(self):
        self.external()
        for raw in ("[]", "not valid", "{"+" "*8192+"}", "["*1050+"]"*1050):
            self.db.execute("UPDATE edges SET raw=?", (raw,))
            self.check("unknown")

    def test_oversized_or_corrupt_bindings(self):
        self.external()
        for raw in ("[]", "not valid", "{"+" "*16384+"}", "["*1050+"]"*1050):
            self.db.execute("UPDATE bindings SET candidates=? WHERE pid='B'", (raw,))
            self.check("unknown")

    def test_no_repeat_on_cycle(self):
        function(self.db, self.mid, 0x20)
        call(self.db, self.mid, 0x10, 0x14, 0x20)
        call(self.db, self.mid, 0x20, 0x24, 0x10)
        self.assertEqual(self.check("same")["nodes"], 2)

    def test_deadline_leaves_an_explicit_limit(self):
        self.external()
        with patch.object(deep_dependencies, "monotonic", side_effect=(0, 0, 0, 1)):
            result = self.check("unknown")
        self.assertIn("dependency-time", result["limit_keys"])
        self.assertEqual(result["changes"], [])

    def test_slow_lookup_cannot_turn_into_complete_evidence(self):
        self.external()
        with patch.object(deep_dependencies, "monotonic", side_effect=(0, 0, 0, 0, 1)):
            result = self.check("unknown")
        self.assertEqual(result["limit_keys"], ["dependency-time"])
        self.assertEqual(result["examined"], 0)

    def test_mismatched_labels_cannot_create_a_match(self):
        self.external()
        point = dict(module=self.mid, rva="0x10", address="0x10")
        local = dict(before=point, after=point, status="stable", conflicts=[], limits=[], suggestion="Check")
        with patch.object(deep_dependencies, "bindings", side_effect=AssertionError):
            for item in (dict(local, truncated=True), dict(local, alternatives=[point]),
                         dict(local, after=dict(point, module=self.a)),
                         dict(local, after=dict(point, address="0x20")),
                         dict(local, after=dict(point, rva="0x20")),
                         dict(local, after=None), dict(local, status="unknown")):
                self.assertIs(deep_compare.with_dependencies(self.db, "A", "B", item), item)
            self.assertIs(deep_compare.with_dependencies(self.db, "A", "A", local), local)

    def test_uncertainty_does_not_mask_existing_direct_difference(self):
        point = dict(module=self.mid, rva="0x10", address="0x10")
        local = dict(before=point, after=point, status="review", conflicts=["prior"], limits=[],
                     suggestion="Check")
        self.external(computed=True)
        for status, expected in (("review","review"), ("stable","unknown")):
            extended = deep_compare.with_dependencies(self.db, "A", "B", dict(local, status=status))
            self.assertEqual(extended["status"], expected)
            self.assertEqual(extended["dependencies"]["status"], "unknown")
            self.assertEqual(extended["conflicts"], ["prior"])
            self.assertIn("unresolved-link", extended["dependencies"]["limit_keys"])
            self.assertNotIn("replay", extended)

    def test_repeated_destinations_share_a_bounded_lookup(self):
        for i in range(32):
            self.external(offset=0x10+i*4)
        queries = []
        self.db.set_trace_callback(queries.append)
        row = self.check("review")
        self.assertEqual(row["different"], 32)
        self.assertEqual(len(queries), 5)
        self.assertEqual(len(row["changes"]), 4)

    def test_fanout_bound_and_query_plan(self):
        for i in range(65):
            call(self.db, self.mid, 0x10, 0x10+i*4, 0x10)
        self.assertIn("dependency-bound", self.check("unknown")["limit_keys"])
        plan = self.db.execute("EXPLAIN QUERY PLAN " + deep_dependencies._EDGES,
                               ("A", "B", self.mid, "0x10", 65))
        text = "\n".join(r[3] for r in plan)
        self.assertIn("edge_source", text)
        self.assertNotIn("SCAN ", text)
        self.assertNotIn("TEMP B-TREE", text)

    def test_a_clipped_extension_preserves_the_existing_direct_import_review(self):
        for i in range(65):
            self.external(offset=0x10+i*4)
        local = deep_reports.comparison(self.db, "A", "B", limit=1)["items"][0]
        self.assertEqual(local["status"], "review")
        self.assertNotIn("dependencies", local)
        detail = deep_compare.with_dependencies(self.db, "A", "B", local)
        self.assertEqual(detail["status"], "review")
        self.assertEqual(detail["dependencies"]["status"], "unknown")
        self.assertEqual(detail["dependencies"]["local_status"], "review")
        self.assertEqual(detail["dependencies"]["changes"], [])
        self.assertIn("dependency-bound", detail["dependencies"]["limit_keys"])
        self.assertEqual(detail["conflicts"], local["conflicts"])

    def test_distinct_target_bound(self):
        for i in range(16):
            function(self.db, self.mid, 0x100 + i*8)
            call(self.db, self.mid, 0x10, 0x10+i*4, 0x100+i*8)
        self.assertEqual(self.check("unknown")["nodes"], 16)

    def test_output_bound_and_no_body_reads(self):
        for i in range(10):
            self.external(offset=0x10+i*4)
        self.db.commit()
        self.db.execute("PRAGMA query_only=ON")
        self.db.execute("BEGIN")
        queries = []
        self.db.set_trace_callback(queries.append)
        result = self.check("review")
        self.assertEqual(result["different"], 10)
        self.assertEqual(len(result["changes"]), 4)
        self.assertIn("example-bound", result["limit_keys"])
        self.assertTrue(queries)
        self.assertTrue(all(q.strip().startswith("SELECT") and "FROM bodies" not in q and "notes" not in q
                            for q in queries))


if __name__ == "__main__":
    unittest.main()
