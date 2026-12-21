# SPDX-License-Identifier: MIT
"""Portable Studio tests. No server sockets, bundled runtimes or user settings."""
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

PORT = Path(__file__).resolve().parents[1] / "port"
ORIGIN = "http://127.0.0.1:49152"


def isolated(path):
    spec = importlib.util.spec_from_file_location(path.stem, PORT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BrowserStudio(unittest.TestCase):
    def setUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(self.temp).resolve()
        self.desktop = isolated(Path("desktop.py"))
        self.components = isolated(Path("independent/service/components.py"))

    def test_one_instance_per_library(self):
        profile = self.root / "library"
        with self.desktop.library_lock(profile):
            with self.assertRaisesRegex(RuntimeError, "already"):
                with self.desktop.library_lock(profile):
                    self.fail("second process admitted")
            with self.desktop.library_lock(self.root / "other"):
                pass
        with self.desktop.library_lock(profile):
            self.assertTrue(profile.is_dir())

    def test_ticket_lifetime_and_rotation(self):
        host = self.desktop.Desktop(headless=True)
        initial = host.ticket
        host.expires = time.monotonic() - 1
        self.assertIsNone(host.exchange(initial))
        host.expires += 60
        self.assertIsNone(host.exchange("invalid"))
        renewal = host.exchange(initial)
        self.assertIsNotNone(renewal)
        self.assertIsNone(host.exchange(initial))
        host.expires -= 60
        self.assertIsNotNone(host.exchange(renewal))
        self.assertIsNone(host.exchange(renewal))

    def test_desktop_targets_do_not_accumulate_each_others_paths(self):
        mod = self.components
        for target, launch, suffix in (
            ("windows-x86_64", "python/python.exe", "win_x86_64/decompile.exe"),
            ("linux-x86_64", "python/bin/python3.12", "linux_x86_64/decompile"),
        ):
            mod.configure_desktop(target, self.root)
            self.assertIn(launch, mod.EXECUTABLES)
            self.assertTrue(mod.REQUIRED["ghidra"][1].endswith(suffix))
            self.assertEqual(mod.REQUIRED["studio"].count("web/desktop.js"), 1)
            self.assertIn("reversemaxxing/type_info.py", mod.REQUIRED["studio"])
            self.assertEqual(len(mod.EXECUTABLES), 3)
        with self.assertRaises(ValueError):
            mod.configure_desktop("invalid", self.root)

    def test_windows_catalog_is_independent_of_posix_execute_bits(self):
        mod = self.components
        mod.configure_desktop("windows-x86_64", self.root)
        binary = self.root / "python/python.exe"
        binary.parent.mkdir()
        binary.write_bytes(b"fixture")
        data = self.root / "data"
        data.write_text("before")
        data.chmod(0o755)
        (self.root / mod.MANIFEST).write_text("{}")
        inventory = mod.scan(self.root)
        self.assertEqual(set(inventory), {"python/python.exe", "data"})
        self.assertEqual(inventory["python/python.exe"]["kind"], "executable")
        self.assertEqual(inventory["data"]["kind"], "file")
        data.write_text("after")
        self.assertNotEqual(inventory["data"]["sha256"], mod.scan(self.root)["data"]["sha256"])
        if os.name == "posix":
            (self.root / "link").symlink_to(data)
            with self.assertRaises(ValueError):
                mod.scan(self.root)

    def test_assemble_portable_python_layouts(self):
        assembly = isolated(PORT.parent / "tools/studio/assemble.py")
        for target, names in (
            ("windows-x86_64", ("python.exe", "python3.dll", "python312.dll", "vcruntime140.dll",
                                "vcruntime140_1.dll", "LICENSE.txt", "DLLs/_ssl.pyd", "Lib/encodings/__init__.py")),
            ("linux-x86_64", ("bin/python3.12", "lib/libpython3.12.so.1.0", "lib/python3.12/encodings/__init__.py")),
        ):
            with self.subTest(target=target):
                assembly.TARGET = target
                assembly.WORK = self.root / target
                assembly.RES = assembly.WORK / "Resources"
                assembly.FILES = assembly.WORK / "verified"
                assembly.BUILD = assembly.WORK / "build"
                for path in (assembly.RES, assembly.FILES, assembly.BUILD):
                    path.mkdir(parents=True)
                for name in names:
                    path = assembly.WORK / "python" / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text("fixture")
                with zipfile.ZipFile(assembly.BUILD / "pyghidra.whl", "w") as archive:
                    archive.writestr("pyghidra/__init__.py", "fixture")
                package = assembly.RES / "packages"
                normalize = SimpleNamespace(normalize_records=lambda path: self.assertEqual(path, package))
                assembly.service(SimpleNamespace(WHEEL="pyghidra.whl"), normalize)
                self.assertTrue((package / "pyghidra/__init__.py").is_file())
                for name in names:
                    self.assertTrue((assembly.RES / "python" / name).is_file())

    def test_assemble_explicit_target_and_legacy_default(self):
        code = self.root / "assemble.py"
        code.write_bytes((PORT.parent / "tools/studio/assemble.py").read_bytes())
        self.assertEqual(isolated(code).TARGET, "macos-arm64")
        for target in ("windows-x86_64", "linux-x86_64", "macos-arm64"):
            (self.root / "target.txt").write_text(target + "\n")
            self.assertEqual(isolated(code).TARGET, target)
        (self.root / "target.txt").write_text("other")
        with self.assertRaises(ValueError):
            isolated(code)

    def test_windows_classpath_keeps_short_names_for_both_jars(self):
        engine = isolated(Path("independent/service/engine.py"))
        engine.os = SimpleNamespace(name="nt", fspath=os.fspath, pathsep=";")
        aliases = {
            r"C:\Профиль\packages": r"C:\PROFIL~1\packages",
            r"C:\Профиль\ghidra": r"C:\PROFIL~1\ghidra",
        }

        def short(name, dest, size):
            value = aliases[name]
            if dest is None:
                return len(value) + 1
            self.assertGreater(size, len(value))
            dest.value = value
            return len(value)

        env = {"GHIDRA_INSTALL_DIR": r"C:\Профиль\ghidra", "HOME": r"C:\Данные"}
        with patch("ctypes.WinDLL", create=True) as dll:
            dll.return_value.GetShortPathNameW.side_effect = short
            packages = engine._runtime_paths(Path(r"C:\Профиль\packages"), env, None)
            self.assertEqual(str(packages), r"C:\PROFIL~1\packages")
            self.assertEqual(env["GHIDRA_INSTALL_DIR"], r"C:\PROFIL~1\ghidra")
            self.assertEqual(env["HOME"], r"C:\Данные")
            self.assertEqual(engine._runtime_paths(packages, env, None), packages)
            self.assertEqual(dll.call_count, 2)

    def test_windows_missing_short_names_explain_install_root(self):
        engine = isolated(Path("independent/service/engine.py"))
        path = Path("Профиль")
        with patch("ctypes.WinDLL", create=True) as dll:
            short = dll.return_value.GetShortPathNameW
            for scenario in (0, len(str(path)) + 1):
                def unavailable(name, dest, size):
                    if dest is None:
                        return scenario
                    dest.value = name
                    return len(name)
                short.side_effect = unavailable
                with self.assertRaisesRegex(RuntimeError, "--install-root"):
                    engine._windows_classpath(path)

    def test_windows_worker_keeps_private_jre_dll_directory_open(self):
        engine = isolated(Path("independent/service/engine.py"))
        scope = {}
        with patch.dict(os.environ, {"JAVA_HOME": str(self.root)}), \
                patch.object(os, "add_dll_directory", create=True) as add:
            exec(engine._WINDOWS_DLLS, scope)
            add.assert_called_once_with(str(self.root / "bin"))
            self.assertIs(scope["_java_bin"], add.return_value)

    def test_adapter_routes_are_local_and_authenticated(self):
        app = FastAPI()
        db = {}
        store = SimpleNamespace(setting=db.get, save_setting=db.__setitem__)

        def authenticate(request: Request):
            if request.headers.get("authorization") != "Bearer test-token":
                raise HTTPException(401)

        (self.root / "web").mkdir()
        (self.root / "web/index.html").write_text('<script src="/boot.js"></script>')
        (self.root / "web/desktop.js").write_text("test")
        (self.root / "examples").mkdir()
        (self.root / "examples/tickets").write_bytes(b"fixture")
        host = self.desktop.Desktop()
        self.desktop.RES = self.root
        api = SimpleNamespace(app=app, auth=[Depends(authenticate)], store=store)
        package = SimpleNamespace(components=self.components)
        with patch.dict(sys.modules, {"reversemaxxing": package}):
            host.install(api, ORIGIN, "test-token")
        host.expires = time.monotonic() + 60
        with TestClient(app, base_url=ORIGIN) as client:
            self.assertIn('src="/desktop.js"', client.get("/").text)
            self.assertNotIn(host.ticket, client.get("/index.html").text)
            path = "/desktop/preferences/rmx-reports-v1"
            example = "/desktop/example/example"
            self.assertEqual(client.get(example).status_code, 401)
            self.assertEqual(client.put(path, content="{}").status_code, 401)
            headers = {"X-Studio-Ticket": host.ticket}
            route = "/desktop/open"
            self.assertEqual(client.post(route, headers=headers).status_code, 403)
            client.headers["Origin"] = "https://example.invalid"
            self.assertEqual(client.post(route, headers=headers).status_code, 403)
            client.headers["Origin"] = ORIGIN
            opened = client.post(route, headers=headers).json()
            self.assertEqual(client.post(route, headers=headers).status_code, 401)
            client.headers["Authorization"] = "Bearer " + opened["token"]
            self.assertEqual(client.get(example).json(), "Zml4dHVyZQ==")
            self.assertEqual(client.get("/desktop/example/other").status_code, 404)
            self.assertEqual(client.put("/desktop/preferences/other", content="{}").status_code, 404)
            self.assertEqual(client.put(path, content="x" * 262145).status_code, 413)
            self.assertEqual(client.put(path, content=b"\xff").status_code, 422)
            value = '{"enabled":["example"]}'
            self.assertEqual(client.put(path, content=value).status_code, 200)
            renewal = client.post(route, headers={"X-Studio-Ticket": opened["continuation"]}).json()
            self.assertEqual(renewal["settings"]["rmx-reports-v1"], value)
            self.assertEqual(db, {"desktop.rmx-reports-v1": value})
