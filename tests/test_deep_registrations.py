# SPDX-License-Identifier: MIT
"""Synthetic inert menu. Names are in a table and never loaded by a direct LEA."""
import asyncio
import struct
import unittest

import test_deep_engine_unwind as frames
from test_deep_engine_unwind import CAPSTONE, image, catalog


def sample(*, base=0, count=3, flags=4, layout=(0, 2, 1), callback=True, wipe=False,
           duplicate=False, second=False, relocation=8, relro=True, stride=32):
    code = bytes([0xb9, count, 0, 0, 0])
    if wipe:
        code += b"\x31\xc9"
    delta = 2 if wipe else 0
    code += bytes.fromhex("4c 8d 05") + struct.pack("<i", 13 if callback else 20)
    code += bytes.fromhex("48 8d 15") + struct.pack("<i", 0x3000 - (0x1013 + delta))
    code += bytes.fromhex("e8 02 00 00 00 c3")
    raw = bytearray(image(code, b"\xc3", b"\xc3", base=base))
    raw.extend(bytes(0x4000-len(raw)))
    # Keep all program headers disjoint from the unwind tables.
    raw[0x500:0x570] = raw[64:176]
    struct.pack_into("<QQ", raw, 32, 0x500, 0x700)
    struct.pack_into("<H", raw, 56, 6)

    def segment(i, kind, perms, pos, size):
        struct.pack_into("<II6Q", raw, 0x500+56*i, kind, perms, pos, base+pos, base+pos, size, size, 8)
    segment(2, 1, flags, 0x2000, 4096)
    segment(3, 1, 6, 0x3000, 4096)
    segment(4, 2, 6, 0x3400, 80)
    segment(5, 0x6474e552 if relro else 0, 4, 0x3000, 4096)
    entries = [(7, base+0x2200), (8, (3+int(duplicate))*24), (9, 24), (0x6ffffff9, 3), (0, 0)]
    for n, pair in enumerate(entries):
        struct.pack_into("<2Q", raw, 0x3400+n*16, *pair)
    for n, text in enumerate([b"write-lesson", b"show-lesson", b"move-lesson"]):
        pointer, slot = 0x2000+64*n, 0x3000+stride*n
        raw[pointer:pointer+len(text)] = text
        struct.pack_into("<QQq", raw, 0x2200+24*n, base+slot, relocation, base+pointer)
        struct.pack_into("<QII", raw, slot, base+pointer, layout[n], layout[n] if second else 0)
    if duplicate:
        raw[0x2248:0x2260] = raw[0x2218:0x2230]
    return bytes(raw)


@unittest.skipUnless(CAPSTONE, "Needs the optional detailed x86-64 decoder")
class MenuTable(unittest.TestCase):
    setUp = frames.DeclaredExtent.setUp
    upload = frames.DeclaredExtent.upload
    pending = frames.DeclaredExtent.pending
    index = frames.DeclaredExtent.index
    read = frames.DeclaredExtent.read
    observe = frames.DeclaredExtent.observe

    def check(self, **changes):
        return self.observe(sample(**changes), unwind=True, fallback=False, label="show-lesson")

    def test_checked_label_distinguishes_physical_row_and_integer_value(self):
        result = self.check(base=1<<54)
        self.assertEqual(result["status"], "preview")
        self.assertEqual([r["rva"] for r in result["references"] if r["kind"]=="code-address"], ["0x1019"])
        rows = [r for r in result["references"] if r["kind"]=="table-label"]
        self.assertEqual(len(rows), 1)
        table = rows[0]
        self.assertEqual((table["label"], table["register"], table["site"], table["rva"]),
                         ("show-lesson", "rdx", "0x100c", "0x3000"))
        self.assertEqual(table["via"]["slot"], 3)
        proof = table["record"]
        self.assertEqual((proof["slot"], proof["target"], proof["stride"], proof["position"]),
                         ("0x3020", "0x2040", 32, 1))
        self.assertEqual((proof["count"], proof["offset"], proof["value"], proof["values"]), (3, 8, 2, [0,2,1]))
        self.assertEqual((proof["count_site"], proof["callback_site"], proof["callback"]),
                         ("0x1000", "0x1005", "0x1019"))
        self.assertNotIn("write-lesson", str(result))
        self.assertNotIn("move-lesson", str(result))
        plain = asyncio.run(catalog.preview(self.store,self.pid,self.mid,"0x1000",unwind=True))
        self.assertNotIn("show-lesson", str(plain))
        self.assertEqual(result["fingerprint"],plain["fingerprint"])
        self.assertEqual(result["edges"],plain["edges"])
        self.assertEqual(len(result["edges"]), 1)
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM edges").fetchone()[0], 0)

    def test_an_unverified_table_never_becomes_a_direct_label_or_call(self):
        for case in [dict(callback=False), dict(wipe=True), dict(relro=False), dict(flags=6),
                     dict(count=2), dict(count=4), dict(duplicate=True), dict(relocation=1),
                     dict(layout=(0,1,1)), dict(second=True)]:
            with self.subTest(case=case):
                result=self.check(**case)
                self.assertEqual(result["status"],"preview")
                self.assertFalse([r for r in result["references"] if r["kind"]!="code-address"])
                self.assertEqual(len(result["edges"]),1)

    def test_shorter_stride_and_negative_query(self):
        view=self.check(stride=24)
        self.assertEqual([r["record"]["stride"] for r in view["references"] if r["kind"]=="table-label"],[24])
        missing=asyncio.run(catalog.preview(self.store,self.pid,self.mid,"0x1000",unwind=True,label="show-les"))
        self.assertNotIn("show-les",str(missing))
