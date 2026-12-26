# SPDX-License-Identifier: MIT
"""Synthetic High P-code. Operation meaning is independent of the C declaration."""
from pathlib import Path
from types import SimpleNamespace as Obj
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service.integer_info import IntegerUses


def value(width, *, literal=None, child=None, param=None, name="108", kind="CAST"):
    symbol = Obj(isParameter=lambda: param is not None, getSize=lambda: width, getId=lambda: name,
                 getCategoryIndex=lambda: param)
    step = Obj(getMnemonic=lambda: kind, getInput=lambda i: child, getNumInputs=lambda: 1)
    return Obj(getSize=lambda: width, getOffset=lambda: literal, isInput=lambda: param is not None,
               isConstant=lambda: literal is not None, getHigh=lambda: Obj(getSymbol=lambda: symbol),
               getDef=lambda: step if child is not None else None)


class IntegerEvidence(unittest.TestCase):
    def setUp(self):
        self.parameter = {"index": 1, "symbol_id": "108", "name": "quantity", "size": 4}
        self.items = IntegerUses([self.parameter], {"0x40"})
        self.p = value(4, param=1)

    def observe(self, kind, *operands, width=8, address="0x40"):
        record = {"id": address+":17", "address": address, "opcode": kind, "width": width}
        op = Obj(getNumInputs=lambda: len(operands), getInput=operands.__getitem__)
        self.items.observe(op, record)
        rows = self.items.result()["items"]
        return rows[-1] if rows else None

    def test_position_and_width_belong_to_inputs_not_a_comparison_result(self):
        self.assertEqual(self.observe("INT_SLESSEQUAL", value(4, literal=-1), self.p),
                         {"operation": "0x40:17", "inputs": [{"bits": 32, "raw": "0xffffffff"},
                                                            {"bits": 32, "parameter": 1, "path": []}]})
        self.assertFalse(self.items.result()["partial"])

    def test_signed_and_unsigned_opcodes_do_not_modify_the_source_type(self):
        for op in ("INT_SEXT", "INT_ZEXT"):
            self.setUp()
            converted = value(4, child=value(4, child=self.p, kind="COPY"))
            row = self.observe(op, converted, width=64)
            self.assertEqual(row["inputs"], [{"parameter": 1, "bits": 32, "path": ["CAST", "COPY"]}])
            self.assertNotIn("signed", self.parameter)

    def test_do_not_propagate_identity_across_calculations_or_joins(self):
        for x in (value(4, child=value(8, param=1)), value(4, child=self.p, kind="MULTIEQUAL"),
                  value(4, child=self.p, kind="INT_MULT"), value(4, child=self.p, kind="LOAD"),
                  value(4, param=1, name="109"), value(4, param=2), value(4)):
            self.setUp()
            self.assertEqual(self.observe("INT_DIV", x, self.p, width=32)["inputs"][0], {"bits": 32})

    def test_same_category_and_same_id_must_be_unique_and_size_aligned(self):
        for collision in ({"index": 1, "symbol_id": "109"}, {"index": 0, "symbol_id": "108"},
                          dict(self.parameter)):
            self.items = IntegerUses([self.parameter, collision], {"0x40"})
            self.assertEqual(self.observe("INT_LESS", self.p, self.p)["inputs"], [{"bits": 32}]*2)
        self.items = IntegerUses([dict(self.parameter, size=2)], {"0x40"})
        self.assertEqual(self.observe("INT_SEXT", self.p, width=64)["inputs"], [{"bits": 32}])

    def test_shift_count_can_have_a_different_width(self):
        row = self.observe("INT_SRIGHT", value(8, literal=-2), value(1, literal=9), width=64)
        self.assertEqual(row["inputs"], [{"bits": 64, "raw": "0xfffffffffffffffe"}, {"bits": 8, "raw": "0x9"}])

    def test_missing_location_bad_width_and_unavailable_properties_are_partial(self):
        for op, args, options in (
            ("INT_REM", [value(8), self.p], {"width": 64}),
            ("INT_SREM", [value(2), value(2)], {"width": 64}),
            ("INT_SEXT", [self.p], {"width": 32}),
            ("INT_ZEXT", [self.p, value(4)], {"width": 64}),
            ("INT_LESS", [self.p, self.p], {"address": "0x42"}),
            ("INT_SLESS", [value(16), value(16)], {}),
            ("INT_RIGHT", [Obj(), self.p], {"width": 32}),
        ):
            self.setUp()
            self.assertIsNone(self.observe(op, *args, **options))
            self.assertTrue(self.items.result()["partial"])
        self.setUp()
        self.assertIsNone(self.observe("INT_ADD", self.p, self.p, width=32))
        self.assertFalse(self.items.result()["partial"])

    def test_copy_walk_has_a_hard_bound(self):
        cursor = self.p
        for _ in range(8):
            cursor = value(4, child=cursor)
        self.assertEqual(len(self.observe("INT_ZEXT", cursor, width=64)["inputs"][0]["path"]), 8)
        self.setUp()
        self.assertEqual(self.observe("INT_ZEXT", value(4, child=cursor), width=64)["inputs"], [{"bits": 32}])
        self.assertTrue(self.items.result()["partial"])

    def test_integer_input_links_only_to_its_own_high_definition(self):
        location = Obj(getOffset=lambda: -16, isMemoryAddress=lambda: True)
        address = "0xfffffffffffffff0"
        self.items.instructions.add(address)
        node = value(4)
        node.getUniqueId = lambda: 211
        op = Obj(getOutput=lambda: node, getMnemonic=lambda: "MULTIEQUAL",
                 getSeqnum=lambda: Obj(getTarget=lambda: location, getTime=lambda: 90))
        node.getDef = lambda: op
        consumer = {"id": "0x40:17", "address": "0x40", "width": 32, "opcode": "INT_DIV"}
        producer = {"id": address + ":90", "address": address, "width": 32, "opcode": "MULTIEQUAL"}
        self.observe("INT_DIV", node, value(4, literal=3), width=32)
        result = self.items.result([consumer, producer])
        self.assertEqual(result["definitions"], [{"operation": consumer["id"], "input": 0, "source": producer["id"]}])
        self.assertEqual(result["items"][0]["inputs"], [{"bits": 32}, {"bits": 32, "raw": "0x3"}])
        self.assertNotIn("definitions_partial", result)
        for wrong in ([], [producer,producer], [dict(producer,width=16)],
                      [dict(producer,opcode="INT_ADD")], [dict(producer,address="0x40")]):
            incomplete = self.items.result([consumer, *wrong])
            self.assertTrue(incomplete["definitions_partial"])
            self.assertEqual(incomplete["definitions"], [])
        self.assertEqual(self.items.result([consumer, producer]), result)

    def test_a_different_node_at_the_same_address_is_not_a_definition(self):
        original = value(4)
        original.getUniqueId = lambda: 21
        wrong = value(4)
        wrong.getUniqueId = lambda: 22
        location = Obj(getOffset=lambda: 64, isMemoryAddress=lambda: True)
        original.getDef = lambda: Obj(getOutput=lambda: wrong, getMnemonic=lambda: "INT_ADD",
                                      getSeqnum=lambda: Obj(getTarget=lambda: location, getTime=lambda: 19))
        self.observe("INT_LESS", self.p, original)
        result = self.items.result()
        self.assertEqual(len(result["items"]), 1)
        self.assertNotIn("definitions", result)
        self.assertTrue(result["definitions_partial"])
