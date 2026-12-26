# SPDX-License-Identifier: MIT
import json
from pathlib import Path
import sys
from types import SimpleNamespace as Obj
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(ROOT), *sys.path]):
    from service import source_map as sm


def ins(pc, size=1):
    return {"address":hex(pc), "bytes":" ".join(["ff"] * size)}


class SourceMapTests(unittest.TestCase):
    def test_one_interval_can_hold_several_whole_instructions(self):
        first = (1 << 63) + 64
        table = sm._Index([(first, first+6, 21, "not-exported")])
        data = table.describe([ins(first,2), ins(first+2,4)])
        self.assertFalse(data["partial"])
        self.assertNotIn("not-exported", json.dumps(data))
        self.assertEqual(data["items"], [
            dict(address=hex(at), start=hex(first), end_exclusive=hex(first+6), line=21, file_id=1)
            for at in (first, first+2)])

    def test_unmapped_zero_lines_overlapping_or_partial_records_are_not_invented(self):
        for rows, reason in (
            ([(9,12,3,0)], "gap"), ([(4,6,3,0)],"gap"), ([(6,6,3,0)],"gap"),
            ([(5,7,2,0)], "boundary"), ([(5,8,0,0)], "no_line"), ([(6,8,5,None)], "no_line"),
            ([(6,8,3,0),(5,8,3,0)], "overlap"), ([(5,8,3,0),(7,8,9,0)], "overlap"),
            ([(6,8,3,0),(6,8,3,0)], "overlap"), ([(5,8,3,0),(6,6,4,1)], "overlap")):
            data = sm._Index(rows).describe([ins(6,2)])
            self.assertEqual(data, dict(items=[],partial=True,unresolved=[{"address":"0x6","reason":reason}]))

    def test_file_ids_identify_distinct_files_in_first_seen_order_within_a_function(self):
        index = sm._Index([(6,7,1,"b"),(1,3,1,"a"),(3,6,1,"b"),(7,10,2,"a")])
        data = index.describe([ins(2), ins(3), ins(6), ins(7)])
        self.assertEqual([row["file_id"] for row in data["items"]], [1,2,2,1])
        self.assertEqual(index.describe([ins(6)])["items"][0]["file_id"],1)

    def test_expired_nested_ranges_do_not_hide_a_unique_tail(self):
        outer = (100,120,1,"first")
        for end in (105,110):
            index = sm._Index([outer, (105,end,2,"other")])
            self.assertEqual(index.match(100,105), (outer,None))
            self.assertEqual(index.match(105,106), (None,"overlap"))
            self.assertEqual(index.match(max(106,end),120), (outer,None))
            self.assertEqual(index.match(120,121), (None,"gap"))

    def test_against_direct_interval_count(self):
        # Compare every small interval in a mixture of nested, touching,
        # equal-start, overlapping and separated half-open ranges.
        entries = [(i,j,i*16+j,1) for i,j in [(0,8),(1,2),(1,3),(5,6),(8,9),(10,15),(12,17)]]
        index = sm._Index(entries)
        for a in range(19):
            for b in range(a+1,20):
                hits = [r for r in entries if r[0]<b and a<r[1]]
                expected = hits[0] if len(hits)==1 and hits[0][0]<=a and hits[0][1]>=b else None
                self.assertEqual(index.match(a,b)[0], expected, (a,b))

    def test_one_attempt_for_missing_empty_or_invalid_table(self):
        with patch.object(sm, "_read", side_effect=ValueError) as read:
            cache = sm.SourceMap()
            for _ in range(2):
                data = cache.describe(None,[ins(1)])
                self.assertTrue(data["partial"])
                self.assertFalse(data["items"])
            read.assert_called_once()
        with patch.object(sm, "_read", return_value=[]):
            self.assertIsNone(sm.SourceMap().describe(None,[ins(1)]))
        with patch.object(sm, "_read", return_value=[(3,5,7,"a")]):
            for code in ([ins(3),ins(3)],[ins(4),ins(3)],[ins(4,0)],[{}]):
                self.assertTrue(sm.SourceMap().describe(None,code)["partial"])

    def test_limits_and_nondefault_address_spaces(self):
        space = Obj(getMinAddress=lambda:0)
        def entry(start, owner=space):
            return Obj(getBaseAddress=lambda:Obj(getOffset=lambda:start,getAddressSpace=lambda:owner),
                       getLength=lambda:1, getLineNumber=lambda:3, getSourceFile=lambda:None)
        entries = [entry(3, None),entry(-4)]
        program = Obj(getAddressFactory=lambda:Obj(getDefaultAddressSpace=lambda:space),
                      getSourceFileManager=lambda:Obj(getSourceMapEntryIterator=lambda *_:entries))
        self.assertEqual(sm._read(program),[(2**64-4,2**64-3,3,None)])
        with patch.object(sm, "_MAX_ENTRIES", 1), self.assertRaises(ValueError):
            sm._read(program)
        with patch.object(sm, "_MAX_INSTRUCTIONS", 1):
            data = sm._Index([(0,10,3,"a")]).describe([ins(1),ins(2)])
            self.assertTrue(data["partial"])
            self.assertEqual(len(data["items"]),1)
