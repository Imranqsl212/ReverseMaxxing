# SPDX-License-Identifier: MIT
"""Optional PLT call evidence stays independent of the exact-start range index."""
import struct
from threading import Event
import unittest
from unittest.mock import patch

import test_deep_catalog as setup
import test_deep_engine_plt as fixture
import test_deep_engine_unwind as frames
from service import deep_engine_plt as plt
from service import deep_engine_ranges as ranges


def drawing(*, base=0x400000, paired=False, overlap=False, duplicate=False, secure=False, stub_frame=False):
    """Add two independent arithmetic FDEs to an inert import declaration."""
    data = bytearray(fixture.image(base=base, duplicate=duplicate, secure_entry=secure))
    header, common = 0x400, 0x440
    struct.pack_into("<H", data, 56, 5)
    struct.pack_into("<II6Q", data, 64 + 56 * 4, 0x6474e550, 4, header, base + header, 0, 28, 28, 4)
    struct.pack_into("<4BiI", data, header, 1, 0x1b, 3, 0x3b, common - header - 4, 2)
    struct.pack_into("<II", data, common, 16, 0)
    data[common + 8:common + 17] = b"\x01zR\0\x01\x78\x10\x01\x1b"
    stub = 0x640 if secure else 0x650
    for i, offset in enumerate((0x600, 0x610)):
        code = bytearray(b"\x75\x01" if overlap and not i else b"")
        for target in ([stub,stub] if paired else [stub] if i else [stub,0x610]):
            code.extend(struct.pack("<Bi", 0xe8, target - offset - len(code) - 5))
        code.append(0xc3)
        data[offset:offset + len(code)] = code
        if i == 0:
            struct.pack_into("<Q", data, 0x2c0, len(code))
        fde = 0x460 + 32 * i
        struct.pack_into("<ii", data, header + 12 + 8 * i, offset - header, fde - header)
        struct.pack_into("<IIii", data, fde, 20, fde + 4 - common, offset - fde - 8, len(code))
    if stub_frame:
        struct.pack_into("<QQ", data, 64 + 56 * 4 + 32, 36, 36)
        struct.pack_into("<I", data, header + 8, 3)
        struct.pack_into("<ii", data, header + 28, stub - header, 0x4a0 - header)
        struct.pack_into("<IIii", data, 0x4a0, 20, 0x4a4 - common, stub - 0x4a8, 6)
    return bytes(data)


@unittest.skipUnless(frames.CAPSTONE, "Capstone optional")
class RangeImports(unittest.TestCase):
    setUp = setup.ModuleCatalog.setUp
    upload = setup.ModuleCatalog.upload
    pending = setup.ModuleCatalog.pending
    index = setup.ModuleCatalog.index

    def prepare(self, data, provider=False):
        files = [("editor.so", data)]
        if provider:
            files.append(("paint.so", fixture.image(supplier=True)))
        self.pid = self.upload(files)
        self.mid = self.index(self.pid)[0]

    def reader(self, cancelled=None, enabled=True):
        return ranges.RangeReader(self.store, self.pid, self.mid, cancelled, collect_imports=enabled)

    def test_extra_observations_keep_exact_edges_and_legacy_unknown_counts(self):
        base = 1 << 54
        self.prepare(drawing(base=base), provider=True)
        with patch.object(plt, "_stubs", side_effect=AssertionError("unexpected PLT lookup")):
            with ranges.RangeReader(self.store,self.pid,self.mid) as before:
                legacy = before.summary()
                original, = before.batches()
        self.assertNotIn("imports",original)
        self.assertNotIn("plt",legacy)
        with patch.object(setup.catalog,"providers",side_effect=AssertionError("unexpected provider lookup")):
            with self.reader() as reader:
                info = reader.summary()
                page, = reader.batches()
        self.assertEqual(info["profile"], ranges.IMPORT_PROFILE)
        self.assertNotEqual(legacy["snapshot"], info["snapshot"])
        self.assertEqual((info["plt"]["status"],info["plt"]["stubs"]), ("available",1))
        self.assertEqual(page["items"],original["items"])
        self.assertEqual(page["edges"],original["edges"])
        self.assertEqual(page["edges"][0]["site"],"0x605")
        self.assertEqual([r["unknown"] for r in page["items"]],[1,1])
        self.assertEqual(page["imports_omitted"],0)
        first, second = page["imports"]
        self.assertEqual((first["site"],second["site"]),("0x600","0x610"))
        self.assertEqual((first["source_seq"],first["source"],first["address"]),(1,"0x600",hex(base+0x600)))
        self.assertEqual(first["bytes"], "e8 4b 00 00 00")
        self.assertEqual(first["stub"], {
            "symbol":"paint_width","symbol_index":1,"thunk":"0x650","slot":"0x7d8",
            "relocation":"0x300","bytes":"ff 25 82 01 00 00","library":"","version":"",
            "origin":"ELF .plt + R_X86_64_JUMP_SLOT + .dynsym"})
        first["stub"]["symbol"] = "mutated"
        self.assertEqual(second["stub"]["symbol"], "paint_width")

    def test_pause_reopen_and_project_independence(self):
        data = drawing(secure=True)
        self.prepare(data)
        stop = Event()
        with self.reader(stop.is_set) as reader:
            info = reader.summary()
            pages = reader.batches(limit=1)
            first = next(pages)
            self.assertEqual(first["imports"][0]["stub"]["thunk"], "0x640")
            self.assertTrue(first["imports"][0]["stub"]["bytes"].startswith("f3 0f 1e fa f2"))
            stop.set()
            with self.assertRaises(InterruptedError):
                next(pages)
        self.prepare(data, provider=True)
        with self.reader() as resumed:
            self.assertEqual(resumed.summary()["snapshot"],info["snapshot"])
            last, = resumed.batches(after=first["last"])
            self.assertEqual(last["imports"][0]["source_seq"],2)
            self.assertEqual(first["imports"][0]["stub"],last["imports"][0]["stub"])
            self.assertIsNone(last["next"])

    def test_existing_exact_stub_target_remains_direct_in_both_streams(self):
        self.prepare(drawing(stub_frame=True))
        with self.reader(enabled=False) as legacy:
            original, = legacy.batches()
        with self.reader() as reader:
            page, = reader.batches()
        self.assertEqual(page["items"], original["items"])
        self.assertEqual(page["edges"], original["edges"])
        destinations = {e["site"]:e["target"] for e in page["edges"]}
        self.assertEqual(destinations, {"0x600":"0x650","0x605":"0x610","0x610":"0x650"})
        self.assertEqual([e["site"] for e in page["imports"]], ["0x600","0x610"])
        self.assertEqual(page["items"][0]["unknown"],0)

    def test_budget_exhaustion_marks_a_whole_row_and_changes_snapshot_identity(self):
        self.prepare(drawing())
        with self.reader() as reader:
            original = reader.summary()
            original["plt"]["stubs"] = 123
            self.assertEqual(reader.summary()["plt"]["stubs"],1)
        for name in ("_TABLE_BYTES", "_STUB_BYTES"):
            with self.subTest(limit=name), patch.object(ranges,name,1), self.reader() as reader:
                info = reader.summary()
                self.assertNotEqual(info["snapshot"],original["snapshot"])
                self.assertEqual(info["plt"]["omitted"],1)
                self.assertTrue(info["plt"]["truncated"])
                self.assertEqual(info["plt"]["reason"], "import-evidence-limit")
                self.assertFalse(next(reader.batches())["imports"])

    def test_conflicting_declaration_invalidation_and_size_limit(self):
        self.prepare(drawing())
        with self.reader() as initial:
            original = initial.summary()
        with self.store.db(True) as db:
            cid = setup.catalog._state(db,self.mid)["cid"]
            db.execute("""INSERT INTO catalog_symbols VALUES(?, 'imports', 2, 'paint_width',
                       'paint.so','COLOR_2',NULL,NULL,'ELF .dynsym')""", (cid,))
        with self.reader() as reader:
            info = reader.summary()
            self.assertNotEqual(original["snapshot"],info["snapshot"])
            self.assertEqual((info["plt"]["omitted"],info["plt"]["reason"]), (1,"ambiguous-or-missing-import"))
            self.assertEqual(next(reader.batches())["imports"],[])
        with self.store.db(True) as db:
            db.execute("DELETE FROM catalog_symbols WHERE cid=? AND kind='imports' AND seq=2",(cid,))
            db.execute("UPDATE catalog_symbols SET version=? WHERE cid=? AND kind='imports'",("字"*1024,cid))
        with self.reader() as reader:
            info = reader.summary()
            self.assertTrue(info["plt"]["truncated"])
            self.assertEqual(info["plt"]["reason"],"import-evidence-limit")
            self.assertEqual(next(reader.batches())["imports"],[])

    def test_site_budget_preserves_legacy_counters_without_leaking_across_batches(self):
        self.prepare(drawing(paired=True))
        with patch.object(ranges,"_IMPORTS_PER_RANGE",1), patch.object(ranges,"_IMPORT_BATCH",1):
            with self.reader() as reader:
                first, second = reader.batches()
        for seq, page in enumerate((first,second),1):
            self.assertEqual((page["first"],page["last"]),(seq,seq))
            self.assertEqual((len(page["imports"]),page["imports_omitted"]),(1,1))
            self.assertEqual(page["imports_reason"], "import-site-limit")
            self.assertEqual(page["items"][0]["unknown"],2)

    def test_ambiguous_instruction_boundaries_and_bad_or_absent_tables(self):
        self.prepare(drawing(overlap=True))
        with self.reader() as reader:
            page, = reader.batches()
        self.assertIn("overlapping-instructions",page["items"][0]["reason"])
        self.assertEqual([i["source_seq"] for i in page["imports"]],[2])
        damaged = bytearray(drawing())
        damaged[0x788] = 1
        for data, reason in ((bytes(damaged),"unavailable-plt"), (drawing(duplicate=True),"no-verified-plt"),
                             (frames.image(b"\xc3"), "no-verified-plt"),
                             (frames.image(bytes.fromhex("c0035fd6"), arm=True),"unsupported-architecture")):
            with self.subTest(reason=reason):
                self.prepare(data)
                with self.reader() as reader:
                    meta = reader.summary()["plt"]
                    self.assertEqual((meta["status"],meta["reason"]),("unavailable",reason))
                    self.assertEqual(next(reader.batches())["imports"],[])

    def test_cancellation_inside_plt_and_blob_replacement_prevent_reuse(self):
        self.prepare(drawing())
        with patch.object(plt, "_stubs", side_effect=InterruptedError):
            with self.assertRaises(InterruptedError):
                self.reader()
        with self.reader() as reader:
            path, = self.store.blobs.iterdir()
            data = path.read_bytes()
            path.write_bytes(data[:-1]+b"\x7f")
            with self.assertRaises(ranges.Unavailable):
                next(reader.batches())
        with self.assertRaises(ranges.Unavailable):
            self.reader()
        with self.assertRaises(ValueError):
            self.reader(enabled=1)
