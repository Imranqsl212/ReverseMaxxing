# SPDX-License-Identifier: MIT
"""Build and check the offline dependency catalog without running a bundled program."""
import argparse
from email.parser import BytesHeaderParser
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import stat
import tempfile
import zipfile

from archives import sha256
import decoder
import editor_inputs
import engine122
import gnu
import inputs
import notices

ROOT = Path(__file__).resolve().parents[2]


def _source_module(name, path):
    # Use the builder's checked-in source. Never import code from the inspected application.
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


components = _source_module("kit_components", "port/independent/service/components.py")
engine = _source_module("kit_engine", "port/unpack.py")
SERVER_WRAPPER = "engines/ghidra/" + engine.SERVER_WRAPPER


def locks(*, modern=False):
    base = json.loads(inputs.LOCK.read_bytes())
    inputs.verify_locks(base)
    result = {**base["locks"], "inputs.lock.json": sha256(inputs.LOCK),
              "editor.lock.json": sha256(editor_inputs.LOCK), "snapshot": base["sha256"],
              "snapshot_tree": base["tree_sha256"]}
    if modern:
        result.update({"engine122.tree": engine122.TREE, "engine122.cpp": engine122.CPP_TREE,
                       "engine122.zip": engine122.GHIDRA_SHA, "engine122.java": engine122.JAVA_SHA,
                       "engine122.whl": engine122.WHEEL_SHA})
    return result


def _canonical(name):
    return re.sub(r"[-_.]+", "-", name.strip()).lower()


def pins(requirements, *, modern=False):
    result = {"pyghidra": engine122.VERSIONS["pyghidra"] if modern else Path(engine.WHEEL).name.split("-")[1]}
    for line in requirements.read_text(encoding="utf-8").splitlines():
        line = line.partition("#")[0].strip()
        if not line:
            continue
        parts = re.fullmatch(r"([\w.-]+)==([.\w+-]+)", line)
        if not parts or _canonical(parts[1]) in result:
            raise ValueError("Every Python dependency must have one exact version")
        result[_canonical(parts[1])] = parts[2]
    return result


def installed_python(resources, expected):
    rows, found = [], {}
    for directory in sorted((resources / "packages").glob("*.dist-info")):
        path = directory / "METADATA"
        data = BytesHeaderParser().parsebytes(path.read_bytes())
        name, version = data.get("Name", ""), data.get("Version", "")
        key = _canonical(name)
        if key in found or not key or not version or expected.get(key) != version:
            raise ValueError("Unexpected or changed Python distribution: " + directory.name)
        found[key] = version
        license_files = sorted(p for p in directory.rglob("*") if p.is_file()
                               and re.match("LICENSE|LICENCE|COPYING|NOTICE|COPYRIGHT", p.name, re.I))
        license_name = notices._label(data)
        if key == "lief" and not license_files and license_name == "Apache-2.0":
            license_files = [resources / "engines/ghidra/licenses/Apache_License_2.0.txt"]
        if not license_files or not license_files[0].is_file():
            raise ValueError("Missing license for " + name)
        rows.append((name, version, license_name, path.relative_to(resources).as_posix(),
                     license_files[0].relative_to(resources).as_posix(), "Python METADATA"))
    if found != expected:
        raise ValueError("Missing Python distributions: " + ", ".join(sorted(set(expected)-set(found))))
    return rows


def check_editor(raw, files):
    """Restage deterministic WASI and virtual filesystem outputs from hash-checked inputs."""
    with tempfile.TemporaryDirectory(prefix="rmx-editor-catalog-") as tmp:
        scratch = Path(tmp)
        editor_inputs.stage(raw, scratch)
        expected = components.scan(scratch)
        supplied = {name: value for name, value in files.items()
                    if name.startswith(("web/languages/", "licenses/editor/"))}
        if supplied != expected:
            changed = [name for name in sorted(set(expected) | set(supplied))
                       if expected.get(name) != supplied.get(name)]
            raise ValueError("Editor outputs differ from locked inputs: " + ", ".join(changed[:5]))


def guide_bytes(port):
    """Reproduce map-assets.cjs using only reviewed text inputs, without invoking Node."""
    def read(name):
        return (port / name).read_bytes().decode("utf8").replace("\r\n","\n")

    view = read("map-view.js")
    for token,filename in (("__RMX_RECEIPT__","receipt.c"),("__RMX_MAP_CSS__","map.css")):
        if view.count(token) != 1:
            raise ValueError("Unexpected map template")
        view = view.replace(token,json.dumps(read(filename),ensure_ascii=False),1)
    return (read("map-model.js")+"\n"+view+"\n"+read("guide.js")).encode()


def assert_sources(files):
    """Catch missing modules or stale copies before blessing a new manifest."""
    port = ROOT / "port"
    copied = {"web/build-review.js": ROOT / "portable/web/build-review.js",
              **{"reversemaxxing/" + p.name: p for p in (port / "independent/service").glob("*.py")},
              **{"web/" + p.name: p for p in (port / "independent/web").iterdir()
                 if p.suffix in (".js", ".css", ".html") and p.name not in ("react.js", "runtime-worker.js")},
              **{"reversemaxxing/" + name: port / name for name in ("program.py", "program_worker.py", "mac_ai.py")},
              **{name: port / name for name in ("server.py", "library.py", "migrate.py", "bridge.js", "desktop.py")},
              **{"web/" + name: port / name for name in
                 ("mark.svg", "interface.js", "example.js", "interface.css", "shell.css", "guide.css", "assistant.css")},
              **{"web/fonts/" + p.name: p for p in (ROOT / "shared/fonts").iterdir() if p.is_file()},
              **{"examples/" + p.name: p for p in (port / "independent").glob("*.c")},
              **{"examples/" + name: port / name for name in ("demo.c", "receipt.c")},
              **{name: ROOT / name for name in ("LICENSE", "NOTICE.md", "PRIVACY.md")}}
    for name, source in copied.items():
        if files.get(name, {}).get("sha256") != sha256(source):
            raise ValueError("Missing or stale staged source: " + name)
    if files.get("web/guide.js",{}).get("sha256") != hashlib.sha256(guide_bytes(port)).hexdigest():
        raise ValueError("Generated map or program guide differs from source")
    authored = {name for name in files if name.startswith(("web/","reversemaxxing/"))
                and not name.startswith("web/languages/")}
    direct = {name for name in copied if name.startswith(("web/","reversemaxxing/"))}
    if authored != direct | {"web/guide.js","web/react.js","web/runtime-worker.js","web/form.svg"}:
        raise ValueError("Review unexpected or missing Studio interface or service files")


def dependency_rows(resources, build, files):
    installed = {item["id"]: item for item in components.report(resources)}
    for item in installed.values():
        if not item["installed"]:
            raise ValueError("Incomplete component: " + item["id"] + " " + ", ".join(item["missing"][:4]))
    modern = engine122.check(files)
    versions = engine122.VERSIONS if modern else {"ghidra": "12.1.4", "java": "21.0.12.1"}
    for key, version in dict(versions, python="3.12.15").items():
        if installed[key]["version"] != version:
            raise ValueError("Unexpected runtime version: " + key)
    expected = pins(ROOT / "port/requirements.txt", modern=modern)
    python_notice = "python/lib/python3.12/LICENSE.txt"
    if (resources / "python/python.exe").is_file():
        expected["colorama"] = "0.4.6"
        python_notice = "python/LICENSE.txt"
    rows = installed_python(resources, expected)
    if decoder.check(files):
        rows.append(("Capstone", decoder.VERSION, "BSD-3-Clause", decoder.LIBRARY, decoder.NOTICE,
                     "Pinned macOS wheel " + decoder.SHA256))
    if modern and gnu.check(files):
        for release, path in zip(gnu.VERSIONS, gnu.HELPERS):
            rows.append(("Ghidra GNU demangler " + release, release, "GPL-3.0", path, gnu.NOTICE,
                         "Local arm64 build from the Ghidra 12.2 GNU source inventory " + gnu.TREE))
    for key, name, license_name, notice, origin in (
            ("ghidra", "Ghidra", "Apache-2.0 + component notices", "engines/ghidra/LICENSE", "application.properties"),
            ("java", "Java", "GPL-2.0 + Classpath Exception", "jre/legal/java.base/LICENSE", "jre/release"),
            ("python", "CPython", "PSF + component notices", python_notice, "CPython runtime"),
            ("wasi", "Runno WASI", "MIT", "licenses/editor/runno-LICENSE", "editor.lock.json")):
        row = installed[key]
        rows.append((name, row["version"], license_name, row["path"], notice, origin))

    npm = json.loads((ROOT / "port/package-lock.json").read_bytes())["packages"]
    for lib in ("react", "react-dom", "scheduler"):
        spec = npm["node_modules/" + lib]
        metadata = json.loads((build / "node_modules" / lib / "package.json").read_bytes())
        if metadata["name"] != lib or metadata["version"] != spec["version"] or metadata["license"] != "MIT":
            raise ValueError("npm metadata differs from lock: " + lib)
        if lib == "react" and installed[lib]["version"] != spec["version"]:
            raise ValueError("Bundled React version differs from lock")
        rows.append((lib, spec["version"], "MIT", "web/react.js", f"licenses/{lib}/LICENSE", "package-lock.json"))

    # A digest identifies builds whose own metadata provides no upstream release number.
    for name, version, file, license_name, notice in (
            ("CPython WASI", "3.11.3", "python-3.11.3.wasm", "PSF", "python-LICENSE"),
            ("Clang WASI", "8.0.1", "clang.wasm", "LLVM release license", "clang-LICENSE"),
            ("LLD WASI", "8.0.1", "wasm-ld.wasm", "LLD license", "lld-LICENSE"),
            ("Lua WASI", "5.4.6", "lua.wasm", "MIT", "lua-license.html"),
            ("WasmEdge QuickJS", None, "wasmedge_quickjs.wasm", "Apache-2.0 + MIT", "wasmedge-LICENSE"),
            ("QuickJS", None, "wasmedge_quickjs.wasm", "MIT", "quickjs-LICENSE"),
            ("WASI libc and C++ headers", None, "clang.fs", "See bundled terms", "wasi-libc-LICENSE")):
        path = "web/languages/" + file
        if version and version.encode("ascii") not in (resources / path).read_bytes():
            raise ValueError("Missing editor version marker: " + file)
        rows.append((name, version, license_name, path, "licenses/editor/" + notice, "editor.lock.json"))
    for font, title in (("Inter", "Inter"), ("JetBrainsMono", "JetBrains Mono")):
        rows.append((title, notices.FONTS[font]["version"], "OFL-1.1", f"web/fonts/{font}UIMixVar.woff2",
                     f"web/fonts/{font}-OFL.txt", "WOFF2 name table"))
    result = []
    for name, version, license_name, path, notice, source in rows:
        digest = files[path]["sha256"]
        result.append(dict(name=name, version=version or "SHA-256 " + digest[:12], license=license_name,
                           path=path, notice=notice, source=source, sha256=digest))
    return sorted(result, key=lambda row: row["name"].casefold())


def _projection(name, *, include_server=False):
    """Files copied unmodified from the base snapshot. Compiler inputs are excluded."""
    if name.startswith(("jre/", "packages/")):
        return name
    if name.startswith("engine/"):
        path = name.removeprefix("engine/")
        if (path.startswith(engine.CPP) or path == engine.WHEEL
                or not include_server and path.startswith(engine.SERVER_WRAPPER)):
            return None
        return "engines/ghidra/" + path
    py = f"runtime/{inputs.PYTHON_DIR}/"
    if name.startswith((py + "bin/", py + "lib/")):
        return "python/" + name.removeprefix(py)
    if name in {f"node_modules/{pkg}/LICENSE" for pkg in ("react", "react-dom", "scheduler")}:
        return "licenses/" + name.removeprefix("node_modules/")
    return None


def verify_snapshot(source, catalog):
    modern = engine122.check(catalog["files"])
    if modern != ("engine122.tree" in catalog["locks"]):
        raise ValueError("Mac runtime does not match its engine profile")
    if modern and catalog["locks"] != locks(modern=True):
        raise ValueError("Unexpected Mac engine locks")
    if source.is_dir():
        # A maintainer bootstrap validates Ghidra separately and never claims ZIP parity.
        engine.selected_files(source)
        return None
    if sha256(source) != catalog["locks"]["snapshot"]:
        raise ValueError("Base input archive differs from lock")
    expected = set()
    # Previous signed versions still contain the server wrapper. Compare the
    # whole subtree for those archives, never accept a partially copied one.
    previous = any(name.startswith(SERVER_WRAPPER) for name in catalog["files"])
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            path = _projection(item.filename, include_server=previous)
            if item.is_dir() or path is None or (modern and engine122.replaced(path)):
                continue
            mode = item.external_attr >> 16
            kind = "link" if stat.S_ISLNK(mode) else "executable" if mode & 0o111 else "file"
            with archive.open(item) as src:
                digest = hashlib.file_digest(src, "sha256").hexdigest()
            if catalog["files"].get(path) != dict(kind=kind, size=item.file_size, sha256=digest):
                raise ValueError("Installed file differs from locked snapshot: " + path)
            expected.add(path)
    covered = {name for name in catalog["files"] if name.startswith(
        ("jre/", "python/", "packages/", "engines/ghidra/", "licenses/react/", "licenses/react-dom/", "licenses/scheduler/"))}
    covered.discard(components.REQUIRED["ghidra"][1])  # compiled locally during the build
    if modern:
        covered = {name for name in covered if not engine122.replaced(name)}
    if covered != expected:
        raise ValueError("Unexpected dependency outside the pinned inventory")
    return len(expected)


def resources_at(app):
    folder = app.resolve(strict=True) / "Contents/Resources"
    if not folder.is_dir() or folder.resolve() != folder or (folder / "original").exists():
        raise ValueError("Expected a newly staged Studio application")
    return folder


def generate(app):
    resources = resources_at(app)
    build = app.resolve().parent / "build"
    output = resources / components.MANIFEST
    if output.is_symlink():
        raise ValueError("Unexpected symbolic link for dependency catalog")
    files = components.scan(resources)
    if any(name.startswith(SERVER_WRAPPER) for name in files):
        raise ValueError("Unexpected server wrapper in Studio. Use a fresh build directory.")
    assert_sources(files)
    if (resources / "THIRD-PARTY.md").read_bytes() != notices.inventory(resources).encode("utf-8"):
        raise ValueError("Stale notice index. Run tools/mac/notices.py before signing.")
    check_editor(build / "editor-inputs", files)
    catalog = dict(schema=components.SCHEMA, application=components.application(resources),
                   locks=locks(modern=engine122.check(files)),
                   dependencies=dependency_rows(resources, build, files), files=files)
    catalog["catalog_sha256"] = components.catalog_digest(catalog)
    components.validate(catalog)
    payload = components.encode(catalog)
    if len(payload) > components.MAX_MANIFEST:
        raise ValueError("Dependency catalog too large")
    if not output.exists() or output.read_bytes() != payload:
        with tempfile.TemporaryDirectory(dir=resources, prefix=".inventory-") as scratch:
            draft = Path(scratch) / components.MANIFEST
            draft.write_bytes(payload)
            draft.replace(output)
    return catalog


def verify(app, source=None):
    resources = resources_at(app)
    result = components.check(resources)
    if not result["verified"]:
        errors = [item["path"] for item in result.get("issues", [])[:4]]
        raise ValueError("Resource check failed: " + result["status"] + " " + ", ".join(errors))
    modern = "engine122.tree" in result["locks"]
    if result["locks"] != locks(modern=modern):
        raise ValueError("Dependency locks differ from those used to assemble the application")
    data = (resources / components.MANIFEST).read_bytes()
    if hashlib.sha256(data).hexdigest() != result["manifest_sha256"]:
        raise ValueError("Manifest changed during verification")
    catalog = json.loads(data)
    decoder.check(catalog["files"])
    if engine122.check(catalog["files"]) != modern:
        raise ValueError("The installed Mac runtime differs from its engine profile")
    if source is not None:
        result["snapshot_files"] = verify_snapshot(source, catalog)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["generate", "verify"])
    parser.add_argument("app", type=Path)
    parser.add_argument("--inputs", type=Path, help="Also compare installed runtime files to the pinned offline archive")
    args = parser.parse_args()
    if args.action == "generate":
        if args.inputs is not None:
            parser.error("--inputs is only valid for verify")
        catalog = generate(args.app)
        print(f'Wrote {components.MANIFEST}: {len(catalog["dependencies"])} dependencies, '
              f'{len(catalog["files"])} entries, catalog SHA-256 {catalog["catalog_sha256"]}')
    else:
        result = verify(args.app, args.inputs)
        print(f'Verified {result["checked"]} entries, {result["links"]} links, '
              f'{result["bytes"]} bytes, manifest SHA-256 {result["manifest_sha256"]}')
        if args.inputs:
            count = result["snapshot_files"]
            print(f'{count} files matched the locked offline inputs' if count is not None else
                  'Bootstrap input folder: Ghidra verified, full snapshot comparison unavailable')


if __name__ == "__main__":
    main()
