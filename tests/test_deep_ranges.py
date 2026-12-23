# SPDX-License-Identifier: MIT
"""Verify separate, resumable direct-call observations without a Java worker."""
from threading import Event
import unittest
from unittest.mock import patch

import test_deep_catalog as harness
import test_deep_engine_unwind as examples
from service import deep_ranges as ranges, deep_store, deep_views


class RangeStore(unittest.TestCase):
    setUp = harness.ModuleCatalog.setUp
    upload = harness.ModuleCatalog.upload
    pending = harness.ModuleCatalog.pending
    index = harness.ModuleCatalog.index
    read = harness.ModuleCatalog.read

    def fixture(self):
        # Two direct calls to the same start from one interval and a back edge.
        data = examples.image(bytes.fromhex("e806000000 e801000000 c3"), bytes.fromhex("e8f0ffffff c3"),
                              bytes.fromhex("ff1500000000 c3"), base=0x400000)
        pid = self.upload([("art.so", data)])
        mid, = self.index(pid)
        return pid, mid

    def test_unavailable_without_a_decoder_is_not_a_finished_pass(self):
        pid, mid = self.fixture()
        with patch.object(ranges.reader, "_VERSION", ""):
            self.assertEqual(self.read(ranges.waiting, pid), [])
            result = self.read(ranges.page, pid, mid)
            self.assertEqual(result["status"], "unavailable")
            self.assertTrue(result["partial"])
            self.assertEqual(self.store.next_job(pid)["action"], "open")

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_exact_incoming_link_beyond_first_page_is_bound_to_this_snapshot(self):
        pid, mid = self.fixture()
        self.assertTrue(ranges.run(self.store, pid, mid))
        # Both calls target the same start. Looking up the first caller is insufficient.
        one, two = self.read(ranges.page, pid, mid, "0x1000")["items"]
        first = self.read(ranges.page, pid, mid, two["target"], "in", limit=1)
        self.assertEqual([edge["site"] for edge in first["items"]], [one["site"]])
        self.assertIsNotNone(first["next"])
        self.assertIn("incoming_cursor", two)
        for call in (one, two):
            cursor = call["incoming_cursor"]
            exact = self.read(ranges.page, pid, mid, call["target"], "in", cursor=cursor)
            self.assertTrue(exact["partial"])
            self.assertIsNone(exact["next"])
            self.assertEqual(exact["items"], [{k: v for k, v in call.items() if k != "incoming_cursor"}])
            for rva, direction in (("0x1000", "in"), ("0x100b", "out")):
                with self.assertRaises(ValueError):
                    self.read(ranges.page, pid, mid, rva, direction, cursor=cursor)
        other, same_mid = self.fixture()
        self.assertEqual(mid, same_mid)
        with self.assertRaises(ValueError):
            self.read(ranges.page, other, mid, "0x100b", "in", cursor=two["incoming_cursor"])

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_pause_restart_cursor_and_reuse_preserve_the_original_counts(self):
        pid, mid = self.fixture()
        self.assertEqual(self.read(ranges.waiting, pid), [mid])
        stop = Event()
        save = ranges._commit

        def one_page(*args):
            result = save(*args)
            stop.set()
            return result

        with patch.object(ranges, "_commit", side_effect=one_page):
            self.assertFalse(ranges.run(self.store, pid, mid, stop.is_set, batch_size=1))
        page = self.read(ranges.page, pid, mid, "0x1000", limit=1)
        self.assertEqual((page["status"], page["processed"], page["total"]), ("running", 1, 3))
        self.assertEqual((page["source"]["instructions"], page["source"]["matched"]), (3, 2))
        self.assertTrue(page["partial"])
        self.assertEqual(page["items"][0]["site"], "0x1000")
        self.assertIsNotNone(page["next"])
        self.store = deep_store.DeepStore(self.home, "catalog-test")
        self.store.recover()
        self.store.transition(pid, "resume")
        self.store.begin(pid)
        self.assertTrue(ranges.run(self.store, pid, mid))
        self.assertEqual(self.read(ranges.waiting, pid), [])
        final = self.read(ranges.page, pid, mid, "0x1000", cursor=page["next"])
        self.assertEqual((final["status"], final["processed"], final["edges"]), ("indexed", 3, 3))
        self.assertEqual([x["site"] for x in final["items"]], ["0x1005"])
        reverse = self.read(ranges.page, pid, mid, "0x100b", "in")
        self.assertEqual([row["site"] for row in reverse["items"]], ["0x1000", "0x1005"])
        with self.assertRaises(ValueError):
            self.read(ranges.page, pid, mid, "0x1000", "in", cursor=page["next"])
        with self.assertRaises(KeyError):
            self.read(ranges.page, pid, mid, "0x1001")
        computed = self.read(ranges.page, pid, mid, "0x1011")
        self.assertEqual((computed["source"]["computed"], computed["items"]), (1, []))
        totals = self.read(deep_views.status, pid)
        self.assertEqual((totals["known"], totals["successful"], totals["links"]), (0, 0, 0))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT sum(count) FROM jobs WHERE stage='ranges'").fetchone()[0], 3)
        self.assertEqual(self.store.next_job(pid)["action"], "open")
        other, reused = self.fixture()
        self.assertEqual(reused, mid)
        self.assertEqual(self.read(ranges.waiting, other), [])
        self.assertEqual(self.read(ranges.page, other, reused, "0x1000")["edges"], 3)
        with self.assertRaises(ValueError):
            self.read(ranges.page, other, reused, "0x1000", cursor=page["next"])

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_bad_target_rolls_back_page_and_normal_index_can_still_start(self):
        pid, mid = self.fixture()
        save = ranges._commit

        def altered(store, pid, mid, state, batch, start):
            batch["edges"][-1]["target"] = "0xbad"
            return save(store, pid, mid, state, batch, start)

        with patch.object(ranges, "_commit", side_effect=altered):
            self.assertTrue(ranges.run(self.store, pid, mid))
        page = self.read(ranges.page, pid, mid, "0x1000")
        self.assertEqual((page["status"], page["edges"], page["processed"]), ("partial", 0, 0))
        self.assertEqual(self.store.next_job(pid)["action"], "open")
