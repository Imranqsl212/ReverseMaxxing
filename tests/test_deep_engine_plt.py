# SPDX-License-Identifier: MIT
"""Synthetic ELF import slots and arithmetic-only call observations."""
import asyncio
import struct
import unittest
from unittest.mock import patch

import test_deep_catalog as setup
from service import deep_engine_plt as plt


def image(*, supplier=False, duplicate=False, secure_entry=False, base=0x400000):
    """Construct an inert loader table in memory. No platform tools are used."""
    data = bytearray(0xb00)
    data[:7] = b"\x7fELF\2\1\1"
    struct.pack_into("<HHIQQQIHHHHHH", data, 16, 3, 62, 1, 0, 64, 0x800, 0, 64, 56, 4, 64, 9, 8)
    names = ["", ".dynstr", ".dynsym", ".rela.plt", ".plt.sec" if secure_entry else ".plt",
             ".got.plt", ".dynamic", ".text", ".shstrtab"]
    table = bytearray()
    offsets = []
    for name in names:
        offsets.append(len(table))
        table.extend(name.encode() + b"\0")
    data[0x380:0x380 + len(table)] = table
    strings = b"\0paint_width\0editor\0paint.so\0editor.so\0round_width\0"
    data[0x200:0x200 + len(strings)] = strings
    load_size = 48 if duplicate else 24
    dynamic = [(1, strings.index(b"paint.so")), (14, strings.index(b"paint.so" if supplier else b"editor.so")),
               (2, load_size), (5, base + 0x200), (6, base + 0x280), (10, len(strings)),
               (11, 24), (20, 7), (23, base + 0x300), (0, 0)]
    for i, entry in enumerate(dynamic):
        struct.pack_into("<QQ", data, 0x700 + 16 * i, *entry)
    for i, (tag, flags, offset, size) in enumerate(((1,4,0,0x600), (1,5,0x600,0x100),
                                                    (1,6,0x700,0x100), (2,6,0x700,16 * len(dynamic)))):
        struct.pack_into("<II6Q", data, 64 + 56 * i, tag, flags, offset, base + offset, 0, size, size, 16)

    def section(i, tag, flags, start, size, link=0, step=0):
        struct.pack_into("<IIQQQQIIQQ", data, 0x800 + 64 * i, offsets[i], tag, flags,
                         base + start if flags else 0, start, size, link, 0, 16, step)

    section(1, 3, 2, 0x200, len(strings))
    section(2, 11, 2, 0x280, 72, 1, 24)
    section(3, 4, 2, 0x300, load_size, 2, 24)
    section(4, 1, 6, 0x640, 32, step=16)
    section(5, 1, 3, 0x7c0, 32)
    section(6, 6, 3, 0x700, 16 * len(dynamic), 1, 16)
    section(7, 1, 6, 0x600, 6)
    section(8, 3, 0, 0x380, len(table))
    symbol = strings.index(b"round_width" if supplier else b"paint_width")
    export = strings.index(b"paint_width" if supplier else b"editor")
    struct.pack_into("<IBBHQQ", data, 0x298, symbol, 0x12, 0, 0, 0, 0)
    struct.pack_into("<IBBHQQ", data, 0x2b0, export, 0x12, 0, 7, base + 0x600, 6)
    for offset in range(0x300, 0x300 + load_size, 24):
        struct.pack_into("<QQq", data, offset, base + 0x7d8, (1 << 32) + 7, 0)
    stub = 0x640 if secure_entry else 0x650
    prefix = bytes.fromhex("f3 0f 1e fa f2") if secure_entry else b""
    data[stub:stub + len(prefix)] = prefix
    struct.pack_into("<2si", data, stub + len(prefix), b"\xff\x25", 0x7d8 - stub - len(prefix) - 6)
    struct.pack_into("<BiB", data, 0x600, 0xe8, stub - 0x605, 0xc3)
    return bytes(data)


class ImportEvidence(unittest.TestCase):
    setUp = setup.ModuleCatalog.setUp
    upload = setup.ModuleCatalog.upload
    pending = setup.ModuleCatalog.pending
    index = setup.ModuleCatalog.index
    read = setup.ModuleCatalog.read

    def observe(self, data, provider=False):
        files = [("editor.so", data)]
        if provider:
            files.append(("paint.so", image(supplier=True)))
        self.pid = self.upload(files)
        self.mid, *_ = self.index(self.pid)
        return asyncio.run(setup.catalog.preview(self.store, self.pid, self.mid, "0x600"))

    def test_symbol_and_slot_proven_separately_from_unversioned_supplier(self):
        observed = self.observe(image(), provider=True)
        edge, = observed["edges"]
        self.assertEqual((edge["kind"],edge["target"],edge["site"]), ("import",None,"0x600"))
        detail = edge["import"]
        self.assertEqual((detail["thunk"],detail["slot"],detail["relocation"]), ("0x650","0x7d8","0x300"))
        self.assertEqual((detail["symbol"],detail["symbol_index"]), ("paint_width",1))
        self.assertEqual(detail["bytes"], "ff 25 82 01 00 00")
        self.assertEqual(detail["status"], "possible")
        self.assertEqual(detail["library"], "")
        self.assertEqual(detail["candidates"][0]["library"], "paint.so")
        self.assertIsNone(detail["target_mid"])
        self.assertIsNone(detail["target_rva"])
        self.assertTrue(observed["partial"])

    def test_existing_thunk_and_missing_provider_are_not_lost(self):
        original = self.observe(image())
        detail = original["edges"][0]["import"]
        self.assertEqual(detail["status"],"unresolved")
        self.assertEqual(detail["candidates"],[])
        with self.store.db(True) as db:
            db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                        VALUES(?,'0x650','0x400650','paint_width',6,'','',0,1,0)""", (self.mid,))
        after = asyncio.run(setup.catalog.preview(self.store, self.pid, self.mid, "0x600"))
        row, = after["edges"]
        self.assertEqual((row["kind"],row["target"],row["target_origin"]), ("direct","0x650","Ghidra"))
        self.assertEqual(row["import"],detail)

    def test_wrong_or_ambiguous_loader_evidence_remains_unknown(self):
        examples = [("duplicate-slot",image(duplicate=True))]
        for name, index, patch_bytes in (
            ("different-relocation", 0x308, b"\6"),
            ("addend", 0x310, b"\1"),
            ("symbol-index", 0x30c, b"\0"),
            ("symbol-defined", 0x29e, b"\7"),
            ("different-slot", 0x300, b"\xd0"),
            ("wrong-dynamic-reference", 0x788, b"\x01"),
            ("unrelated-string-table", 0x800 + 2 * 64 + 40, b"\x08"),
            ("unsupported-prefix", 0x650, b"\x66"),
            ("interior-address", 0x601, b"\x4c"),
            ("nonexecutable-section", 0x800 + 4 * 64 + 8, b"\x02"),
        ):
            altered = bytearray(image())
            altered[index:index + len(patch_bytes)] = patch_bytes
            examples.append((name,bytes(altered)))
        for title,data in examples:
            with self.subTest(example=title):
                edge, = self.observe(data)["edges"]
                self.assertEqual(edge["kind"], "unknown")
                self.assertNotIn("import",edge)

    def test_sec_entry_and_limit(self):
        edge, = self.observe(image(secure_entry=True))["edges"]
        self.assertEqual(edge["import"]["thunk"],"0x640")
        self.assertTrue(edge["import"]["bytes"].startswith("f3 0f 1e fa f2 ff 25"))
        with patch.object(plt,"_MAX_SITES",0):
            limited = self.observe(image())
        self.assertIn(plt._LIMITED,limited["limits"])
        self.assertEqual(limited["edges"][0]["kind"],"unknown")

    def test_ambiguous_version_is_not_bound_by_name(self):
        self.observe(image(),provider=True)
        with self.store.db(True) as db:
            state = setup.catalog._state(db,self.mid)
            db.execute("""INSERT INTO catalog_symbols VALUES(?, 'imports', 2, 'paint_width',
                        'paint.so','COLOR_2',NULL,NULL,'ELF .dynsym')""", (state["cid"],))
        result = asyncio.run(setup.catalog.preview(self.store,self.pid,self.mid,"0x600"))
        self.assertEqual(result["edges"][0]["kind"],"unknown")
        self.assertIn(plt._UNAVAILABLE,result["limits"])
