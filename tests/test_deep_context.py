# SPDX-License-Identifier: MIT
"""Synthetic educational display contexts. All are static, including successful examples."""
import unittest
from service import deep_context as dc


class Context(unittest.TestCase):
    def setUp(self):
        self.intent = dict(emitter="lesson", role="draw-rectangle", symbol="read", anchors=["paint", "finish"])
        self.frames = [dict(owner="0x10", steps=[
            ["0x10", "call", "0x15", "0xa0"],
            ["0x15", "call", "0x1a", "0xb0"],
            ["0x1a", "call", "0x1f", "0xc0"],
            ["0x1f", "stop", None, None],
        ])]
        self.refs = [dict(owner="0x10", site=hex(site), symbol=name, target=hex(target),
                          library="", version="", complete=True)
                     for site,name,target in ((16, "read", 160), (21, "paint", 176), (26, "finish", 192))]
        self.providers = [dict(symbol=r["symbol"], module="library", rva=hex(64+i*8),
                               library="", version="", complete=True) for i,r in enumerate(self.refs)]
        self.coverage = dict(emitter="lesson", references=True, providers=True)

    def resolve(self, **kw):
        return dc.resolve(self.intent, self.refs, self.frames, self.providers, self.coverage, **kw)

    def test_path(self):
        result = self.resolve()
        self.assertEqual(result["status"], "supported")
        self.assertEqual(result["scope"], "static-path")
        self.assertTrue(result["partial"])
        self.assertEqual(result["role"], dict(emitter="lesson",site="0x10",symbol="read",role="draw-rectangle"))
        self.assertEqual(result["provider"]["module"], "library")
        self.assertEqual([x["site"] for x in result["witnesses"]], ["0x10","0x15","0x1a"])
        self.assertEqual(result["path"][0]["start"], "0x10")
        self.assertEqual(result["path"][-1]["end"], "0x1a")
        self.assertIsNone(result["path"][-1]["next"])
        self.assertEqual(result, dc.resolve(self.intent, self.refs[::-1], self.frames,
                                            self.providers[::-1], self.coverage))

    def test_label_cannot_establish_a_role(self):
        self.refs = self.refs[:1]
        self.assertIsNone(self.resolve()["role"])
        self.intent["anchors"] = ["paint", "paint"]
        with self.assertRaises(ValueError):
            self.resolve()

    def test_branches_do_not_merge_evidence(self):
        self.frames[0]["steps"] = [
            ["0x10", "if", "0x12", "0x19"],
            ["0x12", "call", "0x17", "0xb0"],
            ["0x17", "jump", None, "0x1e"],
            ["0x19", "call", "0x1e", "0xc0"],
            ["0x1e", "call", "0x23", "0xa0"],
        ]
        for ref, site in zip(self.refs, ("0x1e", "0x12", "0x19")):
            ref["site"] = site
        self.assertIsNone(self.resolve()["role"])
        self.frames[0]["steps"][2][-1] = "0x19"
        self.assertEqual(self.resolve()["status"], "supported")

    def test_revisiting_branch_does_not_create_a_context(self):
        self.frames[0]["steps"] = [
            ["0x10","call","0x15","0xa0"], ["0x15","if","0x17","0x1e"],
            ["0x17","call","0x1c","0xb0"], ["0x1c","jump",None,"0x15"],
            ["0x1e","call","0x23","0xc0"],
        ]
        self.refs[1]["site"], self.refs[2]["site"] = "0x17", "0x1e"
        self.assertIsNone(self.resolve()["role"])

    def test_no_tail_into_another_function(self):
        self.frames[0]["steps"] = self.frames[0]["steps"][:1] + [["0x15","jump",None,"0x30"]]
        self.frames.append(dict(owner="0x30",steps=[
            ["0x30","call","0x35","0xb0"], ["0x35","call","0x3a","0xc0"]]))
        self.refs[1].update(owner="0x30", site="0x30")
        self.refs[2].update(owner="0x30", site="0x35")
        self.assertIsNone(self.resolve()["role"])
        self.frames[0]["steps"][-1] = ["0x15","call","0x1a","0x30"]
        result = self.resolve()
        self.assertEqual(result["status"],"supported")
        self.assertEqual(result["path"][1]["next"],"0x30")

    def test_ambiguous_sites_or_owners(self):
        self.refs.append(dict(self.refs[0],site="0x1f"))
        self.frames[0]["steps"][-1] = ["0x1f","call","0x24","0xa0"]
        self.assertEqual(self.resolve()["status"],"ambiguous")
        self.refs[-1]["owner"] = None
        self.assertIsNone(self.resolve()["role"])

    def test_supplier_conflict(self):
        self.providers.append(dict(self.providers[0],module="other"))
        self.assertIsNone(self.resolve()["role"])
        self.providers.pop()
        self.providers[0].update(version="R_2",library="liba")
        self.refs[0].update(version="R_1",library="liba")
        self.assertIsNone(self.resolve()["role"])
        self.refs[0]["version"] = "R_2"
        self.assertEqual(self.resolve()["status"],"supported")
        self.refs[0]["library"] = "libb"
        self.assertIsNone(self.resolve()["role"])
        self.refs[0]["library"] = "liba"
        self.providers[1]["module"] = self.intent["emitter"]
        self.assertIsNone(self.resolve()["role"])

    def test_wrong_thunk(self):
        self.refs[1]["target"] = "0xe0"
        self.assertIsNone(self.resolve()["role"])

    def test_unproven_and_incomplete(self):
        self.refs[2]["complete"] = False
        self.assertIsNone(self.resolve()["role"])
        self.refs[2]["complete"] = True
        self.coverage["references"] = False
        self.assertIsNone(self.resolve()["role"])
        self.coverage.update(references=True,providers=False)
        self.assertIsNone(self.resolve()["role"])

    def test_cancel(self):
        with self.assertRaises(InterruptedError):
            self.resolve(cancelled=lambda:True)

    def test_external_thunk_is_not_a_local_frame(self):
        self.frames[0]["steps"] = self.frames[0]["steps"][:1] + [["0x15","call","0x1a","0x30"]]
        self.frames.append(dict(owner="0x30",steps=[
            ["0x30","call","0x35","0xb0"], ["0x35","call","0x3a","0xc0"]]))
        self.refs[1].update(owner="0x30", site="0x30")
        self.refs[2].update(owner="0x30", site="0x35")
        self.refs.append(dict(self.refs[0],symbol="other", site="0x15", target="0x30"))
        self.assertIsNone(self.resolve()["role"])

    def test_no_token_without_real_declared_scope(self):
        inv=dict(ready=True,total=1,files=[
            dict(idx=0,kind="ELF",status="stored",sha256="f"*64,size=7,received=7)])
        self.assertIsNone(dc.declared_scope(dict(inv,run_records=[1]))["value"])
        self.assertIsNone(dc.declared_scope(dict(inv,total=True))["value"])
        self.assertIsNone(dc.declared_scope(dict(inv,files=[dict(inv["files"][0],received=True)]))["value"])

    def test_no_overlapping_ownership(self):
        self.frames.append(dict(owner="0x11",steps=[["0x11","stop",None,None]]))
        with self.assertRaises(ValueError):
            self.resolve()

    def test_budget(self):
        self.assertEqual(dc.resolve(self.intent,self.refs*1500,self.frames,self.providers,
                                    self.coverage)["reason"],"input-limit")
        self.assertEqual(dc.resolve(self.intent,self.refs,self.frames*90,self.providers,
                                    self.coverage)["reason"],"input-limit")

    def test_same_target_conflicting_import_names(self):
        self.frames[0]["steps"][1][-1]="0xa0"
        self.refs[1]["target"]="0xa0"
        self.assertIsNone(self.resolve()["role"])

    def test_supplier_duplicate(self):
        self.providers.append(dict(self.providers[0],rva="0x69"))
        self.assertEqual(self.resolve()["status"],"ambiguous")

    def test_suppliers_partial_or_same_exact(self):
        self.providers.append(dict(self.providers[1]))
        self.assertEqual(self.resolve()["status"],"supported")
        self.providers[-1].update(complete=False)
        self.assertIsNone(self.resolve()["role"])

    def test_cross_image(self):
        self.coverage["emitter"]="other"
        with self.assertRaises(ValueError):
            self.resolve()
        self.coverage["emitter"]="lesson"
        self.frames[0]["emitter"]="other"
        with self.assertRaises(ValueError):
            self.resolve()

    def test_missing_next_instruction(self):
        self.frames[0]["steps"][1][2]="0x19"
        self.assertIsNone(self.resolve()["role"])

    def test_no_callee_return_join(self):
        self.frames[0]["steps"] = [
            ["0x10","call","0x15","0xa0"], ["0x15","call","0x1a","0x30"],
            ["0x1a","call","0x1f","0xc0"]]
        self.frames.append(dict(owner="0x30",steps=[
            ["0x30","call","0x35","0xb0"], ["0x35","stop",None,None]]))
        self.refs[1].update(owner="0x30", site="0x30")
        self.assertIsNone(self.resolve()["role"])

    def test_no_fake_scope(self):
        sample = dict(idx=0,kind="ELF",status="stored",sha256="e"*64,size=7,received=7)
        inv = dict(ready=True,total=1,files=[sample])
        self.assertEqual(dc.declared_scope(inv)["value"], {"reason":"no-run-record"})
        for bad in (dict(inv,ready=False),dict(inv,total=0),dict(inv,total=2),
                    dict(inv,files=[dict(sample,kind="record")]),dict(inv,files=[dict(sample,status="queued")]),
                    dict(inv,files=[dict(sample,received=1)]),dict(inv,files=[dict(sample,idx=1)])):
            self.assertIsNone(dc.declared_scope(bad)["value"])

    def test_preview(self):
        image = dict(status="preview",origin="Capstone 5.0.9",unwind=True,fragmentable=True,rva="0x10",
                     candidate=dict(rva="0x10",size_conflict=False),
                     instructions=[dict(rva="0x10",mnemonic="call",bytes="e8 8b 00 00 00"),
                                   dict(rva="0x15",mnemonic="jne",bytes="75 03"),
                                   dict(rva="0x17",mnemonic="ret",bytes="c3")])
        self.assertEqual(dc.preview_frame(image), dict(owner="0x10",steps=[
            ["0x10","call","0x15","0xa0"], ["0x15","if","0x17","0x1a"], ["0x17","stop",None,None]]))
        for bad in (dict(image,unwind=False),dict(image,origin="arithmetic"),dict(image,fragmentable=False)):
            with self.assertRaises(ValueError):
                dc.preview_frame(bad)


if __name__=="__main__":
    unittest.main()
