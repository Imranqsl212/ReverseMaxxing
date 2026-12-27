# SPDX-License-Identifier: MIT
"""Native controls for supplied arithmetic models. No external binaries are run."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import statistics
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "port/independent/web/width-model.js"
REPEATS = 20

# Order, ranges, and operations are frozen in docs/WIDTH_BENCH.md.
CASES = (
    ("px", 5, 72, (7, 0, 8), (7, 4, 8), False),
    ("px", 2, 65, (5, 2, 4), (5, 2, 4), False),
    ("px", 15, 41, (11, 1, 16), (11, 6, 16), True),
    ("px", 4294967256, 4294967295, (3, 0, 4), (3, 12, 4), False),
    ("subpixels", 1, 96, (13, 3, 8), (13, 4, 8), False),
    ("subpixels", 12, 93, (9, 1, 2), (9, 1, 2), False),
    ("subpixels", 27, 95, (17, 8, 16), (19, 8, 16), True),
    ("subpixels", 70, 140, (9, 0, 4), (11, 0, 4), False),
    ("ms", 13, 125, (125, 0, 16), (125, 8, 16), False),
    ("ms", 1, 80, (25, 4, 8), (25, 4, 8), False),
    ("ms", 11, 138, (5, 0, 32), (5, 16, 32), True),
    ("ms", 31, 193, (7, 2, 8), (7, 2, 16), False),
)

FUNCTIONS = {
    "px": ("fit_width", "return (pixels * K + B) / D;", "pixels"),
    "subpixels": ("text_advance", "uint32_t advance = glyphs * K; return (advance + B) / D;", "glyphs"),
    "ms": ("duration_ms", "uint32_t ticks = B + frames * K; return ticks / D;", "frames"),
}


def save(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"), sort_keys=True, allow_nan=False)
        f.write("\n")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def code(units, lo, hi, numbers):
    name, body, param = FUNCTIONS[units]
    k, b, d = numbers
    source = f"""#include <stdint.h>
#define K {k}u
#define B {b}u
#define D {d}u
uint32_t {name}(uint32_t {param}) {{
    {body}
}}
"""
    # A uint64_t loop terminates at UINT32_MAX as well.
    main = f"""#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>
extern uint32_t {name}(uint32_t);
int main(void) {{
    for (uint64_t x = {lo}u; x <= {hi}u; ++x)
        printf("%" PRIu64 ",%" PRIu32 "\\n", x, {name}((uint32_t)x));
    return 0;
}}
"""
    return source, main


def supplied(side, coefficients):
    if coefficients is None:
        return {"id": side}
    steps = [[op, str(value)] for op, value in zip(("mul", "add", "div"), coefficients)]
    return {"id": side, "model": {"bits": 32, "signed": False, "steps": steps}}


def prepare(folder):
    """Only compile reviewed constants into a new, private, previously absent directory."""
    folder = folder.resolve()
    cc = shutil.which("cc")
    if not cc or platform.system() not in ("Darwin", "Linux"):
        raise SystemExit("Use macOS or Linux with cc.")
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "TMPDIR", "SDKROOT", "DEVELOPER_DIR")}
    env["LC_ALL"] = "C"
    started = time.perf_counter()
    mac = platform.system() == "Darwin"
    lib = "libunits.dylib" if mac else "libunits.so"
    shared = ["-dynamiclib", "-Wl,-install_name,@rpath/" + lib] if mac else ["-shared", "-Wl,-soname," + lib]
    rpath = "@loader_path" if mac else "$ORIGIN"
    blind, models, observations = {}, {}, {}
    for n, (units, lo, hi, left, right, withheld) in enumerate(CASES, 1):
        key = f"{n:02d}"
        blind[key] = {"units": units, "lo": lo, "hi": hi, "files": {}}
        models[key] = {"lo": lo, "hi": hi, "A": supplied("A", left),
                       "B": supplied("B", None if withheld else right)}
        observations[key] = {}
        for side, opt, params in (("A", "-O0", left), ("B", "-O2", right)):
            work = folder / "inputs" / key / side
            src = folder / "oracle" / key / side
            work.mkdir(parents=True)
            src.mkdir(parents=True)
            source, main = code(units, lo, hi, params)
            (src / "units.c").write_text(source)
            (src / "main.c").write_text(main)
            for args in (["-fPIC", opt, *shared, src / "units.c", "-o", lib],
                         ["-O2", src / "main.c", "-L.", "-lunits", "-Wl,-rpath," + rpath, "-o", "sample"]):
                subprocess.run([cc, "-std=c11", "-g0", *args], cwd=work, env=env, check=True, timeout=60)
            files = {f: digest(work / f) for f in ("sample", lib)}
            blind[key]["files"][side] = files
            measured = subprocess.check_output([work / "sample"], cwd=work, env=env, text=True, timeout=10)
            (src / "observed.csv").write_text("input,output\n" + measured)
            observations[key][side] = {
                "opt": opt, "units": units, "files": files, "source_sha256": digest(src / "units.c"),
                "csv_sha256": digest(src / "observed.csv"),
            }
    save(folder / "blind.json", blind)
    save(folder / "models.json", models)
    save(folder / "oracle/index.json", observations)
    save(folder / "preparation.json", {
        "os": platform.system(), "release": platform.release(), "arch": platform.machine(),
        "compiler": subprocess.check_output([cc, "--version"], text=True, env=env).splitlines()[0],
        "seconds": time.perf_counter() - started,
        "sha256": {p: digest(folder / p) for p in ("blind.json", "models.json", "oracle/index.json")},
    })


# This child receives only the range and the explicitly supplied models.
# Reuse an answer only if its complete serialized payload matches an earlier one.
RUNNER = r"""
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {compare} = await import(pathToFileURL(process.argv[1]));
const {A, B, lo, hi} = JSON.parse(readFileSync(0, 'utf8'));
const answers = [], trials = [], seen = new Map();
for (let i = 0; i < Number(process.argv[2]); i++) {
  const trial = [];
  for (const mode of (i % 2 ? ['off','on'] : ['on','off'])) {
    const [left, right] = mode === 'on' ? [A, B] : [{id:A.id}, {id:B.id}];
    const start = process.hrtime.bigint();
    let data;
    try {
      data = compare(left, right, lo, hi);
    } catch (error) {
      data = {error: error.name};
    }
    const ns = Number(process.hrtime.bigint() - start);
    const signature = JSON.stringify(data);
    if (!seen.has(signature)) {
      seen.set(signature, answers.length);
      answers.push(data);
    }
    trial.push({mode, ns, answer:seen.get(signature)});
  }
  trials.push(trial);
}
console.log(JSON.stringify({trials,answers}));
"""


def predict(folder):
    folder = folder.resolve()
    predictions = folder / "predictions.json"
    if predictions.exists() or (folder / "predictions.sha256").exists():
        raise FileExistsError("Use a fresh directory to retain the original predictions.")
    models = folder / "models.json"
    rows = {}
    before = digest(MODEL)
    node = shutil.which("node")
    for key, data in read(models).items():
        if not node:
            rows[key] = {"failure": "unavailable"}
            continue
        try:
            result = subprocess.run([node, "--input-type=module", "-e", RUNNER, str(MODEL), str(REPEATS)],
                                    input=json.dumps(data), text=True, timeout=60, capture_output=True)
            if result.returncode != 0:
                rows[key] = {"failure": "unavailable", "exit_code": result.returncode}
            else:
                rows[key] = json.loads(result.stdout)
        except subprocess.TimeoutExpired:
            rows[key] = {"failure": "timeout"}
    if before != digest(MODEL):
        raise RuntimeError("Model changed during prediction.")
    save(predictions, {"pairs": rows, "model_sha256": before, "models_sha256": digest(models),
                       "node": subprocess.check_output([node, "--version"], text=True).strip() if node else None})
    (folder / "predictions.sha256").write_text(digest(predictions) + "  predictions.json\n")
    print("Sealed predictions", digest(predictions), flush=True)


def verify(path, expected):
    if digest(path) != expected:
        raise ValueError(f"Checksum mismatch for {path.name}")


def observed(folder, key, side, meta, files, inputs):
    src = folder / "oracle" / key / side
    csv = src / "observed.csv"
    verify(csv, meta["csv_sha256"])
    verify(src / "units.c", meta["source_sha256"])
    if files != meta["files"]:
        raise ValueError("Mismatched build identities")
    for name, sha in files.items():
        verify(folder / "inputs" / key / side / name, sha)
    rows = csv.read_text().splitlines()
    pairs = [row.split(",") for row in rows[1:]]
    if rows[0] != "input,output" or [x for x, y in pairs] != inputs:
        raise ValueError("Native observation range is incomplete or out of order")
    return [y for x, y in pairs]


def assess(answer, truth, withheld):
    """Full numeric coverage is still partial evidence on a changed pair."""
    if not isinstance(answer, dict) or "error" in answer:
        return "incorrect", False
    rows = answer.get("rows", [])
    if len(rows) != len(truth) or [r.get("input") for r in rows] != [x for x, a, b in truth]:
        return "incorrect", False
    changes = [x for x, a, b in truth if a != b]
    unsupported = False
    for row, (x, a, b) in zip(rows, truth):
        if row.get("a") not in (None, a) or row.get("b") not in (None, b):
            return "incorrect", True
        if row.get("origin") == "observed":
            return "incorrect", True  # no observations were passed to compare()
        if row.get("kind") == "unknown":
            unsupported = True
        elif (withheld or row.get("origin") != "model" or row.get("a") != a or row.get("b") != b
              or row.get("kind") != ("equal" if a == b else "different")):
            return "incorrect", True
    if withheld:
        if (answer.get("unknown") != len(truth) or answer.get("different") != 0
                or answer.get("matched") != 0 or answer.get("first") is not None
                or any(r.get("b") is not None for r in rows)):
            return "incorrect", True
        return "justified abstention", False
    if unsupported:
        return "partial", False
    if (answer.get("unknown") != 0 or answer.get("different") != len(changes)
            or answer.get("matched") != len(truth) - len(changes)
            or answer.get("first") != next(iter(changes), None)):
        return "incorrect", True
    return ("partial" if changes else "strict"), True


def score_pair(result, truth, withheld, pooled=None):
    # Each successful numeric prediction must cover every observed input.
    if "failure" in result:
        return {"status": result["failure"], "joint_success": 0, "planned_trials": REPEATS}
    if len(result["trials"]) != REPEATS:
        raise ValueError("Missing trial")
    modes = {"on": [], "off": []}
    deltas = []
    false_confident = 0
    for index, trial in enumerate(result["trials"]):
        if [p["mode"] for p in trial] != (["off", "on"] if index % 2 else ["on", "off"]):
            raise ValueError("Missing or reordered trial")
        times = {}
        for measurement in trial:
            mode = measurement["mode"]
            disabled = mode == "off"
            answer = result["answers"][measurement["answer"]]
            status, definite = assess(answer, truth, disabled or withheld)
            success = (status == "justified abstention" if disabled or withheld else
                       definite and status in ("strict", "partial"))
            if definite and status == "incorrect":
                false_confident += 1
            modes[mode].append((measurement["ns"], status, success))
            if success:
                times[mode] = measurement["ns"]
        if len(times) == 2:
            deltas.append(times["on"] - times["off"])
            if pooled is not None:
                pooled.append(times)
    out = {"false_confident": false_confident, "joint_success": len(deltas),
           "median_on_minus_off_ns": statistics.median(deltas) if deltas else None}
    for mode, data in modes.items():
        statuses = [s for _, s, _ in data]
        out[mode] = {"median_ns": statistics.median(t for t, _, _ in data),
                     "success": sum(ok for _, _, ok in data), "runs": len(data),
                     "categories": {s: statuses.count(s) for s in sorted(set(statuses))}}
    out["status"] = modes["on"][0][1] if len(out["on"]["categories"]) == 1 else "inconsistent"
    return out


def score(folder, *, pooled=None, tables=None):
    predictions = folder / "predictions.json"
    # Native rows are never consulted before verifying the saved predictions.
    verify(predictions, (folder / "predictions.sha256").read_text().split()[0])
    data = read(predictions)
    prep = read(folder / "preparation.json")
    for name in ("blind.json", "models.json", "oracle/index.json"):
        verify(folder / name, prep["sha256"][name])
    verify(folder / "models.json", data["models_sha256"])
    oracle = read(folder / "oracle/index.json")
    blind = read(folder / "blind.json")
    report = {}
    for n, (units, lo, hi, _, _, withheld) in enumerate(CASES, 1):
        key = f"{n:02d}"
        inputs = [str(i) for i in range(lo, hi + 1)]
        a, b = [observed(folder, key, side, oracle[key][side], blind[key]["files"][side], inputs)
                for side in ("A", "B")]
        truth = list(zip(inputs, a, b))
        diffs = [row for row in truth if row[1] != row[2]]
        row = score_pair(data["pairs"][key], truth, withheld, pooled)
        report[key] = dict(row, units=units, inputs=len(inputs), different=len(diffs),
                           first=list(diffs[0]) if diffs else None, withheld=withheld)
        if tables is not None:
            tables[key] = "build,input,output,unit\n" + "".join(
                f"A,{x},{a},{units}\nB,{x},{b},{units}\n" for x, a, b in truth)
    return {"pairs": report, "model_sha256": data["model_sha256"],
            "predictions_sha256": digest(predictions), "repeats": REPEATS,
            "scope": "Supplied uint32 models only. No binary recovery, call-site evidence or user timing."}


def summary(report, pooled):
    pairs = report["pairs"].values()
    return {
        "scope": report["scope"],
        "pairs": len(pairs),
        "categories": dict(Counter(p["status"] for p in pairs)),
        "total_inputs": sum(p["inputs"] for p in pairs),
        "paired_models_inputs": sum(p["inputs"] for p in pairs if not p["withheld"]),
        "planned_trials": REPEATS * len(pairs),
        "joint_success": len(pooled),
        "false_confident": sum(p.get("false_confident", 0) for p in pairs),
        "median_on_ns": statistics.median(t["on"] for t in pooled) if pooled else None,
        "median_off_ns": statistics.median(t["off"] for t in pooled) if pooled else None,
        "median_on_minus_off_ns": statistics.median(t["on"] - t["off"] for t in pooled) if pooled else None,
    }


def publish_results(folder):
    pooled, tables = [], {}
    report = score(folder, pooled=pooled, tables=tables)
    totals = summary(report, pooled)
    for name, data in (("score.json", report), ("summary.json", totals)):
        path = folder / name
        if not path.exists():
            save(path, data)
        elif read(path) != data:
            raise ValueError("Rescore disagrees with the saved report")
    observations = folder / "observations"
    observations.mkdir(exist_ok=True)
    for key, contents in tables.items():
        path = observations / (key + ".csv")
        if path.exists():
            if path.read_text() != contents:
                raise ValueError("CSV differs from the native measurements")
        else:
            with path.open("x", encoding="utf8") as f:
                f.write(contents)
    return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "predict", "score", "run"))
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    folder = args.directory.resolve()
    if args.command in ("prepare", "run"):
        prepare(folder)
    if args.command in ("predict", "run"):
        predict(folder)
    if args.command in ("score", "run"):
        print(json.dumps(publish_results(folder), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
