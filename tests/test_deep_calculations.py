# SPDX-License-Identifier: MIT
"""Small matched and mismatched graphics expressions. No input code is run."""
import struct
import unittest

import test_deep_engine_unwind as frames
from test_deep_addresses import picture

RECORDS = [
    "48 8d 54 24 04", "48 89 e6", "c7 04 24 00 00 00 00", "48 89 df", "e8 00 00 00 00",
    "85 ed", "74 02", "eb 2f", "31 f6", "48 89 df", "e8 00 00 00 00", "66 0f ef c0",
    "f3 0f 10 0d ce b8 20 00", "48 89 df", "f3 0f 2a 44 24 04", "f3 0f 59 c1", "f3 0f 2c d0",
    "66 0f ef c0", "f3 0f 2a 04 24", "f3 0f 59 c1", "f3 0f 2c f0", "e8 00 00 00 00", "c3",
]


def layout(replacements=None, gap=None):
    from service.deep_preview import _decode
    position = 0x4000
    rows = []
    for i, key in enumerate(RECORDS):
        if gap == i:
            position += 2
        raw = bytes.fromhex((replacements or {}).get(i, key))
        _, parts = _decode(raw, position, False)
        assert len(parts)==1 and parts[0][1]==len(raw)
        rows.append(dict(address=hex(position), rva=hex(position-0x3000), mnemonic=parts[0][2],
                         bytes=raw.hex(" ")))
        position += len(raw)
    edges = [{"site": rows[index]["rva"], "import": {"symbol": name}}
             for index, name in [(4, "get_size"), (10, "set_mode"), (21, "set_size")]]
    return dict(imagebase="0x3000", instructions=rows, edges=edges, calculations=[])


@unittest.skipUnless(frames.CAPSTONE, "Requires the detailed decoder")
class Calculations(unittest.TestCase):
    def inspect(self, replacements=None, gap=None, factor=0.75, lose_call=False):
        from service.deep_calculations import observe
        result = layout(replacements, gap)
        rows = result["instructions"]
        if lose_call:
            result["edges"].pop()
        address = int(rows[12]["address"], 16) + 8 + 0x20b8ce
        observe(result, {address: struct.pack("<f", factor)}, lambda: False)
        return result["calculations"], rows

    def test_two_independent_slots_and_possible_earlier_observation(self):
        data, rows = self.inspect()
        self.assertEqual([x["register"] for x in data], ["edx", "esi"])
        for item, offset, slot, source in zip(data, [4,0], [3,2], [0,1]):
            self.assertEqual(item["stack_offset"], offset)
            self.assertEqual(item["via"], {"site":rows[21]["rva"],"symbol":"set_size","slot":slot})
            self.assertEqual(item["earlier"]["pointer"], rows[source]["rva"])
            self.assertEqual(item["earlier"]["site"], rows[4]["rva"])
            self.assertEqual(item["earlier"]["branches"], [rows[6]["rva"]])
            self.assertEqual(item["earlier"]["calls"], [rows[10]["rva"]])
            self.assertEqual(item["bits"], "0x3f400000")
            self.assertEqual(item["factor"], 0.75)

    def test_discard_unknown_width_factor_or_destination(self):
        for i, code in [(13, "0f 57 c9"), (13,"50"), (13,"e8 00 00 00 00"), (13,"eb 00")]:
            self.assertEqual(self.inspect({i:code})[0], [])
        self.assertEqual(self.inspect(gap=13)[0], [])
        self.assertEqual(self.inspect(lose_call=True)[0], [])
        for value in (float("inf"),float("nan"),0.):
            self.assertEqual(self.inspect(factor=value)[0], [])

    def test_only_one_argument_is_supported_after_register_reuse(self):
        data, _ = self.inspect({20:"f3 0f 2c d0"})
        self.assertEqual([r["stack_offset"] for r in data], [0])
        for event in [{8:"50"}, {3:"48 83 ec 08"}, {2:"48 89 ec"}]:
            data, _ = self.inspect(event)
            self.assertEqual(len(data), 2)
            self.assertTrue(all(r["earlier"] is None for r in data))
        self.assertEqual(self.inspect({16:"f3 0f 2d d0"})[0], [])  # round according to MXCSR

    def test_reject_an_ambiguous_or_writable_literal(self):
        from service.deep_calculations import constants
        from service.deep_engine_symbols import _File
        from tempfile import TemporaryFile
        for flags, overlap in [(4,False), (6,False), (4,True)]:
            with TemporaryFile() as f:
                image = bytearray(picture(label=struct.pack("<f",0.625), flags=flags))
                if overlap:
                    struct.pack_into("<H", image, 56, 4)
                    struct.pack_into("<II6Q", image, 232, 1, 4, 0x100, 0x2002, 0, 4, 4, 1)
                f.write(image)
                f.flush()
                data = bytes.fromhex("f3 0f 10 0d f8 0f 00 00")
                values = constants(_File(f,set(),None), data, 0x1000)
                self.assertEqual(values, {0x2000:struct.pack("<f",0.625)} if flags==4 and not overlap else {})
