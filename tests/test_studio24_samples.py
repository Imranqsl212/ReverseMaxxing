# SPDX-License-Identifier: MIT
"""Reproducible comparison corpus and independent expression benchmark."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "tools/studio" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


samples = load("compare_samples")
expressions = load("expression_bench_24")


class Samples(unittest.TestCase):
    @unittest.skipUnless(samples.compiler(), "A C compiler is needed for the original sample programs")
    def test_optimization_levels_and_changed_variant(self):
        report = samples.run(samples.compiler())["cases"]
        self.assertTrue(all(row["optimization_outputs_match"] for row in report.values()))
        self.assertGreater(report["image"]["changed_variant_differences"], 0)
        for mode in ("audio", "text", "number"):
            self.assertEqual(report[mode]["changed_variant_differences"], 0)

    def test_expression_recovery_and_abstention_on_generated_records(self):
        report = expressions.run(40, 24)
        self.assertEqual(report["exact"], 40)
        self.assertEqual(report["negative_rejected"], 120)
        self.assertEqual(report["negative_accepted"], 0)
        self.assertEqual(report["wrong"], 0)
