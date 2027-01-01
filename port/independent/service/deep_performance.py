# SPDX-License-Identifier: MIT
"""Bounded, local measurements of the Studio service and its Deep index."""
from collections import OrderedDict, deque
import os
from pathlib import Path
import shutil
import threading
import time

from .deep_store import project


def peak_memory():
    """Peak resident memory of this Python process, excluding engine children."""
    try:
        if os.name != "nt":
            import resource
            import sys
            value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            return int(value if sys.platform == "darwin" else value * 1024)
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in
                ("peak", "working", "peak_paged", "paged", "peak_nonpaged", "nonpaged",
                 "pagefile", "peak_pagefile")]

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        psapi.GetProcessMemoryInfo.argtypes = (wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD)
        psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        return int(counters.peak) if psapi.GetProcessMemoryInfo(
            kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb) else None
    except (AttributeError, ImportError, OSError, ValueError):
        return None


def _disk(root, database):
    try:
        free = shutil.disk_usage(root).free
    except OSError:
        free = None
    sizes = []
    for path in (database, Path(str(database) + "-wal"), Path(str(database) + "-shm")):
        try:
            sizes.append(path.stat().st_size)
        except FileNotFoundError:
            sizes.append(0)
        except OSError:
            return free, None
    return free, sum(sizes)


class Sampler:
    """Keep at most 120 samples for each of 16 recently viewed projects."""
    def __init__(self, clock=time.monotonic, cpu=time.process_time, memory=peak_memory):
        self.clock, self.cpu, self.memory = clock, cpu, memory
        self.lock = threading.Lock()
        self.history = OrderedDict()

    def clear(self):
        with self.lock:
            self.history.clear()

    def sample(self, db, pid, root, database):
        project(db, pid)
        counts = db.execute("""SELECT count(*),coalesce(sum(s.reused),0),coalesce(sum(m.size),0),
            coalesce(sum(m.successful+m.partial+m.errors+m.skipped),0)
            FROM members s JOIN modules m USING(mid) WHERE s.pid=?""", (pid,)).fetchone()
        free, index = _disk(root, database)
        memory = self.memory()
        with self.lock:
            now, cpu = self.clock(), self.cpu()
            rows = self.history.pop(pid, deque(maxlen=120))
            previous = rows[-1] if rows else None
            last = db.execute("SELECT coalesce(max(jid),0) FROM jobs WHERE pid=?", (pid,)).fetchone()[0]
            # Job records are append-only. Only aggregate the newly committed tail.
            start, count, duration = (previous[3] if previous and previous[3][0] <= last else (0, 0, 0))
            if last != start:
                extra = db.execute("""SELECT count(*),coalesce(sum(duration),0) FROM jobs
                    WHERE pid=? AND jid>?""", (pid, start)).fetchone()
                count, duration = count + extra[0], duration + extra[1]
            percent = (100 * (cpu - previous[1]) / (now - previous[0])
                       if previous and now > previous[0] and cpu >= previous[1] else None)
            row = dict(time=round(now, 3), cpu_percent=round(percent, 2) if percent is not None else None,
                       peak_memory_bytes=memory, disk_free_bytes=free, index_bytes=index,
                       modules=counts[0], reused_modules=counts[1], logical_module_bytes=counts[2],
                       reuse_percent=round(100 * counts[1] / counts[0], 2) if counts[0] else None,
                       processed_bodies=counts[3], recorded_jobs=count, recorded_job_ms=round(duration, 3))
            rows.append((now, cpu, row, (last, count, duration)))
            self.history[pid] = rows
            if len(self.history) > 16:
                self.history.popitem(last=False)
            return dict(version=1, scope="studio-python-process", current=row,
                        history=[entry[2] for entry in rows])
