# SPDX-License-Identifier: MIT
"""GNU kit checks on tiny synthetic files. No native program, signing or network."""
from __future__ import annotations

import json
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "tools/mac"), *sys.path]):
    import gnu


class Inventory(unittest.TestCase):
    @unittest.skipIf(sys.platform == "win32", "The local Mac builder uses Bash")
    def test_mac_builder_selects_only_the_modern_offline_kit(self):
        script = Path(__file__).resolve().parents[1] / "port/rebuild.sh"
        help_text = subprocess.check_output(["bash", script, "--help"], text=True)
        self.assertIn("--gnu-demanglers", help_text)
        probe = subprocess.run(["bash", script, "--gnu-demanglers"],
                               capture_output=True, text=True, timeout=5)
        self.assertEqual(probe.returncode, 2)
        self.assertIn("requires --engine-122", probe.stderr)

    def test_host_required_before_accessing_inputs(self):
        with patch.object(gnu.sys, "platform", "win32"), self.assertRaisesRegex(ValueError, "macOS"):
            gnu.build("unused", "unused")

    def test_both_stages_and_optional_base(self):
        self.assertFalse(gnu.check({gnu.NOTICE: {"kind": "file"}}))
        for pair in (gnu.RAW, gnu.SIGNED):
            self.assertEqual(tuple(pair), gnu.HELPERS)
            self.assertTrue(gnu.check({**pair, "other": {}}))

    def test_partial_mixed_extra_or_modified_is_never_the_base(self):
        a, b = gnu.HELPERS
        files = [{a: gnu.RAW[a]}, {a: gnu.RAW[a], b: gnu.SIGNED[b]},
                 {**gnu.RAW, gnu.PREFIX + "extra": gnu.RAW[b]},
                 {**gnu.SIGNED, b: dict(gnu.SIGNED[b], kind="file")},
                 {**gnu.RAW, b: dict(gnu.RAW[b], size=1)},
                 {**gnu.RAW, a: dict(gnu.RAW[a], sha256="0" * 64)}]
        for pair in files:
            with self.subTest(files=list(pair)), self.assertRaises(ValueError):
                gnu.check(pair)


@unittest.skipIf(sys.platform == "win32", "These fixtures use Unix executable permission bits")
class Offline(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.build = self.path / "output"
        self.app = self.path / "Example.app"
        self.engine = self.app / "Contents/Resources" / gnu.ENGINE
        self.dest = self.engine / gnu.MODULE / "os"
        self.zip = self.path / "local.zip"
        self.entries = {}
        self.executables = {}
        for helper in gnu.HELPERS:
            name = Path(helper).name
            self.executables[helper] = ("synthetic:" + name).encode()
            self.entries[gnu.MODULE + "src/" + name + "/c/unit.c"] = b"fixture"
            self.entries[gnu.MODULE + "src/" + name + "/headers/local.h"] = b"header"
        self.notices = {gnu.MODULE + "LICENSE.txt": b"notice", "GPL/licenses/GPL_3.html": b"license"}
        self.entries.update(self.notices)
        gnu._put(self.engine / "Ghidra/application.properties", b"version")
        for name, body in self.notices.items():
            gnu._put(self.engine / name, body)
        self.archive()
        self.enterContext(patch.object(gnu.sys, "platform", "darwin"))
        self.space = self.enterContext(patch.object(gnu.shutil, "disk_usage", return_value=SimpleNamespace(free=10 << 30)))
        self.compiler = self.enterContext(patch.object(gnu.subprocess, "run", side_effect=self.emulate))
        def tree(data):
            return gnu._sha(gnu._json({k: gnu._sha(v) for k, v in data.items()}))
        pair = {k: dict(kind="executable", size=len(v), sha256=gnu._sha(v)) for k, v in self.executables.items()}
        self.enterContext(patch.multiple(gnu, RAW=pair, NOTICES=tree(self.notices),
                                        TREE=tree(self.entries), PROPERTIES=gnu._sha(b"version")))

    def archive(self, extra=None):
        with zipfile.ZipFile(self.zip, "w") as archive:
            for name, data in {**self.entries, gnu.MODULE + "os/linux_x86_64/native": b"do not extract",
                               **(extra or {})}.items():
                item = zipfile.ZipInfo(gnu.GHIDRA + "/" + name)
                item.external_attr = (stat.S_IFREG | 0o644) << 16
                archive.writestr(item, data)
        self.enterContext(patch.object(gnu, "GHIDRA_SHA", gnu._sha(self.zip.read_bytes())))

    def emulate(self, command, *, cwd, env, check, timeout, stdin):
        self.assertEqual(command[:4], ["/usr/bin/xcrun", "--sdk", "macosx", "clang"])
        self.assertEqual(command[4:6], ["-arch", "arm64"])
        self.assertTrue(check)
        self.assertEqual(timeout, 180)
        self.assertEqual(stdin, gnu.subprocess.DEVNULL)
        self.assertNotIn("CFLAGS", env)
        helper = gnu.ENGINE + command[-1].removeprefix("out/")
        self.assertEqual("-DMAIN_CPLUS_DEM" in command, helper == gnu.HELPERS[1])
        self.assertIn("-DHAVE_STDLIB_H", command)
        self.assertIn("-DHAVE_STRING_H", command)
        self.assertTrue(all((cwd / name).is_file() for name in command if name.endswith(".c")))
        gnu._put(cwd / command[-1], self.executables[helper], 0o755)

    def test_empty_destination_verified_sources_and_atomic_install(self):
        self.build.mkdir()
        self.assertEqual(gnu.build(self.zip, self.build), gnu.RAW)
        self.assertEqual(self.compiler.call_count, 2)
        self.assertFalse((self.build / "sources" / gnu.MODULE / "os").exists())
        self.assertEqual(set(json.loads((self.build / "source-hashes.json").read_text())), set(self.entries))
        self.assertTrue(gnu.check(gnu.install(self.build, self.app)))
        for helper, expected in self.executables.items():
            placed = self.app / "Contents/Resources" / helper
            self.assertEqual(placed.read_bytes(), expected)
            self.assertTrue(placed.stat().st_mode & 0o111)
        with self.assertRaises(ValueError):
            gnu.install(self.build, self.app)
        with self.assertRaises(ValueError):
            gnu.build(self.zip, self.build)

    def test_changed_archive_and_low_space_refused_before_compilation(self):
        self.zip.write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            gnu.build(self.zip, self.build)
        self.space.return_value.free = 8 << 30
        with self.assertRaisesRegex(ValueError, "space"):
            gnu.build(self.zip, self.build)
        self.compiler.assert_not_called()
        self.assertFalse(self.build.exists())

    def test_both_signatures_checked_before_publishing_the_pair(self):
        gnu.build(self.zip, self.build)
        stages = []
        def sign(argv, *, check, timeout, stdin):
            self.assertTrue(check)
            self.assertEqual(argv[0], "/usr/bin/codesign")
            self.assertEqual(stdin, gnu.subprocess.DEVNULL)
            path = Path(argv[-1])
            self.assertFalse(self.dest.exists())
            self.assertIn(path.name, {Path(k).name for k in gnu.HELPERS})
            self.assertIn(self.engine, path.parents)
            if "--verify" in argv:
                self.assertIn("--strict", argv)
                self.assertTrue(path.read_bytes().endswith(b"-signed"))
                stages.append("verified")
            else:
                self.assertIn("--timestamp=none", argv)
                self.assertEqual(argv[-2], "-")
                path.write_bytes(path.read_bytes() + b"-signed")
                stages.append("signed")
        self.compiler.side_effect = sign
        expected = {k: dict(kind="executable", size=len(v)+7, sha256=gnu._sha(v+b"-signed"))
                    for k,v in self.executables.items()}
        with patch.object(gnu, "SIGNED", expected):
            self.assertEqual(gnu.install(self.build, self.app, sign=True), expected)
        self.assertEqual(stages, ["signed","verified"]*2)
        self.assertEqual(len(list((self.dest / "mac_arm_64").iterdir())), 2)

    def test_unexpected_signed_product_is_never_installed(self):
        gnu.build(self.zip, self.build)
        self.compiler.side_effect = lambda *a, **kw: None
        with self.assertRaisesRegex(ValueError, "signed"):
            gnu.install(self.build, self.app, sign=True)
        self.assertFalse(self.dest.exists())
        self.assertEqual(gnu._output(self.build), self.executables)

    def test_already_created_empty_target_and_copy_of_manifest(self):
        built = gnu.build(self.zip, self.build)
        (self.dest / "mac_arm_64").mkdir(parents=True)
        installed = gnu.install(self.build, self.app)
        installed[gnu.HELPERS[0]]["size"] += 1
        self.assertFalse(installed == built)
        self.assertEqual(built, gnu.RAW)

    def test_archive_path_and_source_changes_rejected_even_with_a_matching_zip_digest(self):
        self.archive({"GPL/licenses/../wrong": b"bad"})
        with self.assertRaisesRegex(ValueError, "source entry"):
            gnu.build(self.zip, self.build)
        self.archive({gnu.MODULE + "LICENSE.txt": b"changed"})
        with self.assertRaisesRegex(ValueError, "licenses"):
            gnu.build(self.zip, self.build)
        self.compiler.assert_not_called()

    def test_modified_build_retained_for_inspection(self):
        self.executables[gnu.HELPERS[0]] = b"another compiler"
        with self.assertRaisesRegex(ValueError, "Unexpected GNU build"):
            gnu.build(self.zip, self.build)
        self.assertTrue((self.build / "commands.json").exists())
        with self.assertRaises(ValueError):
            gnu.install(self.build, self.app)
        self.assertFalse(self.dest.exists())

    def test_signed_app_and_occupied_target_untouched(self):
        gnu.build(self.zip, self.build)
        signature = self.app / "Contents/_CodeSignature"
        signature.mkdir()
        with self.assertRaisesRegex(ValueError, "before signing"):
            gnu.install(self.build, self.app)
        self.assertFalse(self.dest.exists())
        signature.rename(self.path / "archived-stub")
        gnu._put(self.dest / "existing", b"kept")
        with self.assertRaisesRegex(ValueError, "empty"):
            gnu.install(self.build, self.app)
        self.assertEqual((self.dest / "existing").read_bytes(), b"kept")
        self.assertEqual(list(self.dest.iterdir()), [self.dest / "existing"])

    def test_wrong_kit_license_sources_or_extra_output_refused(self):
        gnu.build(self.zip, self.build)
        for path in (self.engine / "Ghidra/application.properties",
                     self.engine / "GPL/licenses/GPL_3.html",
                     self.build / "sources" / next(iter(self.entries)),
                     self.build / "source-hashes.json"):
            previous = path.read_bytes()
            path.write_bytes(b"{}")
            with self.subTest(part=path.name), self.assertRaises(ValueError):
                gnu.install(self.build, self.app)
            self.assertFalse(self.dest.exists())
            path.write_bytes(previous)
        gnu._put(self.build / "out" / gnu.PREFIX.removeprefix(gnu.ENGINE) / "extra", b"x")
        with self.assertRaisesRegex(ValueError, "exactly two"):
            gnu.install(self.build, self.app)
        self.assertFalse(self.dest.exists())

    def test_no_links_or_partial_pairs(self):
        gnu.build(self.zip, self.build)
        with patch.object(gnu, "_put", side_effect=[None, OSError("full")]):
            with self.assertRaises(OSError):
                gnu.install(self.build, self.app)
        self.assertFalse(self.dest.exists())
        alias = self.path / "alias"
        try:
            alias.symlink_to(self.engine, target_is_directory=True)
        except OSError:
            self.skipTest("Directory symlinks unavailable")
        self.dest.symlink_to(alias, target_is_directory=True)
        with self.assertRaises(ValueError):
            gnu.install(self.build, self.app)
        self.assertFalse((alias / "mac_arm_64").exists())


if __name__ == "__main__":
    unittest.main()
