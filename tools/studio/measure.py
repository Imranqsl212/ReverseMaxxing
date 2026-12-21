# SPDX-License-Identifier: MIT
"""Sample the live application process tree. Emit only aggregate RSS metrics."""
import json
import os
import subprocess
import sys
import time


def tree(root, parents):
    """Follow current parent links only. Do not keep PIDs across samples."""
    if root not in parents:
        return set()
    children = {}
    for pid, parent in parents.items():
        children.setdefault(parent, []).append(pid)
    found = set()
    pending = [root]
    while pending:
        pid = pending.pop()
        if pid not in found:
            found.add(pid)
            pending.extend(children.get(pid, ()))
    return found


def posix_rss(root, remaining):
    rows = subprocess.check_output(
        ['ps', '-axo', 'pid=,ppid=,rss='], stderr=subprocess.DEVNULL,
        timeout=min(remaining, 3))
    parents, rss = {}, {}
    for row in rows.splitlines():
        pid, parent, kib = map(int, row.split())
        parents[pid] = parent
        rss[pid] = kib
    return sum(rss[p] for p in tree(root, parents)) * 1024


def windows_reader():
    import ctypes as c
    from ctypes.wintypes import BOOL, DWORD, HANDLE, LONG, MAX_PATH, WCHAR

    class Entry(c.Structure):
        _fields_ = [('dwSize', DWORD), ('cntUsage', DWORD), ('pid', DWORD),
                    ('heap', c.c_size_t), ('module', DWORD), ('threads', DWORD),
                    ('parent', DWORD), ('priority', LONG), ('flags', DWORD),
                    ('unused', WCHAR * MAX_PATH)]

    class Counters(c.Structure):
        _fields_ = [('cb', DWORD), ('faults', DWORD), ('peak', c.c_size_t),
                    ('working', c.c_size_t), ('remaining', c.c_size_t * 6)]

    kernel = c.WinDLL('kernel32', use_last_error=True)
    psapi = c.WinDLL('psapi', use_last_error=True)
    snapshot = kernel.CreateToolhelp32Snapshot
    snapshot.argtypes, snapshot.restype = [DWORD, DWORD], HANDLE
    first, next_entry = kernel.Process32FirstW, kernel.Process32NextW
    for fn in (first, next_entry):
        fn.argtypes, fn.restype = [HANDLE, c.POINTER(Entry)], BOOL
    open_process = kernel.OpenProcess
    open_process.argtypes, open_process.restype = [DWORD, BOOL, DWORD], HANDLE
    close = kernel.CloseHandle
    close.argtypes, close.restype = [HANDLE], BOOL
    memory = psapi.GetProcessMemoryInfo
    memory.argtypes, memory.restype = [HANDLE, c.POINTER(Counters), DWORD], BOOL

    def windows_rss(root, remaining):
        handle = snapshot(0x2, 0)  # TH32CS_SNAPPROCESS
        if handle == HANDLE(-1).value:
            raise c.WinError(c.get_last_error())
        parents = {}
        try:
            row = Entry(dwSize=c.sizeof(Entry))
            ok = first(handle, c.byref(row))
            while ok:
                parents[row.pid] = row.parent
                ok = next_entry(handle, c.byref(row))
            if c.get_last_error() != 18:  # ERROR_NO_MORE_FILES
                raise c.WinError(c.get_last_error())
        finally:
            close(handle)

        total = 0
        for pid in tree(root, parents):
            # Query only the test application and its current descendants.
            handle = open_process(0x0400 | 0x0010, False, pid)
            if not handle:  # A short-lived process can disappear after the snapshot.
                continue
            try:
                counters = Counters(cb=c.sizeof(Counters))
                if memory(handle, c.byref(counters), counters.cb):
                    total += counters.working
            finally:
                close(handle)
        return total

    return windows_rss


def measure(root, read, limit=300):
    deadline = time.monotonic() + limit
    peak = samples = 0
    while (started := time.monotonic()) < deadline:
        rss = read(root, deadline - started)
        if not rss:
            break
        samples += 1
        peak = max(peak, rss)
        time.sleep(max(0, min(started + 0.30, deadline) - time.monotonic()))
    # This is a sampled sum, not unique memory. Shared pages can count twice.
    return {'peakMiB': round(peak / (1024 * 1024), 2), 'samples': samples}


if __name__ == '__main__':
    try:
        root = int(sys.argv[1])
        if root <= 0:
            raise ValueError
        result = measure(root, windows_reader() if os.name == 'nt' else posix_rss)
    except (IndexError, OSError, ValueError, subprocess.SubprocessError):
        sys.exit(1)
    print(json.dumps(result))
    sys.exit(0 if result['samples'] else 1)
