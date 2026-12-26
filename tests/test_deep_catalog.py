# SPDX-License-Identifier: MIT
"""Loader catalog snapshots, resumption and supplier ambiguity on inert data."""
import hashlib
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service import deep_catalog as catalog, deep_store as storage


def unwind_table(count, base=0):
    """Synthetic rows exercise candidate paging. The image contains no instructions."""
    table = 256
    size = 12 + count * 8
    code = (table + size + 4095) & -4096
    data = bytearray(code + count * 4)
    data[:7] = b"\x7fELF\x02\x01\x01"
    struct.pack_into("<HHIQQQIHHHHHH", data, 16, 3, 62, 1, 0, 64, 176, 0, 64, 56, 2, 64, 1, 0)
    struct.pack_into("<II6Q", data, 64, 1, 5, 0, base, base, len(data), len(data), 4096)
    struct.pack_into("<II6Q", data, 120, 0x6474e550, 4, table, base + table, 0, size, size, 4)
    struct.pack_into("<4BiI", data, table, 1, 0x1b, 3, 0x3b, 0, count)
    for i in range(count):
        struct.pack_into("<ii", data, table + 12 + 8 * i, code + 4 * i - table, 0)
    return bytes(data), code


def declaration(dll, export, *, supplier=None, symbol=None, ordinal=7, machine=0x8664, tag=0):
    """PE table layout only, with optional import bound by name or ordinal."""
    data = bytearray(0x800)
    data[:2] = b"MZ"
    struct.pack_into("<I", data, 0x3c, 0x80)
    struct.pack_into("<4sHHIIIHH", data, 0x80, b"PE\0\0", machine, 1, 0, 0, 0, 240, 0)
    struct.pack_into("<H", data, 0x98, 0x20b)
    struct.pack_into("<Q", data, 0x98 + 24, 0x180000000)
    struct.pack_into("<III", data, 0x98 + 108, 16, 0x1100, 0x100)
    struct.pack_into("<4I", data, 0x188 + 8, 0x600, 0x1000, 0x600, 0x200)
    struct.pack_into("<I", data, 0x188 + 36, 0x20000000)
    struct.pack_into("<7I", data, 0x30c, 0x1180, ordinal, 1, 1, 0x1140, 0x1144, 0x1148)
    struct.pack_into("<IIH", data, 0x340, 0x1000, 0x11a0, 0)
    data[0x380:0x380 + len(dll)] = dll.encode()
    data[0x3a0:0x3a0 + len(export)] = export.encode()
    if supplier:
        struct.pack_into("<II", data, 0x98 + 120, 0x1200, 40)
        struct.pack_into("<5I", data, 0x400, 0x1240, 0, 0, 0x12c0, 0x1260)
        if isinstance(symbol, int):
            entry = (1 << 63) | symbol
        else:
            entry = 0x1280
            data[0x482:0x482 + len(symbol)] = symbol.encode()
        struct.pack_into("<Q", data, 0x440, entry)
        data[0x4c0:0x4c0 + len(supplier)] = supplier.encode()
    data[-1] = tag
    return bytes(data)


class ModuleCatalog(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(storage.intake, "space", return_value=20 << 30))
        self.store = storage.DeepStore(self.home, "catalog-test")
        with self.store.db() as db:
            db.executescript(catalog.TABLES)

    def upload(self, items):
        files = [{"path": name, "size": len(content)} for name, content in items]
        pid = self.store.create("Drawing", files)["id"]
        for index, (_, data) in enumerate(items):
            for pos in range(0, len(data), 4096):
                self.store.chunk(pid, index, pos, data[pos:pos + 4096])
        self.store.transition(pid, "start")
        self.assertTrue(self.store.begin(pid))
        return pid

    def pending(self, pid):
        with self.store.db() as db:
            mid = catalog.next_module(db, pid)
            return dict(storage.member(db, pid, mid)) if mid else None

    def index(self, pid):
        while job := self.pending(pid):
            result = catalog.run(self.store, pid, job)
            self.assertIn(result["status"], ("ready", "partial", "skipped"))
        with self.store.db() as db:
            return [x[0] for x in db.execute("SELECT mid FROM members WHERE pid=? ORDER BY rank", (pid,))]

    def read(self, view, *args, **kwargs):
        with self.store.db() as db:
            db.execute("BEGIN")
            return view(db, *args, **kwargs)

    def test_checkpoint_freezes_pages_during_resume_and_never_creates_engine_rows(self):
        count = 10_001
        data, first = unwind_table(count, 0x400000)
        pid = self.upload([("sample", data)])
        job = self.pending(pid)
        mid = job["mid"]
        cancelled = Event()
        commit = catalog._commit

        def one_page(*args):
            result = commit(*args)
            cancelled.set()
            return result

        with patch.object(catalog, "_commit", side_effect=one_page):
            self.assertIsNone(catalog.run(self.store, pid, job, cancelled.is_set))
        frozen = self.read(catalog.page, pid, mid, "starts", limit=3)
        self.assertEqual(frozen["metadata"]["status"], "queued")
        seen = frozen["metadata"]["indexed"]["starts"]
        self.assertTrue(3 < seen < count)
        self.assertEqual(frozen["items"][0]["address"], hex(first + 0x400000))
        self.assertEqual(frozen["items"][0]["origin"], "ELF .eh_frame_hdr")
        self.assertEqual(frozen["items"][0]["status"], "candidate")
        self.assertIsNone(frozen["items"][0]["size"])
        self.store.recover()
        self.store = storage.DeepStore(self.home, "catalog-test")
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        resumed = catalog.run(self.store, pid, self.pending(pid))
        self.assertEqual(resumed["status"], "ready")
        self.assertEqual(resumed["indexed"]["starts"], count)
        rest = self.read(catalog.page, pid, mid, "starts", cursor=frozen["next"], limit=1024)
        self.assertEqual(len(rest["items"]), seen - 3)
        self.assertIsNone(rest["next"])
        self.assertEqual(catalog.run(self.store, pid, job), resumed)
        self.assertIsNone(self.pending(pid))
        final = self.read(catalog.candidate, pid, mid, hex(first + 4 * (count - 1)))
        self.assertEqual(final["status"], "candidate")
        tail = self.read(catalog.page, pid, mid, "starts", start=count, limit=1)
        self.assertEqual((tail["start"], tail["total"], tail["items"], tail["next"]), (count, count, [final], None))
        with self.assertRaises(ValueError):
            self.read(catalog.page, pid, mid, "starts", start=0)
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM functions").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT known FROM modules").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT sum(count) FROM jobs WHERE stage='catalog.starts'").fetchone()[0], count)
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(list(db.execute("PRAGMA foreign_key_check")), [])

    def test_shared_module_reuse_does_not_make_a_cursor_portable_across_projects(self):
        data, _ = unwind_table(30)
        a = self.upload([("drawing", data)])
        mid, = self.index(a)
        cursor = self.read(catalog.page, a, mid, "starts", limit=4)["next"]
        b = self.upload([("renamed", data)])
        self.assertIsNone(self.pending(b))
        self.assertEqual(self.read(catalog.summary, b, mid)["indexed"]["starts"], 30)
        with self.assertRaises(ValueError):
            self.read(catalog.page, b, mid, "starts", cursor=cursor)
        with self.assertRaises(ValueError):
            self.read(catalog.page, a, mid, "exports", cursor=cursor)
        with self.assertRaises(KeyError):
            self.read(catalog.page, "unrelated", mid, "starts")

    def test_exact_start_seek_requires_one_committed_module_candidate(self):
        data, first = unwind_table(30)
        pid = self.upload([("drawing", data)])
        mid = self.pending(pid)["mid"]
        selected = "0x%08X" % (first + 40)
        with self.assertRaises(KeyError):
            self.read(catalog.page, pid, mid, "starts", rva=selected)
        self.index(pid)
        result = self.read(catalog.page, pid, mid, "starts", rva=selected, limit=3)
        self.assertEqual(result, self.read(catalog.page, pid, mid, "starts", start=11, limit=3))
        self.assertEqual(result["items"][0], self.read(catalog.candidate, pid, mid, selected))
        after = self.read(catalog.page, pid, mid, "starts", cursor=result["next"])
        self.assertEqual(after["start"], 14)
        with self.assertRaises(KeyError):
            self.read(catalog.page, pid, mid, "starts", rva=hex(first + 41))
        for kind, options in (("imports", {}), ("starts", {"cursor": result["next"]}),
                              ("starts", {"start": 11})):
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                self.read(catalog.page, pid, mid, kind, rva=selected, **options)

    def test_unavailable_metadata_leaves_engine_analysis_pending(self):
        data = b"\x7fELF\2\1\1" + bytes(9) + b"\3\0\x3e\0" + bytes(44)
        pid = self.upload([("incomplete", data)])
        mid, = self.index(pid)
        status = self.read(catalog.summary, pid, mid)
        self.assertEqual(status["status"], "skipped")
        self.assertTrue(status["reasons"])
        self.assertEqual(self.store.state(pid)["status"], "running")
        self.assertEqual(self.read(storage.member, pid, mid)["stage"], "open")

    def test_bound_library_and_multiple_providers(self):
        editor = declaration("editor.dll", "save", supplier="Paint.DLL", symbol="paint")
        paint = declaration("paint.dll", "paint")
        other = declaration("other.dll", "paint")
        pid = self.upload([("editor.dll", editor), ("copy.dll", paint), ("lib/paint.dll", paint), ("other.dll", other)])
        source, writer, _ = self.index(pid)
        result = self.read(catalog.providers, pid, source, "paint")
        self.assertEqual(result["status"], "linked")
        self.assertEqual((result["target_mid"], result["target_rva"]), (writer, "0x1000"))
        self.assertEqual(result["declarations"][0]["rva"], "0x1260")
        self.assertEqual(result["conflicts"][0]["mismatches"], ["library"])
        self.assertFalse(result["candidates"][0]["known_function"])
        self.assertEqual(self.read(catalog.providers, pid, source, "save")["status"], "unresolved")

        newer = declaration("paint.dll", "paint", tag=8)
        pid = self.upload([("editor.dll", editor), ("first.dll", paint), ("second.dll", newer)])
        source, *_ = self.index(pid)
        result = self.read(catalog.providers, pid, source, "paint")
        self.assertEqual(result["status"], "ambiguous")
        self.assertIsNone(result["target_mid"])
        self.assertEqual(len(result["candidates"]), 2)

    def test_wrong_architecture_missing_library_ordinal_and_unbound_export(self):
        editor = declaration("editor.dll", "save", supplier="paint.dll", symbol=7)
        paint = declaration("paint.dll", "paint")
        arm = declaration("paint.dll", "paint", machine=0xaa64)
        pid = self.upload([("editor.dll", editor), ("arm.dll", arm)])
        source, _ = self.index(pid)
        result = self.read(catalog.providers, pid, source, "", ordinal=7)
        self.assertEqual(result["status"], "unresolved")
        self.assertEqual(result["conflicts"][0]["mismatches"], ["architecture"])

        pid = self.upload([("editor.dll", editor), ("paint.dll", paint)])
        source, _ = self.index(pid)
        self.assertEqual(self.read(catalog.providers, pid, source, "", ordinal=7)["status"], "linked")
        self.assertEqual(self.read(catalog.providers, pid, source, "", ordinal=8)["status"], "unresolved")
        self.assertEqual(self.read(catalog.providers, pid, source, "paint")["status"], "possible")
        self.assertEqual(self.read(catalog.providers, pid, source, "paint", version="COLOR_2")["status"], "unresolved")
        self.assertEqual(self.read(catalog.providers, pid, source, "paint", library="absent.dll")["status"], "unresolved")

    def test_digest_and_parser_cancellation(self):
        data, _ = unwind_table(700)
        path = self.home / "declared"
        path.write_bytes(data)
        with self.assertRaises(ValueError):
            catalog.Catalog(path, "1" * 64)
        calls = 0

        def stop():
            nonlocal calls
            calls += 1
            return calls > 2

        with self.assertRaises(InterruptedError):
            catalog.Catalog(path, hashlib.sha256(data).hexdigest(), stop)
        self.assertEqual(path.read_bytes(), data)

    def test_contradictory_library_and_incompatible_versions_cannot_establish_a_link(self):
        editor = declaration("editor.dll", "save", supplier="paint.dll", symbol="paint")
        one = declaration("paint.dll", "paint")
        another = declaration("elsewhere.dll", "paint")
        pid = self.upload([("editor.dll", editor), ("paint.dll", one), ("other.dll", another)])
        source, *_ = self.index(pid)
        wrong = self.read(catalog.providers, pid, source, "paint", library="elsewhere.dll")
        self.assertNotEqual(wrong["status"], "linked")
        self.assertIsNone(wrong["target_mid"])
        self.assertTrue(any("library" in item["mismatches"] for item in wrong["conflicts"]))
        uncertain = self.read(catalog.providers, pid, source, "paint", version="not-declared")
        self.assertEqual(uncertain["status"], "unresolved")
        self.assertTrue(all("version" in item["mismatches"] for item in uncertain["conflicts"]))

    def test_pause_after_the_last_read_before_commit_keeps_the_prior_cursor(self):
        data, _ = unwind_table(100)
        pid = self.upload([("drawing", data)])
        job = self.pending(pid)
        read = catalog.Catalog.page

        def late_reply(reader, *args, **kwargs):
            result = read(reader, *args, **kwargs)
            self.store.transition(pid, "pause")
            return result

        with patch.object(catalog.Catalog, "page", late_reply):
            self.assertIsNone(catalog.run(self.store, pid, job))
        self.assertEqual(self.read(catalog.summary, pid, job["mid"])["indexed"]["starts"], 0)
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        self.assertEqual(catalog.run(self.store, pid, self.pending(pid))["indexed"]["starts"], 100)
