"""Static reader regression tests, isolated from the application and user library.

Set RMX_ENGINE_PACKAGES to the prepared packages directory, GHIDRA_INSTALL_DIR
to a local Ghidra build including its decompiler, and JAVA_HOME_OVERRIDE to JDK 21
to include the optional native test on macOS. The compiler output is never run.
"""
import asyncio
import hashlib
import importlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from isolated_service import stage


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "_rmx_reader_fixture"
NATIVE = os.getenv("RMX_ENGINE_PACKAGES")


def digest(data):
    return hashlib.sha256(data).hexdigest()


class StaticEngine(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        stage(self.home)
        (self.home / "reversemaxxing").rename(self.home / PACKAGE)
        self.enterContext(patch.object(sys, "path", [str(self.home), *sys.path]))
        self.addCleanup(self.unload)
        self.engine = importlib.import_module(PACKAGE + ".engine")
        self.addAsyncCleanup(self.engine.close)

    @staticmethod
    def unload():
        for name in list(sys.modules):
            if name == PACKAGE or name.startswith(PACKAGE + "."):
                del sys.modules[name]

    def test_windows_unicode_metadata_uses_checked_private_bytes(self):
        # LIEF 0.16.6 on Windows cannot open the Cyrillic filename directly.
        from unittest.mock import Mock
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        sample = self.home / "Библиотека № 1" / "document"
        sample.parent.mkdir()
        sample.write_bytes(b"\x7fELF" + b"fixture")
        parser = Mock()
        parser.parse.return_value = None
        with patch.dict(sys.modules, {"lief": parser}), patch.object(sys, "platform", "win32"):
            with self.assertRaisesRegex(worker.InvalidDocument, "unsupported or incomplete header"):
                worker._metadata(sample)
            parser.parse.assert_called_once_with(sample.read_bytes())

    async def test_input_and_digest_validation_precede_jvm_startup(self):
        # No Java or external packages in this fixture. Use the real subprocess
        # and framed protocol to report validation errors and verify cleanup.
        (self.home / "packages").mkdir()
        self.enterContext(patch.dict(os.environ, {"GHIDRA_INSTALL_DIR": str(self.home)}))
        source = self.home / "sample"
        for data, expected, message in [
            (b"", digest(b""), "nonempty"),
            (b"plain text", digest(b"plain text"), "PE"),
            (b"MZchanged", digest(b"MZoriginal"), "saved copy"),
        ]:
            with self.subTest(message=message):
                source.write_bytes(data)
                with self.assertRaisesRegex(ValueError, message):
                    await self.engine.analyze(source, expected)
                self.assertEqual(source.read_bytes(), data)
                self.assertFalse(list(Path(self.engine._temporary.name).glob("document-*")))
        worker_dir = Path(self.engine._temporary.name)
        await self.engine.close()
        self.assertFalse(worker_dir.exists())

    @unittest.skipUnless(os.name == "posix", "POSIX runtime directory links")
    async def test_non_ascii_bundle_and_profile_use_scoped_runtime_paths(self):
        bundle = self.home / "Программы 影"
        packages, ghidra = bundle / "packages", bundle / "ghidra"
        packages.mkdir(parents=True)
        ghidra.mkdir()
        env = {"GHIDRA_INSTALL_DIR": str(ghidra)}
        private = self.home / "Пользователь"
        private.mkdir()
        found = self.engine._runtime_paths(packages, env, private)
        engine = Path(env["GHIDRA_INSTALL_DIR"])
        self.assertTrue(str(found).isascii() and str(engine).isascii())
        self.assertTrue(found.samefile(packages))
        self.assertTrue(engine.samefile(ghidra))
        self.assertEqual(found.parent.stat().st_mode & 0o077, 0)
        self.assertFalse(self.engine._classpath_path("/tmp/sample:copy/lib"))
        self.assertEqual(list(private.iterdir()), [])
        await self.engine.close()
        self.assertFalse(found.parent.exists())
        self.assertTrue(packages.is_dir() and ghidra.is_dir())

    @unittest.skipUnless(os.name == "posix", "POSIX runtime directory links")
    async def test_runtime_link_never_aliases_the_writable_ghidra_cache(self):
        resources = self.home / "App 测试"
        resources.mkdir()
        with tempfile.TemporaryDirectory(prefix="rmx-cache-", dir="/tmp") as work:
            env = {"GHIDRA_INSTALL_DIR": str(resources), "XDG_CACHE_HOME": work}
            path = self.engine._runtime_paths(resources, env, work)
            cache = Path(env["XDG_CACHE_HOME"]) / "ghidra"
            self.assertFalse(cache.exists())
            cache.mkdir()
            (cache / "marker").write_text("sample")
            self.assertEqual(list(resources.iterdir()), [])
            self.assertTrue(Path(env["GHIDRA_INSTALL_DIR"]).samefile(resources))
            await self.engine.close()
            self.assertFalse(path.parent.exists())
            self.assertTrue((cache / "marker").is_file())

    async def test_lazy_reopen_keeps_document_requests_separate(self):
        first, second = digest(b"first"), digest(b"second")
        opened = []

        async def reader(operation, timeout, **values):
            await asyncio.sleep(0)
            if operation == "load":
                opened.append(values["digest"])
                return [{"format": "ELF"}, {"functions": []}]
            return {"digest": opened[-1], **values}

        with patch.object(self.engine, "_start"), patch.object(self.engine, "_request", side_effect=reader):
            await self.engine.analyze(self.home / "a", first)
            await self.engine.ensure(self.home / "a", first)
            await self.engine.analyze(self.home / "b", second)
            a, b = await asyncio.gather(self.engine.detail(first, "0x000F"),
                                        self.engine.detail(second, "0x000F"))
            self.assertEqual(a, {"digest": first, "address": "0xf"})
            self.assertEqual(b, {"digest": second, "address": "0xf"})
            self.assertEqual(opened, [first, second, first, second])
            await self.engine.close()
            with self.assertRaises(ValueError):
                await self.engine.detail(first, "0xf")
            await self.engine.ensure(self.home / "a", first)
            self.assertEqual((await self.engine.detail(first, "0xf"))["digest"], first)

    async def test_cancelled_request_closes_the_interrupted_stream(self):
        ready = asyncio.Event()

        async def waiting(command):
            ready.set()
            await asyncio.Event().wait()

        with patch.object(self.engine, "_start"), patch.object(self.engine, "_exchange", side_effect=waiting), \
                patch.object(self.engine, "_stop") as stop:
            work = asyncio.create_task(self.engine.analyze(self.home / "sample", digest(b"test")))
            await asyncio.wait_for(ready.wait(), 2)
            work.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await work
            stop.assert_awaited_once()
            self.assertEqual(self.engine._documents, {})

    async def test_address_and_request_limits_without_worker(self):
        key = digest(b"test")
        with patch.object(self.engine, "_start") as start:
            with self.assertRaises(ValueError):
                await self.engine.detail(key, "not a function")
            for count, bodies in [(101, False), (5, True)]:
                with self.assertRaises(ValueError):
                    await self.engine.guide(key, ["0x1"] * count, bodies)
            self.assertEqual(await self.engine.guide(key, [], False), [])
            start.assert_not_awaited()

    def compile_samples(self):
        clang, link, ld = (shutil.which(name) for name in ("clang", "lld-link", "ld.lld"))
        self.assertTrue(clang and link and ld, "Install Clang and LLD for the native exercise.")

        def run(*args):
            subprocess.run(args, check=True, cwd=self.home, timeout=60)

        src = ROOT / "port/receipt.c"
        run(clang, "-O0", ROOT / "port/demo.c", "-o", "demo")
        run(clang, "-target", "x86_64-pc-windows-msvc", "-O0", "-c", src, "-o", "shop.obj")
        run(link, "/entry:main", "/nodefaultlib", "/subsystem:console", "/timestamp:0", "/out:shop.exe", "shop.obj")
        run(clang, "-target", "x86_64-unknown-linux-gnu", "-fdeclspec", "-Wno-ignored-attributes",
            "-O0", "-c", src, "-o", "shop.o")
        run(ld, "--entry", "main", "-o", "shop", "shop.o")

    @unittest.skipUnless(NATIVE and sys.platform == "darwin", "optional local Ghidra and compiler test")
    async def test_three_formats_with_real_decompiler_and_local_call_graph(self):
        packages = Path(NATIVE).resolve()
        self.assertTrue((packages / "pyghidra").is_dir())
        sys.path.insert(0, str(packages))
        # Exercise the real JVM with both a Unicode install path and user profile.
        bundle = self.home / "Школа · 画像"
        bundle.mkdir()
        (bundle / "packages").symlink_to(packages, target_is_directory=True)
        (bundle / "ghidra").symlink_to(Path(os.environ["GHIDRA_INSTALL_DIR"]).resolve(), target_is_directory=True)
        self.enterContext(patch.object(self.engine, "_packages", return_value=bundle / "packages"))
        self.enterContext(patch.dict(os.environ, {"GHIDRA_INSTALL_DIR": str(bundle / "ghidra")}))
        self.enterContext(patch.object(tempfile, "tempdir", str(bundle)))
        await asyncio.to_thread(self.compile_samples)
        for sample, fmt in [("shop.exe", "PE"), ("shop", "ELF"), ("demo", "Mach-O")]:
            with self.subTest(format=fmt):
                file = self.home / sample
                key = digest(file.read_bytes())
                job = asyncio.create_task(self.engine.analyze(file, key))
                await asyncio.sleep(0.01)
                self.assertFalse(job.done(), "The event loop should stay responsive during analysis.")
                meta, summary = await job
                self.assertEqual(meta["format"], fmt)
                self.assertEqual(meta["bits"], 64)
                self.assertTrue(meta["sections"])
                funcs = summary["functions"]
                by_address = {f["address"]: f["name"].lstrip("_") for f in funcs}
                if fmt == "Mach-O":
                    target = meta["entrypoint"]
                    names = {"add35"}
                else:
                    target = next(f["address"] for f in funcs if f["name"] == "invoice")
                    names = {"line_total", "discount", "shipping", "handling"}
                graph = await self.engine.guide(key, [target], False)
                self.assertNotIn("code", graph[0])
                self.assertTrue(names <= {by_address[a] for a in graph[0]["calls"]})
                detail = await self.engine.detail(key, target)
                self.assertEqual(detail["address"], target)
                self.assertEqual(detail["calls"], graph[0]["calls"])
                self.assertGreater(len(detail["pseudocode"]), 40)
                self.assertTrue(detail["instructions"][0]["text"])
                self.assertTrue(detail["operations"][0]["text"])
                self.assertTrue(detail["high_available"])
                self.assertTrue(detail["high_operations"])
                self.assertIsInstance(detail["locals"], list)
                keys = [o["id"] for o in detail["high_operations"]]
                self.assertEqual(len(keys),len(set(keys)))
                self.assertTrue(all(set(o)=={"id","block","address","width","opcode"}
                                    for o in detail["high_operations"]))
                self.assertTrue(detail["blocks"])
                self.assertFalse(detail["listing_clipped"])
                code = await self.engine.guide(key, [target], True)
                self.assertEqual(code[0]["code"], detail["pseudocode"])
                legacy = await self.engine.browse(file, key, "callgraph")
                self.assertIn(target, [r["address"] for r in legacy["nodes"]])
                destinations = {e["target"] for e in legacy["edges"] if e["source"] == target}
                self.assertTrue(set(graph[0]["calls"]) <= destinations)
                self.assertTrue(detail["signature"] and detail["language"])
                self.assertTrue(detail["instructions"][0]["bytes"])
                self.assertTrue(any(token["address"] for token in detail["line_map"]))
                for token in detail["line_map"]:
                    line = detail["pseudocode"].split("\n")[token["line"]-1]
                    u16 = line.encode("utf-16-le")
                    chunk = u16[2*(token["column"]-1):2*(token["end_column"]-1)]
                    self.assertEqual(chunk.decode("utf-16-le"), token["text"])
                async def find(kind, query, cursor=None, limit=80):
                    return await self.engine.browse(file, key, "listing", options={
                        "kind": kind, "query": query, "start": cursor, "limit": limit,
                    })
                first = detail["instructions"][0]
                hits = await find("instruction", first["mnemonic"].lower(), first["address"], 1)
                self.assertEqual(hits["items"][0]["address"], first["address"])
                self.assertEqual(hits["items"][0]["function_address"], target)
                if hits["next"]:
                    more = await find("instruction", first["mnemonic"], hits["next"])
                    self.assertNotIn(first["address"], [x["address"] for x in more["items"]])
                references = await find("references", graph[0]["calls"][0])
                self.assertIn(target, [x["function_address"] for x in references["items"]])
                if fmt == "Mach-O":
                    n = await find("constant", "35")
                    self.assertTrue(any(a["function_name"].lstrip("_") == "add35" for a in n["items"]))
                self.assertEqual(digest(file.read_bytes()), key)
