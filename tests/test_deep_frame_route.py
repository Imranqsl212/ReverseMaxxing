# SPDX-License-Identifier: MIT
"""Exercise bounded frame search with inert ELF fixtures, without a JVM."""
import asyncio
import unittest
from unittest.mock import patch

import test_deep_catalog as fixture
from test_deep_engine_unwind import CAPSTONE, image
from test_deep_range_imports import drawing
from service import deep_catalog, deep_frame_route as routes, deep_ranges


@unittest.skipUnless(CAPSTONE, "Checked frame routes use Capstone")
class FrameRoutes(unittest.TestCase):
    setUp = fixture.ModuleCatalog.setUp
    upload = fixture.ModuleCatalog.upload
    pending = fixture.ModuleCatalog.pending
    index = fixture.ModuleCatalog.index

    def make(self, data=None, indexed=True):
        if data is None:
            # One frame calls another with a longer name. Only the latter imports paint_width.
            data = bytearray(drawing())
            data[0x600:0x605] = bytes.fromhex("90 90 90 90 90")
        pid = self.upload([("art.so", bytes(data))])
        mid, = self.index(pid)
        with self.store.db(True) as db:
            db.execute("UPDATE catalog_starts SET name='paint_width_extent' WHERE rva='0x610'")
        if indexed:
            self.assertTrue(deep_ranges.run(self.store, pid, mid))
        return pid, mid

    def search(self, point, term, source="0x600"):
        pid, mid = point
        frame = asyncio.run(deep_catalog.preview(self.store, pid, mid, source, unwind=True))
        return asyncio.run(routes.search(self.store, pid, mid, source, frame["fingerprint"], term))

    def test_exact_name_wins_over_a_nearer_substring(self):
        point = self.make()
        found = self.search(point, "PAINT_WIDTH")
        self.assertEqual([s["site"] for s in found["steps"]], ["0x605", "0x610"])
        self.assertEqual((found["status"], found["match"]), ("found", "name"))
        self.assertEqual(found["steps"][1]["name"], "paint_width")
        self.assertIn("provider-unresolved", found["limits"])
        prefix = self.search(point, "paint")
        self.assertEqual((len(prefix["steps"]), prefix["match"]), (1, "contains"))
        self.assertEqual(prefix["steps"][0]["name"], "paint_width_extent")
        self.assertEqual(self.search(point, "0x0610")["match"], "address")

    def test_no_match_is_not_evidence_of_absence(self):
        result = self.search(self.make(), "unrelated_name")
        self.assertEqual((result["status"], result["steps"], result["match"]), ("unknown", [], None))
        self.assertIn("no-match", result["limits"])
        self.assertIn("static-only", result["limits"])
        self.assertTrue(result["partial"])

    def test_do_not_publish_a_stale_or_mismatched_second_site(self):
        point = self.make()
        # Simulate discovery returning an outdated site. Replay reads the original bytes.
        with self.store.db(True) as db:
            db.execute("UPDATE api_sites SET site='0x611' WHERE site='0x610'")
        result = self.search(point, "paint_width")
        self.assertEqual((result["status"], result["steps"], result["match"]), ("limited", [], None))
        self.assertIn("replay-mismatch", result["limits"])
        self.assertTrue(any(g["rva"] == "0x610" for g in result["gaps"]))

    def test_forward_only_limits_cycles_and_never_confuses_root_with_a_match(self):
        raw = image(bytes.fromhex("e806000000 e801000000 c3"), bytes.fromhex("e8f0ffffff c3"),
                    bytes.fromhex("ff1500000000 c3"), base=0x400000)
        point = self.make(raw)
        loop = self.search(point, "none", "0x1000")
        self.assertEqual(loop["counts"]["frames"], 2)
        self.assertEqual(loop["steps"], [])
        with patch.object(routes, "_FRAMES", 1):
            limited = self.search(point, "0x1000", "0x1000")
            self.assertEqual(limited["status"], "limited")
            self.assertIn("budget", limited["limits"])
            self.assertFalse(limited["steps"])
        with patch.object(routes, "_FANOUT", 1):
            self.assertIn("budget", self.search(point, "none", "0x1000")["limits"])

    def test_root_stays_usable_while_remaining_index_is_pending(self):
        point = self.make(indexed=False)
        direct = self.search(point, "0x610")
        self.assertEqual(direct["status"], "found")
        self.assertIn("pending", direct["limits"])
        # No API call in the verified first frame, a longer substring is explicitly labeled.
        partial = self.search(point, "paint_width")
        self.assertEqual((partial["match"], len(partial["steps"])), ("contains", 1))
        self.assertIn("pending", partial["limits"])
