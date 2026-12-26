# SPDX-License-Identifier: MIT
"""Cross-build evidence tests use only inert geometry operations."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), str(HERE), *sys.path]):
    from service.deep_compare import compare
    from service.deep_facts import refine
    from test_deep_facts import Body, number, p


def size(*, version="a", bias=0, divisor=8, shift=None, name="pixel_width", signed=False,
         position="0x80", branch=False):
    body = Body((32, signed), (32, signed))
    body.update(name=name, rva=position, module_sha256=version*64, status="ok")
    value = p(0)
    if branch:
        cmp = body.op("INT_LESS", 8, value, number(36))
        body.op("CBRANCH", None, {"bits": 64}, cmp)
    if bias:
        value = body.op("INT_ADD", 32, value, number(bias))
    if shift is not None:
        q = body.op("INT_SRIGHT" if signed else "INT_RIGHT", 32, value, number(shift))
    else:
        q = body.op("INT_SDIV" if signed else "INT_DIV", 32, value, number(divisor))
    body.returns(q)
    body["facts"] = refine(body)
    return body


def replay(a, b, difference=True):
    def side(body, value):
        return dict(sha256=body["module_sha256"], rva=body["rva"],
                    cases=[dict(input=["7"], output=[str(value)]),
                           dict(input=["16"], output=["2"])])
    return dict(version=1, suite="image.width-v1", before=side(a, 0), after=side(b, int(difference)))


class CrossBuild(unittest.TestCase):
    def test_different_locations_and_operation_ids_do_not_imply_different_results(self):
        a = size()
        b = size(version="b", position="0x90", name="_pixel_width")
        b["address"] = "0x504"
        for i, op in enumerate(b["high_operations"]):
            new = hex(0x504 + i*4)
            key = f"{new}:{i+20}"
            old = op["id"]
            op.update(address=new, id=key)
            b["instructions"][i]["address"] = b["line_map"][i]["address"] = new
            b["flow"]["operations"][i]["id"] = key
            for row in b["flow"]["operations"]:
                for arg in row["inputs"]:
                    if arg.get("source") == old:
                        arg["source"] = key
        b["facts"] = refine(b)
        b["pseudocode"] = "intentional display-only spelling change"
        frozen = deepcopy([a, b])
        result = compare(a, b)
        self.assertEqual(result["status"], "stable")
        self.assertEqual(result["correspondence"], "plausible")
        self.assertEqual(result["differences"], [])
        self.assertEqual([a, b], frozen)

    def test_constants_and_control_differences_do_not_prove_change(self):
        a, b = size(), size(version="b", bias=1, branch=True)
        result = compare(a, b)
        self.assertEqual(result["status"], "review")
        self.assertIn("branches", [d["kind"] for d in result["differences"]])
        returns = next(d for d in result["differences"] if d["kind"] == "returns")
        self.assertTrue(returns["after"][0]["operation"])
        self.assertIn("output", result["suggestion"].lower())

    def test_unsigned_power_of_two_step_is_normalized_with_scope(self):
        a = size()
        b = size(version="b", shift=3)
        result = compare(a, b)
        self.assertEqual(result["status"], "stable")
        self.assertIn("unsigned-scale", result["evidence_keys"])
        self.assertIn("finite-scope", result["limit_keys"])
        signed = compare(size(signed=True), size(version="b", signed=True, shift=3))
        self.assertEqual(signed["status"], "review")

    def test_same_symbol_or_identical_engine_guess_is_not_enough(self):
        a = size()
        b = size(version="b")
        b.update(flow=None, high_operations=[], instructions=[])
        b["facts"] = a["facts"]
        self.assertEqual(compare(a, b)["status"], "unknown")
        a["name"] = "FUN_00000100"
        self.assertEqual(compare(a, size(version="b", name="FUN_00010110"))["status"], "unknown")

    def test_inlining_splits_and_ambiguity_block_correspondence(self):
        for relation in ("inlined", "split", "merged", "ambiguous"):
            b = size(version="b")
            b.update(correspondence={"relationship": relation})
            report = compare(size(), b, replay=replay(size(), b))
            self.assertEqual(report["status"], "unknown", relation)
        b = size(version="b")
        b["correspondence"] = {"alternatives": 2}
        self.assertEqual(compare(size(), b)["correspondence"], "ambiguous")

    def test_pairwise_replay_reports_only_observed_output_difference(self):
        a, b = size(), size(version="b", bias=1)
        records = replay(a, b)
        records["after"]["cases"].reverse()
        result = compare(a, b, replay=records)
        self.assertEqual(result["status"], "changed")
        self.assertEqual(result["replay"]["pairs"], 2)
        self.assertEqual(result["replay"]["different"], 1)
        self.assertEqual(result["replay"]["examples"], [{"input": ["7"], "before": ["0"], "after": ["1"]}])

    def test_equal_finite_tests_can_leave_a_structural_difference_for_review(self):
        a, b = size(), size(version="b", divisor=9)
        records = replay(a, b, difference=False)
        report = compare(a, b, replay=records)
        self.assertEqual(report["status"], "review")
        self.assertEqual(report["replay"]["different"], 0)

    def test_body_content_cannot_supply_replay_and_unbound_records_are_rejected(self):
        a, b = size(), size(version="b", bias=1)
        records = replay(a, b)
        b["observations"] = b["replay"] = records
        self.assertEqual(compare(a, b)["status"], "review")
        for issue in ("sha256", "rva", "inputs", "duplicate", "extra", "number", "float", "zero"):
            bad = deepcopy(records)
            right = bad["after"]
            if issue in ("sha256", "rva"):
                right[issue] = a["module_sha256"] if issue == "sha256" else "0x89"
            elif issue == "inputs":
                right["cases"].pop()
            elif issue == "duplicate":
                right["cases"].append(right["cases"][0])
            elif issue == "extra":
                right["comment"] = "not part of the strict schema"
            else:
                right["cases"][0]["output"] = [{"number": "18446744073709551616",
                                              "float": 1.0, "zero": "-0"}[issue]]
            result = compare(a, b, replay=bad)
            self.assertEqual(result["status"], "review", issue)
            self.assertEqual(result["replay"]["status"], "rejected", issue)

    def test_support_stays_separate_and_is_not_a_vote(self):
        a, b, control = size(), size(version="b", bias=1), size(version="c", shift=3)
        primary = compare(a, b)
        result = compare(a, b, support=control)
        self.assertEqual(primary["status"], result["status"])
        self.assertEqual(primary["differences"], result["differences"])
        self.assertEqual(result["support"]["status"], "stable")
        self.assertIn("correlated-engine", result["limit_keys"])
        self.assertEqual(compare(a, b, support=a)["support"]["status"], "unknown")

    def test_width_only_and_empty_bodies_remain_unknown(self):
        for missing in (None, {}, {"status": "error"}, {"status": "partial"}):
            self.assertEqual(compare(missing, size())["status"], "unknown")
        empty = Body((32, False), (32, False))
        empty.update(status="ok", name="pixel_width")
        self.assertEqual(compare(size(), empty)["status"], "unknown")

    def test_store_order_survives_equal_multisets(self):
        def writes(order):
            b = Body((32, False), (64, None))
            b.update(name="write_width", status="ok")
            for n in order:
                op = b.op("STORE", None, number(0), p(0, 64), number(n))
                b.field(op, "write", width=4, offset=0)
            b["facts"] = refine(b)
            return b

        result = compare(writes([3, 4]), writes([4, 3]))
        self.assertEqual(result["status"], "review")
        self.assertIn("effects", [d["kind"] for d in result["differences"]])

    def test_branch_outcomes_keep_their_direction(self):
        def branches(values):
            b = Body((32, False), (32, False))
            b.update(name="fit", status="ok")
            condition = b.op("INT_LESS", 8, p(0), number(20))
            b.op("CBRANCH", None, {"bits": 64}, condition)
            b["cfg"] = {"edges": []}
            for i, label in enumerate(("true", "false")):
                b.returns(number(values[i]))
                b["high_operations"][-1]["block"] = str(i+1)
                b["cfg"]["edges"].append(dict(source="0", target=str(i+1), label=label))
            b["facts"] = refine(b)
            return b

        left, right = branches([1, 0]), branches([0, 1])
        result = compare(left, right)
        self.assertEqual(result["status"], "review")
        self.assertIn("branch-results", [d["kind"] for d in result["differences"]])
        del right["cfg"]
        self.assertEqual(compare(left, right)["status"], "review")
        del left["cfg"]
        self.assertNotEqual(compare(left, right)["status"], "stable")

    def test_matched_neighbor_is_separate_from_a_shared_generated_name(self):
        left = size(name="FUN_100")
        right = size(name="FUN_200", version="b")
        self.assertEqual(compare(left, right)["status"], "unknown")
        for b in (left, right):
            b["correspondence"] = {"callers": ["known-layout-operation"]}
        result = compare(left, right)
        self.assertEqual(result["status"], "stable")
        self.assertIn("caller-context", result["evidence_keys"])

    def test_extra_input_must_be_a_distinct_build(self):
        first, second = size(), size(version="b", bias=1)
        alias = size(position="0x1234")
        report = compare(first, second, support=alias)
        self.assertEqual(report["support"]["status"], "unknown")
        self.assertIn("support-identity", report["limit_keys"])

    def test_repeated_output_disagreement_for_one_image_needs_review(self):
        a, b = size(), size()
        report = compare(a, b, replay=replay(a, b))
        self.assertEqual(report["status"], "review")
        self.assertIn("same-image", report["limit_keys"])

    def test_finite_output_and_cycles(self):
        a = size()
        b = size(version="b")
        for body in (a, b):
            for i in range(128):
                read = body.op("LOAD", 16, number(0), p(0))
                body.field(read, "read", offset=i*2)
            join = body.op("MULTIEQUAL", 32, p(0), number(2))
            body["flow"]["operations"][-1]["inputs"][1] = join
            body.returns(join)
            body["facts"] = refine(body)
        result = compare(a, b)
        self.assertNotEqual(result["status"], "changed")
        self.assertLess(len(json.dumps(result)), 65536)


if __name__ == "__main__":
    unittest.main()
