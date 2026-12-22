# SPDX-License-Identifier: MIT
"""One argument through an explicit import bridge. All fixtures are local."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import zlib

TESTS = Path(__file__).resolve().parent
SOURCE = TESTS.parent / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), str(TESTS), *sys.path]):
    from service import deep_compare, deep_facts, deep_views
    from service.deep_index import dump, identity
    from test_deep_facts_observations import Body, literal, parameter
    from test_deep_facts_results import insert, make_db, PID


PROFILE = "sample"
CALLER = identity(PROFILE, "a" * 64, "arm64", "Mach-O")
SUPPLIER = identity(PROFILE, "b" * 64, "arm64", "Mach-O")
LIB = "libcolor.dylib"


def insn(address, text, data):
    return dict(address=hex(address), text=text, mnemonic=text.split()[0], bytes=data)


def parts(mask=True, bits=32):
    caller = Body(0x1100, bits)
    param = parameter(0, bits)
    if mask:
        param = caller.op("INT_AND", bits, param, literal(3, bits))
        caller["instructions"][-1] = (insn(0x1100, "and w0,w0,#0x3", "00 04 00 12") if bits == 32 else
                                      insn(0x1100, "and x0,x0,#0x3", "00 04 40 92"))
    call = caller.op("CALL", 32, {"bits": 64}, param, target="0x1200")
    site = 0x1104 if mask else 0x1100
    caller["instructions"][-1] = insn(site, "bl 0x00001200", "3f 00 00 94" if mask else "40 00 00 94")
    caller.end(call)
    caller["instructions"][-1] = insn(site + 4, "ret", "c0 03 5f d6")

    bridge = dict(address="0x1200", rva="0x200", imagebase="0x1000", status="ok", instructions=[
        insn(0x1200, "adrp x16,0x2000", "10 00 00 b0"),
        insn(0x1204, "ldr x16,[x16]", "10 02 40 f9"),
        insn(0x1208, "br x16", "00 02 1f d6")])

    target = Body(0x2100, bits)
    compare = target.op("INT_LESS", 8, literal(7, bits), parameter(0, bits))
    target.end(target.op("INT_ZEXT", 32, compare))
    target["instructions"] = [insn(0x2100, "cmp w0,#0x8", "1f 20 00 71"),
                              insn(0x2104, "cset w0,cs", "e0 37 9f 1a"),
                              insn(0x2108, "ret", "c0 03 5f d6")]
    for body, base in ((caller, 0x1000), (target, 0x2000)):
        body.update(imagebase=hex(base), rva=hex(int(body["address"], 16) - base))
        for key in ("module", "module_sha256", "architecture"):
            body.pop(key)
    return caller, bridge, target


def encode(data):
    return zlib.compress(dump(data).encode())


def setup(db, records):
    for rank, mid, name, sha, base in ((0, CALLER, "colors.dylib", "a", "0x1000"),
                                       (1, SUPPLIER, LIB, "b", "0x2000")):
        metadata = dump({"imagebase": base, "install_name": name})
        insert(db, "modules", mid=mid, sha256=sha*64, format="Mach-O", profile=PROFILE, metadata=metadata,
               architecture="arm64", size=4096, known=2-rank, successful=2-rank, stage="complete")
        insert(db, "members", pid=PID, mid=mid, name=name, rank=rank, reused=0)
    for i, record in enumerate(records):
        fid = insert(db, "functions", mid=SUPPLIER if i == 2 else CALLER, rva=record["rva"],
                     address=record["address"], name="shade" if i else "card", namespace="",
                     signature="", size=4*len(record["instructions"]), exported=int(i != 1),
                     thunk=int(i == 1), entry=0, status="ok")
        insert(db, "bodies", fid=fid, payload=encode(record))
    site = hex(int(records[0]["instructions"][-2]["address"], 16) - 0x1000)
    for kind, source, offset, dest, library, origin in (
            ("direct", "0x100", site, "0x200", "", "Ghidra call flow"),
            ("import", "0x200", "0x200", None, LIB, "Ghidra thunk")):
        link = dict(kind=kind, source=source, site=offset, target=dest, library=library, symbol="shade")
        raw = dict(link, origin=origin, via_thunk="0x200", computed=False, version="", ordinal=None)
        if kind == "direct":
            raw.update(default_flow="call", flow_override="NONE", instruction_mnemonic="bl")
        else:
            raw.update(declaration="Mach-O nlist")
        edge = insert(db, "edges", mid=CALLER, raw=dump(raw), **link)
    candidate = dict(mid=SUPPLIER, rva="0x100", library=LIB, library_origin="install-name", symbol="shade",
                     known_function=True, catalog_status="ready", architecture="arm64", format="Mach-O")
    declaration = dict(library=LIB, symbol="shade", origin="Mach-O nlist")
    result = dict(status="linked", target_mid=SUPPLIER, target_rva="0x100", candidates=[candidate],
                  declarations=[declaration], truncated=False, conflicts=[], reason="exercise")
    insert(db, "bindings", eid=edge, pid=PID, target_mid=SUPPLIER, target_rva="0x100",
           status="linked", reason="exercise", candidates=dump(result))
    db.commit()


def paths(view):
    return [item for item in view["body"]["observations"]["items"] if item["kind"] == "provider-argument"]


class ProviderArgument(unittest.TestCase):
    def start(self, masked=True, bits=32):
        self.db = make_db()
        self.addCleanup(self.db.close)
        self.records = parts(masked, bits)
        setup(self.db, self.records)

    def detail(self, refine=True):
        return deep_views.detail(self.db, PID, CALLER, "0x100", refine=refine)

    def test_masked_input_preserves_the_original_comparison(self):
        self.start()
        view = self.detail()
        self.assertTrue(view["outgoing"][0]["status"] == "linked")
        self.assertEqual(view["body"]["facts"]["calls"][0]["arguments"][0]["source"], "0x1100:0")
        self.assertEqual(len(paths(view)), 1, "The local call and provider comparison should be joined.")
        record, = paths(view)
        self.assertEqual(record["scope"], "argument-use-only")
        self.assertEqual(record["transfer"], "mask")
        self.assertEqual(record["source"]["module"], CALLER)
        self.assertEqual((record["call"]["address"], record["call"]["site"]), ("0x1104", "0x104"))
        self.assertEqual((record["bridge"]["rva"], record["bridge"]["edge"]), ("0x200", 2))
        self.assertEqual(record["target"]["module"], SUPPLIER)
        self.assertEqual((record["target"]["rva"], record["target"]["address"]), ("0x100", "0x2100"))
        self.assertEqual(record["mask"]["range"], ["0", "3"])
        use, = record["uses"]
        self.assertEqual((use["operation"], use["opcode"], use["parameter_input"], use["constant"]),
                         ("0x2100:0", "INT_LESS", 1, "0x7"))
        self.assertEqual(use["condition"], "false")

    def test_detail_binds_instruction_windows_to_current_image_even_without_refinement(self):
        self.start()
        for refine in (True, False):
            for mid, rva, sha in ((CALLER, "0x100", "a"), (CALLER, "0x200", "a"),
                                  (SUPPLIER, "0x100", "b")):
                row = deep_views.detail(self.db, PID, mid, rva, refine=refine)["function"]
                self.assertEqual((row["module_sha256"], row["architecture"], row["format"]),
                                 (sha * 64, "arm64", "Mach-O"))

    def update(self, index, value):
        self.db.execute("UPDATE bodies SET payload=? WHERE fid=?", (encode(value), index + 1))

    def query(self, refine=True):
        log = []
        self.db.set_trace_callback(log.append)
        try:
            view = self.detail(refine)
        finally:
            self.db.set_trace_callback(None)
        return paths(view), [q for q in log if "length(b.payload)" in q]

    def test_forwarded_parameter_has_no_implied_range(self):
        self.start(False)
        items, reads = self.query()
        self.assertEqual(len(reads), 2)
        record, = items
        self.assertEqual((record["caller_parameter"], record["callee_parameter"], record["bits"]), (0, 0, 32))
        self.assertIsNone(record["mask"])
        self.assertEqual(record["transfer"], "forwarded")
        self.assertEqual(record["uses"][0]["condition"], "unknown")

    def test_no_changes_to_inputs_declarations_or_static_comparisons(self):
        self.start()
        writes = self.db.total_changes
        view = self.detail()
        self.assertEqual(writes, self.db.total_changes)
        self.assertEqual(len(paths(view)), 1)
        original = self.records[0]
        self.assertEqual(deep_views.body(self.db, PID, CALLER, "0x100"), original)
        self.assertEqual(view["body"]["facts"], deep_facts.refine(original))
        self.assertEqual(view["body"]["parameters"], original["parameters"])
        self.assertEqual(view["body"]["type_info"], original["type_info"])
        before = dict(original, facts=deep_facts.refine(original), name="card", module_sha256="a"*64)
        after = dict(view["body"], name="card", module_sha256="b"*64)
        report = deep_compare.compare(before, after)
        self.assertNotEqual(report["status"], "changed")
        self.assertFalse(report["differences"])
        self.assertNotIn("inferred", paths(view)[0])
        self.assertLess(len(dump(paths(view)[0])), 4096)

    def test_disabled_drops_cached_observations_without_extra_reads(self):
        self.start()
        previous = self.detail()["body"]["observations"]
        self.update(0, dict(self.records[0], observations=previous))
        for flag in (False, 0, None):
            self.assertEqual(self.query(flag), ([], []))
        self.db.execute("UPDATE projects SET linked=0")
        self.assertEqual(self.query(), ([], []))

    def test_no_argument_path_for_changed_data_or_unsupported_use(self):
        self.start()
        cases = [
            (0, ("flow", "partial"), True),
            (0, ("flow", "operations", 1, "target"), "0x1204"),
            (0, ("flow", "operations", 1, "inputs", 1), dict(bits=32, source="0x1100:0", parameter=0)),
            (0, ("flow", "operations", 0, "inputs", 0, "path"), ["CAST"]),
            (0, ("flow", "operations", 0, "inputs", 1, "raw"), "0x5"),
            (0, ("high_operations", 0, "opcode"), "SUBPIECE"),
            (0, ("high_operations", 0, "block"), "2"),
            (0, ("high_operations", 1, "opcode"), "CALLIND"),
            (0, ("instructions", 0, "bytes"), "00 00 00 12"),
            (0, ("instructions", 1, "bytes"), "40 00 00 94"),
            (0, ("instructions", 1, "text"), "bl 0x1200 foreign"),
            (1, ("instructions", 0, "text"), "adrp x0,0x2000"),
            (1, ("instructions", 1, "bytes"), "00 02 40 f9"),
            (1, ("instructions", 2, "text"), "br x17"),
            (1, ("listing_clipped",), True),
            (2, ("high_operations", 0, "opcode"), "INT_SLESS"),
            (2, ("high_operations", 0, "opcode"), "MULTIEQUAL"),
            (2, ("flow", "operations", 0, "inputs", 0, "raw"), "0x8"),
            (2, ("flow", "operations", 0, "inputs", 1, "bits"), 16),
            (2, ("flow", "operations", 0, "inputs", 1, "path"), ["CAST"]),
            (2, ("instructions", 0, "bytes"), "1f 10 00 71"),
            (2, ("instructions", 0, "text"), "cmp w0,#0xc"),
            (2, ("imagebase",), "0x1000"),
            (2, ("module",), CALLER),
            (2, ("parameter_counts", "database"), 2),
            (2, ("type_info", "types", 1, "signed"), True),
            (2, ("type_info", "variables", 1, "source"), "user"),
            (2, ("status",), "partial"),
        ]
        for index, trail, changed in cases:
            self.db.rollback()
            with self.subTest(index=index, path=trail, changed=changed):
                value = deepcopy(self.records[index])
                point = value
                for key in trail[:-1]:
                    point = point[key]
                point[trail[-1]] = changed
                self.update(index, value)
                self.assertEqual(paths(self.detail()), [])

    def test_duplicate_or_uncertain_binding_never_selects_an_alternative(self):
        self.start()
        changes = [
            ("UPDATE bindings SET status='possible'", ()),
            ("UPDATE bindings SET target_mid=?", (CALLER,)),
            ("UPDATE bindings SET target_rva='0x101'", ()),
            ("UPDATE edges SET symbol='other' WHERE eid=2", ()),
            ("UPDATE edges SET site='0x201' WHERE eid=2", ()),
            ("UPDATE edges SET target='0x100' WHERE eid=2", ()),
            ("UPDATE functions SET thunk=0 WHERE fid=2", ()),
            ("UPDATE functions SET thunk=1 WHERE fid=3", ()),
            ("UPDATE modules SET sha256=? WHERE mid=?", ("e"*64, SUPPLIER)),
            ("UPDATE modules SET blocked=1 WHERE mid=?", (SUPPLIER,)),
            ("UPDATE modules SET profile='other' WHERE mid=?", (SUPPLIER,)),
            ("DELETE FROM members WHERE mid=?", (SUPPLIER,)),
            ("INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw) "
             "SELECT mid,source,site,target,kind,symbol,library,raw FROM edges WHERE eid=2", ()),
        ]
        for sql, args in changes:
            self.db.rollback()
            with self.subTest(sql=sql):
                self.db.execute(sql, args)
                self.assertEqual(paths(self.detail()), [])
                self.db.rollback()
        base = json.loads(self.db.execute("SELECT candidates FROM bindings").fetchone()[0])
        for changed in (dict(candidates=base["candidates"]*2), dict(truncated=True), dict(conflicts=["ambiguous"]),
                        dict(status="possible"), dict(target_mid=CALLER), dict(declarations=[]),
                        dict(candidates=[dict(base["candidates"][0], library_origin="file-name")])):
            with self.subTest(change=list(changed)):
                self.db.rollback()
                self.db.execute("UPDATE bindings SET candidates=?", (dump(dict(base, **changed)),))
                self.assertEqual(paths(self.detail()), [])
                self.db.rollback()

    def test_bounded_even_if_large_or_corrupt(self):
        self.start()
        for payload in (b"invalid", b"z"*65537, zlib.compress(b" "*(256*1024+1)), encode(self.records[2])+b"extra"):
            with self.subTest(length=len(payload)):
                self.db.execute("UPDATE bodies SET payload=? WHERE fid=3", (payload,))
                self.assertEqual(paths(self.detail()), [])
        self.db.rollback()
        self.db.execute("UPDATE edges SET raw=? WHERE eid=2", (" "*8193,))
        self.assertEqual(self.query(), ([], []))
        self.db.rollback()
        self.db.execute("UPDATE edges SET raw=replace(raw, '0x200', '0x300') WHERE eid=1")
        self.assertEqual(self.query(), ([], []))


    def test_independent_truth_table_for_masks_orders_and_boundaries(self):
        # Enumerate all bit patterns of the masked operand, independently
        # of any interval logic in the service. Include cutoff equality.
        for bits in (32, 64):
            self.start(bits=bits)
            reg, suffix = ("w0", "71") if bits == 32 else ("x0", "f1")
            for cutoff in (1, 2, 3, 4, 5, 8):
                for op in ("INT_LESS", "INT_LESSEQUAL"):
                    for slot in (0, 1):
                        with self.subTest(bits=bits, cutoff=cutoff, opcode=op, parameter=slot):
                            subject = deepcopy(self.records[2])
                            if op == "INT_LESS":
                                limit = cutoff if slot == 0 else cutoff-1
                            else:
                                limit = cutoff-1 if slot == 0 else cutoff
                            args = [parameter(0, bits), literal(limit, bits)]
                            subject["flow"]["operations"][0]["inputs"] = args[::-1] if slot else args
                            subject["high_operations"][0]["opcode"] = op
                            subject["instructions"][0] = insn(0x2100, f"cmp {reg},#{hex(cutoff)}",
                                                              f"1f {cutoff * 4:02x} 00 {suffix}")
                            self.update(2, subject)
                            record, = paths(self.detail())
                            use, = record["uses"]
                            results = set()
                            for x in range(256):
                                a, b = (limit, x & 3) if slot else (x & 3, limit)
                                results.add(a < b if op == "INT_LESS" else a <= b)
                            expected = "unknown" if len(results) > 1 else str(results.pop()).lower()
                            self.assertEqual((record["bits"], use["parameter_input"], use["constant"]),
                                             (bits, slot, hex(limit)))
                            self.assertEqual(use["condition"], expected)

    def test_projection_requires_matching_width_at_both_ends(self):
        self.start()
        target = parts(bits=64)[2]
        target["instructions"][0] = insn(0x2100, "cmp x0,#0x8", "1f 20 00 f1")
        self.update(2, target)
        self.assertEqual(paths(self.detail()), [])

    def test_other_observations_keep_priority_and_disabled_reads_stay_empty(self):
        self.start()
        caller = self.records[0]
        caller["instructions"][0] = insn(0x1100, "and w0,w0,#0xff", "00 1c 00 12")
        caller["flow"]["operations"][0]["inputs"][1] = literal(255, 32)
        self.update(0, caller)
        item, path = self.detail()["body"]["observations"]["items"]
        self.assertEqual((item["kind"], item["retained_bits"]), ("input-mask", 8))
        self.assertEqual(path["uses"][0]["condition"], "unknown")
        self.db.execute("UPDATE bindings SET status='unresolved'")
        self.assertEqual(self.detail()["body"]["observations"]["items"], [item])
        self.assertEqual(self.query(False), ([], []))
