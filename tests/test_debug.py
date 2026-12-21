# SPDX-License-Identifier: MIT
"""Portable checks for the source debugger protocol. No LLDB or subprocess."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import runpy
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

SERVICE = Path(__file__).resolve().parents[1] / "port/independent/service"
session = runpy.run_path(str(SERVICE / "debug_session.py"))
worker = runpy.run_path(str(SERVICE / "lesson_worker.py"))
validate = session["validate_action"]
Lesson = worker["Lesson"]
EventJournal = session["EventJournal"]


class Journal(unittest.TestCase):
    first = "a" * 32
    second = "b" * 32

    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "library.sqlite3"

    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            yield db

    def test_legacy_events_read_as_metadata_without_rewriting_payloads(self):
        old = json.dumps({"frame":{"func":"private"},"output":"private","count":"private"})
        with self.db() as db:
            db.execute("""CREATE TABLE debug_events (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL,
                kind TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL)""")
            db.executemany("INSERT INTO debug_events(session_id,kind,payload,created) VALUES(?,?,?,1)",
                           [(self.first, "stopped", old), (self.first, "legacy", "bad json")])
        journal = EventJournal(self)
        rows = journal.session_events(self.first, 0, 10)
        self.assertEqual([r["payload"] for r in rows], [{}, {}])
        self.assertNotIn("private", json.dumps(rows))
        self.assertEqual(rows[1]["kind"], "other")
        with self.db() as db:
            self.assertEqual(db.execute("SELECT payload FROM debug_events WHERE sequence=1").fetchone()[0], old)

    def test_pagination_across_reopen_and_confirmed_range_only(self):
        journal = EventJournal(self)
        for i in range(11):
            journal.append(dict(session_id=self.first if i % 2 == 0 else self.second, kind="stopped",
                                payload={"stops":i,"console":"private","pid":999,"count":True}))
        with self.db() as db:
            payloads = [json.loads(p) for p, in db.execute("SELECT payload FROM debug_events ORDER BY sequence")]
        self.assertEqual(payloads, [{"stops":i} for i in range(11)])
        newest = journal.page(0, 5)
        journal = EventJournal(self)
        middle = journal.page(newest["next"], 5)
        last = journal.page(middle["next"], 5)
        self.assertIsNone(last["next"])
        self.assertEqual([r["sequence"] for p in (newest, middle, last) for r in p["entries"]],
                         list(range(11, 0, -1)))
        self.assertEqual([r["sequence"] for r in journal.session_events(self.first, 3, 2)], [5, 7])
        journal.append(dict(session_id=self.second, kind="closed"))
        self.assertEqual(journal.clear(newest["entries"][0]["sequence"]), {"removed":11})
        self.assertEqual([r["sequence"] for r in EventJournal(self).page(0, 5)["entries"]], [12])

    def test_unknown_metadata_is_rejected_before_write(self):
        journal = EventJournal(self)
        for key, kind in (("private","loaded"),(self.first,"private")):
            with self.assertRaises(ValueError):
                journal.append(dict(session_id=key, kind=kind))
        self.assertEqual(journal.page(0, 10)["entries"], [])


class DebugProtocol(unittest.IsolatedAsyncioTestCase):
    def test_only_function_names_and_source_lines(self):
        for name in ("main", "_add35", "lesson::add35", "demo.c:5", "my demo.cpp:3", "урок.c:3"):
            for op in ("breakpoint", "enable", "disable"):
                validate(op, name)
        for name in ("", "0x10", "demo.c:0", ":2", "demo.c:0005", "demo.c:2+3",
                     "../demo.c:5", "/demo.c:5", "demo.c:3\n", "main()", "a" * 121):
            for op in ("breakpoint", "enable", "disable"):
                with self.subTest(name=name, op=op), self.assertRaises(ValueError):
                    validate(op, name)

    def test_arguments_are_a_list_of_literal_strings(self):
        validate("run", args=["65", "plus 35", ""])
        for invalid in ("65", [65], ["A\0B"], ["a" * 4097], [""] * 65):
            with self.assertRaises(ValueError):
                validate("run", args=invalid)
        with self.assertRaises(ValueError):
            validate("status", args=["35"])

    async def test_invalid_request_does_not_reach_the_worker(self):
        debugger = session["Session"]()
        debugger.key = "sample"
        debugger._call = AsyncMock()
        for op, key, frame in (("status", "old", 0), ("other", "sample", 0),
                               ("frame", "sample", False), ("frame", "sample", -1),
                               ("frame", "sample", 36), ("status", "sample", 1)):
            with self.assertRaises(ValueError):
                await debugger.action(key, op, frame=frame)
        debugger._call.assert_not_awaited()
        await debugger.action("sample", "frame", frame=1)
        debugger._call.assert_awaited_once_with("frame", "", (), 1, 0)
        for invalid in (-1, True, 80, 1.5):
            with self.assertRaises(ValueError):
                await debugger.action("sample", "thread", thread=invalid)
        with self.assertRaises(ValueError):
            await debugger.action("sample", "status", thread=1)
        await debugger.action("sample", "thread", thread=1)
        debugger._call.assert_awaited_with("thread", "", (), 0, 1)
        self.assertEqual(await debugger.action("sample", "close"), {"state": "closed"})
        with self.assertRaises(ValueError):
            await debugger.action("sample", "status")

    async def test_changed_copy_cannot_be_restarted(self):
        debugger = session["Session"]()
        debugger.key = "sample"
        debugger.folder = SimpleNamespace(name="demo")
        debugger.expected = "original"
        debugger._call = AsyncMock()
        program = Mock()
        program.is_symlink.return_value = False
        program.is_file.return_value = True
        path = Mock()
        path.return_value.__truediv__ = Mock(return_value=program)
        with patch.dict(debugger.action.__globals__, {"Path": path, "digest": lambda p: "changed"}):
            with self.assertRaises(ValueError):
                await debugger.action("sample", "run")
        debugger._call.assert_not_awaited()


class StopHistory(unittest.TestCase):
    def setUp(self):
        # Synthetic frames for the two functions of demo.c.
        self.lesson = obj = Lesson.__new__(Lesson)
        obj.target = Mock()
        obj.target.GetNumModules.return_value = 1
        obj.target.GetModuleAtIndex.return_value.GetFileSpec.return_value.GetFilename.return_value = "program"
        obj.process = Mock()
        obj.process.GetStopID.return_value = 1
        obj.process.GetProcessID.return_value = 1
        obj.output = ""
        obj.breakpoints = {}
        obj.state = lambda: "stopped"
        obj.thread = obj.frame = obj.total_stops = 0
        obj.history = []
        obj.last_stop = None
        obj.last_action = "into"
        thread = obj.process.GetSelectedThread.return_value
        thread.GetNumFrames.return_value = 2
        thread.GetThreadID.return_value = 101
        thread.GetName.return_value = "main"
        obj.process.GetNumThreads.return_value = 1
        obj.process.GetThreadAtIndex.return_value = thread
        frames = []
        for name, line in (("add35", 3), ("main", 5)):
            frame = Mock()
            frame.GetFunctionName.return_value = name
            entry = frame.GetLineEntry.return_value
            entry.GetFileSpec.return_value.GetFilename.return_value = "demo.c"
            entry.GetLine.return_value = line
            frames.append(frame)
        thread.GetFrameAtIndex.side_effect = frames.__getitem__
        local = frames[0].GetVariables.return_value
        local.GetSize.return_value = 2
        value, pointer = Mock(), Mock()
        value.GetType.return_value.IsPointerType.return_value = False
        value.GetType.return_value.IsReferenceType.return_value = False
        value.GetName.return_value = "value"
        value.GetValue.return_value = "65"
        pointer.GetType.return_value.IsPointerType.return_value = True
        self.pointer = pointer
        local.GetValueAtIndex.side_effect = [value, pointer].__getitem__
        frames[1].GetVariables.return_value.GetSize.return_value = 0
        fake = SimpleNamespace(eNoDynamicValues=0, eStopReasonBreakpoint=3, eStopReasonPlanComplete=8)
        guard = patch.dict(Lesson.snapshot.__globals__, {"lldb": fake})
        guard.start()
        self.addCleanup(guard.stop)

    def test_selected_frame_is_not_a_new_stop(self):
        first = self.lesson.snapshot()
        self.assertEqual(first["modules"], ["program"])
        self.assertEqual(first["locals"], [["value", "65"]])
        self.pointer.GetValue.assert_not_called()
        parent = self.lesson.act("frame", "", (), 1)
        self.assertEqual(parent["frame"], 1)
        self.assertEqual(parent["locals"], [])
        self.assertEqual(parent["history"], first["history"])
        self.assertEqual(parent["total_stops"], 1)
        self.assertEqual(self.lesson.snapshot()["frame"], 1)
        with self.assertRaises(ValueError):
            self.lesson.act("frame", "", (), 2)
        self.lesson.process.GetStopID.return_value = 2
        current = self.lesson.snapshot()
        self.assertEqual(current["frame"], 0)
        self.assertEqual(current["total_stops"], 2)

    def test_history_is_bounded_and_has_only_source_locations(self):
        for step in range(1, 72):
            self.lesson.process.GetStopID.return_value = step
            snap = self.lesson.snapshot()
        self.assertEqual(len(snap["history"]), 64)
        self.assertEqual(snap["history"][-1], dict(step=71, name="add35", action="into", file="demo.c",
                                                   line=3, thread_id="101"))
        self.assertEqual(snap["history"][0]["step"], 8)

    def test_viewing_another_thread_does_not_change_source_stepping(self):
        process = self.lesson.process
        active = process.GetSelectedThread.return_value
        other = Mock()
        other.GetName.return_value = "lesson"
        other.GetThreadID.return_value = 102
        other.GetNumFrames.return_value = 1
        other.GetFrameAtIndex.return_value = active.GetFrameAtIndex(1)
        process.GetNumThreads.return_value = 2
        process.GetThreadAtIndex.side_effect = [other, active].__getitem__
        first = self.lesson.snapshot()
        self.assertEqual([t["id"] for t in first["threads"]], ["101", "102"])
        viewed = self.lesson.act("thread", "", (), thread=1)
        self.assertEqual(viewed["thread"], 1)
        self.assertEqual(viewed["stack"][0]["name"], "main")
        self.assertEqual(viewed["locals"], [])
        self.assertEqual(viewed["history"], first["history"])
        with self.assertRaises(ValueError):
            self.lesson.act("frame", "", (), frame=1)
        with self.assertRaises(ValueError):
            self.lesson.act("thread", "", (), thread=2)
        process.SetSelectedThread.assert_not_called()
        process.GetStopID.return_value = 2
        self.assertEqual(self.lesson.snapshot()["thread"], 0)

    def test_worker_breakpoint_takes_priority_over_main_waiting_for_join(self):
        process = self.lesson.process
        worker = process.GetSelectedThread.return_value
        worker.GetStopReason.return_value = 3
        worker.StepOver.return_value = None
        waiting = Mock()
        waiting.GetName.return_value = "waiting"
        waiting.GetThreadID.return_value = 103
        waiting.GetNumFrames.return_value = 1
        waiting.GetFrameAtIndex.return_value = worker.GetFrameAtIndex(1)
        process.GetSelectedThread.return_value = waiting
        process.GetNumThreads.return_value = 2
        process.GetThreadAtIndex.side_effect = [waiting, worker].__getitem__
        first = self.lesson.snapshot()
        self.assertEqual(first["stack"][0]["name"], "add35")
        self.assertEqual(first["history"][0]["name"], "add35")
        self.assertEqual(first["history"][0]["thread_id"], "101")
        viewed = self.lesson.act("thread", "", (), thread=1)
        self.assertEqual(viewed["stack"][0]["name"], "main")
        self.lesson.act("next", "", ())
        worker.StepOver.assert_called_once()
        waiting.StepOver.assert_not_called()
        process.SetSelectedThread.assert_not_called()


if __name__ == "__main__":
    unittest.main()
