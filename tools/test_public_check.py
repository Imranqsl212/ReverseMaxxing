# SPDX-License-Identifier: MIT
"""Independent source packaging and privacy regression checks, all data synthetic."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import stat
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
import package_source as source
import public_check as audit


class PublicSources(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.backing = self.root / "work"
        self.backing.mkdir()
        self.paths = {}
        for name, data in {"README.md": b"[Run](tools/go.sh)\n", "tools/go.sh": b"echo demo\n"}.items():
            file = self.backing / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
            self.paths[name] = file
        self.stage = self.root / "Копия дерева 1"
        self.enterContext(redirect_stdout(StringIO()))
        self.rows = audit.verified_listing(self.paths)

    def test_clean_tree_excludes_other_files_and_cannot_be_reused(self):
        extra = self.backing / "test-only.txt"
        extra.write_text("synthetic")
        source.stage(self.stage, self.paths)
        audit.verify_tree(self.stage, self.rows)
        self.assertFalse((self.stage / extra.name).exists())
        with self.assertRaisesRegex(ValueError, "empty"):
            source.stage(self.stage, self.paths)
        (self.stage / "README.md").write_text("changed")
        with self.assertRaisesRegex(audit.ReviewError, "bytes"):
            audit.verify_tree(self.stage, self.rows)
        self.assertEqual(self.paths["README.md"].read_bytes(), b"[Run](tools/go.sh)\n")

    def test_unknown_data_is_rejected_without_logging_its_name(self):
        source.stage(self.stage, self.paths)
        candidate = self.stage / "synthetic-record.sqlite"
        candidate.write_text("synthetic")
        with self.assertRaises(audit.ReviewError) as result:
            audit.verify_tree(self.stage, self.rows)
        self.assertNotIn("synthetic", str(result.exception))
        candidate.unlink()
        (self.stage / "unlisted").mkdir()
        with self.assertRaisesRegex(audit.ReviewError, "directory"):
            audit.verify_tree(self.stage, self.rows)

    @unittest.skipIf(os.name == "nt", "Windows symlink support varies by environment")
    def test_links_and_hard_links_are_rejected(self):
        source.stage(self.stage, self.paths)
        file = self.stage / "README.md"
        file.unlink()
        file.symlink_to(self.paths["README.md"])
        with self.assertRaises(audit.ReviewError):
            audit.verify_tree(self.stage, self.rows)
        file.unlink()
        file.hardlink_to(self.paths["README.md"])
        with self.assertRaises(audit.ReviewError):
            audit.verify_tree(self.stage, self.rows)
        alias = self.root / "alias"
        alias.symlink_to(self.stage, target_is_directory=True)
        with self.assertRaises(audit.ReviewError):
            audit.verify_tree(alias, self.rows)

    def test_zip_and_checkout_reproduce_each_other_across_paths_and_mtime(self):
        snapshots = []
        for n in (1, 2):
            dest = self.root / str(n)
            dest.mkdir()
            os.utime(self.paths["README.md"], (n, n))
            source.package(dest, "source", self.paths)
            zip_path = dest / "ReverseMaxxing-source.zip"
            snapshots.append(audit.verify_zip(zip_path, self.rows, "source"))
        self.assertEqual(snapshots[0], snapshots[1])
        receipt = zip_path.with_suffix(".zip.sha256")
        receipt.write_bytes(b"bad")
        with self.assertRaisesRegex(audit.ReviewError, "receipt"):
            audit.verify_zip(zip_path, self.rows, "source")
        with self.assertRaises(FileExistsError):
            source.package(dest, "source", self.paths)

    def test_unlisted_zip_prefixes_and_trailers_are_rejected(self):
        source.package(self.root, "source", self.paths)
        original = (self.root/"ReverseMaxxing-source.zip").read_bytes()
        candidate = self.root/"sample.zip"
        for data in (b"unlisted"+original, original+b"trailer"):
            candidate.write_bytes(data)
            with self.assertRaises(audit.ReviewError):
                audit.verify_zip(candidate, self.rows, "source")

    @unittest.skipUnless(sys.platform=="darwin", "macOS extended attribute names")
    def test_disallowed_finder_metadata_is_reported_without_reading_values(self):
        source.stage(self.stage,self.paths)
        from subprocess import CompletedProcess
        result = CompletedProcess([],0,stdout=b"file: com.apple.metadata:kMDItemFinderComment\n",stderr=b"")
        with patch.object(audit.subprocess,"run",return_value=result) as cmd:
            with self.assertRaisesRegex(audit.ReviewError,"attributes"):
                audit.verify_tree(self.stage,self.rows)
            self.assertEqual(cmd.call_args.args[0][:2],["/usr/bin/xattr","-rs"])

    def test_member_comments_links_and_extras_do_not_pass_digest_check_alone(self):
        for case in ("comment", "link", "extra", "data"):
            dest = self.root / (case + ".zip")
            with zipfile.ZipFile(dest, "x") as z:
                for name, item in self.paths.items():
                    info = zipfile.ZipInfo("ReverseMaxxing-source/" + name, (2024, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = (stat.S_IFREG | int(self.rows[name]["mode"], 8)) << 16
                    if case == "comment":
                        info.comment = b"content"
                    if case == "link":
                        info.external_attr = (stat.S_IFLNK | 0o777) << 16
                    if case == "extra":
                        info.extra = b"\xff\xff\0\0"
                    data = item.read_bytes()
                    z.writestr(info, data[1:] + data[:1] if case == "data" else data)
            with self.subTest(case=case), self.assertRaises(audit.ReviewError):
                audit.verify_zip(dest, self.rows, "source")

    def test_forbidden_paths_and_private_markers(self):
        unsafe = ("../path", "x/./y", "a//b", ".GIT/config", "port/base/test", ".env.local",
                  "code.zip", "backup.sqlite3", "x/.venv/s", "Demo.app/a", "a/.npmrc", "a/._image",
                  "Port/Base/test", "a/PRN.js", "COn", "AUX.json", "file?", "tools/COM1.tmp",
                  "data.sqlite-wal", "cache.db-shm", "contacts.sqlite3-journal", "vendor.tgz", "tools/library.jar")
        for name in unsafe:
            self.assertFalse(source.valid_source_name(name), name)
        for data in (b"/" + b"Users" + b"/example/test", b"/" + b"home" + b"/example/log",
                     b"C:" + b"\\Users" + b"\\example\\text", b"ghp_" + 28*b"A",
                     b"sk-" + 28*b"B", b"-----BEGIN " + b"PRIVATE KEY-----",
                     b"/private/" + b"var/folders/example", b"github_" + b"pat_" + 28*b"C",
                     b"/var/folders/xx/" + 28*b"D" + b"/", b"Bearer " + 32*b"E",
                     b"eyJ" + b".".join([16*b"F",16*b"G",16*b"H"]),
                     b"https" + b"://sample" + b":fiction@" + b"example.invalid"):
            self.assertTrue(source.PRIVATE.search(data))
            self.assertTrue(source.has_private(data))
        for data in (b"example", b"file.txt", b"User settings", b"https://example.invalid"):
            self.assertEqual(source.has_private(data), bool(source.PRIVATE.search(data)))
        for dest in ("../outside", "%2e%2e/outside", "file:///tmp/demo", "//host/path", "old.md"):
            self.paths["README.md"].write_text("[run](" + dest + ")")
            with self.assertRaises(ValueError):
                source.check(self.paths)

    def test_numeric_image_metadata_only(self):
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        def image(tags):
            return b"\x89PNG\r\n\x1a\n" + tags + chunk(b"IEND", b"")
        numeric = struct.pack("<2sHIHHHIII", b"II", 42, 8, 1, 0x128, 3, 1, 2, 0)
        audit.check_png(image(chunk(b"eXIf", numeric)))
        for tag in (chunk(b"eXIf", numeric + b"private"), chunk(b"iTXt", b"text"), chunk(b"zTXt", b"data")):
            with self.assertRaises(audit.ReviewError):
                audit.check_png(image(tag))
        with self.assertRaises(audit.ReviewError):
            audit.check_gif(b"GIF89a" + bytes(7) + b"!\xfe\x03abc\0;")

    def test_guide_links_match_headings_including_repeated_and_non_ascii_titles(self):
        self.paths["guide.md"] = self.backing/"guide.md"
        self.paths["guide.md"].write_text(
            "## Пример\n## Пример\n\n~~~txt\n### Not a title\n~~~\n<a name='local'></a>", encoding="utf8")
        readme = self.paths["README.md"]
        readme.write_text("## **Try**\n[go](#try) [guide](guide.md#пример-1) [extra](guide.md#local)",encoding="utf8")
        source.check(self.paths)
        for target in ("#deleted","guide.md#пример-2","guide.md#not-a-title"):
            readme.write_text("[bad]("+target+")",encoding="utf8")
            with self.assertRaisesRegex(ValueError,"heading"):
                source.check(self.paths)

    def test_embedded_browser_assets_resolve_only_inside_their_mount(self):
        files = {name:self.backing/name for name in ("index.html","page.css","app.js","helpers.js","image.png")}
        files["index.html"].write_text('<link href="page.css"><script src="app.js"></script><a href="#demo">Demo</a>')
        files["page.css"].write_text('body { background: url("image.png") }')
        files["app.js"].write_text("import {\n helper\n} from './helpers.js'\n")
        files["helpers.js"].write_text("export const helper=1")
        files["image.png"].write_bytes(b"sample")
        audit.check_asset_group(files)
        for name,bad in (("index.html",'<base href="https://example.invalid/">'),
                         ("index.html",'<script src="//example.invalid/external.js"></script>'),
                         ("index.html",'<img srcset="image.png 1x, missing.png 2x">'),
                         ("index.html",'<meta property="og:image" content="moved.png">'),
                         ("index.html",'<meta http-equiv="refresh" content="0">'),
                         ("index.html",'<p style="background:url(../image.png)">'),
                         ("index.html",'<img src="%2E%2E/image.png">'),
                         ("page.css","@import 'unreviewed.css'"),
                         ("page.css",'h1 { background:url(file:///tmp/test.png) }'),
                         ("app.js","import './missing.js'"),
                         ("app.js","import('./moved.js')"),
                         ("app.js","new Worker(new URL('../worker.js',import.meta.url))")):
            old = files[name].read_text()
            files[name].write_text(bad)
            with self.subTest(name=name,bad=bad),self.assertRaises(audit.ReviewError):
                audit.check_asset_group(files)
            files[name].write_text(old)
        files["index.html"].write_text('<script src="/app.js"></script>')
        with self.assertRaises(audit.ReviewError):
            audit.check_asset_group(files)
        audit.check_asset_group(files,mounted=True)

    def test_pages_metadata_must_match_a_local_preview(self):
        page = self.backing / "index.html"
        files = {"index.html": page, "media/social.png": None}
        html = (f'<link rel="canonical" href="{audit.PAGES}">'
                f'<meta property="og:image" content="{audit.PAGES}media/social.png">'
                f'<meta name="twitter:image" content="{audit.PAGES}media/social.png">')
        page.write_text(html)
        audit.check_asset_group(files)
        with self.assertRaises(audit.ReviewError):
            audit.check_asset_group({"index.html": page})
        for bad in (html.replace(audit.PAGES, "https://example.invalid/", 1),
                    html.replace("media/social.png", "media/missing.png", 1),
                    html.replace("og:image", "og:video"),
                    f'<img src="{audit.PAGES}media/social.png">'):
            page.write_text(bad)
            with self.subTest(bad=bad), self.assertRaises(audit.ReviewError):
                audit.check_asset_group(files)

    def test_site_video_contains_no_personal_tags_dates_or_external_stream(self):
        def box(tag,content=b""):
            return struct.pack(">I4s",8+len(content),tag)+content
        def video(payload):
            return box(b"ftyp",b"isom")+box(b"moov",payload)+box(b"mdat",b"sample")
        def tags(value):
            return box(b"udta",box(b"meta",bytes(4)+box(b"ilst",value)))
        audit.media("test.mp4",video(tags(b"")))
        for invalid in (video(tags(b"title")),video(box(b"mvhd",bytes(8)+b"date")),
                        video(box(b"dref",bytes(8)+box(b"url ",b"address"))),
                        video(box(b"udta",box(b"name",b"person"))),video(b"")+b"extra"):
            with self.assertRaises(audit.ReviewError):
                audit.media("test.mp4",invalid)

    def test_reader_packaging_list_is_read_without_running_builder(self):
        script = self.backing / "builder.py"
        script.write_text("SHARED=('sample.js',)\nREADER=('index.html',)\nraise AssertionError('not a module')\n")
        with self.assertRaisesRegex(audit.ReviewError,"Incomplete Reader"):
            audit.check_web({"portable/build.py":script})

    def test_both_editions_include_local_browser_helpers_and_test_modules(self):
        helper = self.backing/"helper.cjs"
        helper.write_text("module.exports = {}")
        driver = self.backing/"driver.cjs"
        driver.write_text("const {open}=require('./browser/helper.cjs')")
        test = self.backing/"test.mjs"
        test.write_text("import test from 'node:test'\nimport '../tools/browser/helper.cjs'")
        included = {"tools/browser/helper.cjs":helper}
        for key,file in [("tools/driver.cjs",driver),("portable/test.mjs",test)]:
            audit.check_web({**included,key:file})
            with self.assertRaisesRegex(audit.ReviewError,"test module"):
                audit.check_web({key:file})

    def test_machine_report_has_no_local_names_and_is_stable(self):
        source.stage(self.stage, self.paths)
        with patch.object(source, "files", return_value=self.paths):
            first = audit.inspect(tree=self.stage)
            second = audit.inspect(tree=self.stage)
        self.assertEqual(first, second)
        self.assertEqual(first["file_count"], len(self.rows))
        self.assertNotIn(str(self.root), json.dumps(first))

    def test_exclusion_inventory_is_required_and_excluded_renames_are_rejected(self):
        inventory = self.backing / "tools/excluded.sha256"
        with patch.object(source,"ROOT",self.backing):
            for data in ("", "x"*64, ("1"*64+"\n")*2):
                inventory.write_text(data)
                with self.assertRaisesRegex(ValueError,"exclusion"):
                    source.excluded_digests()
            inventory.write_text(audit.sha256(self.paths["README.md"].read_bytes())+"\n")
            with self.assertRaisesRegex(audit.ReviewError,"Review public"):
                audit.verified_listing(self.paths)
            with self.assertRaisesRegex(ValueError,"Excluded"):
                source.review_sources(self.paths)

    def test_later_editions_cannot_include_bytes_changed_after_review(self):
        with patch.object(source,"ROOT",self.backing):
            (self.backing / "tools/excluded.sha256").write_text("0"*64+"\n")
            reviewed = source.review_sources(self.paths)
            source.stage(self.stage,self.paths,reviewed)
            self.paths["README.md"].write_bytes(b"changed")
            for operation in (lambda: source.check(self.paths,reviewed),
                              lambda: source.stage(self.root/"second",self.paths,reviewed),
                              lambda: source.package(self.root,"source",self.paths,reviewed)):
                with self.assertRaisesRegex(ValueError,"changed after review"):
                    operation()
            self.assertEqual((self.stage/"README.md").read_bytes(),b"[Run](tools/go.sh)\n")
            self.assertFalse((self.root/"ReverseMaxxing-source.zip").exists())
            self.assertFalse((self.root/"ReverseMaxxing-source.zip.sha256").exists())

if __name__ == "__main__":
    unittest.main()
