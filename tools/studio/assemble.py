# SPDX-License-Identifier: MIT
"""Second setup stage. Runs with the verified private CPython in a fresh directory."""
from pathlib import Path, PurePosixPath, PureWindowsPath
import shutil
import stat
import subprocess
import sys
import tarfile
import zipfile

KIT = Path(__file__).resolve().parent
WORK = Path.cwd()
FILES = WORK / 'verified'
APP = WORK / 'ReverseMaxxing.app'
RES = APP / 'Contents/Resources'
BUILD = WORK / 'build'
TARGET_FILE = KIT / 'target.txt'
TARGET = TARGET_FILE.read_text(encoding='utf-8').strip() if TARGET_FILE.is_file() else 'macos-arm64'
if TARGET not in ('macos-arm64', 'linux-x86_64', 'windows-x86_64'):
    raise ValueError('Unsupported Studio target')
DECOMPILER = 'Ghidra/Features/Decompiler/os/'


def run(*args):
    subprocess.run(args, check=True)


def copy_member(archive, item, name, base):
    p = PurePosixPath(name)
    if (p.is_absolute() or '..' in p.parts or not p.parts or '\\' in name or ':' in name
            or p.as_posix() != name or item.orig_filename != item.filename
            or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
            or any(part.endswith(('.', ' ')) or PureWindowsPath(part).is_reserved() for part in p.parts)):
        raise ValueError('Invalid ZIP member: ' + name)
    target = base / p
    target.parent.mkdir(parents=True, exist_ok=True)
    with archive.open(item) as src, target.open('xb') as dst:
        shutil.copyfileobj(src, dst)
    if item.external_attr >> 16 & 0o111:
        target.chmod(0o755)


def engine(unpack):
    source = BUILD / 'ghidra-12.1.4'
    native = {
        'linux-x86_64': DECOMPILER + 'linux_x86_64/decompile',
        'windows-x86_64': DECOMPILER + 'win_x86_64/decompile.exe',
        'macos-arm64': DECOMPILER + 'mac_arm_64/decompile',
    }[TARGET]
    with zipfile.ZipFile(FILES / 'ghidra.zip') as archive:
        for item in archive.infolist():
            name = item.filename.partition('/')[2]
            if name and not item.is_dir() and unpack.destination(name) is not None:
                copy_member(archive, item, name, source)
        if TARGET != 'macos-arm64':
            # Keep the common Ghidra fingerprint unchanged. The platform helper
            # is a separate member of the already verified upstream archive.
            helper = archive.getinfo('ghidra_12.1.4_PUBLIC/' + native)
            copy_member(archive, helper, native, RES / 'engines/ghidra')
    unpack.stage_engine(source)
    executable = RES / 'engines/ghidra' / native
    if TARGET == 'macos-arm64':
        if TARGET_FILE.is_file():
            executable.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(KIT / 'decompile', executable)
        else:
            print('Building the native Ghidra helper. This can take several minutes.', flush=True)
            run(sys.executable, '-B', 'port/decompiler.py')
    executable.chmod(0o755)


def service(unpack, normalize):
    dest = RES / 'python'
    source = WORK / 'python'
    dest.mkdir()
    if TARGET == 'windows-x86_64':
        for name in ('python.exe', 'python3.dll', 'python312.dll', 'vcruntime140.dll',
                     'vcruntime140_1.dll', 'LICENSE.txt'):
            shutil.copy2(source / name, dest / name)
        shutil.copytree(source / 'DLLs', dest / 'DLLs', ignore=shutil.ignore_patterns(
            '_test*', '_ctypes_test*', '_tkinter*', 'tcl86t.dll', 'tk86t.dll'))
        library = 'Lib'
    else:
        (dest / 'bin').mkdir()
        shutil.copy2(source / 'bin/python3.12', dest / 'bin/python3.12')
        (dest / 'bin/python3.12').chmod(0o755)
        (dest / 'lib').mkdir()
        runtime = 'libpython3.12.dylib' if TARGET == 'macos-arm64' else 'libpython3.12.so.1.0'
        shutil.copy2(source / 'lib' / runtime, dest / 'lib')
        library = 'lib/python3.12'
    shutil.copytree(source / library, dest / library, ignore=shutil.ignore_patterns(
        '__pycache__', '*.pyc', '.DS_Store', 'site-packages', 'ensurepip',
        'idlelib', 'tkinter', '_tkinter*', 'turtledemo', 'test'))
    packages = RES / 'packages'
    for path in [*sorted(FILES.glob('*.whl')), BUILD / Path(unpack.WHEEL).name]:
        with zipfile.ZipFile(path) as wheel:
            for item in wheel.infolist():
                if not item.is_dir():
                    if '.data/' in item.filename:
                        raise ValueError('Unexpected wheel layout')
                    copy_member(wheel, item, item.filename, packages)
    if TARGET == 'macos-arm64':
        normalize.normalize_python(dest, standalone=True)
    normalize.normalize_records(packages)


def java(inputs):
    jre = RES / 'jre'
    package = 'jdk-21.0.12.1+1-jre'
    if TARGET == 'windows-x86_64':
        with zipfile.ZipFile(FILES / 'jre.zip') as archive:
            for item in archive.infolist():
                if item.is_dir():
                    continue
                if not item.filename.startswith(package + '/'):
                    raise ValueError('Unexpected Java archive layout')
                copy_member(archive, item, item.filename.removeprefix(package + '/'), jre)
        return
    if TARGET == 'linux-x86_64':
        # The upstream legal directory contains relative symlinks. Keep their
        # targets confined to the extracted JRE, including after relocation.
        stage = BUILD / 'java'
        stage.mkdir()
        with tarfile.open(FILES / 'jre.tar.gz') as archive:
            for entry in archive:
                if not PurePosixPath(entry.name).is_relative_to(package):
                    raise ValueError('Unexpected Java archive layout')
                archive.extract(entry, stage, filter='data')
        (stage / package).rename(jre)
        return
    run('/usr/bin/tar', '-xzf', FILES / 'jdk.tar.gz')
    jlink = WORK / 'jdk-21.0.12.1+1/Contents/Home/bin/jlink'
    run(jlink, '--add-modules', inputs.JLINK_MODULES, '--no-header-files', '--no-man-pages',
        '--strip-debug', '--compress=zip-6', '--output', RES / 'jre')


def editor(editor_inputs):
    base = BUILD / 'editor-inputs'
    base.mkdir()
    for name in editor_inputs.ASSETS:
        shutil.copyfile(FILES / name, base / name)
    editor_inputs.stage(base, RES)
    # The historical editor lock calls LLVM's license clang-LICENSE. Keep both texts.
    shutil.copyfile(FILES / 'clang-8.0.1-LICENSE', RES / 'licenses/clang-8.0.1-LICENSE')
    shutil.copyfile(KIT / 'downloads.json', RES / 'licenses/studio-downloads.json')
    windows = TARGET == 'windows-x86_64'
    tool = BUILD / ('esbuild.exe' if windows else 'esbuild')
    with tarfile.open(FILES / 'esbuild.tgz') as package:
        tool.write_bytes(package.extractfile('package/esbuild.exe' if windows else 'package/bin/esbuild').read())
    tool.chmod(0o755)
    worker = RES / 'web/runtime-worker.js'
    shutil.copyfile(WORK / 'port/independent/web/runtime-worker.js', worker)
    bundled = subprocess.check_output([tool, worker, '--bundle', '--platform=browser',
                                       '--format=iife', '--target=safari17'])
    worker.write_bytes(bundled)


def main():
    if not FILES.is_dir() or APP.exists() or BUILD.exists():
        raise ValueError('Run setup from the extracted Studio installer in a fresh workspace.')
    ignore = shutil.ignore_patterns('.DS_Store')
    for path in (KIT / 'source').iterdir():
        if path.name == '.DS_Store':
            continue
        if path.is_dir():
            shutil.copytree(path, WORK / path.name, ignore=ignore)
        else:
            shutil.copyfile(path, WORK / path.name)
    shutil.copytree(KIT / 'core', APP, ignore=ignore)
    shutil.copytree(KIT / 'react-metadata', BUILD / 'node_modules', ignore=ignore)
    if TARGET == 'macos-arm64':
        (APP / 'Contents/MacOS/ReverseMaxxing').chmod(0o755)
    sys.path[:0] = [str(WORK / 'tools/mac'), str(WORK / 'port')]
    import dependencies
    import editor_inputs
    import inputs
    import normalize
    import notices
    import unpack

    if TARGET != 'macos-arm64':
        dependencies.components.configure_desktop(TARGET, RES)

    print('Preparing the local runtimes and editor.', flush=True)
    java(inputs)
    editor(editor_inputs)
    engine(unpack)
    service(unpack, normalize)
    print('Verifying the application and its component catalog.', flush=True)
    notices.generate(APP)
    dependencies.generate(APP)
    dependencies.verify(APP)
    if TARGET == 'macos-arm64':
        run('/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', APP)
        run('/usr/bin/codesign', '--verify', '--deep', '--strict', APP)


if __name__ == '__main__':
    main()
