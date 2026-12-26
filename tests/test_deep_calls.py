# SPDX-License-Identifier: MIT
"""Transactional call-site lookup, including changing provider sets in shared modules."""
from time import monotonic
import hashlib
import unittest
from unittest.mock import patch

import test_deep_catalog as fixture
import test_deep_range_imports as drawings
from test_deep_engine_plt import image
from service import deep_calls as calls, deep_ranges as ranges, deep_views as views


class Calls(unittest.TestCase):
    setUp = fixture.ModuleCatalog.setUp
    upload = fixture.ModuleCatalog.upload
    pending = fixture.ModuleCatalog.pending
    index = fixture.ModuleCatalog.index
    read = fixture.ModuleCatalog.read

    @unittest.skipUnless(drawings.frames.CAPSTONE, "Optional decoder")
    def test_distant_imports_cannot_displace_an_earlier_verified_site(self):
        import struct
        data = bytearray(drawings.drawing())
        start, far = 0x1000, 20000
        body = bytearray(far)
        struct.pack_into("<2sBi", body, 0, b"\x75\x12", 0xe9, far - 7)
        struct.pack_into("<BiB", body, 20, 0xe8, 0x650 - start - 25, 0xc3)
        for _ in range(260):
            body.extend(struct.pack("<Bi", 0xe8, 0x650 - start - len(body) - 5))
        body.append(0xc3)
        data.extend(bytes(start - len(data)) + body)
        struct.pack_into("<H", data, 56, 6)
        struct.pack_into("<II6Q", data, 64 + 56*5, 1, 5, start, 0x400000 + start, 0, len(body), len(body), 16)
        struct.pack_into("<ii", data, 0x414, start - 0x400, 0x80)
        struct.pack_into("<IIii", data, 0x480, 20, 0x44, start - 0x488, len(body))
        pid = self.upload([("large.so", bytes(data))])
        mid, = self.index(pid)
        with ranges.reader.RangeReader(self.store, pid, mid, collect_imports=True) as older:
            self.assertEqual([x["site"] for x in next(older.batches(after=1))["imports"]], ["0x1014"])
        with ranges.reader.RangeReader(self.store, pid, mid, collect_imports=True, wide=True) as pilot:
            original = next(pilot.batches(after=1))
            self.assertEqual(len(original["imports"]), 256)
            self.assertEqual(original["imports_omitted"], 5)
        self.assertTrue(ranges.run(self.store, pid, mid))
        with self.store.db() as db:
            status, reason = db.execute("SELECT status,reason FROM range_state").fetchone()
            self.assertEqual(status, "indexed", reason)
            sites = {int(r[0], 16) for r in db.execute("SELECT site FROM api_sites WHERE seq=2")}
            self.assertEqual(len(sites), 261)
            self.assertIn(start + 20, sites)
            self.assertIn(start + far, sites)
            self.assertEqual(db.execute("SELECT clipped FROM api_state").fetchone()[0], 0)

    def ingest(self, supplier=True):
        inputs = [("app.so", image())]
        if supplier:
            inputs.append(("lib/paint.so", image(supplier=True)))
        pid = self.upload(inputs)
        return pid, self.index(pid)

    def page(self, pid, mid, *, bad=False):
        # Replay a single recorded import and its loader declaration without JVM or Capstone.
        with self.store.db() as db:
            state = fixture.catalog._state(db, mid)
            name = db.execute("SELECT symbol FROM catalog_symbols WHERE kind='imports' AND cid=?",
                              (state["cid"],)).fetchone()[0]
            row = db.execute("SELECT rva,seq FROM catalog_starts WHERE cid=?", (state["cid"],)).fetchone()
            self.assertEqual(tuple(row), ("0x600", 1))
        stub = dict(symbol=name, symbol_index=1, library="", version="", thunk="0x650", slot="0x7d8",
                    relocation="0x300", bytes="ff 25 82 01 00 00", origin="ELF .plt + R_X86_64_JUMP_SLOT + .dynsym")
        details = dict(status="available", stubs=1, omitted=0, reason="", partial=True, per_range_limit=256,
                       digest="4"*64)
        meta = dict(module=mid, catalog=state["snapshot"], profile=calls.PROFILE, snapshot="3"*64,
                    total=1, origin="fixture", timings_ms={}, plt=details)
        current = ranges._begin(self.store, pid, mid, meta, monotonic())
        site = dict(source_seq=1, source="0x600", site="0x600", address="0x400600", bytes="e8 4b 00 00 00",
                    text="call 0x400650", origin="fixture", stub=stub)
        if bad:
            site["source"] = "0x100"
        batch = dict(first=1,last=1,next=None,items=[dict(seq=1,rva="0x600",status="observed")],
                     edges=[],snapshot=meta["snapshot"],timings_ms={},imports=[site],imports_omitted=0)
        return ranges._commit(self.store, pid, mid, current, batch, monotonic())

    def test_different_decoder_never_reports_a_pending_or_empty_call_index_as_current(self):
        from service import deep_reports
        pid, (app,) = self.ingest(supplier=False)
        self.assertTrue(self.page(pid, app))
        previous = self.read(deep_reports.report, pid)["summary"]
        self.assertEqual(previous["early"]["sites"], 1)
        with patch.object(calls, "PROFILE", "deep-ranges/1/Capstone-test/plt-1"), \
                patch.object(ranges.reader, "RANGE_PROFILE", "deep-ranges/1/Capstone-test"):
            changed = self.read(calls.page, pid)
            self.assertEqual(changed["status"], "unavailable")
            self.assertIn("decoder profile", changed["reason"])
            self.assertEqual(changed["items"], [])
            frame = self.read(ranges.page, pid, app)
            self.assertEqual(frame["status"], "unavailable")
            self.assertIn("decoder profile", frame["reason"])
            now = self.read(views.workspace, pid)
            early = now["early"]
            self.assertEqual((early["foreign_modules"], early["range_modules"], early["import_modules"]), (1, 0, 0))
            comparison = deep_reports._progress(previous, now, early)
            self.assertEqual(comparison["starts"], ["1", "1"])
            for key in ("sites", "frames", "direct", "limited"):
                self.assertNotIn(key, comparison)
        after = self.read(views.workspace, pid)
        self.assertEqual(after["early"], previous["early"])
        self.assertEqual(deep_reports._progress(previous, after, after["early"])["sites"], ["1", "1"])
        self.assertEqual(self.read(calls.page, pid)["total"], 1)

    def test_matching_and_other_profiles_are_counted_once_per_module(self):
        pid, (app, lib) = self.ingest()
        self.assertTrue(self.page(pid, app))
        self.assertTrue(self.page(pid, lib))
        with self.store.db(True) as db:
            db.execute("""INSERT INTO range_state(cid,profile,snapshot,origin,total,status,reason)
                          SELECT cid,'other','snapshot','unused',1,'indexed','' FROM range_state""")
            db.execute("UPDATE range_state SET profile='earlier' WHERE cid=? AND profile=?",
                       (fixture.catalog._state(db, lib)["cid"], calls.PROFILE))
        current = self.read(views.workspace, pid)["early"]
        self.assertEqual((current["catalogs"], current["range_modules"], current["import_modules"]), (2, 1, 1))
        self.assertEqual((current["foreign_modules"], current["sites"]), (1, 1))
        result = self.read(calls.page, pid)
        self.assertEqual((result["status"], result["processed"], result["total"]), ("partial", 1, 1))

    def test_paged_refresh_and_shared_module_never_share_provider_choice(self):
        pid, (app, lib) = self.ingest()
        self.assertTrue(self.page(pid, app))
        first = self.read(calls.page, pid, limit=1)
        item, = first["items"]
        self.assertEqual((item["module"],item["source"],item["site"]), (app,"0x600","0x600"))
        self.assertEqual(item["digest"],hashlib.sha256(image()).hexdigest())
        self.assertEqual(item["import"]["status"], "possible")
        self.assertEqual(item["import"]["candidates"][0]["mid"], lib)
        self.assertIsNone(item["import"]["target_mid"])
        self.assertTrue(self.page(pid, lib))
        self.assertIsNone(self.read(calls.page, pid, cursor=first["start_cursor"])["next"])
        fresh = self.read(calls.page, pid, limit=1)
        self.assertEqual((fresh["start"], fresh["total"]), (1,2))
        self.assertEqual(fresh["status"], "indexed")
        self.assertTrue(fresh["partial"])
        later = self.read(calls.page, pid, cursor=fresh["next"])
        self.assertEqual((later["start"],later["items"][0]["module"]), (2,lib))
        self.assertIsNone(later["next"])
        self.assertEqual(self.read(calls.page, pid, q="PAINT_")["total"],1)
        self.assertEqual(self.read(calls.page, pid, module=lib, q="paint_width")["total"],0)
        for options in (dict(q="round"),dict(module=app),dict(limit=61)):
            with self.assertRaises(ValueError):
                self.read(calls.page, pid, cursor=fresh["next"], **options)
        other, (shared,) = self.ingest(False)
        self.assertEqual(shared, app)
        self.assertEqual(self.read(calls.page, other)["items"][0]["import"]["status"], "unresolved")
        self.assertEqual(self.read(calls.page, pid, q="paint_width")["items"][0]["import"]["status"], "possible")
        with self.assertRaises(ValueError):
            self.read(calls.page, other, cursor=fresh["next"])
        with self.assertRaises(KeyError):
            self.read(calls.page, other, module=lib)
        self.assertEqual(self.read(views.status, pid)["known"], 0)

    def test_action_terms_intersect_per_symbol_and_preserve_page_membership(self):
        pid, (app, lib) = self.ingest()
        self.assertTrue(self.page(pid,app))
        groups = [["paint","round"], ["width","height"]]
        old = self.read(calls.action_page,pid,groups,limit=1)
        self.assertTrue(old["selection_only"] and old["partial"])
        self.assertEqual((old["project"],old["module"],old["groups"],old["cursor"]), (pid,None,groups,None))
        self.assertEqual(old["items"],self.read(calls.page,pid,q="paint_width")["items"])
        self.assertTrue(self.page(pid,lib))
        again = self.read(calls.action_page,pid,groups,cursor=old["start_cursor"])
        self.assertEqual((again["total"],again["next"]),(1,None))
        first = self.read(calls.action_page,pid,groups,limit=1)
        second = self.read(calls.action_page,pid,groups,limit=1,cursor=first["next"])
        self.assertEqual((first["total"],second["start"],second["next"]),(2,2,None))
        self.assertEqual([x["items"][0]["import"]["symbol"] for x in (first,second)],
                         ["paint_width","round_width"])
        self.assertEqual(self.read(calls.action_page,pid,[["paint"],["round"]])["items"],[])
        self.assertEqual(self.read(calls.action_page,pid,groups,module=lib)["total"],1)
        with self.store.db(True) as db:
            db.execute("UPDATE api_stubs SET library='private_drawing.so',version='libphoto'")
        for word in ("drawing","photo"):
            self.assertEqual(self.read(calls.page,pid,q=word)["total"],2)
            self.assertEqual(self.read(calls.action_page,pid,[[word]])["total"],0)
        for args in (dict(groups=[["paint"]]),dict(groups=groups,module=lib)):
            with self.assertRaises(ValueError):
                self.read(calls.action_page,pid,cursor=first["next"],**args)
        with self.assertRaises(ValueError):
            self.read(calls.page,pid,q="paint",cursor=first["next"])

    def test_bad_source_rolls_back_the_whole_checkpoint(self):
        pid, (app,) = self.ingest(False)
        with self.assertRaises(ValueError):
            self.page(pid, app, bad=True)
        self.assertEqual(self.read(calls.page, pid)["total"], 0)
        self.assertEqual(self.read(ranges.page, pid, app)["processed"], 0)
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM range_rows").fetchone()[0], 0)
        self.assertTrue(self.page(pid, app))
        self.assertEqual(self.read(calls.page, pid)["total"], 1)

    def test_unknown_or_unsupported_is_never_negative_call_evidence(self):
        pid = self.upload([("art.dll", fixture.declaration("art.dll", "paint"))])
        self.index(pid)
        response = self.read(calls.page, pid)
        self.assertEqual(response["status"], "unavailable")
        self.assertTrue(response["partial"])
        self.assertTrue(response["limits"])
        self.assertEqual(response["total"], 0)
        with self.assertRaises(ValueError):
            self.read(calls.page, pid, q="s"*257)

    @unittest.skipUnless(drawings.frames.CAPSTONE, "Capstone optional")
    def test_matching_sites_reopen_with_stable_first_page_and_large_addresses(self):
        base = 1 << 54
        pid = self.upload([("edit.so", drawings.drawing(base=base, paired=True))])
        mid, = self.index(pid)
        saved = ranges._commit
        def pause(*args):
            done = saved(*args)
            self.store.transition(pid, "pause")
            return done
        with patch.object(ranges, "_commit", side_effect=pause):
            self.assertFalse(ranges.run(self.store,pid,mid,batch_size=1))
        old = self.read(calls.page, pid, q="width", limit=1)
        self.assertEqual((old["status"], old["total"]), ("pending", 2))
        self.assertEqual(old["items"][0]["address"], hex(base+0x600))
        self.store = fixture.storage.DeepStore(self.home, "catalog-test")
        self.store.recover()
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        self.assertTrue(ranges.run(self.store,pid,mid,batch_size=1))
        fresh = self.read(calls.page, pid, q="width")
        self.assertEqual([i["site"] for i in fresh["items"]], ["0x600","0x605","0x610","0x615"])
        remaining = self.read(calls.page, pid, q="width", cursor=old["next"])
        self.assertEqual([i["site"] for i in remaining["items"]], ["0x605"])
        self.assertIsNone(remaining["next"])
        self.assertEqual(self.read(calls.page, pid, q="width", cursor=old["start_cursor"])["total"], 2)
        self.assertEqual(self.read(ranges.page, pid, mid)["edges"], 0)
        with self.store.db() as db:
            self.assertEqual(list(db.execute("PRAGMA foreign_key_check")), [])

    @unittest.skipUnless(drawings.frames.CAPSTONE, "Capstone optional")
    def test_legacy_snapshot_resumes_without_replaying_or_fabricating_imports(self):
        pid = self.upload([("old.so", drawings.drawing())])
        mid, = self.index(pid)
        with ranges.reader.RangeReader(self.store, pid, mid) as stream:
            state = ranges._begin(self.store, pid, mid, stream.summary(), monotonic())
            batch = next(stream.batches(limit=1))
            self.assertTrue(ranges._commit(self.store,pid,mid,state,batch,monotonic()))
        self.store.transition(pid, "pause")
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        self.assertTrue(ranges.run(self.store,pid,mid,batch_size=1))
        self.assertEqual(self.read(ranges.page,pid,mid)["edges"], 1)
        self.assertEqual(self.read(calls.page,pid)["status"], "unavailable")
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT sum(count) FROM jobs WHERE stage='ranges'").fetchone()[0], 2)
