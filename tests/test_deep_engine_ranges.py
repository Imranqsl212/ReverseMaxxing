# SPDX-License-Identifier: MIT
"""Optional in-range call observations. Inputs are inert width-calculation fixtures."""
from threading import Event
import unittest
from unittest.mock import patch

import test_deep_catalog as setup
import test_deep_engine_unwind as fixture

from service import deep_engine_ranges as ranges


class RangeInventory(unittest.TestCase):
    setUp = setup.ModuleCatalog.setUp
    upload = setup.ModuleCatalog.upload
    pending = setup.ModuleCatalog.pending
    index = setup.ModuleCatalog.index
    read = setup.ModuleCatalog.read

    def prepare(self, data):
        pid = self.upload([("drawing", data)])
        mid, = self.index(pid)
        return pid, mid

    def test_missing_decoder_and_unrelated_project_are_declined(self):
        pid, mid = self.prepare(fixture.image(b"\xc3"))
        with patch.object(ranges, "_VERSION", ""):
            self.assertFalse(self.read(ranges.supported, pid, mid))
            with self.assertRaises(ranges.Unavailable):
                ranges.RangeReader(self.store, pid, mid)
        with self.assertRaises(KeyError):
            self.read(ranges.supported, "not-a-member", mid)
        pid, mid = self.prepare(setup.declaration("drawing.dll","width"))
        self.assertFalse(self.read(ranges.supported, pid, mid))

    def test_preflight_cancellation_never_opens_the_blob(self):
        pid, mid = self.prepare(fixture.image(b"\xc3"))
        with patch.object(self.store, "blob") as blob, self.assertRaises(InterruptedError):
            ranges.RangeReader(self.store, pid, mid, cancelled=lambda: True)
        blob.assert_not_called()


@unittest.skipUnless(fixture.CAPSTONE, "Capstone optional")
class RangeBatches(unittest.TestCase):
    setUp = setup.ModuleCatalog.setUp
    upload = setup.ModuleCatalog.upload
    pending = setup.ModuleCatalog.pending
    index = setup.ModuleCatalog.index
    read = setup.ModuleCatalog.read
    prepare = RangeInventory.prepare

    def test_resume_after_reopening_has_stable_digest_and_exact_targets(self):
        base = 0x400000
        content = fixture.image(bytes.fromhex("e801000000 c3"), bytes.fromhex("55 5d c3"),
                                bytes.fromhex("e8f2ffffff c3"), base=base)
        pid, mid = self.prepare(content)
        self.assertTrue(self.read(ranges.supported,pid,mid))
        with ranges.RangeReader(self.store,pid,mid) as index:
            summary = index.summary()
            self.assertEqual((summary["total"],summary["imagebase"]), (3,hex(base)))
            self.assertTrue(summary["partial"])
            first = next(index.batches(limit=1))
            self.assertEqual((first["first"],first["last"],first["next"]), (1,1,1))
            edge, = first["edges"]
            self.assertEqual((edge["source_seq"],edge["target_seq"],edge["kind"]), (1,2,"direct"))
            self.assertEqual((edge["source"],edge["site"],edge["target"]), ("0x1000","0x1000","0x1006"))
            self.assertEqual(edge["address"], "0x401000")
            self.assertEqual(edge["bytes"], "e8 01 00 00 00")
            self.assertEqual(first["items"][0]["status"], "observed")
            self.assertTrue(first["items"][0]["partial"])
            self.assertEqual(first["items"][0]["matched"], 1)
        with ranges.RangeReader(self.store,pid,mid) as index:
            self.assertEqual(index.summary()["snapshot"],summary["snapshot"])
            last, = index.batches(after=first["next"])
            self.assertEqual((last["first"],last["last"],last["next"]), (2,3,None))
            self.assertEqual([row["rva"] for row in last["items"]], ["0x1006","0x1009"])
            self.assertEqual(last["edges"][0]["target_seq"], 1)
            self.assertEqual(list(index.batches(after=3)), [])
            for after, limit in ((-1,1), (4,100), (True,1), (1,513), (1,0)):
                with self.assertRaises(ValueError):
                    list(index.batches(after=after, limit=limit))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT known,direct FROM modules").fetchone()[:],(0,0))
            self.assertEqual(db.execute("SELECT count(*) FROM functions").fetchone()[0],0)
            self.assertEqual(db.execute("SELECT count(*) FROM edges").fetchone()[0],0)

    def test_bad_frames_retain_a_row_and_computed_calls_never_get_promoted(self):
        image = bytearray(fixture.image(bytes.fromhex("e811000000 ff1500000000 c3"), b"\xc3"))
        image[0x248:0x24c] = bytes(4)
        pid, mid = self.prepare(bytes(image))
        with ranges.RangeReader(self.store,pid,mid) as index:
            page, = index.batches()
        first, second = page["items"]
        self.assertEqual((first["unknown"],first["computed"],first["matched"]), (1,1,0))
        self.assertEqual((second["status"],second["reason"]), ("skipped","unsupported-frame"))
        self.assertEqual(page["edges"], [])

    def test_stop_before_next_batch_resume_and_digest_mismatch(self):
        image = fixture.image(b"\xc3",b"\xc3")
        pid, mid = self.prepare(image)
        stop = Event()
        with ranges.RangeReader(self.store,pid,mid,stop.is_set) as index:
            pages = index.batches(limit=1)
            first = next(pages)
            stop.set()
            with self.assertRaises(InterruptedError):
                next(pages)
        path, = self.store.blobs.iterdir()
        with ranges.RangeReader(self.store,pid,mid) as index:
            resumed, = index.batches(after=first["last"])
            self.assertEqual(resumed["first"],2)
            path.write_bytes(image[:-1]+b"\x90")
            with self.assertRaises(ranges.Unavailable):
                next(index.batches())
        with self.assertRaises(ranges.Unavailable):
            ranges.RangeReader(self.store,pid,mid)

    def test_branch_coverage_and_conflicting_boundaries(self):
        pid, mid = self.prepare(fixture.image(bytes.fromhex("7502 c3 90 e801000000 c3"), b"\xc3"))
        with ranges.RangeReader(self.store,pid,mid) as index:
            first = next(index.batches(limit=1))
        self.assertEqual(first["items"][0]["status"],"partial")
        self.assertEqual(first["items"][0]["decoded_bytes"],9)
        self.assertEqual(first["edges"][0]["site"],"0x1004")
        pid, mid = self.prepare(fixture.image(bytes.fromhex("7501 e801000000 c3"), b"\xc3"))
        with ranges.RangeReader(self.store,pid,mid) as index:
            first = next(index.batches(limit=1))
        self.assertIn("overlapping-instructions",first["items"][0]["reason"])
        self.assertEqual(first["edges"],[])

    def test_arm64_negative_target_and_per_range_instruction_limit(self):
        pid, mid = self.prepare(fixture.image(bytes.fromhex("c0035fd6"),bytes.fromhex("ffffff97 c0035fd6"),arm=True))
        with ranges.RangeReader(self.store,pid,mid) as index:
            page, = index.batches()
        self.assertEqual(page["edges"][0]["target"], "0x1000")
        self.assertEqual(page["edges"][0]["bytes"], "ff ff ff 97")
        pid, mid = self.prepare(fixture.image(b"\x90"*20_000+b"\xc3"))
        with ranges.RangeReader(self.store,pid,mid) as index:
            page, = index.batches()
        row, = page["items"]
        self.assertEqual(row["instructions"],2048)
        self.assertEqual(row["status"],"partial")
        self.assertIn("clipped-range",row["reason"])
