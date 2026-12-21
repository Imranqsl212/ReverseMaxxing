# SPDX-License-Identifier: MIT
"""Local reproducible timings for first use and a synthetic library. No project input."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from threading import Event
import json
import sqlite3
import subprocess
import time

from check_app import start, check
from check_stability import reading

def ms(started):
    return round(1000 * (time.perf_counter() - started), 2)


def sample(pid, stop):
    seen = []
    while not stop.is_set():
        value = reading(pid)
        if value is not None:
            seen.append(value)
        stop.wait(.06)
    return max(seen, default=None)


def desktop(app, home, *, onboarding=False):
    # The panel exercise has finite timeouts and uses only synthetic data.
    # Compare the exact same "Checked home" point across host versions.
    environment = {"HOME":str(home), "CFFIXED_USER_HOME":str(home), "RMX_USER_HOME":str(home),
                   "PATH":"/usr/bin:/bin", "LANG":"en_US.UTF-8"}
    t0 = time.perf_counter()
    events = {}
    steps = ("Checked home","Checked evidence","Checked report","GUI CHECK OK") if onboarding else (
             "Checked home", "Checked menu-new", "Checked replace-done", "GUI CHECK OK")
    cmd = [app / "Contents/MacOS/ReverseMaxxing", "--self-check",
           "--check-onboarding" if onboarding else "--check-panels"]
    with ThreadPoolExecutor(2) as pool, subprocess.Popen(
            cmd, cwd=home, env=environment, text=True, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT) as proc:
        def watch():
            for line in proc.stdout:
                step = line.strip()
                if step in steps:
                    events[step] = ms(t0)
        stop = Event()
        peak = pool.submit(sample, proc.pid, stop)
        lines = pool.submit(watch)
        try:
            proc.wait(timeout=120)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=20)
            raise
        finally:
            stop.set()
        lines.result(timeout=5)
        proc.stdout.close()
        check(proc.returncode == 0 and len(events) == 4, "Incomplete isolated desktop run")
        if onboarding:
            return dict(first_home_ms=events["Checked home"], first_evidence_ms=events["Checked evidence"],
                        first_report_ms=events["Checked report"], lesson_exit_ms=events["GUI CHECK OK"],
                        lesson_peak_sample_kib=peak.result())
        return dict(home_ms=events["Checked home"], editor_ms=events["Checked menu-new"],
                    exit_ms=events["GUI CHECK OK"], app_peak_sample_kib=peak.result())


def library(app, home, total, repeats, classic):
    resources = app / "Contents/Resources"
    began = time.perf_counter()
    with start(resources, home):
        empty = ms(began)
    layout = json.dumps({"lesson":"ticket", "text":"Study notes. " * 1250}, ensure_ascii=False)
    with closing(sqlite3.connect(home / "library.sqlite3")) as db, db:
        db.executemany("INSERT INTO projects VALUES(?,?,?,?)",
                       ((f"{i:032x}",f"Учебная касса {i} — 東京",1_700_000_000+i,layout)
                        for i in range(total)))
    began = time.perf_counter()
    with start(resources, home) as client, ThreadPoolExecutor(1) as pool:
        loaded = ms(began)
        stop = Event()
        peak = pool.submit(sample, client.process_id, stop)
        spans = []
        try:
            for _ in range(repeats):
                t = time.perf_counter()
                projects = client.request("/projects" if classic else "/projects?compact=true", studio=not classic)
                spans.append(ms(t))
                check(len(projects)==total and projects[0]["id"]==f"{total-1:032x}", "Missing project")
                check(all(("layout" in p)==classic for p in projects), "Wrong list representation")
            detail = client.request("/projects/"+projects[0]["id"]+"?compact=true", studio=True)
            check(detail["layout"] == json.loads(layout), "Wrong data after opening")
            encoded_bytes = len(json.dumps(projects,ensure_ascii=False,separators=(",",":")).encode())
        finally:
            stop.set()
        return dict(empty_health_ms=empty, loaded_health_ms=loaded, first_list_ms=spans[0],
                    warm_list_median_ms=round(median(spans[1:]),2), normalized_list_bytes=encoded_bytes,
                    service_peak_sample_kib=peak.result(), list_ms=spans)


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument("app", type=Path)
    p.add_argument("--classic", action="store_true", help="Read all layouts, like earlier hosts")
    p.add_argument("--native", action="store_true", help="Also launch isolated Mac windows")
    p.add_argument("--first-use", action="store_true", help="Time the automated Pixel Lab and Markdown export in a new profile")
    p.add_argument("--trials",type=int,default=3)
    p.add_argument("--projects",type=int,default=800)
    p.add_argument("--requests",type=int,default=6)
    args = p.parse_args()
    if not (1 <= args.trials <= 20 and 2 <= args.requests <= 100 and 1 <= args.projects <= 3000):
        p.error("Use 1–20 trials, 2–100 requests and 1–3000 projects")
    app=args.app.resolve(strict=True)
    data=[]
    for n in range(args.trials):
        with TemporaryDirectory(prefix="RMX • скорость ") as scratch:
            root=Path(scratch).resolve()
            run={"trial":n+1}
            if args.native:
                run.update(desktop(app,root))
            if args.first_use:
                run.update(desktop(app,root,onboarding=True))
            run.update(library(app,root,args.projects,args.requests,args.classic))
        print("SAMPLE",json.dumps(run),flush=True)
        data.append(run)
    print("TIMING OK",json.dumps(dict(projects=args.projects,trials=args.trials,requests=args.requests,
          classic=args.classic, measurements=data)),flush=True)


if __name__ == "__main__":
    main()
