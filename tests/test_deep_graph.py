# SPDX-License-Identifier: MIT
"""Synthetic library fixtures. Loader records and engine rows remain disjoint."""
import unittest

import test_deep_store as fixture
from test_deep_catalog import declaration
from service import deep_catalog, deep_graph as graph, deep_groups as groups, deep_views as views


def edge(src, dst=None, kind="direct", **extra):
    return dict(source=hex(16*src), site=hex(16*src+4), target=None if dst is None else hex(16*dst),
                kind=kind, origin="fixture", **extra)


class Graph(unittest.TestCase):
    # Reuse the service integration harness without repeating its tests.
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    read = fixture.StoreCase.read
    edit = fixture.StoreCase.edit

    def _graph(self, duplicate=False, computed=False):
        app = declaration("editor.dll", "save", supplier="paint.dll", symbol="paint")
        lib = declaration("paint.dll", "paint")
        inputs = [("editor.dll", app), ("paint.dll", lib)]
        if duplicate:
            inputs.append(("other/paint.dll", declaration("paint.dll", "paint", tag=42)))
        pid = self.upload(inputs)
        while mid := self.read(deep_catalog.next_module, pid):
            job = dict(self.read(fixture.ds.member, pid, mid))
            deep_catalog.run(self.store, pid, job, lambda: False)
        mids = []
        for index in range(len(inputs)):
            job = self.commit(pid, "open", fixture.response())
            mid = job["mid"]
            mids.append(mid)
            self.commit(pid, "functions", fixture.response([
                fixture.function(256, "save" if index == 0 else "paint"),
                fixture.function(257, "write_pixels"), fixture.function(258, "finish")]))
            edges = [edge(256, 257), edge(257, 256), edge(257, 258)]
            if index == 0:
                edges.append(edge(258, kind="indirect" if computed else "import", symbol="paint", library="paint.dll"))
            self.commit(pid, "edges", fixture.response(edges))
        self.assertEqual(self.store.next_job(pid)["action"], "link")
        self.assertTrue(graph.link_page(self.store, pid, 0))
        self.assertFalse(graph.link_page(self.store, pid, 0))
        return pid, mids

    def test_separate_import_implementation_requires_unique_completed_provider(self):
        pid, (app, lib) = self._graph()
        source = (pid, app, "0x1020")
        with self.store.db(True) as db:
            db.execute("UPDATE functions SET status='partial',reason='external-placeholder',size=1,thunk=1 "
                       "WHERE mid=? AND rva='0x1020'", (app,))
            db.execute("""UPDATE edges SET raw=json_set(raw,'$.origin','Ghidra thunk')
                          WHERE mid=? AND kind='import'""", (app,))
        self.assertIsNone(self.read(views.detail, *source)["implementation"])
        with self.store.db(True) as db:
            db.execute("UPDATE functions SET status='ok' WHERE mid=? AND rva='0x1000'", (lib,))
            db.execute("INSERT INTO bodies SELECT fid,? FROM functions WHERE mid=? AND rva='0x1000'",
                       (b"payload is deliberately never decoded here", lib))
        result = self.read(views.detail, *source)
        self.assertEqual(result["function"]["status"], "partial")
        self.assertEqual(result["function"]["module"], app)
        self.assertEqual(result["implementation"]["module"], lib)
        self.assertEqual(result["implementation"]["rva"], "0x1000")
        self.assertIsNone(result["body"])
        with self.store.db(True) as db:
            db.execute("UPDATE projects SET linked=0 WHERE id=?", (pid,))
        self.assertIsNone(self.read(views.detail, *source)["implementation"])

    def test_link_chain_and_reverse_with_identical_offsets(self):
        pid, (app, lib) = self._graph()
        path = self.read(graph.route, pid, app, "0x1000", lib, "0x1010")
        self.assertEqual(path["status"], "linked")
        self.assertEqual([x["kind"] for x in path["steps"]], ["direct", "direct", "import", "direct"])
        self.assertEqual(path["steps"][2]["target"]["module"], lib)
        page = self.read(graph.edges, pid, lib, "0x1000", "in", limit=1)
        self.assertIsNotNone(page["next"])
        more = self.read(graph.edges, pid, lib, "0x1000", "in", cursor=page["next"])
        self.assertEqual({x["source"]["module"] for x in page["items"]+more["items"]}, {app, lib})
        self.assertEqual(self.read(views.status, pid)["links"], 7)
        self.assertEqual(self.read(graph.route, pid, lib, "0x1000", app, "0x1000")["status"], "unknown")
        self.assertEqual(self.read(graph.route, pid, app, "0x1000", lib, "0x1010", depth=1)["status"], "partial")
        self.assertEqual(self.read(views.detail, pid, app, "0x1000")["body"], None)

    def test_two_suppliers_and_computed_reference_remain_unsettled(self):
        for duplicate, computed, expected in [(True, False, "ambiguous"), (False, True, "possible")]:
            with self.subTest(status=expected):
                if computed:
                    self.home = self.home/"computed"
                    self.store = fixture.ds.DeepStore(self.home, "sample-1")
                pid, (app, lib, *others) = self._graph(duplicate, computed)
                route = self.read(graph.route, pid, app, "0x1000", lib, "0x1010")
                self.assertEqual(route["status"], "unknown")
                alternative, = route["alternatives"]
                self.assertEqual(alternative["status"], expected)
                self.assertIsNone(alternative["target"])
                self.assertEqual(len(alternative["candidates"]), 1 + len(others))
                self.assertEqual(self.read(views.status, pid)["unresolved"], 1)

    def test_groups_have_distinct_components_and_manual_boundaries(self):
        pid, (app, lib) = self._graph()
        self.assertFalse(groups.build(self.store, pid, lambda: True))
        self.assertTrue(groups.build(self.store, pid))
        raw = self.read(groups.groups, pid)["items"]
        self.assertEqual(sorted((x["kind"], x["size"]) for x in raw),
                         [("component", 6), ("group", 3), ("group", 3)])
        self.edit(views.save_note, pid, app, "0x1000", 0, "", "toolbar")
        revised = self.read(groups.groups, pid)["items"]
        self.assertEqual(sorted((x["kind"], x["size"]) for x in revised),
                         [("component", 6), ("group", 2), ("group", 3), ("manual", 1)])
        for item in revised:
            self.assertEqual(self.read(views.functions, pid, group=item["id"])["total"], item["size"])

    def test_hub_cannot_merge_independent_jobs(self):
        pid = self.upload()
        mid = self.commit(pid, "open", fixture.response())["mid"]
        self.commit(pid, "functions", fixture.response(map(fixture.function, range(11))))
        self.commit(pid, "edges", fixture.response([edge(i, 10) for i in range(10)]+[edge(1, 2), edge(3, 4)]))
        graph.link_page(self.store, pid, 0)
        groups.build(self.store, pid)
        result = self.read(groups.groups, pid)["items"]
        self.assertEqual([g["size"] for g in result if g["kind"] == "component"], [11])
        self.assertEqual([g["size"] for g in result if g["kind"] == "shared"], [1])
        self.assertEqual(max(g["size"] for g in result if g["kind"] == "group"), 2)

    def test_small_resident_module_does_not_seal_bindings_early(self):
        pid = self.upload([("first", fixture.image(b"a")), ("second", fixture.image(b"b"))])
        mid = self.commit(pid, "open", fixture.response())["mid"]
        self.commit(pid, "functions", fixture.response([fixture.function(1)]))
        self.commit(pid, "edges", fixture.response())
        job = self.store.next_job(pid, current=mid)
        self.assertEqual(job["action"], "bodies")
        self.assertFalse(self.store.state(pid)["linked"])


if __name__ == "__main__":
    unittest.main()
