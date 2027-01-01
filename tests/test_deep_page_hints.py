# SPDX-License-Identifier: MIT
"""A page can warn about a different provider without claiming a different result."""
from copy import deepcopy
import json
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service import deep_compare, deep_dependencies, deep_page_hints as hints, deep_reports
    from service.deep_index import SCHEMA_SQL, dump, identity


A, B, C = "a" * 32, "b" * 32, "c" * 32


def insert(db, table, **fields):
    query = f"INSERT INTO {table}({','.join(fields)}) VALUES({','.join('?' for _ in fields)})"
    return db.execute(query, tuple(fields.values())).lastrowid


class PageHints(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(SCHEMA_SQL)
        for pid in (A, B, C):
            insert(self.db, "projects", id=pid, name="local", profile="test", created=0, updated=0,
                   status="complete", phase="summary", bytes=8192, files=2, ready=1, linked=1)
        self.reader = self.image("reader", (A, B, C))
        self.left = self.image("first", (A, C))
        self.right = self.image("second", (B,))
        self.add_call(0)

    def image(self, label, owners):
        digest = identity("page", label)
        mid = identity("test", digest, "arm64", "Mach-O")
        reader = label == "reader"
        metadata = dict(install_name="libreader" if reader else "libgrid",
                        dependencies=["libgrid"] if reader else [])
        insert(self.db, "modules", mid=mid, sha256=digest, architecture="arm64", format="Mach-O",
               profile="test", size=65536, stage="complete", metadata=dump(metadata))
        for pid in owners:
            insert(self.db, "members", pid=pid, mid=mid, name="same-display-name", rank=0, reused=0)
        return mid

    def function(self, mid, rva, name, thunk=False):
        insert(self.db, "functions", mid=mid, rva=rva, address=hex(0x1000 + int(rva, 16)), name=name,
               size=16, namespace="", signature="", exported=int(not thunk), thunk=int(thunk),
               entry=0, status="ok")

    def add_call(self, index, *, shared=False):
        source, site = hex(0x100 + 16*index), hex(0x104 + 16*index)
        number = 0 if shared else index
        target, symbol = hex(0x4000 + number*16), "_grid_" + str(number)
        self.function(self.reader, source, "_reader_" + str(index))
        direct = dict(source=source, site=site, target=target, kind="direct", symbol=symbol, library="")
        raw = dict(direct, computed=False, default_flow="call", flow_override="NONE", instruction_mnemonic="bl",
                   origin="Ghidra call flow", ordinal=None, version="", via_thunk=target)
        insert(self.db, "edges", mid=self.reader, **direct, raw=dump(raw))
        if shared:
            return
        # The thunk and exports have the very same RVA in three separate images.
        self.function(self.reader, target, symbol, thunk=True)
        self.function(self.left, target, symbol)
        self.function(self.right, target, symbol)
        name = dict(symbol=symbol, library="libgrid", ordinal=None, version="")
        edge = dict(source=target, site=target, target=None, kind="import")
        raw = dict(edge, **name, computed=False, origin="Ghidra thunk", via_thunk=target)
        eid = insert(self.db, "edges", mid=self.reader, **edge, symbol=symbol, library="libgrid", raw=dump(raw))
        for pid, module in ((A, self.left), (B, self.right), (C, self.left)):
            supplier = dict(name, mid=module, rva=target, architecture="arm64", format="Mach-O",
                            library_origin="install-name", catalog_status="ready", known_function=True)
            link = dict(status="linked", target_mid=module, target_rva=target)
            data = dict(link, candidates=[supplier], declarations=[name], conflicts=[], truncated=False)
            insert(self.db, "bindings", pid=pid, eid=eid, **link, reason="sample", candidates=dump(data))

    def page(self, pid=A, other=B, **kwargs):
        return deep_reports.comparison(self.db, pid, other, **kwargs)

    def local(self):
        fn = self.db.execute("SELECT * FROM functions WHERE mid=? AND rva='0x100'", (self.reader,)).fetchone()
        return dict(projects=dict(current=A, other=B, support=None),
                    items=[deep_reports._match(self.db, A, B, fn)], next=None)

    def test_shared_reader_needs_review_on_both_pages_and_in_detail(self):
        self.db.commit()
        self.db.execute("PRAGMA query_only=ON")
        self.db.execute("BEGIN")
        for pid, other in ((A, B), (B, A)):
            with self.subTest(pid=pid):
                # Exercise the complete cue deterministically even on a busy host.
                # The separate limit tests exercise the real deadline policy.
                with patch.object(hints, "monotonic", return_value=0), \
                        patch.object(deep_dependencies, "bindings", side_effect=AssertionError):
                    page = self.page(pid, other, limit=1, support=C)
                row, = page["items"]
                self.assertEqual(page["projects"], dict(current=pid, other=other, support=C))
                self.assertEqual(row["status"], "review")
                self.assertEqual(row["provider_hint"], dict(local_status="stable", scope="single-call-thunk",
                                                            site="0x104", rva="0x4000"))
                self.assertEqual(page["provider_check"], dict(checked=1, flagged=1, limit=None))
                self.assertEqual(row["differences"], [])
                self.assertEqual(row["evidence"], self.local()["items"][0]["evidence"])
                self.assertIn("Runtime effects are unknown", row["limits"][0])
                self.assertNotIn("dependencies", row)
                with patch.object(hints, "monotonic", return_value=0):
                    detail = self.page(pid, other, module=self.reader, rva="0x100", support=C)
                self.assertEqual(row["status"], detail["status"])
                self.assertEqual(row["conflicts"], detail["conflicts"])
                self.assertEqual(row["suggestion"], detail["suggestion"])
                self.assertNotIn("provider_hint", detail)
                self.assertEqual(detail["dependencies"]["different"], 1)
                path = detail["dependencies"]["changes"][0]["path"]
                self.assertEqual(path[0]["site"], row["provider_hint"]["site"])
                self.assertEqual(path[0]["target"]["rva"], row["provider_hint"]["rva"])
                tail = self.page(pid, other, cursor=page["next"], support=C)
                self.assertEqual(len(tail["items"]), 2)
                self.assertNotIn("provider_check", tail)
                self.assertFalse(any("provider_hint" in item for item in tail["items"]))

    def test_same_images_keep_the_direct_scope(self):
        page = self.page(A, C, limit=1)
        self.assertNotIn("provider_check", page)
        self.assertEqual(page["items"][0], self.local()["items"][0])
        self.assertEqual(page["items"][0]["limits"], [deep_compare.DIRECT_SCOPE])

    def test_exact_project_tuple_and_local_evidence_before_lookup(self):
        local = self.local()
        row, = local["items"]
        cases = [dict(local, projects=dict(current=B, other=A, support=None)),
                 dict(local, projects=dict(current=A, other=B, support=C)),
                 dict(local, projects=None), dict(local, items=[row] * 201)]
        for patch_row in (dict(after=None), dict(status="unknown"), dict(status="review"),
                          dict(truncated=True), dict(conflicts=["Uncertain"]), dict(limits=[]),
                          dict(evidence=[]), dict(differences=["returns"]), dict(alternatives=[row["before"]]),
                          dict(dependencies={}), dict(after=dict(row["after"], module=self.left)),
                          dict(after=dict(row["after"], address="0x102")), dict(after=dict(row["after"], rva="0x9"))):
            cases.append(dict(local, items=[dict(row, **patch_row)]))
        with patch.object(hints, "_direct", side_effect=AssertionError):
            for page in cases:
                self.assertIs(hints.decorate(self.db, A, B, None, page), page)
            for pid, other, extra in ((A, A, None), ("invalid", B, None), (A, B, B), (A, B, "invalid")):
                page = dict(local, projects=dict(current=pid, other=other, support=extra))
                self.assertIs(hints.decorate(self.db, pid, other, extra, page), page)

    def test_indexed_read_only_without_body_or_annotation_queries(self):
        local = self.local()
        snapshot = deepcopy(local)
        for sql, args in ((hints._DIRECT, (A, B, self.reader, "0x100")),
                          (hints._ROLES, ("_grid_0", A)), (hints.roles._IMPORT, (A, self.reader, "0x4000"))):
            plan = [r[3] for r in self.db.execute("EXPLAIN QUERY PLAN " + sql, args)]
            self.assertTrue(all("SEARCH " in line and "INDEX " in line for line in plan), plan)

        def policy(action, table, *_):
            if action == sqlite3.SQLITE_READ and table in {"bodies", "notes", "note_history", "questions", "jobs"}:
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK

        self.db.execute("PRAGMA query_only=ON")
        self.db.set_authorizer(policy)
        page = hints.decorate(self.db, A, B, None, local)
        self.assertEqual(page["provider_check"]["flagged"], 1)
        self.assertIs(hints.decorate(self.db, A, B, None, page), page)
        self.assertEqual(local, snapshot)

    def reject(self, query, params):
        page = self.local()
        self.db.execute("SAVEPOINT sample")
        try:
            self.assertGreater(self.db.execute(query, params).rowcount, 0)
            self.assertIs(hints.decorate(self.db, A, B, None, page), page)
        finally:
            self.db.execute("ROLLBACK TO sample")
            self.db.execute("RELEASE sample")

    def test_incomplete_records_and_extra_edges_keep_the_original_page(self):
        variants = [
            ("UPDATE projects SET linked=0 WHERE id=?", (B,)),
            ("UPDATE projects SET ready=0 WHERE id=?", (A,)),
            ("UPDATE projects SET profile='other' WHERE id=?", (B,)),
            ("UPDATE modules SET incomplete=1 WHERE mid=?", (self.reader,)),
            ("UPDATE modules SET blocked=1 WHERE mid=?", (self.left,)),
            ("UPDATE modules SET sha256=? WHERE mid=?", ("0" * 64, self.right)),
            ("UPDATE modules SET architecture='x86-64' WHERE mid=?", (self.left,)),
            ("UPDATE modules SET metadata='{}' WHERE mid=?", (self.reader,)),
            ("UPDATE functions SET status='pending' WHERE mid=?", (self.right,)),
            ("UPDATE functions SET status='partial' WHERE rva=?", ("0x100",)),
            ("UPDATE functions SET size=6 WHERE rva=?", ("0x100",)),
            ("UPDATE functions SET namespace='moved' WHERE mid=?", (self.left,)),
            ("UPDATE functions SET thunk=0 WHERE mid=?", (self.reader,)),
            ("UPDATE functions SET name='changed' WHERE rva=?", ("0x100",)),
            ("UPDATE functions SET exported=0 WHERE mid=?", (self.right,)),
            ("UPDATE edges SET raw='{' WHERE source=?", ("0x100",)),
            ("UPDATE edges SET raw=? || raw WHERE source=?", (" " * 8192, "0x4000")),
            ("UPDATE bindings SET status='unresolved' WHERE pid=?", (A,)),
            ("UPDATE bindings SET target_mid=? WHERE pid=?", (self.left, B)),
            ("DELETE FROM members WHERE pid=? AND mid=?", (B, self.right)),
        ]
        for source in ("0x100", "0x4000"):
            variants.append(("""INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw)
                SELECT mid,source,site,target,kind,symbol,library,raw FROM edges WHERE source=?""", (source,)))
        for sql, args in variants:
            with self.subTest(sql=sql):
                self.reject(sql, args)

    def test_unconfirmed_direct_call_and_ambiguous_binding_keep_the_original_page(self):
        raw = json.loads(self.db.execute("SELECT raw FROM edges WHERE source='0x100'").fetchone()[0])
        for key, value in dict(origin="unknown", computed=True, default_flow="jump", flow_override="CALL_RETURN",
                               instruction_mnemonic="call", site="0x8", target="0x7", via_thunk=None,
                               symbol="_moved", version="1", ordinal=1).items():
            with self.subTest(key=key):
                self.reject("UPDATE edges SET raw=? WHERE source='0x100'", (dump(dict(raw, **{key: value})),))
        link = json.loads(self.db.execute("SELECT candidates FROM bindings WHERE pid=?", (B,)).fetchone()[0])
        for change in (dict(truncated=True), dict(conflicts=["multiple"]), dict(candidates=link["candidates"] * 2),
                       dict(declarations=[]), dict(candidates=[dict(link["candidates"][0], library_origin="alias")])):
            self.reject("UPDATE bindings SET candidates=? WHERE pid=?", (dump(dict(link, **change)), B))

    def test_each_distinct_import_needs_a_fresh_declaration_in_the_same_image(self):
        self.add_call(1)
        self.add_call(2)
        self.add_call(3, shared=True)
        self.db.execute("UPDATE bindings SET candidates='{}' WHERE pid=? AND target_rva='0x4010'", (B,))
        with patch.object(hints, "monotonic", return_value=0):
            page = self.page()
        rows = [row for row in page["items"] if row["before"]["name"].startswith("_reader_")]
        self.assertEqual([row["status"] for row in rows], ["review", "stable", "review", "review"])
        self.assertEqual([i for i, row in enumerate(rows) if row.get("provider_hint")], [0, 2, 3])
        self.assertEqual(page["provider_check"], dict(checked=4, flagged=3, limit=None))

    def test_limits_preserve_direct_results_and_explain_the_stop(self):
        local = self.local()
        for i in range(1, 5):
            with patch.object(hints, "monotonic", side_effect=[0] * i + [1]):
                page = hints.decorate(self.db, A, B, None, local)
            self.assertEqual(page["items"], local["items"])
            self.assertEqual(page["provider_check"], dict(checked=0, flagged=0, limit="time"))
        for i in range(127):
            self.image("unrelated-" + str(i), (B,))
        page = hints.decorate(self.db, A, B, None, local)
        self.assertEqual(page["items"], local["items"])
        self.assertEqual(page["provider_check"], dict(checked=0, flagged=0, limit="modules"))

    def test_unique_thunk_budget_keeps_prior_hits_and_the_unchecked_tail(self):
        for i in range(1, 65):
            self.add_call(i)
        with patch.object(hints, "monotonic", return_value=0):
            page = self.page(limit=200)
        self.assertEqual(page["provider_check"], dict(checked=64, flagged=64, limit="thunks"))
        tail = next(row for row in page["items"] if row["before"]["name"] == "_reader_64")
        self.assertEqual(tail["status"], "stable")
        self.assertEqual(tail["limits"], [deep_compare.DIRECT_SCOPE])
        self.assertNotIn("provider_hint", tail)


if __name__ == "__main__":
    unittest.main()
