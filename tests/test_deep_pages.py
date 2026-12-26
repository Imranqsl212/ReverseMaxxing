# SPDX-License-Identifier: MIT
"""Query cost and snapshot invariants. The data are synthetic and the host clock is irrelevant."""
import unittest

import test_deep_store as fixture
from service import deep_views as views


class Pages(unittest.TestCase):
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    read = fixture.StoreCase.read
    edit = fixture.StoreCase.edit
    prepare = fixture.StoreCase.prepare

    def test_random_access_does_not_read_every_function_or_join_earlier_notes(self):
        pid, mid = self.prepare(4096)
        self.edit(views.save_note, pid, mid, "0xfff0", 0, "last", "example")
        for kw in [{}, {"start": 4096}, {"module": mid, "start": 4096}, {"q": "0x40fff0"},
                   {"q": "0xfff0"}, {"q": "0xffffff"}]:
            with self.subTest(**kw), self.store.db() as db:
                ticks = []
                db.execute("BEGIN")
                db.set_progress_handler(lambda: ticks.append(1), 100)
                data = views.functions(db, pid, limit=2, **kw)
                if kw:
                    if kw.get("q") == "0xffffff":
                        self.assertEqual(data["items"], [])
                    else:
                        self.assertEqual(data["items"][0]["rva"], "0xfff0")
                        self.assertEqual(data["items"][0]["group"], "example")
                # Bound the number of SQLite virtual instructions, not wall-clock time.
                self.assertLess(len(ticks), 80)

    def test_substring_matches_keep_totals_during_jumps_and_replay(self):
        pid, mid = self.prepare(43)
        self.edit(views.save_note, pid, mid, "0xb0", 0, "check", "tiles")
        self.assertEqual(self.read(views.functions, pid, q="blah")["total"], 0)
        self.assertEqual(self.read(views.functions, pid, q="draw_1", start=12)["total"], 11)
        filters = dict(module=mid, q="DRAW_1", status="pending")
        part = self.read(views.functions, pid, start=3, limit=3, **filters)
        self.assertEqual(part["items"][0]["group"], "tiles")
        self.assertEqual(part["total"], 11)
        self.edit(views.select, pid, mid, "0xe0")
        self.commit(pid, "bodies", fixture.response([dict(rva="0xe0", status="partial")]))
        rest = self.read(views.functions, pid, cursor=part["next"], **filters)
        self.assertEqual(rest["total"], 11)
        self.assertEqual([r["name"] for r in rest["items"]], [f"draw_{i}" for i in range(14, 20)])
        self.assertEqual(self.read(views.functions, pid, **filters)["total"], 10)
        self.assertEqual(self.read(views.functions, pid, group="manual:tiles", **filters)["total"], 1)

    def test_same_virtual_and_relative_addresses_in_different_projects(self):
        pid = self.upload([("a", fixture.image(b"a")), ("b", fixture.image(b"b"))])
        other = self.upload([("unused", fixture.image(b"unrelated"))])
        mods = [x["id"] for x in self.read(views.inventory, pid, "modules")["items"]]
        foreign = self.read(views.inventory, other, "modules")["items"][0]["id"]
        with self.store.db(True) as db:
            for m in [foreign, *mods]:
                fixture.ds.DeepStore._functions(db, m, [
                    dict(fixture.function(1), address="0x10"), dict(fixture.function(2), address="0x10")])
            fixture.ds.DeepStore._functions(db, mods[1], [dict(fixture.function(3), address="0xffffffffffffffff")])
        first = self.read(views.functions, pid, q="0x0010", limit=2)
        self.assertEqual(first["total"], 4)
        self.assertEqual([r["module"] for r in first["items"]], [mods[0]] * 2)
        rest = self.read(views.functions, pid, q="0x0010", cursor=first["next"])
        self.assertEqual([r["module"] for r in rest["items"]], [mods[1]] * 2)
        self.assertEqual(self.read(views.functions, pid, module=mods[1], q="0x10")["total"], 2)
        self.assertEqual(self.read(views.functions, pid, q="0xFFFFFFFFFFFFFFFF")["items"][0]["rva"], "0x30")
        self.assertEqual(self.read(views.functions, pid, start=3, limit=2)["items"], rest["items"])

    def test_filename_shortcut_does_not_change_membership_or_mask_an_address(self):
        pid = self.upload([("0x10", fixture.image(b"a")), ("0x10-else", fixture.image(b"b"))])
        a, b = [x["id"] for x in self.read(views.inventory, pid, "modules")["items"]]
        with self.store.db(True) as db:
            for m in (a, b):
                fixture.ds.DeepStore._functions(db, m, [fixture.function(1), fixture.function(2)])
        self.assertEqual(self.read(views.functions, pid, q="0x10")["total"], 2)
        self.assertEqual(self.read(views.functions, pid, q="x10")["total"], 4)
        page = self.read(views.functions, pid, q="ELSE", limit=1)
        self.assertEqual(page["total"], 2)
        self.assertEqual(page["items"][0]["module"], b)
        self.assertEqual(self.read(views.functions, pid, module=a, q="ELSE")["total"], 0)
        self.assertEqual(self.read(views.functions, pid, module=b, q="ELSE")["total"], 2)

    def test_page_order_when_two_modules_append_in_turns(self):
        pid = self.upload([("a", fixture.image(b"a")), ("b", fixture.image(b"b")), ("empty", fixture.image())])
        a, b, empty = [x["id"] for x in self.read(views.inventory, pid, "modules")["items"]]
        with self.store.db(True) as db:
            for i in range(0, 30, 2):
                for module in [a, b]:
                    fixture.ds.DeepStore._functions(db, module, [fixture.function(i), fixture.function(i+1)])
        head = self.read(views.functions, pid, start=58, limit=2)
        self.assertEqual([x["module"] for x in head["items"]], [a, b])
        self.assertEqual(self.read(views.functions, pid, module=empty)["total"], 0)
        self.assertEqual(self.read(views.functions, pid, module=b, start=30)["items"][0]["name"], "draw_29")
        with self.store.db(True) as db:
            fixture.ds.DeepStore._functions(db, a, [fixture.function(100)])
        self.assertEqual(self.read(views.functions, pid, cursor=head["start_cursor"], limit=2), head)
        tail = self.read(views.functions, pid, cursor=head["next"])
        self.assertEqual([r["name"] for r in tail["items"]], ["draw_29"])
        self.assertEqual(tail["total"], 60)
        self.assertEqual(self.read(views.functions, pid, start=100)["items"], [])


if __name__ == "__main__":
    unittest.main()
