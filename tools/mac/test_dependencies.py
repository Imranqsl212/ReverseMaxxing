# SPDX-License-Identifier: MIT
"""Synthetic dependency snapshots. No download, signing identity or app bundle."""
import hashlib
import io
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from archives import sha256, write_zip
import dependencies as build


def font_names(font):
    """Read reviewed WOFF2 files only. Node provides the Brotli decoder in CI."""
    if font[:4] != b"wOF2":
        raise ValueError("Unexpected font container")
    cursor = 48

    def number():
        nonlocal cursor
        value = 0
        for _ in range(5):
            byte = font[cursor]
            cursor += 1
            value = (value << 7) + (byte & 127)
            if byte < 128:
                return value
        raise ValueError("Unsupported table length")

    offset, names = 0, None
    for _ in range(int.from_bytes(font[12:14], "big")):
        flag = font[cursor]
        cursor += 1
        table, transform = flag & 63, flag >> 6
        if table == 63:  # Explicit tag
            cursor += 4
        size = number()
        if transform != (3 if table in (10,11) else 0):  # glyf and loca use transform 3 for identity
            size = number()
        if table == 5:
            names = offset
        offset += size
    compressed = font[cursor:cursor+int.from_bytes(font[20:24], "big")]
    decoder = "process.stdout.write(require('node:zlib').brotliDecompressSync(require('node:fs').readFileSync(0)))"
    payload = subprocess.check_output(["node", "-e", decoder], input=compressed, timeout=10)
    if names is None or len(payload) != offset:
        raise ValueError("Unexpected font table layout")
    _,count,start = struct.unpack_from(">3H",payload,names)
    records = {}
    for i in range(count):
        platform,_,_,key,size,index = struct.unpack_from(">6H",payload,names+6+12*i)
        if platform == 3:
            pos = names+start+index
            records.setdefault(key,set()).add(payload[pos:pos+size].decode("utf-16be"))
    return records


class Dependencies(unittest.TestCase):
    def test_optional_demanglers_are_an_exact_pair_separate_from_the_unmodified_kit(self):
        import engine122, gnu
        item = dict(sha256="d"*64, kind="file", size=16)
        base = {"packages/pyghidra-3.2.0.dist-info/METADATA": item,
                "jre/release": item, "engines/ghidra/Ghidra/application.properties": item}
        with patch.object(engine122, "TREE", engine122.tree(base)):
            for extra in ({}, gnu.RAW, gnu.SIGNED):
                self.assertTrue(engine122.check({**base, **extra}))
            for extra in ({gnu.HELPERS[0]: gnu.SIGNED[gnu.HELPERS[0]]},
                          {**gnu.SIGNED, gnu.HELPERS[0]: item},
                          {**gnu.SIGNED, gnu.PREFIX+"other": item},
                          {**gnu.SIGNED, "jre/release": dict(item, size=2)}):
                with self.assertRaises(ValueError):
                    engine122.check({**base, **extra})

    def test_updated_runtime_is_a_complete_second_lock(self):
        import engine122
        req = build.ROOT / "port/requirements.txt"
        self.assertEqual(build.pins(req)["pyghidra"], "3.1.0")
        self.assertEqual(build.pins(req, modern=True)["pyghidra"], "3.2.0")
        self.assertNotIn("engine122.tree", build.locks())
        self.assertEqual(build.locks(modern=True)["engine122.tree"], engine122.TREE)
        self.assertFalse(engine122.check({}))
        item = dict(sha256="f"*64, kind="file", size=1)
        small = {"packages/pyghidra-3.2.0.dist-info/METADATA": item, "jre/release": item,
                 "engines/ghidra/Ghidra/application.properties": item}
        with self.assertRaises(ValueError):
            engine122.check(small)
        with patch.object(engine122, "TREE", engine122.tree(small)):
            self.assertTrue(engine122.check(small))
            with self.assertRaises(ValueError):
                engine122.check({**small, "packages/pyghidra-3.1.0.dist-info/METADATA": item})
            with self.assertRaises(ValueError):
                engine122.check({**small, "jre/release": dict(item, size=2)})
            with self.assertRaises(ValueError):
                engine122.check({key: row for key, row in small.items() if key != "jre/release"})

    def test_modern_inputs_have_no_foreign_helpers_or_external_paths(self):
        import engine122
        for name in ("../a", "/root", "//root", "foo/../bar", "./foo", "a\\b", "a//b"):
            with self.assertRaises(ValueError):
                engine122.relative(name)
        for name in ("Ghidra/Features/Decompiler/os/mac_arm_64/decompile", "Ghidra/x/wrong.dll",
                     "Ghidra/Features/GhidraServer/data/yajsw-stable-13.18/jar", "other/asset"):
            self.assertIsNone(engine122.projection(name))
        self.assertEqual(engine122.projection(engine122.CPP + "program.cc"), "cpp/program.cc")
        self.assertEqual(engine122.projection("LICENSE"), "engines/ghidra/LICENSE")
        target = self.base / "kit"
        file = self.base / "unexpected"
        file.write_bytes(b"example")
        with self.assertRaises(ValueError):
            engine122.prepare(file, file, target)
        self.assertFalse(target.exists())

    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.resources = self.base/"Example.app/Contents/Resources"
        self.resources.mkdir(parents=True)

    def write(self,name,value="test"):
        return self._write(self.resources/name,value)

    @staticmethod
    def _write(path,value="test"):
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(value,encoding="utf-8")
        return path

    def wheel(self,name="Example_Pkg",version="7.2",license="MIT"):
        directory = f"packages/{name}-{version}.dist-info"
        self.write(directory+"/METADATA",f"Name: {name}\nVersion: {version}\nLicense: {license}\n")
        return directory

    def test_decoder_is_optional_but_an_incomplete_install_is_rejected(self):
        self.assertFalse(build.decoder.check({"web/index.html": {}}))
        with self.assertRaisesRegex(ValueError, "wheel"):
            build.decoder.check({build.decoder.LIBRARY: dict(kind="file", size=1, sha256="0"*64)})
        with self.assertRaisesRegex(ValueError, "item type"):
            build.decoder.check({build.decoder.LIBRARY: dict(kind="link")})
        wheel = self.base / build.decoder.WHEEL
        wheel.write_bytes(b"not the pinned file")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            build.decoder.install(wheel, self.base / "Example.app")
        self.assertFalse((self.resources / "decoder").exists())

    def test_decoder_never_overwrites_an_existing_component(self):
        wheel = self.base / build.decoder.WHEEL
        with zipfile.ZipFile(wheel, "w") as z:
            z.writestr("capstone/__init__.py", b"")
        existing = self.write("decoder/local", "keep this")
        with patch.object(build.decoder, "SHA256", sha256(wheel)):
            with self.assertRaisesRegex(ValueError, "fresh"):
                build.decoder.install(wheel, self.base / "Example.app")
        self.assertEqual(existing.read_text(), "keep this")

    def test_python_pins_are_exact_and_wheel_is_part_of_inventory(self):
        path = self.base/"requirements.txt"
        path.write_text("# local\nExample_Pkg==7.2\n")
        expected = build.pins(path)
        self.assertEqual(expected,{"example-pkg":"7.2","pyghidra":"3.1.0"})
        self.write(self.wheel()+"/licenses/LICENSE")
        with self.assertRaisesRegex(ValueError,"Missing Python"):
            build.installed_python(self.resources,expected)
        self.write(self.wheel("PyGhidra","3.1.0")+"/LICENSE")
        self.assertEqual(len(build.installed_python(self.resources,expected)),2)
        for invalid in ("abc>=1.0", "abc==1\nabc==2", "pyghidra==3.1.0", "abc==*"):
            path.write_text(invalid)
            with self.assertRaises(ValueError):
                build.pins(path)

    def test_bad_package_version_missing_notice_and_duplicates_fail_closed(self):
        path = self.wheel()
        expected = {"example-pkg":"7.2"}
        with self.assertRaisesRegex(ValueError,"Missing license"):
            build.installed_python(self.resources,expected)
        self.write(path+"/licenses/LICENSE")
        with self.assertRaisesRegex(ValueError,"changed Python"):
            build.installed_python(self.resources,{"example-pkg":"7.3"})
        self.write(self.wheel("Example.Pkg")+"/licenses/LICENSE")
        with self.assertRaisesRegex(ValueError,"changed Python"):
            build.installed_python(self.resources,expected)

    def test_lief_only_uses_shared_apache_license_when_present(self):
        self.wheel("lief","0.16.6","Apache License 2.0")
        expected = {"lief":"0.16.6"}
        with self.assertRaises(ValueError):
            build.installed_python(self.resources,expected)
        name = "engines/ghidra/licenses/Apache_License_2.0.txt"
        self.write(name)
        self.assertEqual(build.installed_python(self.resources,expected)[0][4],name)

    def test_locks_match_checked_in_requirements(self):
        lock = build.locks()
        self.assertEqual(lock["requirements.txt"],sha256(build.ROOT/"port/requirements.txt"))
        self.assertEqual(lock["editor.lock.json"],sha256(build.editor_inputs.LOCK))
        self.assertEqual(len(build.pins(build.ROOT/"port/requirements.txt")),26)
        with patch.object(build.inputs,"materials",return_value={}):
            with self.assertRaisesRegex(ValueError,"Dependency files changed"):
                build.locks()

    def test_projected_zip_compares_installed_files_including_links_and_modes(self):
        source = self.base/"input"
        src = f"runtime/{build.inputs.PYTHON_DIR}/"
        for path in ("jre/release","jre/bin/java","packages/pkg/data.txt",src+"lib/libpython3.12.dylib",
                     src+"include/compile.h","node_modules/react/LICENSE","engine/Ghidra/application.properties",
                     "engine/"+build.engine.WHEEL,"engine/"+build.engine.CPP+"demo.cc"):
            self._write(source/path)
        (source/"jre/bin/java").chmod(0o755)
        (source/"jre/link").symlink_to("release")
        self.write("jre/release")
        self.write("jre/bin/java").chmod(0o755)
        (self.resources/"jre/link").symlink_to("release")
        self.write("packages/pkg/data.txt")
        self.write("python/lib/libpython3.12.dylib")
        self.write("licenses/react/LICENSE")
        self.write("engines/ghidra/Ghidra/application.properties")
        self.write(build.components.REQUIRED["ghidra"][1],"compiled locally")
        self.write("web/app.js","local ui")
        snapshot = self.base/"source.zip"
        write_zip(source,snapshot,parent=False)
        catalog = {"locks":{"snapshot":sha256(snapshot)},"files":build.components.scan(self.resources)}
        self.assertEqual(build.verify_snapshot(snapshot,catalog),7)
        self.write("python/new-dylib")
        catalog["files"] = build.components.scan(self.resources)
        with self.assertRaisesRegex(ValueError,"outside the pinned"):
            build.verify_snapshot(snapshot,catalog)
        self.write("jre/release","different")
        catalog["files"] = build.components.scan(self.resources)
        with self.assertRaisesRegex(ValueError,"differs from locked snapshot"):
            build.verify_snapshot(snapshot,catalog)
        with zipfile.ZipFile(snapshot,"a") as archive:
            archive.writestr("unexpected.txt","changed")
        with self.assertRaisesRegex(ValueError,"archive differs"):
            build.verify_snapshot(snapshot,catalog)

    def test_extra_staged_editor_files_are_rejected(self):
        self.write("web/languages/demo.fs")
        self.write("licenses/editor/LICENSE")
        expected = build.components.scan(self.resources)
        self.write("web/app.js")
        with patch.object(build.editor_inputs,"inventory",return_value=expected):
            build.check_editor(None,build.components.scan(self.resources))
            self.write("web/languages/other.wasm")
            with self.assertRaisesRegex(ValueError,"Editor outputs"):
                build.check_editor(None,build.components.scan(self.resources))

    def test_editor_catalog_does_not_materialize_a_second_payload_tree(self):
        editor = build.editor_inputs
        raw = self.base / "inputs"
        raw.mkdir()
        def pack(name, members):
            with tarfile.open(raw / name, "w:gz") as bundle:
                for filename, payload in members.items():
                    member = tarfile.TarInfo(filename)
                    member.size = len(payload)
                    bundle.addfile(member, io.BytesIO(payload))

        for name, version, archive, path, notice in [
            ("@runno/wasi", "0.10.3", "wasi.tgz", "dist/main.js", "LICENSE"),
            ("@antonz/lua-wasi", "5.4.6", "lua.tgz", "dist/lua.wasm", "README.md")
        ]:
            meta = dict(name=name, version=version, license="MIT")
            pack(archive, {"package/package.json": json.dumps(meta).encode(),
                           "package/" + path: b"payload", "package/" + notice: b"notice"})
        for name in ("python-3.11.3.tar.gz", "clang-fs.tar.gz"):
            pack(name, {"dir/a": b"\xff", "empty": b"", "tail": b"\x01\x02"})
        for name in ("lua-license", "demo.wasm", "some-LICENSE"):
            (raw / name).write_bytes(name.encode())
        assets = {p.name: dict(sha256=sha256(p)) for p in raw.iterdir()}
        with patch.object(editor, "ASSETS", assets), patch.object(editor, "DERIVED", {}):
            editor.stage(raw, self.resources)
            data = (self.resources / "web/languages/python.fs").read_bytes()
            header = b'[["/dir/a",1],["/empty",0],["/tail",2]]'
            self.assertEqual(data, struct.pack("<I", len(header)) + header + b"\xff\x01\x02")
            files = build.components.scan(self.resources)
            with patch.object(tempfile, "TemporaryDirectory", side_effect=AssertionError("restaged assets")):
                build.check_editor(raw, files)
                for key in files:
                    with self.subTest(key=key):
                        with self.assertRaisesRegex(ValueError, "Editor outputs"):
                            build.check_editor(raw, {**files, key: dict(files[key], sha256="0"*64)})
                with self.assertRaisesRegex(ValueError, "Editor outputs"):
                    build.check_editor(raw, {**files, "web/languages/extra.fs": {}})
                key = "web/languages/demo.wasm"
                for wrong in (dict(kind="executable"), dict(kind="link"), dict(size=0)):
                    with self.subTest(wrong=wrong), self.assertRaisesRegex(ValueError, "Editor outputs"):
                        build.check_editor(raw, {**files, key: {**files[key], **wrong}})
                with self.assertRaisesRegex(ValueError, "Editor outputs"):
                    build.check_editor(raw, {k:v for k,v in files.items() if k != key})
                with patch.object(editor, "DERIVED", {"web/languages/python.fs": ("python-3.11.3.tar.gz", "0"*64)}):
                    with self.assertRaisesRegex(ValueError, "changed editor output"):
                        build.check_editor(raw, files)
                (raw / "demo.wasm").write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "changed editor input"):
                    build.check_editor(raw, files)

    @unittest.skipUnless(shutil.which("node"), "Node.js required to run the actual map generator")
    def test_map_bytes_match_the_project_generator_and_reject_changed_templates(self):
        port = build.ROOT/"port"
        actual = subprocess.check_output(["node",port/"map-assets.cjs"],timeout=15)
        self.assertEqual(build.guide_bytes(port),actual)
        snapshot = self.base/"copy"
        snapshot.mkdir()
        for name in ("map-view.js","map-model.js","receipt.c","map.css","guide.js"):
            data = (port/name).read_text(encoding="utf8").replace("\n","\r\n")
            (snapshot/name).write_bytes(data.encode())
        self.assertEqual(build.guide_bytes(snapshot),actual)
        (snapshot/"map-view.js").write_text("missing substitutions")
        with self.assertRaisesRegex(ValueError,"template"):
            build.guide_bytes(snapshot)

    def test_server_wrapper_is_reviewed_in_inputs_and_omitted_from_new_apps(self):
        engine = build.engine
        sdk = self.base/"kit/engine"
        names = ["Ghidra/Features/GhidraServer/lib/GhidraServer.jar", "licenses/Apache.txt",
                 engine.SERVER_WRAPPER+"wrapper.jar", engine.SERVER_WRAPPER+"LICENSE.txt"]
        rows = [(self._write(sdk/name), name) for name in names]
        with patch.object(engine, "OUT", self.resources), patch.object(engine, "selected_files", return_value=rows) as check:
            engine.stage_engine(sdk)
            check.assert_called_once_with(sdk)
        snapshot = self.base/"kit.zip"
        write_zip(sdk.parent, snapshot, parent=False)
        catalog = {"locks":{"snapshot":sha256(snapshot)}, "files":build.components.scan(self.resources)}
        self.assertEqual(build.verify_snapshot(snapshot, catalog), 2)
        self.assertEqual(set(catalog["files"]), {"engines/ghidra/"+p for p in names[:2]})
        self.write(build.SERVER_WRAPPER+"wrapper.jar")
        catalog["files"] = build.components.scan(self.resources)
        with self.assertRaisesRegex(ValueError, "differs from locked"):
            build.verify_snapshot(snapshot, catalog)
        self.write(build.SERVER_WRAPPER+"LICENSE.txt")
        catalog["files"] = build.components.scan(self.resources)
        self.assertEqual(build.verify_snapshot(snapshot, catalog), 4)
        with self.assertRaisesRegex(ValueError, "server wrapper"):
            build.generate(self.resources.parents[1])

    def test_preflight_recreates_the_tree_digest_inside_the_zip(self):
        inputs = build.inputs
        tree = self.base/"input tree"
        self._write(tree/"jre/bin/java", "trusted sample").chmod(0o755)
        (tree/"jre/alias").symlink_to("bin/java")
        sample = self.base/"mac.zip"
        write_zip(tree, sample, parent=False)
        lock = self.base/"lock.json"
        data = {"locks":inputs.materials(), "sha256":sha256(sample), **inputs.inventory(tree)}
        lock.write_text(json.dumps(data))
        with patch.object(inputs, "LOCK", lock):
            report = inputs.verify(sample)
            self.assertEqual(report["files"],len(report["entries"]))
            self.assertEqual(report["tree_sha256"],data["tree_sha256"])
            self.assertTrue(report["entries"]["jre/alias"].startswith("120777 "))
            self.assertNotIn(str(tree),json.dumps(report))
            data["tree_sha256"] = "0" * 64
            lock.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, "locked tree"):
                inputs.verify(sample)
            with patch.object(inputs.subprocess, "run") as extractor:
                with self.assertRaisesRegex(ValueError, "locked tree"):
                    inputs.restore(sample,self.base/"output")
                extractor.assert_not_called()
                self.assertFalse((self.base/"output").exists())

    def test_ambiguous_kit_members_and_external_links_fail(self):
        for bad in ("../file", "/file", "FILE", "folder/../file", "file/child"):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream,"w") as z:
                for name in ("file",bad):
                    item=zipfile.ZipInfo(name)
                    item.external_attr = 0o100644 << 16
                    z.writestr(item,b"small")
            with self.subTest(name=bad),zipfile.ZipFile(stream) as z,self.assertRaises(ValueError):
                build.inputs.zip_inventory(z)
        stream = io.BytesIO()
        with zipfile.ZipFile(stream,"w") as z:
            link=zipfile.ZipInfo("link")
            link.external_attr = 0o120777 << 16
            z.writestr(link,b"../outside")
        with zipfile.ZipFile(stream) as z,self.assertRaisesRegex(ValueError,"link"):
            build.inputs.zip_inventory(z)

    def test_preparation_refuses_record_collisions_before_creating_any_files(self):
        from types import SimpleNamespace
        path = self.base/"data.zip"
        receipt = path.with_suffix(".zip.sha256")
        for candidate in (path,receipt):
            args = SimpleNamespace(dependencies=self.base,output=path,record=candidate)
            with self.assertRaisesRegex(FileExistsError,"separate"):
                build.inputs.create(args)
            self.assertFalse(path.exists())
            self.assertFalse(receipt.exists())

    def test_kit_reports_selected_engine_files_before_omitting_server_launcher(self):
        src = self.base/"source"
        engine = build.inputs.engine_selector()
        names = [engine.WHEEL, engine.CPP+"helper.cpp", "LICENSE", engine.SERVER_WRAPPER+"example.jar"]
        digest = hashlib.sha256()
        for name in sorted(names, key=lambda n:Path(n).parts):
            file = self._write(src/"engine"/name, "sample")
            digest.update(name.encode()+b"\0"+bytes.fromhex(sha256(file)))
        archive = self.base/"example.zip"
        write_zip(src,archive,parent=False)
        with zipfile.ZipFile(archive) as z:
            rows = build.inputs.zip_inventory(z)
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                build.inputs.engine_inventory(z, rows, engine)
            with patch.object(engine,"FINGERPRINT",digest.hexdigest()):
                result = build.inputs.engine_inventory(z, rows, engine)
            self.assertEqual(result["verified_inputs"],4)
            self.assertEqual(result["server_launcher_omissions"],1)
            self.assertEqual(result["omitted_bytes"],6)
            self.assertEqual(result["wheel_sha256"],sha256(src/"engine"/engine.WHEEL))

    def test_kit_reports_build_only_npm_packages_and_shared_license(self):
        src = self.base/"node"
        lock = json.loads((build.ROOT/"port/package-lock.json").read_bytes())["packages"]
        for name in ("react","react-dom","scheduler","esbuild","@esbuild/darwin-arm64"):
            folder = "node_modules/"+name
            data = dict(name=name,version=lock[folder]["version"],license=lock[folder]["license"])
            self._write(src/folder/"package.json",json.dumps(data))
            if not name.startswith("@"):
                self._write(src/folder/("LICENSE.md" if name=="esbuild" else "LICENSE"))
        snapshot = self.base/"test.zip"
        write_zip(src,snapshot,parent=False)
        with zipfile.ZipFile(snapshot) as z:
            files = build.inputs.zip_inventory(z)
            npm = {entry["name"]:entry for entry in build.inputs.npm_inventory(z,files)}
            self.assertEqual({k for k,v in npm.items() if v["role"]=="build-only"},{"esbuild","@esbuild/darwin-arm64"})
            self.assertEqual(npm["@esbuild/darwin-arm64"]["notice_status"],"shared-package-notice")
            self.assertEqual(npm["@esbuild/darwin-arm64"]["notice_sha256"],npm["esbuild"]["notice_sha256"])
            with self.assertRaisesRegex(ValueError,"Unexpected npm"):
                build.inputs.npm_inventory(z,{**files,"node_modules/unlisted/package.json":"extra"})
            files.pop("node_modules/esbuild/LICENSE.md")
            with self.assertRaisesRegex(ValueError,"Missing npm"):
                build.inputs.npm_inventory(z,files)

    def test_partial_editor_downloads_and_bad_zip_do_not_create_accepted_inputs(self):
        editor = build.editor_inputs
        metadata = {"demo": {"sha256":hashlib.sha256(b"known").hexdigest(), "url":"https://example.invalid/demo"}}
        inputs, output = self.base/"assets", self.base/"out"
        with patch.object(editor, "ASSETS", metadata):
            with patch.object(editor.urllib.request, "urlopen", return_value=io.BytesIO(b"bad")):
                with self.assertRaisesRegex(ValueError,"differs"):
                    editor.fetch(inputs)
            self.assertFalse(any(inputs.iterdir()))
            with patch.object(editor.urllib.request, "urlopen", return_value=io.BytesIO(b"known")):
                editor.fetch(inputs)
            sample = self.base/"editor.zip"
            with zipfile.ZipFile(sample,"w") as z:
                z.writestr("demo",b"bad")
            with self.assertRaisesRegex(ValueError,"differs"):
                editor.restore(sample,output)
            self.assertFalse(output.exists())
            good = self.base/"good.zip"
            editor.archive(inputs,good)
            self.assertFalse(editor.verify_archive(good)["reference_zip"])
            editor.restore(good,output)
            self.assertEqual((output/"demo").read_bytes(),b"known")
            with self.assertRaisesRegex(ValueError,"fresh"):
                editor.restore(good,output)
            sidecar = good.with_suffix(".zip.sha256")
            sidecar.write_text("user data")
            good.unlink()
            with self.assertRaises(FileExistsError):
                editor.archive(inputs,good)
            self.assertEqual(sidecar.read_text(),"user data")

    def test_reviewed_font_versions_match_actual_files_and_notices(self):
        fonts = build.ROOT/"shared/fonts"
        for key,expected in build.notices.FONTS.items():
            subset = (fonts/(key+"UIMixVar.woff2")).read_bytes()
            terms = (fonts/(key+"-OFL.txt")).read_bytes()
            self.assertEqual(build.notices.verify_font(key, subset, terms)["version"],expected["version"])
            with self.assertRaisesRegex(ValueError, "Review"):
                build.notices.verify_font(key, subset, terms + b"x")

    @unittest.skipUnless(shutil.which("node"), "Node.js Brotli support required to read WOFF2 tables")
    def test_embedded_font_name_version_license_and_author_attribution(self):
        for key,info in build.notices.FONTS.items():
            data = (build.ROOT/"shared/fonts"/(key+"UIMixVar.woff2")).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(),info["sha256"])
            names = font_names(data)
            self.assertEqual(names[0],{info["copyright"]})
            self.assertEqual(names[1],{info["family"]})
            release = "Version " + info["version"]
            if "revision" in info:
                release += ";" + info["revision"]
            self.assertEqual(names[5],{release})
            self.assertTrue(all("SIL Open Font License, Version 1.1" in line for line in names[13]))

    def test_derived_editor_payloads_have_exact_input_and_output_references(self):
        editor = build.editor_inputs
        for target,(source, checksum) in editor.DERIVED.items():
            self.assertIn(source,editor.ASSETS)
            self.assertRegex(checksum,r"^[0-9a-f]{64}$")
        derived = {"web/languages/demo.fs": ("lua.tgz",hashlib.sha256(b"sample").hexdigest())}
        with patch.object(editor, "DERIVED", derived):
            with self.assertRaisesRegex(ValueError, "changed editor"):
                editor.check_derived(self.resources)
            path = self.write("web/languages/demo.fs", "sample")
            editor.check_derived(self.resources)
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "changed editor"):
                editor.check_derived(self.resources)

    def test_editor_package_names_licenses_and_dependencies_must_match(self):
        from unittest.mock import Mock
        editor = build.editor_inputs
        metadata = dict(name="example",version="2.1.0",license="MIT")
        for extras in ({},{"name":"other"},{"version":"1.0"},{"license":"custom"},{"dependencies":{"other":"2"}}):
            bundle = Mock()
            bundle.extractfile.return_value = io.BytesIO(json.dumps({**metadata, **extras}).encode())
            with self.subTest(values=extras):
                if extras:
                    with self.assertRaisesRegex(ValueError, "changed package"):
                        editor.check_npm(bundle, "example", "2.1.0")
                else:
                    editor.check_npm(bundle, "example", "2.1.0")

    def test_verification_rejects_another_valid_source_lock(self):
        report = {"verified":True,"locks":{**build.locks(),"snapshot":"a"*64}}
        with patch.object(build.components,"check",return_value=report):
            with self.assertRaisesRegex(ValueError,"locks differ"):
                build.verify(self.base/"Example.app")

    def test_invalid_contexts_do_not_write_a_catalog(self):
        app = self.base/"Example.app"
        self.write("original/placeholder")
        with self.assertRaises(ValueError):
            build.generate(app)
        (self.resources/"original").rename(self.resources/"replaced")
        (self.resources/build.components.MANIFEST).symlink_to("../Info.plist")
        with self.assertRaisesRegex(ValueError,"symbolic link"):
            build.generate(app)
        self.assertFalse((self.resources.parent/"Info.plist").exists())


if __name__ == "__main__":
    unittest.main()
