# SPDX-License-Identifier: MIT
"""Portable checks for the CreasePrint classroom project. No compiler required."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


EXAMPLE = Path(__file__).resolve().parents[1] / "examples" / "creaseprint"


def load(name):
    spec = spec_from_file_location(f"creaseprint_{name}", EXAMPLE / f"{name}.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


verify = load("verify")


def sample(variant):
    return ("\n".join(verify.expected(variant)) + "\n").encode("ascii")


class CreasePrint(unittest.TestCase):
    def test_fixed_arithmetic_and_boundary_controls(self):
        inputs = verify.controls()
        self.assertEqual((len(inputs), verify.CHECKS), (32, 192))
        index = {row[0]: row[1:] for row in inputs}
        self.assertEqual(index[11], [24, 18, 18, 24, 18, 11])
        self.assertEqual(index[27], [24, 24, 18, 24, 18, 27])
        self.assertEqual(index[2**32-1], [24, 24, 18, 24, 24, 31])
        self.assertEqual(sample("A"), sample("Aprime"))
        self.assertEqual(sample("A"), sample("layout"))
        self.assertNotEqual(sample("A"), sample("B"))

    def test_all_function_differences_and_reverse_direction(self):
        output = {v: verify.transcript(sample(v), v) for v in verify.VARIANTS}
        expected = dict(row_height=4, header_height=4, folded_height=0, ribbon_height=10,
                        grid_phase=0, mark_column=0)
        for first, second in verify.PAIRS:
            for name in verify.COLUMNS:
                rows = list(zip(output[first][name], output[second][name]))
                self.assertTrue(all(a["input"] == b["input"] for a, b in rows))
                n = sum(a["output"] != b["output"] for a, b in rows)
                self.assertEqual(n, expected[name] if "B" in (first, second) else 0)

    def test_reject_incomplete_reordered_or_wrong_input(self):
        data = sample("A")
        lines = data.splitlines(keepends=True)
        changed = lines[0]+lines[2]+lines[1]+b"".join(lines[3:])
        for value in [data[:-1], data+lines[-1], changed, sample("B"), data.replace(b"4294967295", b"-1")]:
            with self.subTest(size=len(value)):
                with self.assertRaises(ValueError):
                    verify.transcript(value, "A")
        self.assertEqual(verify.transcript(data, "A"), verify.transcript(data.replace(b"\n", b"\r\n"), "A"))

    def test_declared_libraries_and_loader_paths(self):
        lib = ["@rpath/libcreasegrid.dylib"]
        view = ["@rpath/libcreaseview.dylib"]
        verify.validate_links("creaseview", "A", view, lib, ["@loader_path"], [])
        verify.validate_links("probe", "B", [], view + lib, ["@executable_path/../../images/B"], ["/usr/lib/dyld"])
        for changed in ([], view, lib*2, lib+["other.dylib"]):
            with self.assertRaises(ValueError):
                verify.validate_links("creaseview", "A", view, changed, ["@loader_path"], [])
        with self.assertRaises(ValueError):
            verify.validate_links("probe", "B", [], view+lib, ["@executable_path/../../images/A"], ["/usr/lib/dyld"])
        with self.assertRaises(ValueError):
            verify.image(b"Bad header", "A", "probe")

    def test_source_stamp_and_answer_table_must_match(self):
        files = verify.sources()
        with tempfile.TemporaryDirectory() as target:
            folder = Path(target)
            for name, data in files.items():
                verify.write_new(folder / name, data)
            self.assertEqual(verify.inventory(folder), set(files))
            self.assertEqual(verify.sources(folder), files)
            answers = folder / "answers.csv"
            with self.assertRaises(FileExistsError):
                verify.write_new(answers, b"replacement")
            with self.assertRaises(ValueError):
                verify.read(answers, len(files["answers.csv"]) - 1)
            answers.write_bytes(files["answers.csv"].replace(b"11,24,18,", b"11,24,24,"))
            with self.assertRaisesRegex(ValueError, "answers.csv"):
                verify.sources(folder)

    @unittest.skipIf(sys.platform == "win32", "Local symlinks can require elevation on Windows")
    def test_inventory_stops_at_a_directory_link(self):
        with tempfile.TemporaryDirectory() as target:
            folder = Path(target) / "observations"
            folder.mkdir()
            (folder / "alias").symlink_to(folder, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "Links"):
                verify.inventory(folder)

    def test_guarded_builder_never_runs_an_unknown_program_or_overwrites(self):
        with patch.dict(sys.modules, {"verify": verify}), patch.object(sys, "path", sys.path.copy()):
            builder = load("build")
        with tempfile.TemporaryDirectory() as target, patch.object(builder.subprocess, "run") as execute:
            folder = Path(target) / "run"
            build = builder.Build(folder)
            with self.assertRaises(ValueError):
                builder.Build(folder)
            with self.assertRaises(ValueError):
                build.command(["replay/A/probe"])
            self.assertEqual((folder.parent / "run.work" / "normal.order").read_text(),
                             "_row_height\n_grid_phase\n")
            (folder / "source" / "rows.c").write_bytes(b"changed")
            with self.assertRaises(ValueError):
                build.compile("rows", "A")
            execute.assert_not_called()


if __name__ == "__main__":
    unittest.main()
