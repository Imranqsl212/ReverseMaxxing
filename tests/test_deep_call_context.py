# SPDX-License-Identifier: MIT
"""Service-adapter checks with inert loader tables and a decoded fixture."""
import asyncio
import json
import unittest
from unittest.mock import patch

import test_deep_calls as fixture
from service import deep_call_context as context, deep_call_checks as checks, deep_catalog, deep_reports, deep_store
from service.deep_views import Conflict


class CallContext(unittest.TestCase):
    setUp = fixture.Calls.setUp
    upload = fixture.Calls.upload
    pending = fixture.Calls.pending
    index = fixture.Calls.index
    ingest = fixture.Calls.ingest
    page = fixture.Calls.page
    selection = dict(owner="0x600", site="0x600", thunk="0x650")

    def setup_image(self):
        pid, (mid, lib) = self.ingest()
        self.assertTrue(self.page(pid, mid))
        with self.store.db() as db:
            digest = deep_store.member(db, pid, mid)["sha256"]
        return pid, mid, lib, digest

    def search(self, pid, mid, anchors, selection=selection):
        return asyncio.run(context.search(self.store, pid, mid, "paint_width", anchors, selection))

    def test_saved_versions_share_one_inventory_per_page_and_keep_legacy_digests(self):
        pid, mid, lib, _ = self.setup_image()
        # One image has a range index. The other is still waiting for its turn.
        def legacy(db, module):
            members = [tuple(row) for row in db.execute("""SELECT m.mid,c.status,c.snapshot FROM members m
                LEFT JOIN catalog_state c ON c.mid=m.mid AND c.profile=?
                WHERE m.pid=? ORDER BY m.mid""", (deep_catalog.Catalog.profile, pid))]
            site = db.execute("""SELECT r.snapshot,r.processed,r.status,r.skipped,r.limited,
                       a.digest,a.sites,a.clipped,a.omitted,a.status FROM catalog_state c
                JOIN range_state r USING(cid) JOIN api_state a USING(rid)
                WHERE c.mid=? AND c.profile=? AND r.profile=?""",
                (module, deep_catalog.Catalog.profile, checks.deep_calls.PROFILE)).fetchone()
            return checks.identity("call-check/2", pid, module, members, tuple(site) if site else None)

        with self.store.db(True) as db:
            db.execute("UPDATE catalog_state SET snapshot=? WHERE mid=?", ('paint • "α"\\\\', lib))
            for i, module in enumerate((mid, lib, mid)):
                query = dict(module=module, symbol="paint_width", selection=self.selection, anchors=[str(i)])
                receipt = dict(module=module, selection=self.selection, additional_calls=1,
                               status="pending", digest=str(i)*64)
                token = legacy(db, module)
                self.assertEqual(checks.revision(db, pid, module), token)
                db.execute("""INSERT INTO call_checks(pid,qid,request,receipt,version,updated)
                            VALUES (?,?,?,?,?,?)""",
                           (pid, checks._key(pid,query), checks.dump(query), checks.dump(receipt), token, i))
            for public in (False, True):
                trace = []
                db.set_trace_callback(trace.append)
                try:
                    page = checks.saved(db, pid, public=public)
                finally:
                    db.set_trace_callback(None)
                self.assertTrue(db.in_transaction)
                self.assertEqual([item["stale"] for item in page["items"]], [False, False, False])
                self.assertEqual(sum("FROM members" in sql for sql in trace), 1)
                self.assertEqual(sum("JOIN range_state" in sql for sql in trace), 1)
                one = checks.saved(db, pid, limit=1, public=public)
                self.assertEqual(one["items"], page["items"][:1])
                more = checks.saved(db, pid, one["next"], public=public)
                self.assertEqual(more["items"], page["items"][1:])
            db.execute("UPDATE api_state SET omitted=omitted+1")
            self.assertEqual([item["stale"] for item in checks.saved(db,pid)["items"]], [True,False,True])
            db.execute("UPDATE catalog_state SET snapshot='new' WHERE mid=?", (lib,))
        with self.store.db() as db:
            self.assertTrue(all(item["stale"] for item in checks.saved(db,pid)["items"]))
            self.assertFalse(db.in_transaction)

    def test_selection_cannot_be_rebound_and_wrong_names_are_not_paths(self):
        pid, mid, _, _ = self.setup_image()
        choices = self.search(pid, mid, [])
        self.assertEqual(choices["result"]["reason"], "select-anchors")
        self.assertEqual(choices["options"], [])
        self.assertEqual(choices["inventory"]["value"], {"reason": "no-run-record"})
        for key in self.selection:
            with self.assertRaises(context.Stale):
                self.search(pid, mid, [], {**self.selection, key:"0x710"})
        with self.assertRaises(ValueError):
            self.search(pid, mid, ["other","other"])

    def test_name_suggestions_are_bounded_but_prioritize_identical_export_spellings(self):
        pid, _, lib, _ = self.setup_image()
        rows = [dict(symbol="draw_"+str(i), owner="0x600",site=hex(i)) for i in range(150)]
        rows.extend([dict(symbol="paint_width", owner="0x600", site="0xff")]*2)
        with self.store.db() as db:
            options, more = context._options(db,pid,lib,rows,"draw_1")
            self.assertFalse(any(row["exported"] for row in options))
            mid = db.execute("SELECT mid FROM members WHERE pid=? AND mid<>?",(pid,lib)).fetchone()[0]
            options, more = context._options(db,pid,mid,rows,"draw_1")
        self.assertTrue(more)
        self.assertEqual(len(options), 128)
        self.assertEqual(options[0]["symbol"],"paint_width")
        self.assertTrue(options[0]["exported"])
        self.assertFalse(any(row["symbol"]=="draw_1" for row in options))

    def preview(self, mid, digest):
        edge = dict(site="0x600",source="0x600")
        edge["import"] = dict(symbol="paint_width",thunk="0x650",library="",version="")
        return dict(module=mid, digest=digest, status="preview", unwind=True,fragmentable=True,
                    rva="0x600", origin="Capstone 5.0.9", fingerprint="3"*64,
                    candidate=dict(size_conflict=False, rva="0x600"), edges=[edge],
                    instructions=[dict(rva="0x600",bytes="e8 4b 00 00 00",mnemonic="call")])

    def test_frame_and_declarations_are_revalidated_after_the_read(self):
        pid, mid, _, digest = self.setup_image()
        anchors = ["prepare","finish"]
        view = self.preview(mid,digest)
        with patch.object(deep_catalog,"preview",return_value=view):
            answer = self.search(pid,mid,anchors)
        self.assertEqual(answer["result"]["reason"],"missing-anchor")
        self.assertEqual(answer["result"]["witnesses"],[])
        self.assertEqual(answer["bindings"],{"paint_width":"possible"})
        for edit in (lambda v:v.update(digest="7"*64),lambda v:v.update(rva="0x610"),
                     lambda v:v["edges"][0]["import"].update(symbol="finish"),
                     lambda v:v["edges"][0]["import"].update(version="v1"),
                     lambda v:v["instructions"][0].update(bytes="e8 01 00 00 00")):
            view = self.preview(mid,digest)
            edit(view)
            with patch.object(deep_catalog,"preview",return_value=view), self.assertRaises(context.Stale):
                self.search(pid,mid,anchors)

        async def change(*args,**kwargs):
            with self.store.db(True) as db:
                db.execute("UPDATE api_state SET clipped=clipped+1")
            return self.preview(mid,digest)
        with patch.object(deep_catalog,"preview",change), self.assertRaises(context.Stale):
            self.search(pid,mid,anchors)

    def test_cancelling_a_read_does_not_start_a_solver_or_write_anything(self):
        pid, mid, _, _ = self.setup_image()

        async def run():
            entered = asyncio.Event()
            async def block(*args,**kwargs):
                entered.set()
                await asyncio.Event().wait()
            with patch.object(deep_catalog,"preview",block), patch.object(context.solver,"resolve") as solver:
                task = asyncio.create_task(context.search(
                    self.store,pid,mid,"paint_width",["prepare","finish"],self.selection))
                await asyncio.wait_for(entered.wait(),timeout=2)
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
                solver.assert_not_called()

        asyncio.run(run())
        self.assertEqual(self.search(pid,mid,[])["result"]["reason"],"select-anchors")
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM api_sites").fetchone()[0],1)

    def test_receipt_projects_nested_fields_and_copies_them(self):
        pid, mid, _, digest = self.setup_image()
        with patch.object(deep_catalog,"preview",return_value=self.preview(mid,digest)):
            answer = self.search(pid,mid,["private_drawing","finish"])
        original = checks._public(answer)
        expected = json.loads(json.dumps(original))
        answer["selection"] = dict(answer["selection"], label="private_drawing")
        answer["coverage"]["debug"] = {"path":"private.so"}
        self.assertEqual(checks._public(answer),expected)
        self.assertEqual(original,expected)

    def test_receipt_invalidated_by_changes_in_range_coverage(self):
        pid, mid, _, digest = self.setup_image()
        with patch.object(deep_catalog,"preview",return_value=self.preview(mid,digest)):
            answer = self.search(pid,mid,["private_drawing","finish"])
        item = checks.save(self.store,pid,answer,answer["token"])
        for field in ("skipped","limited"):
            with self.subTest(field=field), self.store.db(True) as db:
                original = checks.reopen(db,pid,item["id"])
                self.assertFalse(original["stale"])
                self.assertEqual(original["revision"], answer["revision"])
                db.execute(f"UPDATE range_state SET {field}={field}+1")
                changed = checks.reopen(db,pid,item["id"])
                self.assertTrue(changed["stale"])
                self.assertNotEqual(changed["revision"], original["revision"])
                db.execute(f"UPDATE range_state SET {field}={field}-1")

    def test_changed_question_cannot_reuse_the_saved_id(self):
        pid, mid, _, digest = self.setup_image()
        with patch.object(deep_catalog,"preview",return_value=self.preview(mid,digest)):
            answer = self.search(pid,mid,["private_drawing","finish"])
        saved = checks.save(self.store,pid,answer,answer["token"])
        with self.store.db(True) as db:
            detail = checks.reopen(db,pid,saved["id"])
            substitute = dict(detail["request"], anchors=["prepare","finish"])
            db.execute("UPDATE call_checks SET request=? WHERE qid=?",
                       (json.dumps(substitute),saved["id"]))
            with self.assertRaises(Conflict):
                checks.reopen(db,pid,saved["id"])
            with self.assertRaises(Conflict):
                checks.saved(db,pid)
            self.assertTrue(checks.saved(db,pid,public=True)["items"][0]["stale"])

    def test_saved_check_reopens_in_its_own_project_and_shares_only_offsets(self):
        pid, mid, _, digest = self.setup_image()
        other, _ = self.ingest(False)
        with patch.object(deep_catalog,"preview",return_value=self.preview(mid,digest)):
            a = self.search(pid,mid,["private_drawing","finish"])
            b = self.search(pid,mid,["finish","private_drawing"])
            c = self.search(pid,mid,["finish","prepare"])
        self.assertEqual(a["result"]["reason"],"missing-anchor")
        with self.assertRaises(Conflict):
            checks.save(self.store,pid,b,a["token"])
        with self.assertRaises(Conflict):
            checks.save(self.store,other,a,a["token"])
        first = checks.save(self.store,pid,a,a["token"])
        self.assertEqual(first["id"],checks.save(self.store,pid,b,b["token"])["id"])
        second = checks.save(self.store,pid,c,c["token"])
        self.assertNotEqual(second["id"],first["id"])
        with self.store.db() as db:
            page = checks.saved(db,pid,limit=1)
            self.assertEqual(page["items"][0]["id"],second["id"])
            self.assertEqual(checks.saved(db,pid,page["next"])["items"][0]["id"],first["id"])
            self.assertEqual(checks.saved(db,other)["items"],[])
            with self.assertRaises(KeyError):
                checks.reopen(db,other,first["id"])
            with self.assertRaises(ValueError):
                checks.saved(db,other,page["next"])
            item = checks.reopen(db,pid,first["id"])
            self.assertEqual(item["page"]["items"][0]["digest"],digest)
            self.assertEqual(item["request"]["anchors"],b["anchors"])
            self.assertFalse(item["stale"])
            public = deep_reports.report(db,pid)["call_checks"]
            self.assertEqual(len(public),2)
            self.assertEqual(public[1]["selection"],self.selection)
            for value in ("paint_width","private_drawing","finish","e8 4b","app.so",pid,"paint.so"):
                self.assertNotIn(value,json.dumps(public))
        with self.store.db(True) as db:
            db.execute("UPDATE api_state SET omitted=omitted+1")
        with self.assertRaises(Conflict):
            checks.save(self.store,pid,a,a["token"])
        with self.store.db() as db:
            self.assertTrue(checks.reopen(db,pid,first["id"])["stale"])
            self.assertTrue(all(r["stale"] for r in checks.saved(db,pid,public=True)["items"]))
