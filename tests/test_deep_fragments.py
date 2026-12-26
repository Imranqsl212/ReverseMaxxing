# SPDX-License-Identifier: MIT
"""A selected unwind frame can never count as a finished function."""
import asyncio
from copy import deepcopy
import unittest
from unittest.mock import AsyncMock, patch

import test_deep_engine_unwind as frames
from service import deep_store, engine


def example():
    return frames.image(bytes.fromhex("55 4889e5 31c0 5d c3"), b"\xc3", base=0x400000)


def receipt(packet):
    return dict(address=packet["address"], rva=packet["rva"], imagebase=packet["imagebase"],
                status="ok", pseudocode="int fragment_1000(void) { return 0; }",
                instructions=[dict(address=row["address"], bytes=row["bytes"], mnemonic="op", text="op")
                              for row in packet["instructions"]],
                line_map=[], evidence_limits=[], reason="", clipped=False, listing_clipped=False)


@unittest.skipUnless(frames.CAPSTONE, "Needs the optional x86-64 decoder")
class Fragments(unittest.TestCase):
    setUp = frames.DeclaredExtent.setUp
    upload = frames.DeclaredExtent.upload
    pending = frames.DeclaredExtent.pending
    index = frames.DeclaredExtent.index
    observe = frames.DeclaredExtent.observe
    read = frames.DeclaredExtent.read

    def setup_frame(self, paused=True):
        from service import deep_fragments
        self.unit = deep_fragments
        self.view = self.observe(example(), unwind=True, fallback=False)
        if paused:
            self.store.transition(self.pid, "pause")
        self.sent = []

        async def worker(packet):
            self.sent.append(deepcopy(packet))
            return receipt(packet)

        self.worker = worker

    def request(self, worker=None):
        return self.unit.read(self.store, self.pid, self.mid, "0x1000", worker or self.worker)

    def counts(self):
        with self.store.db() as db:
            return [db.execute(f"SELECT count(*) FROM {name}").fetchone()[0]
                    for name in ["functions", "edges", "bodies", "notes", "jobs", "fragments"]]

    def test_separate_persisted_rendering_does_not_advance_the_queue(self):
        self.setup_frame()
        before = self.counts()
        result = asyncio.run(self.request())
        self.assertEqual((result["status"], result["source"], result["cached"], result["partial"]),
                         ("partial", "unwind-fragment", False, True))
        self.assertEqual(result["body"]["status"], "partial")
        self.assertEqual(result["fingerprint"], self.view["fingerprint"])
        self.assertIn("frame-only", result["limits"])
        self.assertIn("no-context", result["limits"])
        self.assertEqual(self.counts(), before[:-1]+[1])
        self.assertEqual(self.store.state(self.pid)["status"], "paused")
        self.store = deep_store.DeepStore(self.home, "catalog-test")
        again = asyncio.run(self.request())
        self.assertEqual(again, dict(result, cached=True))
        self.assertEqual(len(self.sent), 1)
        self.assertNotIn("path", self.sent[0])
        self.assertNotIn("edges", self.sent[0])
        self.assertNotIn("references", self.sent[0])
        self.assertEqual(self.counts(), before[:-1]+[1])

    def test_a_changed_blob_or_profile_cannot_reuse_a_cached_fragment(self):
        self.setup_frame()
        asyncio.run(self.request())
        self.store = deep_store.DeepStore(self.home, "other-engine")
        with self.assertRaises(ValueError):
            asyncio.run(self.request())
        self.store = deep_store.DeepStore(self.home, "catalog-test")
        file = self.store.blobs / self.view["digest"]
        file.write_bytes(file.read_bytes()[:-1]+b"\0")
        with self.assertRaises((ValueError, OSError)):
            asyncio.run(self.request())
        self.assertEqual(len(self.sent), 1)

    def test_reject_missing_reordered_replaced_or_additional_bytes(self):
        self.setup_frame()
        for change in ("missing", "reordered", "bytes", "duplicate", "address", "status", "code"):
            async def bad(packet):
                body = receipt(packet)
                rows = body["instructions"]
                if change == "missing":
                    rows.pop()
                elif change == "reordered":
                    rows.reverse()
                elif change == "bytes":
                    rows[1]["bytes"] = "90"
                elif change == "duplicate":
                    rows.insert(0, rows[0])
                elif change == "address":
                    body["address"] = "0x0"
                elif change == "status":
                    body["status"] = "error"
                elif change == "code":
                    body["pseudocode"] = ""
                return body
            with self.subTest(change=change), self.assertRaises(ValueError):
                asyncio.run(self.request(bad))
        self.assertEqual(self.counts()[-1], 0)

    def test_requires_paused_exclusive_project_and_rechecks_before_commit(self):
        self.setup_frame(False)
        with self.assertRaises(self.unit.Busy):
            asyncio.run(self.request())
        self.assertEqual(self.sent, [])
        self.store.transition(self.pid, "pause")

        async def resume(packet):
            self.store.transition(self.pid, "resume")
            return receipt(packet)
        with self.assertRaises(self.unit.Busy):
            asyncio.run(self.request(resume))
        self.assertEqual(self.counts()[-1], 0)

    def test_service_cancellation_cannot_publish_or_claim_a_body(self):
        self.setup_frame()

        async def wait(packet):
            raise asyncio.CancelledError

        before = self.counts()
        with self.assertRaises(asyncio.CancelledError):
            asyncio.run(self.request(wait))
        self.assertEqual(before, self.counts())

    def test_non_elf_or_non_frame_never_reaches_the_worker(self):
        from test_deep_preview import drawing
        self.setup_frame()
        self.observe(drawing(b"\x55\xc3"), unwind=False)
        self.store.transition(self.pid, "pause")
        with self.assertRaises(ValueError):
            asyncio.run(self.request())
        self.assertEqual(self.sent, [])

    def test_live_views_and_their_workers_are_not_displaced(self):
        self.setup_frame()
        for identity in ("a"*64, ("deep",), ("deep", self.view["digest"])):
            with patch.object(engine, "_active", identity), patch.object(engine, "_start", AsyncMock()) as started:
                with self.assertRaises(self.unit.Busy):
                    asyncio.run(self.request(engine.fragment))
                started.assert_not_called()
                self.assertEqual(engine._active, identity)
        self.assertEqual(self.counts()[-1], 0)

    def test_corrupt_persisted_rendering_is_never_served(self):
        self.setup_frame()
        asyncio.run(self.request())
        with self.store.db(True) as db:
            db.execute("UPDATE fragments SET rendering=?", (b"malformed",))
        fresh = asyncio.run(self.request())
        self.assertFalse(fresh["cached"])
        self.assertEqual(len(self.sent), 2)
        self.assertEqual(self.counts()[-1], 1)
