# SPDX-License-Identifier: MIT
"""Rate listing and C availability independently of optional evidence overlays."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "port/independent"), *sys.path]):
    from service.deep_quality import classify


def body(**changes):
    row = {"rva": "0x4000", "address": "0x104000", "status": "ok", "reason": "",
           "thunk": False, "listing_clipped": False, "clipped": False, "evidence_limits": [],
           "instructions": [{"address": "0x104000", "mnemonic": "RET", "text": "RET", "bytes": "c3"}],
           "pseudocode": "int width(void)\n{\n  return 3;\n}\n"}
    row.update(changes)
    return row


class RenderingQuality(unittest.TestCase):
    def test_empty_external_thunk_preserves_original_outcome_and_rendering_on_replay(self):
        code = ("/* WARNING: Control flow encountered bad instruction data */\n"
                "void paint_width(void) {\n"
                "  /* WARNING: Bad instruction - Truncating control flow here */\n"
                "  halt_baddata();\n}\n")
        original = body(thunk=True, instructions=[], pseudocode=code, evidence_limits=["flow-partial"],
                        signature="undefined paint_width(void)", type_info={"return": "void"})
        snapshot = deepcopy(original)
        result = classify(original)
        self.assertEqual(original, snapshot)
        self.assertEqual((result["engine_status"], result["engine_reason"]), ("ok", ""))
        self.assertEqual((result["status"],result["reason"]), ("partial", "no-instruction-listing"))
        self.assertEqual(result["quality_flags"], ["no-instruction-listing", "bad-instruction-data"])
        self.assertEqual(result["evidence_limits"], ["flow-partial", *result["quality_flags"]])
        for key in ("signature","pseudocode","thunk","instructions","type_info"):
            self.assertEqual(result[key], original[key])
        self.assertEqual(classify(result), result)

    def test_bad_data_in_partial_source_and_placeholder_only_source(self):
        for code in ("void width(void) { halt_baddata(); }",
                     "int width(int n){ n++; /* WARNING: Bad instruction - Truncating control flow here */\n"
                     "  halt_baddata(); }",
                     "/* WARNING: Control flow encountered bad instruction data */\nint width(void) { return 3; }"):
            with self.subTest(code=code):
                observed = classify(body(pseudocode=code))
                self.assertEqual((observed["status"],observed["reason"]), ("partial", "bad-instruction-data"))

    def test_listing_and_pseudocode_limits_are_independent(self):
        for update, reason in (({"instructions":[]}, "no-instruction-listing"),
                               ({"listing_clipped":True}, "listing-partial"),
                               ({"evidence_limits":["listing-partial"]}, "listing-partial"),
                               ({"pseudocode":"int width(void) { return ", "clipped":True}, "pseudocode-limit"),
                               ({"pseudocode":"/* no C */"}, "no-pseudocode"),
                               ({"pseudocode":"int width(void); /* { } */"}, "prototype-only"),
                               ({"pseudocode":"int width(void) { return 3;"}, "invalid-pseudocode-body")):
            with self.subTest(update=update):
                result = classify(body(**update))
                self.assertEqual(result["status"], "partial")
                self.assertEqual(result["quality_flags"], [reason])
                self.assertEqual(result["reason"], reason)
                self.assertEqual(classify(result), result)

    def test_optional_overlays_inferred_signatures_and_real_thunks_stay_separate(self):
        for code in (
            "int halt_baddata(void){return 1;}",
            'char *width(void){return "/* WARNING: Bad instruction */ and }";}',
            r'char *text(void){return " \" } ";}',
            "int width(void){return '{';} // }",
            "int width(void){ /* annotation */ return 0; }",
            "void width(void) { /* WARNING: Treating indirect jump as call */ (*pointer)(); return; }",
            "void width(void) { /* WARNING: Subroutine does not return */ finish(); }",
            "void width(void) {}",
        ):
            with self.subTest(code=code):
                saved = body(thunk=True, pseudocode=code, signature="undefined width(void)",
                             evidence_limits=["flow-partial", "line-map-partial", "type-catalog-unavailable"])
                result = classify(saved)
                self.assertEqual((result["status"],result["quality_flags"]), ("ok", []))
                self.assertTrue(result["thunk"])

    def test_existing_failures_and_primary_limit_remain_visible(self):
        for status, reason in (("skipped","not-supported"), ("error","decompile-failed"),
                               ("partial","pseudocode-limit")):
            with self.subTest(status=status):
                saved = body(status=status, reason=reason, instructions=[], pseudocode="", clipped=status=="partial")
                result = classify(saved)
                self.assertEqual((result["status"],result["reason"]), (status, reason))
                self.assertEqual((result["engine_status"],result["engine_reason"]), (status, reason))
                self.assertEqual(classify(result), result)
