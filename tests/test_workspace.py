"""Real HTTP document serialization, optimistic writes and nested window layouts."""
from copy import deepcopy
import unittest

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
