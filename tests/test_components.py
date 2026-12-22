# SPDX-License-Identifier: MIT
"""Portable metadata tests and POSIX integration checks for the Studio resource tree."""
import hashlib
import importlib.util
import os
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port/independent/service/components.py"
SPEC = importlib.util.spec_from_file_location("installed_components", SOURCE)
components = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(components)

CAN_SCAN = os.name == "posix" and hasattr(os, "fwalk")
requires_scan = unittest.skipUnless(CAN_SCAN, "Studio bundle scanning needs POSIX file descriptors and execute bits")


class Kit(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root = self.directory / "Contents/Resources"
        self.root.mkdir(parents=True)
        self.version()
        for paths in components.REQUIRED.values():
            for name in paths:
                self.write(name)
        if os.name == "posix":
            for name in components.EXECUTABLES:
                (self.root/name).chmod(0o755)
        self.write("packages/lief-0.16.6.dist-info/METADATA", "Name: lief\nVersion: 0.16.6\n")
        self.write("packages/pyghidra-3.1.0.dist-info/METADATA", "Name: PyGhidra\nVersion: 3.1.0\n")
        self.write(components.REQUIRED["ghidra"][0], "application.version=12.1.4\n")
        self.write("jre/release", 'JAVA_VERSION="21.0.12.1"\n')
        self.write("web/react.js", 'exports.version = "19.2.4";')
        self.write("licenses/editor/editor.lock.json", '{"wasi.tgz":{"url":"registry/wasi-0.10.3.tgz"}}')
        self.write(components.REQUIRED["python"][2], "BUILD = 'Python-3.12.15/sample'")
        self.manifest = self.root/components.MANIFEST

    def version(self, build="18"):
        (self.root.parent/"Info.plist").write_bytes(plistlib.dumps({
            "CFBundleShortVersionString":"2.0.0", "CFBundleVersion":build}))

    def write(self, name, value="synthetic fixture"):
        file = self.root/name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(value)
        return file

    def create(self):
        if CAN_SCAN:
            files = components.scan(self.root)
        else:
            # A catalog describing Mac files can still be parsed on Windows.
            # Never use this fixture to replace the installed-tree scanner.
            files = {}
            for path in self.root.rglob("*"):
                if path.is_file() and path != self.manifest:
                    name = path.relative_to(self.root).as_posix()
                    data = path.read_bytes()
                    files[name] = dict(kind="executable" if name in components.EXECUTABLES else "file",
                                       size=len(data), sha256=hashlib.sha256(data).hexdigest())
        locks = dict.fromkeys(("package-lock.json","package.json","inputs.lock.json","requirements.txt",
                               "snapshot","snapshot_tree"),"a"*64)
        locks["editor.lock.json"] = files["licenses/editor/editor.lock.json"]["sha256"]
        row = dict(name="Sample", version="1", path="web/react.js", source="Example", notice="LICENSE",
                   license="MIT", sha256=files["web/react.js"]["sha256"])
        catalog = dict(schema=components.SCHEMA, application=components.application(self.root),
                       files=files, locks=locks, dependencies=[row])
        self.seal(catalog)
        components.validate(catalog)
        return catalog

    def seal(self, data):
        data["catalog_sha256"] = components.catalog_digest(data)
        self.manifest.write_bytes(components.encode(data))

    def check(self, status):
        result = components.check(self.root)
        self.assertEqual(result["status"],status,result.get("issues"))
        self.assertEqual(result["verified"],status=="verified")
        self.assertNotIn(str(self.directory),str(result))
        return result

    def test_discovery_has_real_versions_and_never_hashes_or_runs_binaries(self):
        for name in ("hashlib.file_digest", "subprocess.Popen", "socket.create_connection"):
            self.enterContext(patch(name, side_effect=AssertionError("Unexpected I/O")))
        report = components.report(self.root)
        self.assertEqual({r["id"]:r["version"] for r in report}, {
            "python":"3.12.15", "java":"21.0.12.1", "ghidra":"12.1.4", "studio":"2.0.0",
            "react":"19.2.4", "pyghidra":"3.1.0", "lief":"0.16.6", "wasi":"0.10.3"})
        for row in report:
            # Windows cannot set the executable bits on the Mac launchers.
            missing = [] if os.name == "posix" else [p for p in row["paths"] if p in components.EXECUTABLES]
            self.assertEqual(row["missing"], missing)
            self.assertEqual(row["installed"], not missing)
            self.assertEqual(bool(row["capabilities"]), not missing)
            self.assertTrue((self.root/row["path"]).is_file())
        self.assertNotIn(str(self.directory),str(report))

    def test_minified_react_requires_matching_renderer_and_export(self):
        header = 'v.version="19.2.4";'
        renderer = '{version:"19.2.4",rendererPackageName:"react-dom"}'
        for text,expected in ((renderer,None),(header,None),(header+renderer,"19.2.4"),
                              (header+renderer.replace("19.2.4","19.0.1"),None)):
            self.write("web/react.js",text)
            self.assertEqual(components._version(self.root,"react"),expected)

    def test_published_deep_modules_are_required_by_the_installed_studio(self):
        inventory = (SOURCE.parents[3] / "tools/source-files.txt").read_text(encoding="utf-8").splitlines()
        names = {path.removeprefix("port/independent/").replace("service/", "reversemaxxing/", 1)
                 for path in inventory if path.startswith(("port/independent/service/deep_", "port/independent/web/deep"))
                 and path.endswith((".js", ".py", ".css"))}
        self.assertIn("web/deep-action-search.js", names)
        self.assertIn("reversemaxxing/deep_export_layout.py", names)
        self.assertEqual(names.difference(components.REQUIRED["studio"]), set())
        for name in ("web/deep-action-words.js", "reversemaxxing/deep_layout.py"):
            (self.root / name).unlink()
            studio = next(row for row in components.report(self.root) if row["id"] == "studio")
            self.assertFalse(studio["installed"])
            self.assertIn(name, studio["missing"])
            self.write(name)

    def test_runtime_presence_checks_more_than_launcher(self):
        (self.root/"jre/lib/server/libjvm.dylib").unlink()
        (self.root/"python/bin/python3.12").chmod(0o644)
        (self.root/"web/lessons.js").unlink()
        self.write("web/react.js", "unsupported metadata")
        report = {r["id"]:r for r in components.report(self.root)}
        for key in ("python","java","studio","react"):
            self.assertFalse(report[key]["installed"])
        self.assertIsNone(report["react"]["version"])
        self.assertIn("jre/lib/server/libjvm.dylib",report["java"]["missing"])

    @requires_scan
    def test_verify_every_file_and_recheck_after_mutation(self):
        self.write("more/module-extra.js")
        catalog = self.create()
        first = self.check("verified")
        self.assertEqual(first["checked"],len(catalog["files"]))
        self.assertEqual(first["checked"],first["files"])
        self.assertEqual(first["mismatches"],0)
        self.assertEqual(self.check("verified"),first)
        for name in ("web/playground.js","web/worksheet.js","web/studio.css","web/guide.js","web/lessons.js",
                     "web/runtime-worker.js","web/languages/clang.fs","reversemaxxing/components.py",
                     "python/lib/libpython3.12.dylib","jre/lib/modules","more/module-extra.js"):
            with self.subTest(name=name):
                value = (self.root/name).read_bytes()
                (self.root/name).write_bytes(b"!"*len(value))
                item = self.check("mismatch")["issues"][0]
                self.assertEqual(item["reason"],"changed")
                self.assertNotEqual(item["expected"],item["actual"])
                self.assertEqual(item["path"],name)
                (self.root/name).write_bytes(value)
        self.check("verified")

    @requires_scan
    def test_missing_permissions_extra_and_wrong_build(self):
        self.create()
        self.version("19")
        self.write("unexpected.txt")
        (self.root/"jre/bin/java").chmod(0o644)
        (self.root/"packages/lief/_lief.so").unlink()
        problems = self.check("mismatch")
        self.assertEqual(problems["mismatches"],4)
        self.assertEqual({x["reason"] for x in problems["issues"]},{"unexpected","version","type","missing"})

    def test_truncated_plist_is_not_an_internal_server_error(self):
        self.create()
        (self.root.parent/"Info.plist").write_bytes(b"<plist>")
        if CAN_SCAN:
            self.assertEqual(self.check("mismatch")["issues"][0]["reason"],"version")
        self.assertFalse(next(x for x in components.report(self.root) if x["id"]=="studio")["available"])

    def test_no_empty_success_on_corrupt_or_unavailable_manifest(self):
        self.check("missing_manifest")
        for payload in (b"{", b"[]", b'{"schema":2}', b"X"*(components.MAX_MANIFEST+1)):
            self.manifest.write_bytes(payload)
            self.check("invalid_manifest")
        catalog = self.create()
        catalog["locks"]["snapshot"] = "f"*64
        self.manifest.write_bytes(components.encode(catalog))
        self.check("invalid_manifest")
        del catalog["files"]["web/app.js"]
        self.seal(catalog)
        self.check("invalid_manifest")

    def test_decline_unsafe_paths_and_partial_catalog(self):
        for path in ("../not-app", "/absolute", "app/../../elsewhere", "a\\b", "a//b"):
            catalog = self.create()
            catalog["files"][path] = catalog["files"]["LICENSE"]
            self.seal(catalog)
            self.check("invalid_manifest")
        catalog = self.create()
        catalog["dependencies"][0]["path"] = "../outside"
        self.seal(catalog)
        self.check("invalid_manifest")

    @requires_scan
    def test_links_are_checked_as_links_without_opening_external_targets(self):
        alias = self.root/"web/terms"
        alias.symlink_to("../LICENSE")
        self.create()
        self.assertEqual(self.check("verified")["links"],1)
        alias.unlink()
        alias.symlink_to("../../Info.plist")
        self.assertEqual(self.check("mismatch")["issues"][0]["reason"],"unreadable")
        with self.assertRaises(ValueError):
            components.scan(self.root)
        alias.unlink()
        alias.symlink_to("../PRIVACY.md")
        self.assertEqual(self.check("mismatch")["issues"][0]["reason"],"changed")
        self.manifest.unlink()
        self.manifest.symlink_to("../Info.plist")
        self.check("invalid_manifest")

    @requires_scan
    def test_unexpected_device_is_not_read_and_issue_list_is_bounded(self):
        self.create()
        os.mkfifo(self.root/"pipe")
        for n in range(60):
            self.write(f"extra-{n}.txt")
        result = self.check("mismatch")
        self.assertEqual(result["mismatches"],61)
        self.assertEqual(len(result["issues"]),components.MAX_ISSUES)

    def test_busy_without_concurrent_duplicate_pass(self):
        if CAN_SCAN:
            self.create()
        with components._CHECK:
            self.check("busy")
        self.check("verified" if CAN_SCAN else "missing_manifest")

    def test_failed_directory_read_never_reports_verification(self):
        self.create()
        with patch.object(components,"scan",side_effect=PermissionError(str(self.directory))):
            self.check("unreadable")


if __name__ == "__main__":
    unittest.main()
