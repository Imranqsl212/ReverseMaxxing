"""Static reader regression tests, isolated from the application and user library.

Set RMX_ENGINE_PACKAGES to the prepared packages directory, GHIDRA_INSTALL_DIR
to a local Ghidra build including its decompiler, and JAVA_HOME_OVERRIDE to JDK 21
to include the optional native test on macOS. The compiler output is never run.
"""
import asyncio
from contextlib import redirect_stderr
import hashlib
import importlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace as Record
import unittest
from unittest.mock import AsyncMock, Mock, patch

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

    def test_one_render_per_successful_decompilation(self):
        worker = importlib.import_module(PACKAGE + ".program_worker")
        result = Mock()
        result.decompileCompleted.return_value = True
        result.getDecompiledFunction.return_value.getC.return_value = "int seats(void)\r\n"
        decompiler = Mock()
        decompiler.decompileFunction.return_value = result
        with patch.dict(sys.modules, {"pyghidra": Mock()}):
            rows = worker.read_program_part(Mock(), decompiler, ["0x10"], True)
            self.assertEqual(rows, [{"address": "0x10", "code": "int seats(void)\n", "clipped": False}])
            result.getDecompiledFunction.assert_called_once_with()
            result.getDecompiledFunction.return_value = None
            self.assertEqual(worker.read_program_part(Mock(), decompiler, ["0x10"], True),
                             [{"address": "0x10", "missing": True}])

    def test_listing_reads_each_instruction_location_once(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        program, instruction = Mock(), Mock()
        program.getListing.return_value.getInstructions.return_value = [instruction]
        program.getReferenceManager.return_value.getReferencesTo.return_value = []
        instruction.getPcode.return_value = instruction.getReferencesFrom.return_value = []
        instruction.getAddress.return_value.getOffset.return_value = -2
        instruction.getBytes.return_value = [-128, 0, 15, -1]
        rows, _, clipped, locations, _ = worker._listing(program, Mock())
        self.assertFalse(clipped)
        self.assertEqual(rows[0]["address"], "0xfffffffffffffffe")
        self.assertEqual(rows[0]["bytes"], "80 00 0f ff")
        self.assertEqual(locations, [instruction.getAddress.return_value])
        instruction.getAddress.assert_called_once_with()

    def test_code_mapping_reads_one_syntax_value_and_preserves_utf16_columns(self):
        module = importlib.import_module(PACKAGE + ".listing")
        class Variable:
            pass
        token = Variable()
        token.getClass = lambda: Record(getSimpleName=lambda: "ClangVariableToken")
        token.getText = lambda: "count"
        token.getSyntaxType = Mock(return_value=4)
        token.getMinAddress = lambda: None
        token.getVarnode = lambda: None
        token.getHighVariable = lambda: None
        line = Record(getIndentString=lambda: " ", getAllTokens=lambda: [token])
        printer = Record(getLines=lambda: [line])
        classes = Record(ClangToken=Record(CONST_COLOR=5), ClangVariableToken=Variable,
                         PrettyPrinter=lambda *_: printer)
        symbols = Record(IllegalCharCppTransformer=lambda: Record(simplify=lambda text: text))
        with patch.dict(sys.modules, {"ghidra.app.decompiler": classes, "ghidra.program.model.symbol": symbols}):
            rows, skipped, _ = module.code_tokens(Mock(), Mock(), " count")
            self.assertEqual(skipped, 0)
            self.assertEqual((rows[0]["kind"], rows[0]["column"], rows[0]["end_column"]), ("variable", 2, 7))
            token.getSyntaxType.assert_called_once_with()
            line.getIndentString = lambda: ""
            token.getText = lambda: "𐐀"
            rows, _, _ = module.code_tokens(Mock(), Mock(), "𐐀")
            self.assertEqual(rows[0]["end_column"], 3)

    def test_body_digest_requires_all_loaded_ranges_and_respects_budgets(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        reads = []
        blocks = {3: b"\x00\xff", 12: b"\x92"}

        class Memory:
            def getBytes(self, address, data, offset, count):
                reads.append(address)
                chunk = blocks[address][:count]
                data[offset:offset+len(chunk)] = chunk
                return len(chunk)

        def part(start, length):
            return Record(getMinAddress=lambda: start, getLength=lambda: length)

        def function(*ranges):
            body = Record(getAddressRanges=lambda forward: iter(ranges))
            return Record(getBody=lambda: body)

        scan = worker.BodyDigests(Memory(), bytearray(8))
        f = function(part(3, 2), part(12, 1))
        self.assertEqual(scan.read(f, 3), digest(b"\x00\xff\x92"))
        self.assertEqual(reads, [3, 12])
        self.assertIsNone(scan.read(f, 4))
        self.assertIsNone(scan.read(function(part(3, 3)), 3))
        self.assertIsNone(scan.read(function(part(91, 1)), 1))
        self.assertIsNone(scan.read(function(), 0))
        reads.clear()
        self.assertIsNone(scan.read(f, 1024 * 1024 + 1))
        scan.remaining = 2
        self.assertIsNone(scan.read(f, 3))
        self.assertEqual(reads, [])

    def test_reopening_a_document_keeps_identical_local_rows(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        high = Mock()
        high.getBasicBlocks.return_value = []
        high.getPcodeOps.return_value = []
        table = high.getLocalSymbolMap.return_value
        table.getNumParams.return_value = 0
        rows = []
        for name in ("uStack_e", "uStack_3", "local_4"):
            value = Mock()
            value.isParameter.return_value = False
            value.getName.return_value = name
            value.getDataType.return_value.getDisplayName.return_value = "undefined1"
            value.getSize.return_value = 1
            rows.append(value)
        table.getSymbols.side_effect = [iter(rows), iter([rows[2], *rows[:2]])]
        first = worker._source_details(high, [], [])
        self.assertEqual(first, worker._source_details(high, [], []))
        self.assertEqual(len(first["locals"]), 3)
        self.assertFalse(first["profile_clipped"])

    def test_windows_unicode_metadata_reads_only_the_checked_private_copy(self):
        # Simulate LIEF 0.16.6's Windows filename overload without a JVM or a
        # native module. A non-ASCII library also makes TEMP non-ASCII.
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        source = self.home / "tickets"
        source.write_bytes(b"\x7fELF" + b"test data")
        copy = self.home / "Библиотека № 1" / "試験" / "document"
        copy.parent.mkdir(parents=True)
        with copy.open("xb") as output:
            worker._copy(source, digest(source.read_bytes()), output)
        source.write_bytes(b"changed after import")
        header = Record(architecture=Record(name="X86_64"), modes_list=[Record(name="BITS_64")],
                        endianness=Record(name="LITTLE"), object_type=Record(name="EXECUTABLE"))
        binary = Record(format=Record(name="ELF"), abstract=Record(header=header), imagebase=0,
                        entrypoint=0, sections=[], imported_functions=[], exported_functions=[],
                        functions=[], symbols=[])
        parser = Mock(__version__="0.16.6")
        parser.parse.side_effect = lambda obj: binary if obj == copy.read_bytes() else None
        with patch.dict(sys.modules, {"lief": parser}), patch.object(worker, "sys", Record(platform="win32")):
            metadata = worker._metadata(copy)
            self.assertEqual((metadata["format"], metadata["bits"]), ("ELF", 64))
            parser.parse.assert_called_once_with(b"\x7fELFtest data")
            parser.parse.side_effect = None
            parser.parse.return_value = None
            with self.assertRaisesRegex(worker.InvalidDocument, "unsupported or incomplete header"):
                worker._metadata(copy)

    def test_metadata_keeps_file_backed_parsing_outside_unicode_windows_paths(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        parser = Mock()
        parser.parse.return_value = None
        for platform, filename in (("win32", "document"), ("darwin", "Каталог/document"),
                                   ("linux", "試験/document")):
            with self.subTest(platform=platform), patch.object(worker, "sys", Record(platform=platform)), \
                    patch.dict(sys.modules, {"lief": parser}):
                path = Path(filename)
                with self.assertRaisesRegex(worker.InvalidDocument, "unsupported or incomplete header"):
                    worker._metadata(path)
                parser.parse.assert_called_once_with(str(path))
                parser.parse.reset_mock()

    def test_windows_classpath_is_separate_from_unicode_document_handling(self):
        import ctypes
        # Only the runtime can need an existing 8.3 alias. The private file
        # stays in the Unicode profile even when the volume has no aliases.
        short = Mock()
        runtime = Path("Программы") / "Studio"
        alias = "STUDIO~1"

        def existing(path, output, capacity):
            self.assertEqual(path, str(runtime))
            if not output:
                return len(alias) + 1
            self.assertEqual(capacity, len(alias) + 1)
            output.value = alias
            return len(alias)

        with patch.object(ctypes, "WinDLL", create=True, return_value=Record(GetShortPathNameW=short)):
            self.assertEqual(self.engine._windows_classpath(Path("runtime")), Path("runtime"))
            short.assert_not_called()
            short.side_effect = existing
            self.assertEqual(self.engine._windows_classpath(runtime), Path(alias))
            short.side_effect = None
            short.return_value = 0
            with self.assertRaisesRegex(RuntimeError, "--install-root"):
                self.engine._windows_classpath(runtime)

    @unittest.skipUnless(os.getenv("RMX_SECTION_RESOURCES"), "optional bundled LIEF and lesson fixtures")
    def test_real_lief_file_and_windows_unicode_bytes_give_the_same_metadata(self):
        # Exercise both overloads of the installed LIEF on the same bytes.
        # On non-Windows hosts this checks the adapter, not Win32 itself.
        resources = Path(os.environ["RMX_SECTION_RESOURCES"])
        sys.path.insert(0, str(resources / "packages"))
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        folder = self.home / "Библиотека № 1" / "試験"
        folder.mkdir(parents=True)
        for name in ("tickets", "receipt.exe", "add35-arm64", "add35-x86_64"):
            with self.subTest(name=name):
                source = resources / "examples" / name
                if sys.platform == "win32" and not str(source).isascii():
                    self.skipTest("Use an ASCII Resources path for the LIEF path overload control.")
                copy = folder / "document"
                with copy.open("wb") as output:
                    worker._copy(source, digest(source.read_bytes()), output)
                reference = worker._metadata(source)
                with patch.object(worker, "sys", Record(platform="win32")):
                    self.assertEqual(worker._metadata(copy), reference)

    def validation_worker(self):
        # The Windows bootstrap registers this DLL folder before any command.
        # Validation must also work on a clean test host without system Java.
        (self.home / "packages").mkdir()
        (self.home / "bin").mkdir()
        self.enterContext(patch.dict(os.environ, {
            "GHIDRA_INSTALL_DIR": str(self.home), "JAVA_HOME": str(self.home),
        }))

    async def test_smoke_phases_before_failed_load_are_bounded_and_private(self):
        self.validation_worker()
        source = self.home / "Библиотека № 1"
        source.write_bytes(b"\x7fELFfixture")
        log = io.StringIO()
        with patch.object(self.engine, "_SMOKE", True), redirect_stderr(log):
            self.engine.smoke_phase(str(source))
            for _ in range(2):
                with self.assertRaisesRegex(ValueError, "saved copy"):
                    await self.engine.analyze(source, digest(b"other"))
            # The isolated worker has no third-party parser installed. It
            # should reach the end of the checked copy, then fail before JVM.
            with self.assertRaisesRegex(RuntimeError, "ModuleNotFoundError"):
                await self.engine.analyze(source, digest(source.read_bytes()))
        self.assertEqual(log.getvalue().splitlines(), ["RMX-SMOKE worker-started", "RMX-SMOKE copy-verified"])

    async def test_only_opted_in_load_accepts_ordered_phase_frames(self):
        async def exchange(observe, operation, frames):
            incoming = asyncio.StreamReader()
            for reply in frames:
                encoded = json.dumps(reply).encode()
                incoming.feed_data(len(encoded).to_bytes(4, "big") + encoded)
            incoming.feed_eof()
            sink = Mock(drain=AsyncMock())
            worker = Record(stdin=sink, stdout=incoming)
            log = io.StringIO()
            with patch.object(self.engine, "_SMOKE", observe), patch.object(self.engine, "_process", worker), \
                    redirect_stderr(log):
                reply = await self.engine._exchange({"op": operation})
            return json.loads(sink.write.call_args.args[0]), reply, log.getvalue().splitlines()

        phases = [{"phase": name} for name in self.engine._WORKER_PHASES]
        result = {"result": [{"files": []}, {"functions": []}]}
        self.assertEqual(await exchange(False, "load", [result]), ({"op": "load"}, result, []))
        self.assertEqual(await exchange(True, "detail", [result]), ({"op": "detail"}, result, []))
        packet, reply, lines = await exchange(True, "load", [*phases, result])
        self.assertEqual(packet, {"op": "load", "report_phases": True})
        self.assertEqual(reply, result)
        self.assertEqual(lines, ["RMX-SMOKE " + name for name in self.engine._WORKER_PHASES])
        for enable, op, inputs in [(True, "load", [phases[2]]), (False, "load", [phases[0]]),
                                   (True, "detail", [phases[0]]), (True, "load", [*phases, phases[0]]),
                                   (True, "load", [{"phase": "worker-started", "path": "private"}])]:
            with self.subTest(enable=enable, op=op), self.assertRaises(RuntimeError):
                await exchange(enable, op, inputs)

    async def test_input_and_digest_validation_precede_jvm_startup(self):
        # No Java or external packages in this fixture. Use the real subprocess
        # and framed protocol to report validation errors and verify cleanup.
        self.validation_worker()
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

    @unittest.skipUnless(os.name == "posix", "Mac bundle layout")
    async def test_sleigh_writes_never_reach_a_signed_installation(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        for label in ("Studio", "Сборка A"):
            app = self.home / (label + ".app") / "Contents/Resources"
            packages = app / "packages"
            packages.mkdir(parents=True)
            install = app / "engines/ghidra"
            relative = Path("Ghidra/Processors/Example/data/languages")
            languages = install / relative
            languages.mkdir(parents=True)
            (languages / "toy.sla").write_bytes(b"fixture")
            (languages / "toy.slaspec").write_text("sample")
            bootstrap = Path("Ghidra/Framework/Utility/lib/Utility.jar")
            (install / bootstrap).parent.mkdir(parents=True)
            (install / bootstrap).write_bytes(b"test bootstrap")
            (install / "Ghidra/application.properties").write_text("application.version=12.2")
            work = self.home / ("Temp " + label)
            work.mkdir()
            env = dict(GHIDRA_INSTALL_DIR=str(install), TMPDIR=str(work), HOME=str(work))
            observed = []

            def launch(*, install_dir):
                self.assertTrue(str(install_dir).isascii())
                self.assertEqual((install_dir / relative / "toy.sla").read_bytes(),b"fixture")
                self.assertTrue((install_dir / "Ghidra/Framework").is_dir())
                # ApplicationUtilities walks up from the canonical class path.
                runtime = (install_dir / bootstrap).resolve(strict=True).parents[4]
                (runtime / relative / "toy.sla.lock").touch()
                observed.append(install_dir)
                return Mock()

            fake = Record(started=lambda:False, HeadlessPyGhidraLauncher=launch)
            with patch.object(sys,"platform","darwin"), patch.dict(sys.modules,{"pyghidra":fake}):
                self.engine._runtime_paths(packages,env,work)
                with patch.dict(os.environ,env):
                    worker._start_jvm()
            self.assertFalse((languages / "toy.sla.lock").exists())
            self.assertTrue((observed[0] / relative / "toy.sla.lock").exists())
            await self.engine.close()
            self.assertFalse(observed[0].exists())
            self.assertEqual((languages / "toy.sla").read_bytes(),b"fixture")

    @unittest.skipUnless(os.name == "posix", "Mac bundle layout")
    def test_private_processor_view_rejects_redirected_languages(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        install = self.home / "Ghidra installation"
        private = self.home / "worker"
        private.mkdir()
        root = install / "Ghidra/Processors/Example/data"
        root.mkdir(parents=True)
        (install / "Ghidra/Framework/Utility").mkdir(parents=True)
        (root / "languages").symlink_to(self.home, target_is_directory=True)
        env = dict(GHIDRA_INSTALL_DIR=str(install),RMX_ENGINE_VIEW=str(private))
        with patch.dict(os.environ,env), self.assertRaisesRegex(ValueError, "processor"):
            worker._runtime_install()

    def test_private_sleigh_uses_only_exact_precompiled_sets(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        install = self.home / "install"
        relative = Path("Ghidra/Processors/Example/data/languages")
        languages = install / relative
        languages.mkdir(parents=True)
        (install / "Ghidra/Framework/Utility").mkdir(parents=True)
        private = self.home / "cache"
        private.mkdir()
        files = {"a.sla": b"compiled", "a.slaspec": b"spec", "inc.sinc": b"include"}
        stamp = 1_700_000_000
        for index, (name, data) in enumerate(files.items()):
            (languages / name).write_bytes(data)
            os.utime(languages / name, (stamp, stamp + index))
        pin = digest(json.dumps({k: digest(v) for k, v in files.items()},
                                sort_keys=True, separators=(",", ":")).encode())
        env = dict(GHIDRA_INSTALL_DIR=str(install), RMX_ENGINE_VIEW=str(private))
        with patch.dict(os.environ, env), patch.object(worker, "_SLEIGH_SETS", {"Example": pin}, create=True):
            def compiled():
                target = worker._runtime_install() / relative / "a.sla"
                self.assertEqual(target.read_bytes(), (languages / "a.sla").read_bytes())
                self.assertEqual((languages / "a.sla").stat().st_mtime, stamp)
                return target.stat().st_mtime
            self.assertEqual(compiled(), stamp + 2)
            for name in files:
                with self.subTest(name=name):
                    (languages / name).write_bytes(b"changed")
                    os.utime(languages / name, (stamp, stamp if name == "a.sla" else stamp + 2))
                    self.assertEqual(compiled(), stamp)
                    (languages / name).write_bytes(files[name])
                    os.utime(languages / name, (stamp, stamp if name == "a.sla" else stamp + 2))
            (languages / "extra.sinc").touch()
            self.assertEqual(compiled(), stamp)

    def _pair(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        self.loads, self.disposals, self.opens = [], [], []
        test = self

        class Small(worker.Document):
            def _open_decompiler(self):
                test.assertEqual(test.opens, test.disposals)
                test.opens.append(self.digest)
                self.decompiler = Record(dispose=lambda: test.disposals.append(self.digest))

            def load(self, source, key, *, phase=None):
                self.close()
                test.loads.append(key)
                self.file = test.home / f"copy-{len(test.loads)}"
                with self.file.open("wb") as stream:
                    worker._copy(source, key, stream)
                self.digest = key
                self.program = Record(
                    getFunctionManager=lambda: Record(getFunctionCount=lambda: 2),
                    getMemory=lambda: Record(getNumAddresses=lambda: 8192, getBlocks=lambda: [1, 2]))
                self._open_decompiler()
                return {}, {"functions": []}

        self.enterContext(patch.object(worker, "Document", Small))
        self.heap = self.enterContext(patch.object(worker, "_heap_available", return_value=True))
        docs = worker.Documents()
        self.addCleanup(docs.close)
        self.files = {}
        self.keys = {}
        for name in "ABC":
            data = b"\x7fELF" + name.encode()
            self.files[name] = self.home / name
            self.files[name].write_bytes(data)
            self.keys[name] = digest(data)

        def select(name, **options):
            return docs.load(str(self.files[name]), self.keys[name], **options)

        return worker, docs, select

    def test_only_one_active_decompiler_and_one_small_predecessor(self):
        worker, docs, select = self._pair()
        select("A")
        a = docs.active
        select("B")
        b = docs.active
        self.assertIs(docs.previous, a)
        self.assertIsNone(a.decompiler)
        self.assertIsNone(select("A", resume=True))
        self.assertIs(docs.active, a)
        self.assertIs(docs.previous, b)
        old = b.file
        select("C")
        self.assertFalse(old.exists())
        self.assertIsNotNone(select("B", resume=True))
        self.assertEqual(self.loads, [self.keys[k] for k in "ABCB"])
        self.assertEqual(len(list(self.home.glob("copy-*"))), 2)
        docs.close()
        self.assertEqual(self.opens, self.disposals)
        self.assertFalse(list(self.home.glob("copy-*")))

    def test_resume_verifies_private_and_saved_copies_and_cleans_up(self):
        worker, docs, select = self._pair()
        select("A")
        select("B")
        docs.previous.file.write_bytes(b"\x7fELFX")
        self.assertIsNotNone(select("A", resume=True))
        self.assertEqual(docs.active.file.read_bytes(), self.files["A"].read_bytes())
        p = self.files["B"]
        original = p.stat()
        p.write_bytes(b"\x7fELFX")
        os.utime(p, ns=(original.st_atime_ns, original.st_mtime_ns))
        with self.assertRaisesRegex(worker.InvalidDocument, "saved copy"):
            select("B", resume=True)
        self.assertIsNone(docs.active.digest)
        self.assertIsNone(docs.previous)
        self.assertFalse(list(self.home.glob("copy-*")))
        self.assertEqual(self.opens, self.disposals)

    def test_program_pair_is_optional_and_falls_back_to_full_load(self):
        worker, docs, select = self._pair()
        select("A")
        select("B")
        # Full imports always read the target, regardless of its position.
        select("A")
        select("A")
        self.assertIsNone(docs.previous)
        select("B")
        reopen = docs.previous._open_decompiler
        attempts = iter((False, True))
        def fail_once():
            if not next(attempts):
                raise RuntimeError
            reopen()

        with patch.object(docs.previous, "_open_decompiler", side_effect=fail_once):
            self.assertIsNotNone(select("A", resume=True))
        self.assertEqual(self.loads, [self.keys[k] for k in "ABAABA"])
        self.heap.return_value = False
        self.assertIsNotNone(select("B", resume=True))
        self.assertIsNone(docs.previous)
        self.heap.return_value = True
        select("A")
        self.assertIsNotNone(select("B", phase=lambda _: None, resume=True))
        self.assertIsNone(docs.previous)

    def test_program_pair_excludes_large_inputs_and_large_mapped_programs(self):
        worker, docs, select = self._pair()
        select("A")
        for limit, size, blocks in ((513, 4096, 1), (1, (4 << 20) + 1, 1), (2, 64, 129)):
            docs.active.program = Record(
                getFunctionManager=lambda: Record(getFunctionCount=lambda: limit),
                getMemory=lambda: Record(getNumAddresses=lambda: size, getBlocks=lambda: [1] * blocks))
            select("A" if docs.active.digest == self.keys["B"] else "B", resume=True)
            self.assertIsNone(docs.previous)
        data = b"\x7fELF" + b"C" * worker._PAIR_LIMIT
        self.files["C"].write_bytes(data)
        self.keys["C"] = digest(data)
        select("C")
        self.assertIsNone(docs.previous)
        select("B")
        self.assertIsNone(docs.previous)

    async def test_only_previously_indexed_same_path_switches_can_resume(self):
        a, b = digest(b"first"), digest(b"second")
        reader = AsyncMock(return_value=[{}, {}])
        with patch.object(self.engine, "_start"), patch.object(self.engine, "_request", reader), \
                patch.object(self.engine, "_SMOKE", False):
            await self.engine.analyze(self.home / "a", a)
            await self.engine.analyze(self.home / "b", b)
            await self.engine.ensure(self.home / "a", a)
            await self.engine.ensure(self.home / "new", b)
            await self.engine.analyze(self.home / "a", a)
            with patch.object(self.engine, "_SMOKE", True):
                await self.engine.ensure(self.home / "new", b)
        self.assertEqual([call.kwargs["resume"] for call in reader.await_args_list],
                         [False, False, True, False, False, False])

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
            stop.assert_awaited_once_with(interrupted_load=True)
            self.assertEqual(self.engine._documents, {})

    async def test_busy_load_stops_before_releasing_the_private_directory(self):
        # A local stand-in stays busy after reading a line. It has no file
        # handles other than the pipes and cannot execute the command.
        script = ("import sys,threading\n"
                  "sys.stdin.buffer.readline()\n"
                  "sys.stdout.buffer.write(b'ready\\n'); sys.stdout.buffer.flush()\n"
                  "threading.Event().wait(8)\n")
        worker = await asyncio.create_subprocess_exec(
            sys.executable, "-I", "-B", "-c", script, cwd=self.home,
            start_new_session=os.name == "posix", stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        self.engine._process = worker
        records = []
        self.engine._temporary = Record(cleanup=lambda: records.append(worker.returncode))
        opened = asyncio.Event()

        async def read():
            self.assertEqual(await worker.stdout.readline(), b"ready\n")
            opened.set()
            await worker.stdout.read()

        with patch.object(self.engine, "_read_reply", read):
            request = asyncio.create_task(self.engine._request("load", 15))
            await asyncio.wait_for(opened.wait(), 5)
            start = asyncio.get_running_loop().time()
            request.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await request
        self.assertLess(asyncio.get_running_loop().time() - start, 2.5)
        self.assertIsNotNone(worker.returncode)
        self.assertEqual(records, [worker.returncode])
        self.assertIsNone(self.engine._process)

    async def test_stop_waits_for_disposal_even_if_the_window_closes_twice(self):
        disposed, release = asyncio.Event(), asyncio.Event()
        marks = []

        async def drain():
            disposed.set()
            await release.wait()
            marks.append("drained")

        worker = Record(returncode=None, stdin=Mock(), communicate=drain, terminate=Mock(), kill=Mock())
        self.engine._process = worker
        self.engine._temporary = Record(cleanup=lambda: marks.append("released"))
        closing = asyncio.create_task(self.engine.close())
        await asyncio.wait_for(disposed.wait(), 2)
        closing.cancel()
        await asyncio.sleep(0)
        self.assertFalse(closing.done())
        closing.cancel()
        release.set()
        with self.assertRaises(asyncio.CancelledError):
            await closing
        self.assertEqual(marks, ["drained", "released"])
        worker.terminate.assert_not_called()
        worker.kill.assert_not_called()
        self.assertFalse(self.engine._LOCK.locked())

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
                body_bytes = b"".join(bytes.fromhex(i["bytes"]) for i in detail["instructions"])
                indexed = next(f for f in funcs if f["address"] == target)
                self.assertEqual(len(body_bytes), indexed["size"])
                self.assertEqual(indexed["body_sha256"], digest(body_bytes))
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
