# SPDX-License-Identifier: MIT
"""Transactional checkpoints and queries. Engine observations here are synthetic."""
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service import deep_store as ds, deep_views as views


def image(seed=b""):
    return b"\x7fELF\x02\x01\x01" + bytes(9) + b"\x03\0\x3e\0" + bytes(44) + seed


def function(i, name=None):
    return {"rva": hex(i * 16), "address": hex(0x400000 + i * 16),
            "name": name or f"draw_{i}", "signature": f"int draw_{i}(int pixel)", "size": 12,
            "ranges": [[hex(i * 16), hex(i * 16 + 12)]]}


def response(items=(), more=None, **extra):
    return dict({"items": list(items), "next": more, "snapshot": "s1",
                 "executable": [["0x0", "0x1000"]], "partial": False,
                 "timings_ms": {"read": 0.0}, "imagebase": "0x400000"}, **extra)


class StoreCase(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory()))
        # A test may run on a small CI filesystem. Exercise real reserve checks in test_deep_inputs.
        self.enterContext(patch.object(ds.intake, "space", return_value=20 << 30))
        self.store = ds.DeepStore(self.home, "sample-1")

    def read(self, view, *args, **kwargs):
        with self.store.db() as db:
            db.execute("BEGIN")
            return view(db, *args, **kwargs)

    def edit(self, view, *args, **kwargs):
        with self.store.db(True) as db:
            return view(db, *args, **kwargs)

    def upload(self, items=(("app", image()),), base=None):
        files = [dict(path=p, size=len(b)) for p, b in items]
        pid = self.store.create("Project", files, base)["id"]
        for i, (_, data) in enumerate(items):
            if not data:
                continue
            for at in range(0, len(data), 4096):
                rc = self.store.chunk(pid, i, at, data[at:at+4096])
                if rc["done"]:
                    break
        self.store.transition(pid, "start")
        self.assertTrue(self.store.begin(pid))
        return pid

    def commit(self, pid, phase, result):
        job = self.store.next_job(pid)
        self.assertEqual(job["action"], phase)
        self.assertTrue(self.store.commit_page(pid, job, result, 2))
        return job

    def prepare(self, count):
        pid = self.upload()
        mid = self.commit(pid, "open", response(loaded=True))["mid"]
        self.commit(pid, "functions", response(map(function, range(count))))
        self.commit(pid, "edges", response())
        return pid, mid

    def test_inventory_and_deduplication_by_content_not_name(self):
        content = image(b"z" * 8300)
        pid = self.upload([("A/one.so", content), ("B/two.so", content), ("C/three.so", image()),
                           ("D/bad.so", b"\x7fELF"), ("art.bin", bytes(5000)), ("empty", b"")])
        state = self.read(views.status, pid)
        self.assertEqual((state["modules"], state["files"], state["loaded"]), (2, 6, 0))
        files = self.read(views.inventory, pid, "files")["items"]
        self.assertEqual([r["status"] for r in files[3:]], ["unsupported", "inventory", "inventory"])
        self.assertEqual(files[4]["received"], 4096)
        self.assertEqual(files[0]["sha256"], hashlib.sha256(content).hexdigest())
        modules = self.read(views.inventory, pid, "modules")["items"]
        self.assertEqual(modules[0]["aliases"], ["A/one.so", "B/two.so"])
        self.assertEqual(len(list(self.store.blobs.iterdir())), 2)
        self.assertEqual(list(self.store.pending.iterdir()), [])

    def test_duplicate_after_restart_reads_both_images_without_rewriting_a_payload(self):
        data = image(b"canvas" * 1400)
        self.upload((("old/studio", data),))
        stored, = self.store.blobs.iterdir()
        info = stored.stat()
        self.store = ds.DeepStore(self.home, "sample-2")
        with patch.object(ds.intake.tempfile, "mkstemp", side_effect=AssertionError("rewrote the duplicate")):
            pid = self.upload((("new/name", data),))
        self.assertEqual((stored.stat().st_ino, stored.stat().st_mtime_ns), (info.st_ino, info.st_mtime_ns))
        self.assertEqual(stored.read_bytes(), data)
        self.assertEqual(list(self.store.pending.iterdir()), [])
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM modules").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT reused FROM members WHERE pid=?", (pid,)).fetchone()[0], 0)
        changed = data[:-1] + b"!"
        self.upload((("new/name", changed),))
        self.assertEqual({x.read_bytes() for x in self.store.blobs.iterdir()}, {data, changed})

    def test_duplicate_verification_leaves_the_last_block_retryable(self):
        data = image(b"x" * 5000)
        self.upload((("first", data),))
        stored, = self.store.blobs.iterdir()
        pid = self.store.create("Again", [dict(path="second", size=len(data))])["id"]
        self.store.chunk(pid, 0, 0, data[:4096])
        stored.write_bytes(data[:-1] + b"!")
        with self.assertRaises(ValueError):
            self.store.chunk(pid, 0, 4096, data[4096:])
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT received FROM files WHERE pid=?", (pid,)).fetchone()[0], 4096)
            self.assertEqual(db.execute("SELECT count(*) FROM members WHERE pid=?", (pid,)).fetchone()[0], 0)
        self.assertEqual(stored.read_bytes(), data[:-1] + b"!")
        stored.write_bytes(data)
        self.assertTrue(self.store.chunk(pid, 0, 4096, data[4096:])["done"])

    def test_never_start_on_unconfirmed_offset_or_wrong_profile(self):
        data = image(bytes(4200))
        pid = self.store.create("P", [dict(path="f", size=len(data))])["id"]
        with self.assertRaises(ValueError):
            self.store.chunk(pid, 0, 1, data)
        self.store.chunk(pid, 0, 0, data[:4096])
        with self.assertRaises(ValueError):
            self.store.transition(pid, "start")
        other = ds.DeepStore(self.home, "sample-2")
        with self.assertRaises(ValueError):
            other.chunk(pid, 0, 4096, data[4096:])
        self.store.chunk(pid, 0, 4096, data[4096:])
        self.store.transition(pid, "start")
        self.assertEqual(len(self.store.queue()), 1)
        self.store.transition(pid, "cancel")
        self.assertFalse(self.store.begin(pid))
        self.assertTrue(self.read(views.status, pid)["resumable"])

    def test_commit_and_cursor_are_atomic_over_restart_and_late_reply(self):
        pid = self.upload()
        first = self.commit(pid, "open", response())
        self.assertFalse(self.store.commit_page(pid, first, response(), 0))
        self.commit(pid, "functions", response([function(0)], "page2"))
        job = self.store.next_job(pid)
        self.assertEqual(job["cursor"], "page2")
        with self.assertRaises(sqlite3.IntegrityError):
            self.store.commit_page(pid, job, response([function(1), function(0)]), 1)
        self.assertEqual(self.read(views.functions, pid)["total"], 1)
        self.store.recover()
        self.assertEqual(self.store.state(pid)["status"], "paused")
        self.assertFalse(self.store.commit_page(pid, job, response([function(1)]), 1))
        self.store = ds.DeepStore(self.home, "sample-1")
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        self.assertEqual(self.store.next_job(pid)["cursor"], "page2")
        with self.assertRaisesRegex(ValueError, "snapshot"):
            self.store.commit_page(pid, job, response([function(1)], snapshot="s2"), 1)
        self.commit(pid, "functions", response([function(1)]))
        self.commit(pid, "edges", response([], "next-instruction", scanned=20))
        self.assertEqual(self.store.next_job(pid)["cursor"], "next-instruction")
        self.assertEqual(self.read(views.status, pid)["covered"], 24)

    def test_cursor_keeps_membership_across_appends_and_user_priority(self):
        pid = self.upload()
        mid = self.commit(pid, "open", response())["mid"]
        self.commit(pid, "functions", response(map(function, range(20)), "next"))
        page = self.read(views.functions, pid, module=mid, status="pending", limit=4)
        self.edit(views.select, pid, mid, "0xf0")
        job = self.commit(pid, "bodies", response([{"rva": "0xf0", "status": "ok", "pseudocode": "return 2;"}]))
        self.assertEqual(job["rvas"], ["0xf0"])
        self.assertEqual(self.store.next_job(pid)["cursor"], "next")
        self.commit(pid, "functions", response(map(function, range(20, 24))))
        observed = []
        while True:
            observed.extend(x["rva"] for x in page["items"])
            if not page["next"]:
                break
            page = self.read(views.functions, pid, module=mid, status="pending", cursor=page["next"], limit=3)
        self.assertEqual(observed, [hex(16 * i) for i in range(20)])
        self.assertEqual(self.read(views.functions, pid, q="pixel", status="pending")["total"], 23)
        self.assertEqual(self.read(views.functions, pid, q="0x4000f0")["items"][0]["status"], "ok")
        self.assertEqual(self.read(views.functions, pid, start=21)["items"][0]["rva"], "0x140")
        self.assertEqual(self.read(views.body, pid, mid, "0xf0")["pseudocode"], "return 2;")

    def test_revision_reuse_edited_module_preserves_only_identical_anchors(self):
        pid, mid = self.prepare(4)
        self.edit(views.select, pid, mid, "0x10")
        first = self.edit(views.save_note, pid, mid, "0x10", 0, "first", "labels")
        self.assertEqual(first["revision"], 1)
        with self.assertRaises(views.Conflict):
            self.edit(views.save_note, pid, mid, "0x10", 0, "lost")
        self.edit(views.save_note, pid, mid, "0x10", 1, "second", "labels")
        other = self.upload([("app", image(b"changed")), ("renamed", image())], pid)
        modules = self.read(views.inventory, other, "modules")["items"]
        self.assertNotEqual(modules[0]["id"], mid)
        self.assertEqual(modules[1]["id"], mid)
        self.assertEqual(self.read(views.functions, other, group="manual:labels")["total"], 1)
        self.assertEqual(self.read(views.note, other, mid, "0x10")["text"], "second")
        self.assertTrue(self.read(views.note, other, mid, "0x10")["inherited"])
        self.assertEqual(self.read(views.note, other, modules[0]["id"], "0x10")["text"], "")
        self.assertEqual(self.read(views.status, pid)["selection"], {"module": mid, "rva": "0x10"})
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT text FROM note_history").fetchone()[0], "first")
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_external_slots_are_a_subset_of_partial_even_after_reopening(self):
        pid = self.upload()
        mid = self.commit(pid, "open", response(loaded=True))["mid"]
        self.commit(pid, "functions", response([dict(function(0), size=1, thunk=True), function(1)]))
        self.commit(pid, "edges", response())
        with self.store.db(True) as db:
            db.execute("UPDATE projects SET linked=1,grouped=1")
        slot = dict(rva="0x0", status="partial", instructions=[], thunk=True, external_slot=True,
                    reason="external-placeholder", evidence_limits=["external-placeholder"])
        self.commit(pid, "bodies", response([slot, dict(rva="0x10", status="partial",
                                                         reason="no-instruction-listing", external_slot=False)]))
        self.store.finish(pid)
        self.store = ds.DeepStore(self.home, "sample-1")
        summary = self.read(views.status, pid)
        self.assertEqual((summary["status"], summary["successful"], summary["partial"]), ("partial", 0, 2))
        self.assertEqual(summary["external_placeholders"], 1)
        self.assertEqual(self.read(views.inventory, pid, "modules", None, 10)["items"][0]["external_placeholders"], 1)
        # A historical database has no such counters. No inference from thunk or size.
        with self.store.db(True) as db:
            db.execute("DROP TABLE partial_sources")
        self.store = ds.DeepStore(self.home, "sample-1")
        self.assertIsNone(self.read(views.status, pid)["external_placeholders"])
        self.assertEqual(self.read(views.body, pid, mid, "0x0"), slot)

    def test_partial_never_counts_as_a_completed_success(self):
        pid, mid = self.prepare(3)
        with self.store.db(True) as db:
            db.execute("UPDATE projects SET linked=1,grouped=1")
        self.commit(pid, "bodies", response([{"rva": "0x0", "status": "ok"},
                    {"rva": "0x10", "status": "error"}, {"rva": "0x20", "status": "partial"}]))
        self.store.finish(pid)
        summary = self.read(views.status, pid)
        self.assertEqual((summary["status"], summary["successful"], summary["remaining"]), ("partial", 1, 0))
        self.assertEqual((summary["partial"], summary["errors"]), (1, 1))


if __name__ == "__main__":
    unittest.main()
