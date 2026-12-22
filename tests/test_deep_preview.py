# SPDX-License-Identifier: MIT
"""Observe inert educational declarations without starting a JVM."""
import asyncio
import os
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch

import test_deep_catalog as fixtures

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service import deep_catalog as catalog, deep_preview as reader


def drawing(prefix, *, arm=False):
    image = bytearray(fixtures.declaration("drawing.dll", "width", machine=0xaa64 if arm else 0x8664))
    image[0x200:0x200 + len(prefix)] = prefix
    return bytes(image)


def drawing_mach():
    image = bytearray(0x148)
    struct.pack_into("<8I", image, 0, 0xfeedfacf, 0x100000c, 0, 6, 2, 88, 0, 0)
    struct.pack_into("<II16s4Q4I", image, 32, 0x19, 72, b"__TEXT", 0x100000000, len(image),
                     0, len(image), 5, 5, 0, 0)
    struct.pack_into("<4I", image, 104, 0x26, 16, 0x100, 4)
    image[0x100:0x104] = bytes.fromhex("a0 02 18 00")
    image[0x120:0x138] = bytes.fromhex("ff8300d1 fd7b01a9 04000094 fd7b41a9 ff830091 c0035fd6")
    image[0x138:0x140] = bytes.fromhex("00080011 c0035fd6")
    return bytes(image)


class Preview(unittest.TestCase):
    setUp = fixtures.ModuleCatalog.setUp
    upload = fixtures.ModuleCatalog.upload
    pending = fixtures.ModuleCatalog.pending
    index = fixtures.ModuleCatalog.index
    read = fixtures.ModuleCatalog.read

    def observe(self, image, rva="0x1000", *, fallback=True, **kwargs):
        self.pid = self.upload([("drawing", image)])
        self.mid, = self.index(self.pid)
        with patch.dict(sys.modules, {"capstone": None} if fallback else {}):
            return asyncio.run(catalog.preview(self.store, self.pid, self.mid, rva, **kwargs))

    def test_no_arbitrary_locations_or_cross_project_observations(self):
        result = self.observe(drawing(bytes.fromhex("55 4889e5 5d c3")))
        self.assertEqual(result["candidate"], self.read(catalog.page, self.pid, self.mid, "starts")["items"][0])
        self.assertEqual(result["status"], "preview")
        self.assertEqual(result["origin"], "Studio arithmetic subset")
        self.assertTrue(result["partial"])
        self.assertEqual(result["instructions"][1], {
            "rva": "0x1001", "address": "0x180001001", "mnemonic": "mov",
            "text": "mov rbp, rsp", "bytes": "48 89 e5"})
        with self.assertRaises(KeyError):
            asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1001"))
        with self.assertRaises(KeyError):
            asyncio.run(catalog.preview(self.store, "other", self.mid, "0x1000"))
        with self.assertRaises(ValueError):
            asyncio.run(catalog.preview(self.store, self.pid, self.mid, 4096))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM functions").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT known FROM modules").fetchone()[0], 0)

    def test_prefix_stops_subset_and_indirect_import_remains_computed(self):
        data = bytes.fromhex("4883ec28 894c2424 8b4c2424 ff1576100000 83c002 4883c428 c3")
        result = self.observe(drawing(data))
        self.assertEqual(result["instructions"][-1]["text"], "ret")
        self.assertEqual(result["edges"], [{"site": "0x100c", "source": "0x1000",
                         "kind": "computed", "target": None, "origin": "Studio arithmetic subset"}])
        result = self.observe(drawing(bytes.fromhex("55 66 55 c3")))
        self.assertEqual([x["mnemonic"] for x in result["instructions"]], ["push"])
        self.assertIn("Unsupported", result["reason"])
        for prefix in ("f3 55", "67 89 7d fc", "48 c3", "89 4c 20 24", "40 55"):
            with self.subTest(prefix=prefix):
                self.assertIsNone(reader._x86(bytes.fromhex(prefix), 0))
        self.assertEqual(self.observe(drawing(b"\xf3\xc3"))["status"], "unavailable")

    def test_image_relative_local_call_and_unconfirmed_branch_target(self):
        result = self.observe(drawing_mach(), "0x120")
        self.assertEqual([i["mnemonic"] for i in result["instructions"]], ["sub", "stp", "bl", "ldp", "add", "ret"])
        self.assertEqual(result["edges"][0]["target"], "0x138")
        self.assertEqual(result["edges"][0]["target_origin"], "candidate")
        self.assertEqual(result["instructions"][0]["address"], "0x100000120")
        unresolved = self.observe(drawing(bytes.fromhex("e81d000000 c3")))
        self.assertEqual(unresolved["edges"][0]["kind"], "unknown")
        self.assertIsNone(unresolved["edges"][0]["target"])

    def test_elf_ceiling_never_crosses_the_next_candidate_or_an_incomplete_instruction(self):
        data, first = fixtures.unwind_table(2, base=0x100000)
        data = data[:-8] + bytes.fromhex("55 90 90 e8 00 00 00 00")
        result = self.observe(data, hex(first))
        self.assertEqual(result["address"], hex(0x100000 + first))
        self.assertEqual([x["mnemonic"] for x in result["instructions"]], ["push", "nop", "nop"])
        self.assertEqual(result["edges"], [])
        self.assertEqual(result["candidate"]["size"], None)

    def test_byte_limit_digest_and_cancellation(self):
        image = drawing(bytes.fromhex("90") * 128)
        result = self.observe(image)
        self.assertEqual(len(result["instructions"]), 64)
        path, = self.store.blobs.iterdir()
        with self.store.db() as db:
            member = catalog._member(db, self.pid, self.mid)
        with self.assertRaises(InterruptedError):
            reader._window(path, member, 0x180001000, 0x180000000, 32, lambda: True)
        path.write_bytes(image[:-1] + b"\x01")
        with self.assertRaisesRegex(ValueError, "loader observation"):
            asyncio.run(catalog.preview(self.store, self.pid, self.mid, "0x1000"))

    def test_no_file_mapping_no_disassembly(self):
        raw = bytearray(drawing(bytes.fromhex("55 c3")))
        # The export is present in the virtual extent, past the stored bytes.
        struct.pack_into("<I", raw, 0x340, 0x15ff)
        struct.pack_into("<I", raw, 0x188 + 16, 0x500)
        result = self.observe(bytes(raw), "0x15ff")
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["instructions"], [])
        self.assertIn("file-backed", result["reason"])

    def test_optional_decoder_preserves_instructions_and_partial_status(self):
        for image, rva, expected in ((drawing_mach(), "0x120", 6),
                                     (drawing(bytes.fromhex("55 4889e5 5d c3")), "0x1000", 4)):
            with self.subTest(rva=rva):
                result = self.observe(image, rva, fallback=False)
                self.assertEqual(result["status"], "preview")
                self.assertTrue(result["partial"])
                self.assertEqual(len(result["instructions"]), expected)
                self.assertEqual(result["instructions"][-1]["mnemonic"], "ret")
                self.assertTrue(result["origin"].startswith(("Capstone ", "Studio arithmetic subset")))

    @unittest.skipUnless(os.environ.get("RMX_DEEP_SYMBOL_FIXTURES") == "1", "Optional native fixtures")
    def test_native_width_pairs(self):
        import shutil
        from test_deep_engine_symbols import build_pair
        for fmt, linker in (("ELF", "ld.lld"), ("PE", "lld-link"), ("Mach-O", "ld")):
            if not shutil.which("clang") or not shutil.which(linker) or (fmt == "Mach-O" and sys.platform != "darwin"):
                continue
            with self.subTest(fmt=fmt):
                writer, editor = build_pair(self.home / fmt, fmt)
                pid = self.upload([(path.name, path.read_bytes()) for path in (writer, editor)])
                target, source = self.index(pid)
                for mid in (target, source):
                    first = self.read(catalog.page, pid, mid, "exports")["items"][0]["rva"]
                    view = asyncio.run(catalog.preview(self.store, pid, mid, first))
                    self.assertTrue(view["partial"])
                    self.assertEqual(view["status"], "preview")
                    if mid == target:
                        self.assertEqual(view["edges"][0]["kind"], "direct")
                        self.assertEqual(view["edges"][0]["target_origin"], "candidate")
                    elif fmt == "PE":
                        self.assertEqual(view["edges"][0]["kind"], "computed")
