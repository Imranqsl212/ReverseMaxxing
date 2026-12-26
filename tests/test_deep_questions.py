# SPDX-License-Identifier: MIT
"""Fixed evidence fragments. No model, analysis worker or external input."""
import unittest

from test_deep_facts import Body, number, p
import test_deep_graph as fixtures
from service import deep_questions as q


class Answers(unittest.TestCase):
    def check_body(self, kind, body, **options):
        ref = dict(module="b"*64, rva="0x80", address="0x100", status="ok")
        return q.explain_body(ref, body, dict(kind=kind, **options))

    def test_input_cannot_claim_an_unrelated_return_or_rounding(self):
        body = Body((32, False), (32, True), (32, False))
        q1 = body.op("INT_SDIV", 32, p(0), number(7))
        body.op("INT_RIGHT", 32, p(1), number(4))
        body.returns(q1)
        for kind in ("return", "rounding"):
            result = self.check_body(kind, body, parameter=0)
            self.assertEqual(result["status"], "observed")
            self.assertIn("INT_SDIV", [s["opcode"] for s in result["steps"]])
            self.assertNotIn("INT_RIGHT", [s["opcode"] for s in result["steps"]])
        step, = self.check_body("rounding", body, parameter=0)["steps"]
        self.assertEqual((step["rounding"], step["constant"], step["address"], step["rva"]),
                         ("toward-zero", "0x7", "0x100", "0x80"))
        self.assertEqual(self.check_body("return", body, parameter=1)["status"], "unknown")
        self.assertEqual(self.check_body("return", body, parameter=48)["status"], "unknown")

    def test_noop_shift_or_division_does_not_become_a_loss(self):
        body = Body((32, False), (32, False))
        q1 = body.op("INT_DIV", 32, p(0), number(1))
        body.returns(body.op("INT_RIGHT", 32, q1, number(0)))
        self.assertEqual(self.check_body("rounding", body)["status"], "unknown")

    def test_field_selection_preserves_parameter_and_width(self):
        body = Body((32, False), (64, None), (64, None))
        rd = body.op("LOAD", 16, number(0), p(0, 64))
        body.field(rd, "read", offset=12)
        write = body.op("STORE", None, number(0), p(0, 64), rd)
        body.field(write, "write", offset=14)
        result = self.check_body("field", body, parameter=0, offset=12)
        self.assertEqual(result["status"], "observed")
        step, = result["steps"]
        self.assertEqual((step["role"], step["parameter"], step["offset"], step["size"]), ("read", 0, 12, 2))
        for param, offset in [(0, 2), (1, 12), (0, -12)]:
            self.assertEqual(self.check_body("field", body, parameter=param, offset=offset)["status"], "unknown")
        body["accesses"]["items"][0]["address"] = "0x999"
        self.assertEqual(self.check_body("field", body, offset=12)["status"], "unknown")

    def test_call_argument_does_not_prove_a_callee_returns_that_value(self):
        body = Body((32, False), (32, True))
        out = body.op("CALL", 32, number(24, 64), p(0))
        body.returns(out)
        self.assertEqual(self.check_body("return", body, parameter=0)["status"], "unknown")
        summary = self.check_body("return", body)
        self.assertIn("boundaries", summary["limit_keys"])
        self.assertEqual(summary["status"], "partial")

    def test_missing_evidence_and_constants(self):
        empty = Body()
        for kind in ("return", "field", "rounding"):
            self.assertEqual(self.check_body(kind, empty)["status"], "unknown")
        body = Body((32, False))
        body.returns(number(3))
        self.assertEqual(self.check_body("return", body)["status"], "observed")
        body["flow"]["partial"] = True
        self.assertNotEqual(self.check_body("return", body)["status"], "observed")


class Paths(unittest.TestCase):
    setUp = fixtures.Graph.setUp
    upload = fixtures.Graph.upload
    commit = fixtures.Graph.commit
    read = fixtures.Graph.read
    edit = fixtures.Graph.edit
    _graph = fixtures.Graph._graph

    def test_ambiguous_import_is_not_proof_of_a_chain(self):
        pid, (app, lib, other) = self._graph(duplicate=True)
        request = dict(kind="path", query="", start=dict(module=app, rva="0x1000"),
                       goal=dict(module=lib, rva="0x1000"))
        answer = self.read(q.answer, pid, request)
        self.assertEqual(answer["status"], "unknown")
        self.assertEqual(answer["links"][0]["status"], "ambiguous")
        self.assertEqual({r["module"] for r in answer["alternatives"]}, {lib, other})
        self.assertEqual(answer["steps"], [])

    def test_uncommitted_bodies_stay_unknown_and_missing_source_is_rejected(self):
        pid, (app, lib) = self._graph()
        request = dict(kind="return", query="", start=dict(module=app, rva="0x1000"))
        self.assertEqual(self.read(q.answer, pid, request)["status"], "unknown")
        with self.assertRaises(KeyError):
            self.read(q.answer, pid, dict(request, start=dict(module=lib, rva="0x8888")))
