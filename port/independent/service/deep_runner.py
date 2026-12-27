# SPDX-License-Identifier: MIT
"""Serialized, interruptible background service for durable local workspaces."""
from __future__ import annotations

import asyncio
from contextlib import suppress
import sqlite3
import threading
from time import monotonic

from . import deep_catalog, deep_graph, deep_groups, deep_inputs, engine
from .deep_store import SnapshotChanged, member


class Runner:
    """Only the engine coroutine is cancelled. SQL work always exits at a transaction boundary."""

    def __init__(self, store, backend=engine):
        self.store = store
        self.backend = backend
        self.active = None
        self.worker = None
        self.request = None
        self.rendering = None
        self.stopping = threading.Event()
        self.closing = False
        self.generation = 0
        self.actions = asyncio.Lock()

    def _halt(self):
        self.stopping.set()
        if self.request and not self.request.done():
            self.request.cancel()

    async def control(self, pid, action):
        async with self.actions:
            if self.closing:
                raise ValueError("Studio is closing.")
            await asyncio.to_thread(self.store.transition, pid, action)
            if self.rendering and not self.rendering.done() and action in ("start", "resume", "cancel"):
                self.rendering.cancel()
            if action in ("pause", "cancel"):
                if self.active == pid:
                    self._halt()
                return
            self.generation += 1
            if not self.worker or self.worker.done():
                self.worker = asyncio.create_task(self._drain(), name="deep-analysis")

    async def fragment(self, pid, mid, rva):
        from . import deep_fragments
        async with self.actions:
            if self.closing or any(t and not t.done() for t in (self.worker, self.rendering)):
                raise deep_fragments.Busy("The local reader is busy.")
            self.rendering = asyncio.create_task(
                deep_fragments.read(self.store, pid, mid, rva, self.backend.fragment), name="frame-preview")
        return await self.rendering

    async def close(self):
        async with self.actions:
            self.closing = True
            self._halt()
            if self.rendering and not self.rendering.done():
                self.rendering.cancel()
        if self.rendering:
            await asyncio.gather(self.rendering, return_exceptions=True)
        if self.worker:
            await self.worker
        await asyncio.to_thread(self.store.recover)

    async def _drain(self):
        # A pair can already be queued when its first project finishes. Carry
        # the JVM into that next project only. No idle grace period or second
        # JVM on a small machine. engine._start still enforces heap profiles.
        retained = False
        try:
            while not self.closing:
                version = self.generation
                queued = await asyncio.to_thread(self.store.queue)
                if not queued:
                    if retained:
                        await self._release()
                        retained = False
                    # A start can arrive while checking SQLite or closing Java.
                    if version != self.generation:
                        continue
                    return
                retained = False  # _run_one now owns release on every early exit.
                retained = await self._run_one(queued[0])
        finally:
            if retained:
                await self._release()

    async def _release(self):
        with suppress(OSError, RuntimeError):
            await self.backend.deep_close()

    async def _run_one(self, pid):
        self.active = pid
        self.stopping = threading.Event()
        finished = False
        try:
            if not self.closing and await asyncio.to_thread(self.store.begin, pid):
                finished = await self._project(pid)
        except asyncio.CancelledError:
            self._halt()
            raise
        except deep_inputs.DiskReserveError:
            await self._interrupt(pid, "paused", "Low disk space. Free space for working copies plus 8 GiB, then resume.")
        except (OSError, sqlite3.Error):
            await self._interrupt(pid, "paused", "Check storage and free space before resuming.")
        except RuntimeError:
            await self._interrupt(pid, "paused", "The local worker or storage is unavailable. Resume to retry.")
        except Exception:
            # Never echo file paths or parser-controlled text to the UI.
            await self._interrupt(pid, "error", "This task could not be completed. Previous pages were kept.")
        finally:
            self.active = None
            if not finished:
                await self._release()
        return finished

    async def _interrupt(self, pid, status, reason):
        with suppress(OSError, sqlite3.Error):
            await asyncio.to_thread(self.store.stop, pid, status, reason)

    def _catalog_job(self, pid):
        with self.store.db() as db:
            mid = deep_catalog.next_module(db, pid)
            if mid is not None:
                return dict(member(db, pid, mid))
        return None

    def _early_references(self, pid):
        from . import deep_ranges
        with self.store.db() as db:
            db.execute("BEGIN")
            pending = deep_ranges.waiting(db, pid)
        if pending:
            self.store.set_phase(pid, "ranges")
        for mid in pending:
            if self.stopping.is_set() or not deep_ranges.run(self.store, pid, mid, self.stopping.is_set):
                return False
        return True

    async def _project(self, pid):
        check = self.stopping.is_set
        await asyncio.to_thread(self.store.set_phase, pid, "inventory")
        while not check() and not self.closing:
            job = await asyncio.to_thread(self._catalog_job, pid)
            if not job:
                break
            if await asyncio.to_thread(deep_catalog.run, self.store, pid, job, check) is None:
                return
        if check() or self.closing or not await asyncio.to_thread(self._early_references, pid):
            return
        current = phase = None
        while not check() and not self.closing:
            job = await asyncio.to_thread(self.store.next_job, pid, current)
            if not job or check() or self.closing:
                return
            action = job["action"]
            if action != phase:
                await asyncio.to_thread(self.store.set_phase, pid, action)
                phase = action
            if action == "finish":
                return await asyncio.to_thread(self.store.finish, pid)
            if action == "link":
                await asyncio.to_thread(deep_graph.link_page, self.store, pid, job["cursor"])
            elif action == "groups":
                await asyncio.to_thread(deep_groups.build, self.store, pid, check)
            else:
                await asyncio.to_thread(deep_inputs.space, self.store.root, (3*job["size"]
                                        if current != job["mid"] else 0) + (8 << 20))
                if check() or self.closing:
                    return
                await self._page(pid, job)
                current = job["mid"]
            # Permit other API handlers to run between short pages.
            await asyncio.sleep(0)

    async def _page(self, pid, job):
        started = monotonic()
        action = job["action"]
        params = {"compact": job["profile"] == self.store.compact_profile}
        if action in ("functions", "edges"):
            params.update(cursor=job["cursor"], limit=768)
        elif action == "bodies":
            params.update(rvas=job["rvas"])
        try:
            path = self.store.blob(job)
            self.request = asyncio.create_task(self.backend.deep(path, job["sha256"], action, **params))
            report = await self.request
            if not self.stopping.is_set():
                await asyncio.to_thread(self.store.commit_page, pid, job, report, (monotonic()-started)*1000)
            return
        except asyncio.CancelledError:
            if self.stopping.is_set():
                return
            raise
        except (TimeoutError, asyncio.TimeoutError):
            reason = "The engine timed out. This page is still pending."
        except SnapshotChanged:
            reason = "Analysis changed after reopening. The original snapshot was preserved."
        except (ValueError, KeyError, TypeError, sqlite3.IntegrityError):
            reason = "The module or page did not match the stored analysis. Earlier observations were kept."
        except FileNotFoundError:
            reason = "The local copy is missing. No original file was opened."
        except deep_inputs.DiskReserveError:
            # Let _drain pause the project without recording a failed module.
            raise
        except RuntimeError as exc:
            reason = "The engine stopped while processing this module. Resume to retry."
            if "timeout" in str(exc).lower() or "timed out" in str(exc).lower():
                reason = "The engine timed out. This page is still pending."
        finally:
            self.request = None
        await asyncio.to_thread(self.store.failure, pid, job, (monotonic()-started)*1000, reason)
