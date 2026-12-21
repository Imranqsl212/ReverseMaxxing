"""Stage the pinned Ghidra runtime, C++ sources and Python wheel for Studio."""
import hashlib
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'ReverseMaxxing.app/Contents/Resources'
BUILD = ROOT / 'build'
SDK = BUILD / 'ghidra-12.1.4'
CPP = 'Ghidra/Features/Decompiler/src/decompile/cpp/'
WHEEL = 'Ghidra/Features/PyGhidra/pypkg/dist/pyghidra-3.1.0-py3-none-any.whl'
# Retain the standalone server wrapper for input fingerprinting only. The upstream
# module explicitly excludes this directory from data search.
SERVER_WRAPPER = 'Ghidra/Features/GhidraServer/data/yajsw-stable-13.18/'
FINGERPRINT = '6033e43fb55f8b81290f068d7f08f6fbb22770540f71e15798a6207e3af4caae'


def destination(name):
    if name.startswith(CPP):
        return BUILD / 'cpp' / name.removeprefix(CPP)
    if name == WHEEL:
        return BUILD / Path(name).name
    if name.startswith(('Ghidra/', 'GPL/', 'support/', 'licenses/', 'LICENSE', 'NOTICE', 'DISCLAIMER')):
        if any(part in name for part in ('/os/', '/src/', '/pypkg/', '/sevenzipnativelibs/')):
            return
        if not name.endswith(('.dll', '.exe', '.bat', '.tar.gz', '-src.zip', '.whl')):
            return OUT / 'engines/ghidra' / name


def selected_files(source):
    source = source.expanduser().resolve(strict=True)
    digest = hashlib.sha256()
    files = []
    # The lock was created with POSIX ordering. WindowsPath comparisons fold
    # case, which would change the digest for exactly the same files.
    for path in sorted(source.rglob('*'), key=lambda p: p.relative_to(source).parts):
        if path.is_symlink():
            raise ValueError(f'Unexpected symlink in engine inputs: {path}')
        if not path.is_file() or path.name == '.DS_Store':
            continue
        name = path.relative_to(source).as_posix()
        target = destination(name)
        if target is None:
            continue
        digest.update(name.encode() + b'\0')
        digest.update(hashlib.sha256(path.read_bytes()).digest())
        files.append((path, name))
    if digest.hexdigest() != FINGERPRINT:
        raise ValueError('Expected the pinned Ghidra 12.1.4 build inputs with PyGhidra 3.1.0.')
    return files


def stage_engine(source):
    files = selected_files(source)
    omitted = 0
    for path, name in files:
        if name.startswith(SERVER_WRAPPER):
            omitted += 1
            continue
        target = destination(name)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
    print(f'Validated {len(files)} Ghidra inputs, staged {len(files) - omitted}, omitted {omitted} server files.')


if __name__ == '__main__':
    stage_engine(Path(sys.argv[1]) if len(sys.argv) > 1 else SDK)
