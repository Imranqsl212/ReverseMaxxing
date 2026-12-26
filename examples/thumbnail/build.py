# SPDX-License-Identifier: MIT
"""Build and check only the bundled exercise on a native Apple silicon Mac."""

import argparse
import json
import os
import platform
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify as v


CLANG = "/usr/bin/clang"
TARGET = ["-arch", "arm64", "-mmacosx-version-min=14.0"]
FLAGS = ["-std=c11", "-Wall", "-Wextra", "-Werror", "-g0", "-fPIC", "-fno-optimize-sibling-calls"]


def new_directories(out):
    v.require(out.name not in {"", ".", ".."}, "Choose a new output name")
    parent = out.parent.resolve(strict=True)
    root = parent / out.name
    work = parent / (out.name + ".work")
    for path in (root, work):
        v.require(not path.exists() and not path.is_symlink(), "Output and .work must both be new")
    root.mkdir(mode=0o700)
    work.mkdir(mode=0o700)
    return root, work


class Build:
    """Pin each input to bytes and inode produced during this invocation."""

    def __init__(self, out):
        source = v.sources()
        v.controls()
        self.root, work = new_directories(out)
        self.workspace = "../" + work.name
        self.env = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": str(work),
                    "TMPDIR": str(work), "LC_ALL": "C", "LANG": "C"}
        self.pins = {}
        self.log = self.root / "commands.jsonl"
        v.write_new(self.log, b"")
        for name, data in source.items():
            self.put(f"source/{name}", data)
        self.put(self.obj("normal.order"), b"_thumbnail_width\n_tile_columns\n")
        self.put(self.obj("reverse.order"), b"_tile_columns\n_thumbnail_width\n")

    def obj(self, name):
        return f"{self.workspace}/{name}"

    def put(self, path, data):
        v.write_new(self.root / path, data)
        self.pins[path] = self.identity(path)

    def identity(self, path):
        file = self.root / path
        info = file.lstat()
        return info.st_dev, info.st_ino, v.digest(v.read(file))

    def check(self, inputs):
        for path in inputs:
            v.require(path in self.pins and self.identity(path) == self.pins[path],
                      f"Input changed at {Path(path).name}")

    def command(self, argv, inputs=(), output=None, transcript=None):
        self.check(inputs)
        if output:
            target = self.root / output
            target.parent.mkdir(parents=True, exist_ok=True)
            v.require(not target.exists() and not target.is_symlink(), "Target already exists")
        if argv[0] != CLANG:
            approved = {tuple(v.image_path(variant, role) for role in ("probe", "editor", "sizing")):
                        f"replay/{variant}/observed.txt" for variant in v.VARIANTS}
            v.require(tuple(argv) == tuple(inputs) and transcript and approved.get(tuple(argv)) == transcript,
                      "Unexpected runner")
        start = time.monotonic()
        result = subprocess.run(argv, cwd=self.root, env=self.env, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=60, check=False)
        elapsed = round((time.monotonic() - start) * 1000, 3)
        if transcript:
            v.write_new(self.root / transcript, result.stdout)
        record = dict(argv=[s.replace(self.workspace + "/", "$WORK/") for s in argv],
                      returncode=result.returncode, elapsed_ms=elapsed,
                      stdout_sha256=v.digest(result.stdout), stderr_sha256=v.digest(result.stderr))
        if output and result.returncode == 0:
            self.pins[output] = self.identity(output)
            record["output_sha256"] = self.pins[output][2]
        with self.log.open("a", encoding="ascii", newline="\n") as log:
            log.write(json.dumps(record, sort_keys=True) + "\n")
        self.check(inputs)
        if result.returncode:
            raise RuntimeError(result.stderr.decode("utf-8", "replace")[:2048] or
                               f"Probe returned {result.returncode}")
        return result.stdout

    def compile(self, name, variant, *options):
        source = f"source/{name}.c"
        output = self.obj(f"{variant}-{name}.o")
        level = v.VARIANTS[variant]["optimization"]
        argv = [CLANG, *TARGET, *FLAGS, f"-O{level}", *options, "-c", source, "-o", output]
        self.command(argv, [source, "source/thumbnail.h"], output)
        return output

    def link(self, variant, role, objects, *options, extra=()):
        path = v.image_path(variant, role)
        flags = [] if role == "probe" else ["-dynamiclib", f"-Wl,-install_name,@rpath/lib{role}.dylib"]
        argv = [CLANG, *TARGET, *flags, *options, *objects, "-o", path]
        self.command(argv, [*objects, *extra], path)
        v.image(v.read(self.root / path), variant, role)
        return path

    def run(self):
        version = self.command([CLANG, "--version"]).decode("utf-8").splitlines()[0]
        versions = dict(compiler=version, macos=platform.mac_ver()[0], python=platform.python_version(),
                        scripts={name: v.digest(v.read(v.HERE / name)) for name in ("build.py", "verify.py")})
        v.write_new(self.root / "versions.json", v.encoded(versions))
        probe = self.compile("probe", "A", "-DVERIFY_DYLIBS=1")
        parts = {}
        for variant, spec in v.VARIANTS.items():
            if variant == "layout":
                parts[variant] = parts["A"]
            else:
                rounding = int(spec["rounding"] == "nearest")
                size = self.compile("sizing", variant, f"-DROUND_NEAREST={rounding}")
                tiles = parts["A"][1] if variant == "B" else self.compile("tiles", variant)
                parts[variant] = (size, tiles)
            order = self.obj(spec["layout"] + ".order")
            units = parts[variant][::-1] if variant == "layout" else parts[variant]
            sizing = self.link(variant, "sizing", units, "-Xlinker", "-order_file", "-Xlinker", order,
                               extra=[order])
            if variant in ("A", "Aprime"):
                unit = self.compile("editor", variant)
                editor = self.link(variant, "editor", [unit, sizing], "-Wl,-rpath,@loader_path")
            else:
                first = v.image_path("A", "editor")
                self.check([first])
                editor = v.image_path(variant, "editor")
                self.put(editor, v.read(self.root / first))
                v.require(self.pins[first][2] == self.pins[editor][2], "Editor copy differs")
            runner = self.link(variant, "probe", [probe, editor, sizing],
                               f"-Wl,-rpath,@executable_path/../../images/{variant}")
            # Both libraries must pass static identity checks before the known probe starts.
            for role, path in (("editor", editor), ("sizing", sizing)):
                v.image(v.read(self.root / path), variant, role)
            invocation = [runner, editor, sizing]
            data = self.command(invocation, invocation, transcript=f"replay/{variant}/observed.txt")
            v.transcript(data, variant)
            print(f"{variant} passed {v.CHECKS} native checks.", flush=True)
        self.check(self.pins)
        v.seal(self.root)
        v.verify(self.root)
        print("Verified reports and SHA256SUMS.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if sys.platform != "darwin" or platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 14:
        parser.error("Use macOS 14+ on Apple silicon, or follow the source-only instructions")
    os.umask(0o077)
    Build(args.out).run()


if __name__ == "__main__":
    main()
