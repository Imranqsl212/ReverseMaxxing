# SPDX-License-Identifier: MIT
"""Regenerate only the public teaching packet from its separate Studio index."""
import argparse
import ast
import csv
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
PAGE = ROOT / "docs/width"


def generate(index, fixture):
    os.environ.setdefault("RMX_DATA_DIR", str(index.parent))
    sys.path.insert(0, str(ROOT / "port/independent"))
    from service.deep_integer import variants

    with sqlite3.connect(index.resolve(strict=True).as_uri() + "?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        models = {}
        for row in db.execute("SELECT id FROM projects ORDER BY created"):
            report = variants(db, row["id"])
            if len(report["variants"]) != 1:
                raise ValueError("Use a clean index with one supported computation per build.")
            variant, = report["variants"]
            key = tuple(sorted(variant["files"].items()))
            if key in models:
                raise ValueError("Repeated archive identity")
            models[key] = variant
    # Match native observations only after extraction. The public fixture
    # supplies the C text, build flags and scoring data, never the model.
    oracle = fixture / "oracle"
    metadata = json.loads((oracle / "metadata.json").read_bytes())
    c_source = next(ast.literal_eval(n.value) for n in ast.parse((PAGE / "fixture.py").read_text()).body
                    if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", None) == "body")
    data = dict(version=1, method="studio-width/1", platform=metadata["os"] + " " + metadata["arch"],
                compiler=metadata["compiler"], unit="px", variants={})
    for label in ("A", "B", "A_prime"):
        meta = metadata["variants"][label]
        files = {f.name: hashlib.sha256(f.read_bytes()).hexdigest()
                 for f in (fixture / "inputs" / label).iterdir() if f.is_file()}
        if files != meta["files"]:
            raise ValueError("The native build and the observation manifest differ.")
        variant = models.pop(tuple(sorted(files.items())))
        with (oracle / (label + ".csv")).open(newline="") as source:
            rows = [[int(r["input"]), int(r["output"])] for r in csv.DictReader(source)]
        variant.update(id=label, opt=meta["opt"], rows=rows)
        variant["evidence"]["source"] = "#define BIAS " + str(meta["bias"]) + "u\n" + c_source
        data["variants"][label] = variant
    if models:
        raise ValueError("Unexpected additional projects in the teaching index.")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="New, private output directory")
    args = parser.parse_args()
    doc = generate(args.index, args.fixture)
    args.out.mkdir(exist_ok=False, parents=True)
    raw = json.dumps(doc, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    (args.out / "width-sample.js").write_text("export const sample = " + raw + "\n")
    (args.out / "observations.js").write_text("window.RMX_WIDTH = " + raw + "\n")
    (args.out / "comparison.json").write_text(raw + "\n")
    print(hashlib.sha256(raw.encode()).hexdigest())
