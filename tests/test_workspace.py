"""Real HTTP document serialization, optimistic writes and nested window layouts."""
import asyncio
from copy import deepcopy
import unittest
from unittest.mock import patch

import test_public as fixture
from test_public import setUpModule  # staged service and synthetic project

TABS = ["Source","ASM","P-code","Graph","Sections","Strings","Bytes","Search","Info"]


def leaf(*tabs):
    return {"kind":"tabs", "weight":42, "active":tabs[0], "tabs":list(tabs)}


def split(*items, kind="row"):
    return {"kind":kind,"weight":100, "children":list(items)}


def layout():
    first = leaf("Source","Info","P-code")
    second = split(leaf("ASM","Graph"),leaf("Sections","Strings","Bytes"),kind="column")
    dock = {"order":TABS, "hidden":["Search"], "pinned":None, "position":"right",
            "split":44, "rail":True, "tree":split(first,second)}
    return {"width":235, "side":"right", "dock":dock}


def practice():
    return {"format":"rmx.playground/1", "lesson":"receipt", "exercise":1,
            "attempts":[2]+[0]*17, "completed":[0], "inputs":[3,120,20]}


class ProjectSections(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.Workspace.asyncSetUp

    def section(self, name):
        return f"/api/projects/{self.project}/" + name

    async def test_type_hint_revision_conflicts_privacy_and_transfer(self):
        url = self.section(f"binaries/{self.bid}/type-hints/0x00001000")
        self.store.cache(self.digest, "functions", {"functions": self.index["nodes"]})
        other = self.store.create_project("Other")["id"]
        index = self.section(f"binaries/{self.bid}/type-hints")
        empty = {"addresses": [], "partial": False}
        self.assertEqual((await self.client.get(index)).json(), empty)
        self.assertEqual((await self.client.get(index.replace(self.project, other))).status_code, 404)
        self.assertEqual((await self.client.get(index, params={"sha256": "bad"})).status_code, 422)
        self.assertEqual((await self.client.get(index, params={"sha256": "0"*64})).status_code, 409)
        self.assertEqual((await self.client.get(url)).json(), {"text": "", "revision": 0})
        spec = {"text": "unsigned private_total(int x)", "revision": 0}
        remote = url.replace(self.project, other)
        self.assertEqual((await self.client.get(remote)).status_code, 404)
        self.assertEqual((await self.client.put(remote, json=spec)).status_code, 404)
        self.assertEqual((await self.client.put(url, params={"sha256": "0"*64}, json=spec)).status_code, 409)
        self.assertEqual((await self.client.get(url, params={"sha256": "0"*64})).status_code, 409)
        for bad in ({"text": 2}, {"revision": True}, {"revision": -1}, {"text": "x"*513},
                    {"text": "x\ry"}, {"text": "x\x00y"}, {"extra": True}):
            self.assertEqual((await self.client.put(url, json={**spec, **bad})).status_code, 422, bad)
        for addr in ("0x", "abc", "0x12345678901234567"):
            invalid = url.replace("0x00001000", addr)
            self.assertEqual((await self.client.get(invalid)).status_code, 422)
            self.assertEqual((await self.client.put(invalid, json=spec)).status_code, 422)
        writes = await asyncio.gather(*(self.client.put(url, json=spec, params={"sha256": self.digest})
                                        for _ in range(2)))
        self.assertEqual(sorted(w.status_code for w in writes), [200, 409])
        saved = {**spec, "revision": 1}
        result = await self.client.get(index, params={"sha256": self.digest})
        self.assertEqual(result.headers["Cache-Control"], "no-store")
        self.assertEqual(result.json(), {"addresses": ["0x1000"], "partial": False})
        self.assertEqual((await self.client.get(url.replace('0x00001000', '0x1000'))).json(), saved)
        for path in (self.section("export"), self.section("export?legacy=true"),
                     f"/api/binaries/{self.bid}/annotations", f"/api/binaries/{self.bid}/functions/0x1000"):
            response = await self.client.get(path)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("private_total", response.text)
        for path in ("portable", "portable?target=1.5"):
            response = await self.client.get(self.section(path))
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIn("private_total", response.text)
        undo = await self.client.put(url, json={"text": "", "revision": 1})
        self.assertEqual(undo.json(), {"text": "", "revision": 2})
        self.assertEqual((await self.client.get(index)).json(), empty)
        self.assertEqual((await self.client.put(url, json=spec)).status_code, 409)
        self.assertNotIn("rmxTypeHintsV1", (await self.client.get(self.section("portable"))).json()["layout"])

    async def test_type_hint_requires_one_matching_function_but_clears_historical_text(self):
        url = self.section(f"binaries/{self.bid}/type-hints/0x1000")
        spec = {"text": "long total(void)", "revision": 0}
        self.assertEqual((await self.client.put(url, json=spec)).status_code, 409)
        # Older workspaces carry the catalog in metadata.
        self.store.update_binary(self.bid, "ready", {"functions": self.index["nodes"]})
        saved = {**spec, "revision": 1}
        self.assertEqual((await self.client.put(url, json=spec)).json(), saved)
        duplicate = {"address": "0x00001000", "name": "other"}
        missing = {"address": "0x1001", "name": "next"}
        for index in ({"functions": [*self.index["nodes"], duplicate]}, {"functions": [missing]},
                      {"functions": self.index["nodes"], "analysis_engine": "old"}):
            self.store.cache(self.digest, "functions", index)
            self.assertEqual((await self.client.put(url, json=saved)).status_code, 409)
            self.assertEqual((await self.client.get(url)).json(), saved)
        cleared = await self.client.put(url, json={"text": "", "revision": 1})
        self.assertEqual(cleared.json(), {"text": "", "revision": 2})

    async def test_note_transfer_never_applies_type_hints_from_another_project(self):
        self.store.cache(self.digest, "functions", {"functions": self.index["nodes"]})
        source = self.section(f"binaries/{self.bid}/type-hints/0x1000")
        text = "int source_only(void)"
        self.assertEqual((await self.client.put(source, json={"text": text, "revision": 0})).status_code, 200)
        data = (await self.client.get(self.section("portable"))).content
        upload = {"file": ("project.json", data)}
        other = self.store.project_from_file("Elsewhere", "sample.exe", fixture.FILE_BYTES)
        root = f"/api/projects/{other['project_id']}"
        endpoint = root + f"/binaries/{other['id']}/type-hints/0x1000"
        preview = await self.client.post(root + "/notes/preview", files=upload)
        self.assertEqual(preview.status_code, 200)
        self.assertNotIn("source_only", preview.text)
        changes = preview.json()["changes"]
        self.assertEqual(len(changes), 1)
        self.assertEqual((await self.client.post(root + "/notes/apply", json={"changes": changes})).status_code, 200)
        self.assertEqual((await self.client.get(endpoint)).json(), {"text": "", "revision": 0})
        with patch.object(self.api, "start_analysis") as enqueue:
            imported = await self.client.post("/api/projects/import", files=upload)
        self.assertEqual(imported.status_code, 200)
        self.assertNotIn("source_only", imported.text)
        copy = imported.json()
        bid = copy["binaries"][0]["id"]
        enqueue.assert_called_once_with(bid)
        endpoint = f"/api/projects/{copy['id']}/binaries/{bid}/type-hints/0x1000"
        self.assertEqual((await self.client.get(endpoint)).json(), {"text": text, "revision": 1})

    async def test_independent_revisions_portable_and_conflicts(self):
        for dest,key,payload in [("playground","progress",practice()),("workspace-view","view",layout())]:
            url = self.section(dest)
            self.assertEqual((await self.client.get(url)).json(), {"revision":0,key:None})
            record = {"revision":0, key:payload}
            saved = (await self.client.put(url,json=record)).json()
            self.assertEqual(saved, {**record,"revision":1})
            self.assertEqual((await self.client.put(url,json=record)).status_code,409)
            self.assertEqual((await self.client.get(url)).json(),saved)
        resp = await self.client.put(self.section("layout"),json={"layout":{"tab":"ASM","rmxPlaygroundV1":{}}})
        self.assertEqual(resp.json(),{"saved":True})
        portable = (await self.client.get(self.section("portable"))).json()
        copy = self.api.project_io.import_project(self.store,portable)
        self.assertNotEqual(self.project,copy["id"])
        previous = self.project
        self.project = copy["id"]
        state = (await self.client.get(self.section("workspace-view"))).json()
        self.assertEqual(state,{"revision":1,"view":layout()})
        saved = {"revision":1,"progress":practice()}
        self.assertEqual((await self.client.get(self.section("playground"))).json(),saved)
        other = {**saved,"progress":{**practice(),"lesson":"loop","inputs":[2,3,4,5]}}
        self.assertEqual((await self.client.put(self.section("playground"),json=other)).status_code,200)
        self.project = previous
        self.assertEqual((await self.client.get(self.section("playground"))).json(),saved)

    async def test_nested_panels_validate_ownership_and_shape(self):
        url = self.section("workspace-view")
        original = layout()
        bad = [split(leaf("Source"),leaf("Source")), leaf("Search"),
               split(leaf(*TABS[:-1]),leaf("Info")), split(leaf(*TABS[:-1])),
               {**leaf(*TABS[:7],"Info"),"active":"Search"},
               {**leaf(*TABS[:7],"Info"),"weight":0},
               {**original["dock"]["tree"],"kind":"grid"},
               {**original["dock"]["tree"],"weight":True},
               {**original["dock"]["tree"],"extra":False}]
        for tree in bad:
            view = deepcopy(original)
            view["dock"]["tree"] = tree
            self.assertEqual((await self.client.put(url,json={"revision":0,"view":view})).status_code,422,tree)
        self.assertIsNone((await self.client.get(url)).json()["view"])
        compact = {"width":200,"side":"left"}
        self.assertEqual((await self.client.put(url,json={"revision":0,"view":compact})).json()["view"],compact)
        dock = deepcopy(original["dock"])
        del dock["tree"]
        old = {**compact,"dock":dock}
        self.assertEqual((await self.client.put(url,json={"revision":1,"view":old})).json()["view"],old)

    async def test_learning_progress_is_numbers_only_and_limited(self):
        url = self.section("playground")
        cases = [{"attempts":[1]*19},{"attempts":[1]*17},{"attempts":[True]*18},
                 {"inputs":[1]*5},{"inputs":[1.1]},{"inputs":[-1]},{"inputs":[1,120]},{"inputs":[1,120,100]},{"inputs":[10000]},
                 {"answer":"private"},{"lesson":"unknown"},{"completed":[17,17]},
                 {"completed":[18]}, {"exercise":-1},{"exercise":3},{"exercise":True}]
        for change in cases:
            reply=await self.client.put(url,json={"revision":0,"progress":{**practice(),**change}})
            self.assertEqual(reply.status_code,422,change)
            self.assertNotIn("private",reply.text)
        self.assertIsNone((await self.client.get(url)).json()["progress"])
        self.assertEqual((await self.client.get("/api/projects/absent/playground")).status_code,404)
        self.assertEqual((await self.client.put("/api/projects/absent/playground",
                    json={"revision":0,"progress":practice()})).status_code,404)
