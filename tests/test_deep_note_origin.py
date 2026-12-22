# SPDX-License-Identifier: MIT
"""A copied annotation can guide a comparison only when its exact ancestry is known."""
import json
import unittest

import test_deep_store as fixture
from service import deep_reports, deep_views as views


class NoteOrigin(unittest.TestCase):
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    prepare = fixture.StoreCase.prepare
    read = fixture.StoreCase.read
    edit = fixture.StoreCase.edit

    def family(self):
        self.a, self.mid = self.prepare(2)
        self.edit(views.save_note, self.a, self.mid, "0x10", 0, "Draft")
        self.initial = self.edit(views.save_note, self.a, self.mid, "0x10", 1, "11 gives 24", "Header")
        self.b = self.upload([("renamed", fixture.image()), ("new-grid", fixture.image(b"grid"))], self.a)

    def detail(self, pid, refine=True):
        return self.read(views.detail, pid, self.mid, "0x10", refine=refine)["note"]

    def test_compare_entry_uses_the_source_project_only_on_a_verified_copy(self):
        self.family()
        prior = self.read(views.note, self.b, self.mid, "0x10")
        self.assertTrue(prior["inherited"])
        self.assertEqual(self.detail(self.a), self.initial)
        self.assertNotIn("origin_project", prior)
        for refine in (True, False):
            self.assertEqual(self.detail(self.b, refine), dict(prior, origin_project=self.a))
        self.assertNotIn("origin_project", json.dumps(self.read(deep_reports.report, self.b)))
        self.assertEqual(self.read(views.history, self.b, self.mid, "0x10")["items"], [])

    def test_earlier_copies_follow_archived_revisions_on_both_branches(self):
        self.family()
        c = self.upload(base=self.b)
        self.edit(views.save_note, self.a, self.mid, "0x10", 2, "A changed", "Header")
        self.edit(views.save_note, self.b, self.mid, "0x10", 2, "B changed", "Header")
        d = self.upload(base=self.b)
        self.assertEqual(self.detail(c).get("origin_project"), self.a)
        self.assertEqual(self.detail(c)["text"], "11 gives 24")
        self.assertEqual(self.detail(d).get("origin_project"), self.b)
        self.assertEqual(self.detail(d)["text"], "B changed")
        self.assertEqual(self.detail(self.b)["revision"], 3)
        self.assertNotIn("origin_project", self.detail(self.b))
        saved, = self.read(views.history, self.b, self.mid, "0x10")["items"]
        self.assertTrue(saved["inherited"])
        self.assertEqual((saved["revision"], saved["text"]), (2, "11 gives 24"))

    def test_explicit_review_becomes_the_next_source_even_with_identical_text(self):
        self.family()
        reviewed = self.edit(views.save_note, self.b, self.mid, "0x10", 2, "11 gives 24", "Header")
        self.assertFalse(reviewed["inherited"])
        self.assertEqual(self.detail(self.b), reviewed)
        c = self.upload(base=self.b)
        self.assertEqual(self.detail(c).get("origin_project"), self.b)
        self.assertEqual(self.detail(c)["revision"], 3)
        self.assertEqual(self.detail(self.a), self.initial)

    def test_uncertain_parent_never_replaces_the_copied_note(self):
        self.family()
        expected = self.read(views.note, self.b, self.mid, "0x10")
        for sql, args in [
            ("UPDATE projects SET base=NULL WHERE id=?", (self.b,)),
            ("UPDATE projects SET base=id WHERE id=?", (self.b,)),
            ("UPDATE projects SET profile='other' WHERE id=?", (self.a,)),
            ("UPDATE projects SET ready=0 WHERE id=?", (self.a,)),
            ("UPDATE notes SET text='different' WHERE pid=?", (self.a,)),
            ("UPDATE notes SET label='different' WHERE pid=?", (self.a,)),
            ("UPDATE notes SET revision=3 WHERE pid=?", (self.a,)),
            ("UPDATE notes SET rva='0x0' WHERE pid=?", (self.a,)),
        ]:
            with self.subTest(sql=sql), self.store.db() as db:
                db.execute("BEGIN")
                db.execute(sql, args)
                try:
                    note = views.detail(db, self.b, self.mid, "0x10")["note"]
                    self.assertEqual(note, expected)
                finally:
                    db.rollback()

    def test_a_long_chain_stops_without_guessing_the_nearest_parent(self):
        self.family()
        latest = self.b
        for _ in range(15):
            latest = self.upload(base=latest)
        self.assertEqual(self.detail(latest).get("origin_project"), self.a)
        older = self.upload(base=latest)
        self.assertEqual(self.detail(older), self.read(views.note, older, self.mid, "0x10"))

    def test_a_copy_cannot_use_an_archive_from_a_different_revision_or_module(self):
        self.family()
        child = self.upload(base=self.b)
        expected = self.read(views.note, child, self.mid, "0x10")
        other = self.read(views.inventory, self.b, "modules")["items"][1]["id"]
        self.edit(views.save_note, self.b, self.mid, "0x10", 2, "11 gives 18", "Header")
        for column, value in (("revision", 1), ("mid", other), ("text", "11 gives 18"), ("label", "Other")):
            with self.subTest(column=column), self.store.db() as db:
                db.execute("BEGIN")
                try:
                    db.execute(f"UPDATE note_history SET {column}=? WHERE pid=?", (value, self.b))
                    self.assertEqual(views.detail(db, child, self.mid, "0x10")["note"], expected)
                finally:
                    db.rollback()
        self.assertEqual(self.detail(child).get("origin_project"), self.a)

    def test_local_and_blank_notes_do_not_read_ancestry(self):
        self.family()
        statements = []
        with self.store.db() as db:
            db.set_trace_callback(statements.append)
            for rva in ("0x0", "0x10"):
                note = views.detail(db, self.a, self.mid, rva)["note"]
                self.assertNotIn("origin_project", note)
        self.assertFalse(any("note_history" in s for s in statements))
