# SPDX-License-Identifier: MIT
"""Exercise only literal searches in temporary, synthetic text files."""
from pathlib import Path
import runpy
import tempfile
import unittest


module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "port/independent/service/text_search.py"))
find_bytes = module["find_bytes"]
BLOCK = module["BLOCK_SIZE"]
PAGE = module["PAGE_SIZE"]


class TextSearch(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "example.txt"

    def test_offsets_are_bytes_and_query_is_literal(self):
        data = "Я.* Я.* я.*".encode()
        self.path.write_bytes(data)
        expected = {"offsets": [0, 5], "length": 4, "next": None}
        self.assertEqual(find_bytes(self.path, "Я.*", "utf8"), expected)
        self.assertEqual(find_bytes(self.path, "d0 af 2E2a", "hex"), expected)
        self.assertEqual(find_bytes(self.path, " ", "utf8")["offsets"], [4, 9])
        self.assertEqual(find_bytes(self.path, "Я.*", "utf8", 5)["offsets"], [5])
        self.assertEqual(find_bytes(self.path, "Я.*", "utf8", 6)["offsets"], [])
        self.assertEqual(self.path.read_bytes(), data)

    def test_cross_block_utf8_and_hex(self):
        word = "Музей🎟"
        raw = word.encode()
        data = bytearray(b"-" * (BLOCK * 3))
        offsets = [BLOCK - 1, BLOCK * 2 - len(raw), BLOCK * 2, BLOCK * 3 - len(raw)]
        for start in offsets:
            data[start:start + len(raw)] = raw
        self.path.write_bytes(data)
        self.assertEqual(find_bytes(self.path, word, "utf8")["offsets"], offsets)
        self.assertEqual(find_bytes(self.path, raw.hex(), "hex", 10)["offsets"], offsets)
        single = [i for i, value in enumerate(data) if value == raw[0]]
        self.assertEqual(find_bytes(self.path, raw[:1].hex(), "hex")["offsets"], single)

    def test_overlapping_results_continue_without_gaps_or_duplicates(self):
        start = BLOCK - 3
        for count in (PAGE, PAGE + 1, 3 * PAGE + 4):
            with self.subTest(count=count):
                self.path.write_bytes(b"." * start + b"a" * (count + 2))
                cursor = 0
                found = []
                while cursor is not None:
                    page = find_bytes(self.path, "aaa", "utf8", cursor)
                    self.assertEqual(len(page["offsets"]), min(count - len(found), PAGE))
                    found.extend(page["offsets"])
                    cursor = page["next"]
                    self.assertEqual(cursor, start + len(found) if len(found) < count else None)
                    self.assertLessEqual(len(found), count)
                self.assertEqual(found, list(range(start, start + count)))

    def test_empty_and_end_of_file(self):
        self.path.write_bytes(b"")
        self.assertEqual(find_bytes(self.path, "a", "utf8"), {"offsets": [], "next": None, "length": 1})
        self.path.write_bytes(b"\0A\0")
        self.assertEqual(find_bytes(self.path, "00", "hex")["offsets"], [0, 2])
        for start in (2, 3, 1000):
            self.assertEqual(find_bytes(self.path, "0041", "hex", start)["offsets"], [])

    def test_bad_inputs_are_rejected_before_opening_a_file(self):
        for text, mode in (("", "utf8"), ("  ", "hex"), ("A", "hex"), ("F G", "hex"),
                           ("0x01", "hex"), ("A?", "hex"), ("a", "other"), (42, "utf8"),
                           ("\ud800", "utf8"), ("я" * 513, "utf8"), ("41" * 1025, "hex"),
                           (" " * 4096 + "41", "hex")):
            with self.subTest(mode=mode, text=str(text)[:12]), self.assertRaises(ValueError):
                find_bytes(self.path, text, mode)
        for start in (-1, 1.5, True, 2**53):
            with self.assertRaises(ValueError):
                find_bytes(self.path, "a", "utf8", start)


if __name__ == "__main__":
    unittest.main()
