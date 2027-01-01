# SPDX-License-Identifier: MIT
"""Sampling is bounded, incremental and scoped to the local project."""
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(ROOT / "port/independent"), *sys.path]):
    from service.deep_index import SCHEMA_SQL
    from service.deep_performance import Sampler, _disk, peak_memory


class Performance(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.database = self.root / "index.sqlite3"
        self.database.write_bytes(b"12345")
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA_SQL)
        for i in range(17):
            self.db.execute("""INSERT INTO projects(id,name,profile,created,updated,status,phase,bytes,files)
                VALUES(?,?,?,0,0,'complete','summary',0,0)""", (str(i), str(i), "profile"))
        self.now, self.cpu = 0, 0
        self.sampler = Sampler(clock=lambda: self.now, cpu=lambda: self.cpu, memory=lambda: 1234)

    def sample(self, pid="0"):
        return self.sampler.sample(self.db, pid, self.root, self.database)

    def test_cpu_disk_and_incremental_job_totals(self):
        self.db.execute("""INSERT INTO modules(mid,sha256,size,format,architecture,profile,
            successful,partial,errors,skipped) VALUES('m','hash',42,'ELF','arm64','p',3,1,1,2)""")
        self.db.execute("""INSERT INTO members(pid,mid,name,rank,reused)
            VALUES('0','m','module',0,1)""")
        first = self.sample()["current"]
        self.assertIsNone(first["cpu_percent"])
        self.assertEqual(first["index_bytes"], 5)
        self.assertEqual(first["peak_memory_bytes"], 1234)
        self.assertEqual((first["logical_module_bytes"], first["processed_bodies"],
                          first["reused_modules"], first["reuse_percent"]), (42, 7, 1, 100))
        self.db.execute("""INSERT INTO jobs(pid,stage,stamp,count,outcome,reason,duration,timings)
            VALUES('0','body',0,1,'ok','',12.5,'{}')""")
        self.now, self.cpu = 2, 1
        second = self.sample()["current"]
        self.assertEqual(second["cpu_percent"], 50)
        self.assertEqual((second["recorded_jobs"], second["recorded_job_ms"]), (1, 12.5))
        self.db.execute("""INSERT INTO jobs(pid,stage,stamp,count,outcome,reason,duration,timings)
            VALUES('0','body',0,1,'ok','',7.5,'{}')""")
        self.now, self.cpu = 4, 5
        third = self.sample()["current"]
        self.assertEqual((third["cpu_percent"], third["recorded_jobs"], third["recorded_job_ms"]), (200, 2, 20))
        self.assertEqual(self.sample("1")["current"]["recorded_jobs"], 0)
        self.assertIsNone(self.sample()["current"]["cpu_percent"])

    def test_history_and_projects_are_bounded_and_cleared(self):
        for i in range(125):
            self.now = i
            result = self.sample()
        self.assertEqual(len(result["history"]), 120)
        for i in range(1, 17):
            self.sample(str(i))
        self.assertEqual(len(self.sampler.history), 16)
        self.assertNotIn("0", self.sampler.history)
        self.sampler.clear()
        self.assertFalse(self.sampler.history)
        with self.assertRaises(KeyError):
            self.sample("missing")

    def test_disk_sidecars_and_native_memory(self):
        Path(str(self.database) + "-wal").write_bytes(b"123")
        self.assertEqual(_disk(self.root, self.database)[1], 8)
        memory = peak_memory()
        self.assertTrue(memory is None or memory > 0)


if __name__ == "__main__":
    unittest.main()
