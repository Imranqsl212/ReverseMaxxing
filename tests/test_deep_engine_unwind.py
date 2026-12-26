# SPDX-License-Identifier: MIT
"""Independent ELF unwind observations on inert 64-bit educational examples."""
import asyncio
import importlib.util
import struct
import sys
import unittest
from unittest.mock import patch

import test_deep_catalog as fixtures
import test_deep_preview as sample

catalog, reader = sample.catalog, sample.reader
from service import deep_engine_unwind as unwind
CAPSTONE = importlib.util.find_spec("capstone") is not None


def image(*bodies, base=0, arm=False):
    """Generate address-table, CIE and FDE records without running the example."""
    inert, first = fixtures.unwind_table(len(bodies), base)
    raw = bytearray(inert[:first] + b"".join(bodies))
    if arm:
        struct.pack_into("<H", raw, 18, 183)
    struct.pack_into("<2Q", raw, 64 + 32, len(raw), len(raw))
    header, common = 0x100, 0x200
    struct.pack_into("<i", raw, header + 4, common - (header + 4))
    struct.pack_into("<II", raw, common, 16, 0)
    raw[common + 8:common + 17] = b"\x01zR\0\x01\x78\x10\x01\x1b"
    offset = first
    for i, body in enumerate(bodies):
        fde = 0x220 + 0x20 * i
        struct.pack_into("<ii", raw, header + 12 + 8 * i, offset - header, fde - header)
        struct.pack_into("<IIii", raw, fde, 20, fde + 4 - common, offset - (fde + 8), len(body))
        offset += len(body)
    return bytes(raw)


class DeclaredExtent(unittest.TestCase):
    setUp = fixtures.ModuleCatalog.setUp
    upload = fixtures.ModuleCatalog.upload
    pending = fixtures.ModuleCatalog.pending
    index = fixtures.ModuleCatalog.index
    read = fixtures.ModuleCatalog.read
    observe = sample.Preview.observe

    def frames(self, data):
        path = self.home / "image"
        path.write_bytes(data)
        source = self.enterContext(path.open("rb"))
        return unwind.Frames(reader._File(source, set(), None), 0, False)

    def test_only_verified_neighbors_and_forward_cie_reuse(self):
        frames = self.frames(image(*([b"\xc3"] * 5)))
        with patch.object(unwind, "_common", wraps=unwind._common) as checked:
            for offset in range(5):
                extent = frames.extent(0x1000 + offset)
                self.assertEqual(extent["fde_rva"], hex(0x220 + 32 * offset))
            self.assertEqual(checked.call_count, 1)
        for offset in (3, 0, 2, 4, 1):
            self.assertEqual(frames.extent(0x1000 + offset)["rva"], hex(0x1000 + offset))
        with self.assertRaises(unwind._Invalid):
            frames.extent(0x1005)

    def test_a_later_frame_cannot_validate_an_earlier_overlapping_record(self):
        data = bytearray(image(b"\xc3", b"\xc3"))
        # The declared CIE overlaps the first FDE but ends before the second.
        struct.pack_into("<I", data, 0x200, 40)
        frames = self.frames(data)
        self.assertEqual(frames.extent(0x1001)["size"], 1)
        with self.assertRaises(unwind._Invalid):
            frames.extent(0x1000)

    def test_reusing_a_neighbor_still_checks_the_following_duplicate(self):
        data = bytearray(image(b"\xc3", b"\xc3", b"\xc3"))
        struct.pack_into("<i", data, 0x11c, 0x1001 - 0x100)
        frames = self.frames(data)
        self.assertEqual(frames.extent(0x1000)["size"], 1)
        with self.assertRaises(unwind._Invalid):
            frames.extent(0x1001)

    def test_independent_range_checked_above_javascript_integer_precision(self):
        base = 0x40000000000000
        code = bytes.fromhex("55 4889e5 e802000000 5d c3")
        result = self.observe(image(code, b"\xc3", base=base), unwind=True)
        self.assertEqual(result["status"], "preview")
        self.assertTrue(result["partial"])
        self.assertEqual(result["candidate"]["size"], None)
        self.assertEqual(result["extent"], {
            "rva": "0x1000", "size": len(code), "end": "0x100b", "complete": True,
            "decoded_bytes": len(code), "cie_rva": "0x200", "fde_rva": "0x220",
            "origin": "ELF .eh_frame_hdr + .eh_frame CIE/FDE"})
        self.assertEqual(result["address"], hex(base + 0x1000))
        self.assertEqual(result["returns"], ["0x100a"])
        self.assertEqual(result["edges"][0]["target"], "0x100b")
        self.assertEqual(result["edges"][0]["target_origin"], "candidate")
        self.assertEqual(result["engine"], {"known": False, "stage": "open"})

    def test_invalid_records_never_recover_extent_from_the_next_start(self):
        clean = image(b"\x55\x5d\xc3", b"\xc3")
        for at, patch_bytes in (
            (0x104, struct.pack("<i", 0x1000)),  # Header pointer beyond its first FDE
            (0x114, struct.pack("<i", 0x1000 - 0x100)),  # Duplicate table start
            (0x204, b"\x01"),  # CIE identifier
            (0x210, b"\x9b"),  # An unsupported indirect FDE encoding
            (0x220, struct.pack("<I", 0xfffffffe)),  # FDE length
            (0x224, bytes(4)),  # Invalid backward CIE reference
            (0x228, bytes(4)),  # FDE code address differs from the catalog
            (0x22c, bytes(4)),  # Empty declared extent
            (0x22c, struct.pack("<I", 1000)),  # Range outside the stored image
            (0x230, b"\x70"),  # Truncated augmentation
        ):
            altered = bytearray(clean)
            altered[at:at + len(patch_bytes)] = patch_bytes
            with self.subTest(offset=hex(at)):
                result = self.observe(bytes(altered), unwind=True)
                self.assertEqual(result["status"], "unavailable")
                self.assertEqual(result["extent"], None)
                self.assertEqual(result["instructions"], [])
                self.assertTrue(result["partial"])
        pe = self.observe(sample.drawing(b"\xc3"), unwind=True)
        self.assertEqual(pe["status"], "unavailable")
        self.assertIn("ELF", pe["reason"])

    def test_unwind_decoding_is_bounded_even_with_a_large_extent(self):
        body = b"\x90" * 20_000 + b"\xc3"
        result = self.observe(image(body), unwind=True)
        self.assertEqual(result["extent"]["size"], len(body))
        self.assertFalse(result["extent"]["complete"])
        self.assertEqual(len(result["instructions"]), 2048)
        self.assertEqual(result["returns"], [])
        self.assertTrue(any("limit" in note for note in result["limits"]))

    def test_arm64_return_and_backwards_call_from_a_declared_start(self):
        arm = image(bytes.fromhex("c0035fd6"), bytes.fromhex("ffffff97 c0035fd6"), arm=True)
        result = self.observe(arm, "0x1004", unwind=True)
        self.assertEqual(result["extent"]["size"], 8)
        self.assertEqual(result["edges"][0]["target"], "0x1000")
        self.assertEqual(result["returns"], ["0x1008"])

    def test_missing_starts_cursor_tracks_changes_to_the_engine_snapshot(self):
        data, first = fixtures.unwind_table(10)
        pid = self.upload([("drawing", data)])
        mid, = self.index(pid)
        first_page = self.read(catalog.missing, pid, mid, start=2, limit=3)
        self.assertEqual((first_page["start"], first_page["total"]), (2, 10))
        self.assertEqual([item["rva"] for item in first_page["items"]],
                         [hex(first + 4 * i) for i in (1, 2, 3)])
        second = self.read(catalog.missing, pid, mid, cursor=first_page["next"], limit=3)
        self.assertEqual(second["start"], 5)
        self.assertEqual(second["items"][0]["rva"], hex(first + 16))
        with self.store.db(True) as db:
            for index in (0, 2, 3, 7):
                start = hex(first + 4 * index)
                db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                    VALUES(?,?,?,'width',4,'','',0,0,0)""", (mid, start, start))
            db.execute("UPDATE modules SET known=4,stage='edges' WHERE mid=?", (mid,))
        with self.assertRaises(ValueError):
            self.read(catalog.missing, pid, mid, first_page["next"])
        updated = self.read(catalog.missing, pid, mid, start=2, limit=5)
        self.assertEqual((updated["total"], updated["start"], updated["next"]), (6, 2, None))
        self.assertEqual(updated["metadata"]["missing"], 6)
        self.assertEqual(updated["metadata"]["engine_known"], 4)
        self.assertEqual(updated["metadata"]["engine_stage"], "edges")
        self.assertEqual([r["rva"] for r in updated["items"]], [hex(first + 4 * i) for i in (4, 5, 6, 8, 9)])
        self.assertEqual(self.read(catalog.page, pid, mid, "starts")["total"], 10)
        with self.assertRaises(KeyError):
            self.read(catalog.missing, "other", mid)

    def test_only_exact_engine_target_promotes_a_call_observation(self):
        data = image(bytes.fromhex("e801000000 c3 55 5d c3"))
        before = self.observe(data, unwind=True)
        self.assertEqual(before["edges"][0]["kind"], "unknown")
        with self.store.db(True) as db:
            db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                        VALUES(?,'0x1006','0x101006','width',3,'','',0,0,0)""", (self.mid,))
            db.execute("UPDATE modules SET known=1,stage='edges' WHERE mid=?", (self.mid,))
        with patch.dict(sys.modules, {"capstone": None}):
            after = asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1000", unwind=True))
        self.assertEqual(after["edges"][0]["kind"], "direct")
        self.assertEqual(after["edges"][0]["target_origin"], "Ghidra")
        self.assertEqual(after["edges"][0]["name"], "width")
        self.assertEqual(self.read(catalog.missing, self.pid, self.mid)["total"], 1)

    @unittest.skipUnless(CAPSTONE, "Capstone optional")
    def test_reachable_call_after_early_return_and_unreachable_padding(self):
        code = bytes.fromhex("7502 c3 90 e801000000 c3")
        result = self.observe(image(code, b"\xc3"), unwind=True, fallback=False)
        self.assertEqual(result["returns"], ["0x1002", "0x1009"])
        self.assertEqual(result["edges"][0]["site"], "0x1004")
        self.assertEqual(result["edges"][0]["target"], "0x100a")
        self.assertFalse(result["extent"]["complete"])
        self.assertEqual(result["extent"]["decoded_bytes"], 9)
        self.assertNotIn("0x1003", {x["rva"] for x in result["instructions"]})

    @unittest.skipUnless(CAPSTONE, "Capstone optional")
    def test_overlapping_boundaries_withhold_calls_and_unreachable_calls_are_omitted(self):
        conflict = self.observe(image(bytes.fromhex("7501 e800000000 c3")), unwind=True, fallback=False)
        self.assertTrue(any("Overlapping" in note for note in conflict["limits"]))
        self.assertEqual(conflict["edges"], [])
        self.assertFalse(conflict["extent"]["complete"])
        skipped = self.observe(image(bytes.fromhex("eb05 e800000000 c3")), unwind=True, fallback=False)
        self.assertEqual(skipped["returns"], ["0x1007"])
        self.assertEqual(skipped["edges"], [])
