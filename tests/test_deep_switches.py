# SPDX-License-Identifier: MIT
"""Static graphics menu alternatives from a closed, checked dispatch table."""
import struct
import unittest
from unittest.mock import patch

import test_deep_engine_unwind as frames


def menu(*, base=0, flags=4, indices=(32, 38, 41, 32, 38, 41, 41), edit=None):
    code = bytearray.fromhex(
        "41 83 fc 06 0f 87 26 00 00 00 48 8d 15 ef 0f 00 00 44 89 e0 "
        "48 63 04 82 48 01 d0 3e ff e0 90 90 e8 1b 00 00 00 c3 31 c0 c3 "
        "b8 03 00 00 00 c3 90 c3")
    if edit:
        code[edit[0]] = edit[1]
    code.extend(b"\x90" * (64-len(code)))
    data = bytearray(frames.image(code, b"\xc3", base=base))
    struct.pack_into("<Q", data, 40, 0x400)
    struct.pack_into("<H", data, 56, 3)
    data.extend(bytes(0x2000-len(data)))
    table = b"".join(struct.pack("<i", 0x1000+n - 0x2000) for n in indices)
    data.extend(table)
    struct.pack_into("<II6Q", data, 176, 1, flags, 0x2000, base+0x2000,
                     base+0x2000, len(table), len(table), 4096)
    return bytes(data)


@unittest.skipUnless(frames.CAPSTONE, "Needs the optional detailed x86-64 decoder")
class Switches(unittest.TestCase):
    setUp = frames.DeclaredExtent.setUp
    upload = frames.DeclaredExtent.upload
    pending = frames.DeclaredExtent.pending
    index = frames.DeclaredExtent.index
    observe = frames.DeclaredExtent.observe
    read = frames.DeclaredExtent.read

    def view(self, **opts):
        return self.observe(menu(**opts), unwind=True, fallback=False)

    def test_each_input_keeps_its_own_case_even_when_destinations_repeat(self):
        data = self.view(base=0x40000000000000)
        self.assertEqual([(e["site"], e["target"]) for e in data["edges"]], [("0x1020", "0x1040")])
        branch, = data["switches"]
        self.assertEqual(branch["site"], "0x101b")
        self.assertEqual(branch["table"], "0x2000")
        self.assertEqual(branch["register"], "r12d")
        self.assertEqual(branch["comparison"], "0x1000")
        self.assertEqual(branch["default"], "0x1030")
        self.assertEqual(branch["entry_size"], 4)
        self.assertEqual([s["value"] for s in branch["entries"]], list(range(7)))
        self.assertEqual([s["target"] for s in branch["entries"]],
                         ["0x1020", "0x1026", "0x1029", "0x1020", "0x1026", "0x1029", "0x1029"])
        addresses = {i["rva"] for i in data["instructions"]}
        self.assertTrue(all(item["target"] in addresses for item in branch["entries"]))
        self.assertEqual(len(data["returns"]), 4)
        self.assertTrue(data["partial"])
        with self.store.db() as db:
            for table in ("functions", "edges", "bodies"):
                self.assertEqual(db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0)

    def test_no_alternatives_for_truncated_unbounded_writable_or_conflicting_tables(self):
        for options in (dict(flags=5), dict(flags=6), dict(indices=(32,)*6), dict(indices=(32,)*6+(64,)),
                        dict(indices=(32,)*6+(33,)), dict(indices=(32,)*6+(1,)), dict(indices=(32,)*6+(-1,))):
            with self.subTest(options=options):
                seen = self.view(**options)
                self.assertEqual(seen["edges"], [])
                self.assertFalse(seen.get("switches"))
                self.assertNotIn("0x1020", {x["rva"] for x in seen["instructions"]})
                self.assertIn("0x1030", seen["returns"])
                self.assertTrue(any("unresolved" in reason for reason in seen["limits"]))

    def test_wrong_register_sign_scale_or_guard_is_not_a_table(self):
        for pos, byte in ((2, 0xfd), (3, 0xff), (5, 0x8f), (19, 0xe8), (23, 0x42), (26, 0xc8), (29, 0xe1)):
            with self.subTest(offset=pos, byte=byte):
                seen = self.view(edit=(pos, byte))
                self.assertFalse(seen.get("switches"))
                self.assertEqual(seen["edges"], [])

    def test_a_similar_sequence_inside_an_unreachable_block_is_ignored(self):
        seen = self.view(edit=(0, 0xc3))
        self.assertFalse(seen.get("switches"))
        self.assertEqual(seen["edges"], [])
        self.assertEqual(seen["returns"], ["0x1000"])

    def test_shared_arm_can_recheck_the_intact_selector(self):
        for move in ("48 89 df", "49 89 dc"):
            sample = bytearray(menu())
            # A single register move, compare r12d to four, jump to offset 44 on equality.
            sample[0x1020:0x102d] = bytes.fromhex(move+" 41 83 fc 04 74 03 c3 90 90 c3")
            for index, target in enumerate((32, 32, 32, 32, 32, 32, 32)):
                struct.pack_into("<i", sample, 0x2000+4*index, 0x1000+target-0x2000)
            data = self.observe(bytes(sample), unwind=True, fallback=False)
            branch, = data["switches"]
            self.assertEqual(len(branch["entries"]), 7)
            if move == "48 89 df":
                for item in branch["entries"]:
                    point = item["refinement"]
                    self.assertEqual((point["comparison"], point["value"], point["site"]),
                                     ("0x1023", 4, "0x1027"))
                    self.assertEqual(point["taken"], item["value"] == 4)
                    self.assertEqual(point["target"], "0x102c" if point["taken"] else "0x1029")
            else:
                self.assertFalse(any("refinement" in item for item in branch["entries"]))

    def test_no_evidence_without_the_full_decoder(self):
        data = self.observe(menu(), unwind=True, fallback=True)
        self.assertFalse(data.get("switches"))
        self.assertEqual(data["edges"], [])

    def test_optional_table_read_limit_preserves_direct_traversal(self):
        with patch.object(frames.reader.deep_switches, "tables",
                          side_effect=frames.reader._Invalid("loader-metadata-budget")):
            data = self.view()
        self.assertEqual(data["status"], "preview")
        self.assertEqual(data["returns"], ["0x1030"])
        self.assertFalse(data.get("switches"))
