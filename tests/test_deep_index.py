# SPDX-License-Identifier: MIT
from pathlib import Path
import random
import sqlite3
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service import deep_index as ix


class Index(unittest.TestCase):
    def test_schema_is_repeatable(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(ix.SCHEMA_SQL)
        db.executescript(ix.SCHEMA_SQL)
        self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_small_domains_with_an_independent_byte_oracle(self):
        gen = random.Random(814)
        for _ in range(280):
            intervals = [sorted(gen.sample(range(-16, 96), 2)) for _ in range(gen.randrange(17))]
            cut = gen.randrange(len(intervals) + 1)
            areas, spans = intervals[:cut], sorted(intervals[cut:])
            result = ix.coverage([[hex(a), hex(b)] for a, b in areas], iter(spans))
            executable = set().union(*(range(a, b) for a, b in areas))
            counts = {i: sum(a <= i < b for a, b in spans) for i in executable}
            self.assertEqual(result["executable"], len(executable))
            self.assertEqual(result["covered"], sum(c > 0 for c in counts.values()))
            self.assertEqual(result["overlap"], sum(c > 1 for c in counts.values()))
            missing = {x for x, c in counts.items() if not c}
            runs = []
            for begin in sorted(missing):
                if begin - 1 in missing:
                    continue
                end = begin + 1
                while end in missing:
                    end += 1
                runs.append((end - begin, begin))
            self.assertEqual(result["gap_count"], len(runs))
            self.assertEqual([(g["size"], int(g["rva"], 16)) for g in result["gaps"]],
                             sorted(runs, key=lambda pair: -pair[0])[:3])

    def test_sqlite_text_order_and_end_of_address_space(self):
        offsets = [-2**64 + 1, -2**63, -2, 0, 33, 2**53 + 1, 2**63 + 2, 2**64 - 1, 2**64]
        self.assertEqual([ix.offset(x) for x in sorted(map(ix.sort_key, offsets))], offsets)
        ranges = [("0xfffffffffffffff0", "0x10000000000000000")]
        self.assertEqual(ix.coverage(ranges, [(2**64 - 4, 2**64)])["covered"], 4)
        with self.assertRaises(ValueError):
            ix.coverage(ranges, [(10, 20), (9, 12)])

    def test_cursor_is_bound_to_the_query_and_snapshot(self):
        context = ["project-a", "module-z", "name", "pending"]
        page = ix.pack_cursor(context, 72000, 17, 2100)
        self.assertEqual(ix.unpack_cursor(context, page, 3), [72000, 17, 2100])
        for other in [context[:-1], context + ["x"], ["project-b", *context[1:]]]:
            with self.assertRaises(ValueError):
                ix.unpack_cursor(other, page, 3)
        for broken in [None, "a", "0" * 800, "e30", "!", ix.pack_cursor(context, 1, 1, -1)]:
            with self.assertRaises(ValueError):
                ix.unpack_cursor(context, broken, 3)


if __name__ == "__main__":
    unittest.main()
