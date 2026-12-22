# SPDX-License-Identifier: MIT
"""The real languages are exercised in WebKit. Test transport edge cases here."""
import asyncio
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from fastapi import HTTPException, WebSocketDisconnect

HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service.editor_runs import Editor, ScriptRequest


class Socket:
    def __init__(self, auth="unit"):
        self.headers = {"host":"127.0.0.1:2019","origin":"http://127.0.0.1:2019"}
        self.sent = asyncio.Queue()
        self.incoming = asyncio.Queue()
        self.incoming.put_nowait({"token":auth})
        self.closed = None

    async def accept(self):
        pass

    async def close(self, code):
        self.closed = code

    async def receive_json(self):
        value = await self.incoming.get()
        if value is None:
            raise WebSocketDisconnect()
        return value

    async def send_json(self, item):
        self.sent.put_nowait(item)


def spec(key="1", language="python"):
    return ScriptRequest(id=key*32,language=language,source="print(2 + 3)")


async def result(job):
    async with asyncio.timeout(3):
        return [json.loads(line) async for block in job.stream() for line in block.splitlines()]


class EditorTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.editor = Editor()
        self.socket = Socket()
        self.origins = [self.socket.headers["origin"]]

    async def connect(self):
        task = asyncio.create_task(self.editor.worker(self.socket,self.origins,"unit"))
        self.addAsyncCleanup(self.disconnect,task)
        self.assertEqual(await asyncio.wait_for(self.socket.sent.get(),1),{"type":"ready"})
        return task

    async def disconnect(self, task):
        await self.socket.incoming.put(None)
        await asyncio.wait_for(task,2)

    async def test_first_frame_and_origin_before_sending_any_document(self):
        foreign = Socket()
        foreign.headers["origin"] = "https://example.invalid"
        for client in (Socket("not-the-app"),foreign):
            await self.editor.worker(client,self.origins,"unit")
            self.assertEqual(client.closed,1008)
            self.assertTrue(client.sent.empty())
        self.assertIsNone(self.editor.queue)

    async def test_two_independent_jobs_duplicates_and_stop(self):
        await self.connect()
        first = self.editor.start(spec())
        second = self.editor.start(spec("2","c"))
        for key in ("1","3"):
            with self.assertRaises(HTTPException) as issue:
                self.editor.start(spec(key))
            self.assertEqual(issue.exception.status_code,409)
        first.stop()
        self.assertEqual((await result(first))[-1]["status"],"stopped")
        for msg in [{"type":"stage","phase":"run"},
                    {"type":"output","channel":"stdout","text":"5\n"},
                    {"type":"done","exit_code":0}]:
            await self.socket.incoming.put({"id":second.key,"nonce":second.nonce,**msg})
        rows = await result(second)
        self.assertEqual([r.get("phase") for r in rows],["compile","run",None,"run"])
        self.assertEqual(rows[2]["text"],"5\n")
        self.assertEqual(rows[-1]["status"],"ok")
        self.assertFalse(self.editor.active)

    async def test_reusing_document_id_after_stop_ignores_late_output(self):
        await self.connect()
        previous = self.editor.start(spec())
        previous.stop()
        retry = self.editor.start(spec())
        retry.receive({"type":"done","nonce":previous.nonce,"exit_code":7})
        self.assertFalse(retry.done)
        retry.stop("timeout")
        self.assertEqual((await result(retry))[-1]["status"],"timeout")

    async def test_closing_window_finishes_pending_jobs(self):
        task = await self.connect()
        first = self.editor.start(spec())
        await self.disconnect(task)
        self.assertEqual((await result(first))[-1]["status"],"unavailable")
        self.assertFalse(self.editor.active)
        self.assertIsNone(self.editor.queue)

    async def test_limit_measured_in_utf8_bytes(self):
        await self.connect()
        with self.assertRaises(ValueError):
            self.editor.start(spec().model_copy(update={"stdin":"я"*65537}))
        job = self.editor.start(spec())
        job.remaining=3
        job.receive({"type":"output","nonce":job.nonce,"channel":"stdout","text":"ёж"})
        self.assertEqual((await result(job))[-1]["status"],"output_limit")

    async def test_unavailable_without_window_or_runtime(self):
        self.assertEqual((await result(self.editor.start(spec())))[0]["status"],"unavailable")
        await self.connect()
        for language in ("java","rust"):
            job = self.editor.start(spec(language=language))
            start = await asyncio.wait_for(self.socket.sent.get(), 1)
            self.assertEqual((start["type"],start["language"]), ("start",language))
            await self.socket.incoming.put({"type":"done", "id":job.key, "nonce":job.nonce, "exit_code":0})
            self.assertEqual((await result(job))[-1]["status"],"ok")
        self.assertTrue(self.socket.sent.empty())

