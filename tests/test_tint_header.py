# SPDX-License-Identifier: MIT
"""Contributor exercise. TINT is fictional and recognized only inside one test scope."""
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

# Run unittest discovery from the source root. No app bundle or engine installation is needed.
with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "port/independent"), *sys.path]):
    from service import deep_inputs as intake, deep_store, deep_views

HEADER = b"TINT1#3C91EE\n"
builtin_identify = intake.identify


def lesson_identify(block, name):
    kind = builtin_identify(block, name)
    if kind == "resource" and re.fullmatch(rb"TINT1#[0-9A-F]{6}\n", block[:len(HEADER)]):
        return "tint"
    return kind


class TintHeader(unittest.TestCase):
    def test_product_has_no_tint_loader(self):
        self.assertEqual(intake.identify(HEADER, "sample.tint"), "resource")
        self.assertNotIn("tint", intake.NATIVE)

    def test_exact_prefix_and_existing_classifications(self):
        self.assertEqual(lesson_identify(HEADER + b"extra", "sample"), "tint")
        self.assertEqual(lesson_identify(HEADER, "sample.py"), "script")
        for invalid in (HEADER[:-1], b"TINT1#3c91ee\n", b"TINT2#3C91EE\n", b"TINT1#3C9XEE\n",
                        b"TINT1#3C91EE\r\n", b"X" + HEADER):
            with self.subTest(block=invalid):
                self.assertEqual(lesson_identify(invalid, "sample.tint"), "resource")

    def test_inventory_stops_at_the_first_block(self):
        block = HEADER.ljust(intake.PROBE, b" ")
        selection = [{"path": "palette/sample", "size": len(block) + 1}]
        with TemporaryDirectory() as home:
            store = deep_store.DeepStore(home, "lesson")
            # Keep this tiny test runnable on small CI filesystems. No capacity claim is made.
            with patch.object(intake, "space", return_value=16 << 30):
                pid = store.create("Palette", selection)["id"]
            with patch.object(intake, "identify", lesson_identify):
                with self.assertRaises(ValueError):
                    store.chunk(pid, 0, 0, HEADER)
                reply = store.chunk(pid, 0, 0, block)
                self.assertEqual(reply, {"offset": len(block), "done": True, "kind": "tint"})
                with self.assertRaises(ValueError):
                    store.chunk(pid, 0, len(block), b" ")
            self.assertIs(intake.identify, builtin_identify)

            reopened = deep_store.DeepStore(home, "lesson")
            with reopened.db() as db:
                item, = deep_views.inventory(db, pid, "files")["items"]
                self.assertEqual((item["kind"], item["status"]), ("tint", "inventory"))
                self.assertEqual((item["received"], item["size"]), (intake.PROBE, intake.PROBE + 1))
                self.assertFalse(item["sha256"])
                self.assertEqual(deep_views.inventory(db, pid, "modules")["total"], 0)
            self.assertFalse(any(reopened.blobs.iterdir()))
            self.assertFalse(any(reopened.pending.iterdir()))


if __name__ == "__main__":
    unittest.main()
