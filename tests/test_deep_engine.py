# SPDX-License-Identifier: MIT
"""Deep reader paging and lifecycle. No JVM or real program needed."""
import errno
import hashlib
import importlib
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace as Record
import unittest
from unittest.mock import AsyncMock, Mock, patch

from isolated_service import stage


PACKAGE = "_rmx_deep_fixture"


class Address(int):
    def getOffset(self):
        return int(self) - ((1 << 64) if self >= (1 << 63) else 0)

    def getAddressSpace(self):
        return "ram"


class Body:
    def __init__(self, start, end):
        self.start, self.end = start, end

    def getAddressRanges(self, forward):
        return [self]

    def getMinAddress(self):
        return self.start

    def getMaxAddress(self):
        return self.end

    def contains(self, site):
        return self.start <= site <= self.end

    def intersectRange(self, start, end):
        return Body(start, end)

    def getNumAddresses(self):
        return self.end - self.start + 1


class Function:
    def __init__(self, address):
        self.entry = Address(address)

    def getEntryPoint(self):
        return self.entry

    def getBody(self):
        return Body(self.entry, Address(self.entry + 3))

    def getName(self):
        return f"width_{self.entry:x}"

    def getParentNamespace(self):
        return None

    def isThunk(self):
        return False

    def isExternal(self):
        return False

    def getSignature(self):
        return "int width(int)"

    def getCalledFunctions(self, monitor):
        return []


class Program:
    """A lazy address-ordered stand-in. Retaining all rows would defeat this test."""
    def __init__(self, count, base):
        self.count, self.base = count, base
        self.visited = 0

    def getFunctionManager(self):
        return self

    def getFunctions(self, *args):
        start = args[0] if len(args) == 2 else self.base
        for offset in range(start, self.base + 4 * self.count, 4):
            self.visited += 1
            yield Function(offset)

    def getAddressFactory(self):
        return self

    def getAddress(self, text):
        return Address(int(text, 16))

    def getSymbolTable(self):
        return self

    def isExternalEntryPoint(self, address):
        return address == self.base

    def getListing(self):
        return self

    def getInstructions(self, body, forward):
        return [Record(getAddress=lambda: body.start)]


class DeepEngine(unittest.IsolatedAsyncioTestCase):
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

    def reader(self, count, base=0xffffffffffff0000):
        mod = importlib.import_module(PACKAGE + ".deep_engine")
        view = mod.DeepReader()
        view.base, view.space = base, "ram"
        view.program = Program(count, base)
        view.manifest = {"snapshot": "4" * 64}
        view.symbols = Record(exports=lambda key: [], imports=lambda *args: [], issues=set(), close=lambda: None)
        self.addCleanup(view.close)
        return mod, view

    def validation_worker(self):
        (self.home / "packages").mkdir()
        (self.home / "bin").mkdir()
        self.enterContext(patch.dict(os.environ, {
            "GHIDRA_INSTALL_DIR": str(self.home), "JAVA_HOME": str(self.home),
        }))

    async def test_temporary_reserve_pauses_through_worker(self):
        self.validation_worker()
        runner = importlib.import_module(PACKAGE + ".deep_runner")
        # Simulate a full private volume without affecting the workspace.
        self.engine._START = ("import shutil,types; shutil.disk_usage=lambda p:types.SimpleNamespace(free=0); "
                              + self.engine._START)
        source = self.home / "sample"
        data = b"\x7fELFsample"
        source.write_bytes(data)
        job = {"action": "open", "profile": "standard", "sha256": hashlib.sha256(data).hexdigest()}
        store = Record(queue=Mock(side_effect=[["p"], []]), begin=Mock(return_value=True),
                       compact_profile="compact", blob=Mock(return_value=source),
                       failure=Mock(), stop=Mock(), commit_page=Mock())
        worker = runner.Runner(store, self.engine)
        worker._project = lambda pid: worker._page(pid, job)
        await worker._drain()
        store.stop.assert_called_once()
        self.assertEqual(store.stop.call_args.args[:2], ("p", "paused"))
        self.assertIn("Low disk space", store.stop.call_args.args[2])
        store.failure.assert_not_called()
        store.commit_page.assert_not_called()
        self.assertIsNone(self.engine._process)
        self.assertEqual(source.read_bytes(), data)
        with self.assertRaisesRegex(ValueError, "saved copy"):
            await self.engine.analyze(source, "0" * 64)

    async def test_only_explicit_deep_load_failure_signals_disk_reserve(self):
        reply = {"error": "Insufficient temporary space to import this module.",
                 "code": "deep-temporary-space"}
        for op, payload in (("load", reply), ("deep_read", reply),
                            ("deep_load", {"error": reply["error"]}),
                            ("deep_load", {**reply, "result": {}})):
            with self.subTest(op=op, payload=payload), \
                    patch.object(self.engine, "_exchange", return_value=payload):
                with self.assertRaises(RuntimeError) as caught:
                    await self.engine._request(op, 1)
                self.assertIs(type(caught.exception), RuntimeError)

    def test_staging_only_translates_enospc(self):
        mod = importlib.import_module(PACKAGE + ".deep_engine")
        inputs = importlib.import_module(PACKAGE + ".deep_inputs")
        data = b"\x7fELFsample"
        source = self.home / "sample"
        source.write_bytes(data)
        view = mod.DeepReader()
        with patch.object(mod.tempfile, "NamedTemporaryFile") as temp, \
                patch.object(mod.shutil, "disk_usage", return_value=Record(free=1 << 40)), \
                patch.object(mod, "_start_jvm") as start:
            output = temp.return_value.__enter__.return_value
            output.name = str(self.home / "copy")
            for code, expected in ((errno.ENOSPC, inputs.DiskReserveError), (errno.EIO, OSError)):
                with self.subTest(code=code):
                    output.write.side_effect = OSError(code, "private diagnostic")
                    with self.assertRaises(expected):
                        view.open(source, hashlib.sha256(data).hexdigest())
                    self.assertIsNone(view.file)
            start.assert_not_called()

    async def test_legacy_limit_is_distinct_from_deep_validation(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        self.assertEqual(worker._LIMIT, 128 << 20)
        self.assertEqual(self.engine._MAX_REPLY, 64 << 20)
        self.validation_worker()
        source = self.home / "sample"
        for data, digest, message in (
            (b"", hashlib.sha256(b"").hexdigest(), "nonempty"),
            (b"plain text", hashlib.sha256(b"plain text").hexdigest(), "PE"),
            (b"\x7fELFchanged", hashlib.sha256(b"original").hexdigest(), "saved copy"),
        ):
            with self.subTest(message=message):
                source.write_bytes(data)
                with self.assertRaisesRegex(ValueError, message):
                    await self.engine.deep(source, digest)
                self.assertEqual(source.read_bytes(), data)
                self.assertFalse(list(Path(self.engine._temporary.name).glob("deep-*")))

    async def test_oversized_pages_and_invalid_rvas_do_not_start_workers(self):
        start = self.enterContext(patch.object(self.engine, "_start", new_callable=AsyncMock))
        for action, options in (
            ("functions", {"limit": 0}),
            ("functions", {"limit": True}),
            ("edges", {"limit": 1025}),
            ("edges", {"cursor": "0" * 257}),
            ("bodies", {"rvas": ["0x5"] * 17}),
            ("bodies", {"rvas": [1]}),
            ("bodies", {"rvas": []}),
            ("bodies", {"rvas": ["0x" + "f" * 17]}),
            ("open", {"cursor": "123"}),
            ("unknown", {}),
        ):
            with self.subTest(action=action, options=options), self.assertRaises(ValueError):
                await self.engine.deep(self.home / "test", "f" * 64, action, **options)
        start.assert_not_called()

    def test_functions_past_60000_resume_by_address_without_retaining_previous_pages(self):
        total, base = 60001, 0xffffffffe0000000
        _, view = self.reader(total, base)
        cursor, received, visits = None, 0, 0
        pages = 0
        while True:
            page = view.read("functions", cursor, 1019, None)
            pages += 1
            self.assertTrue(0 < len(page["items"]) <= 1019)
            expected = [hex(4 * i) for i in range(received, received + len(page["items"]))]
            self.assertEqual([row["rva"] for row in page["items"]], expected)
            if not received:
                first = page["items"][0]
                self.assertTrue(first["entry_point"])
                self.assertFalse(first["exported"])
                self.assertEqual(first["address"], hex(base))
            received += len(page["items"])
            cursor = page["next"]
            if not cursor:
                break
            if pages == 4:
                visits += view.program.visited
                _, view = self.reader(total, base)
        self.assertEqual(received, total)
        self.assertEqual(page["items"][-1]["ranges"], [[hex(4 * (total - 1)), hex(4 * total)]])
        self.assertEqual(visits + view.program.visited, total + pages - 1)

    def test_calls_resume_inside_one_instruction_after_legacy_graph_boundary(self):
        mod, view = self.reader(10001)
        legacy = importlib.import_module(PACKAGE + ".engine_worker").Document()
        legacy.program = view.program
        monitor = Record(isCancelled=lambda: False)
        with patch.dict(sys.modules, {"pyghidra": Record(task_monitor=lambda _: monitor)}):
            with self.assertRaisesRegex(mod.InvalidDocument, "10,000"):
                legacy.callgraph()

        def candidates(entry, instruction):
            return [{"source": view._rva(entry), "slot": n} for n in range(3)]
        view._calls = candidates
        cursor, received = None, 0
        while True:
            page = view.read("edges", cursor, 1009, None)
            count = len(page["items"])
            self.assertTrue(0 < count <= 1009)
            self.assertEqual(page["items"], [
                {"source": hex(4 * (i // 3)), "slot": i % 3}
                for i in range(received, received + count)
            ])
            received += count
            cursor = page["next"]
            if not cursor:
                break
            if received == 1009:
                _, view = self.reader(10001)
                view._calls = candidates
        self.assertEqual(received, 30003)

    def test_cursor_scope_byte_budget_and_priority_order(self):
        mod, view = self.reader(4)
        with patch.object(mod, "_PAGE_BYTES", 16):
            first = view.read("functions", None, 4, None)
        self.assertEqual(len(first["items"]), 1)
        self.assertEqual(view.read("functions", first["next"], 4, None)["items"][0]["rva"], "0x4")
        with self.assertRaises(mod.InvalidDocument):
            view.read("edges", first["next"], 1, None)
        view.manifest["snapshot"] = "1" * 64
        with self.assertRaises(mod.InvalidDocument):
            view.read("functions", first["next"], 1, None)
        view._body = lambda rva: {"rva": rva, "pseudocode": "return width;", "evidence_limits": []}
        order = ["0xc", "0x4", "0x8", "0x0"]
        self.assertEqual([b["rva"] for b in view.read("bodies", None, 1, order)["items"]], order)

    def test_direct_thunk_and_candidate_calls_remain_distinct(self):
        _, view = self.reader(5, base=0x10000)
        source, site = Address(0x10000), Address(0x10004)
        thunk = Function(0x10008)
        thunk.isThunk = lambda: True
        local = view._edge(source, site, thunk)
        self.assertEqual((local["source"], local["site"], local["target"], local["kind"]),
                         ("0x0", "0x4", "0x8", "direct"))
        external = Record(getLibraryName=lambda: "@rpath/paint.dylib",
                          getOriginalImportedName=lambda: "_paint_width")
        binding = view._edge(thunk.entry, thunk.entry, external=external, thunk=True)
        self.assertEqual((binding["source"], binding["kind"], binding["target"], binding["library"]),
                         ("0x8", "import", None, "paint.dylib"))
        possible = view._edge(source, site, external=external, computed=True)
        self.assertEqual(possible["kind"], "indirect")
        self.assertEqual(view._edge(source, site)["kind"], "unknown")

    def test_placeholder_is_retained_and_counted_as_partial_by_the_body_page(self):
        _, view = self.reader(1, base=0x10000)
        raw = {"status": "ok", "reason": "", "rva": "0x0", "thunk": True, "instructions": [],
               "pseudocode": "void width(void) { halt_baddata(); }", "evidence_limits": []}
        view._read_body = lambda rva: raw
        row, = view.read("bodies", None, 1, ["0x0"])["items"]
        self.assertEqual((row["status"], row["engine_status"]), ("partial", "ok"))
        self.assertEqual(row["reason"], "no-instruction-listing")
        self.assertEqual(row["pseudocode"], raw["pseudocode"])
        self.assertTrue(row["thunk"])
        self.assertEqual(raw["status"], "ok")

    def test_external_placeholder_requires_a_direct_binding_and_an_empty_external_slot(self):
        mod, reader = self.reader(1, base=0x10000)
        target = Record(isExternal=lambda: True)
        block = Record(getName=lambda: "EXTERNAL", isInitialized=lambda: False)
        fn = Record(getBody=lambda: Record(getNumAddresses=lambda: 1),
                    getThunkedFunction=lambda recursive: None if recursive else target)
        reader.program.getMemory = lambda: Record(getBlock=lambda address: block)
        self.assertTrue(reader._external_slot(fn, Address(0x10000)))
        for obj, attr, value in ((target, "isExternal", False), (block, "isInitialized", True),
                                 (block, "getName", ".plt"), (fn, "getThunkedFunction", None),
                                 (fn, "getBody", Record(getNumAddresses=lambda: 8))):
            with self.subTest(attr=attr), patch.object(obj, attr, return_value=value):
                self.assertFalse(reader._external_slot(fn, Address(0x10000)))
        raw = dict(status="ok", reason="", instructions=[], thunk=True, external_slot=True,
                   pseudocode="int draw(void) { return 0; }")
        result = mod.classify(raw)
        self.assertEqual((result["status"], result["engine_status"]), ("partial", "ok"))
        self.assertEqual(result["reason"], "external-placeholder")
        self.assertIn("no-instruction-listing", result["quality_flags"])
        self.assertIn("external-placeholder", result["evidence_limits"])
        self.assertEqual(mod.classify(result), result)
        for extra in [dict(thunk=False), dict(listing_clipped=True), dict(instructions=[{}]),
                      dict(external_slot=False), dict(status="error", reason="decompile-timeout")]:
            self.assertNotEqual(mod.classify(dict(raw, **extra))["reason"], "external-placeholder")

    async def test_jvm_limits_cannot_leak_between_workers(self):
        worker = importlib.import_module(PACKAGE + ".engine_worker")
        self.assertEqual(worker._heap_args(False), ("-Xmx1800m", "-XX:ActiveProcessorCount=4"))
        compact = worker._heap_args(True)
        self.assertIn("-Xmx900m", compact)
        self.assertIn("-XX:ActiveProcessorCount=2", compact)
        self.assertIn("-XX:+UseSerialGC", compact)
        self.assertNotIn("-Xmx1800m", compact)
        source = self.home / "sample"
        source.write_bytes(b"example")
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        start = self.enterContext(patch.object(self.engine, "_start", new_callable=AsyncMock))
        self.enterContext(patch.object(self.engine, "_request", return_value={"timings_ms": {}}))
        await self.engine.deep(source, digest, compact=True)
        start.assert_awaited_once_with(compact=True)
        await self.engine.deep(source, digest, compact=False)
        start.assert_awaited_with(compact=False)
        await self.engine.ensure(source, digest)
        start.assert_awaited_with()

    async def test_reuse_reimport_and_shutdown_are_isolated_from_legacy(self):
        source = self.home / "test"
        source.write_bytes(b"example")
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        work = []

        async def request(operation, timeout, **data):
            work.append(operation)
            return {"timings_ms": {"copy": 1} if operation == "deep_load" else {"read": 2}}
        self.enterContext(patch.object(self.engine, "_start", new_callable=AsyncMock))
        self.enterContext(patch.object(self.engine, "_request", side_effect=request))
        first = await self.engine.deep(source, digest, "functions")
        again = await self.engine.deep(source, digest, "edges")
        self.assertEqual((first["loaded"], again["loaded"]), (True, False))
        self.assertEqual((first["timings_ms"]["read"], first["timings_ms"]["copy"]), (2, 1))
        self.assertNotIn("copy", again["timings_ms"])
        self.assertEqual(work, ["deep_load", "deep_read", "deep_read"])
        self.assertFalse(self.engine.is_loaded(digest))
        await self.engine.deep_close()
        page = await self.engine.deep(source, digest, "functions")
        self.assertTrue(page["loaded"])
        self.engine._active = digest
        await self.engine.deep_close()
        self.assertEqual(self.engine._active, digest)

    def test_streamed_copy_reads_at_most_one_mebibyte_and_checks_digest(self):
        mod, _ = self.reader(1)
        size = (128 << 20) + 1
        source = self.home / "staged"
        source.write_bytes(b"header")
        chunk = b"\x7fELF" + bytes((1 << 20) - 4)
        expected = hashlib.sha256()
        for _ in range(128):
            expected.update(chunk)
        expected.update(chunk[:1])

        class Stream:
            remaining = size

            def __enter__(self):
                return self

            def __exit__(self, *args):
                pass

            def fileno(self):
                return 1

            def read(self, n):
                if not 0 < n <= (1 << 20):
                    raise AssertionError("unbounded read")
                value = chunk[:min(n, self.remaining)]
                self.remaining -= len(value)
                return value

        sizes = []
        virtual = Record(O_RDONLY=0, open=lambda *_: 1, fdopen=lambda *_: Stream(),
                         fstat=lambda _: Record(st_mode=source.stat().st_mode, st_size=size))
        output = Record(name=str(self.home / "copy"), write=lambda block: sizes.append(len(block)))
        with patch.object(mod, "os", virtual), patch.object(mod.shutil, "disk_usage", return_value=Record(free=16 << 30)):
            mod._copy(source, expected.hexdigest(), output)
        self.assertEqual(sizes, [1 << 20] * 128 + [1])
