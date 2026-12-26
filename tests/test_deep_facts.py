# SPDX-License-Identifier: MIT
"""Use inert body records to verify that evidence survives conflicting uses."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service.deep_facts import compare_call, refine


def p(index, bits=32):
    return {"parameter": index, "bits": bits}


def number(value, bits=32):
    return {"raw": hex(value % (1 << bits)), "bits": bits}


class Body(dict):
    """Positions are the return followed by parameters in signature order."""
    def __init__(self, *shapes):
        super().__init__(address="0x100", parameters=[], high_operations=[], instructions=[],
                         type_info=dict(variables=[], types=[], partial=False), line_map=[],
                         accesses=dict(items=[], unresolved=0, partial=False),
                         flow=dict(version=1, operations=[], partial=False))
        for i, (bits, sign) in enumerate(shapes):
            name = f"v{i}"
            self["type_info"]["variables"].append(dict(role="parameter" if i else "return",
                                                        ref=i, source="inferred", name=name))
            self["type_info"]["types"].append(dict(kind="scalar", name="value", signed=sign, size=bits//8))
            if i:
                self["parameters"].append(dict(index=i-1, symbol_id=str(i), size=bits//8, name=name))

    def op(self, opcode, bits, *inputs, target=None):
        n = len(self["high_operations"])
        address = hex(256 + n * 4)
        key = f"{address}:{n}"
        self["high_operations"].append(dict(id=key, address=address, opcode=opcode,
                                              block="0", width=bits))
        self["instructions"].append(dict(address=address))
        self["line_map"].append({"line": n+1, "address": address})
        row = dict(id=key, inputs=list(inputs))
        if target:
            row["target"] = target
        self["flow"]["operations"].append(row)
        return {"source": key, "bits": bits}

    def returns(self, arg):
        return self.op("RETURN", None, {"bits": 64}, arg)

    def field(self, node, kind, width=2, offset=8, scale=None):
        key = node["source"]
        self["accesses"]["items"].append(dict(parameter=0, offset=offset, scale=scale,
                                               size=width, operation=key, address=key.split(":")[0], kind=kind))


class FunctionFacts(unittest.TestCase):
    def test_signed_division_is_anchored_to_input_and_result(self):
        b = Body((32, False), (32, False))
        q = b.op("INT_SDIV", 32, p(0), number(10))
        b.returns(q)
        original = deepcopy(b)
        result = refine(b)
        self.assertEqual(b, original)
        self.assertFalse(result["partial"])
        returned, parameter = result["values"]
        self.assertFalse(parameter["baseline"]["signed"])
        self.assertTrue(parameter["inferred"]["signed"])
        self.assertTrue(returned["inferred"]["signed"])
        self.assertEqual(parameter["status"], "observed")
        site = parameter["sites"][0]
        self.assertEqual((site["address"], site["operation"], site["lines"]), ("0x100", q["source"], [1]))
        self.assertEqual(result["transforms"][0]["rounding"], "toward-zero")
        self.assertEqual(result["transforms"][0]["range"], ["-214748364", "214748364"])
        off = refine(b, enabled=False)
        self.assertFalse(off["enabled"])
        self.assertEqual(off["values"][1]["baseline"], parameter["baseline"])
        self.assertIsNone(off["values"][1]["inferred"]["signed"])
        self.assertFalse(off["transforms"])

    def test_opposite_extensions_remain_distinct(self):
        b = Body((32, True), (16, False))
        b.op("INT_ZEXT", 32, p(0, 16))
        b.op("INT_SEXT", 32, p(0, 16))
        report = refine(b)
        parameter = report["values"][1]
        self.assertEqual(parameter["status"], "mixed")
        self.assertIsNone(parameter["inferred"]["signed"])
        self.assertEqual([s["signed"] for s in parameter["sites"]], [False, True])
        self.assertEqual([s["range"] for s in report["transforms"]],
                         [["0", "65535"], ["-32768", "32767"]])
        self.assertEqual(parameter["baseline"]["bits"], 16)

    def test_shift_distance_has_no_signedness_from_the_shift(self):
        b = Body((64, True), (64, True), (8, False))
        b.returns(b.op("INT_RIGHT", 64, p(0, 64), p(1, 8)))
        returned, value, shift = refine(b)["values"]
        self.assertIs(value["inferred"]["signed"], False)
        self.assertIs(returned["inferred"]["signed"], False)
        self.assertIsNone(shift["inferred"]["signed"])

    def test_truncation_is_a_boundary(self):
        b = Body((64, False), (64, True))
        low = b.op("SUBPIECE", 32, p(0, 64), number(0))
        b.returns(b.op("INT_ZEXT", 64, low))
        result = refine(b)
        source = result["values"][1]
        self.assertIsNone(source["inferred"]["signed"])
        self.assertEqual(result["transforms"][0]["effect"], "truncate")
        self.assertEqual(result["transforms"][0]["output_bits"], 32)
        self.assertEqual(result["transforms"][1]["range"], ["0", "4294967295"])

    def test_sum_and_its_inputs_have_different_evidence_statuses(self):
        b = Body((32, True), (32, True), (32, True))
        total = b.op("INT_ADD", 32, p(0), p(1))
        cast = b.op("CAST", 32, total)
        b.op("INT_LESS", 8, cast, number(9))
        a = b.op("INT_MULT", 32, p(0), number(3))
        c = b.op("INT_MULT", 32, p(1), number(5))
        b.returns(b.op("INT_ADD", 32, a, c))
        returned, x, y = refine(b)["values"]
        for row in (x, y, returned):
            self.assertEqual(row["status"], "candidate")
            self.assertIs(row["inferred"]["signed"], False)
        self.assertTrue(any(site["relation"] == "derived" and total["source"] in site["via"]
                            for site in x["sites"]))

    def test_plain_arithmetic_and_pseudocode_spelling_do_not_create_signs(self):
        b = Body((64, True), (64, True))
        b.returns(b.op("INT_ADD", 64, p(0, 64), number(17, 64)))
        b.update(name="unsigned_sum", pseudocode="uint f(uint quantity) { return quantity + 17U; }")
        self.assertTrue(all(v["inferred"]["signed"] is None for v in refine(b)["values"]))

    def test_mixed_arithmetic_context_cannot_promote_a_signed_parameter(self):
        b = Body((32, True), (32, True))
        b.op("INT_SLESS", 8, p(0), number(0))
        delta = b.op("INT_SUB", 32, p(0), number(1))
        b.returns(b.op("INT_DIV", 32, delta, number(8)))
        value = refine(b)["values"][1]
        self.assertEqual(value["status"], "mixed")
        self.assertIsNone(value["inferred"]["signed"])

    def test_declarations_are_preserved_even_when_observed_uses_disagree(self):
        for source, origin in (("user", "manual"), ("imported", "imported")):
            b = Body((32, True), (32, True))
            b["type_info"]["variables"][1]["source"] = source
            b.op("INT_LESS", 8, p(0), number(50))
            v = refine(b)["values"][1]
            self.assertEqual((v["status"], v["source"]), ("declared", origin))
            self.assertIs(v["baseline"]["signed"], True)
            self.assertIs(v["sites"][0]["signed"], False)
            self.assertIs(v["inferred"]["signed"], None)

    def test_same_width_cast_is_an_explicit_boundary(self):
        b = Body((32, True), (32, True))
        cast = b.op("CAST", 32, p(0))
        b.op("INT_LESS", 8, cast, number(5))
        value = refine(b)["values"][1]
        self.assertEqual(value["sites"][0]["relation"], "cast")
        self.assertIsNone(value["inferred"]["signed"])

    def test_field_location_width_and_usage_do_not_invent_a_record_type(self):
        b = Body((32, False), (64, True))
        read = b.op("LOAD", 16, number(0), p(0, 64))
        b.field(read, "read", scale=4)
        b.returns(b.op("INT_ZEXT", 32, read))
        write = b.op("STORE", None, number(0), p(0, 64), number(1, 16))
        b.field(write, "write", scale=4)
        report = refine(b)
        value = report["values"][1]
        self.assertEqual(value["inferred"]["kind"], "address")
        self.assertIsNone(value["inferred"]["signed"])
        reader, writer = report["fields"]
        self.assertEqual((reader["offset"], reader["size"], reader["scale"]), (8, 2, 4))
        self.assertIs(reader["signed"], False)
        self.assertIsNone(writer["signed"])
        self.assertFalse(reader["overlap"])
        self.assertEqual(reader["kind"], "read")
        self.assertEqual(writer["kind"], "write")

    def test_overlapping_accesses_and_dynamic_offsets_remain_ambiguous(self):
        b = Body((32, False), (64, True))
        for width, offset, stride in ((4, 0, None), (2, 2, None), (2, 2, 4)):
            read = b.op("LOAD", width * 8, number(0), p(0, 64))
            b.field(read, "read", width=width, offset=offset, scale=stride)
        result = refine(b)
        self.assertEqual([row["overlap"] for row in result["fields"]], [True, True, False])

    def test_malformed_sources_and_duplicate_ids_cannot_transfer_properties(self):
        for issue in ("duplicate", "location", "size", "edge"):
            b = Body((32, True), (32, True))
            copy = b.op("COPY", 32, p(0))
            b.op("INT_DIV", 32, copy, number(7))
            if issue == "duplicate":
                b["high_operations"].append(deepcopy(b["high_operations"][0]))
            elif issue == "location":
                b["instructions"].pop(0)
            elif issue == "size":
                b["parameters"][0]["size"] = 8
            elif issue == "edge":
                b["flow"]["operations"][0]["inputs"][0] = copy
            report = refine(b)
            self.assertTrue(report["partial"], issue)
            self.assertIsNone(report["values"][1]["inferred"]["signed"])

    def test_saved_duplicate_parameter_symbol_cannot_transfer_a_field_or_signedness(self):
        b = Body((32, False), (32, False), (32, False))
        b.op("INT_SDIV", 32, p(0), number(7))
        read = b.op("LOAD", 16, number(1), p(0))
        b.field(read, "read")
        self.assertTrue(refine(b)["fields"])
        b["parameters"][1]["symbol_id"] = b["parameters"][0]["symbol_id"]
        report = refine(b)
        self.assertTrue(report["partial"])
        self.assertEqual(report["fields"], [])
        self.assertIsNone(report["values"][1]["inferred"]["signed"])

    def test_old_direct_evidence_remains_visible_without_claiming_complete_flow(self):
        b = Body((32, True), (32, True))
        op = b.op("INT_DIV", 32, p(0), number(11))
        b["integer_uses"] = {"items": [{"operation": op["source"], "inputs": [p(0), number(11)]}]}
        del b["flow"]
        report = refine(b)
        self.assertTrue(report["partial"])
        self.assertEqual(report["values"][1]["sites"][0]["opcode"], "INT_DIV")

    def test_verified_call_site_only_compares_local_uses(self):
        a = Body((32, True), (32, True))
        a.op("INT_SLESS", 8, p(0), number(0))
        call = a.op("CALL", 32, {"bits": 64}, p(0), target="0x200")
        a.returns(a.op("INT_RIGHT", 32, call, number(1)))
        b = Body((32, False), (32, False))
        b.returns(b.op("INT_DIV", 32, p(0), number(2)))
        x, y = refine(a), refine(b)
        originals = deepcopy([x, y])
        report = compare_call(x, y, call["source"])
        self.assertEqual(report["arguments"][0]["status"], "different")
        self.assertEqual(report["return"]["status"], "consistent")
        self.assertEqual(compare_call(x, y, "0xdead")["status"], "unknown")
        self.assertEqual([x, y], originals)

    def test_large_or_incomplete_body_has_a_bounded_output(self):
        b = Body((32, True), (32, True))
        for i in range(2048):
            b.op("INT_DIV", 32, p(0), number(i+1))
        r = refine(b)
        self.assertTrue(r["partial"])
        self.assertLess(len(json.dumps(r)), 256 * 1024)
        self.assertTrue(refine({"status": "error"})["partial"])


if __name__ == "__main__":
    unittest.main()
