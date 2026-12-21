# SPDX-License-Identifier: MIT
"""One ephemeral LLDB session per window, restricted to a newly spawned child."""
import asyncio
import contextlib
import hashlib
import json
import math
from pathlib import Path
import re
import secrets
import shutil
import struct
import sys
import tempfile
import time

RES = Path(__file__).resolve().parents[1]
EXAMPLE = RES / "examples/add35-arm64"
WORKER = Path(__file__).resolve().with_name("lesson_worker.py")
OPERATIONS = frozenset(("run", "pause", "stop", "next", "into", "out", "continue",
                        "breakpoint", "enable", "disable", "frame", "thread", "status", "close"))
FUNCTION = re.compile(r"[a-zA-Z_][a-zA-Z_0-9]*(?:::[a-zA-Z_][a-zA-Z_0-9]*)*")
LOCATION = re.compile(r"(\w[\w. -]{0,110}):([1-9][0-9]{0,6})")


class EventJournal:
    """Library-local 1.5 cursors. Never copy the full live debugger snapshot."""

    kinds = frozenset(("loaded", "running", "stopped", "exited", "closed", "breakpoint"))

    def __init__(self, store):
        self.store = store
        with self.store.db() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS debug_events (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL, kind TEXT NOT NULL,
                payload TEXT NOT NULL, created REAL NOT NULL)""")
            db.execute("""CREATE INDEX IF NOT EXISTS debug_session_events
                          ON debug_events(session_id, sequence)""")

    @staticmethod
    def counters(payload):
        if not isinstance(payload, dict):
            return {}
        return {key: payload[key] for key in ("count", "stops")
                if type(payload.get(key)) is int and 0 <= payload[key] < 2**53}

    def append(self, event):
        kind = event["kind"]
        key = event["session_id"]
        if kind not in self.kinds or not re.fullmatch("[0-9a-f]{32}", key):
            raise ValueError("Неизвестное событие отладки.")
        payload = json.dumps(self.counters(event.get("payload")))
        with self.store.db() as db:
            # A busy library must not delay Pause or Stop for a long write.
            db.execute("PRAGMA busy_timeout=750")
            created = time.time()
            cursor = db.execute("INSERT INTO debug_events(session_id,kind,payload,created) VALUES(?,?,?,?)",
                                (key, kind, payload, created))
            return cursor.lastrowid, created

    def _rows(self, query, args):
        # Earlier releases could store full frame details. Only read small
        # payloads and pass their allowlisted counters through the API.
        with self.store.db() as db:
            raw = db.execute("""SELECT sequence,session_id,kind,created,
                                CASE WHEN length(payload)<=512 THEN payload END
                                FROM debug_events """ + query, args).fetchall()
        result = []
        for sequence, key, kind, created, data in raw:
            try:
                payload = self.counters(json.loads(data)) if data else {}
            except (TypeError, ValueError):
                payload = {}
            result.append({
                "sequence": sequence,
                "session_id": key if isinstance(key, str) and re.fullmatch("[0-9a-f]{32}", key) else None,
                "kind": kind if kind in self.kinds else "other",
                "created": created if isinstance(created, (int, float)) and math.isfinite(created) else None,
                "payload": payload,
            })
        return result

    def session_events(self, key, after, limit):
        return self._rows("WHERE session_id=? AND sequence>? ORDER BY sequence LIMIT ?", (key, after, limit))

    def page(self, before, limit):
        if before:
            rows = self._rows("WHERE sequence<? ORDER BY sequence DESC LIMIT ?", (before, limit + 1))
        else:
            rows = self._rows("ORDER BY sequence DESC LIMIT ?", (limit + 1,))
        return {"entries": rows[:limit], "next": rows[limit-1]["sequence"] if len(rows) > limit else None}

    def clear(self, through):
        with self.store.db() as db:
            # Keep any events recorded while the user considered the dialog.
            removed = db.execute("DELETE FROM debug_events WHERE sequence<=?", (through,)).rowcount
        return {"removed": removed}


def validate_action(op, name="", args=(), frame=0, thread=0):
    """Only a function name or a short source basename and line can reach LLDB."""
    if not isinstance(op, str) or op not in OPERATIONS:
        raise ValueError("Неизвестное действие.")
    point = op in ("breakpoint", "enable", "disable")
    if not isinstance(name, str) or len(name) > 120 or (not point and name):
        raise ValueError("Неожиданное имя точки останова.")
    if point and not (FUNCTION.fullmatch(name) or LOCATION.fullmatch(name)):
        raise ValueError("Укажите функцию или файл и строку, например demo.c:5.")
    if type(frame) is not int or not 0 <= frame < 36 or (op != "frame" and frame):
        raise ValueError("Проверьте номер кадра.")
    if type(thread) is not int or not 0 <= thread < 80 or (op != "thread" and thread):
        raise ValueError("Проверьте номер потока.")
    if (not isinstance(args, (list, tuple)) or len(args) > 64 or (op != "run" and args)
            or any(not isinstance(s, str) or "\x00" in s or len(s) > 4096 for s in args)):
        raise ValueError("Проверьте аргументы запуска.")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def stage_program(path, sha256, folder):
    program = folder / "program"
    shutil.copyfile(path, program)
    if digest(program) != sha256:
        raise ValueError("Контрольная сумма файла изменилась.")
    with program.open("rb") as source:
        header = source.read(32)
    if len(header) < 32 or header[:4] != b"\xcf\xfa\xed\xfe" or struct.unpack_from("<I", header, 12)[0] != 2:
        raise ValueError("Выберите исполняемый 64-битный Mach-O или откройте Mac demo.")
    if struct.unpack_from("<I", header, 4)[0] not in (0x100000C, 0x1000007):
        raise ValueError("LLDB поддерживает ARM64 и x86-64.")
    program.chmod(0o700)
    demo = EXAMPLE.exists() and sha256 == digest(EXAMPLE)
    if demo:
        symbols = Path(str(EXAMPLE) + ".dSYM")
        if symbols.is_dir():
            shutil.copytree(symbols, folder / "program.dSYM")
            obj = folder / "program.dSYM/Contents/Resources/DWARF"
            (obj / EXAMPLE.name).rename(obj / "program")
    return (EXAMPLE.parent / "demo.c").read_text() if demo else ""


class Session:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.proc = self.folder = self.key = self.expected = None

    async def load(self, path=None, sha256=None):
        async with self.lock:
            await self._close()
            # An application library can be in Documents or on a synced volume.
            # A private, local working directory does not depend on that volume.
            root = "/private/tmp" if sys.platform == "darwin" else None
            self.folder = tempfile.TemporaryDirectory(prefix="studio-lldb-", dir=root)
            folder = Path(self.folder.name)
            try:
                self.expected = sha256 or digest(EXAMPLE)
                source = await asyncio.to_thread(stage_program, path or EXAMPLE,
                                                 self.expected, folder)
                self.proc = await asyncio.create_subprocess_exec(
                    "/usr/bin/xcrun", "python3", "-IBS", str(WORKER),
                    cwd=folder, env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8",
                                     "TMPDIR": str(folder), "HOME": str(folder)},
                    stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL, limit=3 << 20, start_new_session=True)
                self.key = secrets.token_hex(16)
                state = await self._call("status")
                return {**state, "session": self.key, "source": source}
            except BaseException:
                await self._close()
                raise

    async def _call(self, op, name="", args=(), frame=0, thread=0):
        try:
            line = json.dumps(dict(op=op, name=name, args=args, frame=frame, thread=thread)) + "\n"
            self.proc.stdin.write(line.encode())
            await asyncio.wait_for(self.proc.stdin.drain(), 14)
            response = await asyncio.wait_for(self.proc.stdout.readline(), 14)
            result = json.loads(response)
        except asyncio.CancelledError:
            # No later request should receive an interrupted request's reply.
            await self._close()
            raise
        except (ValueError, OSError, TimeoutError):
            await self._close()
            raise RuntimeError("LLDB не отвечает. Проверьте установку Apple Command Line Tools.") from None
        if "error" in result:
            raise ValueError(result["error"])
        return result

    async def action(self, session, op, name="", args=(), frame=0, thread=0):
        async with self.lock:
            if not self.key or session != self.key:
                raise ValueError("Откройте программу для отладки заново.")
            validate_action(op, name, args, frame, thread)
            if op == "close":
                await self._close()
                return {"state": "closed"}
            if op == "run":
                program = Path(self.folder.name) / "program"
                if (program.is_symlink() or not program.is_file() or
                        await asyncio.to_thread(digest, program) != self.expected):
                    raise ValueError("Копия программы изменилась. Загрузите её заново.")
            return await self._call(op, name, args, frame, thread)

    async def _close(self):
        if self.proc:
            self.proc.stdin.close()
            try:
                await asyncio.wait_for(self.proc.wait(), 2)
            except TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    self.proc.kill()
                await self.proc.wait()
        if self.folder:
            self.folder.cleanup()
        self.proc = self.folder = self.key = self.expected = None

    async def close(self):
        async with self.lock:
            await self._close()
