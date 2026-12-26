# SPDX-License-Identifier: MIT
"""An address passed to an API is not a direct call to that address."""
import asyncio
import hashlib
import struct
import unittest

import test_deep_engine_unwind as frames
from test_deep_engine_unwind import CAPSTONE, image, catalog


def picture(label=b"export-image", flags=4, base=0):
    code = bytes.fromhex("4c8d0508000000 488d35f20f0000 c3")
    raw = bytearray(image(code, b"\xc3", base=base))
    struct.pack_into("<Q", raw, 40, 0x400)
    struct.pack_into("<H", raw, 56, 3)
    raw.extend(bytes(0x2000-len(raw)))
    raw.extend(label + b"\0")
    struct.pack_into("<II6Q", raw, 176, 1, flags, 0x2000, base + 0x2000,
                     base + 0x2000, len(label)+1, len(label)+1, 4096)
    return bytes(raw)


class StreamSearch(unittest.TestCase):
    def test_utf8_and_a_terminator_split_across_the_read_boundary(self):
        from service.deep_addresses import Label
        raw = "картина".encode()
        for cut in range(1, len(raw)+1):
            match = Label("картина")
            match.feed(0, b"." + raw[:cut])
            match.feed(1 + cut, raw[cut:] + b"\0")
            self.assertEqual(match.offsets, [1])
        repeated = Label("z")
        repeated.feed(0, b"z\0" * 3000)
        self.assertEqual(len(repeated.offsets), 128)
        self.assertTrue(repeated.clipped)


@unittest.skipUnless(CAPSTONE, "Needs the optional detailed x86-64 decoder")
class AddressReferences(unittest.TestCase):
    setUp = frames.DeclaredExtent.setUp
    upload = frames.DeclaredExtent.upload
    pending = frames.DeclaredExtent.pending
    index = frames.DeclaredExtent.index
    read = frames.DeclaredExtent.read
    observe = frames.DeclaredExtent.observe

    def test_distinguish_reference_from_call_and_exact_label_from_text(self):
        module = picture(base=0x40000000000000)
        data = self.observe(module, unwind=True, fallback=False, label="export-image")
        self.assertEqual(data["edges"], [])
        self.assertEqual(data["digest"], hashlib.sha256(module).hexdigest())
        self.assertEqual(len(data["fingerprint"]), 64)
        self.assertEqual([(r["site"], r["kind"], r["register"], r["rva"], r["via"])
                          for r in data["references"]],
                         [("0x1000","code-address","r8","0x100f",None),
                          ("0x1007","checked-label","rsi","0x2000",None)])
        again = asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1000", unwind=True, label="export"))
        self.assertEqual(data["fingerprint"], again["fingerprint"])
        self.assertEqual(len(again["references"]), 1)
        self.assertNotIn("export-image", str(again))
        self.assertNotIn("export-image", str(asyncio.run(catalog.preview(
            self.store, self.pid, self.mid, "0x1000", unwind=True))))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM edges").fetchone()[0], 0)

    def test_no_matching_writable_executable_or_overlong_data(self):
        for flags in (5, 6):
            result = self.observe(picture(flags=flags), unwind=True, fallback=False, label="export-image")
            self.assertEqual([r["kind"] for r in result["references"]], ["code-address"])
        for text in ("x"*97, "я"*49, "a\0b", "bad\nline", 3):
            with self.subTest(text=text), self.assertRaises(ValueError):
                asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1000", unwind=True, label=text))
        with self.assertRaises(ValueError):
            asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1000", label="export"))

    def test_local_fifth_slot_is_bound_to_a_real_direct_edge(self):
        code = bytes.fromhex("4c 8d 05 06 00 00 00 e8 02 00 00 00 c3")
        data = self.observe(image(code, b"\xc3", b"\xc3"), unwind=True, fallback=False)
        ref, = data["references"]
        self.assertEqual((ref["rva"], ref["site"]), ("0x100d", "0x1000"))
        self.assertEqual(ref["via"], dict(site="0x1007", kind="direct", target="0x100e",
                                          symbol=data["edges"][0]["name"] or "0x100e", slot=5))
        self.assertEqual(data["edges"][0]["kind"], "direct")
        self.assertNotIn("import", data["edges"][0])

    def test_limited_slot_tracking_stops_at_writes_calls_branches_and_unknown_instructions(self):
        from service.deep_addresses import transfer
        for instruction, good in [("ba 01 00 00 00", True), ("4c 89 e7", True),
                                  ("45 31 c0", False), ("41 b0 01", False), ("66 41 89 c0", False),
                                  ("e8 00 00 00 00", False), ("74 00", False), ("0f 0b", False)]:
            with self.subTest(instruction=instruction):
                rows = []
                pos = 0x1000
                for code in ("4c 8d 05 10 00 00 00", instruction, "e8 00 00 00 00"):
                    rows.append(dict(rva=hex(pos), address=hex(pos), bytes=code))
                    pos += len(bytes.fromhex(code))
                site = rows[-1]["rva"]
                via = transfer(rows, 0, "r8", {site: "register_export"})
                self.assertEqual(via, dict(site=site, symbol="register_export", slot=5) if good else None)
                rows[1]["address"] = "0x2000"
                self.assertIsNone(transfer(rows, 0, "r8", {site:"register_export"}))
