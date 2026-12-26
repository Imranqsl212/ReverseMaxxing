# SPDX-License-Identifier: MIT
"""Project-wide lookup must verify a live reference, not just matching bytes."""
import asyncio
import json
import struct
import threading
import unittest
from unittest.mock import patch

from test_deep_addresses import picture
from test_deep_registrations import sample
import test_deep_engine_unwind as fixtures


@unittest.skipUnless(fixtures.CAPSTONE, "Needs the optional detailed x86-64 decoder")
class Lookup(unittest.TestCase):
    setUp = fixtures.DeclaredExtent.setUp
    upload = fixtures.DeclaredExtent.upload
    pending = fixtures.DeclaredExtent.pending
    index = fixtures.DeclaredExtent.index

    def load(self):
        from service import deep_labels
        self.labels = deep_labels
        self.pid = self.upload([("Draw/menu",sample()),("Draw/canvas",picture(b"show-lesson")),
                                ("Draw/arm",fixtures.image(b"\xc0\x03\x5f\xd6",arm=True)),
                                ("Draw/empty",picture(b"hide-lesson"))])
        self.mids = self.index(self.pid)

    def search(self, label="show-lesson", **kw):
        return asyncio.run(self.labels.search(self.store, self.pid, label, **kw))

    def test_direct_and_relocated_match_from_a_text_only_start(self):
        self.load()
        response = self.search()
        self.assertEqual(response["scope"],dict(modules=4,eligible=3))
        self.assertTrue(response["partial"])
        self.assertIn("static-only",response["limits"])
        self.assertIn("unsupported",response["limits"])
        self.assertEqual(response["page"]["checked"],3)
        self.assertEqual(response["page"]["skipped"],1)
        self.assertEqual(response["page"]["locations"],2)
        self.assertEqual([i["kind"] for i in response["items"]],["table-label","checked-label"])
        self.assertEqual([i["path"] for i in response["items"]],["Draw/menu","Draw/canvas"])
        self.assertEqual([i["module"] for i in response["items"]],self.mids[:2])
        self.assertEqual(response["items"][0]["record"]["value"],2)
        self.assertIsNone(response["next"])
        self.assertEqual([],self.search("show-les")["items"])
        self.assertEqual([],self.search("SHOW-lesson")["items"])
        scoped=self.search(module=self.mids[1])
        self.assertEqual(scoped["items"],[response["items"][1]])
        self.assertNotIn("show-lesson",json.dumps(response))
        with self.store.db() as db:
            for table in ("notes","fragments","bodies","functions","edges"):
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0],0)

    def test_coverage_continues_across_empty_pages_and_rejects_an_old_scope(self):
        self.load()
        expected=self.search()["items"]
        with patch.object(self.labels,"_MODULES",1):
            result=self.search()
            first=result["next"]
            self.assertTrue(first)
            self.assertNotIn("show-lesson",first)
            for case in (dict(label="other"),dict(module=self.mids[1]),dict(module=self.mids[0])):
                with self.assertRaises(ValueError):
                    self.search(cursor=first,**case)
            collected=list(result["items"])
            pages=1
            while result["next"]:
                result=self.search(cursor=result["next"])
                collected.extend(result["items"])
                pages+=1
                self.assertLessEqual(pages,4)
            self.assertEqual(pages,4)
            self.assertEqual(collected,expected)
            with self.store.db() as db:
                db.execute("UPDATE catalog_state SET snapshot='changed' WHERE mid=?",(self.mids[1],))
            with self.assertRaises(ValueError):
                self.search(cursor=first)

    def test_a_changed_blob_is_not_a_negative_answer(self):
        self.load()
        with self.store.db() as db:
            entry=fixtures.catalog._member(db,self.pid,self.mids[0])
        path=self.store.blob(entry)
        with path.open("r+b") as stream:
            stream.seek(-1,2)
            stream.write(b"\x01")
        result=self.search()
        self.assertEqual([x["module"] for x in result["items"]],[self.mids[1]])
        self.assertIn("changed",result["limits"])
        self.assertEqual(result["page"]["skipped"],2)

    def test_inert_instruction_bytes_after_return_do_not_count_as_a_reference(self):
        from service import deep_labels
        self.labels=deep_labels
        data=bytearray(picture(b"show-lesson"))
        data[0x1000]=0xc3
        self.pid=self.upload([("Drawing",bytes(data))])
        self.index(self.pid)
        result=self.search()
        self.assertEqual(result["items"],[])
        self.assertEqual(result["page"]["locations"],1)
        self.assertIn("unresolved",result["limits"])

    def test_bad_query_wrong_module_and_interruption(self):
        self.load()
        for name in ("","a\nb","x"*97,"я"*49):
            with self.assertRaises(ValueError):
                self.search(name)
        with self.assertRaises(KeyError):
            self.search(module="f"*64)
        with self.assertRaises(ValueError):
            self.search(cursor="wrong")
        stop=threading.Event()
        stop.set()
        with self.assertRaises(InterruptedError):
            self.labels._run(self.store,self.pid,"show-lesson",None,None,stop.is_set)

    def test_queued_catalog_is_visible_but_its_raw_candidates_are_not_claimed(self):
        from service import deep_labels
        self.labels=deep_labels
        self.pid=self.upload([("Drawing",sample())])
        response=self.search()
        self.assertEqual(response["items"],[])
        self.assertIn("pending",response["limits"])
        self.assertEqual(response["page"]["skipped"],1)

    def test_two_pages_inside_the_same_function_then_a_different_module(self):
        from service import deep_labels
        self.labels=deep_labels
        code=bytearray()
        for i in range(39):
            code.extend(bytes.fromhex("48 8d 35")+struct.pack("<i",0x1000-7*(i+1)))
        raw=bytearray(fixtures.image(bytes(code)+b"\xc3"))
        struct.pack_into("<Q",raw,40,0x400)
        struct.pack_into("<H",raw,56,3)
        raw.extend(bytes(0x2000-len(raw)))
        raw.extend(b"show-lesson\0")
        struct.pack_into("<II6Q",raw,176,1,4,0x2000,0x2000,0x2000,12,12,4096)
        self.pid=self.upload([("Panel",bytes(raw)),("Menu",sample())])
        first,second=self.index(self.pid)
        page=self.search()
        self.assertEqual(len(page["items"]),32)
        self.assertTrue(page["next"])
        more=self.search(cursor=page["next"])
        self.assertFalse(more["next"])
        actual=[(r["module"],r["site"]) for r in page["items"]+more["items"]]
        self.assertEqual(actual,[(first,hex(0x1000+7*i)) for i in range(39)]+[(second,"0x100c")])
        self.assertEqual(more,self.search(cursor=page["next"]))

    def test_scan_ceiling_is_reported_even_when_addresses_are_not_references(self):
        from service import deep_labels
        self.labels=deep_labels
        data=bytearray(picture(b"show-lesson"))
        data[0x1000:0x1000+14]=(bytes.fromhex("48 8d 35 00 00 00 00")*2)
        self.pid=self.upload([("Panel",bytes(data))])
        self.index(self.pid)
        with patch.object(self.labels,"_DECODE_LIMIT",1):
            result=self.search()
        self.assertEqual(result["items"],[])
        self.assertIn("read-limit",result["limits"])
        self.assertEqual(result["page"]["limited"],1)

    def test_budgeted_pages_move_forward_even_if_all_candidates_were_rejected(self):
        self.load()
        with patch.object(self.labels, "_FRAMES",1):
            first=self.search()
            self.assertEqual([r["module"] for r in first["items"]],self.mids[:1])
            second=self.search(cursor=first["next"])
            self.assertEqual([r["module"] for r in second["items"]],self.mids[1:2])
            self.assertNotEqual(first["next"],second["next"])
            third=self.search(cursor=second["next"])
            self.assertEqual(third["items"],[])
            self.assertIsNone(third["next"])
