"""Independent 1.5 and Studio clients sharing one disposable library."""
import asyncio
import unittest
import test_public as fixture
from test_public import setUpModule


class Drafts(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.Workspace.asyncSetUp

    @property
    def base(self):
        return "/api/projects/"+self.project

    async def test_client_negotiation_and_recovery(self):
        p = self.base+"/pipeline"
        classic = {"operations":[{"op":"reverse"}], "language":"python","data":"4142"}
        self.assertEqual((await self.client.get(p)).json(),{"revision":0,"pipeline":None})
        brief = (await self.client.get(self.base+"/export")).json()
        self.assertNotIn("project",brief)
        self.assertEqual(brief,(await self.client.get(self.base+"/export?legacy=false")).json())
        del self.client.headers["X-RMX-Client"]
        # An unchanged 1.5 request needs no special query parameters.
        self.assertIsNone((await self.client.get(p)).json())
        full = await self.client.get(self.base+"/export")
        self.assertIn("project",full.json())
        self.assertIn("rmx-project.json",full.headers["Content-Disposition"])
        self.assertEqual(brief,(await self.client.get(self.base+"/export?legacy=false")).json())
        self.assertEqual((await self.client.put(p,json=classic)).json(),{"saved":True})
        first = (await self.client.get(p)).json()
        self.assertEqual(first["operations"][0],{"op":"reverse","value":0,"table":[]})
        self.assertEqual(first,(await self.client.get(p+"?legacy=true")).json())
        self.assertEqual((await self.client.get(p+"?legacy=false")).json(),{"revision":1,"pipeline":first})
        original = {**first,"table_text":["первая строка\r\nвторая строка"],
                    "origin":{"kind":"scalar","binary_sha256":self.digest,"binary_name":"check",
                              "function_address":fixture.ADDRESS,"function_name":"check","operation_id":None}}
        stored = await self.client.put(p+"-draft",json={"pipeline":original,"expected_revision":1})
        self.assertEqual(stored.json(),{"revision":2,"pipeline":original})
        overwrite = {**classic,"data":"43"}
        guarded = await self.client.put(p,json=overwrite,headers={"X-RMX-Client":"studio"})
        self.assertEqual(guarded.status_code,409)
        self.assertEqual((await self.client.get(p)).json(),original)
        self.assertEqual((await self.client.put(p,json=overwrite)).json(),{"saved":True})
        self.assertEqual((await self.client.get(p)).json()["data"],"43")
        rows = (await self.client.get(p+"-history")).json()
        self.assertEqual([v["revision"] for v in rows["versions"]],[2,1])
        self.assertEqual(rows["versions"][0]["source"],"classic")
        self.assertNotIn("table_text",str(rows))
        self.assertEqual((await self.client.get(p+"-history/2")).json()["pipeline"],original)
        stale = await self.client.post(p+"-history/2/restore",json={"expected_revision":1})
        self.assertEqual(stale.status_code,409)
        self.assertEqual((await self.client.get(p+"-history")).json(),rows)
        ok = await self.client.post(p+"-history/2/restore",json={"expected_revision":3})
        self.assertEqual(ok.json(),{"revision":4,"pipeline":original})
        self.assertEqual((await self.client.get(p)).json(),original)
        self.assertEqual((await self.client.get(p+"-history/3")).json()["pipeline"]["data"],"43")
        self.assertEqual((await self.client.get(p+"-history/4")).status_code,404)
        self.assertNotIn("history",(await self.client.get(self.base+"/portable")).json())

    async def test_history_window_is_project_local_and_bounded(self):
        other = self.store.create_project("Другой")["id"]
        p = self.base+"/pipeline"
        for i in range(16):
            doc = {"revision":i,"pipeline":{"operations":[],"data":str(i),"table_text":["x"]}}
            self.assertEqual((await self.client.put(p,json=doc)).json()["revision"],i+1)
        rows = (await self.client.get(p+"-history")).json()
        self.assertEqual(rows["limit"],12)
        self.assertEqual([v["revision"] for v in rows["versions"]],list(range(15,3,-1)))
        self.assertEqual((await self.client.get(p+"-history/3")).status_code,404)
        url = "/api/projects/"+other+"/pipeline-history/15"
        self.assertEqual((await self.client.get(url)).status_code,404)
        self.assertEqual((await self.client.post(url+"/restore",json={"expected_revision":0})).status_code,404)
        self.assertEqual((await self.client.get(p+"-history")).json(),rows)

    async def test_simultaneous_restore_and_edit_only_commit_once(self):
        p = self.base+"/pipeline"
        async def edit(i):
            return await self.client.put(p,json={"revision":i,"pipeline":{"operations":[],"data":str(i)}})
        for i in range(2):
            self.assertEqual((await edit(i)).status_code,200)
        results = await asyncio.gather(self.client.post(p+"-history/1/restore",json={"expected_revision":2}),edit(2))
        self.assertEqual(sorted(r.status_code for r in results),[200,409])
        self.assertEqual((await self.client.get(p)).json()["revision"],3)
        self.assertEqual((await self.client.get(p+"-history/2")).json()["pipeline"]["data"],"1")
