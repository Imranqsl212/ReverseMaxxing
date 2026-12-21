# SPDX-License-Identifier: MIT
"""Second setup stage. Runs with the verified private CPython in a fresh directory."""
from pathlib import Path, PurePosixPath
import shutil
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


def run(*args):
    subprocess.run(args, check=True)


def copy_member(archive, item, name, base):
    p = PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts or not p.parts or '\\' in name:
        raise ValueError('Invalid ZIP member: ' + name)
    target = base / p
    target.parent.mkdir(parents=True, exist_ok=True)
    with archive.open(item) as src, target.open('xb') as dst:
        shutil.copyfileobj(src, dst)
    if item.external_attr >> 16 & 0o111:
        target.chmod(0o755)


def engine(unpack):
    source = BUILD / 'ghidra-12.1.4'
    with zipfile.ZipFile(FILES / 'ghidra.zip') as archive:
        for item in archive.infolist():
            name = item.filename.partition('/')[2]
            if name and not item.is_dir() and unpack.destination(name) is not None:
                copy_member(archive, item, name, source)
    unpack.stage_engine(source)
    print('Building the native Ghidra helper. This can take several minutes.', flush=True)
    run(sys.executable, '-B', 'port/decompiler.py')


def service(unpack, normalize):
    dest = RES / 'python'
    (dest / 'bin').mkdir(parents=True)
    shutil.copy2(WORK / 'python/bin/python3.12', dest / 'bin/python3.12')
    # Only the interpreter and its standard library are required by the service.
    (dest / 'lib').mkdir()
    shutil.copy2(WORK / 'python/lib/libpython3.12.dylib', dest / 'lib')
    shutil.copytree(WORK / 'python/lib/python3.12', dest / 'lib/python3.12', ignore=shutil.ignore_patterns(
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
    normalize.normalize_python(dest, standalone=True)
    normalize.normalize_records(packages)


def java(inputs):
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
    tool = BUILD / 'esbuild'
    with tarfile.open(FILES / 'esbuild.tgz') as package:
        tool.write_bytes(package.extractfile('package/bin/esbuild').read())
    tool.chmod(0o755)
    worker = RES / 'web/runtime-worker.js'
    shutil.copyfile(WORK / 'port/independent/web/runtime-worker.js', worker)
    bundled = subprocess.check_output([tool, worker, '--bundle', '--platform=browser',
                                       '--format=iife', '--target=safari17'])
    worker.write_bytes(bundled)


def main():
    if not FILES.is_dir() or APP.exists() or BUILD.exists():
        raise ValueError('Run Install.command from the extracted Studio installer.')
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
    (APP / 'Contents/MacOS/ReverseMaxxing').chmod(0o755)
    sys.path[:0] = [str(WORK / 'tools/mac'), str(WORK / 'port')]
    import dependencies
    import editor_inputs
    import inputs
    import normalize
    import notices
    import unpack

    print('Preparing the local runtimes and editor.', flush=True)
    java(inputs)
    editor(editor_inputs)
    engine(unpack)
    service(unpack, normalize)
    print('Verifying the application and its component catalog.', flush=True)
    notices.generate(APP)
    dependencies.generate(APP)
    dependencies.verify(APP)
    run('/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', APP)
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', APP)


if __name__ == '__main__':
    main()
