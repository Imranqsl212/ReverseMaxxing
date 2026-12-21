# SPDX-License-Identifier: MIT
"""Stage the two desktop CI kits from a pinned Studio 21 archive and this checkout.

Run from the repository root on Linux or macOS. No installed Python, Java or
analysis runtime is distributed. A release still requires the clean Mac build.
"""
import argparse
import ast
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sys
import tempfile

ROOT = Path.cwd().resolve()
sys.path.insert(0, str(ROOT / 'tools/studio'))
from build_next import build, downloads, included, put, sha256
from check_next import check, kit_from_binary, launcher, require
from package import files, reviewed_bytes

SEEDS = {
    'f590fbf4aceac1f74fefe78314e5c4ecd7d27dd5dba48bf6be46ddc404583090': 'windows-x86_64',
    '9596b43828b32cfb0db2ab7942aaaca6bba682ca4d568225e8e805d38901d1af': 'macos-arm64',
}
SUFFIXES = {'windows-x86_64': '.zip', 'linux-x86_64': '.tar.gz'}


def stage_plan(code):
    """Allow additions to the static list of copied files, preserving other staging logic."""
    tree = ast.parse(code)
    web = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'web')
    loop = next(n for n in web.body if isinstance(n, ast.For))
    resources = ast.literal_eval(loop.iter)
    require(isinstance(resources, tuple) and len(set(resources)) == len(resources)
            and all(Path(name).name == name for name in resources), 'Unexpected web stage list')
    loop.iter = ast.Tuple(elts=[], ctx=ast.Load())
    return ast.dump(tree), set(resources)


def refresh(seed, app):
    # Reuse only the public kit's immutable examples and generated assets.
    target = SEEDS.get(sha256(seed))
    require(target is not None, 'Expected a pinned Studio 21 ZIP')
    with kit_from_binary(launcher(seed, target)) as kit:
        require(kit.testzip() is None and kit.read('target.txt').decode() == target, 'Unexpected kit')
        require(json.loads(kit.read('downloads.json')) == downloads(target), 'Vendor inputs changed')
        source = files()
        originals = {i.filename[7:]: kit.read(i) for i in kit.infolist()
                     if not i.is_dir() and i.filename.startswith('source/')}
        # Fail closed when a generated input or staging rule has changed.
        changed = {name for name, old in originals.items()
                   if name not in source or reviewed_bytes(source[name]) != old}
        stage = 'port/independent/stage.py'
        old_plan, old_web = stage_plan(originals[stage])
        plan, web = stage_plan(reviewed_bytes(source[stage]))
        require(plan == old_plan and old_web <= web, 'New staging logic requires a clean Mac build')
        changed.discard(stage)
        replacements = {
            'port/Info.plist': 'Info.plist',
            'portable/web/build-review.js': 'Resources/web/build-review.js',
        }
        for name in ('LICENSE', 'NOTICE.md', 'PRIVACY.md', 'port/bridge.js',
                     'port/desktop.py', 'port/server.py', 'port/migrate.py', 'port/library.py'):
            replacements[name] = 'Resources/' + Path(name).name
        for name in ('port/program.py', 'port/program_worker.py', 'port/mac_ai.py'):
            replacements[name] = 'Resources/reversemaxxing/' + Path(name).name
        for name in source:
            if name.startswith('port/independent/service/') and name.endswith('.py'):
                replacements[name] = 'Resources/reversemaxxing/' + Path(name).name
        for name in web - {'runtime-worker.js'}:
            replacements['port/independent/web/' + name] = 'Resources/web/' + name
        require(not (changed - replacements.keys()), 'Modified generated inputs require a clean Mac build')
        mapping = {v: k for k, v in replacements.items()}
        require(len(mapping) == len(replacements), 'Ambiguous source mapping')
        for item in kit.infolist():
            if item.is_dir() or not item.filename.startswith('core/Contents/'):
                continue
            name = item.filename.removeprefix('core/Contents/')
            if name == 'MacOS/ReverseMaxxing':
                continue
            require((included(name) or name == 'Resources/desktop.py')
                    and '..' not in PurePosixPath(name).parts and not name.startswith('/'),
                    'Unexpected seed component')
            data = kit.read(item)
            if name in mapping:
                path = mapping.pop(name)
                require(originals[path] == data, 'Seed source and resource disagree')
                data = reviewed_bytes(source[path])
            put(app / 'Contents' / name, data, bool(item.external_attr >> 16 & 0o111))
        for name, path in mapping.items():
            require((name.startswith('Resources/reversemaxxing/') or Path(name).name in web - old_web)
                    and path not in originals, 'Missing original resource')
            put(app / 'Contents' / name, reviewed_bytes(source[path]))
        print('Refreshed', len(replacements), 'source-backed files using', target, 'seed')


def kit_digest(archive, target):
    # Compare logical payloads across hosts independently of ZIP compression or Go linker.
    with kit_from_binary(launcher(archive, target)) as kit:
        records = sorted((i.filename, i.external_attr >> 16, hashlib.sha256(kit.read(i)).hexdigest())
                         for i in kit.infolist() if not i.is_dir())
    return hashlib.sha256(json.dumps(records, separators=(',', ':')).encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('seed', type=Path)
    parser.add_argument('out', type=Path, help='New directory')
    parser.add_argument('--target', choices=SUFFIXES)
    parser.add_argument('--compare', type=Path, help='Compare every kit member against full clean packaging')
    args = parser.parse_args()
    require(os.name == 'posix', 'Build on a POSIX runner to preserve executable permissions')
    out = args.out.resolve()
    with tempfile.TemporaryDirectory(prefix='studio-ci-') as temporary:
        app = Path(temporary).resolve() / 'ReverseMaxxing.app'
        refresh(args.seed, app)
        out.mkdir(parents=True, exist_ok=False)
        for target in ([args.target] if args.target else SUFFIXES):
            build(app, out, target)
            archive = out / ('ReverseMaxxing-Studio-Next-' + target + SUFFIXES[target])
            check(archive, target, None)
            digest = kit_digest(archive, target)
            print(target, 'logical kit SHA-256', digest)
            if args.compare:
                other = args.compare / archive.name
                require(digest == kit_digest(other, target), 'CI kit differs from clean build')
                print(target, 'clean kit matches. Archive bytes identical:', sha256(archive) == sha256(other))


if __name__ == '__main__':
    main()
