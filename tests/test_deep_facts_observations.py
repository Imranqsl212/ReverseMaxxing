# SPDX-License-Identifier: MIT
"""Synthetic High P-code records for operation-only summaries."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service.deep_facts_observations import body_observations, call_observations


def parameter(index, bits=64):
    return dict(parameter=index, bits=bits)


def literal(value, bits=64):
    return dict(raw=hex(value % (1 << bits)), bits=bits)


class Body(dict):
    def __init__(self, address, *widths, result=32):
        super().__init__(module="1" * 64, module_sha256="2" * 64, architecture="arm64",
                         address=hex(address), rva=hex(address - 0x1000), status="ok",
                         high_available=True, high_operations=[], instructions=[], line_map=[],
                         parameters=[], parameter_counts=dict(high=len(widths), database=0),
                         accesses=dict(partial=False, unresolved=0, items=[]),
                         flow=dict(version=1, partial=False, operations=[]),
                         type_info=dict(types=[], variables=[], partial=False))
        for number, bits in enumerate([result, *widths]):
            if number:
                self["parameters"].append(dict(index=number-1, size=bits // 8, symbol_id=str(number)))
            self["type_info"]["types"].append(dict(kind="scalar", name="value", size=bits // 8, signed=None))
            self["type_info"]["variables"].append(dict(role="parameter" if number else "return",
                                                        source="inferred", ref=number))

    def op(self, code, bits, *args, target=None, mnemonic="op"):
        index = len(self["instructions"])
        address = hex(int(self["address"], 16) + index * 4)
        key = f"{address}:{index}"
        self["instructions"].append(dict(address=address, mnemonic=mnemonic))
        self["high_operations"].append(dict(id=key, address=address, opcode=code, block="0", width=bits))
        self["line_map"].append(dict(address=address, line=index+1))
        self["flow"]["operations"].append(dict(id=key, inputs=list(args), target=target))
        return dict(source=key, bits=bits)

    def end(self, source):
        self.op("RETURN", None, literal(0), source)

    def access(self, index, offset, *, write=False, stride=None, mnemonic="ldrh"):
        address = parameter(index)
        if offset:
            address = self.op("PTRADD", 64, address, literal(offset//2), literal(2))
        if stride:
            term = self.op("INT_MULT", 64, parameter(1), literal(stride))
            address = self.op("INT_ADD", 64, address, term)
        if write:
            op = self.op("STORE", None, literal(1, 32), address, literal(0, 16), mnemonic="strh")
        else:
            op = self.op("LOAD", 16, literal(1, 32), address, mnemonic=mnemonic)
        key = op["source"]
        self["accesses"]["items"].append(dict(operation=key, parameter=index, size=2,
                                              offset=offset, scale=stride, address=key.split(":")[0],
                                              kind="write" if write else "read"))
        return op


def pair(count=1, *, copy=None, reverse=False):
    left = Body(0x1100, *([64] * count))
    right = Body(0x2100, *([64] * count))
    args = [parameter(i) for i in range(count)]
    if reverse:
        args.reverse()
    if copy:
        args[0] = left.op(copy, 64, args[0])
    call = left.op("CALL", 32, {"bits": 64}, *args, target=right["address"])
    left.end(call)
    for index in range(count):
        right.op("INT_EQUAL", 8, parameter(index), literal(0))
        right.access(index, 0)
        right.access(index, 2+index*2, write=index == 1)
    right.end(literal(1, 32))
    return left, right, call["source"]


def masks(n=1):
    body = Body(0x1100, *([32] * n))
    for index in range(n):
        term = body.op("INT_AND", 32, parameter(index, 32), literal(255, 32))
    body.end(term)
    return body


def forwarded(*args):
    return call_observations(*args, enabled=True)["items"]


def local(body, arch="arm64"):
    return body_observations(body, architecture=arch, enabled=True)["items"]


class CallObservations(unittest.TestCase):
    def test_opt_in_preserves_both_inputs(self):
        triple = pair()
        before = deepcopy(triple)
        for flag in (False, 1, "yes", None):
            self.assertFalse(call_observations(*triple, enabled=flag)["enabled"])
        self.assertFalse(call_observations(*triple)["items"])
        row, = forwarded(*triple)
        self.assertEqual(row["kind"], "forwarded-address")
        self.assertEqual(row["call"]["operation"], triple[2])
        self.assertEqual(row["target"], triple[1]["address"])
        self.assertEqual(triple, before)
        self.assertEqual(forwarded(*triple), forwarded(*triple[:2], triple[2].split(":")[0]))

    def test_two_forwarded_arguments_preserve_slots_and_directions(self):
        for reverse in (False, True):
            first, second = forwarded(*pair(2, reverse=reverse))
            self.assertEqual((first["caller_parameter"], first["callee_parameter"]), (int(reverse), 0))
            self.assertEqual((second["caller_parameter"], second["callee_parameter"]), (int(not reverse), 1))
            self.assertEqual([(s["offset"], s["size_bytes"], s["access"]) for s in first["sites"]],
                             [(0, 2, "read"), (2, 2, "read")])
            self.assertEqual([(s["offset"], s["size_bytes"], s["access"]) for s in second["sites"]],
                             [(0, 2, "read"), (4, 2, "write")])

    def test_different_module_profile_digest_architecture_or_slide(self):
        for key, changed in (("module", "4"*64), ("module_sha256", "4"*64), ("architecture", "x86-64"),
                             ("rva", "0x1"), ("module", ""), ("address", "0x2101")):
            caller, callee, op = pair()
            callee[key] = changed
            self.assertFalse(forwarded(caller, callee, op), key)
        for key in ("module", "module_sha256", "architecture", "rva"):
            caller, callee, op = pair()
            for body in (caller, callee):
                del body[key]
            self.assertFalse(forwarded(caller, callee, op), key)

    def test_exact_target_and_direct_call_required(self):
        for kind in ("wrong", "missing", "indirect", "recursive", "unknown-control"):
            left, right, op = pair()
            entry = left["flow"]["operations"][0]
            if kind == "indirect":
                left["high_operations"][0]["opcode"] = "CALLIND"
            elif kind == "wrong":
                entry["target"] = "0x2200"
            elif kind == "missing":
                del entry["target"]
            elif kind == "unknown-control":
                entry["inputs"][0] = parameter(0)
            else:
                entry["target"] = left["address"]
                right = left
            self.assertFalse(forwarded(left, right, op), kind)

    def test_duplicate_or_wrong_site(self):
        left, right, op = pair()
        self.assertFalse(forwarded(left, right, "0x1400"))
        key = op.split(":")[0] + ":20"
        left["high_operations"].append(dict(left["high_operations"][0], id=key))
        left["flow"]["operations"].append(dict(left["flow"]["operations"][0], id=key))
        self.assertFalse(forwarded(left, right, op))

    def test_unchanged_copy_and_cast_boundaries(self):
        row, = forwarded(*pair(copy="COPY"))
        self.assertEqual(row["via"], ["0x1100:0"])
        self.assertFalse(forwarded(*pair(copy="CAST")))
        left, right, op = pair()
        left["flow"]["operations"][0]["inputs"][1]["path"] = ["CAST"]
        self.assertFalse(forwarded(left, right, op))

    def test_all_formal_widths_and_count_must_match(self):
        left, right, op = pair(2)
        last = left["flow"]["operations"][0]["inputs"]
        last[2] = literal(1, 32)
        self.assertFalse(forwarded(left, right, op))
        last.pop()
        self.assertFalse(forwarded(left, right, op))
        left, right, op = pair(2)
        right["parameter_counts"]["database"] = 1
        self.assertFalse(forwarded(left, right, op))

    def test_unambiguous_input_identity(self):
        left, right, op = pair(2)
        left["parameters"][1]["symbol_id"] = "1"
        self.assertFalse(forwarded(left, right, op))
        left, right, op = pair(2)
        left["flow"]["operations"][0]["inputs"][2] = parameter(0)
        self.assertFalse(forwarded(left, right, op))

    def test_no_conflicting_caller_or_callee_uses(self):
        for location in ("left", "right", "derived"):
            left, right, op = pair()
            target = left if location == "left" else right
            arg = parameter(0) if location != "derived" else {"source": "0x2108:2", "bits": 64}
            target.op("INT_ADD", 64, arg, literal(9))
            self.assertFalse(forwarded(left, right, op), location)

    def test_callee_access_record_must_match_operand_path(self):
        for field, value in (("offset", 8), ("operation", "0x9999:0"), ("scale", 2), ("size", 4)):
            left, right, op = pair()
            right["accesses"]["items"][-1][field] = value
            self.assertFalse(forwarded(left, right, op), field)
        left, right, op = pair(2)
        first, second = right["accesses"]["items"][:2]
        first["parameter"] = second["parameter"] = 1
        self.assertFalse(forwarded(left, right, op))

    def test_two_regions_are_required(self):
        left, right, op = pair()
        right["accesses"]["items"].pop()
        self.assertFalse(forwarded(left, right, op))
        left, right, op = pair()
        right["accesses"]["items"][1]["offset"] = 0
        right["flow"]["operations"][2]["inputs"][1] = literal(0)
        self.assertFalse(forwarded(left, right, op))

    def test_unsupported_or_partial_records_never_fill_in_a_result(self):
        for field, value in (("status", "partial"), ("flow", {}), ("missing", True), ("accesses", []),
                             ("high_available", False), ("clipped", True)):
            left, right, op = pair()
            right[field] = value
            self.assertFalse(forwarded(left, right, op), field)
        for side in (0, 1):
            triple = pair()
            triple[side]["type_info"]["variables"][1]["source"] = "user"
            self.assertFalse(forwarded(*triple))


class BodyObservations(unittest.TestCase):
    def test_operation_widths_do_not_assert_source_width(self):
        body = masks()
        before = deepcopy(body)
        self.assertFalse(body_observations(body)["items"])
        first, second = local(body)
        self.assertEqual((first["kind"], first["input_bits"], first["retained_bits"]), ("input-mask", 32, 8))
        self.assertEqual((second["kind"], second["output_bits"], second["retained_bits"]),
                         ("return-conversion", 32, 8))
        self.assertEqual(first["sites"][0]["lines"], [1])
        self.assertFalse({"declaration", "type", "signed", "inferred", "candidate"} & first.keys())
        self.assertEqual(body, before)

    def test_parameter_with_additional_full_width_use(self):
        body = masks()
        body.op("INT_EQUAL", 8, parameter(0, 32), literal(0, 32))
        self.assertEqual([item["kind"] for item in local(body)], ["return-conversion"])

    def test_mixed_masks_and_extensions(self):
        body = masks()
        body.op("INT_AND", 32, parameter(0, 32), literal(65535, 32))
        body.end(body.op("INT_ZEXT", 32, literal(1, 8)))
        self.assertFalse(local(body))
        for constant in (0, 9, 0xaaaaaaaa, 0xffffffff):
            body = masks()
            body["flow"]["operations"][0]["inputs"][1] = literal(constant, 32)
            self.assertFalse(local(body))

    def test_terminal_explicit_widening_and_multiple_returns(self):
        body = Body(0x1100, 16)
        first = body.op("INT_SEXT", 32, parameter(0, 16))
        body.end(body.op("CAST", 32, first))
        body.end(first)
        row, = local(body)
        self.assertEqual(row["input_bits"], 16)
        self.assertEqual(row["output_bits"], 32)
        self.assertEqual(len(row["returns"]), 2)
        body.end(literal(0, 32))
        self.assertFalse(local(body))

    def test_return_join_unknown_or_cycle(self):
        for alt in (literal(2, 32), {"bits": 32}, {"bits": 32, "source": "0x1104:1"}):
            body = Body(0x1100, 16)
            term = body.op("INT_ZEXT", 32, parameter(0, 16))
            body.end(body.op("MULTIEQUAL", 32, term, alt))
            self.assertFalse(local(body))

    def test_exact_indexed_load_only(self):
        for arch, name in (("arm64", "ldrh"), ("x86-64", "MOVSX")):
            body = Body(0x1100, 64, 64)
            body["architecture"] = arch
            x = body.access(0, 0, stride=2, mnemonic=name)
            body.end(body.op("INT_SEXT" if name == "MOVSX" else "INT_ZEXT", 32, x))
            row, terminal = local(body, arch)
            self.assertEqual(row["kind"], "indexed-read")
            self.assertEqual((row["stride_bytes"], row["size_bytes"]), (2, 2))
            self.assertEqual(row["sites"][0]["mnemonic"], name)
            self.assertEqual(terminal["kind"], "return-conversion")
            self.assertEqual(local(body, None), [terminal])
            self.assertEqual(local(body, "x86-64" if arch == "arm64" else "arm64"), [terminal])
            body.access(0, 2, stride=2, mnemonic=name)
            self.assertEqual(local(body, arch), [terminal])

    def test_width_mismatch_and_forged_stride(self):
        for name, stride in (("unknown", 2), ("ldrb", 2), ("ldrh", 4)):
            body = Body(0x1100, 64, 64)
            body.access(0, 0, stride=stride, mnemonic=name)
            self.assertFalse(local(body))
            body["accesses"]["items"][0]["scale"] = 2
            self.assertFalse(local(body))

    def test_declarations_and_missing_data(self):
        for source in ("imported", "model", "user"):
            body = masks()
            for record in body["type_info"]["variables"]:
                record["source"] = source
            self.assertFalse(local(body))
        for value in (None, 42, {}, {"status": "ok"}):
            self.assertFalse(local(value))
            self.assertFalse(forwarded(value, value, "0x0"))

    def test_bounded_output(self):
        result = body_observations(masks(30), enabled=True)
        self.assertTrue(result["partial"])
        self.assertEqual(result["reasons"], ["observation-limit"])
        self.assertLessEqual(len(result["items"]), 16)
        self.assertLessEqual(len(json.dumps(result)), 32 * 1024)


if __name__ == "__main__":
    unittest.main()
