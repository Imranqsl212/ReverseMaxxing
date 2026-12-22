# SPDX-License-Identifier: MIT
"""Grouping tests on small, complete synthetic source graphs."""
from collections import Counter
from contextlib import closing
import sqlite3
import threading
import unittest
from unittest.mock import patch

import test_deep_store as fixture
from service import deep_graph, deep_groups as groups, deep_views as views


BRIDGED = [(1, 2), (2, 3), (3, 1), (4, 5), (5, 6), (6, 4), (3, 4)]


def suggestions(count, edges, *, shared=(), nonlocal_edges=(), cancelled=lambda: False, stats=None):
    """Use the same columns as the deduplicated temporary project graph."""
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("CREATE TEMP TABLE nodes(i INTEGER PRIMARY KEY, fid INTEGER UNIQUE, shared INTEGER)")
        db.executemany("INSERT INTO nodes VALUES(?,?,?)", ((i, i + 1200, i in shared)
                                                            for i in range(1, count + 1)))
        db.execute("CREATE TEMP TABLE graph(src INTEGER, dst INTEGER, local INTEGER)")
        db.executemany("INSERT INTO graph VALUES(?,?,?)",
                       ((a, b, (a, b) not in nonlocal_edges) for a, b in edges))
        if stats is None:
            groups._assign(db, count, cancelled)
        else:
            groups._assign(db, count, cancelled, stats=stats)
        return list(db.execute("SELECT component,cluster,shared FROM parts ORDER BY fid"))


class Suggestions(unittest.TestCase):
    def test_a_single_call_does_not_merge_two_tightly_linked_units(self):
        rows = suggestions(6, BRIDGED)
        self.assertEqual(len({row[0] for row in rows}), 1)
        self.assertEqual([row[1] for row in rows], ["set.1"] * 3 + ["set.4"] * 3)
        self.assertEqual(rows, suggestions(6, reversed(BRIDGED)))

    def test_component_scale_ignores_unrelated_dense_module(self):
        first = suggestions(6, BRIDGED)
        other = [(a, b) for a in range(7, 14) for b in range(7, 14) if a != b]
        second = suggestions(13, BRIDGED + other)
        self.assertEqual(first, second[:6])

    def test_reciprocal_calls_and_external_edges(self):
        edges = [(1, 2), (2, 1), (2, 3), (3, 4), (4, 5)]
        rows = suggestions(6, edges, nonlocal_edges={(3, 4)})
        self.assertEqual(len({r[0] for r in rows}), 2)
        self.assertEqual([r[1] for r in rows], ["set.1"] * 3 + ["set.4"] * 2 + ["set.6"])
        self.assertEqual(suggestions(0, []), [])

    def test_cutoff_preserves_helpers_and_namespaced_boundaries(self):
        calls = [(i, 9) for i in range(1, 9)] + [(1, 10), (2, 10), (1, 2), (3, 4)]
        rows = suggestions(10, calls, shared={10}, nonlocal_edges={(3, 4)})
        self.assertEqual([r[2] for r in rows], [0] * 8 + [1, 1])
        self.assertEqual(rows[0][1], rows[1][1])
        self.assertNotEqual(rows[2][1], rows[3][1])
        self.assertEqual(len({r[0] for r in rows}), 1)

    def test_storage_modes_are_deterministic_with_a_cycle(self):
        ring = [(i, 1 + i % 32) for i in range(1, 33)]
        stats, streamed = {}, {}
        first = suggestions(32, ring, stats=stats)
        with patch.object(groups, "_ADJACENCY_BYTES", 0):
            second = suggestions(32, reversed(ring), stats=streamed)
        self.assertEqual(first, second)
        self.assertGreater(stats["merges"], 0)
        self.assertGreater(stats["adjacency_bytes"], 0)
        self.assertEqual(streamed["adjacency_bytes"], 0)
        self.assertLessEqual(stats["sweeps"], 4)
        self.assertLessEqual(stats["aggregation_passes"], 8)

    def test_every_group_is_connected_and_capped(self):
        # A fan-out star has no high fan-in helper. All leaves need a live
        # connection to their central node to join a non-singleton group.
        rows = suggestions(520, [(1, i) for i in range(2, 521)])
        sizes = Counter(row[1] for row in rows)
        self.assertLessEqual(max(sizes.values()), 256)
        self.assertTrue(all(size == 1 for label, size in sizes.items() if label != rows[0][1]))
        self.assertEqual(len({r[0] for r in rows}), 1)

    def test_cancellation_interrupts_a_long_assignment(self):
        attempts = 0

        def interrupted():
            nonlocal attempts
            attempts += 1
            return attempts >= 3
        with self.assertRaises(InterruptedError):
            suggestions(6000, [(i, i + 1) for i in range(1, 6000)], cancelled=interrupted)


class Publication(unittest.TestCase):
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    edit = fixture.StoreCase.edit
    read = fixture.StoreCase.read

    def test_cancel_then_resume_preserves_overlay_and_raw_component(self):
        pid = self.upload()
        mid = self.commit(pid, "open", fixture.response())["mid"]
        self.commit(pid, "functions", fixture.response(map(fixture.function, range(1, 7))))
        edges = [dict(source=hex(16 * a), target=hex(16 * b), site=hex(16 * a + 4),
                      kind="direct", origin="fixture") for a, b in BRIDGED]
        self.commit(pid, "edges", fixture.response(edges))
        self.assertTrue(deep_graph.link_page(self.store, pid, 0))
        self.edit(views.save_note, pid, mid, "0x10", 0, "Kept across a retry", "raster")
        stop = threading.Event()
        original = groups._assign

        def interrupt(*args, **kwargs):
            result = original(*args, **kwargs)
            stop.set()
            return result

        with patch.object(groups, "_assign", interrupt):
            self.assertFalse(groups.build(self.store, pid, stop.is_set))
        self.assertFalse(self.store.state(pid)["grouped"])
        pending = self.read(groups.groups, pid)["items"]
        self.assertEqual([row["id"] for row in pending], ["manual:raster"])
        self.store.recover()
        self.store.transition(pid, "resume")
        self.assertTrue(self.store.begin(pid))
        self.assertEqual(self.store.next_job(pid)["action"], "groups")
        self.assertTrue(groups.build(self.store, pid))
        rows = self.read(groups.groups, pid)["items"]
        self.assertEqual(sorted((r["kind"], r["size"]) for r in rows),
                         [("component", 6), ("group", 2), ("group", 3), ("manual", 1)])
        note = self.read(views.note, pid, mid, "0x10")
        self.assertEqual((note["text"], note["group"]), ("Kept across a retry", "raster"))
        self.assertFalse(groups.build(self.store, pid))


if __name__ == "__main__":
    unittest.main()
