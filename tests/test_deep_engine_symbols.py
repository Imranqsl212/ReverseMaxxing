# SPDX-License-Identifier: MIT
"""Check the loader evidence used by the Deep reader.

Set RMX_DEEP_SYMBOL_FIXTURES=1 to compile pairs for the available toolchains.
The optional fixtures contain only arithmetic on pixel widths. No output
module is executed, mapped as native code, or imported as a Python extension.
"""
import importlib
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest

from isolated_service import stage


PACKAGE = "_rmx_loader_tables"
NATIVE = os.environ.get("RMX_DEEP_SYMBOL_FIXTURES") == "1"


def build_pair(home, fmt):
    """Return the writer and its consumer for a single format."""
    home = Path(home).resolve()
    home.mkdir(exist_ok=True, parents=True)
    (home / "paint.c").write_text(
        "static int round_width(int n) { return (n + 1) / 2; }\n"
        "int paint_width(int n) { return round_width(n); }\n")
    (home / "editor.c").write_text(
        "#ifdef _WIN32\n__declspec(dllimport)\n#endif\n"
        "int paint_width(int);\nint export_image(int n) { return paint_width(n) + 2; }\n")

    def run(*args):
        subprocess.run(args, check=True, cwd=home, timeout=20, env={**os.environ, "TMPDIR": str(home)})

    if fmt == "PE":
        suffix = ".dll"
        for name in ("paint", "editor"):
            run("clang", "--target=x86_64-pc-windows-msvc", "-O0", "-c", name + ".c", "-o", name + ".obj")
        options = ("lld-link", "/dll", "/noentry", "/nodefaultlib", "/timestamp:0")
        run(*options, "paint.obj", "/out:paint.dll", "/implib:paint.lib", "/export:paint_width,@7")
        run(*options, "editor.obj", "paint.lib", "/out:editor.dll", "/export:export_image")
    elif fmt == "ELF":
        suffix = ".so"
        for name in ("paint", "editor"):
            run("clang", "--target=x86_64-linux-gnu", "-O0", "-fPIC", "-c", name + ".c", "-o", name + ".o")
        (home / "paint.ver").write_text("COLOR_1 { global: paint_width; local: *; };\n")
        run("ld.lld", "-shared", "-soname", "paint.so", "--version-script=paint.ver", "paint.o", "-o", "paint.so")
        run("ld.lld", "-shared", "-soname", "editor.so", "editor.o", "paint.so", "-o", "editor.so")
    elif fmt == "Mach-O":
        suffix = ".dylib"
        for name in ("paint", "editor"):
            run("clang", "-arch", "arm64", "-dynamiclib", "-O0", "-mmacosx-version-min=14",
                "-Wl,-install_name,@rpath/" + name + suffix, name + ".c",
                *(["paint.dylib"] if name == "editor" else []), "-o", name + suffix)
    else:
        raise ValueError("Expected PE, ELF or Mach-O.")
    return home / ("paint" + suffix), home / ("editor" + suffix)


class LoaderTables(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        home = Path(cls.enterClassContext(tempfile.TemporaryDirectory())).resolve()
        stage(home)
        (home / "reversemaxxing").rename(home / PACKAGE)
        sys.path.insert(0, str(home))
        try:
            cls.Symbols = importlib.import_module(PACKAGE + ".deep_engine_symbols").Symbols
        finally:
            sys.path.pop(0)

    @classmethod
    def tearDownClass(cls):
        for key in list(sys.modules):
            if key == PACKAGE or key.startswith(PACKAGE + "."):
                del sys.modules[key]

    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()

    def symbols(self, content):
        if isinstance(content, bytes):
            path = self.home / "fixture"
            path.write_bytes(content)
        else:
            path = content
        symbols = self.Symbols(path)
        self.addCleanup(symbols.close)
        return symbols

    def test_declared_mach_export_uses_image_relative_address(self):
        # A thin 64-bit header, LC_DYLD_EXPORTS_TRIE and one terminal.
        trie = b"\0\1_paint\0\x0a\x02\0\x20\0"
        data = struct.pack("<8I", 0xfeedfacf, 0x100000c, 0, 6, 1, 16, 0, 0)
        data += struct.pack("<4I", 0x80000033, 16, 48, len(trie)) + trie
        symbols = self.symbols(data)
        self.assertEqual(symbols.issues, set())
        self.assertEqual(symbols.exports("0x20"), [
            {"symbol": "_paint", "version": "", "ordinal": None, "origin": "Mach-O export trie"}])
        self.assertEqual(symbols.exports("0x100000020"), [])

    def test_partial_headers_do_not_create_exports(self):
        for data in (b"\x7fELF\x02", b"MZ\x01\x02", b"\xcf\xfa\xed\xfe"):
            with self.subTest(data=data):
                symbols = self.symbols(data)
                self.assertTrue(symbols.issues)
                self.assertEqual(symbols.exports("0x0"), [])
                self.assertEqual(symbols.imports("_paint", ""), [])

    def test_same_spelling_does_not_select_a_library(self):
        symbols = self.symbols(b"MZ\0\0")
        symbols._import("paint", "one.dll", "PE import table")
        symbols._import("paint", "two.dll", "PE import table")
        symbols._import("", "one.dll", "PE import table", ordinal=11)
        self.assertEqual(len(symbols.imports("paint", "")), 2)
        self.assertEqual(symbols.imports("paint", "third.dll"), [])
        self.assertEqual(symbols.imports("paint", "ONE.DLL")[0]["library"], "one.dll")
        self.assertEqual(symbols.imports("Ordinal_11", "one.dll")[0]["ordinal"], 11)

    def check_pair(self, fmt, name):
        writer, parent = build_pair(self.home, fmt)
        target, source = self.symbols(writer), self.symbols(parent)
        self.assertEqual(target.issues, set())
        self.assertEqual(source.issues, set())
        self.assertEqual(target.install_name, writer.name)
        self.assertIn(writer.name, source.dependencies)
        exports = target.db.execute("SELECT rva,symbol FROM exports").fetchall()
        self.assertEqual([x[1] for x in exports], [name])
        declaration = target.exports(exports[0][0])[0]
        bindings = source.imports("paint_width", writer.name)
        self.assertEqual(len(bindings), 1)
        self.assertEqual(bindings[0]["library"], writer.name)
        self.assertEqual(bindings[0]["symbol"], name)
        if fmt == "PE":
            self.assertEqual(declaration["ordinal"], 7)
        if fmt == "ELF":
            self.assertEqual(declaration["version"], "COLOR_1")
            self.assertEqual(bindings[0]["version"], "COLOR_1")
            self.assertEqual(source.imports("paint_width@COLOR_2", ""), [])

    @unittest.skipUnless(NATIVE and shutil.which("clang") and shutil.which("lld-link"), "optional PE fixture")
    def test_shared_pe(self):
        self.check_pair("PE", "paint_width")

    @unittest.skipUnless(NATIVE and shutil.which("clang") and shutil.which("ld.lld"), "optional ELF fixture")
    def test_shared_elf(self):
        self.check_pair("ELF", "paint_width")

    @unittest.skipUnless(NATIVE and sys.platform == "darwin" and shutil.which("clang"), "optional Mach-O fixture")
    def test_shared_mach(self):
        self.check_pair("Mach-O", "_paint_width")
