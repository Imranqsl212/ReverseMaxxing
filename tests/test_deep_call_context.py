# SPDX-License-Identifier: MIT
"""Service-adapter checks with inert loader tables and a decoded fixture."""
import asyncio
import unittest
from unittest.mock import patch

import test_deep_calls as fixture
from service import deep_call_context as context, deep_catalog, deep_store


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
