# SPDX-License-Identifier: MIT
"""Recorded read conversions and one direct call with fixed subrange evidence."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

TESTS = Path(__file__).resolve().parent
SOURCE = TESTS.parent / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), str(TESTS), *sys.path]):
    from service import deep_facts, deep_graph, deep_views
    from service.deep_facts_observations import body_observations, call_observations
    from service.deep_facts_reads import _conversion
    from test_deep_facts_observations import Body, literal, parameter
    from test_deep_facts_results import PID, add_module, make_db


def listing(data, text):
    return dict(bytes=data, text=text, mnemonic=text.split()[0])


def read(address=0x1100, *, signed=False, backend="arm64", width=16, reg=0, high=False):
    body = Body(address, 64, result=32 if high else width)
    body["architecture"] = backend
    body["type_info"]["types"][0]["name"] = "undefined" + str(4 if high else width // 8)
    dest = parameter(0)
    op = body.op("LOAD", width, literal(1, 32), dest)
    key = op["source"]
    body["accesses"]["items"].append(dict(operation=key, parameter=0, size=width // 8, offset=0,
                                           scale=None, address=hex(address), kind="read"))
    if backend == "arm64":
        text = "ldr" + ("s" if signed else "") + ("h" if width == 16 else "b")
        code = 0x79 if width == 16 else 0x39
        row = listing(f"{reg:02x} 01 {'c0' if signed else '40'} {code:02x}", f"{text} w{reg},[x8]")
    else:
        text = ("MOVSX" if signed else "MOVZX") + " EAX," + ("word" if width == 16 else "byte")
        code = (0xbe if signed else 0xb6) + int(width == 16)
        row = listing(f"0f {code:02x} 47 00", text + " ptr [RDI + 0x0]")
    body["instructions"][0].update(row)
    if high:
        ext = body.op("INT_SEXT" if signed else "INT_ZEXT", 32, op)
        key = f"{hex(address)}:90"
        body["high_operations"][-1].update(id=key, address=hex(address))
        body["flow"]["operations"][-1].update(id=key)
        body["instructions"].pop()
        body["line_map"].pop()
        ext["source"] = key
        op = ext
    body.end(op)
    body["instructions"][-1].update(listing("c0 03 5f d6", "ret") if backend == "arm64" else listing("c3", "RET"))
    return body


def pair(address=0x2000, variant="add", delta=12):
    left = Body(address, 64)
    right = Body(address + 0x100, 64)
    base = parameter(0)
    if variant == "add":
        address_value = left.op("INT_ADD", 64, base, literal(delta))
    elif variant == "commute":
        address_value = left.op("INT_ADD", 64, literal(delta), base)
    elif variant == "ptrsub":
        address_value = left.op("PTRSUB", 64, base, literal(delta))
    elif variant == "scaled":
        address_value = left.op("PTRADD", 64, base, literal(delta // 2), literal(2))
    elif variant == "cast":
        address_value = left.op("CAST", 64, left.op("INT_ADD", 64, base, literal(delta)))
    elif variant == "variable":
        address_value = left.op("INT_ADD", 64, base, {"bits": 64})
    elif variant == "indirect":
        p = left.op("INT_ADD", 64, base, literal(delta))
        address_value = left.op("LOAD", 64, literal(1, 32), p)
        key = address_value["source"]
        left["accesses"]["items"].append(dict(operation=key, parameter=0, size=8, offset=delta,
                                               scale=None, address=key.split(":")[0], kind="read"))
    elif variant == "base":
        address_value = base
    else:
        raise ValueError("Unexpected example")
    call = left.op("CALL", 32, {"bits": 64}, address_value, target=right["address"])
    left.end(call)
    right.access(0, 0)
    right.access(0, 2)
    right.end(literal(1, 32))
    return left, right, call["source"]


def observed(body):
    report = body_observations(body, architecture=body["architecture"], enabled=True)
    return dict(report, items=[r for r in report["items"] if r["kind"] == "read-conversion"])


def windows(source):
    result = call_observations(*source, enabled=True)
    return dict(result, items=[r for r in result["items"] if r["kind"] == "forwarded-subrange"])


class RecordedEvidence(unittest.TestCase):
    def setUp(self):
        self.db = make_db()
        self.addCleanup(self.db.close)
        self.load = read()
        self.left, self.right, _ = pair()
        parts = deepcopy([self.load, self.left, self.right])
        for record in parts:
            for key in ("module", "module_sha256", "architecture"):
                record.pop(key)
        self.mid = add_module(self.db, parts)

    def test_detail_switch_preserves_saved_input_and_declaration(self):
        fn = self.load["rva"]
        old = self.db.total_changes
        off = deep_views.detail(self.db, PID, self.mid, fn, refine=False)
        self.assertFalse(off["body"]["observations"]["items"])
        on = deep_views.detail(self.db, PID, self.mid, fn, refine=True)
        self.assertEqual([r["kind"] for r in on["body"]["observations"]["items"]], ["read-conversion"])
        self.assertEqual(on["body"]["type_info"], self.load["type_info"])
        self.assertEqual(on["body"]["facts"], deep_facts.refine(self.load))
        self.assertEqual(off, deep_views.detail(self.db, PID, self.mid, fn, refine=False))
        self.assertNotIn("observations", deep_views.body(self.db, PID, self.mid, fn))
        self.assertEqual(self.db.total_changes, old)

    def test_one_direct_local_edge_and_no_persistence(self):
        eid, = self.db.execute("SELECT eid FROM edges").fetchone()
        before = self.db.total_changes
        answer = deep_graph.compare_call(self.db, PID, eid)
        observed = answer["observations"]["items"]
        self.assertEqual([r["kind"] for r in observed], ["forwarded-subrange"])
        self.assertEqual([s["caller_offset"] for s in observed[0]["sites"]], [12, 14])
        self.assertEqual(self.db.total_changes, before)
        self.db.execute("""INSERT INTO edges(mid, source, site, target, kind, symbol, library, raw)
            SELECT mid, source, site, target, kind, symbol, library, raw FROM edges WHERE eid=?""", (eid,))
        duplicate = deep_graph.compare_call(self.db, PID, eid)
        self.assertFalse(duplicate.get("observations", {}).get("items"))
        self.assertEqual(duplicate["comparison"], answer["comparison"])

    def test_missing_target_body_supplies_no_subrange(self):
        eid, = self.db.execute("SELECT eid FROM edges").fetchone()
        with patch.object(deep_graph, "body", side_effect=[self.left, None]):
            answer = deep_graph.compare_call(self.db, PID, eid)
        self.assertFalse(answer.get("observations", {}).get("items"))
        self.assertEqual(answer["comparison"]["status"], "unknown")


class Extensions(unittest.TestCase):
    def test_exact_operation_and_result_path(self):
        for architecture in ("arm64", "x86-64"):
            for bits in (8, 16):
                for signed in (True, False):
                    with self.subTest(architecture=architecture, bits=bits, signed=signed):
                        body = read(backend=architecture, signed=signed, width=bits)
                        saved = deepcopy(body)
                        result = observed(body)
                        self.assertFalse(result["partial"])
                        entry, = result["items"]
                        self.assertEqual(entry["destination"], "w0" if architecture == "arm64" else "eax")
                        self.assertEqual((entry["read_bits"], entry["write_bits"]), (bits, 32))
                        self.assertEqual(entry["extension"], "sign" if signed else "zero")
                        self.assertEqual(entry["terminal"]["scope"], "loaded-path")
                        self.assertNotIn("signed", entry)
                        self.assertNotIn("type", entry)
                        self.assertEqual(entry["site"]["operation"], "0x1100:0")
                        self.assertEqual(body, saved)

    def test_arm_addressing_variants_and_sign_width(self):
        for raw, text, expected in (
                ("00 59 62 78", "ldrh w0,[x8, w2, UXTW #0x1]", ("zero", 16, 32, "w0")),
                ("0b f1 5f 38", "ldurb w11,[x8, #-0x1]", ("zero", 8, 32, "w11")),
                ("4b 45 40 38", "ldrb w11,[x10], #0x4", ("zero", 8, 32, "w11")),
                ("00 01 80 79", "ldrsh x0,[x8]", ("sign", 16, 64, "x0")),
                ("00 01 80 39", "ldrsb x0,[x8]", ("sign", 8, 64, "x0")),
                ("21 11 c0 79", "ldrsh w1,[x9, #0x8]", ("sign", 16, 32, "w1"))):
            with self.subTest(text=text):
                result = _conversion(listing(raw, text), "arm64")
                self.assertEqual((result["extension"], result["read_bits"], result["write_bits"],
                                  result["destination"]), expected)

    def test_unsupported_arm_register_or_memory_class(self):
        for raw, text in (
                ("00 00 00 79", "ldrh w0,[x0]"), ("00 00 40 79", "ldrh w2,[x0]"),
                ("00 00 40 79", "ldrh w0,[x3]"),
                ("00 00 40 79", "ldrb w0,[x0]"), ("00 00 40 79", "ldrsh w0,[x0]"),
                ("00 00 c0 79", "ldrsh x0,[x0]"), ("00 00 40 7d", "ldrh w0,[x0]"),
                ("00 00 40 78", "ldrh w0,[x0]"), ("00 00 40 79", "ldrh w0,w1"),
                ("1f 00 40 79", "ldrh wzr,[x0]"), ("00 44 40 38", "ldrb w0,[x0], #0x4"),
                ("00 00 40 79 00", "ldrh w0,[x0]"), ("00004079", "ldrh w0,[x0]")):
            with self.subTest(text=text, raw=raw):
                self.assertIsNone(_conversion(listing(raw, text), "arm64"))

    def test_x86_displacement_rex_and_sib(self):
        for raw, text, expected in (
                ("4c 0f b6 07", "MOVZX R8,byte ptr [RDI]", ("zero", 8, 64, "r8")),
                ("0f b7 04 47", "MOVZX EAX,word ptr [RDI + RAX*0x2]", ("zero", 16, 32, "eax")),
                ("45 0f be 46 10", "MOVSX R8D,byte ptr [R14 + 0x10]", ("sign", 8, 32, "r8d")),
                ("48 0f bf 44 24 04", "MOVSX RAX,word ptr [RSP + 0x4]", ("sign", 16, 64, "rax")),
                ("0f b7 0d 6f 10 00 00", "MOVZX ECX,word ptr [0x00202388]", ("zero", 16, 32, "ecx"))):
            with self.subTest(text=text):
                result = _conversion(listing(raw, text), "x86-64")
                self.assertEqual((result["extension"], result["read_bits"], result["write_bits"],
                                  result["destination"]), expected)

    def test_unsupported_x86_register_or_memory_class(self):
        raw = "0f b7 04 47"
        for data, text in (
                ("0f b7 c0", "MOVZX EAX,word ptr [RDI]"),
                ("0f b7 04", "MOVZX EAX,word ptr [RDI]"),
                ("0f b7 04 25", "MOVZX EAX,word ptr [RDI]"),
                ("0f b7 05", "MOVZX EAX,word ptr [RDI]"),
                ("0f b7 40", "MOVZX EAX,word ptr [RDI]"),
                ("0f b7 07 00", "MOVZX EAX,word ptr [RDI]"),
                ("66 0f b7 07", "MOVZX EAX,word ptr [RDI]"),
                (raw, "MOVSX EAX,word ptr [RDI]"), (raw, "MOVZX AX,word ptr [RDI]"),
                (raw, "MOVZX ECX,word ptr [RDI]"), (raw, "MOVZX EAX,byte ptr [RDI]"),
                (raw, "MOVZX EAX,DI"), (raw, "MOVZX EAX,word ptr [RDI] or RAX,RAX")):
            with self.subTest(text=text, raw=data):
                self.assertIsNone(_conversion(listing(data, text), "x86-64"))

    def test_no_stale_or_partial_record(self):
        body = read()
        self.assertTrue(observed(body)["items"])
        for disabled in (False, None, 1, "true"):
            self.assertFalse(body_observations(body, architecture="arm64", enabled=disabled)["items"])
        for wrong in (None, "x86-64", "x86_64", "aarch64"):
            self.assertFalse(body_observations(body, architecture=wrong, enabled=True)["items"])
        for key, value in (("listing_clipped", True), ("status", "partial"), ("parameters", []),
                           ("profile_clipped", True), ("flow", None), ("line_map", "invalid")):
            self.assertFalse(observed(dict(body, **{key: value}))["items"])
        for name, value in (("address", "0x1104"), ("size", 1), ("scale", 2), ("parameter", 1),
                            ("offset", 2), ("operation", "0x1104:1"), ("kind", "write")):
            bad = read()
            bad["accesses"]["items"][0][name] = value
            self.assertFalse(observed(bad)["items"])

    def test_no_extension_without_byte_agreement(self):
        for replacement in (None, "", "00 01 c0 79", "00 01 40 39", "00 " * 100000):
            body = read()
            body["instructions"][0]["bytes"] = replacement
            self.assertFalse(observed(body)["items"])

    def test_no_fictitious_result(self):
        for body in (read(high=True), read(reg=8), read(backend="x86-64", high=True)):
            item, = observed(body)["items"]
            self.assertNotIn("terminal", item)
        for key, value in (("text", "ret x4"), ("bytes", "00 00 00 00"), ("mnemonic", "br")):
            body = read()
            body["instructions"][-1][key] = value
            self.assertNotIn("terminal", observed(body)["items"][0])

    def test_read_mode_does_not_overwrite_declared_or_undefined_types(self):
        for name, sign in (("undefined2", None), ("short", True), ("ushort", False)):
            body = read()
            body["type_info"]["types"][0].update(name=name, signed=sign)
            before = deepcopy(body)
            prior = deep_facts.refine(body)
            item, = observed(body)["items"]
            self.assertEqual(item["extension"], "zero")
            self.assertNotIn("declaration", item)
            self.assertEqual(body, before)
            self.assertEqual(deep_facts.refine(dict(body, observations=observed(body))), prior)
            self.assertEqual(prior["values"][0]["baseline"]["bits"], 16)

    def test_declared_inputs_and_results_keep_their_own_source(self):
        for source in ("user", "model", "imported"):
            example = read()
            example["type_info"]["variables"][0]["source"] = source
            self.assertNotIn("terminal", observed(example)["items"][0])
            example["type_info"]["variables"][1]["source"] = source
            self.assertFalse(observed(example)["items"])
            for side in (0, 1):
                data = pair()
                data[side]["type_info"]["variables"][1]["source"] = source
                self.assertFalse(windows(data)["items"])

    def test_return_dependency_must_be_the_same_load(self):
        example = read()
        example["flow"]["operations"][-1]["inputs"][1] = literal(7, 16)
        item, = observed(example)["items"]
        self.assertNotIn("terminal", item)

    def test_optional_store_preserves_register_but_clobber_is_unknown(self):
        example = read()
        entry = example["flow"]["operations"].pop()["inputs"][1]
        for name in ("high_operations", "instructions", "line_map"):
            example[name].pop()
        store = example.access(0, 0, write=True)
        example["instructions"][-1].update(listing("01 01 00 79", "strh w1,[x8]"))
        example.end(entry)
        example["instructions"][-1].update(listing("c0 03 5f d6", "ret"))
        item, = observed(example)["items"]
        self.assertEqual(item["terminal"]["stores"][0]["operation"], store["source"])
        example["instructions"][-2].update(listing("01 01 40 79", "ldrh w1,[x8]"))
        self.assertNotIn("terminal", observed(example)["items"][0])

    def test_guard_join_requires_a_zero_alternative(self):
        example = read()
        returned = example["flow"]["operations"][1]["inputs"][1]
        choice = dict(source="0x1104:2", bits=16)
        example["flow"]["operations"][1]["inputs"][1] = choice
        example["flow"]["operations"].append(dict(id=choice["source"], inputs=[returned, literal(0, 16)]))
        example["high_operations"].append(dict(id=choice["source"], address="0x1104",
                                                block="1", opcode="MULTIEQUAL", width=16))
        self.assertEqual(observed(example)["items"][0]["terminal"]["zero_inputs"], 1)
        example["flow"]["operations"][-1]["inputs"][1] = literal(1, 16)
        self.assertNotIn("terminal", observed(example)["items"][0])

    def test_duplicate_instruction_site_is_not_a_witness(self):
        example = read()
        example["high_operations"].append(dict(example["high_operations"][0], id="0x1100:2"))
        example["flow"]["operations"].append(dict(example["flow"]["operations"][0], id="0x1100:2"))
        example["accesses"]["items"].append(dict(example["accesses"]["items"][0], operation="0x1100:2"))
        self.assertFalse(observed(example)["items"])

    def test_signed_use_is_distinct_from_load_encoding(self):
        example = read(high=True)
        example["high_operations"][1]["opcode"] = "INT_SEXT"
        baseline = deep_facts.refine(example)
        self.assertIs(baseline["fields"][0]["signed"], True)
        report = body_observations(example, architecture="arm64", enabled=True)
        older, newer = report["items"]
        self.assertEqual((older["kind"], older["sites"][0]["opcode"]),
                         ("return-conversion", "INT_SEXT"))
        self.assertEqual((newer["kind"], newer["extension"]), ("read-conversion", "zero"))
        self.assertNotIn("terminal", newer)
        self.assertEqual(deep_facts.refine(dict(example, observations=report)), baseline)

    def test_per_parameter_site_limit_disables_partial_observations(self):
        body = Body(0x1100, 64)
        for _ in range(24):
            value = body.access(0, 0)
            body["instructions"][-1].update(listing("00 01 40 79", "ldrh w0,[x8]"))
        body.end(body.op("INT_ZEXT", 32, value))
        self.assertIn("site-limit", deep_facts.refine(body)["reasons"])
        report = body_observations(body, architecture="arm64", enabled=True)
        self.assertTrue(report["partial"])
        self.assertFalse(report["items"])

    def test_repeated_loads_keep_existing_observations_and_bounds(self):
        body = Body(0x1100, 64, 64)
        for i in range(24):
            value = body.access(i % 2, 0)
            body["instructions"][-1].update(listing("20 01 40 79", "ldrh w0,[x9]") if i % 2 else
                                            listing("00 01 40 79", "ldrh w0,[x8]"))
        body.end(body.op("INT_ZEXT", 32, value))
        report = body_observations(body, architecture="arm64", enabled=True)
        self.assertEqual(report["items"][0]["kind"], "return-conversion")
        self.assertEqual(report["reasons"], ["observation-limit"])
        self.assertTrue(report["partial"])
        self.assertEqual(len(report["items"]), 16)
        self.assertLessEqual(len(json.dumps(report)), 32 * 1024)

    def test_disabled_does_not_read_the_body(self):
        class Unreadable(dict):
            def __getitem__(self, key):
                raise AssertionError(key)

            def get(self, key, default=None):
                raise AssertionError(key)

        blocked = Unreadable()
        self.assertFalse(body_observations(blocked, enabled=False)["items"])
        self.assertFalse(call_observations(blocked, blocked, "0x2000", enabled=False)["items"])


class Subranges(unittest.TestCase):
    def test_direct_forwarding_stays_first_and_slots_do_not_mix(self):
        left, right = Body(0x2000, 64, 64), Body(0x2100, 64, 64)
        adjusted = left.op("INT_ADD", 64, parameter(0), literal(12))
        call = left.op("CALL", 32, {"bits": 64}, adjusted, parameter(1), target=right["address"])
        left.end(call)
        for index in (0, 1):
            right.access(index, 0)
            right.access(index, 2)
        right.end(literal(1, 32))
        answer = call_observations(left, right, call["source"], enabled=True)
        self.assertEqual([(e["kind"], e["caller_parameter"], e["callee_parameter"]) for e in answer["items"]],
                         [("forwarded-address", 1, 1), ("forwarded-subrange", 0, 0)])

    def test_positive_fixed_delta(self):
        for form in ("add", "commute", "scaled", "ptrsub", "cast"):
            data = pair(variant=form)
            old = deepcopy(data)
            self.assertEqual([e["kind"] for e in call_observations(*data, enabled=True)["items"]],
                             ["forwarded-subrange"])
            item, = windows(data)["items"]
            self.assertEqual(item["delta"], 12)
            self.assertEqual(item["cast"], form == "cast")
            self.assertEqual([r["caller_offset"] for r in item["sites"]], [12, 14])
            self.assertEqual([r["offset"] for r in item["sites"]], [0, 2])
            self.assertEqual(item["call"]["operation"], data[2])
            self.assertNotIn("layout", item)
            self.assertNotIn("type", item)
            self.assertEqual(data, old)

    def test_no_new_observation_on_direct_base_indirection_or_dynamic_offset(self):
        for form in ("base", "indirect", "variable"):
            self.assertFalse(windows(pair(variant=form))["items"])
        self.assertTrue(call_observations(*pair(variant="base"), enabled=True)["items"])
        for delta in (0, -1, 1 << 20, (1 << 20)+2):
            self.assertFalse(windows(pair(delta=delta))["items"])

    def test_strict_identity_and_direct_call(self):
        for key, value in (("module", "d" * 64), ("module_sha256", "e" * 64),
                           ("architecture", "x86-64"), ("rva", "0x99"), ("address", "0x2000")):
            left, right, site = pair()
            right[key] = value
            self.assertFalse(windows((left, right, site))["items"])
        for code in ("CALLIND", "BRANCH", "RETURN"):
            left, right, site = pair()
            left["high_operations"][1]["opcode"] = code
            self.assertFalse(windows((left, right, site))["items"])
        left, right, site = pair()
        left["flow"]["operations"][1]["target"] = "0x9000"
        self.assertFalse(windows((left, right, site))["items"])

    def test_no_stale_unverified_or_partial_callee(self):
        trial = pair()
        self.assertTrue(windows(trial)["items"])
        for disabled in (False, 1, "true"):
            self.assertFalse(call_observations(*trial, enabled=disabled)["items"])
        for item, val in (("offset", 0), ("scale", 2), ("offset", 1), ("kind", "write"), ("size", 4)):
            left, right, site = pair()
            right["accesses"]["items"][1][item] = val
            self.assertFalse(windows((left, right, site))["items"])
        left, right, site = pair()
        right["flow"]["partial"] = True
        self.assertFalse(windows((left, right, site))["items"])

    def test_multiple_uses_with_only_one_distinct_offset(self):
        left, right, site = pair()
        right["accesses"]["items"][1]["offset"] = 0
        right["flow"]["operations"][1]["inputs"][1] = literal(0)
        self.assertFalse(windows((left, right, site))["items"])


if __name__ == "__main__":
    unittest.main()
