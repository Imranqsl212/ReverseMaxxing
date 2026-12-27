# SPDX-License-Identifier: MIT
"""Scalar evidence on synthetic High records and an in-memory Studio project."""
from copy import deepcopy
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
with patch.object(sys, "path", [str(HERE), str(HERE.parent / "port/independent"),
                               str(HERE.parent / "tools"), *sys.path]):
    import test_deep_facts_arguments as fixture
    from test_deep_facts_observations import Body, literal, parameter
    from service import deep_integer as integer, deep_views
    from width_bench import CASES, supplied


def complete(body, base):
    for key in ("module", "module_sha256", "architecture"):
        body.pop(key, None)
    for ins in body["instructions"]:
        ins.setdefault("text", ins["mnemonic"])
    body.update(imagebase=hex(base), rva=hex(int(body["address"], 16) - base),
                clipped=False, listing_clipped=False, profile_clipped=False,
                cfg=dict(nodes=[dict(id="0", instructions=[i["address"] for i in body["instructions"]])],
                         edges=[]), pseudocode="original rendering")
    return body


def calculation(steps, bits=32):
    body = Body(0x2100, bits, result=bits)
    value = parameter(0, bits)
    for opcode, constant in steps:
        args = [value]
        if constant is not None:
            args.append(literal(constant, bits))
        value = body.op(opcode, bits, *args)
    body.end(value)
    return complete(body, 0x2000)


def consumer(addr=0x1100, *, send=False):
    body = Body(addr, 32)
    result = body.op("CALL", 32, {"bits": 64}, parameter(0, 32), target="0x1200", mnemonic="bl")
    if send:
        result = body.op("CALL", 32, {"bits": 64}, literal(1, 32), result, target="0x1900", mnemonic="bl")
    body.end(result)
    return complete(body, 0x1000)


class IntegerExpressions(unittest.TestCase):
    def test_aarch64_argument_view_requires_matching_adjacent_instructions(self):
        caller = {"instructions": [
            dict(address="0x80", text="mov x0,x12"), dict(address="0x84", mnemonic="bl")]}
        provider = {"instructions": [dict(text="sub sp,sp,#0x10"), dict(text="str w0,[sp, #0xc]")]}
        check = integer._narrow_argument
        self.assertTrue(check("arm64", caller, "0x84", provider))
        self.assertFalse(check("amd64", caller, "0x84", provider))
        self.assertFalse(check("arm64", caller, "0x80", provider))
        for ins in ("str x0,[sp, #0xc]", "mov w0,#0x1", "bl 0x100", "add w0,w1,w2"):
            provider["instructions"][1]["text"] = ins
            self.assertFalse(check("arm64", caller, "0x84", provider))
        provider["instructions"][1]["text"] = "madd w8,w0,w8,w9"
        self.assertTrue(check("arm64", caller, "0x84", provider))
        caller["instructions"][0]["address"] = "0x78"
        self.assertFalse(check("arm64", caller, "0x84", provider))

    def test_public_control_coefficients_and_identity_anchor_without_source_mutation(self):
        for _, _, _, a, b, _ in CASES:
            for k, offset, d in (a, b):
                with self.subTest(k=k, offset=offset, d=d):
                    steps = [("INT_MULT", k)]
                    if offset:
                        steps.append(("INT_ADD", offset))
                    steps.append(("INT_RIGHT", d.bit_length() - 1))
                    body = calculation(steps)
                    body["flow"]["operations"][0]["inputs"].reverse()
                    before = deepcopy(body)
                    model, anchors = integer.expression(body)
                    self.assertEqual(model, supplied("x", (k, offset, d))["model"])
                    self.assertEqual(body, before)
                    self.assertEqual(anchors[0], {"rva": "0x100", "opcode": "INT_MULT"})
                    self.assertEqual(anchors[-1]["opcode"], "INT_RIGHT")
                    if not offset:
                        self.assertEqual(anchors[1], {"rva": None, "opcode": "identity"})

    def test_preserve_width_and_decimal_precision_through_copy(self):
        for bits in (8, 16, 32, 64):
            mask = (1 << bits) - 1
            steps = [("INT_AND", mask), ("COPY", None), ("CAST", None), ("INT_SUB", 2), ("INT_DIV", 3)]
            model, anchors = integer.expression(calculation(steps, bits))
            self.assertEqual(model, dict(bits=bits, signed=False,
                                         steps=[["and", str(mask)], ["sub", "2"], ["div", "3"]]))
            self.assertEqual([a["rva"] for a in anchors], ["0x100", "0x10c", "0x110"])

    def test_noncommutative_constant_on_left_is_unsupported(self):
        for op in ("INT_DIV", "INT_LEFT", "INT_RIGHT", "INT_SUB"):
            body = calculation([(op, 3)])
            body["flow"]["operations"][0]["inputs"].reverse()
            with self.subTest(op=op), self.assertRaises(ValueError):
                integer.expression(body)

    def test_abstain_on_unknown_rounding_signedness_and_invalid_divisors_or_shifts(self):
        for op, k in (("INT_DIV", 0), ("INT_SDIV", 3), ("INT_SRIGHT", 2), ("INT_LEFT", 32),
                      ("INT_RIGHT", 33), ("FLOAT_ROUND", None), ("FLOAT_DIV", 4), ("MULTIEQUAL", 2)):
            with self.subTest(op=op), self.assertRaises(ValueError):
                integer.expression(calculation([(op, k)]))

    def test_reject_excessive_or_unrelated_operations_and_multiple_paths(self):
        body = calculation([("INT_ADD", 5)])
        unused = deepcopy(body)
        unused.op("INT_AND", 32, parameter(0, 32), literal(1, 32))
        split = deepcopy(body)
        split["cfg"]["edges"].append({"from": "0", "to": "0"})
        for candidate in [unused, split, calculation([("INT_ADD", 1)] * 33),
                          calculation([("COPY", None)] * 49 + [("INT_ADD", 1)])]:
            with self.assertRaises(ValueError):
                integer.expression(candidate)

    def test_incomplete_or_mismatched_evidence_is_not_a_model(self):
        changes = {
            "clipped rendering": lambda b: b.update(clipped=True),
            "clipped listing": lambda b: b.update(listing_clipped=True),
            "clipped operations": lambda b: b.update(profile_clipped=True),
            "missing High": lambda b: b.update(high_available=False),
            "partial flow": lambda b: b["flow"].update(partial=True),
            "unpaired operation": lambda b: b["flow"]["operations"].append(dict(id="other", inputs=[])),
            "narrow parameter": lambda b: b["parameters"][0].update(size=2),
            "wide result": lambda b: b["high_operations"][0].update(width=64),
            "missing anchor": lambda b: b["instructions"].pop(0),
            "negative RVA": lambda b: b["high_operations"][0].update(address="0xff"),
            "narrow input": lambda b: b["flow"]["operations"][0]["inputs"][1].update(bits=16),
            "two operand kinds": lambda b: b["flow"]["operations"][1]["inputs"][0].update(raw="0x7"),
            "cycle": lambda b: b["flow"]["operations"][1]["inputs"][0].update(source="0x2104:1"),
        }
        for reason, change in changes.items():
            body = calculation([("INT_ADD", 5), ("INT_DIV", 3)])
            change(body)
            with self.subTest(reason=reason), self.assertRaises(ValueError):
                integer.expression(body)


class IntegerProjects(unittest.TestCase):
    def setUp(self):
        self.db = fixture.make_db()
        self.addCleanup(self.db.close)
        self.caller, self.bridge, _ = fixture.parts(False)
        complete(self.caller, 0x1000)
        self.provider = calculation([("INT_MULT", 11), ("INT_ADD", 6), ("INT_DIV", 16)])
        fixture.setup(self.db, (self.caller, self.bridge, self.provider))

    def models(self):
        return integer.variants(self.db, fixture.PID)

    def replace(self, fid, body):
        self.db.execute("UPDATE bodies SET payload=? WHERE fid=?", (fixture.encode(body), fid))

    def test_same_rva_in_two_modules_retains_each_identity_and_saved_selection(self):
        selection = deep_views.select(self.db, fixture.PID, fixture.SUPPLIER, "0x100")
        self.db.commit()
        writes = self.db.total_changes
        result = self.models()
        self.assertFalse(result["partial"])
        self.assertEqual(result["revision"], 0)
        item, = result["variants"]
        link = item["evidence"]["link"]
        self.assertEqual((item["evidence"]["callerBase"], item["evidence"]["calleeBase"]),
                         ("0x1000", "0x2000"))
        self.assertEqual((link["callRva"], link["entryRva"], link["useRva"]), ("0x100", "0x100", "0x104"))
        self.assertEqual((link["callerModule"], link["calleeModule"]), ("a"*64, "b"*64))
        self.assertEqual(item["model"], supplied("x", (11, 6, 16))["model"])
        self.assertIn("original rendering", item["evidence"]["listing"])
        self.assertEqual(writes, self.db.total_changes)
        # Load the committed snapshot in a new connection without a running service.
        db = self.snapshot()
        self.assertEqual(integer.variants(db, fixture.PID), result)
        self.assertEqual(deep_views.status(db, fixture.PID)["selection"], selection["selection"])

    def snapshot(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        self.db.backup(db)
        return db

    def test_return_or_call_argument_requires_one_immediate_consumer(self):
        caller = consumer(send=True)
        self.replace(1, caller)
        item, = self.models()["variants"]
        self.assertEqual(item["evidence"]["link"]["useSlot"], 2)
        changes = {
            "transformation": lambda c: c["high_operations"][1].update(opcode="INT_ADD"),
            "wrong stub": lambda c: c["flow"]["operations"][0].update(target="0x1204"),
            "wide argument": lambda c: c["flow"]["operations"][0]["inputs"][1].update(bits=64),
            "unused return": lambda c: c["flow"]["operations"][1]["inputs"].pop(),
            "missing consumer": lambda c: c["instructions"].pop(1),
            "two uses": lambda c: c["flow"]["operations"][2]["inputs"][1].update(source="0x1100:0"),
            "two widths": lambda c: c["flow"]["operations"][2]["inputs"][1].update(source="0x1100:0", bits=64),
        }
        for reason, change in changes.items():
            other = deepcopy(caller)
            change(other)
            self.replace(1, other)
            with self.subTest(reason=reason):
                self.assertEqual(self.models()["variants"], [])

    def test_ambiguous_unlinked_stale_and_mismatched_projects_return_no_candidate(self):
        for sql in ("UPDATE bindings SET status='ambiguous'", "UPDATE bindings SET status='unresolved'",
                    "UPDATE projects SET linked=0", "UPDATE projects SET status='paused'",
                    "UPDATE edges SET symbol='another' WHERE kind='import'",
                    "UPDATE functions SET status='partial' WHERE fid=3",
                    "UPDATE modules SET architecture='other' WHERE sha256 LIKE 'b%'",
                    "UPDATE members SET name='same'"):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT change")
                self.db.execute(sql)
                result = self.models()
                self.assertTrue(result["partial"])
                self.assertEqual(result["variants"], [])
                self.db.execute("ROLLBACK TO change")
                self.db.execute("RELEASE change")

    def test_duplicate_import_resolution_does_not_duplicate_a_direct_call(self):
        self.db.execute("""INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw)
                           SELECT mid,source,site,target,kind,symbol,library,raw FROM edges WHERE kind='import'""")
        self.db.execute("""INSERT INTO bindings(pid,eid,target_mid,target_rva,status,reason,candidates)
                           SELECT pid,3,target_mid,target_rva,status,reason,candidates FROM bindings WHERE eid=2""")
        self.assertEqual(self.models()["variants"], [])

    def test_relocated_body_must_agree_with_the_selected_entry(self):
        self.replace(3, dict(self.provider, imagebase="0x1000"))
        self.assertEqual(self.models()["variants"], [])

    def test_revision_changes_are_exposed_without_rewriting_the_old_snapshot(self):
        first = self.models()
        self.db.execute("UPDATE projects SET revision=revision+1")
        self.provider["flow"]["operations"][1]["inputs"][1] = literal(7, 32)
        self.replace(3, self.provider)
        second = self.models()
        self.assertEqual((first["revision"], second["revision"]), (0, 1))
        self.assertEqual(first["variants"][0]["model"]["steps"][1], ["add", "6"])
        self.assertEqual(second["variants"][0]["model"]["steps"][1], ["add", "7"])

    def test_too_large_or_incomplete_body_cannot_supply_a_result(self):
        padded = dict(self.provider, padding="x" * integer._MAX_BODY)
        for payload in (fixture.encode(padded), fixture.encode(self.provider)[:-1],
                        fixture.encode(self.provider) + b"trailing", b"not a body"):
            self.db.execute("UPDATE bodies SET payload=? WHERE fid=3", (payload,))
            self.assertEqual(self.models()["variants"], [])
        self.replace(3, dict(self.provider, pseudocode="é" * 8193))
        self.assertEqual(self.models()["variants"], [])

    def test_bounded_query_reads_at_most_64_candidates_and_emits_twelve(self):
        for i in range(65):
            fn = consumer(0x1300 + 16 * i)
            fid = fixture.insert(self.db, "functions", mid=fixture.CALLER, rva=fn["rva"], address=fn["address"],
                                 name="consumer", namespace="", signature="", size=8, exported=1, thunk=0,
                                 entry=0, status="ok")
            fixture.insert(self.db, "bodies", fid=fid, payload=fixture.encode(fn))
            self.db.execute("""INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw)
                               SELECT mid,?,?,target,kind,symbol,library,raw FROM edges WHERE eid=1""",
                            (fn["rva"], fn["rva"]))
        result = self.models()
        self.assertEqual(len(result["variants"]), 12)
        self.assertTrue(result["partial"])
        with patch.object(integer, "_variant", side_effect=ValueError) as read:
            self.assertEqual(self.models()["variants"], [])
            self.assertEqual(read.call_count, 64)


if __name__ == "__main__":
    unittest.main()
