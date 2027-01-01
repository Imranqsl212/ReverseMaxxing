# SPDX-License-Identifier: MIT
"""Exercise the durable queue and real worker lifecycle with a simulated process."""
import asyncio
import os
from pathlib import Path
import sys
import threading
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
with patch.object(sys, "path", [str(HERE), str(HERE.parent / "port/independent"), *sys.path]):
    from service import deep_inputs, deep_runner, deep_store, engine
    from test_deep_store import function, image, response


class PairQueue(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(deep_inputs, "space", return_value=20 << 30))
        self.store = deep_store.DeepStore(self.home, "queue-test")
        self.runner = deep_runner.Runner(self.store, engine)
        self.runner._catalog_job = lambda pid: None
        self.runner._early_references = lambda pid: True

        # Keep the actual lock, load/reuse decisions, _start, _stop, and disposal logic.
        # Stub the process boundary so no Java installation or executable is needed.
        self.enterContext(patch.multiple(engine, _process=None, _active=None, _temporary=None,
                                         _links=None, _fragment_timer=None, _compact=False,
                                         _LOCK=asyncio.Lock()))
        self.enterContext(patch.dict(os.environ, GHIDRA_INSTALL_DIR=str(self.home)))
        self.enterContext(patch.object(engine, "_packages", return_value=self.home))
        self.enterContext(patch.object(engine, "_runtime_paths", return_value=self.home))
        self.enterContext(patch.object(engine.asyncio, "create_subprocess_exec", self.spawn))
        self.enterContext(patch.object(engine, "_exchange", self.exchange))
        self.release = self.enterContext(patch.object(engine, "deep_close", wraps=engine.deep_close))

        self.events = []
        self.loads = []
        self.first_load = None
        self.disposing = asyncio.Event()
        self.finish_disposal = asyncio.Event()
        self.finish_disposal.set()
        self.addAsyncCleanup(self.cleanup_worker)

    async def cleanup_worker(self):
        self.finish_disposal.set()
        if self.runner.worker:
            self.runner._halt()
            await asyncio.gather(self.runner.worker, return_exceptions=True)
        await engine.close()

    async def spawn(self, *args, **kwargs):
        mode = "compact" if kwargs["env"].get("RMX_COMPACT_JVM") == "1" else "standard"
        self.events.append(("start", mode))
        process = SimpleNamespace(returncode=None, stdin=Mock())

        async def communicate():
            process.stdin.close.assert_called_once_with()
            self.events.append(("stop", mode))
            self.disposing.set()
            await self.finish_disposal.wait()
            process.returncode = 0

        process.communicate = communicate
        return process

    async def exchange(self, command):
        if command["op"] == "deep_load":
            self.loads.append(command["digest"])
            if len(self.loads) == 1 and self.first_load:
                return await self.first_load()
        action = command.get("action")
        items = []
        if action == "functions":
            items = [function(1)]
        elif action == "bodies":
            items = [dict(rva="0x10", status="ok", pseudocode="sample")]
        return {"result": response(items)}

    def prepare(self, name, memory="standard"):
        data = image(name.encode())
        pid = self.store.create(name, [dict(path=name, size=len(data))], memory=memory)["id"]
        self.store.chunk(pid, 0, 0, data)
        return pid

    def enqueue(self, *projects):
        for pid in projects:
            self.store.transition(pid, "start")
        # Resolve timestamp ties deterministically, independent of random project IDs.
        with self.store.db(True) as db:
            for index, pid in enumerate(projects):
                db.execute("UPDATE projects SET updated=? WHERE id=?", (index, pid))
        self.runner.worker = asyncio.create_task(self.runner._drain())
        return self.runner.worker

    def states(self, *projects):
        return [self.store.state(pid)["status"] for pid in projects]

    async def test_changed_snapshot_blocks_page_without_hiding_cause(self):
        pid = self.prepare("snapshot")
        exchange = self.exchange

        async def changed(command):
            reply = await exchange(command)
            if command.get("action") == "bodies":
                reply["result"]["snapshot"] = "different"
            return reply

        with patch.object(engine, "_exchange", changed):
            await self.enqueue(pid)
        with self.store.db() as db:
            record = db.execute("SELECT outcome,reason FROM jobs WHERE stage='bodies' AND pid=?", (pid,)).fetchone()
            self.assertEqual(tuple(record), ("blocked", "Analysis changed after reopening. The original snapshot was preserved."))
            self.assertEqual(db.execute("SELECT count(*) FROM bodies").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT snapshot FROM modules").fetchone()[0], "s1")

    def assert_lifetimes(self, *profiles):
        self.assertEqual(self.events, [(event, mode) for mode in profiles for event in ("start", "stop")])
        self.assertIsNone(self.runner.active)
        self.assertIsNone(engine._process)
        self.assertIsNone(engine._active)

    async def test_different_images_share_only_the_process_until_the_queue_empties(self):
        a, b = self.prepare("first"), self.prepare("second")
        await asyncio.wait_for(self.enqueue(a, b), 5)
        self.assertEqual(self.states(a, b), ["complete", "complete"])
        self.assertEqual(len(set(self.loads)), 2)
        self.assert_lifetimes("standard")
        self.release.assert_awaited_once()

    async def test_different_heap_profiles_force_process_turnover_in_both_directions(self):
        a, b, c = self.prepare("one"), self.prepare("two", "compact"), self.prepare("three")
        await asyncio.wait_for(self.enqueue(a, b, c), 5)
        self.assertEqual(self.states(a, b, c), ["complete"] * 3)
        self.assert_lifetimes("standard", "compact", "standard")
        self.assertEqual(len(set(self.loads)), 3)

    async def test_handled_page_error_leaves_partial_project_and_releases_its_worker(self):
        async def fail():
            return {"error": "Failed to read a page"}

        self.first_load = fail
        a, b = self.prepare("first"), self.prepare("second")
        await asyncio.wait_for(self.enqueue(a, b), 5)
        self.assertEqual(self.states(a, b), ["partial", "complete"])
        self.assert_lifetimes("standard", "standard")
        self.assertEqual(self.release.await_count, 2)

    async def test_storage_pause_does_not_carry_an_incomplete_worker_into_the_next_project(self):
        async def pause():
            return {"error": "No space", "code": "deep-temporary-space"}

        self.first_load = pause
        a, b = self.prepare("first"), self.prepare("second")
        await asyncio.wait_for(self.enqueue(a, b), 5)
        self.assertEqual(self.states(a, b), ["paused", "complete"])
        self.assertIn("8 GiB", self.store.state(a)["reason"])
        self.assert_lifetimes("standard", "standard")

    async def test_user_pause_during_load_keeps_second_job_runnable(self):
        started = asyncio.Event()

        async def pending():
            started.set()
            await asyncio.Event().wait()

        self.first_load = pending
        a, b = self.prepare("first"), self.prepare("second")
        worker = self.enqueue(a, b)
        await asyncio.wait_for(started.wait(), 5)
        await self.runner.control(a, "pause")
        await asyncio.wait_for(worker, 5)
        self.assertEqual(self.states(a, b), ["paused", "complete"])
        self.assert_lifetimes("standard", "standard")

    async def test_pause_winning_the_finish_transaction_prevents_reuse(self):
        a, b = self.prepare("first"), self.prepare("second")
        finish = self.store.finish

        def interrupted(pid):
            if pid == a:
                self.store.transition(a, "pause")
            return finish(pid)

        with patch.object(self.store, "finish", interrupted):
            await asyncio.wait_for(self.enqueue(a, b), 5)
        self.assertEqual(self.states(a, b), ["paused", "complete"])
        self.assert_lifetimes("standard", "standard")

    async def test_project_arriving_during_idle_process_shutdown_is_not_stranded(self):
        self.finish_disposal.clear()
        a, b = self.prepare("first"), self.prepare("second")
        worker = self.enqueue(a)
        await asyncio.wait_for(self.disposing.wait(), 5)
        await self.runner.control(b, "start")
        self.assertIs(worker, self.runner.worker)
        self.finish_disposal.set()
        await asyncio.wait_for(worker, 5)
        self.assertEqual(self.states(a, b), ["complete", "complete"])
        self.assert_lifetimes("standard", "standard")
        self.assertEqual(self.store.queue(), [])

    async def test_start_during_empty_queue_read_without_retained_engine(self):
        pid = self.prepare("late")
        reading, release = threading.Event(), threading.Event()
        queue = self.store.queue
        first = True

        def delayed_queue():
            nonlocal first
            result = queue()
            if first:
                first = False
                reading.set()
                if not release.wait(5):
                    raise TimeoutError("Queue read was not released.")
            return result

        with patch.object(self.store, "queue", delayed_queue):
            worker = self.runner.worker = asyncio.create_task(self.runner._drain())
            try:
                self.assertTrue(await asyncio.to_thread(reading.wait, 5))
                await self.runner.control(pid, "start")
                self.assertIs(worker, self.runner.worker)
            finally:
                release.set()
            await asyncio.wait_for(worker, 5)
        self.assertEqual(self.states(pid), ["complete"])
        self.assertEqual(self.store.queue(), [])

    async def test_second_task_cancellation_releases_the_retained_worker_once(self):
        started = asyncio.Event()

        async def blocked(command):
            if command["op"] == "deep_load" and self.loads:
                started.set()
                await asyncio.Event().wait()
            return await self.exchange(command)

        a, b = self.prepare("first"), self.prepare("second")
        with patch.object(engine, "_exchange", blocked):
            worker = self.enqueue(a, b)
            await asyncio.wait_for(started.wait(), 5)
            worker.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await asyncio.wait_for(worker, 5)
        self.assert_lifetimes("standard")
        self.release.assert_awaited_once()
        self.store.recover()
        self.assertEqual(self.states(a, b), ["complete", "paused"])

    async def test_interrupted_queue_read_after_finish_does_not_leak_the_process(self):
        a = self.prepare("first")
        with patch.object(self.store, "queue", side_effect=[[a], OSError("storage unavailable")]):
            with self.assertRaises(OSError):
                await asyncio.wait_for(self.enqueue(a), 5)
        self.assertEqual(self.states(a), ["complete"])
        self.assert_lifetimes("standard")
        self.release.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
