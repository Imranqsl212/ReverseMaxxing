# SPDX-License-Identifier: MIT
"""Prepare pinned WASI dependencies separately from the MIT source distribution."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import stat
import struct
import tarfile
import tempfile
import urllib.request
import zipfile

from archives import write_zip, sha256

LOCK = Path(__file__).with_name('editor.lock.json')
ASSETS = json.loads(LOCK.read_bytes())
REFERENCE_SHA256 = "6cbce5a85c246618de6d8ad9359c2a9b5c2e9e52a8de80aee6242dd6ba4e8867"
MAX_MEMBER = 64 * 1024 * 1024
# These build products are extracted or transformed from source archives.
# Record the exact installed bytes so an exported application can be audited
# without having access to the build kit or running a compiler.
DERIVED = {
    "web/languages/python.fs": ("python-3.11.3.tar.gz", "1347a445079717aa7325f31576b9dee9fcf6b9055ea0b850889f3a51f6f5de09"),
    "web/languages/clang.fs": ("clang-fs.tar.gz", "b24f4157474800456ea078b220a1d4e9d9bcf9d91502dcc5edd9ec90a71c88b2"),
    "web/languages/lua.wasm": ("lua.tgz", "02754c9822caf5112e9a2ccaec3dd29076bf37b51d65cb886ae1606389370c84"),
    "web/languages/wasi.js": ("wasi.tgz", "aeefc8c3977a3bdfe049deeb3bce6eabc85d4a7ed15ca33ea4ac26b1b4eebac0"),
    "licenses/editor/runno-LICENSE": ("wasi.tgz", "c5aba0773357ffdc0304bc3aa048ee3d30d39b044d05e73c6f44f95e719a5ac7"),
    "licenses/editor/lua-wasi-README": ("lua.tgz", "a9108c6d86a167045d3212adf2d76d0f1d69a52cf51a6e4a1581d814e6243e6b"),
}


def check_derived(resources):
    for target, (source, fingerprint) in DERIVED.items():
        path = resources / target
        if source not in ASSETS or path.is_symlink() or not path.is_file() or sha256(path) != fingerprint:
            raise ValueError("Review changed editor output and its source archive: " + target)


def verify(inputs):
    for name, spec in ASSETS.items():
        path = inputs / name
        if not path.is_file() or path.is_symlink() or sha256(path) != spec["sha256"]:
            raise ValueError("Missing or changed editor input: " + name)


def fetch(inputs):
    if inputs.is_symlink():
        raise ValueError("Expected a regular input directory")
    inputs.mkdir(exist_ok=True, parents=True)
    for name, spec in ASSETS.items():
        path = inputs / name
        if path.is_symlink() or path.exists():
            if path.is_symlink() or not path.is_file() or sha256(path) != spec["sha256"]:
                raise ValueError("Keep the existing file and retry in a new folder: " + name)
            continue
        # Never leave a partial download looking like an accepted dependency.
        with tempfile.TemporaryDirectory(dir=inputs) as scratch:
            candidate = Path(scratch) / "download"
            with urllib.request.urlopen(spec["url"], timeout=120) as data, candidate.open("xb") as out:
                while block := data.read(1024 * 1024):
                    if out.tell() + len(block) > MAX_MEMBER:
                        raise ValueError("Oversized editor input: " + name)
                    out.write(block)
            if sha256(candidate) != spec["sha256"]:
                raise ValueError("Download differs from editor.lock.json: " + name)
            path.hardlink_to(candidate)
    verify(inputs)


def archive(inputs, output):
    verify(inputs)
    sidecar = output.with_name(output.name + ".sha256")
    if output.exists() or sidecar.exists() or output.is_symlink() or sidecar.is_symlink():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        for name in ASSETS:
            shutil.copyfile(inputs / name, Path(folder) / name)
        write_zip(Path(folder), output, parent=False)
    verify_archive(output)
    with sidecar.open("x", encoding="utf8", newline="\n") as f:
        f.write(sha256(output) + "  " + output.name + "\n")


def verify_archive(source):
    if source.is_symlink() or not source.is_file():
        raise ValueError("Expected a regular editor dependency archive")
    members = {}
    with zipfile.ZipFile(source) as z:
        if z.comment or sorted(z.namelist()) != sorted(ASSETS):
            raise ValueError("Unexpected editor dependency inventory")
        for name, spec in sorted(ASSETS.items()):
            info = z.getinfo(name)
            if (info.file_size > MAX_MEMBER or info.comment or info.flag_bits & 1
                    or info.orig_filename != name or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG)):
                raise ValueError("Unexpected editor input type or size: " + name)
            with z.open(info) as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            if digest != spec["sha256"]:
                raise ValueError("Editor input differs from lock: " + name)
            members[name] = dict(sha256=digest, bytes=info.file_size)
    compressed = sha256(source)
    return dict(format="rmx-editor-inputs-v1", sha256=compressed, lock_sha256=sha256(LOCK),
                reference_zip=compressed == REFERENCE_SHA256, files=len(members), entries=members)


def restore(source, target):
    if target.is_symlink() or target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise ValueError("Use a fresh editor input directory")
    verify_archive(source)
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source) as z:
        for name in ASSETS:
            with z.open(name) as data, (target / name).open("xb") as out:
                shutil.copyfileobj(data, out)
    verify(target)


def _filesystem_parts(archive):
    # One header with relative virtual paths and sizes, followed by raw bytes.
    # Nothing from the virtual file system is mounted on the host.
    items = []
    with tarfile.open(archive) as tar:
        for entry in tar:
            if entry.isfile():
                path = PurePosixPath(entry.name)
                if path.is_absolute() or '..' in path.parts:
                    raise ValueError(entry.name)
                items.append(('/' + path.as_posix(), tar.extractfile(entry).read()))
    head = json.dumps([[k, len(data)] for k, data in items], separators=(',', ':')).encode()
    yield struct.pack("<I", len(head))
    yield head
    for _, data in items:
        yield data


def filesystem(archive, output):
    with output.open("wb") as f:
        f.writelines(_filesystem_parts(archive))


def check_npm(tgz, name, version):
    metadata = json.loads(tgz.extractfile("package/package.json").read())
    if ((metadata.get("name"), metadata.get("version"), metadata.get("license")) != (name, version, "MIT")
            or metadata.get("dependencies")):
        raise ValueError("Review changed package metadata for " + name)


def _outputs(inputs):
    """Yield the same relative names and bytes for staging and catalog verification."""
    verify(inputs)
    for name in ASSETS:
        if name.endswith(".wasm"):
            yield "web/languages/" + name, inputs / name
        elif "LICENSE" in name:
            yield "licenses/editor/" + name, inputs / name
    with tarfile.open(inputs / "wasi.tgz") as tgz:
        check_npm(tgz, "@runno/wasi", "0.10.3")
        yield "web/languages/wasi.js", (tgz.extractfile("package/dist/main.js").read(),)
        yield "licenses/editor/runno-LICENSE", (tgz.extractfile("package/LICENSE").read(),)
    with tarfile.open(inputs / "lua.tgz") as tgz:
        check_npm(tgz, "@antonz/lua-wasi", "5.4.6")
        yield "web/languages/lua.wasm", (tgz.extractfile("package/dist/lua.wasm").read(),)
        yield "licenses/editor/lua-wasi-README", (tgz.extractfile("package/README.md").read(),)
    yield "licenses/editor/lua-license.html", inputs / "lua-license"
    yield "web/languages/python.fs", _filesystem_parts(inputs / "python-3.11.3.tar.gz")
    yield "web/languages/clang.fs", _filesystem_parts(inputs / "clang-fs.tar.gz")
    yield "licenses/editor/" + LOCK.name, LOCK


def inventory(inputs):
    """Recompute installed sizes and digests without a second directory of binaries."""
    files = {}
    for name, payload in _outputs(inputs):
        if name in files:
            raise ValueError("Repeated editor output: " + name)
        if isinstance(payload, Path):
            size, digest = payload.stat().st_size, sha256(payload)
        else:
            size, hasher = 0, hashlib.sha256()
            for block in payload:
                size += len(block)
                hasher.update(block)
            digest = hasher.hexdigest()
        files[name] = dict(kind="file", size=size, sha256=digest)
    for name, (source, digest) in DERIVED.items():
        if source not in ASSETS or files.get(name, {}).get("sha256") != digest:
            raise ValueError("Review changed editor output and its source archive: " + name)
    return files


def stage(inputs, resources):
    for name, payload in _outputs(inputs):
        target = resources / name
        target.parent.mkdir(exist_ok=True, parents=True)
        if isinstance(payload, Path):
            shutil.copyfile(payload, target)
        else:
            with target.open("wb") as f:
                f.writelines(payload)
    check_derived(resources)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("fetch", "archive", "restore", "stage", "verify"))
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path, nargs="?")
    parser.add_argument("--report", type=Path, help="Write a new JSON manifest during verify")
    args = parser.parse_args()
    if args.report and args.action != "verify":
        parser.error("--report applies to verify only")
    if args.action == "verify":
        if args.target:
            parser.error("Do not supply an extraction folder for verify")
        try:
            report = verify_archive(args.source)
            if args.report:
                with args.report.open("x", encoding="utf8", newline="\n") as f:
                    json.dump(report, f, sort_keys=True, indent=2)
                    f.write("\n")
            print(f'Verified {report["files"]} editor inputs, ZIP SHA-256 {report["sha256"]}, '
                  f'reference ZIP byte match: {report["reference_zip"]}')
        except (ValueError, OSError, zipfile.BadZipFile) as exc:
            parser.error(str(exc) if type(exc) is ValueError else "Unable to read the archive or write a new report")
    elif args.action == "fetch":
        fetch(args.source)
    else:
        if args.target is None:
            parser.error("Supply a target")
        {"restore": restore, "archive": archive, "stage": stage}[args.action](args.source, args.target)
