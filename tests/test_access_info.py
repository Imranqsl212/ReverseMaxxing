# SPDX-License-Identifier: MIT
"""Synthetic High P-code for simple arrays and nested records."""
from pathlib import Path
from types import SimpleNamespace as Obj
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service.access_info import AccessInfo


def node(value=None, *, width=8, op=None, parameter=False, index=0):
    symbol = Obj(isParameter=lambda: parameter, getSize=lambda: width, getId=lambda: 42, getCategoryIndex=lambda: index)
    identity = object()
    return Obj(getSize=lambda: width, isConstant=lambda: value is not None, getOffset=lambda: value,
               getDef=lambda: op, getUniqueId=lambda: id(identity), isInput=lambda: parameter,
               getHigh=lambda: Obj(getSymbol=lambda: symbol))


def operation(kind, *args, size=8):
    return node(op=Obj(getNumInputs=lambda: len(args), getInput=args.__getitem__,
                       getMnemonic=lambda: kind, getOutput=lambda: node(width=size)), width=size)


class ParameterAccess(unittest.TestCase):
    def setUp(self):
        self.base = node(parameter=True)
        self.observations = AccessInfo([{"index": 0, "symbol_id": "42"}], 433, 8, {"0x40"})

    def observe(self, pointer, kind="LOAD", size=2, space=433, address="0x40"):
        op = operation(kind, node(space), pointer, node(width=size), size=size).getDef()
        self.observations.observe(op, {"opcode": kind, "address": address, "id": address + ":2"})
        return self.observations.result()

    def test_displacement_is_byte_based_and_reads_are_distinct_from_writes(self):
        sub = operation("PTRSUB", self.base, node(12))
        row = operation("PTRADD", sub, node(1), node(9))
        ptr = operation("PTRADD", row, node(2), node(3))
        data = self.observe(ptr, size=3)
        self.assertEqual(data, {"items": [{"parameter": 0, "offset": 27, "size": 3, "scale": None,
                                           "operation": "0x40:2", "address": "0x40", "kind": "read"}],
                                "unresolved": 0, "partial": False})
        self.assertEqual(self.observe(ptr, "STORE")["items"][-1]["kind"], "write")

    def test_repeated_input_ids_and_slot_numbers_remain_unresolved_in_either_order(self):
        base = {"index": 0, "symbol_id": "42"}
        for collision in ({"index": 1, "symbol_id": "42"}, {"index": 0, "symbol_id": "43"}, base):
            for parameters in ([collision, base], [base, collision]):
                with self.subTest(parameters=parameters):
                    self.observations = AccessInfo(parameters, 433, 8, {"0x40"})
                    result = self.observe(self.base)
                    self.assertEqual(result["items"], [])
                    self.assertEqual(result["unresolved"], 1)
                    self.assertEqual(result["unbound"], [{"operation":"0x40:2","reason":"ambiguous-parameter"}])

    def test_unrelated_collision_does_not_erase_an_independent_binding(self):
        params = [{"index":i,"symbol_id":v} for i,v in enumerate(("42","43","43"))]
        self.observations = AccessInfo(params, 433, 8, {"0x40"})
        self.assertEqual(self.observe(self.base)["items"][0]["parameter"], 0)

    def test_fixed_cast_and_scaled_term_stay_separate(self):
        ptr = operation("INT_ADD", node(2), self.base)
        i = node()
        for scaled in (operation("INT_MULT", i, node(4)), operation("INT_LEFT", i, node(2))):
            for a,b in ((ptr, scaled), (scaled, ptr)):
                loc = operation("CAST", operation("INT_ADD", a, b))
                row = self.observe(loc)["items"][-1]
                self.assertEqual((row["offset"], row["scale"]), (2,4))
        row = self.observe(operation("PTRADD", ptr, i, node(4)))["items"][-1]
        self.assertEqual((row["offset"], row["scale"]), (2,4))
        row = self.observe(operation("INT_SUB", ptr, node(1)))["items"][-1]
        self.assertEqual((row["offset"], row["scale"]), (1,None))

    def test_incomplete_chains_and_ambiguous_roots_never_get_a_fixed_offset(self):
        a = self.base
        for ptr in (node(), node(parameter=True,index=1), node(parameter=True,width=4),
                    operation("MULTIEQUAL",a,a), operation("INT_ADD",a,node()), operation("INT_ADD",a,a),
                    operation("INT_ADD",a,node(0xffffffff,width=4)), operation("CAST",node(parameter=True,width=4)),
                    operation("LOAD",node(433),a), operation("PTRADD",a,node(),node(0)),
                    operation("PTRADD",operation("PTRADD",a,node(),node(2)),node(),node(2))):
            self.assertEqual(self.observe(ptr)["items"], [])
        self.assertEqual(self.observe(a,space=999)["items"], [])
        self.assertEqual(self.observe(a,address="0x41")["items"], [])
        self.assertEqual(self.observe(a,size=0)["items"], [])
        self.assertFalse(self.observations.partial)
        self.assertEqual(self.observations.unresolved, 14)

    def test_unavailable_properties_and_cycles_have_an_explicit_limit(self):
        self.assertTrue(self.observe(Obj())["partial"])
        cyclic = operation("COPY", self.base)
        cyclic.getDef().getInput = lambda _: cyclic
        self.assertEqual(self.observe(cyclic)["items"], [])
        self.observations.remaining = 1
        self.assertTrue(self.observe(operation("CAST", self.base))["partial"])
        self.assertEqual(self.observations.remaining, 0)
        self.assertEqual(self.observe(self.base)["items"], [])

    def test_positive_loop_cursor_requires_the_exact_ssa_back_edge(self):
        start = operation("PTRSUB", self.base, node(3))
        for reverse in (False, True):
            cursor = operation("MULTIEQUAL", start, start)
            step = (operation("INT_ADD", node(4), cursor) if reverse else
                    operation("PTRADD", cursor, node(2), node(2)))
            cursor.getDef().getInput = ((step, start) if reverse else (start, step)).__getitem__
            for delta, size in [(-3, 2), (-1, 1), (0, 1)]:
                ptr = operation("PTRADD", cursor, node(delta), node(1))
                row = self.observe(ptr, size=size)["items"][-1]
                self.assertEqual((row["parameter"], row["offset"], row["scale"]), (0, 3 + delta, 4))

    def test_general_joins_and_indirect_effects_are_not_assumed_to_preserve_parameters(self):
        start = self.base
        cursor = operation("MULTIEQUAL", start, start)
        step = operation("INT_ADD", cursor, node(4))
        other = operation("MULTIEQUAL", start, start)
        for a, b in ((start, operation("INT_ADD", other, node(4))),
                     (start, operation("PTRADD", cursor, node(-1), node(4))),
                     (start, operation("PTRADD", cursor, node(), node(4))),
                     (start, operation("PTRADD", cursor, node(1), node(0))),
                     (start, operation("INT_ADD", cursor, node(65537))),
                     (start, operation("INT_ADD", cursor, node(4), size=4)),
                     (step, step), (operation("INDIRECT", start, node(5)), step),
                     (operation("PTRADD", start, node(), node(4)), step)):
            cursor.getDef().getInput = (a, b).__getitem__
            self.assertEqual(self.observe(cursor)["items"], [])
        self.assertFalse(self.observations.partial)

    def test_loop_merges_allow_one_width_preserving_copy_on_the_back_edge(self):
        cursor = operation("MULTIEQUAL", self.base, self.base)
        step = operation("PTRADD", cursor, node(4), node(1))
        start = operation("COPY", operation("INT_ADD", self.base, node(3)))
        cursor.getDef().getInput = (start, operation("COPY", step)).__getitem__
        ptr = operation("PTRADD", cursor, node(-1), node(1))
        item = self.observe(ptr, size=1)["items"][0]
        self.assertEqual((item["offset"], item["scale"]), (2, 4))
        cursor.getDef().getInput = (start, operation("INDIRECT", step, node(7))).__getitem__
        self.assertEqual(len(self.observe(ptr)["items"]), 1)
        cursor.getDef().getInput = (start, operation("COPY", step, size=4)).__getitem__
        self.assertEqual(len(self.observe(ptr)["items"]), 1)
        self.assertEqual(self.observations.unresolved, 2)

    def test_after_call_keeps_only_the_operation_without_claiming_the_pointer_is_unchanged(self):
        old = operation("COPY", self.base)
        modified = operation("INDIRECT", old, node(42))
        ptr = operation("INT_ADD", modified, node(8))
        data = self.observe(ptr)
        self.assertEqual(data["items"], [])
        self.assertEqual(data["unbound"], [{"operation": "0x40:2", "reason": "indirect"}])
        self.assertEqual(self.observe(operation("MULTIEQUAL", old, node()))["unbound"][-1]["reason"], "merge")
        self.assertEqual(self.observe(node())["unbound"][-1]["reason"], "unknown")
        for _ in range(126):
            self.observe(ptr)
        self.assertTrue(self.observations.partial)
        self.assertEqual(len(self.observations.unbound), 128)
        self.assertEqual(self.observations.unresolved, 129)
