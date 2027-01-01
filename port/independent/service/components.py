# SPDX-License-Identifier: MIT
"""Read-only local component discovery and explicit verification of the staged Resources tree.

No subprocesses, imports from the bundle, provider probes or access to library data.
The release builder uses the same file format and file reader as the running service.
"""
from email.parser import BytesHeaderParser
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import stat
import sys
import threading
from xml.parsers.expat import ExpatError

MANIFEST = "DEPENDENCIES.json"
SCHEMA = "rmx-kit-v1"
MAX_MANIFEST = 8 * 1024 * 1024
MAX_ISSUES = 30
_CHECK = threading.Lock()
_HEX = re.compile(r"[0-9a-f]{64}")
_VERSION = re.compile(r"[0-9]+(?:\.[0-9]+){0,5}(?:[-+][a-zA-Z0-9.-]+)?")
_GHIDRA = "engines/ghidra/Ghidra/"
_DECOMPILER = _GHIDRA + "Features/Decompiler/"
_WASI = ("wasi.js", "python-3.11.3.wasm", "python.fs", "wasmedge_quickjs.wasm",
         "lua.wasm", "clang.wasm", "wasm-ld.wasm", "clang.fs")
# First entry is the displayed path. Extra requirements make a partially copied
# runtime unavailable even if its launcher or version file survived.
REQUIRED = {
    "ghidra": (_GHIDRA + "application.properties", _DECOMPILER + "os/mac_arm_64/decompile",
               _DECOMPILER + "lib/Decompiler.jar", _GHIDRA + "Features/Base/lib/Base.jar"),
    "pyghidra": ("packages/pyghidra/__init__.py", "packages/_jpype.cpython-312-darwin.so"),
    "lief": ("packages/lief/_lief.so", "packages/lief/__init__.py"),
    "java": ("jre/bin/java", "jre/release", "jre/lib/modules", "jre/lib/server/libjvm.dylib"),
    "python": ("python/bin/python3.12", "python/lib/libpython3.12.dylib",
               "python/lib/python3.12/_sysconfigdata__darwin_darwin.py",
               "python/lib/python3.12/encodings/__init__.py"),
    "react": ("web/react.js",),
    "wasi": tuple("web/languages/" + name for name in _WASI) + ("licenses/editor/editor.lock.json",),
    "studio": ("web/index.html", "server.py", "library.py", "migrate.py", "bridge.js", "LICENSE",
               "NOTICE.md", "PRIVACY.md", "THIRD-PARTY.md") + tuple(
        "web/" + name for name in (
            "app.js", "analysis-recovery.js", "app.css", "boot.js", "studio.js", "studio.css", "guide.js", "guide.css",
            "assistant.css", "interface.js", "interface.css", "example.js", "shell.css", "editor.js",
            "editor.css", "worksheet.js", "playground.js", "playground.css", "pipeline.js", "pipeline.css",
            "playground-lab.js", "playground-lab.css", "review.js", "reading.js",
            "flow.js", "type-hints.js", "extensions.js", "extensions.css", "release-diff.js", "review-model.js", "review-panel.js", "build-review.js",
            "deep.js", "deep-inspector.js", "deep-model.js", "deep-questions.js", "deep-labels.js", "deep-classes.js", "deep.css",
            "deep-call-context.js", "deep-call-checks.js",
            "deep-action-picker.js", "deep-action-search.js", "deep-action-words.js", "deep-export-layout.js",
            "deep-references.js", "deep-calculations.js", "width-model.js", "width-sample.js", "width-ui.js", "deep-switches.js", "deep-fragment.js", "deep-operations.js",
            "deep-arguments.js",
            "deep-place.js", "deep-declarations.js", "deep-frame-route.js",
            "arithmetic.js", "arithmetic.css", "debug.js", "debug.css", "findbytes.js",
            "runtime.js", "runtime-worker.js", "lessons.js", "form.svg", "mark.svg")) + tuple(
        "reversemaxxing/" + name + ".py" for name in (
            "app", "components", "engine", "engine_worker", "copilot", "program", "mac_ai",
            "deep_addresses", "deep_api", "deep_calculations", "deep_integer", "deep_call_checks", "deep_call_context", "deep_calls",
            "deep_catalog", "deep_compare", "deep_context",
            "deep_cpp", "deep_declarations", "deep_dependencies", "deep_engine", "deep_engine_fragment",
            "deep_engine_cpp", "deep_engine_plt", "deep_engine_ranges", "deep_engine_symbols", "deep_engine_unwind",
            "deep_facts", "deep_facts_arguments", "deep_facts_flow", "deep_facts_layout", "deep_facts_observations",
            "deep_facts_pcode", "deep_facts_reads", "deep_facts_results", "deep_facts_trace", "deep_facts_windows",
            "deep_fragments", "deep_frame_route", "deep_graph", "deep_groups", "deep_index", "deep_inputs", "deep_labels",
            "deep_layout", "deep_export_layout", "deep_page_hints", "deep_preview",
            "deep_quality", "deep_registrations", "deep_report_roles", "deep_reports", "deep_revisions",
            "deep_performance", "deep_questions", "deep_ranges", "deep_runner", "deep_store", "deep_switches", "deep_value", "deep_views",
            "storage", "editor_runs", "workspace", "debug_session", "lesson_worker", "debug_compat",
            "__init__", "assembly", "config", "core15", "listing", "message_review", "models",
            "note_exchange", "pipeline_store", "program_worker", "project_io", "scripts",
            "source_check", "evidence", "study_sheet", "text_search", "type_info", "access_info",
            "integer_info", "dwarf_info", "source_map")),
}
EXECUTABLES = {REQUIRED["ghidra"][1], REQUIRED["python"][0], REQUIRED["java"][0]}
_MAC_REQUIRED = REQUIRED.copy()
_DESKTOP = None


def configure_desktop(target, resources):
    """Select the same required files in the installer and in its local server.

    Keep macOS as the default for the existing bundle exporter, including
    cross-platform audit tests that intentionally inspect an Apple bundle.
    """
    global _DESKTOP
    if target not in ("windows-x86_64", "linux-x86_64"):
        raise ValueError("Unsupported Studio desktop target")
    if not Path(resources).is_dir():
        raise ValueError("Expected a Studio resources directory")
    _DESKTOP = target
    windows = target == "windows-x86_64"
    REQUIRED.update(_MAC_REQUIRED)
    helper = "win_x86_64/decompile.exe" if windows else "linux_x86_64/decompile"
    REQUIRED["ghidra"] = (_GHIDRA + "application.properties", _DECOMPILER + "os/" + helper,
                          *REQUIRED["ghidra"][2:])
    jpype = "_jpype.cp312-win_amd64.pyd" if windows else "_jpype.cpython-312-x86_64-linux-gnu.so"
    REQUIRED["pyghidra"] = ("packages/pyghidra/__init__.py", "packages/" + jpype)
    REQUIRED["lief"] = ("packages/lief/_lief.pyd" if windows else "packages/lief/_lief.so",
                        "packages/lief/__init__.py")
    REQUIRED["java"] = ("jre/bin/java.exe" if windows else "jre/bin/java", "jre/release",
                        "jre/lib/modules", "jre/bin/server/jvm.dll" if windows else "jre/lib/server/libjvm.so")
    REQUIRED["python"] = (("python/python.exe", "python/python312.dll", "python/Lib/encodings/__init__.py")
                          if windows else ("python/bin/python3.12", "python/lib/libpython3.12.so.1.0",
                                           "python/lib/python3.12/encodings/__init__.py"))
    REQUIRED["studio"] += ("desktop.py", "web/desktop.js")
    EXECUTABLES.clear()
    EXECUTABLES.update((REQUIRED["ghidra"][1], REQUIRED["python"][0], REQUIRED["java"][0]))


DESCRIPTIONS = {
    "ghidra": ("Ghidra", ["decompile", "functions", "p-code", "parameters", "xref", "cfg", "High P-code", "local symbols"]),
    "pyghidra": ("PyGhidra", ["JVM", "Ghidra API"]),
    "lief": ("LIEF", ["metadata", "sections", "imports", "exports"]),
    "java": ("Java", ["Ghidra"]),
    "python": ("Python", ["Local API"]),
    "react": ("React", ["Studio UI"]),
    "wasi": ("Runno WASI", ["Python", "JavaScript", "Lua", "C", "C++"]),
    "studio": ("Studio", ["Интерфейс", "Локальная служба", "Учебные задания"]),
}


def _relative(name):
    return (isinstance(name, str) and 0 < len(name) < 1024 and name != "." and
            name.isprintable() and "\\" not in name and not name.startswith("/") and
            ".." not in name.split("/") and PurePosixPath(name).as_posix() == name)


def _read(root, name, limit=1024*1024):
    """Metadata only, never via an arbitrary symlink supplied to the viewer."""
    path = root / name
    if not _relative(name) or path.resolve(strict=True) != path:
        raise ValueError("Unexpected metadata path")
    if not stat.S_ISREG(path.lstat().st_mode) or path.stat().st_size > limit:
        raise ValueError("Invalid metadata file")
    with path.open("rb") as data:
        value = data.read(limit+1)
    if len(value) > limit:
        raise ValueError("Metadata file too large")
    return value


def application(root):
    try:
        metadata = plistlib.loads(_read(root.parent, "Info.plist", 65536))
        result = {"version": str(metadata["CFBundleShortVersionString"]), "build": str(metadata["CFBundleVersion"])}
    except (ExpatError, IndexError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("Invalid application metadata") from exc
    if not all(_VERSION.fullmatch(value) for value in result.values()):
        raise ValueError("Invalid application version")
    return result


def _version(root, key):
    paths = REQUIRED[key]
    if key == "python" and _DESKTOP:
        # The desktop entry point runs under the interpreter in this tree.
        return ".".join(map(str, sys.version_info[:3]))
    if key == "studio":
        return application(root)["version"]
    if key in ("pyghidra", "lief"):
        directory = root / "packages"
        if directory.resolve(strict=True) != directory:
            return None
        items = list(directory.glob(key + "-*.dist-info"))
        if len(items) != 1:
            return None
        raw = _read(root, f"packages/{items[0].name}/METADATA")
        data = BytesHeaderParser().parsebytes(raw)
        return data["Version"] if data.get("Name", "").lower() == key else None
    if key == "wasi":
        url = json.loads(_read(root, paths[-1]))["wasi.tgz"]["url"]
        return re.search(r"/wasi-([0-9.]+)\.tgz$", url).group(1)
    if key == "react":
        raw = _read(root, paths[0])
        # A minifier may rename the CommonJS export object. Require the
        # renderer's version and a matching package export in that case.
        renderer = re.search(rb'version:"(\d+\.\d+\.\d+)",rendererPackageName:"react-dom"', raw)
        if renderer:
            versions = re.findall(rb'\.version\s*=\s*"(\d+\.\d+\.\d+)"', raw)
            if set(versions) != {renderer[1]}:
                return None
            return renderer[1].decode("ascii")
    metadata, pattern = {
        "ghidra": (paths[0], rb"(?m)^application\.version=([0-9.]+)\s*$"),
        "java": ("jre/release", rb'(?m)^JAVA_VERSION="([0-9.]+)"\s*$'),
        "python": (REQUIRED["python"][2], rb"Python-(3\.12\.\d+)(?:/|\s)"),
        "react": ("web/react.js", rb'exports\.version\s*=\s*"(\d+\.\d+\.\d+)"'),
    }[key]
    found = re.search(pattern, _read(root, metadata))
    return found.group(1).decode("ascii") if found else None


def _present(root, name):
    try:
        path = root / name
        if path.resolve(strict=True) != path:
            return False
        info = path.lstat()
        return (stat.S_ISREG(info.st_mode) and info.st_size > 0
                and (name not in EXECUTABLES or _DESKTOP == "windows-x86_64" or bool(info.st_mode & 0o111)))
    except (OSError, RuntimeError):
        return False


def report(resources):
    """Quick availability, not a successful integrity check. Metadata reads only."""
    root = Path(resources).resolve()
    result = []
    for key, paths in REQUIRED.items():
        title, capabilities = DESCRIPTIONS[key]
        missing = [name for name in paths if not _present(root, name)]
        try:
            version = _version(root, key)
            if not isinstance(version, str) or not _VERSION.fullmatch(version):
                version = None
        except (OSError, ValueError, KeyError, AttributeError, TypeError, RuntimeError, plistlib.InvalidFileException):
            version = None
        installed = bool(version and not missing)
        result.append(dict(id=key, name=f"{title} {version}" if version else title, version=version,
                           path=paths[0], paths=list(paths), missing=missing, installed=installed, available=installed,
                           status="available" if installed else "unavailable",
                           capabilities=capabilities if installed else [], bundled=True,
                           install="Входит в комплект Studio." if installed else
                           "Проверьте целостность комплекта. При необходимости установите приложение заново."))
    return result


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def catalog_digest(catalog):
    return hashlib.sha256(encode({k: v for k, v in catalog.items() if k != "catalog_sha256"})).hexdigest()


def _raise(error):
    raise error


def _windows_files(root, expected):
    """The Windows release contains regular files and no reparse points.

    Windows has no fwalk or POSIX execute bits. Use a canonical kind for the
    three designated launchers on both the builder and the installed host.
    """
    root = Path(root).resolve(strict=True)
    files = {}
    folders = [root]
    while folders:
        folder = folders.pop()
        if folder.resolve(strict=True) != folder:
            raise ValueError("Unexpected link in desktop runtime")
        for path in folder.iterdir():
            name = path.relative_to(root).as_posix()
            if not _relative(name) or ":" in name:
                raise ValueError("Invalid desktop file name")
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError("Unexpected link in desktop runtime")
            if stat.S_ISDIR(info.st_mode):
                folders.append(path)
                continue
            if name == MANIFEST:
                continue
            if expected is not None and name not in expected:
                files[name] = {}
                continue
            if not stat.S_ISREG(info.st_mode) or path.resolve(strict=True) != path:
                raise ValueError("Unsupported file in desktop runtime")
            with path.open("rb") as source:
                before = os.fstat(source.fileno())
                if not stat.S_ISREG(before.st_mode) or not os.path.samestat(info, before):
                    raise ValueError("Desktop file changed before scan")
                digest = hashlib.file_digest(source, "sha256").hexdigest()
                after = os.fstat(source.fileno())
                if before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns:
                    raise ValueError("Desktop file changed during scan")
            files[name] = dict(kind="executable" if name in EXECUTABLES else "file",
                               size=after.st_size, sha256=digest)
    return files


def scan(root, expected=None):
    """Inventory files and relative links. Do not follow links or open unexpected devices."""
    if _DESKTOP == "windows-x86_64":
        return _windows_files(root, expected)
    files, links = {}, {}
    for folder, dirs, names, fd in os.fwalk(root, follow_symlinks=False, onerror=_raise):
        # fwalk reports links to directories among dirs even with follow_symlinks=False.
        names += [d for d in dirs if stat.S_ISLNK(os.stat(d, dir_fd=fd, follow_symlinks=False).st_mode)]
        for name in names:
            relative = (Path(folder) / name).relative_to(root).as_posix()
            if relative == MANIFEST:
                continue
            if not _relative(relative):
                raise ValueError("Invalid relative name")
            if expected is not None and relative not in expected:
                files[relative] = {}
                continue
            try:
                info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if stat.S_ISLNK(info.st_mode):
                    target = os.readlink(name, dir_fd=fd)
                    location = os.path.normpath(os.path.join(os.path.dirname(relative), target))
                    if not _relative(location) or os.path.isabs(target):
                        raise ValueError("External link")
                    links[relative] = location
                    value = os.fsencode(target)
                    files[relative] = dict(kind="link", size=len(value), sha256=hashlib.sha256(value).hexdigest())
                elif stat.S_ISREG(info.st_mode):
                    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                    with os.fdopen(os.open(name, flags, dir_fd=fd), "rb") as source:
                        before = os.fstat(source.fileno())
                        if not stat.S_ISREG(before.st_mode):
                            raise ValueError("Unexpected file type")
                        digest = hashlib.file_digest(source, "sha256").hexdigest()
                        after = os.fstat(source.fileno())
                        if before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns:
                            raise ValueError("File changed during scan")
                    kind = "executable" if after.st_mode & 0o111 else "file"
                    files[relative] = dict(kind=kind, size=after.st_size, sha256=digest)
                else:
                    raise ValueError("Unexpected file type")
            except (OSError, ValueError):
                if expected is None:
                    raise ValueError("Unreadable or unsupported file: " + relative) from None
                files[relative] = {}
    for name, target in links.items():
        if files.get(target, {}).get("kind") not in ("file", "executable"):
            if expected is None:
                raise ValueError("Unresolved internal link: " + name)
            files[name] = {}
    return files


def validate(catalog):
    """Validate structure before using any catalog data in a report."""
    if (set(catalog) != {"schema","application","locks","dependencies","files","catalog_sha256"} or
            set(catalog["application"]) != {"version","build"} or
            catalog["schema"] != SCHEMA or catalog_digest(catalog) != catalog["catalog_sha256"]
            or not all(_VERSION.fullmatch(catalog["application"][key]) for key in ("version", "build"))):
        raise ValueError("Invalid catalog")
    files = catalog["files"]
    if not isinstance(files, dict) or MANIFEST in files or not files or len(files) > 40000:
        raise ValueError("Invalid file list")
    for name, item in files.items():
        if (set(item) != {"kind","size","sha256"} or not _relative(name) or not _HEX.fullmatch(item["sha256"]) or
                item["kind"] not in ("file", "link", "executable") or type(item["size"]) is not int or item["size"] < 0):
            raise ValueError("Invalid entry")
    for paths in REQUIRED.values():
        if any(path not in files or not files[path]["size"] or files[path]["kind"] == "link" for path in paths):
            raise ValueError("Critical files missing from catalog")
    if any(files[name]["kind"] != "executable" for name in EXECUTABLES):
        raise ValueError("Non-executable launcher")
    if (not isinstance(catalog["locks"], dict) or
            not {"inputs.lock.json", "editor.lock.json", "requirements.txt", "package-lock.json",
                 "package.json", "snapshot", "snapshot_tree"} <= catalog["locks"].keys() or
            not all(_relative(name) and _HEX.fullmatch(value) for name, value in catalog["locks"].items()) or
            catalog["locks"]["editor.lock.json"] != files["licenses/editor/editor.lock.json"]["sha256"]):
        raise ValueError("Invalid lock references")
    if not isinstance(catalog["dependencies"], list) or not 0 < len(catalog["dependencies"]) < 500:
        raise ValueError("Invalid dependency list")
    dependency_names = set()
    for row in catalog["dependencies"]:
        if (set(row) != {"name","version","license","source","path","notice","sha256"} or
                not all(isinstance(row[key], str) and 0 < len(row[key]) < 200 and row[key].isprintable()
                    for key in ("name", "version", "license", "source")) or
                row["path"] not in files or row["notice"] not in files or
                files[row["path"]]["sha256"] != row["sha256"] or row["name"] in dependency_names):
            raise ValueError("Invalid dependency")
        dependency_names.add(row["name"])


def _compare(root, catalog, manifest_hash):
    expected = catalog["files"]
    actual = scan(root, expected)
    issues = []
    try:
        if application(root) != catalog["application"]:
            issues.append({"path": "Info.plist", "reason": "version"})
    except (OSError, ValueError, KeyError, TypeError, plistlib.InvalidFileException):
        issues.append({"path": "Info.plist", "reason": "version"})
    for name in sorted(set(expected) | set(actual)):
        old, new = expected.get(name), actual.get(name)
        if old == new:
            continue
        if old is None:
            reason = "unexpected"
        elif new is None:
            reason = "missing"
        elif not new:
            reason = "unreadable"
        elif old["kind"] != new["kind"]:
            reason = "type"
        else:
            reason = "changed"
        issues.append(dict(path=name, reason=reason, expected=(old or {}).get("sha256"),
                           actual=(new or {}).get("sha256")))
    checked = [item for item in actual.values() if item]
    return dict(status="mismatch" if issues else "verified", verified=not issues, files=len(expected),
                checked=len(checked), links=sum(item["kind"] == "link" for item in checked),
                bytes=sum(item["size"] for item in checked if item["kind"] != "link"),
                mismatches=len(issues), issues=issues[:MAX_ISSUES], manifest=MANIFEST,
                manifest_sha256=manifest_hash, schema=SCHEMA, catalog_sha256=catalog["catalog_sha256"],
                application=catalog["application"], dependencies=catalog["dependencies"], locks=catalog["locks"])


def check(resources):
    """One explicit disk pass. Render failures as unavailable, never as an empty success."""
    if not _CHECK.acquire(blocking=False):
        return {"status": "busy", "verified": False}
    try:
        root = Path(resources).resolve()
        try:
            data = _read(root, MANIFEST, MAX_MANIFEST)
            catalog = json.loads(data)
            validate(catalog)
            if data != encode(catalog):
                raise ValueError("Noncanonical manifest")
        except FileNotFoundError:
            return {"status": "missing_manifest", "verified": False}
        except (ValueError, KeyError, TypeError, AttributeError, OSError, RuntimeError, OverflowError):
            return {"status": "invalid_manifest", "verified": False}
        try:
            return _compare(root, catalog, hashlib.sha256(data).hexdigest())
        except (OSError, ValueError, RuntimeError):
            return {"status": "unreadable", "verified": False}
    finally:
        _CHECK.release()
