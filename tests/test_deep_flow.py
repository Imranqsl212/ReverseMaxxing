# SPDX-License-Identifier: MIT
"""A modeled call and an instruction in the listing are distinct observations."""
import json
from types import SimpleNamespace as Record
import unittest

import test_deep_engine as worker
import test_deep_store as fixture
from service import deep_graph as graph, deep_questions as questions


def instruction(mnemonic="JMP", original="jump", override="CALL_RETURN", computed=False):
    addr = worker.Address(0x1004)
    flow = Record(isCall=lambda: True, isComputed=lambda: computed, isJump=lambda: False)
    prototype = Record(isCall=lambda: original == "call", isJump=lambda: original == "jump")
    ref = Record(isExternalReference=lambda: False, getReferenceType=lambda: flow,
                 getToAddress=lambda: worker.Address(0x1010))
    return Record(getFlowType=lambda: flow, getAddress=lambda: addr, getReferencesFrom=lambda: [ref],
                  getFlowOverride=lambda: Record(name=lambda: override), getMnemonicString=lambda: mnemonic,
                  getInstructionContext=lambda: addr, getPrototype=lambda: Record(getFlowType=lambda ctx: prototype))


class ReaderFlow(unittest.IsolatedAsyncioTestCase):
    setUp = worker.DeepEngine.setUp
    unload = staticmethod(worker.DeepEngine.unload)
    reader = worker.DeepEngine.reader

    def call(self, ins):
        _, view = self.reader(5, base=0x1000)
        view.program.getFunctionAt = worker.Function
        row, = view._calls(worker.Address(0x1000), ins)
        return row

    def test_jump_with_call_flow_keeps_the_listing_and_target(self):
        row = self.call(instruction())
        self.assertEqual((row["origin"], row["kind"], row["target"]), ("Ghidra call flow", "direct", "0x10"))
        self.assertEqual((row["instruction_mnemonic"], row["flow_override"], row["default_flow"]),
                         ("JMP", "CALL_RETURN", "jump"))

    def test_computed_jump_and_non_x86_call(self):
        jump = self.call(instruction("BR", "jump", "CALL", computed=True))
        self.assertEqual((jump["kind"], jump["default_flow"], jump["instruction_mnemonic"]),
                         ("indirect", "jump", "BR"))
        native = self.call(instruction("BL", "call", "NONE"))
        self.assertEqual((native["default_flow"], native["flow_override"], native["instruction_mnemonic"]),
                         ("call", "NONE", "BL"))

    def test_missing_source_does_not_discard_or_strengthen_a_flow(self):
        ins = instruction()
        del ins.getPrototype
        row = self.call(ins)
        self.assertEqual((row["target"], row["instruction_mnemonic"], row["default_flow"]), ("0x10", "JMP", None))
        ins = instruction("CALL", "call", "NONE")
        del ins.getMnemonicString, ins.getFlowOverride
        row = self.call(ins)
        self.assertEqual((row["target"], row["instruction_mnemonic"], row["flow_override"]), ("0x10", None, None))

    def test_non_call_does_not_acquire_a_link_from_its_mnemonic(self):
        _, view = self.reader(1, base=0x1000)
        ins = instruction("CALL")
        ins.getFlowType = lambda: Record(isCall=lambda: False)
        self.assertEqual(view._calls(worker.Address(0x1000), ins), [])

    def test_missing_target_and_unprintable_listing_retain_only_available_evidence(self):
        for name in ("", "X" * 97, "name\nother"):
            ins = instruction(name, "call", "NONE")
            ins.getReferencesFrom = lambda: []
            row = self.call(ins)
            self.assertEqual((row["kind"], row["target"], row["instruction_mnemonic"]), ("unknown", None, None))
            self.assertEqual((row["flow_override"], row["default_flow"]), ("NONE", "call"))


class SavedFlow(unittest.TestCase):
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    read = fixture.StoreCase.read

    def project(self, observations):
        pid = self.upload()
        mid = self.commit(pid, "open", fixture.response())["mid"]
        self.commit(pid, "functions", fixture.response([fixture.function(0), fixture.function(1, "CALL")]))
        rows = [dict({"source": "0x0", "target": "0x10", "site": hex(i), "kind": "direct",
                      "origin": "Ghidra call flow", "symbol": "CALL"}, **entry)
                for i, entry in enumerate(observations)]
        self.commit(pid, "edges", fixture.response(rows))
        graph.link_page(self.store, pid, 0)
        self.store = fixture.ds.DeepStore(self.home, "sample-1")
        return pid, mid, rows

    def test_existing_project_projects_flow_without_rewriting_the_raw_receipt(self):
        pid, mid, original = self.project([dict(origin="Ghidra call instruction")])
        edge, = self.read(graph.edges, pid, mid, "0x0")["items"]
        self.assertEqual(edge["origin"], "Ghidra call flow")
        self.assertEqual(edge["recorded_origin"], "Ghidra call instruction")
        self.assertEqual(edge["transfer"], "flow")
        for key in ("instruction_mnemonic", "flow_override", "default_flow"):
            self.assertIsNone(edge[key])
        self.assertEqual(edge["status"], "linked")
        self.assertEqual(edge["reason"], "Static link in this module.")
        self.assertEqual(self.read(graph.single, pid, edge["id"]), edge)
        self.assertEqual(self.read(graph.edges, pid, mid, "0x10", "in")["items"], [edge])
        with self.store.db() as db:
            raw = [json.loads(row[0]) for row in db.execute("SELECT raw FROM edges WHERE mid=?", (mid,))]
        self.assertEqual(raw, original)

    def test_classification_uses_the_default_flow_not_a_name_or_destination(self):
        variants = [
            dict(instruction_mnemonic="B", flow_override="CALL", default_flow="jump"),
            dict(instruction_mnemonic="CALL", flow_override="NONE", default_flow="call"),
            dict(instruction_mnemonic="CALL", flow_override="CALL_RETURN", default_flow="call"),
            dict(instruction_mnemonic="CALL", default_flow=None),
            dict(default_flow="call", flow_override="NONE"),
            dict(origin="Ghidra thunk"),
            dict(origin="Ghidra computed call candidate"),
            dict(origin="Ghidra call instruction", transfer="call"),
        ]
        pid, mid, _ = self.project(variants)
        items = self.read(graph.edges, pid, mid, "0x0")["items"]
        self.assertEqual([x["transfer"] for x in items],
                         ["jump", "call", "flow", "flow", "flow", "thunk", "flow", "flow"])
        self.assertTrue(all(x["status"] == "linked" for x in items))

    def test_legacy_indirect_alternative_uses_flow_provenance_without_promoting_target(self):
        pid, mid, _ = self.project([dict(kind="indirect", symbol="", computed=True,
                                         origin="Ghidra call instruction")])
        row, = self.read(graph.edges, pid, mid, "0x0")["items"]
        self.assertEqual((row["status"], row["target"], row["transfer"]), ("possible", None, "flow"))
        candidate, = row["candidates"]
        self.assertEqual(candidate["origin"], "Ghidra call flow")
        self.assertEqual(candidate["recorded_origin"], "Ghidra call instruction")
        self.assertEqual(candidate["rva"], "0x10")

    def test_path_and_saved_question_do_not_turn_a_modeled_jump_into_an_instruction_call(self):
        pid, mid, _ = self.project([dict(instruction_mnemonic="JMP", flow_override="CALL_RETURN",
                                          default_flow="jump")])
        path = self.read(graph.route, pid, mid, "0x0", mid, "0x10")
        self.assertEqual(path["status"], "linked")
        self.assertEqual(path["reason"], "Static path in the selected build. Execution was not observed.")
        req = dict(kind="path", start=dict(module=mid, rva="0x0"), goal=dict(module=mid, rva="0x10"))
        answer = self.read(questions.answer, pid, req)
        self.assertEqual(answer["links"], path["steps"])
        self.assertEqual(answer["links"][0]["transfer"], "jump")
        self.assertNotIn("call", answer["claim"].lower())
        self.assertNotIn("call", answer["steps"][0]["reason"].lower())
        receipt = self.read(questions.prepare, pid, req, answer["token"])["receipt"]
        self.assertEqual(receipt["claim_key"], "chain")
        self.assertEqual(receipt["steps"][0]["role"], "call")  # stable token contract


if __name__ == "__main__":
    unittest.main()
