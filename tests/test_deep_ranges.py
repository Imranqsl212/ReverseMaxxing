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
    def test_deep_pass_follows_far_in_frame_branches_and_binds_late_sites(self):
        import struct
        gap = 90000
        body = b"\xe9" + struct.pack("<i", gap) + b"\x90" * gap + bytes.fromhex("e801000000 c3")
        pid = self.upload([("large.so", examples.image(body, b"\xc3"))])
        mid, = self.index(pid)
        self.assertTrue(ranges.run(self.store, pid, mid))
        page = self.read(ranges.page, pid, mid, "0x1000")
        self.assertEqual(page["source"]["decoded_bytes"], 11)
        self.assertEqual(page["source"]["reason"], "unvisited-bytes")
        edge, = page["items"]
        self.assertEqual(edge["site"], hex(0x1000 + gap + 5))
        self.assertEqual(edge["target"], hex(0x1000 + len(body)))
        self.assertTrue(self.read(deep_views.workspace, pid)["early"]["decoder_profile"].endswith("/wide-2"))

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_dense_frame_cancel_during_continuation_rolls_back_the_whole_frame(self):
        import struct
        count = 2999
        body = b"".join(struct.pack("<Bi", 0xe8, (count-i-1)*5 + 1) for i in range(count)) + b"\xc3"
        pid = self.upload([("dense.so", examples.image(body, b"\xc3"))])
        mid, = self.index(pid)
        real = ranges._commit

        def stop_after_first_chunk(store, pid, mid, state, batch, started):
            self.assertEqual(len(batch["edges"]), 2048)
            saved = batch["continuation"]
            def stop():
                yield next(saved)
                raise InterruptedError
            batch["continuation"] = stop()
            return real(store, pid, mid, state, batch, started)

        with patch.object(ranges, "_commit", side_effect=stop_after_first_chunk):
            self.assertFalse(ranges.run(self.store, pid, mid))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM range_calls").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT processed FROM range_state").fetchone()[0], 0)
        with patch.object(ranges.deep_inputs, "space", side_effect=ranges.deep_inputs.DiskReserveError) as reserve:
            with self.assertRaises(ranges.deep_inputs.DiskReserveError):
                ranges.run(self.store, pid, mid)
            reserve.assert_called_once_with(self.store.root, (8 << 20) + (count - 2048) * 4096)
        self.assertEqual(self.read(ranges.page, pid, mid)["processed"], 0)
        self.assertTrue(ranges.run(self.store, pid, mid))
        page = self.read(ranges.page, pid, mid, "0x1000")
        self.assertEqual((page["edges"], page["source"]["matched"]), (count, count))
        self.assertEqual(page["source"]["status"], "observed")
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(DISTINCT site) FROM range_calls").fetchone()[0], count)

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_wide_traversal_keeps_near_calls_even_if_the_far_path_exhausts_the_budget(self):
        import struct
        distant = 0x4100
        data = bytearray(distant)
        data.extend(b"\xeb\x00" * 300 + b"\xc3")
        struct.pack_into("<2sBi", data, 0, b"\x75\x0e", 0xe9, distant - 7)
        struct.pack_into("<BiB", data, 16, 0xe8, len(data) - 21, 0xc3)
        pid = self.upload([("wide.so", examples.image(bytes(data), b"\xc3"))])
        mid, = self.index(pid)
        with patch.object(ranges.reader, "_WIDE_BLOCKS", 280):
            self.assertTrue(ranges.run(self.store, pid, mid))
        page = self.read(ranges.page, pid, mid, "0x1000")
        self.assertIn("traversal-limit", page["source"]["reason"])
        self.assertEqual([edge["site"] for edge in page["items"]], ["0x1010"])

    @unittest.skipUnless(examples.CAPSTONE, "Optional decoder")
    def test_resume_keeps_the_original_limits_on_a_partially_saved_pass(self):
        body = b"\x90" * 20000 + b"\xc3"
        pid = self.upload([("old.so", examples.image(b"\xc3", body))])
        mid, = self.index(pid)
        with ranges.reader.RangeReader(self.store, pid, mid, collect_imports=True) as legacy:
            state = ranges._begin(self.store, pid, mid, legacy.summary(), ranges.monotonic())
            self.assertTrue(ranges._commit(self.store, pid, mid, state, next(legacy.batches(limit=1)),
                                           ranges.monotonic()))
        self.assertTrue(ranges.run(self.store, pid, mid))
        page = self.read(ranges.page, pid, mid, "0x1001")
        self.assertEqual(page["source"]["instructions"], 2048)
        self.assertIn("clipped-range", page["source"]["reason"])
        self.assertEqual(self.read(deep_views.workspace, pid)["early"]["decoder_profile"],
                         ranges.reader.RANGE_PROFILE)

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
