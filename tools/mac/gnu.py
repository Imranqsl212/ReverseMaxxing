# SPDX-License-Identifier: MIT
"""Build the optional Ghidra 12.2 GNU demanglers for the local arm64 Mac kit.

Run "build ARCHIVE OUTPUT" with the pinned Ghidra ZIP and an empty directory.
Keep OUTPUT/sources/GPL alongside this script for a local source handoff. It
contains both source trees, headers, build.gradle, the component notice and
all upstream GPL/licenses files. OUTPUT/commands.json records both builds.

Run "install OUTPUT APP --sign" before signing a new app. Only the two checked
executables are added. The 12.2 kit already includes their original notice
and license texts in Contents/Resources/engines/ghidra/GPL. This tool checks
those files before installation. Never add the build folder to the public
Studio source archive. Neither operation runs an analyzed program or helper.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile

GHIDRA = "ghidra_12.2_PUBLIC"
ARCHIVE = GHIDRA + "_20261016.zip"
GHIDRA_SHA = "2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67"
TREE = "23e87489af7ed5f05639f7308b7a0186a83d21cfb6efe45c2a7afc94dd5bdf03"
NOTICES = "a1309745ad39b8719e850acfa38675a53d8e27549d4133ac50d1bdb975ae9721"
PROPERTIES = "3d8aff241a806927a484bd932d6dfdaa753723826b6fdab9a994e2552c76d7f3"
ENGINE = "engines/ghidra/"
MODULE = "GPL/DemanglerGnu/"
PREFIX = ENGINE + MODULE + "os/mac_arm_64/"
NOTICE = ENGINE + MODULE + "LICENSE.txt"
LICENSE = ENGINE + "GPL/licenses/GPL_3.html"
VERSIONS = ("2.41", "2.24")
HELPERS = tuple(PREFIX + "demangler_gnu_v" + v.replace(".", "_") for v in VERSIONS)
# Observed with Apple clang 16.0.0 (clang-1600.0.26.6), SDK 15.2. Raw here
# means before the separate local signing step. Neither pin implies notarization.
RAW = {
    HELPERS[0]: dict(kind="executable", size=158624,
                     sha256="58ef40576ea5daf560685abc869d3760abb92e7faa0df80aae7195fc0b89d53e"),
    HELPERS[1]: dict(kind="executable", size=141872,
                     sha256="fdb6e08bdf4d6b77f978526e83484c7a47af8627bdf583f4d6e9742190f1a8a7"),
}
SIGNED = {
    HELPERS[0]: dict(kind="executable", size=176768,
                     sha256="5c1e8cc114690a7b8c1abf4b697d5842be9269bc9aeaf173802e0f4e026cc3ba"),
    HELPERS[1]: dict(kind="executable", size=160016,
                     sha256="ae66a153172145ac1580f20ee00b637bc892f2e91ceff6eb5885c7b1a58cb554"),
}


def check(files):
    """Return False for the base kit or True for exactly one approved pair."""
    pair = {name: row for name, row in files.items() if name.startswith(ENGINE + MODULE + "os/")}
    if not pair:
        return False
    if pair != RAW and pair != SIGNED:
        raise ValueError("Expected both pinned 12.2 GNU helpers at the same signing stage")
    return True


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def _dir(path):
    path = Path(path).absolute()
    if ".." in path.parts or any(not stat.S_ISDIR(p.lstat().st_mode) for p in [*reversed(path.parents), path]):
        raise ValueError("Use a real directory without symbolic links")
    return path


def _read(path, *, executable=False):
    _dir(path.parent)
    entry = path.lstat()
    if (not stat.S_ISREG(entry.st_mode) or not 0 <= entry.st_size <= 1 << 20 or entry.st_nlink != 1
            or executable and not entry.st_mode & 0o111):
        raise ValueError("Unexpected GNU component file")
    with os.fdopen(os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)), "rb") as src:
        data = src.read((1 << 20) + 1)
        if not os.path.samestat(os.fstat(src.fileno()), entry) or len(data) != entry.st_size:
            raise ValueError("The selected component changed while reading")
        return data


def _put(path, data, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as out:
        out.write(data)
    path.chmod(mode)


def _inventory(files):
    hashes = {name: _sha(data) for name, data in files.items()}
    if _sha(_json(hashes)) != TREE:
        raise ValueError("GNU sources, build files or licenses differ from the pinned release")
    return hashes


def _extract(archive):
    """Select the complete source module and license set, excluding native binaries."""
    _dir(archive.parent)
    if not stat.S_ISREG(archive.lstat().st_mode):
        raise ValueError("Choose the original Ghidra 12.2 ZIP")
    files = {}
    with os.fdopen(os.open(archive, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)), "rb") as raw:
        if hashlib.file_digest(raw, "sha256").hexdigest() != GHIDRA_SHA:
            raise ValueError("Expected " + ARCHIVE + " with SHA-256 " + GHIDRA_SHA)
        raw.seek(0)
        with zipfile.ZipFile(raw) as source:
            for item in source.infolist():
                name = item.filename.removeprefix(GHIDRA + "/")
                if (name == item.filename or item.is_dir() or "/os/" in name
                        or not name.startswith((MODULE, "GPL/licenses/"))):
                    continue
                rel = PurePosixPath(name)
                if (name in files or len(files) >= 52 or rel.as_posix() != name or ".." in rel.parts
                        or "\\" in name or not stat.S_ISREG(item.external_attr >> 16)
                        or item.file_size > 256 << 10):
                    raise ValueError("Unexpected GNU source entry")
                files[name] = source.read(item)
    return files, _inventory(files)


def _command(helper, files):
    name = PurePosixPath(helper).name
    src = MODULE + "src/" + name
    units = sorted("sources/" + f for f in files if f.startswith(src + "/c/") and f.endswith(".c"))
    return ["/usr/bin/xcrun", "--sdk", "macosx", "clang", "-arch", "arm64", "-O2", "-std=gnu17",
            "-Wl,-reproducible", "-DHAVE_STDLIB_H", "-DHAVE_STRING_H",
            *(["-DMAIN_CPLUS_DEM"] if helper == HELPERS[1] else []),
            "-Isources/" + src + "/headers", *units, "-o", "out/" + helper.removeprefix(ENGINE)]


def _output(root):
    folder = _dir(root / "out" / PREFIX.removeprefix(ENGINE))
    if {p.name for p in folder.iterdir()} != {PurePosixPath(name).name for name in HELPERS}:
        raise ValueError("The GNU build must contain exactly two programs")
    payload = {name: _read(folder / PurePosixPath(name).name, executable=True) for name in HELPERS}
    actual = {name: dict(kind="executable", size=len(data), sha256=_sha(data)) for name, data in payload.items()}
    if actual != RAW:
        raise ValueError("Unexpected GNU build. Check for Apple clang 16.0.0 and macOS SDK 15.2")
    return payload


def build(archive, output):
    """Compile serially, without a Gradle invocation or executing an archive member."""
    if sys.platform != "darwin":
        raise ValueError("The GNU helper build requires macOS and Apple clang")
    output = Path(output)
    _dir(output.parent)
    if output.is_symlink() or output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError("Choose an empty GNU build directory")
    if shutil.disk_usage(output.parent).free < (9 << 30) + (64 << 20):
        raise ValueError("Insufficient space for the Mac build and disk reserve")
    inputs, hashes = _extract(Path(archive))
    output.mkdir(mode=0o700, exist_ok=True)
    output = _dir(output)
    commands = {PurePosixPath(name).name: _command(name, inputs) for name in HELPERS}
    _put(output / "commands.json", _json(commands) + b"\n")
    _put(output / "source-hashes.json", _json(hashes) + b"\n")
    for name, data in inputs.items():
        _put(output / "sources" / name, data)
    (output / "out" / PREFIX.removeprefix(ENGINE)).mkdir(parents=True)
    temp = output / "tmp"
    temp.mkdir(mode=0o700)
    env = dict(PATH="/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL="C", LANG="C", TMPDIR=str(temp),
               HOME=str(temp), CLANG_MODULE_CACHE_PATH=str(temp / "clang"), SOURCE_DATE_EPOCH="1792153239")
    for command in commands.values():
        subprocess.run(command, cwd=output, env=env, check=True, timeout=180, stdin=subprocess.DEVNULL)
    _output(output)
    return {name: row.copy() for name, row in RAW.items()}


def install(build, app, *, sign=False):
    """Validate sources, notices and both native products before adding either file."""
    if sign and sys.platform != "darwin":
        raise ValueError("Local signing requires macOS")
    source, app = _dir(build), _dir(app)
    root = _dir(app / "Contents/Resources" / ENGINE)
    signature = app / "Contents/_CodeSignature"
    if signature.is_symlink() or signature.exists():
        raise ValueError("Install GNU helpers before signing a new app")
    if _sha(_read(root / "Ghidra/application.properties")) != PROPERTIES:
        raise ValueError("Expected a fresh Ghidra 12.2 kit")
    hashes = json.loads(_read(source / "source-hashes.json"))
    if _sha(_json(hashes)) != TREE:
        raise ValueError("Unrecognized GNU source manifest")
    _inventory({name: _read(source / "sources" / name) for name in hashes})
    notices = {name: _sha(_read(root / name)) for name in hashes if "/src/" not in name}
    if _sha(_json(notices)) != NOTICES:
        raise ValueError("The staged 12.2 GNU license or notice set changed")
    payload = _output(source)
    parent = _dir(root / MODULE)
    target = parent / "os"
    if target.is_symlink() or target.exists():
        _dir(target)
        if any(p.name != "mac_arm_64" for p in target.iterdir()):
            raise ValueError("GNU helper destination must be empty")
        target /= "mac_arm_64"
        if target.is_symlink() or target.exists() and (not target.is_dir() or any(target.iterdir())):
            raise ValueError("GNU helper destination must be empty")
    with tempfile.TemporaryDirectory(dir=parent, prefix=".gnu-") as temp:
        stage = Path(temp) / "os"
        for name, data in payload.items():
            path = stage / "mac_arm_64" / PurePosixPath(name).name
            _put(path, data, 0o755)
            if sign:
                for mode in (["--force", "--timestamp=none", "-s", "-"], ["--verify", "--strict"]):
                    subprocess.run(["/usr/bin/codesign", *mode, path], check=True, timeout=60,
                                   stdin=subprocess.DEVNULL)
                signed = _read(path, executable=True)
                if dict(kind="executable", size=len(signed), sha256=_sha(signed)) != SIGNED[name]:
                    raise ValueError("Unexpected signed GNU helper. Check the signing tools and local SDK.")
        stage.chmod(0o755)
        (stage if target.name == "os" else stage / "mac_arm_64").rename(target)
    return {name: row.copy() for name, row in (SIGNED if sign else RAW).items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    for operation, fields in (("build", ("archive", "output")), ("install", ("build", "app"))):
        cmd = commands.add_parser(operation)
        for field in fields:
            cmd.add_argument(field, type=Path)
        if operation == "install":
            cmd.add_argument("--sign", action="store_true", help="Check both local ad hoc signatures before installation")
    args = parser.parse_args()
    if args.operation == "build":
        build(args.archive, args.output)
    else:
        install(args.build, args.app, sign=args.sign)
    print("Verified both arm64 Ghidra 12.2 GNU demanglers")
