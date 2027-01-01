# SPDX-License-Identifier: MIT
"""Build the Studio service and web resources in a new directory."""
import argparse
import json
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "port/independent"))
import stage


def build(dependencies, output):
    dependencies, output = dependencies.resolve(strict=True), output.absolute()
    if output.exists() or output.is_symlink():
        raise FileExistsError("Choose a new output directory.")
    lock = json.loads((ROOT / "port/package-lock.json").read_text(encoding="utf-8"))["packages"]
    for name in ("react", "react-dom", "scheduler", "esbuild"):
        actual = json.loads((dependencies / "node_modules" / name / "package.json").read_text(encoding="utf-8"))
        if actual["version"] != lock["node_modules/" + name]["version"]:
            raise ValueError("Dependency version differs from the lockfile: " + name)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="rmx24-stage-", dir=output.parent) as tmp:
        dest = Path(tmp) / "resources"
        dest.mkdir()
        stage.service(dest)
        stage.web(dest, build=dependencies)
        for name in ("LICENSE", "NOTICE.md", "PRIVACY.md"):
            shutil.copyfile(ROOT / name, dest / name)
        if output.exists() or output.is_symlink():
            raise FileExistsError("The output directory already exists.")
        dest.rename(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dependencies", type=Path, default=ROOT / "port")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(build(args.dependencies, args.output))
