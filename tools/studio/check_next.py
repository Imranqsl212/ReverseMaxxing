# SPDX-License-Identifier: MIT
"""Check locally built Studio launchers and embedded kits without executing them."""
import argparse
from io import BytesIO
import json
from pathlib import Path
import plistlib
import struct
import sys
from tarfile import open as tar_open
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_next import HELPER, HERE, ROOT, TARGETS, downloads, included, sha256
from package import files, has_private, MAC
from setup import validate, verify


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def kit_from_binary(data):
    # The build uses a ZIP without comments or ZIP64 in the read-only Go payload.
    marker = data.rfind(b'PK\x05\x06')
    while marker >= 0:
        if marker + 22 <= len(data):
            length, offset, comment = struct.unpack_from('<IIH', data, marker + 12)
            start = marker - length - offset
            if not comment and start > 0 and data[start:start+4] == b'PK\x03\x04':
                return ZipFile(BytesIO(data[start:marker+22]))
        marker = data.rfind(b'PK\x05\x06', 0, marker)
    raise ValueError('No embedded setup kit')


def launcher(path, target):
    name = 'ReverseMaxxing-Studio-Next-' + target
    if target == 'linux-x86_64':
        with path.open('rb') as stream:
            require(stream.read(8) == bytes.fromhex('1f8b080000000000'), 'Unexpected gzip metadata')
        with tar_open(path, 'r:gz') as archive:
            for item in archive:
                require(not (item.uid or item.gid or item.uname or item.gname or item.pax_headers)
                        and item.mtime == 1704067200 and (item.isfile() or item.isdir()),
                        'Unexpected owner, time or type in Linux archive')
            exe = archive.getmember(name + '/ReverseMaxxing-Studio')
            require(exe.isfile() and exe.mode & 0o111, 'Missing Linux executable')
            data = archive.extractfile(exe).read()
            require(data[:5] == b'\x7fELF\x02' and data[18:20] == b'\x3e\x00', 'Expected ELF x86-64')
    else:
        with ZipFile(path) as archive:
            require(archive.testzip() is None, 'Invalid ZIP member')
            if target == 'macos-arm64':
                data = archive.read(name + '/ReverseMaxxing Studio.app/Contents/MacOS/ReverseMaxxing')
                require(data[:8] == bytes.fromhex('cffaedfe0c000001'), 'Expected arm64 Mach-O')
            else:
                data = archive.read(name + '/ReverseMaxxing-Studio.exe')
                pe, = struct.unpack_from('<I', data, 60)
                require(data[:2] == b'MZ' and data[pe:pe+6] == b'PE\0\0\x64\x86', 'Expected Windows x64 PE')
    return data


def check(path, target, cache):
    receipt = Path(str(path) + '.sha256').read_text().strip()
    require(receipt == f'{sha256(path)}  {path.name}', 'Archive digest mismatch')
    with kit_from_binary(launcher(path, target)) as kit:
        require(kit.testzip() is None, 'Embedded ZIP checksum mismatch')
        names = [m.filename for m in kit.infolist() if not m.is_dir()]
        require(len(names) == len(set(x.casefold() for x in names)), 'Duplicate payload entries')
        require(kit.read('target.txt').decode() == target, 'Wrong target')
        require(kit.read('assemble.py') == (HERE / 'assemble.py').read_bytes(), 'Stale assembler')
        require(plistlib.loads(kit.read('core/Contents/Info.plist')) ==
                plistlib.loads((ROOT / 'port/Info.plist').read_bytes()), 'Release identity mismatch')
        mac = target == 'macos-arm64'
        require(('core/Contents/MacOS/ReverseMaxxing' in names) == mac, 'Unexpected native UI')
        require(('decompile' in names) == mac, 'Unexpected helper')
        if mac:
            import hashlib
            require(hashlib.sha256(kit.read('decompile')).hexdigest() == HELPER, 'Unreviewed helper')
        for name, p in files().items():
            if (name.startswith(('port/', 'shared/fonts/')) or name in ('LICENSE', 'NOTICE.md', 'PRIVACY.md', 'portable/web/build-review.js')
                    or (name.startswith('tools/mac/') and p.name in MAC)):
                require(kit.read('source/' + name) == p.read_bytes(), 'Source mismatch ' + name)
        for name in names:
            if name.startswith('core/Contents/'):
                relative = name.removeprefix('core/Contents/')
                require(included(relative) or relative == 'Resources/desktop.py', 'Unexpected payload ' + relative)
            require(not has_private(kit.read(name)), 'Private data found in ' + name)
        pins = downloads(target)
        require(json.loads(kit.read('downloads.json')) == pins, 'Download catalog mismatch')
        for name, spec in pins.items():
            validate(name, spec)
            if cache is not None:
                verify(cache / name, spec)
        print(target, len(names), 'payload files,', len(pins), 'vendor records,',
              'cache verified' if cache else 'no cache supplied')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--target', choices=TARGETS)
    parser.add_argument('--cache', type=Path)
    args = parser.parse_args()
    if args.cache and not args.target:
        parser.error('Choose --target for a platform-specific --cache')
    for target in [args.target] if args.target else TARGETS:
        suffix = '.tar.gz' if target == 'linux-x86_64' else '.zip'
        check(args.directory / ('ReverseMaxxing-Studio-Next-' + target + suffix), target, args.cache)
