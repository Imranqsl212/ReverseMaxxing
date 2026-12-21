# SPDX-License-Identifier: MIT
"""ReverseMaxxing 1.5 session API adapted to the current source debugger.

One worker owns one newly launched child. Session state is temporary.
The local library retains event types, timestamps and counters only.
"""
import asyncio
import os
import sqlite3
from typing import Literal

from fastapi import HTTPException, Query
from pydantic import Field, StrictBool

from . import debug_session
from .models import Model


class Create(Model):
    binary_id: str = Field(min_length=1, max_length=64)
    environment: Literal["local"]
    consent: StrictBool


class Action(Model):
    action: Literal["launch", "step_over", "step_into", "step_out", "continue", "pause", "stop"]
    arguments: list[str] = Field(default_factory=list, max_length=64)
    pid: None = None
    consent: StrictBool = False


class Breakpoint(Model):
    location: str = Field(min_length=1, max_length=120)
    condition: Literal[""] = ""
    hardware: Literal[False] = False
    enabled: StrictBool | None = None


class ClearEvents(Model):
    through: int = Field(strict=True, ge=1, le=2**53-1)
    confirmed: StrictBool


def frame(row, index=0):
    if not row:
        return None
    return {"func":row["name"], "fullname":row["file"] or None, "line":row["line"] or None,
            "level":index, "addr":None}


class Session:
    def __init__(self, binary_id, worker, state, record):
        self.worker = worker
        self.id = state["session"]
        self.binary_id = binary_id
        self.record = record
        self.lock = asyncio.Lock()
        self.state = "loaded"
        self.pid = None
        self.points = {}
        self.details = {}
        self.last_stop = 0
        self.live = {}
        self.observer = None

    async def watch_run(self):
        # LLDB reports launch before the first source stop. Publish the state
        # change even if WebKit has suspended a background window's timers.
        try:
            while self.state == "running":
                await asyncio.sleep(0.2)
                async with self.lock:
                    if self.state == "running":
                        await self.call("status")
        except (ValueError, RuntimeError, OSError, KeyError):
            # The next explicit status request reports a closed worker.
            return
        finally:
            self.observer = None

    def info(self):
        return dict(id=self.id, binary_id=self.binary_id, pid=self.pid, state=self.state,
                    engine="LLDB", tracing=False)

    async def event(self, kind, payload):
        event = {"type":"debug","session_id":self.id,"kind":kind,"payload":payload}
        await self.record(event)
        # Match live source details with SQLite cursors. Only counters persist.
        if "sequence" in event and kind != "closed":
            self.live[event["sequence"]] = payload
            if len(self.live) > 1000:
                self.live.pop(next(iter(self.live)))

    def describe(self, location):
        point = self.details[location]
        return {"number":point["number"], "func":location, "cond":"", "addr":None,
                "enabled":point["enabled"], "hits":point["hits"]}

    def snapshot(self, current):
        stack = [frame(f, i) for i, f in enumerate(current.get("stack", []))]
        selected = current.get("frame", 0)
        return {**self.info(), "output":[current.get("output","")],
                "breakpoints":[self.describe(key) for key in self.points],
                "stack":stack, "frame":stack[selected] if selected < len(stack) else None,
                "modules":[{"name":name, "base":None} for name in current.get("modules",[])],
                "module_count":current.get("module_count",0),
                "threads":[{"id":int(t["id"]), "name":t.get("name",""), "state":current["state"],
                            "frame":frame(t.get("frame")), "selected":i==current.get("thread",0)}
                           for i,t in enumerate(current.get("threads",[]))],
                "thread_count":current.get("thread_count",0),
                "reason":current.get("reason",""),"exit_code":current.get("exit_code")}

    async def call(self, op, name="", args=(), selected=0, thread=0):
        if self.state == "closed":
            raise KeyError("Session closed")
        current = await self.worker.action(self.id, op, name, args, selected, thread)
        self.details = {p["name"]:p for p in current.get("breakpoint_details", [])}
        self.points = {n:p["number"] for n,p in self.details.items()}
        if op in ("breakpoint", "enable", "disable"):
            info = self.describe(name) if name in self.points else {"removed":True}
            await self.event("breakpoint", {**info, "count":len(self.points)})
        state = current["state"]
        self.pid = current.get("pid")
        stops = current.get("total_stops",0)
        if state != self.state or (state == "stopped" and self.last_stop != stops):
            self.state = state
            self.last_stop = stops
            stack = current.get("stack", [])
            index = current.get("frame",0)
            top = frame(stack[index],index) if 0 <= index < len(stack) else None
            await self.event(state,{"stops":stops,"frame":top,"state":state})
        if state == "running" and self.observer is None:
            self.observer = asyncio.create_task(self.watch_run())
        return current


class Manager:
    """Share a two-session limit across the 1.5 routes and the current editor."""
    def __init__(self, store, emit):
        self.store = store
        self.emit = emit
        self.lock = asyncio.Lock()
        self.sessions = {}
        self.journal = debug_session.EventJournal(store)
        self.missed_events = 0
        self.editor = None

    async def record(self, event):
        try:
            number, created = await asyncio.to_thread(self.journal.append,event)
            event.update(sequence=number,created=created)
        except sqlite3.Error:
            # A logging failure must never hide the result of Run or prevent
            # the caller from stopping its own newly launched process.
            self.missed_events += 1
        await self.emit(event)

    def get(self, key):
        if key not in self.sessions:
            raise KeyError("Session not found")
        return self.sessions[key]

    async def create(self, bid, *, editor=False):
        if os.environ.get("RMX_BROWSER_STUDIO") == "1":
            raise HTTPException(501, "LLDB requires the native macOS edition of Studio.")
        async with self.lock:
            if editor and self.editor in self.sessions:
                await self.finish(self.editor)
            if len(self.sessions) >= 2:
                raise HTTPException(409, "Закройте один из двух сеансов отладки.")
            worker = debug_session.Session()
            state = await worker.load() if bid is None else await worker.load(
                self.store.path(bid), self.store.digest(bid))
            session = Session(bid, worker, state, self.record)
            self.sessions[session.id] = session
            if editor:
                self.editor = session.id
            await session.event("loaded", session.info())
            return state if editor else session.info()

    async def finish(self, key):
        session = self.get(key)
        async with session.lock:
            task = session.observer
            if task is not None:
                # The worker is idle while this lock is held.
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            await session.worker.close()
            self.sessions.pop(key, None)
            session.state = "closed"
            if self.editor == key:
                self.editor = None
            session.live.clear()
            await session.event("closed", {})
        return {"state":"closed"}

    async def close(self):
        await asyncio.gather(*(self.finish(s) for s in list(self.sessions)), return_exceptions=True)

    async def action(self, key, op, name="", args=(), selected=0, thread=0):
        if op == "close":
            return await self.finish(key)
        session = self.get(key)
        async with session.lock:
            return await session.call(op, name, args, selected, thread)

    def mount(self, router):
        root = "/debug/sessions"
        base = root + "/{session_id}"

        @router.get("/debug/events")
        def event_page(before: int = Query(0, ge=0, le=2**53-1),
                       limit: int = Query(50, ge=1, le=200)):
            return {**self.journal.page(before, limit), "missed":self.missed_events}

        @router.post("/debug/events/clear")
        async def clear_events(spec: ClearEvents):
            if not spec.confirmed:
                raise ValueError("Подтвердите очистку журнала отладки.")
            result = await asyncio.to_thread(self.journal.clear, spec.through)
            for session in list(self.sessions.values()):
                session.live = {k:v for k,v in session.live.items() if k > spec.through}
            return result

        @router.post(root)
        async def debug_create(request: Create):
            if not request.consent:
                raise ValueError("Подтвердите загрузку локального файла.")
            return await self.create(request.binary_id)

        @router.get(root)
        async def debug_sessions():
            return [session.info() for session in self.sessions.values()]

        @router.get(base)
        async def debug_snapshot(session_id: str):
            session = self.get(session_id)
            async with session.lock:
                return session.snapshot(await session.call("status"))

        @router.post(base + "/action")
        async def debug_action(session_id: str, request: Action):
            if request.action == "launch" and not request.consent:
                raise ValueError("Подтвердите запуск своей программы.")
            op = {"launch":"run","step_over":"next","step_into":"into","step_out":"out"}.get(
                request.action, request.action)
            session = self.get(session_id)
            async with session.lock:
                await session.call(op, args=request.arguments)
                return session.info()

        @router.post(base + "/breakpoints")
        async def debug_breakpoint(session_id: str, request: Breakpoint):
            session = self.get(session_id)
            name = request.location.strip()
            async with session.lock:
                if name not in session.points:
                    await session.call("breakpoint", name)
                if request.enabled is not None and request.enabled != session.details[name]["enabled"]:
                    await session.call("enable" if request.enabled else "disable",name)
                return session.describe(name)

        @router.post(base + "/breakpoints/{number}/remove")
        async def debug_remove_breakpoint(session_id: str, number: int):
            session = self.get(session_id)
            async with session.lock:
                name = next((n for n, i in session.points.items() if i == number), None)
                if name is None:
                    raise ValueError("Точка останова не найдена.")
                await session.call("breakpoint", name)
                return {"removed":True}

        @router.get(base + "/events")
        async def debug_events(session_id: str, after: int = Query(0, ge=0, le=2**53-1),
                               limit: int = Query(200, ge=1, le=1000)):
            rows = await asyncio.to_thread(self.journal.session_events, session_id, after, limit)
            session = self.sessions.get(session_id)
            if session is not None:
                async with session.lock:
                    for row in rows:
                        row["payload"] = session.live.get(row["sequence"], row["payload"])
            return rows

        @router.post(base + "/close")
        async def debug_close(session_id: str):
            await self.finish(session_id)
            return {"closed":True}

