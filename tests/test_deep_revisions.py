# SPDX-License-Identifier: MIT
"""Replay stored native slices under a new profile without moving the user's work."""
import struct
import unittest
from unittest.mock import patch

import test_deep_store as base
from service import deep_inputs, deep_revisions, deep_store, deep_views as views


class Revisions(unittest.TestCase):
    upload = base.StoreCase.upload
    read = base.StoreCase.read
    edit = base.StoreCase.edit
    commit = base.StoreCase.commit
    prepare = base.StoreCase.prepare

    def setUp(self):
        base.StoreCase.setUp(self)
        self.current = self.store
        self.store = deep_store.DeepStore(self.home, "sample-1", profile="studio-deep/2")

    def derive(self, source, stopped=lambda: False):
        return deep_revisions.rebuild(self.current, source, self.store.profile, "standard", stopped)

    def test_old_primary_and_supplemental_observations_stay_in_their_own_profile(self):
        pid, mid = self.prepare(4)
        self.edit(views.select, pid, mid, "0x10")
        self.edit(views.save_note, pid, mid, "0x10", 0, "previous")
        self.edit(views.save_note, pid, mid, "0x10", 1, "saved here")
        self.store.stop(pid, "paused", "stop")
        before = self.read(views.status, pid)
        self.assertNotEqual(self.store.profile, self.current.profile)
        with self.assertRaisesRegex(ValueError, "profile changed"):
            self.current.transition(pid, "resume")
        result = self.derive(pid)
        self.assertTrue(result["created"])
        self.assertEqual(result["profile"], self.current.profile)
        self.assertEqual(self.read(views.status, pid), before)
        self.assertEqual(self.read(views.projects)["active"], pid)
        self.assertEqual(self.read(views.note, pid, mid, "0x10")["text"], "saved here")
        self.assertEqual(self.read(views.history, pid, mid, "0x10")["items"][0]["text"], "previous")
        fresh = self.read(views.status, result["id"])
        self.assertIsNone(fresh["selection"])
        self.assertEqual((fresh["status"],fresh["known"],fresh["reused"]), ("paused", 0, 0))
        self.assertEqual(self.current.queue(), [])
        self.assertNotEqual(self.read(views.inventory, result["id"], "modules")["items"][0]["id"], mid)
        self.current.transition(result["id"], "resume")
        self.assertEqual(self.current.queue(), [result["id"]])
        with self.current.db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM notes WHERE pid=?", (result["id"],)).fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM notes WHERE pid=?", (pid,)).fetchone()[0], 1)

    def test_fat_images_and_aliases_keep_original_offsets_and_inventory_only_rows(self):
        data = bytearray(576)
        struct.pack_into(">II", data, 0, 0xcafebabe, 2)
        for i, cpu in enumerate((0x100000c, 0x1000007)):
            pos = 256 * (i + 1)
            struct.pack_into(">IIIII", data, 8 + i * 20, cpu, 0, pos, 64, 8)
            struct.pack_into("<IIII", data, pos, 0xfeedfacf, cpu, 0, 2)
        pid = self.upload([("Kit.app/Contents/MacOS/Файл", data), ("copy", data),
                           ("Empty", b""), ("asset.txt", b"data"), ("bad", b"\x7fELF")])
        self.store.stop(pid, "paused", "stop")
        before = {f.name:(f.stat().st_ino,f.stat().st_size) for f in self.store.blobs.iterdir()}
        target = self.derive(pid)["id"]
        self.assertEqual(self.read(views.inventory, pid, "files"), self.read(views.inventory, target, "files"))
        sql = """SELECT o.idx,o.offset,m.sha256,m.architecture FROM origins o JOIN modules m USING(mid)
            WHERE pid=? ORDER BY idx,offset"""
        with self.current.db() as db:
            rows = [tuple(r) for r in db.execute(sql, (target,))]
            self.assertEqual(rows, [tuple(r) for r in db.execute(sql, (pid,))])
            self.assertEqual([row[1] for row in rows], [256, 512, 256, 512])
        self.assertEqual(before, {f.name:(f.stat().st_ino,f.stat().st_size) for f in self.store.blobs.iterdir()})

    def test_cancel_and_changed_image_roll_back_the_whole_destination(self):
        pid = self.upload([("a", base.image()), ("b", base.image(b"second"))])
        with self.assertRaises(deep_revisions.Changed):
            self.derive(pid)
        self.store.stop(pid, "paused", "stop")
        with self.assertRaises(InterruptedError):
            self.derive(pid, lambda: True)
        copied = False
        run = deep_revisions._copy_members
        def cancel_after_inserts(*args):
            nonlocal copied
            result = run(*args)
            copied = True
            return result
        with patch.object(deep_revisions, "_copy_members", cancel_after_inserts), self.assertRaises(InterruptedError):
            self.derive(pid, lambda: copied)
        self.assertTrue(copied)
        def change_before_insert(*args):
            blob = next(self.store.blobs.iterdir())
            blob.write_bytes(blob.read_bytes() + b"x")
            return run(*args)
        with patch.object(deep_revisions, "_copy_members", change_before_insert), self.assertRaises(ValueError):
            self.derive(pid)
        self.assertEqual([p["id"] for p in self.read(views.projects)["projects"]], [pid])
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM modules").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT count(*) FROM origins").fetchone()[0], 2)

    def test_multiple_pages_no_duplicate_modules_and_no_write_while_hashing(self):
        pid = self.upload([(str(i), base.image(i.to_bytes(2, "big"))) for i in range(129)])
        self.store.stop(pid, "paused", "stop")
        check = deep_inputs.verify_slice
        count = 0
        def verify(*args, **kw):
            nonlocal count
            if not count:
                with self.current.db(True) as db:
                    db.execute("INSERT INTO settings VALUES('read-control','other transaction')")
            count += 1
            return check(*args, **kw)
        with patch.object(deep_inputs, "verify_slice", verify):
            result = self.derive(pid)
        self.assertEqual((count,result["modules"]), (129,129))
        self.assertEqual(self.read(views.status, result["id"])["modules"], 129)
        self.assertEqual(self.derive(pid), dict(result, created=False))
        self.assertEqual(len(list(self.store.blobs.iterdir())), 129)
