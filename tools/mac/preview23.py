# SPDX-License-Identifier: MIT
"""Build the local Studio 23 preview from the pinned Studio 22 runtime on APFS."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
HOST = "fd48c19e0f0f042061258e7b098f99b4cc17e5a1af700a9b99d8589ae9535087"
CATALOG = "fa81c8842f7bdff56c1d34879235026920d6aab245084c583045ea9a15f68204"
RESOURCE = Path("Contents/Resources")


def digest(p):
    with p.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path, help="Pinned Studio 22 application")
    parser.add_argument("kit", type=Path, help="Directory containing the two locked input archives")
    parser.add_argument("output", type=Path, help="New .app path on the same APFS volume")
    args = parser.parse_args()
    base = args.base.resolve(strict=True)
    output = args.output.absolute()
    require(output.parent.resolve(strict=True) == output.parent and not output.is_symlink()
            and not output.exists() and not output.is_relative_to(base) and output.suffix == ".app",
            "Choose a new app path outside the original.")
    require(digest(base / "Contents/MacOS/ReverseMaxxing") == HOST
            and digest(base / RESOURCE / "DEPENDENCIES.json") == CATALOG,
            "This preview builder requires the verified local 8d1a9f2 preview runtime.")
    kit = args.kit.resolve(strict=True)
    archive = kit / "ReverseMaxxing-macOS-inputs.zip"
    require(digest(archive) == json.loads((ROOT / "tools/mac/inputs.lock.json").read_bytes())["sha256"],
            "The offline input archive has changed.")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="preview23-", dir=output.parent) as temp:
        work = Path(temp)
        def run(*cmd):
            require(shutil.disk_usage(work).free > 9 * 2**30, "Keep the 8 GiB reserve plus a build margin.")
            subprocess.run(cmd, cwd=ROOT, env=dict(os.environ, HOME=temp, TMPDIR=temp, LC_ALL="en_US.UTF-8",
                           PYTHONDONTWRITEBYTECODE="1", SOURCE_DATE_EPOCH="1704067200", TZ="UTC"), check=True)
        app = work / "ReverseMaxxing.app"
        seal = ["/usr/bin/codesign", "--verify", "--deep", "--strict"]
        run(*seal, base)
        if ctypes.CDLL(None, use_errno=True).clonefile(os.fsencode(base), os.fsencode(app), 1):
            raise OSError(ctypes.get_errno(), "An APFS clone is required for this incremental build.")
        run(*seal, app)
        dist = app / RESOURCE
        staged = work / "build"
        staged.mkdir()
        with zipfile.ZipFile(archive) as f:
            for name in ("react", "react-dom", "scheduler"):
                path = "node_modules/" + name + "/package.json"
                (staged / path).parent.mkdir(parents=True)
                (staged / path).write_bytes(f.read(path))
        py = [sys.executable, "-B"]
        run(*py, "tools/mac/editor_inputs.py", "restore", kit / "ReverseMaxxing-editor-inputs.zip",
            staged / "editor-inputs")
        port = ROOT / "port"
        for directory, target in (("service", "reversemaxxing"), ("web", "web")):
            for source in (port / "independent" / directory).iterdir():
                if source.suffix in (".js", ".css", ".html", ".py") and source.name not in ("react.js", "runtime-worker.js"):
                    dest = dist / target / source.name
                    require(dest.resolve() == dest and source.resolve() == source, "Unexpected source link")
                    shutil.copyfile(source, dest)
        for name in ("bridge.js", "desktop.py"):
            shutil.copyfile(port / name, dist / name)
        for name in ("LICENSE", "NOTICE.md", "PRIVACY.md"):
            shutil.copyfile(ROOT / name, dist / name)
        for name in ("interface.js", "interface.css"):
            shutil.copyfile(port / name, dist / "web" / name)
        shutil.copyfile(port / "Info.plist", app / "Contents/Info.plist")
        run(*py, "tools/mac/dependencies.py", "generate", app)
        obj = staged / "ReverseMaxxing.o"
        target = ["xcrun", "swiftc", "-target", "arm64-apple-macosx14.0"]
        run(*target, "-swift-version", "5", "-O", "-whole-module-optimization",
            "-file-prefix-map", str(ROOT) + "=.", "-module-name", "ReverseMaxxing",
            "-module-cache-path", staged / "module-cache", "-emit-object",
            "port/main.swift", "port/window_checks.swift", "port/documents.swift", "-o", obj)
        exe = app / "Contents/MacOS/ReverseMaxxing"
        run(*target, "-Xlinker", "-reproducible", "-framework", "AppKit", "-framework", "WebKit", obj, "-o", exe)
        run("/usr/bin/strip", "-x", exe)
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", app)
        run(*seal, app)
        run(*py, "tools/mac/dependencies.py", "verify", app, "--inputs", archive)
        run(*seal, base)
        require(not output.exists() and not output.is_symlink(), "Occupied destination")
        app.rename(output)
        print("Studio 23 manifest", digest(output / RESOURCE / "DEPENDENCIES.json"))


if __name__ == "__main__":
    main()
