# SPDX-License-Identifier: MIT
"""The shared loader catalog stays separate from engine progress and annotations."""
import unittest
from unittest.mock import patch

import test_deep_catalog as fixture
from service import deep_catalog, deep_views


class EarlyStarts(unittest.TestCase):
    setUp = fixture.ModuleCatalog.setUp
    upload = fixture.ModuleCatalog.upload
    pending = fixture.ModuleCatalog.pending
    index = fixture.ModuleCatalog.index
    read = fixture.ModuleCatalog.read

    def test_repeated_module_and_equal_offsets_have_separate_meanings(self):
        first = fixture.declaration("left.dll", "PaintLine")
        other = fixture.declaration("right.dll", "paint_line")
        pid = self.upload([("editor.dll", first), ("again.dll", first), ("right.dll", other)])
        a, b = self.index(pid)
        before = self.read(deep_views.status, pid)
        self.assertEqual((before["loaded"], before["known"], before["links"]), (0, 0, 0))
        summary = self.read(deep_views.workspace, pid)["early"]
        self.assertEqual((summary["catalogs"], summary["starts"], summary["exports"]), (2, 2, 2))
        self.assertEqual((summary["direct"], summary["sites"]), (0, 0))
        peek = self.read(deep_catalog.starts, pid, q="PAINT", limit=1)
        second = self.read(deep_catalog.starts, pid, q="paint", cursor=peek["next"], limit=1)
        self.assertFalse(second["next"])
        one, two = peek["items"] + second["items"]
        self.assertEqual((one["module"], two["module"]), (a, b))
        self.assertEqual(one["rva"], two["rva"])
        self.assertNotEqual(one["module_name"], two["module_name"])
        self.assertEqual(one["status"], "candidate")
        self.assertEqual(self.read(deep_catalog.starts, pid, one["rva"])["items"], [one, two])
        self.assertEqual((one["row"], two["row"], two["module_row"]), (1, 2, 1))
        scoped = self.read(deep_catalog.starts, pid, module=b)
        self.assertEqual((scoped["total"], scoped["start"]), (1, 1))
        self.assertEqual(scoped["items"], [dict(two, row=1)])
        self.assertEqual(self.read(deep_views.status, pid), before)
        with self.assertRaises(ValueError):
            self.read(deep_catalog.starts, pid, "paint", module=a, cursor=peek["next"])
        with self.assertRaises(KeyError):
            self.read(deep_catalog.starts, pid, module="f"*64)

    def test_search_boundaries_and_direct_jump_are_repeatable(self):
        data, first = fixture.unwind_table(101, 0x400000)
        pid = self.upload([("frame", data)])
        mid, = self.index(pid)
        with self.store.db(True) as db:
            db.execute("UPDATE catalog_starts SET name='render' WHERE seq IN (4,5,7,45,101)")
        with patch.object(deep_catalog, "_SEARCH_ROWS", 4):
            page, found, probes = {}, [], 0
            while True:
                page = self.read(deep_catalog.starts, pid, "ReNDeR", cursor=page.get("next"), limit=2)
                self.assertLessEqual(page["scanned"], 4)
                found.extend(row["row"] for row in page["items"])
                probes += 1
                if not page["next"]:
                    break
                self.assertLess(probes, 50)
            self.assertEqual(found, [4, 5, 7, 45, 101])
            self.assertGreater(probes, 20)
            last = self.read(deep_catalog.starts, pid, start=101)
            self.assertIsNone(last["next"])
            self.assertEqual(last["items"][0]["rva"], hex(first+4*100))
            self.assertEqual(last["items"][0]["address"], hex(0x400000+first+4*100))
            self.assertEqual(last["items"][0]["module"], mid)
            self.assertEqual(last["scanned"], 1)
            self.assertEqual(self.read(deep_catalog.starts, pid, start=102)["items"], [])

    def test_snapshot_change_cannot_mix_two_pages(self):
        pid = self.upload([("a.dll", fixture.declaration("a.dll", "write_a")),
                           ("b.dll", fixture.declaration("b.dll", "write_b"))])
        self.index(pid)
        page = self.read(deep_catalog.starts, pid, limit=1)
        self.assertTrue(page["next"])
        with self.store.db(True) as db:
            db.execute("UPDATE catalog_state SET snapshot='changed'")
        with self.assertRaises(ValueError):
            self.read(deep_catalog.starts, pid, limit=1, cursor=page["next"])
        for term in ("0x!", "a\nb", "x"*129):
            with self.assertRaises(ValueError):
                self.read(deep_catalog.starts, pid, term)
