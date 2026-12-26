# SPDX-License-Identifier: MIT
"""Exercise the service on a synthetic graph. No engine, plugins or input binaries."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "port/independent"))
from service import deep_views as views
from service.deep_store import DeepStore

ENGINE = "Synthetic scale test only"
BASE = 0x4000000
PAGE = 768


def offset(i):
    return hex(16 * i)


def function(i):
    return {"rva": offset(i), "address": hex(BASE + 16 * i), "size": 12,
            "name": f"draw_{i}", "signature": f"int draw_{i}(int pixel)",
            "ranges": [[offset(i), hex(16 * i + 12)]]}


def edge(i, n):
    return {"source": offset(i), "site": hex(16 * i + 4), "target": offset((i + 1) % n),
            "kind": "direct", "origin": "synthetic ring"}


def page(items=(), more=None, **extra):
    return dict(items=list(items), next=more, partial=False, snapshot="synthetic-ring-v1",
                imagebase=hex(BASE), **extra)


def require(test, problem):
    if not test:
        raise RuntimeError(problem)


def exercise(folder, n):
    start = time.perf_counter()
    require(128 <= n <= 2_000_000, "Select 128 to 2,000,000 synthetic functions.")
    require(shutil.disk_usage(folder.parent).free > (8 << 30) + 2500 * n, "Insufficient space.")
    folder.mkdir(mode=0o700)
    log = folder / "attempts.jsonl"

    def record(step, **data):
        row = dict(step=step, ms=round(1000 * (time.perf_counter() - start), 3), **data)
        with log.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(row, sort_keys=True) + "\n")

    record("policy", scope="Synthetic service and SQLite only. No disassembly.",
           timeout="Stops and failures remain in the denominator. Only successful queries have times.",
           n=n, page=PAGE)
    home = folder / "profile"
    home.mkdir()
    store = DeepStore(home, ENGINE)
    # Only a format marker. An incompatible engine profile disallows continuation in Studio.
    marker = b"\x7fELF\x02\x01\x01" + bytes(9) + b"\x03\0\x3e\0" + bytes(44) + b"synthetic"
    pid = store.create("Synthetic ring", [dict(path="ring.test", size=len(marker))])["id"]
    store.chunk(pid, 0, 0, marker)
    store.transition(pid, "start")
    require(store.begin(pid), "Could not start the fixture.")

    def read(view, *args, **kwargs):
        with store.db() as db:
            db.execute("BEGIN")
            return view(db, pid, *args, **kwargs)

    def commit(stage, result):
        job = store.next_job(pid)
        require(job and job["action"] == stage, f"Expected {stage} job.")
        require(store.commit_page(pid, job, result, 0), "Transaction did not commit.")
        record(stage, n=len(result["items"]), cursor=job["cursor"], next=result["next"])
        return job

    mid = commit("open", page(loaded=True, executable=[["0x0", offset(n)]]))["mid"]
    split = min(n - 1, max(64, n // 2))
    urgent = min(60_000, split - 1)
    frozen = None
    for low, high in [(0, split), (split, n)]:
        for i in range(low, high, PAGE):
            end = min(i + PAGE, high)
            commit("functions", page(map(function, range(i, end)), str(end) if end < n else None))
        if high == split:
            frozen = read(views.functions, module=mid, status="pending", limit=59)
            with store.db(True) as db:
                views.select(db, pid, mid, offset(urgent))
            job = commit("bodies", page([dict(rva=offset(urgent), status="partial",
                         reason="Synthetic test", pseudocode="/* synthetic */ return pixel;")]))
            require(job["rvas"] == [offset(urgent)], "User priority did not win.")
            saved = store.next_job(pid)
            store = DeepStore(home, ENGINE)
            store.recover()
            require(store.state(pid)["status"] == "paused", "Recovery did not pause a running project.")
            require(not store.commit_page(pid, saved, page([function(split)]), 0), "Late page was saved.")
            store.transition(pid, "resume")
            require(store.begin(pid), "Could not resume.")
            require(store.next_job(pid)["cursor"] == str(split), "Cursor was lost.")
            record("recovered", cursor=split, prioritized=urgent)
    check_membership(store, pid, mid, frozen, split, record)
    for i in range(0, n, PAGE):
        end = min(i + PAGE, n)
        commit("edges", page((edge(j, n) for j in range(i, end)), str(end) if end < n else None))
    selected = sorted({0, min(10000, n - 1), min(60000, n - 1), n - 2, n - 1})
    for i in selected:
        rva = offset(i)
        with store.db(True) as db:
            views.select(db, pid, mid, rva)
            views.save_note(db, pid, mid, rva, 0, "Synthetic sample " + str(i))
        if i != urgent:
            result = dict(rva=rva, status="partial", reason="Synthetic test",
                          pseudocode=f"/* synthetic */ return draw_{(i+1) % n}(pixel);",
                          instructions=[], line_map=[])
            require(commit("bodies", page([result]))["rvas"] == [rva], "Missing user priority.")
        detail = read(views.detail, mid, rva)
        require(detail["incoming"][0]["source"]["rva"] == offset((i-1) % n), "Wrong incoming edge.")
        require(detail["outgoing"][0]["target"]["rva"] == offset((i+1) % n), "Wrong outgoing edge.")
        require(detail["body"]["pseudocode"].startswith("/* synthetic */"), "Missing sample code.")
        record("jump", position=i+1, rva=rva, incoming=offset((i-1) % n), outgoing=offset((i+1) % n))
    store.transition(pid, "pause")
    store = DeepStore(home, ENGINE)
    store.recover()
    state = read(views.status)
    require(state["selection"] == dict(module=mid, rva=offset(n - 1)), "Selection lost on restart.")
    require(state["known"] == state["links"] == n, "Missing or repeated rows.")
    require(state["successful"] == 0 and state["partial"] == len(set(selected) | {urgent}),
            "Wrong status counters.")
    require(state["covered"] == 12*n and state["unknown"] == 4*n, "Coverage mismatch.")
    for i in selected:
        note = read(views.note, mid, offset(i))
        require(note["revision"] == 1 and note["text"] == "Synthetic sample " + str(i), "Wrong note.")
    with store.db() as db:
        require(db.execute("PRAGMA integrity_check").fetchall()[0][0] == "ok", "Integrity check failed.")
        require(not db.execute("PRAGMA foreign_key_check").fetchone(), "Foreign key check failed.")
    record("pass", database_bytes=store.database.stat().st_size, selected=selected, state=state)
    print(f"{n:,} synthetic functions, {n:,} calls. Priority, recovery, membership and notes passed.")


def check_membership(store, pid, mid, first, split, record):
    dig = hashlib.sha256()
    expected = count = 0
    pages = 0
    current = first
    while True:
        require(current["total"] == split, "Later appends changed a cursor's membership.")
        pages += 1
        for row in current["items"]:
            require(row["rva"] == offset(expected) and row["module"] == mid, "Gap or duplicate.")
            dig.update((row["rva"] + "\n").encode())
            expected += 1
            count += row["status"] == "partial"
        if not current["next"]:
            break
        with store.db() as db:
            db.execute("BEGIN")
            current = views.functions(db, pid, module=mid, status="pending", cursor=current["next"], limit=200)
    require(expected == split and count == 1, "A prior task was lost or counted twice.")
    record("stable-cursor", members=expected, pending_now=split-count, pages=pages, sha256=dig.hexdigest())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path, help="New folder in an existing disposable workspace")
    cli.add_argument("--functions", type=int, default=100001)
    args = cli.parse_args()
    exercise(args.output, args.functions)
