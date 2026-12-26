# SPDX-License-Identifier: MIT
"""Synthetic layout tests use only the schema and a private in-memory catalog."""
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service import deep_catalog, deep_index, deep_layout as method, deep_export_layout as layout


class Layout(unittest.TestCase):
    def test_ignore_common_prefix_and_generated_names(self):
        self.assertEqual(method.terms("InkXMLPrintPage@v1"), ("ink", "xml", "print", "page"))
        self.assertEqual(method.terms("FUN_00abcdef"), ())
        self.assertEqual(method.terms("x😀"), ())
        self.assertEqual(method.terms("a" * 300), ())
        self.assertEqual(method.terms("print_print_more"), ("print", "more"))
        self.assertEqual(method.families([(0x10+i, "App_" + str(i)) for i in range(12)]), [])
        self.assertEqual(method.families([]), [])

    def test_neighborhoods_follow_unsigned_addresses_and_not_gaps(self):
        names = ["DemoPaper" + str(i) for i in range(12)] + ["DemoPhoto" + str(i) for i in range(12)]
        items = [(2**63+i*16+(0 if i < 6 else 1 << 20), s) for i,s in enumerate(names)]
        zones = method.families(items)
        self.assertEqual([(z["start"], z["end"], z["term"], z["support"]) for z in zones],
                         [(0,6,"paper",6), (6,12,"paper",6), (12,24,"photo",12)])
        self.assertEqual(zones, method.families(items))

    def test_reject_crossed_aliases_and_cancellation(self):
        for keys in ((-1,), (False,), (2**64,), (1,1), (5,2)):
            with self.assertRaises(ValueError):
                method.families([(v, "Example") for v in keys])
        countdown = iter([False]*72 + [True])
        with self.assertRaises(InterruptedError):
            method.families([(i, "Text") for i in range(65)], lambda: next(countdown))

    def test_internal_exception_is_counted_and_long_runs_are_bounded(self):
        rows = [(i, "DemoView" if i < 151 else "DemoPrint") for i in range(320)]
        rows[220] = (220, "Other")
        sections = method.families(rows)
        self.assertGreaterEqual(len(sections), 4)
        self.assertLessEqual(max(s["end"]-s["start"] for s in sections), 128)
        issue, = (s for s in sections if s["start"] <= 220 < s["end"])
        self.assertEqual(issue["support"], issue["end"]-issue["start"]-1)


class Catalog(unittest.TestCase):
    pid, mid, sha = "a"*32, "b"*64, "c"*64

    def setUp(self):
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript(deep_index.SCHEMA_SQL + deep_catalog.TABLES)
        db.execute("""INSERT INTO projects(id,name,profile,created,updated,status,phase,bytes,files)
                        VALUES(?, 'Demo','v',0,0,'paused','bodies',256,1)""",(self.pid,))
        db.execute("""INSERT INTO modules(mid,sha256,size,format,architecture,profile,stage)
                        VALUES(?,?,256,'ELF','test','v','open')""",(self.mid, self.sha))
        db.execute("INSERT INTO members(pid,mid,name,rank,reused) VALUES(?,?,'demo.so',1,0)", (self.pid,self.mid))
        catalog = deep_catalog.Catalog.profile
        counts = dict(starts=20,exports=24,imports=0,dependencies=0)
        meta = dict(profile=catalog,counts=counts,snapshot="f"*64,partial=False,imagebase="0x1000",reasons=[])
        db.execute("""INSERT INTO catalog_state(cid,mid,profile,status,phase,snapshot,metadata,indexed,updated)
               VALUES(1,?,?,'ready','done',?,?,?,1)""",(self.mid,catalog,meta["snapshot"],
                                                       deep_index.dump(meta),deep_index.dump(counts)))
        self.data = [(hex(2**53 + i*16), ("DemoCopy" if i < 10 else "DemoDraw") + str(i))
                     for i in range(20)]
        for seq,(rva,symbol) in enumerate(reversed(self.data),1):
            db.execute("INSERT INTO catalog_starts VALUES(1,?,?,?,4,'[]')",(seq,rva,symbol))
            self.export(seq,rva,symbol)
            db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                     VALUES(?,?,?,?,4,'','',1,?,0)""", (self.mid,rva,rva,symbol,int(seq==1)))
        self.export(21,self.data[1][0],"DemoAlias")
        self.export(22,"-0x1","Negative")
        self.export(23,None,"NoLocation")
        self.export(24,"0x10","Unproven")
        self.db.commit()

    def export(self,seq,rva,symbol):
        self.db.execute("INSERT INTO catalog_symbols VALUES(1,'exports',?,?,'demo','version',NULL,?,'test')",
                        (seq,symbol,rva))

    def call(self,**kw):
        return layout.page(self.db,self.pid,self.mid,**kw)

    def test_origin_aliases_evidence_and_ordinals(self):
        before = self.db.total_changes
        ref = self.call(limit=1)
        self.assertTrue(ref["partial"])
        self.assertEqual(ref["source"],"catalog")
        self.assertEqual(ref["counts"],dict(unique=21,aliases=1,unavailable=2,eligible=20,grouped=20,regions=2))
        one, = ref["items"]
        self.assertEqual(one["first"], self.data[0][0])
        self.assertEqual(one["support"],10)
        self.assertEqual(self.call(cursor=ref["next"])["items"][0]["term"],"draw")
        details = self.call(region=one["id"],limit=2)
        self.assertEqual(details["snapshot"],ref["snapshot"])
        self.assertEqual(details["region"],one)
        self.assertEqual(details["items"][1]["aliases"],1)
        self.assertTrue(details["items"][1]["supports"])
        self.assertEqual(details["items"][0]["seq"],20)
        for row in details["items"]:
            raw = deep_catalog.page(self.db,self.pid,self.mid,"exports",start=row["seq"],limit=1)
            self.assertEqual(raw["metadata"]["module"],self.mid)
            self.assertEqual(raw["metadata"]["digest"],self.sha)
            for k,v in raw["items"][0].items():
                self.assertEqual(row[k],v)
            self.assertEqual(row["seq"], row["start_seq"])
        self.assertEqual(self.call(region=one["id"],cursor=details["next"])["start"],3)
        self.assertEqual(self.db.total_changes,before)

    def test_changed_snapshot_refuses_old_route(self):
        ref = self.call(limit=1)
        group = ref["items"][0]["id"]
        with self.assertRaises(ValueError):
            self.call(region=group,cursor=ref["next"])
        self.db.execute("UPDATE modules SET stage='edges'")
        current = self.call()
        self.assertEqual(current["source"],"engine")
        self.assertFalse(current["partial"])
        self.assertEqual(current["counts"]["eligible"],19)
        self.assertNotEqual(current["snapshot"],ref["snapshot"])
        with self.assertRaises(ValueError):
            self.call(region=group)
        with self.assertRaises(ValueError):
            self.call(cursor=ref["next"])
        self.db.execute("UPDATE catalog_symbols SET version='later' WHERE seq=1")
        with self.assertRaises(ValueError):
            self.call(region=current["items"][0]["id"])

    def test_exact_scope_missing_loader_and_truncated_pages(self):
        for kw in [dict(limit=True),dict(limit=61),dict(start=2),dict(start=2049),dict(cursor="bad")]:
            with self.assertRaises(ValueError):
                self.call(**kw)
        for p,m in (("d"*32,self.mid),(self.pid,"d"*64)):
            with self.assertRaises(KeyError):
                layout.page(self.db,p,m)
        self.db.execute("DELETE FROM catalog_symbols WHERE seq=3")
        with self.assertRaises(ValueError):
            self.call()
        self.db.execute("DELETE FROM catalog_state")
        with self.assertRaises(KeyError):
            self.call()

    def test_independent_windows_do_not_share_cursors(self):
        with patch.object(layout, "WINDOW", 16):
            first = self.call(limit=1)
            self.assertTrue(first["partial"])
            self.assertEqual(first["window"],dict(start=1, count=16, previous=None, next=17))
            self.assertTrue(first["next"])
            end = self.call(start=17)
            self.assertEqual(end["window"],dict(start=17, count=8, previous=1, next=None))
            with self.assertRaises(ValueError):
                self.call(start=17,cursor=first["next"])

    def test_engine_detail_can_lack_loader_start(self):
        self.db.execute("UPDATE modules SET stage='complete'")
        self.db.execute("DELETE FROM catalog_starts WHERE seq=20")
        ref = self.call()
        first = self.call(region=ref["items"][0]["id"])["items"][0]
        self.assertEqual(first["rva"],self.data[0][0])
        self.assertIsNone(first["start_seq"])
        self.assertEqual(first["seq"],20)

    def test_zero_committed_exports(self):
        self.db.execute("""UPDATE catalog_state SET indexed='{"exports":0,"starts":0,"imports":0,"dependencies":0}',
                              status='queued'""")
        page = self.call()
        self.assertEqual(page["items"],[])
        self.assertTrue(page["partial"])
        self.assertEqual(page["total"],0)

    def test_repeat_queries_use_one_partition_but_recheck_every_observation(self):
        cache = layout.PartitionCache()
        raw = self.call(limit=1)
        with patch.object(method, "families", wraps=method.families) as compute:
            first = self.call(limit=1, cache=cache)
            self.assertEqual(raw, first)
            first["items"][0]["alternatives"].append("changed")
            self.assertEqual(self.call(limit=1, cache=cache), raw)
            self.call(cursor=raw["next"], cache=cache)
            members = self.call(region=raw["items"][0]["id"], cache=cache)
            self.assertEqual(members, self.call(region=raw["items"][0]["id"]))
            # One cold read with the cache, plus one independent reference above.
            self.assertEqual(compute.call_count, 2)
            self.db.execute("UPDATE catalog_symbols SET symbol='Different' WHERE seq=20")
            with self.assertRaises(ValueError):
                self.call(cursor=raw["next"], cache=cache)
            self.assertNotEqual(self.call(cache=cache)["snapshot"], raw["snapshot"])
            self.assertEqual(compute.call_count, 3)
            cache.clear()
            self.call(cache=cache)
            self.assertEqual(compute.call_count, 4)

    def test_partition_cache_evicts_the_third_window_and_does_not_retain_rows(self):
        cache = layout.PartitionCache()
        with patch.object(method, "families", wraps=method.families) as compute:
            for version in ("a","b","c","a"):
                self.db.execute("UPDATE catalog_symbols SET version=?", (version,))
                self.call(cache=cache)
        self.assertEqual(compute.call_count, 4)
        self.assertNotIn("DemoDraw", repr(vars(cache)))
