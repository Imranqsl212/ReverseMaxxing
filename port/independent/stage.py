"""Assemble the desktop application from explicit, redistributable inputs."""
from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
PORT = HERE.parent
ROOT = PORT.parent


def service(dest):
    dest = Path(dest)
    package = dest / "reversemaxxing"
    package.mkdir(parents=True, exist_ok=True)
    for item in sorted((HERE / "service").glob("*.py")):
        shutil.copyfile(item, package / item.name)
    for name in ("program.py", "program_worker.py", "mac_ai.py"):
        shutil.copyfile(PORT / name, package / name)
    for name in ("server.py", "library.py", "migrate.py", "desktop.py"):
        shutil.copyfile(PORT / name, dest / name)


def examples(dest):
    import subprocess
    dest.mkdir(exist_ok=True)
    for source in (PORT / "demo.c", PORT / "receipt.c"):
        shutil.copyfile(source, dest / source.name)
    run = lambda *args: subprocess.run(args, check=True, cwd=ROOT)
    run("xcrun", "clang", "-arch", "x86_64", "-O0", "-Wl,-reproducible",
        "-mmacosx-version-min=14.0", "port/demo.c", "-o", dest / "add35-x86_64")
    # Build outside the bundle so dsymutil cannot pick up a previous Info.plist.
    # Keep relative paths in the debug map, relocations and DWARF.
    import os
    demo = "build/add35-arm64"
    run("xcrun", "clang", "-arch", "arm64", "-g", "-fdebug-compilation-dir=.", "-O0",
        "-mmacosx-version-min=14.0", "-c", "port/demo.c", "-o", "build/demo.o")
    subprocess.run(["xcrun", "clang", "-arch", "arm64", "-Wl,-reproducible",
                    "-Wl,-oso_prefix," + str(ROOT) + "/", "-mmacosx-version-min=14.0",
                    "build/demo.o", "-o", demo],
                   cwd=ROOT, check=True, env={**os.environ, "ZERO_AR_DATE": "1"})
    run("xcrun", "dsymutil", demo)
    run("/usr/bin/strip", "-S", demo)
    run("codesign", "--force", "--sign", "-", "--timestamp=none", demo)
    shutil.copy2(ROOT / demo, dest / "add35-arm64")
    shutil.copytree(ROOT / (demo + ".dSYM"), dest / "add35-arm64.dSYM", dirs_exist_ok=True)
    for name in ("tickets", "callers", "byte_map"):
        source = HERE / (name + ".c")
        shutil.copyfile(source, dest / source.name)
        obj = "build/" + name + ".o"
        run("xcrun", "clang", "-target", "x86_64-linux-gnu", "-O0", "-fno-stack-protector",
            "-c", source.relative_to(ROOT), "-o", obj)
        run("ld.lld", "-e", "main", obj, "-o", dest / name.replace("_", "-"))
    run("xcrun", "clang", "-target", "x86_64-pc-windows-msvc", "-O0", "-c",
        "port/receipt.c", "-o", "build/receipt.obj")
    run("lld-link", "/entry:main", "/nodefaultlib", "/subsystem:console", "/timestamp:0",
        "/out:build/receipt.exe", "build/receipt.obj")
    shutil.copyfile(ROOT / "build/receipt.exe", dest / "receipt.exe")


def web(dest, *, build=None):
    import subprocess
    import sys
    sys.path.insert(0, str(PORT))
    from form import draw
    if build is None:
        build = ROOT / "build"
    modules = build / "node_modules"
    ui = dest / "web"
    ui.mkdir(exist_ok=True)
    for name in ("boot.js", "app.js", "analysis-recovery.js", "app.css", "index.html", "studio.js", "studio.css",
                 "flow.js", "type-hints.js", "extensions.js", "extensions.css", "release-diff.js", "desktop.js",
                 "review-panel.js", "review-model.js",
                 "deep.js", "deep-model.js", "deep-inspector.js", "deep-questions.js", "deep-labels.js", "deep-classes.js", "deep.css",
                 "deep-call-context.js", "deep-call-checks.js",
                 "deep-action-words.js", "deep-action-search.js", "deep-action-picker.js",
                 "deep-export-layout.js",
                 "deep-operations.js", "deep-arguments.js", "deep-place.js", "deep-declarations.js", "deep-frame-route.js",
                 "deep-references.js", "deep-calculations.js", "width-model.js", "width-sample.js", "width-ui.js", "deep-switches.js", "deep-fragment.js",
                 "playground-lab.js", "playground-lab.css", "review.js", "reading.js",
                 "editor.js", "editor.css", "worksheet.js", "playground.js", "playground.css", "pipeline.js", "pipeline.css", "arithmetic.js",
                 "arithmetic.css", "debug.js", "debug.css", "findbytes.js", "runtime-worker.js", "runtime.js", "lessons.js"):
        shutil.copyfile(HERE / "web" / name, ui / name)
    shutil.copyfile(ROOT / "portable/web/build-review.js", ui / "build-review.js")
    for name in ("mark.svg", "interface.js", "example.js", "interface.css", "shell.css", "guide.css", "assistant.css"):
        shutil.copyfile(PORT / name, ui / name)
    draw(ui / "form.svg")
    shutil.copytree(ROOT / "shared/fonts", ui / "fonts", dirs_exist_ok=True)
    with (ui / "guide.js").open("wb") as output:
        subprocess.run(["node", PORT / "map-assets.cjs"], stdout=output, check=True)
    # Resolve imports solely from the pinned build tree.
    subprocess.run([modules / ".bin/esbuild", "--bundle", "--platform=browser", "--format=esm",
                    "--minify", "--legal-comments=inline",
                    '--define:process.env.NODE_ENV="production"', "--outfile=" + str(ui / "react.js")],
                   cwd=build, input=(HERE / "web/react.js").read_bytes(), check=True)
    for lib in ("react", "react-dom", "scheduler"):
        folder = dest / "licenses" / lib
        folder.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(modules / lib / "LICENSE", folder / "LICENSE")


def stage():
    import sys
    sys.path.insert(0, str(ROOT / "tools/mac"))
    from normalize import EXCLUDED
    build = ROOT / "build"
    dest = ROOT / "ReverseMaxxing.app/Contents/Resources"
    if not (dest / "engines/ghidra").is_dir() or (dest / "original").exists():
        raise SystemExit("Build in a new application directory using port/rebuild.sh")
    if not (dest / "python").exists():
        runtime = build / "runtime/cpython-3.12-macos-aarch64-none"
        (dest / "python/bin").mkdir(parents=True)
        shutil.copy2(runtime / "bin/python3.12", dest / "python/bin/python3.12")
        shutil.copytree(runtime / "lib", dest / "python/lib", ignore=shutil.ignore_patterns(
            "__pycache__", "*.pyc", ".DS_Store", "site-packages", "ensurepip",
            "idlelib", "tkinter", "_tkinter*", "turtledemo", "test"))
        newer = build / "engine122/packages"
        if newer.is_dir():
            # Never merge two PyGhidra releases. Other packages still come from
            # the complete verified base snapshot, including the JPype wheel.
            shutil.copytree(build / "packages", dest / "packages",
                            ignore=shutil.ignore_patterns(*EXCLUDED, "pyghidra", "pyghidra-3.1.0.dist-info"))
            for part in ("pyghidra", "pyghidra-3.2.0.dist-info"):
                shutil.copytree(newer / part, dest / "packages" / part)
        else:
            shutil.copytree(build / "packages", dest / "packages", ignore=shutil.ignore_patterns(*EXCLUDED))
    service(dest)
    shutil.copyfile(PORT / "bridge.js", dest / "bridge.js")
    for name in ("LICENSE", "NOTICE.md", "PRIVACY.md"):
        shutil.copyfile(ROOT / name, dest / name)
    examples(dest / "examples")
    web(dest)
    import editor_inputs
    editor_inputs.stage(build / "editor-inputs", dest)
    # Use a single classic worker to support the WebKit versions bundled on Mac.
    import subprocess
    worker = dest / "web/runtime-worker.js"
    packed = subprocess.check_output([build / "node_modules/.bin/esbuild", worker, "--bundle",
                                      "--platform=browser", "--format=iife", "--target=safari17"])
    worker.write_bytes(packed)


if __name__ == "__main__":
    stage()
