# SPDX-License-Identifier: MIT
"""Extract the reviewed Studio core from build 19. Never ship a local runtime kit."""
import argparse
import json
from pathlib import Path
import sys
import tempfile
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / 'tools/mac'))
sys.path.insert(0, str(ROOT / 'tools'))
from archives import receipt, sha256, write_zip
from package_source import files, has_private, reviewed_bytes

BASE = 'f8f13585c34aed0f9661e4b1cf174c015aad16c0f13bd3ed8bb16f9a8976b828'
NAME = 'ReverseMaxxing-Studio-macOS-arm64-Setup'
MAC = {'archives.py', 'editor.lock.json', 'inputs.lock.json', 'inputs.py', 'editor_inputs.py',
       'notices.py', 'normalize.py', 'dependencies.py', 'decoder.py', 'engine122.py', 'gnu.py'}


def included(name):
    if name in {'Info.plist', 'MacOS/ReverseMaxxing'}:
        return True
    if not name.startswith('Resources/'):
        return False
    entry = name[len('Resources/'):]
    if entry in {'LICENSE', 'NOTICE.md', 'PRIVACY.md', 'ReverseMaxxing.icns', 'server.py',
                 'library.py', 'migrate.py', 'bridge.js'}:
        return True
    if entry.startswith('examples/') or (entry.startswith('reversemaxxing/') and entry.endswith('.py')):
        return True
    if entry.startswith('web/') and not entry.startswith('web/languages/') and entry != 'web/runtime-worker.js':
        return True
    return entry in {f'licenses/{lib}/LICENSE' for lib in ('react', 'react-dom', 'scheduler')}


def put(path, data, executable=False):
    if has_private(data):
        raise ValueError('Local data in installer file: ' + path.name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('xb') as f:
        f.write(data)
    path.chmod(0o755 if executable else 0o644)


def prepare(base, dest):
    if sha256(base) != BASE:
        raise ValueError('Review the new Studio build before packaging it')
    with ZipFile(base) as z:
        for item in z.infolist():
            prefix = 'ReverseMaxxing.app/Contents/'
            name = item.filename.removeprefix(prefix)
            if item.is_dir() or name == item.filename or not included(name):
                continue
            if (item.external_attr >> 16) & 0o170000 != 0o100000 or '..' in Path(name).parts:
                raise ValueError('Unexpected installer member: ' + name)
            put(dest / 'core/Contents' / name, z.read(item), item.external_attr >> 16 & 0o111)
    for name, p in files().items():
        if (name.startswith(('port/', 'shared/fonts/')) or
                name in ('LICENSE', 'NOTICE.md', 'PRIVACY.md') or
                (name.startswith('tools/mac/') and p.name in MAC)):
            put(dest / 'source' / name, reviewed_bytes(p))
    for name in ['Install.command', 'setup.py', 'assemble.py', 'downloads.json', 'README.md']:
        put(dest / name, reviewed_bytes(HERE / name), name == 'Install.command')
    packages = json.loads((ROOT / 'port/package-lock.json').read_bytes())['packages']
    for lib in ('react', 'react-dom', 'scheduler'):
        spec = packages['node_modules/' + lib]
        metadata = dict(name=lib, version=spec['version'], license=spec['license'])
        put(dest / 'react-metadata' / lib / 'package.json', json.dumps(metadata, sort_keys=True).encode())
    contents = {str(p.relative_to(dest)): sha256(p) for p in dest.rglob('*') if p.is_file()}
    put(dest / 'contents.json', (json.dumps(contents, indent=2, sort_keys=True) + '\n').encode())
    print('Verified setup files:', len(contents))


def package(base, output):
    output.mkdir(exist_ok=True, parents=True)
    target = output / (NAME + '.zip')
    if target.exists() or Path(str(target) + '.sha256').exists():
        raise FileExistsError('Choose a new output directory')
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp) / NAME
        prepare(base, dest)
        write_zip(dest, target)
    receipt(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    package(args.base, args.output)
