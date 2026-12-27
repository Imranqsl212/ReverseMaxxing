# SPDX-License-Identifier: MIT
"""Exercise the release auditor without running a binary or reading a user profile."""
import base64
import io
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sbom as s


def package(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as z:
        for name, value in files.items():
            item = zipfile.ZipInfo(name)
            mode, payload = value if isinstance(value, tuple) else (stat.S_IFREG | 0o644, value)
            item.external_attr = mode << 16
            z.writestr(item, payload)
    return stream.getvalue()


def properties(row):
    return {pair["name"].removeprefix("rmx:"): pair["value"] for pair in row["properties"]}


class Audit(unittest.TestCase):
    def archive(self, files, **kw):
        z = self.enterContext(zipfile.ZipFile(io.BytesIO(package(files))))
        return s.Archive(z, kw.pop("denied", set()), **kw)

    def test_paths_are_canonical_and_private_markers_not_logged(self):
        for name in ("../a", "a//b", "a/./b", "/tmp/a", "c:/a", "a\\b", ".git/HEAD",
                     "sample.sqlite3", ".env", "notes.key", "app/" + "home/example/test"):
            with self.subTest(name=name), self.assertRaises(s.Invalid):
                self.archive({name: b"x"})
        for files in ({"A": b"x", "a": b"y"}, {"é": b"x", "e\u0301": b"y"},
                      {"a":b"x", "a/item":b"y"}, {"a/item":b"y", "A":b"x"}):
            with self.assertRaises(s.Invalid):
                self.archive(files)
        marker = b"/" + b"Users" + b"/example-person/profile"
        with self.assertRaises(s.Invalid) as err:
            self.archive({"x": b"a" * (s.MIB - 2) + marker})
        self.assertNotIn("example-person", str(err.exception))
        with self.assertRaises(s.Invalid):
            self.archive({"renamed.js": b"example"}, denied={s.digest(b"example")})

    def test_only_direct_links_inside_mac_resources(self):
        link = stat.S_IFLNK | 0o777
        file = s.RES + "data/a"
        alias = s.RES + "legal/b"
        a = self.archive({file: b"x", alias: (link, b"../data/a")}, mac=True)
        self.assertEqual(a.links[alias], file)
        self.assertEqual(a.sha(alias), s.digest(b"../data/a"))
        row = s.bundled(a, "example", "ex", file, alias)
        self.assertEqual(properties(row)["notice-sha256"], s.digest(b"x"))
        for bad in (b"/data/a", b"../../Info.plist", b"b", b"absent"):
            with self.assertRaises(s.Invalid):
                self.archive({file: b"x", alias: (link, bad)}, mac=True)
        with self.assertRaises(s.Invalid):
            self.archive({file: b"x", alias: (link, b"../data/a")})

    def test_release_layout_rejects_private_trailers_extra_folders_and_surprise_executables(self):
        stem = "ReverseMaxxing-Linux-x64"
        def fixture(name="ReverseMaxxing",mode=stat.S_IFREG|0o755,year=2026):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream,"w") as out:
                item = zipfile.ZipInfo(name,(year,1,1,0,0,0))
                item.create_system = 3
                item.external_attr = mode << 16
                out.writestr(item,b"teaching sample")
            return stream.getvalue()
        def check(data):
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                s.check_packaging(archive,stem,len(data))
        valid = fixture()
        check(valid)
        for changed in (valid+b"extra",b"extra"+valid,fixture(name="README.md"),
                        fixture(mode=stat.S_IFREG|0o777),fixture(year=2025)):
            with self.assertRaises(s.Invalid):
                check(changed)
        with self.assertRaisesRegex(s.Invalid,"empty directory"):
            self.archive({"README.md":b"notes","unexpected/":(stat.S_IFDIR|0o755,b"")})

    def test_demo_contains_two_fonts_and_both_notices(self):
        html = (s.ROOT / "docs/demo/index.html").read_bytes()
        self.assertEqual(len(s.demo_components(html)), 2)
        for broken in (html.replace(b"font-licenses", b"removed"), html.replace(b"woff2;base64", b"broken")):
            with self.assertRaises(s.Invalid):
                s.demo_components(broken)

    def test_site_inventory_matches_the_relocatable_sources_and_rejects_stale_assets(self):
        base = s.SITE + "/"
        demo = (s.ROOT/"docs/demo/index.html").read_bytes()
        files = {base+"demo/index.html":demo, base+"LICENSE":(s.ROOT/"LICENSE").read_bytes()}
        files[base+"width/width_verify.py"] = (s.ROOT/"tools/width_verify.py").read_bytes()
        for name,path in s.source.files().items():
            if not name.startswith(("docs/site/", "docs/width/")):
                continue
            relative = name.removeprefix("docs/site/").removeprefix("docs/")
            content = path.read_bytes()
            if relative in ("index.html","README.md"):
                content = content.replace(b"../demo/index.html",b"demo/index.html").replace(b"../../LICENSE",b"LICENSE")
                content = content.replace(b"../width/index.html",b"width/index.html")
            if relative in ("width/index.html", "width/width.css"):
                content = content.replace(b"../site/",b"../")
            if relative in ("width/VERIFY.md", "width/width.js"):
                content = content.replace(b"../../tools/width_verify.py", b"width_verify.py")
            files[base+relative] = content
        self.assertEqual(len(s.site_components(self.archive(files),demo)),2)
        for path in ("site.js","README.md","media/favicon.svg","media/extra.png","width/observations.js","width/studio.js",
                     "width/width_verify.py","width/observations.csv","width/selected.json"):
            with self.subTest(path=path),self.assertRaises(s.Invalid):
                s.site_components(self.archive({**files,base+path:b"changed"}),demo)

    def test_metadata_is_not_a_wheel_hash_and_record_covers_every_member(self):
        base = s.RES + "packages/"
        dist = "lesson-2.1.dist-info/"
        files = {dist + "METADATA": b"Name: lesson\nVersion: 2.1\nLicense: MIT\n",
                 dist + "LICENSE": b"Example", "lesson/__init__.py": b"pass"}
        lines = []
        for path, data in files.items():
            value = base64.urlsafe_b64encode(bytes.fromhex(s.digest(data))).decode().rstrip("=")
            lines.append(f"{path},sha256={value},{len(data)}\n")
        files[dist + "RECORD"] = ("".join(lines) + dist + "RECORD,,\n").encode()
        rows = [dict(path="packages/" + dist + "METADATA", name="lesson", version="2.1", license="MIT",
                     notice="packages/" + dist + "LICENSE")]
        def check(data):
            a = self.archive({base + path: payload for path, payload in data.items()})
            with patch.object(s.kit, "pins", return_value={"lesson": "2.1"}):
                return s.python_packages(a, rows)[0]
        row = check(files)
        self.assertEqual(row["purl"], "pkg:pypi/lesson@2.1")
        self.assertNotIn("hashes", row)
        self.assertEqual(properties(row)["record-members"], "4")
        for addition in ({"lesson/__init__.py": b"different"}, {"extra": b"added"}):
            with self.assertRaises(s.Invalid):
                check({**files, **addition})

    def test_individual_jar_version_and_notice_come_from_the_artifact(self):
        path = s.ENGINE + "Ghidra/Example/lib/sum-1.0.jar"
        inside = {"META-INF/MANIFEST.MF": b"Manifest-Version: 1.0\r\n",
                  "META-INF/LICENSE": b"Additional license", "META-INF/NOTICE": b"Credits",
                  "META-INF/maven/example/sum/pom.properties": b"groupId=example\nartifactId=sum\nversion=1.0\n",
                  "META-INF/maven/example/utility/pom.properties": b"groupId=example\nartifactId=utility\nversion=2\n"}
        archive = package(inside)
        module = s.ENGINE + "Ghidra/Example/Module.manifest"
        contents = {path:archive, module:b"MODULE FILE LICENSE: lib/sum-1.0.jar MIT\n",
                    s.ENGINE + "licenses/MIT.txt": b"Terms"}
        a = self.archive(contents,mac=True)
        with zipfile.ZipFile(io.BytesIO(archive)) as jar:
            auxiliary, component = s.jar_components(a,path,jar,s.ghidra_notices(a))
        self.assertEqual(component["version"], "1.0")
        self.assertEqual(component["purl"], "pkg:maven/example/sum@1.0")
        self.assertEqual(component["licenses"], [{"license":{"id":"MIT"}}])
        self.assertEqual(properties(component)["notice-sha256"], s.digest(b"Terms"))
        self.assertEqual(properties(component)["jar-notice-sha256"], s.digest(b"Credits"))
        self.assertEqual(properties(component)["jar-license-sha256"], s.digest(b"Additional license"))
        self.assertEqual(component["hashes"][0]["content"],s.digest(archive))
        self.assertNotIn("licenses", auxiliary)
        self.assertNotIn("hashes", auxiliary)
        self.assertEqual(properties(auxiliary)["notice-status"], "unresolved")

    def test_undeclared_jar_keeps_its_digest_without_fabricating_terms(self):
        path = s.ENGINE + "Ghidra/Example/lib/demo.jar"
        archive = package({"META-INF/MANIFEST.MF":b"Manifest-Version: 1.0\r\n"})
        a = self.archive({path:archive},mac=True)
        with zipfile.ZipFile(io.BytesIO(archive)) as jar:
            component, = s.jar_components(a,path,jar,{})
        self.assertNotIn("licenses", component)
        self.assertNotIn("version", component)
        self.assertEqual(properties(component)["notice-status"], "unresolved")
        self.assertEqual(component["hashes"],s.hashes(s.digest(archive)))

    def test_declared_graph_covers_only_present_unconditional_requirements(self):
        path = "packages/example-2.dist-info/METADATA"
        a = self.archive({s.RES + path: (
            b"Name: Example\nVersion: 2\nRequires-Dist: Other_Lib (>=1)\n"
            b"Requires-Dist: Optional; extra == 'docs'\nRequires-Dist: Platform; sys_platform == 'win32'\n"
        )})
        rows = [dict(name="Example",source="Python METADATA",path=path)]
        graph = s.declared_relationships(a,rows)
        self.assertEqual(graph,[{"ref":"python:example","dependsOn":["python:other-lib"]}])
        app = {"version":"2.0.0","build":"19"}
        expected = [s.component("example","python:example"),s.component("other","python:other-lib")]
        doc = s.bill("app.zip",s.digest(b"sample"),app,expected,relationships=graph)
        self.assertEqual(json.loads(doc)["dependencies"],graph)
        with self.assertRaisesRegex(s.Invalid, "dependency"):
            s.bill("app.zip",s.digest(b"sample"),app,expected[:-1],relationships=graph)

    def test_bom_has_no_clock_no_home_path_and_stable_order(self):
        files = self.archive({"z":b"z","abc":b"abc"}).files
        app = {"version":"2.0.0","build":"19"}
        a = s.component("demo", "d", version="1", license="MIT")
        b = s.component("second", "b")
        sha = s.digest(b"archive")
        report = s.bill("demo.zip",sha,app,[a,b],files)
        self.assertEqual(report,s.bill("demo.zip",sha,app,[b,a],dict(reversed(list(files.items())))))
        self.assertNotIn(str(s.ROOT).encode(), report)
        doc = json.loads(report)
        self.assertEqual(doc["bomFormat"],"CycloneDX")
        self.assertEqual(doc["specVersion"],"1.5")
        self.assertEqual(doc["metadata"]["component"]["hashes"],s.hashes(sha))
        self.assertNotIn("timestamp",doc["metadata"])
        self.assertEqual(doc["compositions"][0]["aggregate"],"incomplete")
        self.assertEqual(len(doc["components"]),4)
        with self.assertRaises(s.Invalid):
            s.bill("demo.zip",sha,app,[a,a],files)

    def test_recipe_is_tied_to_reviewed_sources_without_a_machine_path(self):
        full = {"tools/package_source.py": s.digest(b"package"),"tools/site.mjs": s.digest(b"site"),
                "tools/build-demo.mjs": s.digest(b"demo"),"port/rebuild.sh": s.digest(b"studio")}
        reader = {"portable/build.py": s.digest(b"reader")}
        inventory = {False: full, True: reader}
        for stem,path in ((s.MAC,"port/rebuild.sh"),(s.SITE,"tools/site.mjs"),
                          ("demo","tools/build-demo.mjs"),("ReverseMaxxing-Reader-source","tools/package_source.py"),
                          ("ReverseMaxxing-Linux-x64","portable/build.py")):
            details = s.recipe(stem,inventory)
            listing = inventory[stem in s.READERS]
            self.assertEqual(details["recipe"],path)
            self.assertEqual(details["recipe_sha256"],listing[path])
            self.assertEqual(details["review_source_sha256"],s.source.source_identity(listing))
        with patch.object(s.source,"files",return_value={"one.py":Path(__file__)}),self.assertRaises(s.Invalid):
            s.checkout_hashes(False,{s.kit.sha256(Path(__file__))})

    def test_origin_evidence_is_limited_to_public_metadata_and_keeps_its_own_hash(self):
        url = "https://registry.npmjs.org/example/-/example-1.tgz"
        origin = s.origin(url,"distribution","Locked input.",s.digest(b"input"))
        component = s.component("example","package:example",origins=[origin])
        self.assertEqual(component["externalReferences"][0]["hashes"],s.hashes(s.digest(b"input")))
        self.assertNotIn("hashes",component)
        for bad in ("file:///tmp/project","https://example.invalid/trial",url+"?request=private",
                    "https://example@github.com/source",url+"\n",url+"#fragment"):
            with self.assertRaises(s.Invalid) as error:
                s.origin(bad,"website","Test")
            self.assertNotIn(bad,str(error.exception))

    def test_python_origins_only_use_matching_metadata_and_package_name(self):
        repo = "https://github.com/pallets/click"
        def parse(text):
            return s.BytesHeaderParser().parsebytes(text.encode())
        fields = parse("Project-URL: Source, "+repo+"/\n")
        self.assertEqual(s.python_origins("click",fields)[0]["url"],repo)
        self.assertEqual(s.python_origins("click",fields)[0]["type"],"vcs")
        self.assertEqual(s.python_origins("click",parse("Home-page: "+repo))[0]["type"],"website")
        self.assertEqual(s.python_origins("unknown",fields),[])
        for line in ("Project-URL: Issues, "+repo,"Home-page: "+repo+"?extra=1","Home-page: "+repo+"-other"):
            with self.assertRaises(s.Invalid) as error:
                s.python_origins("click",parse(line))
            self.assertNotIn(repo,str(error.exception))

    def test_editor_filesystem_hashes_inner_libraries_and_excludes_empty_archives(self):
        def fs(items, extra=b""):
            header = json.dumps([[name,len(data)] for name,data in items]).encode()
            return len(header).to_bytes(4, "little")+header+b"".join(data for _,data in items)+extra
        marker = b"!<arch>\n"
        py = s.RES+"web/languages/python.fs"
        cc = s.RES+"web/languages/clang.fs"
        payload = marker+b"classroom archive"
        a = self.archive({
            py:fs([("/usr/local/lib/python311.zip", b"sample zip")]),
            cc:fs([("/sys/lib/libc++.a", payload),
                   ("/sys/lib/libdl.a", marker),
                   ("/sys/include/demo.h", b"header")]),
            s.RES+"licenses/editor/python-LICENSE":b"PSF",
            s.RES+"licenses/editor/libcxx-LICENSE":b"library terms",
        },mac=True)
        py_component,library = s.editor_libraries(a,{py:{},cc:{}})
        self.assertEqual(py_component["name"],"python311.zip")
        self.assertEqual(library["hashes"],s.hashes(s.digest(payload)))
        self.assertEqual(properties(library)["evidence-sha256"],a.sha(cc))
        self.assertEqual(properties(library)["notice-status"],"related-terms")
        self.assertNotIn("version",library)
        self.assertNotIn("licenses",library)
        for data in (fs([("a",b"x")]),fs([("/a",b"x"),("/a",b"y")]),
                     fs([("/b/../a",b"x")]),fs([("/a",b"x")],b"y"),fs([("/a",b"z")])[:-1]):
            with self.assertRaises(s.Invalid):
                list(s.virtual_files(data))

    def test_all_six_reader_cpu_and_os_pairs_have_distinct_file_headers(self):
        for os_name,arch in s.READERS.values():
            arm = arch=="arm64"
            if os_name=="windows":
                data = b"MZ"+bytes(58)+(64).to_bytes(4,"little")+b"PE\0\0"+(b"\x64\xaa" if arm else b"\x64\x86")
            elif os_name=="darwin":
                data = b"\xcf\xfa\xed\xfe"+(b"\x0c" if arm else b"\x07")+b"\x00\x00\x01"
            else:
                data = b"\x7fELF\x02\x01"+bytes(12)+(b"\xb7\x00" if arm else b"\x3e\x00")
            matches = [candidate for candidate in s.READERS.values() if s.reader_target(data,*candidate)]
            self.assertEqual(matches,[(os_name,arch)])
            self.assertFalse(s.reader_target(data[:-1],os_name,arch))

    def test_go_build_information_checks_module_and_target_without_executing_code(self):
        def fixture(extra=b""):
            record = (bytes(16)+b"path\treversemaxxing/reader\nmod\treversemaxxing/reader\t(devel)\t\n"
                      b"build\tGOOS=linux\nbuild\tGOARCH=arm64\nbuild\tCGO_ENABLED=0\n"
                      b"build\t-trimpath=true\n"+extra+bytes(16))
            encoded = bytes([(len(record)&127)|128,len(record)>>7])
            return b"\xff Go buildinf:\x08\x02"+bytes(16)+b"\x08go1.26.4"+encoded+record
        valid = fixture()
        self.assertEqual(s.go_version(valid,"linux","arm64"),"1.26.4")
        for invalid in (valid[:-1],valid+valid,valid.replace(b"arm64",b"amd64"),
                        fixture(b"dep\texample\tv1.0\n"),fixture(b"build\tvcs=git\n"),
                        valid.replace(b"CGO_ENABLED=0",b"CGO_ENABLED=1")):
            with self.assertRaises(s.Invalid):
                s.go_version(invalid,"linux","arm64")

    def test_go_vendor_versions_and_license_texts_can_be_rechecked_locally(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve() / "libexec"
        vendor = root / "src/vendor"
        vendor.mkdir(parents=True)
        version = "1.26.4"
        (root/"VERSION").write_bytes(("go"+version+"\ntime 2026-05-29\n").encode())
        notice = b"Shared license text"
        (root.parent/"LICENSE").write_bytes(notice)
        modules = "\n".join("# golang.org/x/"+name+" v"+value
                            for name,value in s.GO_VENDOR[version].items()).encode()
        (vendor/"modules.txt").write_bytes(modules)
        for name in s.GO_VENDOR[version]:
            path = vendor/"golang.org/x"/name
            path.mkdir(parents=True)
            (path/"LICENSE").write_bytes(notice)
        with patch.object(s,"GO_LICENSE_SHA256",s.digest(notice)), \
             patch.dict(s.GO_MANIFEST_SHA256,{version:s.digest(modules)}):
            self.assertEqual(s.verify_go_root(root),version)
            (root/"LICENSE").write_bytes(notice)
            self.assertEqual(s.verify_go_root(root),version)
            for path,reason in ((vendor/"golang.org/x/net/LICENSE","license"),(vendor/"modules.txt","manifest"),
                                (root/"LICENSE","license"),(root/"VERSION","release")):
                previous = path.read_bytes()
                path.write_bytes(b"changed")
                with self.subTest(file=path.name),self.assertRaisesRegex(s.Invalid,reason):
                    s.verify_go_root(root)
                path.write_bytes(previous)
            with patch.dict(s.GO_VENDOR[version],{"net":"1.0.0"}), self.assertRaisesRegex(s.Invalid,"versions"):
                s.verify_go_root(root)

    def test_optional_scopes_are_explicit_and_duplicate_zips_are_rejected(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        dirs = [root / "local",root / "public"]
        for folder in dirs:
            folder.mkdir()
        for index,stem in enumerate(s.READERS):
            (dirs[index%2]/(stem+".zip")).touch()
        self.assertEqual(set(s.release_files(dirs,"readers",True)),set(s.READERS))
        with self.assertRaisesRegex(s.Invalid,"Missing release"):
            s.release_files(dirs,"release",True)
        for stem in ("ReverseMaxxing-source","ReverseMaxxing-Reader-source",s.SITE):
            (dirs[1]/(stem+".zip")).touch()
        self.assertEqual(len(s.release_files(dirs,"sources",False)),3)
        (dirs[0]/(s.MAC+".zip")).touch()
        self.assertEqual(len(s.release_files(dirs,"release",True)),10)
        self.assertEqual(set(s.release_files(dirs,"studio",False)),{s.MAC})
        self.assertEqual(set(s.release_files(dirs,"site",False)),{s.SITE})
        self.assertEqual(set(s.release_files(dirs,"public",True)),set(s.release_files(dirs,"release",True))-{s.MAC})
        (dirs[1]/(s.MAC+".zip")).touch()
        with self.assertRaisesRegex(s.Invalid,"Ambiguous"):
            s.release_files(dirs,"release",True)
        with self.assertRaisesRegex(s.Invalid,"outside"):
            s.release_files(dirs,"sources",True)

    def test_fresh_exports_refuse_overwrite_and_verify_detects_stale_documents(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        name = "ReverseMaxxing-demo.cdx.json"
        out = root / "SBOM"
        with patch.object(s,"documents", return_value={name:b"sample"}):
            created = s.export("generate",root,None,out)
            self.assertEqual(created,s.export("verify",root,None,out))
            with self.assertRaisesRegex(s.Invalid,"empty"):
                s.export("generate",root,None,out)
            with self.assertRaisesRegex(s.Invalid,"outside"):
                s.export("generate",root,None,root/"test.app/Contents/checks")
            (out/name).write_bytes(b"change")
            with self.assertRaisesRegex(s.Invalid,"mismatch"):
                s.export("verify",root,None,out)
            (out/"stale.cdx.json").touch()
            with self.assertRaisesRegex(s.Invalid,"inventory"):
                s.export("verify",root,None,out)


if __name__ == "__main__":
    unittest.main()
