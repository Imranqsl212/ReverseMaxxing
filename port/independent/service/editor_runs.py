# SPDX-License-Identifier: MIT
"""1.5 script editor protocol backed by Studio's local, disposable workers.

The host never invokes a shell, writes code to disk or interprets it. A dedicated
connection keeps editor input and output separate from public job notifications.
"""
import asyncio
import json
import secrets
import time
from typing import Literal

from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import Field

from .models import Model

LANGUAGES = {"python":"py", "javascript":"js", "lua":"lua", "c":"c", "cpp":"cpp", "java":"java", "rust":"rust"}
MAX_TEXT = 131072
MAX_OUTPUT = 524288
TIMEOUT = 30


class ScriptRequest(Model):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    language: Literal["python","javascript","lua","c","cpp","rust","java"]
    source: str = Field(min_length=1, max_length=MAX_TEXT)
    stdin: str = Field(default="", max_length=MAX_TEXT)


class Run:
    """Keep the original wake/batch/done protocol, including cancellation on disconnect."""
    def __init__(self, owner, key):
        self.owner = owner
        self.key = key
        self.nonce = secrets.token_hex(12)
        self.start = time.monotonic()
        self.wake = asyncio.Event()
        self.events = []
        self.phase = None
        self.remaining = MAX_OUTPUT
        self.done = False
        self.timer = asyncio.get_running_loop().call_later(TIMEOUT, self.stop, "timeout")

    def emit(self, item):
        self.events.append(item)
        self.wake.set()

    def finish(self, status, message="", code=None):
        if self.done:
            return
        self.done = True
        self.timer.cancel()
        self.owner.active.pop(self.key, None)
        self.emit({"type":"done","phase":self.phase,"status":status,"message":message,
                   "exit_code":code,"elapsed_ms":round((time.monotonic()-self.start)*1000)})

    def stop(self, status="stopped"):
        if self.done:
            return
        self.owner.enqueue({"type":"cancel","id":self.key,"nonce":self.nonce})
        self.finish(status, {"stopped":"Stopped by user.", "timeout":"Stopped after 30 seconds.",
                             "output_limit":"Output limit reached."}[status])

    def receive(self, item):
        if self.done or item.get("nonce") != self.nonce:
            return
        kind = item.get("type")
        if kind == "stage" and item.get("phase")=="run" and self.phase=="compile":
            self.phase = "run"
            self.emit({"type":"stage","phase":"run"})
        elif kind == "output" and item.get("channel") in ("stdout","stderr"):
            text = item.get("text")
            if not isinstance(text,str) or not text:
                return
            size = len(text.encode("utf-8", "replace"))
            if size > self.remaining or len(self.events) >= 4096:
                self.stop("output_limit")
                return
            self.remaining -= size
            self.emit({"type":"output","channel":item["channel"],"text":text})
        elif kind == "done" and type(item.get("exit_code")) is int:
            code = item["exit_code"]
            self.finish("ok" if code==0 else "error", "" if code==0 else
                        ("Compilation failed." if self.phase=="compile" else "Program exited with an error."), code)

    async def stream(self):
        try:
            while True:
                await self.wake.wait()
                self.wake.clear()
                current,self.events = self.events,[]
                yield "".join(json.dumps(item)+"\n" for item in current).encode()
                if current[-1]["type"]=="done":
                    return
        finally:
            self.stop()


class Editor:
    def __init__(self):
        self.active = {}
        self.queue = None

    def enqueue(self, item):
        if self.queue is None or self.queue.full():
            return False
        self.queue.put_nowait(item)
        return True

    def start(self, request):
        if request.id in self.active or len(self.active)>=2:
            raise HTTPException(409, "This id is active or both editor slots are busy.")
        if (not request.source.strip() or "\x00" in request.source or
            any(len(value.encode("utf-8"))>MAX_TEXT for value in (request.source,request.stdin))):
            raise ValueError("Use nonempty text with up to 128 KiB each for source and stdin.")
        job = self.active[request.id] = Run(self,request.id)
        if request.language not in LANGUAGES:
            job.finish("unavailable","This editor language supports editing and export only.")
        elif not self.enqueue({"type":"start","id":job.key,"nonce":job.nonce,
                               "language":LANGUAGES[request.language],
                               "source":request.source,"stdin":request.stdin}):
            job.finish("unavailable","Open the Studio editor window to run an example.")
        else:
            job.phase = "compile" if request.language in ("c","cpp") else "run"
            job.emit({"type":"stage","phase":job.phase})
        return job

    async def worker(self, socket, origins, token):
        host = "http://" + socket.headers.get("host","")
        if not token or host not in origins or socket.headers.get("origin") != host:
            await socket.close(code=1008)
            return
        await socket.accept()
        try:
            hello = await asyncio.wait_for(socket.receive_json(),3)
            if (not isinstance(hello,dict) or
                not secrets.compare_digest(str(hello.get("token","")).encode(),token.encode())):
                await socket.close(code=1008)
                return
            if self.queue is not None:
                await socket.close(code=1013)
                return
            queue = self.queue = asyncio.Queue(6)
            incoming = asyncio.create_task(socket.receive_json())
            outgoing = asyncio.create_task(queue.get())
            try:
                await socket.send_json({"type":"ready"})
                while True:
                    ready,_ = await asyncio.wait((incoming,outgoing),return_when=asyncio.FIRST_COMPLETED)
                    if incoming in ready:
                        item = incoming.result()
                        if isinstance(item,dict) and isinstance(item.get("id"),str):
                            job = self.active.get(item["id"])
                            if job:
                                job.receive(item)
                        incoming = asyncio.create_task(socket.receive_json())
                    if outgoing in ready:
                        item = outgoing.result()
                        outgoing = asyncio.create_task(queue.get())
                        if item["type"]=="start":
                            job = self.active.get(item["id"])
                            if not job or job.nonce!=item["nonce"]:
                                continue
                        await socket.send_json(item)
                        del item
            finally:
                self.queue = None
                incoming.cancel()
                outgoing.cancel()
                for job in list(self.active.values()):
                    job.finish("unavailable","The editor window disconnected.")
                await asyncio.gather(incoming,outgoing,return_exceptions=True)
        except (WebSocketDisconnect,TimeoutError,ValueError,TypeError,KeyError,RuntimeError):
            return

    def mount(self, app, api, origins, token):
        @app.websocket("/api/editor/worker")
        async def worker(socket: WebSocket):
            await self.worker(socket,origins,token)

        @api.post("/solver/run")
        async def run(request: ScriptRequest):
            job = self.start(request)
            return StreamingResponse(job.stream(),media_type="application/x-ndjson",
                                     headers={"Cache-Control":"no-store"})

        @api.post("/solver/{job_id}/stop")
        async def stop(job_id: str):
            job = self.active.get(job_id)
            if job:
                job.stop()
            return {"stopped":bool(job)}
