# SPDX-License-Identifier: MIT
"""Optional, offline Mac engine kit. Build a fresh tree from two pinned public releases.

No installer, shell script or prebuilt decompiler from an analyzed image
or Ghidra archive is executed. Retain the vendor's complete JDK home,
including its original licenses. Build the Mac helper from source.
"""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import io
import json
import os
import shutil
import stat
import tarfile
import zipfile

from archives import sha256
import gnu
from normalize import normalize_records

GHIDRA = "ghidra_12.2_PUBLIC"
GHIDRA_FILE = GHIDRA + "_20261016.zip"
GHIDRA_SHA = "2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67"
GHIDRA_URL = "https://github.com/NationalSecurityAgency/ghidra/releases/download/Ghidra_12.2_build/" + GHIDRA_FILE
JAVA = "jdk-25.0.5.1+2"
JAVA_FILE = "OpenJDK25U-jdk_aarch64_mac_hotspot_25.0.5.1_2.tar.gz"
JAVA_SHA = "248353ea41be39d5d2c1c67c7ce0ae4d1668966aacd0c5308464bc1be42f677b"
JAVA_URL = "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/" + JAVA_FILE
DIST_INFO = "pyghidra-3.2.0.dist-info"
WHEEL = "Ghidra/Features/PyGhidra/pypkg/dist/pyghidra-3.2.0-py3-none-any.whl"
WHEEL_SHA = "9a8c4a5825daa51fc1a94c13380c9526c7ceda2e51bdba5e05c6f035c3c6d971"
VERSIONS = {"ghidra": "12.2", "java": "25.0.5.1", "pyghidra": "3.2.0"}
CPP = "Ghidra/Features/Decompiler/src/decompile/cpp/"
HELPER = "engines/ghidra/Ghidra/Features/Decompiler/os/mac_arm_64/decompile"
TREE = "f5c81f6a7e8cf8d5c22f0a39318581ffd610715b9b01e4cdd7e7eea0172c5d40"
CPP_TREE = "482de495933ace3061306079f4435d0f6e63ff3fb263624c9b59e0c305c941ef"
MIB = 1 << 20


def replaced(name):
    """Only these files are supplied separately from the base kit."""
    return name.startswith(("jre/", "engines/ghidra/", "packages/pyghidra/", "packages/pyghidra-"))


def tree(files):
    return hashlib.sha256(json.dumps(files, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def check(files):
    """The optional variant must be complete and byte-for-byte pinned."""
    if "packages/" + DIST_INFO + "/METADATA" not in files:
        return False
    optional = gnu.HELPERS if gnu.check(files) else ()
    actual = {k: v for k, v in files.items() if replaced(k) and k != HELPER and k not in optional}
    if tree(actual) != TREE:
        raise ValueError("Installed Mac engine, Java or PyGhidra differs from the 12.2 kit")
    return True


def projection(name):
    if name.startswith(CPP):
        return "cpp/" + name[len(CPP):]
    if (name.startswith(("Ghidra/", "GPL/", "support/", "licenses/", "LICENSE", "NOTICE", "DISCLAIMER"))
            and not name.startswith("Ghidra/Features/GhidraServer/data/yajsw-")
            and not any(x in name for x in ("/os/", "/src/", "/pypkg/", "/sevenzipnativelibs/"))
            and not name.endswith((".dll", ".exe", ".bat", ".tar.gz", "-src.zip", ".whl"))):
        return "engines/ghidra/" + name
    return None


def relative(name):
    path = PurePosixPath(name)
    if not path.parts or path.is_absolute() or path.as_posix() != name or ".." in path.parts or "\\" in name:
        raise ValueError("Invalid archive entry")
    return path


def write(root, name, stream, executable=False):
    path = root / relative(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as out:
        shutil.copyfileobj(stream, out, MIB)
    path.chmod(0o755 if executable else 0o644)


def extract_ghidra(source, root):
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            rel = relative(item.filename)
            if rel.parts[0] != GHIDRA or stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError("Invalid Ghidra archive member")
            name = rel.relative_to(GHIDRA).as_posix()
            if dest := projection(name):
                with archive.open(item) as stream:
                    write(root, dest, stream)
        package = archive.read(GHIDRA + "/" + WHEEL)
    if hashlib.sha256(package).hexdigest() != WHEEL_SHA:
        raise ValueError("Unexpected PyGhidra wheel")
    with zipfile.ZipFile(io.BytesIO(package)) as wheel:
        for item in wheel.infolist():
            if item.is_dir():
                continue
            name = relative(item.filename)
            if name.parts[0] not in ("pyghidra", DIST_INFO) or stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError("Unexpected PyGhidra entry")
            with wheel.open(item) as stream:
                write(root / "packages", name.as_posix(), stream)
    normalize_records(root / "packages")


def extract_java(source, root):
    with tarfile.open(source, "r|gz") as archive:
        for item in archive:
            if item.isdir():
                continue
            rel = relative(item.name)
            if rel.parts[0] != JAVA or not item.isreg():
                raise ValueError("Invalid JDK archive member")
            if rel.parts[1:3] == ("Contents", "Home"):
                name = rel.relative_to(JAVA + "/Contents/Home").as_posix()
                with archive.extractfile(item) as stream:
                    write(root / "jre", name, stream, bool(item.mode & 0o111))


def inventory(root):
    files = {}
    for folder, dirs, names in os.walk(root, followlinks=False):
        base = Path(folder)
        if any((base / d).is_symlink() for d in dirs):
            raise ValueError("Unexpected directory link in Mac kit")
        for name in names:
            path = base / name
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("Unexpected Mac kit component")
            files[path.relative_to(root).as_posix()] = {
                "kind": "executable" if info.st_mode & 0o111 else "file",
                "size": info.st_size, "sha256": sha256(path)}
    return files


def verify(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Missing staged 12.2 kit")
    files = inventory(root)
    cpp = {k: v for k, v in files.items() if k.startswith("cpp/")}
    if not check(files) or tree(cpp) != CPP_TREE or HELPER in files or any(
            not replaced(k) and k not in cpp for k in files):
        raise ValueError("Unexpected Mac runtime input")
    return files


def prepare(ghidra, java, target):
    if target.exists() or target.is_symlink() or target.parent.resolve() != target.absolute().parent:
        raise ValueError("Choose a new Mac engine kit folder inside a real directory")
    for source, expected in ((ghidra, GHIDRA_SHA), (java, JAVA_SHA)):
        if source.is_symlink() or not source.is_file() or sha256(source) != expected:
            raise ValueError("The official archive differs from its pinned SHA-256")
    if shutil.disk_usage(target.parent).free < 9 * (1 << 30):
        raise ValueError("The Mac kit needs free space plus an 8 GiB reserve")
    target.mkdir(mode=0o700)
    extract_ghidra(ghidra, target)
    extract_java(java, target)
    return verify(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path, help="Directory containing both pinned upstream archives")
    parser.add_argument("target", type=Path, help="New private build folder")
    args = parser.parse_args()
    rows = prepare(args.archives / GHIDRA_FILE, args.archives / JAVA_FILE, args.target)
    print(f"Ghidra 12.2 + Temurin 25.0.5.1: {len(rows)} verified inputs")
