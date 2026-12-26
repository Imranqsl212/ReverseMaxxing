# SPDX-License-Identifier: MIT
"""Install the optional Mac arm64 decoder from a reviewed wheel without pip or network access."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import stat
import tempfile
import zipfile

VERSION = "5.0.9"
WHEEL = "capstone-5.0.9-py3-none-macosx_11_0_arm64.whl"
URL = ("https://files.pythonhosted.org/packages/42/9a/4eecfbc94961cda70301fd13de69042be1943bee456e37bc1369840601b1/"
       + WHEEL)
SHA256 = "fc269c5082e17d7f9f265cd6980e2fdc6ab572df913951d76db0357e06b8001d"
TREE = "4471f00d10220c77b1d4b7de6fd3b14f2040608163b98b3ef064049bee7a4482"
LIBRARY = "decoder/capstone/lib/libcapstone.dylib"
NOTICE = f"decoder/capstone-{VERSION}.dist-info/LICENSE.TXT"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check(files):
    """A base-only kit is valid. A partly installed decoder is never valid."""
    observed = {}
    for name, info in files.items():
        if name.startswith("decoder/"):
            if info["kind"] != "file":
                raise ValueError("Unexpected decoder item type")
            observed[name[8:]] = [info["size"], info["sha256"]]
    if not observed:
        return False
    data = json.dumps(observed, sort_keys=True, separators=(",", ":")).encode()
    if hashlib.sha256(data).hexdigest() != TREE:
        raise ValueError("Decoder files differ from the independently pinned wheel")
    return True


def install(source, app):
    source, app = Path(source), Path(app)
    if source.is_symlink() or not source.is_file() or digest(source) != SHA256:
        raise ValueError(f"Expected {WHEEL} with SHA-256 {SHA256}")
    root = app/"Contents"/"Resources"
    if any(p.is_symlink() or not p.is_dir() for p in (app, app/"Contents", root)):
        raise ValueError("Choose a new macOS build directory")
    target = root/"decoder"
    if target.exists() or target.is_symlink() or (app/"Contents"/"_CodeSignature").exists():
        raise ValueError("Install into a fresh, unsigned build")
    with tempfile.TemporaryDirectory(dir=root, prefix=".dec-") as scratch:
        temp = Path(scratch)/"unpacked"
        files = {}
        with zipfile.ZipFile(source) as wheel:
            for item in wheel.infolist():
                name = PurePosixPath(item.filename)
                if (name.is_absolute() or ".." in name.parts or "\\" in item.filename
                        or not name.parts or name.parts[0] not in ("capstone", f"capstone-{VERSION}.dist-info")
                        or stat.S_ISLNK(item.external_attr >> 16)):
                    raise ValueError("Unexpected decoder entry")
                if item.is_dir():
                    continue
                dest = temp/name
                dest.parent.mkdir(parents=True, exist_ok=True)
                with wheel.open(item) as src, dest.open("xb") as out:
                    shutil.copyfileobj(src, out, length=1 << 20)
                dest.chmod(0o644)
                files["decoder/" + name.as_posix()] = dict(kind="file", size=dest.stat().st_size, sha256=digest(dest))
        if not check(files):
            raise ValueError("No decoder files found")
        temp.rename(target)
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wheel", type=Path)
    parser.add_argument("app", type=Path)
    args = parser.parse_args()
    added = install(args.wheel, args.app)
    print(f"Capstone {VERSION} · {len(added)} verified files · {TREE}")
