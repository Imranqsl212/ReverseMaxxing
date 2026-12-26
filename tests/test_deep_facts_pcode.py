# SPDX-License-Identifier: MIT
"""The live adapter can be tested with inert HighFunction stand-ins."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service import deep_facts_pcode as adapter


def location(offset, memory=True):
    return SimpleNamespace(isMemoryAddress=lambda: memory, getOffset=lambda: offset)


def node(size, *, constant=None, param=None, symbol="100", definition=None,
         uid=1, target=None):
    sym = SimpleNamespace(isParameter=lambda: param is not None, getId=lambda: symbol,
                          getCategoryIndex=lambda: param, getSize=lambda: size)
    return SimpleNamespace(getSize=lambda: size, isConstant=lambda: constant is not None,
                           getOffset=lambda: constant, isInput=lambda: param is not None,
                           getHigh=lambda: SimpleNamespace(getSymbol=lambda: sym),
                           getUniqueId=lambda: uid, getDef=lambda: definition,
                           getAddress=lambda: target)


def operation(kind, *inputs, offset=64, seq=1, output=None):
    address = location(offset)
    return SimpleNamespace(getMnemonic=lambda: kind, getNumInputs=lambda: len(inputs),
                           getInput=inputs.__getitem__, getOutput=lambda: output,
                           getSeqnum=lambda: SimpleNamespace(
                               getTime=lambda: seq, getTarget=lambda: address))


class FlowAdapter(unittest.TestCase):
    def setUp(self):
        self.parameters = [{"index": 0, "size": 4, "symbol_id": "100"}]

    def read(self, *ops):
        high = SimpleNamespace(getPcodeOps=lambda: iter(ops))
        return adapter.describe_flow(high, self.parameters, {"0x40", "0x44"})

    def test_exact_scalar_source_and_unsigned_constant(self):
        add = operation("INT_ADD", node(4, param=0), node(4, constant=-1), output=node(4))
        widen = operation("INT_ZEXT", node(4, definition=add), offset=68, seq=2)
        flow = self.read(add, widen)
        self.assertFalse(flow["partial"])
        self.assertEqual(flow["operations"], [
            {"id": "0x40:1", "inputs": [{"bits": 32, "parameter": 0},
                                        {"bits": 32, "raw": "0xffffffff"}]},
            {"id": "0x44:2", "inputs": [{"bits": 32, "source": "0x40:1"}]},
        ])

    def test_exact_inputs_only_and_no_register_name_aliasing(self):
        add = operation("INT_ADD", node(4, param=0), node(4, constant=-1), output=node(4))
        wrong = [node(4, definition=add, uid=9), node(8, definition=add),
                 node(4, param=0, symbol="99"), node(4, param=3), node(8, param=0)]
        for n in wrong:
            op = operation("COPY", n, seq=2)
            self.assertEqual(self.read(add, op)["operations"][-1]["inputs"], [{"bits": 8*n.getSize()}])
        self.parameters.append({"index": 1, "size": 4, "symbol_id": "100"})
        self.assertNotIn("parameter", self.read(add)["operations"][0]["inputs"][0])

    def test_direct_and_indirect_targets_are_distinct(self):
        target = node(8, target=location(0x44))
        direct = operation("CALL", target, node(8, constant=-1))
        indirect = operation("CALLIND", target, node(4, param=0), seq=2)
        a, b = self.read(direct, indirect)["operations"]
        self.assertEqual(a["target"], "0x44")
        self.assertNotIn("target", b)
        self.assertEqual(a["inputs"][1]["raw"], "0xffffffffffffffff")

    def test_optional_adapter_preserves_initial_observations(self):
        valid = operation("COPY", node(8, constant=3))
        missing = operation("COPY", node(8, constant=4), offset=72)
        over = operation("CALL", *([node(8, constant=4)] * 65), seq=3)
        flow = self.read(valid, object(), missing, over)
        self.assertTrue(flow["partial"])
        self.assertEqual([op["id"] for op in flow["operations"]], ["0x40:1"])
        self.assertTrue(adapter.describe_flow(None, self.parameters, set())["partial"])

    def test_output_size_and_visits_are_bounded(self):
        ops = (operation("CALL", *([node(8, constant=-1)] * 28), seq=n)
               for n in range(5000))
        high = SimpleNamespace(getPcodeOps=lambda: ops)
        flow = adapter.describe_flow(high, self.parameters, {"0x40"})
        self.assertTrue(flow["partial"])
        self.assertLessEqual(len(json.dumps(flow).encode()), 192 * 1024)
        self.assertLessEqual(len(flow["operations"]), 1024)
        self.assertGreater(len(flow["operations"]), 0)


if __name__ == "__main__":
    unittest.main()
