"""Release checks exercise synthetic files and never require old distribution data."""
import hashlib
import importlib.util
import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1]/"tools"
spec = importlib.util.spec_from_file_location("source_package", TOOLS/"package_source.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


class WindowEvidence(unittest.TestCase):
    def test_keep_only_named_complete_png_files_and_step_counts(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        with patch.object(sys, "path", [str(TOOLS.parent/"port"), *sys.path]), patch.dict(sys.modules):
            collect = runpy.run_path(str(TOOLS.parent/"port/check_routes.py"))["window_evidence"]
        source, out = root/"build/ui-A", root/"private"
        source.mkdir(parents=True)
        out.mkdir()
        data = (TOOLS.parent/"docs/media/entry.png").read_bytes()
        (source/"home.png").write_bytes(data)
        (source/"failed.png").write_bytes(data[:-1])
        (source/"unrelated.png").write_bytes(data)
        (source/"workspace.json").write_text("private")
        (source/"analysis.log").write_text("private")
        collect(out, root, ["home", "home", "workspace", "../outside"], False)
        self.assertEqual({p.name for p in out.iterdir()}, {"window.json","home.png"})
        self.assertEqual((out/"home.png").read_bytes(),data)
        self.assertEqual(json.loads((out/"window.json").read_text()),
                         {"completed":False,"steps":4,"screens":["home"]})
        with self.assertRaises(FileExistsError):
            collect(out, root, ["home"], True)


class SourceInventory(unittest.TestCase):
    def setUp(self):
        # macOS may expose its temporary directory through the /var alias.
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(package, "ROOT", self.root))
        (self.root/"tools").mkdir()
        self.record = self.root/"tools/excluded.sha256"
        self.original = b"test-only application fixture"
        self.record.write_text(hashlib.sha256(self.original).hexdigest()+"\n")
        self.path = self.root/"new.py"
        self.path.write_bytes(b"independent source")
        self.files = {"new.py": self.path}

    def test_renaming_restricted_file_does_not_allow_redistribution(self):
        package.review_sources(self.files)
        self.path.write_bytes(self.original)
        with self.assertRaisesRegex(ValueError, "Excluded third-party"):
            package.review_sources(self.files)

    def test_missing_exclusions_fail_closed(self):
        self.record.write_text("")
        with self.assertRaisesRegex(ValueError, "Invalid source exclusion"):
            package.review_sources(self.files)

    def test_superseded_tree_rejected_even_when_ignored(self):
        (self.root/"port"/"base").mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "Private inputs"):
            package.review_sources(self.files)

    def test_added_git_file_is_not_silently_omitted(self):
        (self.root/".git").mkdir()
        with patch.object(package.subprocess, "check_output", return_value=b"new.py\0private.txt\0"):
            with self.assertRaisesRegex(ValueError, "inventory differ by 1") as error:
                package.review_sources(self.files)
            self.assertNotIn("private.txt", str(error.exception))


class LicenseInventory(unittest.TestCase):
    def test_manifest_covers_project_and_font_licenses(self):
        for reader in (False, True):
            paths = package.files(reader=reader)
            for name in ("LICENSE", "shared/fonts/Inter-OFL.txt", "shared/fonts/JetBrainsMono-OFL.txt"):
                self.assertIn(name, paths)
            self.assertFalse(any(name.startswith("port/base/") for name in paths))
