# SPDX-License-Identifier: MIT
"""Checks for the finite-range native controls and their scoring boundaries."""
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import shutil
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = spec_from_file_location("width_bench", ROOT / "tools/width_bench.py")
bench = module_from_spec(spec)
spec.loader.exec_module(bench)


class WidthBenchTests(unittest.TestCase):
    def test_frozen_table_matches_generator_and_withheld_models_are_absent(self):
        table = (ROOT / "docs/WIDTH_BENCH.md").read_text(encoding="utf8")
        frozen = table.split("\n\n## Reproduce")[0] + "\n"
        self.assertEqual(hashlib.sha256(frozen.encode()).hexdigest(),
                         "2ed6b328606ff5cdec7a2273d1bd82b00d2be07e366f1546369096b49ccb1c16")
        lines = [line for line in frozen.splitlines() if line.startswith("| ") and line[2].isdigit()]
        self.assertEqual(len(lines), 12)
        self.assertEqual(len(lines), len(bench.CASES))
        for i, (line, case) in enumerate(zip(lines, bench.CASES), 1):
            key, context, domain, left, right, condition = (s.strip() for s in line.strip("|").split("|"))
            unit, lo, hi, a, b, withheld = case
            self.assertEqual(key, f"{i:02d}")
            self.assertTrue(context.endswith(unit))
            self.assertEqual(domain, f"{lo}–{hi}")
            self.assertEqual(left, ",".join(map(str, a)))
            self.assertEqual(right, ",".join(map(str, b)))
            self.assertEqual(withheld, condition == "B model withheld")
            if withheld:
                self.assertEqual(bench.supplied("B", None), {"id": "B"})

    def test_changed_numbers_are_insufficient_for_a_strict_explanation(self):
        truth = [("9", "7", "8")]
        row = dict(input="9", a="7", b="8", kind="different", origin="model")
        data = dict(rows=[row], first="9", matched=0, different=1, unknown=0)
        self.assertEqual(bench.assess(data, truth, False), ("partial", True))
        self.assertEqual(bench.assess(data, truth, True), ("incorrect", True))
        for update in (dict(origin="observed"), dict(a="6"), dict(kind="equal")):
            bad = dict(data, rows=[dict(row, **update)])
            self.assertEqual(bench.assess(bad, truth, False), ("incorrect", True))
        self.assertEqual(bench.assess(dict(data, rows=[]), truth, False), ("incorrect", False))

    def test_negative_control_needs_complete_coverage(self):
        truth = [("6", "7", "7")]
        row = dict(input="6", a="7", b="7", kind="equal", origin="model")
        exact = dict(rows=[row], first=None, matched=1, different=0, unknown=0)
        self.assertEqual(bench.assess(exact, truth, False), ("strict", True))
        row.update(kind="unknown", b=None, origin="unknown")
        missing = dict(exact, matched=0, unknown=1)
        self.assertEqual(bench.assess(missing, truth, False), ("partial", False))
        self.assertEqual(bench.assess(missing, truth, True), ("justified abstention", False))

    def test_reject_tampered_predictions_before_reading_the_oracle(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            bench.save(root / "predictions.json", {})
            (root / "predictions.sha256").write_text("0" * 64 + "  predictions.json\n")
            with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
                bench.score(root)

    def test_timeout_stays_in_denominator(self):
        row = bench.score_pair({"failure": "timeout"}, [], False)
        self.assertEqual(row["status"], "timeout")
        self.assertEqual(row["joint_success"], 0)
        self.assertEqual(row["planned_trials"], 20)

    @unittest.skipUnless(shutil.which("node"), "Node required for the actual Studio model")
    def test_prediction_needs_no_oracle_and_stops_at_uint32_max(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pair = dict(A=bench.supplied("A", (3, 0, 4)), B=bench.supplied("B", (3, 12, 4)),
                        lo=4294967295, hi=4294967295)
            bench.save(root / "models.json", {"04": pair})
            bench.predict(root)
            result = bench.read(root / "predictions.json")["pairs"]["04"]
            score = bench.score_pair(result, [("4294967295", "1073741823", "2")], False)
            self.assertEqual(score["joint_success"], 20)
            self.assertEqual(score["status"], "partial")
            self.assertEqual(score["false_confident"], 0)
            with self.assertRaises(FileExistsError):
                bench.predict(root)


if __name__ == "__main__":
    unittest.main()
