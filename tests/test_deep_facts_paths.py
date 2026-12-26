# SPDX-License-Identifier: MIT
"""Field provenance and bounded local traces on synthetic records."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[0] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), str(HERE), *sys.path]):
    from service.deep_facts import refine, trace_value
    from test_deep_facts import Body, number, p


def tile():
    b = Body((32, False), (64, None))
    graph = b["type_info"]
    graph["variables"][1]["source"] = "imported"
    graph["types"][1].update(kind="pointer", target=2, name="Palette *")
    graph["types"].extend([
        dict(kind="struct", name="Palette", count=1, size=16,
             members=[dict(name="tones", offset=4, size=12, ref=3)]),
        dict(kind="array", name="Tone[2][3]", count=2, size=12, element_size=6, target=4),
        dict(kind="array", name="Tone[3]", count=3, size=6, element_size=2, target=5),
        dict(kind="struct", name="Tone", count=2, size=2,
             members=[dict(name="red", offset=0, size=1, ref=6), dict(name="blue", offset=1, size=1, ref=6)]),
        dict(kind="alias", name="channel", size=1, target=7),
        dict(kind="scalar", name="uchar", size=1, signed=False),
    ])
    return b


def load(b, width=1, offset=15, scale=None):
    node = b.op("LOAD", width * 8, number(0), p(0, 64))
    b.field(node, "read", width=width, offset=offset, scale=scale)
    return node


class LayoutTests(unittest.TestCase):
    def test_distinct_nested_array_and_record_steps(self):
        b = tile()
        read = load(b)
        b.returns(b.op("INT_SEXT", 32, read))
        result = refine(b)
        layout = result["fields"][0]["layout"]
        self.assertEqual(layout["status"], "exact")
        self.assertEqual(layout["source"], "imported")
        self.assertEqual([n.get("name", n.get("index")) for n in layout["path"]], ["tones", 1, 2, "blue"])
        self.assertIs(layout["signed"], False)
        self.assertIn("field-sign", [r["kind"] for r in result["conflicts"]])
        self.assertIs(result["fields"][0]["signed"], True)

    def test_dynamic_element_records_a_stride_without_an_index_bound_claim(self):
        b = tile()
        load(b, offset=5, scale=2)
        result = refine(b)["fields"][0]["layout"]
        self.assertEqual(result["status"], "indexed")
        self.assertEqual(result["reason"], "index-bounds-unproven")
        self.assertEqual(result["path"][2], {"kind": "element", "index": 0,
                                              "count": 3, "stride": 2, "dynamic": True})
        self.assertEqual(result["path"][-1]["name"], "blue")

    def test_repeated_objects_are_relative_to_a_pointer(self):
        b = tile()
        load(b, offset=31)
        result = refine(b)["fields"][0]["layout"]
        self.assertEqual(result["status"], "relative")
        self.assertEqual(result["path"][0]["index"], 1)
        self.assertIsNone(result["path"][0]["count"])

    def test_overlap_unions_and_partial_arrays_are_not_exact(self):
        for reason in ("union", "size", "gap", "cycle", "bad-index", "bit-field"):
            b = tile()
            types = b["type_info"]["types"]
            if reason == "union":
                types[5]["kind"] = "union"
                types[5]["members"][0]["offset"] = 1
            if reason == "size":
                types[3]["element_size"] = 5
            if reason == "cycle":
                types[6]["target"] = 6
            if reason == "bit-field":
                types[5]["members"][1]["bits"] = 2
            load(b, offset=1 if reason == "gap" else 15, scale=3 if reason == "bad-index" else None)
            layout = refine(b)["fields"][0]["layout"]
            self.assertIn(layout["status"], ("ambiguous", "unresolved"), reason)

    def test_an_inferred_pointer_is_not_a_declaration(self):
        b = tile()
        b["type_info"]["variables"][1]["source"] = "inferred"
        load(b)
        self.assertNotIn("layout", refine(b)["fields"][0])

    def test_usage_conflicts_keep_the_anchors(self):
        b = Body((32, False), (16, True))
        a = b.op("INT_SEXT", 32, p(0, 16))
        c = b.op("INT_ZEXT", 32, p(0, 16))
        conflict = refine(b)["conflicts"][0]
        self.assertEqual(conflict["kind"], "mixed-usage")
        self.assertEqual(conflict["index"], 0)
        self.assertEqual(conflict["operations"], [a["source"], c["source"]])


class TraceTests(unittest.TestCase):
    def test_directions_do_not_walk_sideways_to_unrelated_uses(self):
        b = Body((32, True), (32, True), (32, False))
        add = b.op("INT_ADD", 32, p(0), p(1))
        independent = b.op("INT_MULT", 32, p(1), number(6))
        quotient = b.op("INT_DIV", 32, add, number(10))
        ret = b.returns(quotient)
        trace = trace_value(b, parameter=0)
        self.assertFalse(trace["partial"])
        self.assertEqual([x["operation"] for x in trace["nodes"]],
                         ["parameter:0", add["source"], quotient["source"], ret["source"]])
        rev = trace_value(b, operation=quotient["source"], direction="backward")
        members = {x["operation"] for x in rev["nodes"]}
        self.assertNotIn(independent["source"], members)
        self.assertNotIn(ret["source"], members)
        self.assertIn("parameter:1", members)
        transform = refine(b)["transforms"][0]
        self.assertEqual(transform["operands"][0]["source"], add["source"])
        self.assertEqual(transform["consumers"][0]["target"], ret["source"])

    def test_calls_are_explicit_boundaries_in_both_directions(self):
        b = Body((32, False), (32, False))
        call = b.op("CALL", 32, {"bits": 64}, p(0), target="0x200")
        shift = b.op("INT_RIGHT", 32, call, number(2))
        forward = trace_value(b, parameter=0, direction="forward")
        self.assertEqual([n["operation"] for n in forward["nodes"]], ["parameter:0", call["source"]])
        self.assertEqual(forward["boundaries"][0]["reason"], "call")
        backward = trace_value(b, operation=shift["source"], direction="backward")
        self.assertFalse(any(n["opcode"] == "PARAMETER" for n in backward["nodes"]))

    def test_joins_keep_both_slots_and_cycles_terminate(self):
        b = Body((32, False), (32, False))
        join = b.op("MULTIEQUAL", 32, p(0), number(0))
        add = b.op("INT_ADD", 32, join, join)
        b["flow"]["operations"][0]["inputs"][1] = add
        b.returns(add)
        trace = trace_value(b, parameter=0)
        self.assertEqual(len(trace["nodes"]), 4)
        inputs = [e["input"] for e in trace["links"] if e["target"] == add["source"]]
        self.assertEqual(inputs, [0, 1])
        self.assertIn("merge", [r["reason"] for r in trace["boundaries"]])

    def test_budget_keeps_a_closed_graph_and_never_synthesizes_dangling_nodes(self):
        b = Body((32, False), (32, False))
        value = p(0)
        for _ in range(80):
            value = b.op("INT_ADD", 32, value, number(2))
        report = trace_value(b, parameter=0, limit=8)
        names = {node["operation"] for node in report["nodes"]}
        self.assertEqual(len(names), 8)
        self.assertTrue(report["partial"])
        self.assertTrue(all(edge["source"] in names and edge["target"] in names for edge in report["links"]))

    def test_invalid_queries_and_unavailable_details(self):
        b = Body((32, False), (32, False))
        for query in ({}, {"operation": "x", "parameter": 0}, {"parameter": -1},
                      {"parameter": 0, "limit": 10000}, {"parameter": 0, "direction": "other"}):
            with self.assertRaises(ValueError):
                trace_value(b, **query)
        missing = trace_value(b, operation="0x200:15")
        self.assertTrue(missing["partial"])
        self.assertEqual(missing["nodes"], [])


if __name__ == "__main__":
    unittest.main()
