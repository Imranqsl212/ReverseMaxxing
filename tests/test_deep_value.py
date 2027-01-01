# SPDX-License-Identifier: MIT
"""Recorded integer flow and hypothetical inputs, with no executable input."""
from copy import deepcopy
from pathlib import Path
import random
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
with patch.object(sys, "path", [str(HERE), str(HERE.parent / "port/independent"), *sys.path]):
    from service.deep_value import preview, _calculate
    from test_deep_facts import Body, number, p


class ValuePreview(unittest.TestCase):
    def test_trace_formats_exact_64_bit_values_and_preserves_anchors(self):
        body = Body((64, False), (64, False))
        product = body.op("INT_MULT", 64, p(0, 64), number(3, 64))
        result = body.op("INT_ADD", 64, product, number(2, 64))
        original = deepcopy(body)
        report = preview(body, operation=result["source"], inputs={"0": "0xffffffffffffffff"})
        self.assertEqual(body, original)
        self.assertFalse(report["partial"])
        self.assertEqual(report["value"], dict(bits=64, decimal=str((1 << 64)-1), signed="-1",
                         hex="0xffffffffffffffff", binary="0b" + "1"*64))
        self.assertEqual([s["operation"] for s in report["steps"]], [product["source"], result["source"]])
        self.assertEqual(report["steps"][1]["lines"], [2])

    def test_signed_extension_division_and_shift(self):
        body = Body((32, True), (8, True))
        extended = body.op("INT_SEXT", 32, p(0, 8))
        divided = body.op("INT_SDIV", 32, extended, number(3))
        shifted = body.op("INT_SRIGHT", 32, divided, number(1))
        report = preview(body, operation=shifted["source"], inputs={"0": "-7"})
        self.assertEqual(report["value"]["signed"], "-1")
        self.assertEqual(report["steps"][0]["value"]["hex"], "0xfffffff9")
        self.assertEqual(report["steps"][1]["value"]["signed"], "-2")
        self.assertEqual(_calculate("INT_SLESS", 8, [(255, 8), (1, 8)]), 1)
        self.assertEqual(_calculate("INT_LESS", 8, [(255, 8), (1, 8)]), 0)

    def test_unknown_boundaries_and_missing_values_are_explicit(self):
        for opcode in ("CALL", "CALLIND", "LOAD", "MULTIEQUAL", "INDIRECT"):
            body = Body((32, False), (32, False))
            node = body.op(opcode, 32, p(0))
            report = preview(body, operation=node["source"], inputs={"0": "1"})
            self.assertIsNone(report["value"])
            self.assertIn("boundary-" + opcode.lower(), report["reasons"])
        body = Body((32, False), (32, False))
        node = body.op("INT_DIV", 32, p(0), number(0))
        self.assertIn("input-required", preview(body, operation=node["source"])["reasons"])
        self.assertIn("undefined-division", preview(body, operation=node["source"], inputs={"0": "1"})["reasons"])

    def test_reject_invalid_inputs_and_do_not_follow_cycles(self):
        body = Body((32, False), (32, False))
        node = body.op("INT_ADD", 32, p(0), number(1))
        for inputs in ({"0": "4294967296"}, {"0": "-2147483649"}, {"0": "1.5"},
                       {"0": "0x"}, {"1": "2"}, {"00": "2"}, {"0": 1}, {"0": "1e2"}):
            with self.subTest(inputs=inputs), self.assertRaises(ValueError):
                preview(body, operation=node["source"], inputs=inputs)
        for args in ({}, {"parameter": 0, "operation": node["source"]}, {"parameter": -1},
                     {"operation": "../file"}):
            with self.assertRaises(ValueError):
                preview(body, **args)
        body["flow"]["operations"][0]["inputs"][0] = node
        report = preview(body, operation=node["source"])
        self.assertIsNone(report["value"])
        self.assertIn("cycle", report["reasons"])

    def test_random_unsigned_operations_match_independent_bitvector_oracle(self):
        rng = random.Random(24)
        for bits in (8, 16, 32, 64):
            mask = (1 << bits) - 1
            for _ in range(100):
                a, b = rng.getrandbits(bits), rng.getrandbits(bits) or 1
                expected = {"INT_ADD": a+b, "INT_SUB": a-b, "INT_MULT": a*b,
                            "INT_AND": a & b, "INT_OR": a | b, "INT_XOR": a ^ b,
                            "INT_DIV": a//b, "INT_REM": a % b,
                            "INT_RIGHT": a >> min(b, bits), "INT_LEFT": a << min(b, bits)}
                for code, value in expected.items():
                    self.assertEqual(_calculate(code, bits, [(a, bits), (b, bits)]), value & mask)

    def test_invalid_and_legacy_flows_never_invent_a_result(self):
        body = Body((32, False), (32, False))
        node = body.op("INT_ADD", 32, p(0), number(1))
        body["flow"]["operations"][0]["inputs"][1] = dict(bits=32, raw="0x100000000")
        report = preview(body, operation=node["source"], inputs={"0": "1"})
        self.assertIsNone(report["value"])
        self.assertIn("operands-unverified", report["reasons"])
        del body["flow"]
        report = preview(body, operation=node["source"], inputs={"0": "1"})
        self.assertIsNone(report["value"])
        self.assertIn("operand-flow-unavailable", report["reasons"])

    def test_parameter_input_bases_are_exact(self):
        body = Body((8, False), (8, False))
        for text in ("255", "0xff", "0b11111111", "-1"):
            self.assertEqual(preview(body, parameter=0, inputs={"0": text})["value"]["decimal"], "255")
        self.assertIsNone(preview(body, parameter=0)["value"])


if __name__ == "__main__":
    unittest.main()
