# SPDX-License-Identifier: MIT
"""Byte evidence and conservative, paginated function inventory comparisons."""
from copy import deepcopy
import json
from pathlib import Path
import random
import sqlite3
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(ROOT / "port/independent"), *sys.path]):
    from service import deep_compare, deep_reports, deep_views
    from service.deep_index import SCHEMA_SQL


def listing(base, rows, **flags):
    return dict(status="ok", address=hex(base), listing_clipped=False, clipped=False,
                instructions=[dict(address=hex(base + off), bytes=raw) for off, raw in rows], **flags)


class ByteEvidence(unittest.TestCase):
    def test_relocation_does_not_change_relative_listing(self):
        a = listing(0x1000, [(0, "01 02"), (4, "ff")])
        b = listing(0x5000, [(0, "01"), (1, "02"), (4, "ff")])
        report = deep_compare.listing_bytes(a, b)
        self.assertEqual(report["status"], "same")
        self.assertEqual(report["before_sha256"], report["after_sha256"])
        b["instructions"][-1]["bytes"] = "fe"
        report = deep_compare.listing_bytes(a, b)
        self.assertEqual(report["first"], dict(offset="0x4", before_address="0x1004",
                         after_address="0x5004", before="0xff", after="0xfe"))

    def test_missing_clipped_overlapping_or_invalid_listings_are_unknown(self):
        good = listing(0x1000, [(0, "01 02"), (4, "ff")])
        for change in (lambda b: b.update(listing_clipped=True), lambda b: b.update(status="partial"),
                       lambda b: b.update(instructions=[]), lambda b: b["instructions"][0].update(bytes="xyz"),
                       lambda b: b["instructions"][1].update(address="0x1001")):
            bad = deepcopy(good)
            change(bad)
            self.assertEqual(deep_compare.listing_bytes(good, bad)["status"], "unknown")


class Inventory(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA_SQL)
        for pid, mid in (("a", "1"), ("b", "2")):
            self.db.execute("""INSERT INTO projects(id,name,profile,created,updated,status,phase,bytes,files,ready)
                VALUES(?,?,?,0,0,'complete','summary',0,1,1)""", (pid, pid, "profile"))
            self.db.execute("""INSERT INTO modules(mid,sha256,size,format,architecture,profile,stage)
                VALUES(?,?,1,'ELF','arm64','profile','complete')""", (mid, mid))
            self.db.execute("INSERT INTO members(pid,mid,name,rank,reused) VALUES(?,?,?,0,0)", (pid, mid, mid))
        self.add("1", ["shared", "removed", "other_removed", "FUN_123"])
        self.add("2", ["shared", "added"])

    def add(self, mid, names):
        start = self.db.execute("SELECT count(*) FROM functions WHERE mid=?", (mid,)).fetchone()[0]
        for i, name in enumerate(names):
            self.db.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                VALUES(?,?,?, ?,4,'','','0',0,0)""", (mid, hex((start+i)*4), hex(0x1000+(start+i)*4), name))

    def test_both_directions_and_pagination(self):
        first = deep_reports.inventory_changes(self.db, "a", "b", limit=1)
        self.assertTrue(first["catalogs_ready"])
        self.assertEqual([x["name"] for x in first["items"]], ["removed"])
        second = deep_reports.inventory_changes(self.db, "a", "b", cursor=first["next"], limit=1)
        self.assertEqual([x["name"] for x in second["items"]], ["other_removed"])
        self.assertIsNone(second["next"])
        other = deep_reports.inventory_changes(self.db, "a", "b", side="after")
        self.assertEqual([x["name"] for x in other["items"]], ["added"])
        with self.assertRaises(ValueError):
            deep_reports.inventory_changes(self.db, "a", "b", side="after", cursor=first["next"])

    def test_incomplete_and_later_appends_do_not_rewrite_a_page(self):
        first = deep_reports.inventory_changes(self.db, "a", "b", limit=1)
        self.db.execute("UPDATE modules SET stage='functions' WHERE mid='2'")
        self.add("2", ["other_removed"])
        second = deep_reports.inventory_changes(self.db, "a", "b", cursor=first["next"], limit=1)
        self.assertFalse(second["catalogs_ready"])
        self.assertEqual([x["name"] for x in second["items"]], ["other_removed"])
        fresh = deep_reports.inventory_changes(self.db, "a", "b")
        self.assertEqual([x["name"] for x in fresh["items"]], ["removed"])

    def test_aggregated_status_matches_per_module_metrics(self):
        rng = random.Random(24)
        for _ in range(40):
            for mid in ("1", "2"):
                partial = rng.randrange(5)
                coverage = dict(executable=100, covered=60, unknown=40, overlap=2, gap_count=1,
                                gaps=[dict(rva="0x10", size=40)])
                self.db.execute("""UPDATE modules SET stage=?,snapshot=?,incomplete=?,blocked=?,
                    known=20,successful=4,partial=?,errors=2,skipped=1,direct=4,other=5,coverage=?
                    WHERE mid=?""", (rng.choice(("open", "edges", "complete")), rng.choice((None, "s")),
                    rng.randrange(2), rng.randrange(2), partial, json.dumps(coverage), mid))
                self.db.execute("INSERT OR REPLACE INTO partial_sources VALUES(?,?,?)",
                                (mid, rng.randrange(5), 2))
            for pid in ("a", "b"):
                rows = self.db.execute("""SELECT m.*,s.name,s.resolved,s.reused,p.checked,p.placeholders
                    FROM members s JOIN modules m USING(mid) LEFT JOIN partial_sources p USING(mid)
                    WHERE s.pid=?""", (pid,)).fetchall()
                metrics = [deep_views._metrics(row) for row in rows]
                actual = deep_views.status(self.db, pid)
                for key in deep_views.FIELDS:
                    self.assertEqual(actual[key], sum(m[key] for m in metrics), key)
                external = [m["external_placeholders"] for m in metrics]
                self.assertEqual(actual["external_placeholders"], None if None in external else sum(external))
                self.assertEqual(actual["indexed"], all(m["indexed"] and not r["incomplete"]
                                                        for m, r in zip(metrics, rows)))
                self.assertEqual(actual["gaps"], sorted((g for m in metrics for g in m["gaps"]),
                                                       key=lambda g: (-g["size"], g["module"], g["rva"]))[:3])


if __name__ == "__main__":
    unittest.main()
