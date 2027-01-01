# SPDX-License-Identifier: MIT
"""Measure identical local Deep status, page and substring queries on synthetic data."""
import argparse
import json
import math
import os
from pathlib import Path
import platform
import sqlite3
import statistics
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]


def peak_rss():
    if sys.platform != "win32":
        import resource
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return rss if sys.platform == "darwin" else rss * 1024
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in ("PeakWorkingSetSize", "WorkingSetSize",
            "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
            "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]

    kernel, psapi = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("psapi", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    psapi.GetProcessMemoryInfo.argtypes = (wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD)
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    if not psapi.GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        raise ctypes.WinError(ctypes.get_last_error())
    return counters.PeakWorkingSetSize


def run(source, modules, per_module, repeats):
    if not 1 <= modules <= 10000 or not 1 <= per_module <= 10000 or modules*per_module > 1000000:
        raise ValueError("Use at most 1,000,000 functions and 10,000 modules.")
    if not 3 <= repeats <= 100:
        raise ValueError("Use 3 to 100 repetitions.")
    sys.path.insert(0, str(source / "port/independent"))
    from service.deep_store import DeepStore
    from service import deep_views

    with tempfile.TemporaryDirectory(prefix="rmx24-bench-") as folder:
        started = time.perf_counter()
        store = DeepStore(folder, "synthetic-benchmark")
        pid = "a"*32
        with store.db(True) as db:
            db.execute("""INSERT INTO projects(id,name,profile,created,updated,status,phase,bytes,files,ready)
                VALUES(?,?,?,0,0,'paused','bodies',0,1,1)""", (pid, "Synthetic", store.profile))
            for i in range(modules):
                mid = f"{i:064x}"
                db.execute("""INSERT INTO modules(mid,sha256,size,format,architecture,profile,stage,known)
                    VALUES(?,?,1,'ELF','arm64',?,'bodies',?)""", (mid, mid, store.profile, per_module))
                db.execute("INSERT INTO members(pid,mid,name,rank,reused) VALUES(?,?,?,?,0)",
                           (pid, mid, f"module{i}", i))
                db.executemany("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,exported,thunk,entry)
                    VALUES(?,?,?,?,4,'','',0,0,0)""",
                    ((mid, hex(j*4), hex(0x1000+j*4), f"draw_{i}_{j}") for j in range(per_module)))
        build_ms = (time.perf_counter()-started)*1000
        query = f"draw_{modules//2}_{per_module-1}"
        tasks = {"status": lambda db: deep_views.status(db, pid),
                 "first_page": lambda db: deep_views.functions(db, pid, limit=60),
                 "search": lambda db: deep_views.functions(db, pid, q=query, limit=60)}
        results = {}
        for name, task in tasks.items():
            times, cpu = [], []
            for _ in range(repeats):
                start, cpu_start = time.perf_counter(), time.process_time()
                with store.db() as db:
                    db.execute("BEGIN")
                    task(db)
                times.append((time.perf_counter()-start)*1000)
                cpu.append((time.process_time()-cpu_start)*1000)
            ordered = sorted(times)
            results[name] = dict(first_ms=round(times[0], 3), median_ms=round(statistics.median(times), 3),
                p95_ms=round(ordered[math.ceil(.95*len(ordered))-1], 3),
                min_ms=round(min(times), 3), max_ms=round(max(times), 3),
                median_cpu_ms=round(statistics.median(cpu), 3))
        return dict(scope="Synthetic SQLite queries; first connection is not an OS-cold cache. No Ghidra or UI.",
            platform=platform.platform(), machine=platform.machine(), python=platform.python_version(),
            sqlite=sqlite3.sqlite_version, logical_cpus=os.cpu_count(), modules=modules,
            functions=modules*per_module, repeats=repeats,
            build_ms=round(build_ms, 3), database_bytes=store.database.stat().st_size,
            peak_rss_bytes=peak_rss(), results=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT)
    parser.add_argument("--modules", type=int, default=100)
    parser.add_argument("--per-module", type=int, default=500)
    parser.add_argument("--repeats", type=int, default=9)
    args = parser.parse_args()
    print(json.dumps(run(args.source.resolve(), args.modules, args.per_module, args.repeats), indent=2))
