# SPDX-License-Identifier: MIT
"""Build standalone launchers. Only run on a fresh, locally built, validated Studio app."""
import argparse
import gzip
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from package import MAC, ROOT, included, files, put, receipt, reviewed_bytes, sha256, write_zip
import dependencies

TARGETS = {'linux-x86_64': ('linux', 'amd64'), 'windows-x86_64': ('windows', 'amd64'),
           'macos-arm64': ('darwin', 'arm64')}
HELPER = '5560abd4c92e3d1b2288b2f8dd6ad67c68a248add8095014f1334a8af1e56967'


def write_linux(release, archive):
    """Keep installation permissions, omit the builder's account and local timestamps."""
    def portable(info):
        if not (info.isfile() or info.isdir()):
            raise ValueError('Unexpected installer entry ' + info.name)
        info.uid = info.gid = 0
        info.uname = info.gname = ''
        info.mtime = 1704067200
        info.pax_headers = {}
        info.mode = 0o755 if info.isdir() or info.mode & 0o111 else 0o644
        return info

    with archive.open('xb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as out:
            out.add(release, arcname=release.name, filter=portable)


def downloads(target):
    base = json.loads((HERE / 'downloads.json').read_bytes())
    if target != 'macos-arm64':
        overrides = json.loads((HERE / 'platforms.json').read_bytes())[target]
        base = {k: v for k, v in base.items() if k not in ('jdk.tar.gz', 'python.tar.gz', 'esbuild.tgz')
                and 'macosx_' not in k} | overrides
    return base


def payload(app, dest, target):
    contents = app / 'Contents'
    for p in sorted(contents.rglob('*')):
        name = p.relative_to(contents).as_posix()
        if not p.is_file() or not (included(name) or name == 'Resources/desktop.py'):
            continue
        if target != 'macos-arm64' and name.startswith('MacOS/'):
            continue
        put(dest / 'core/Contents' / name, reviewed_bytes(p), bool(p.stat().st_mode & 0o111))
    for name, p in files().items():
        if (name.startswith(('port/', 'shared/fonts/')) or name in ('LICENSE', 'NOTICE.md', 'PRIVACY.md', 'portable/web/build-review.js')
                or (name.startswith('tools/mac/') and p.name in MAC)):
            put(dest / 'source' / name, reviewed_bytes(p))
    put(dest / 'target.txt', target.encode())
    put(dest / 'downloads.json', (json.dumps(downloads(target), indent=2, sort_keys=True) + '\n').encode())
    put(dest / 'assemble.py', reviewed_bytes(HERE / 'assemble.py'))
    if target == 'macos-arm64':
        helper = contents / 'Resources/engines/ghidra/Ghidra/Features/Decompiler/os/mac_arm_64/decompile'
        if sha256(helper) != HELPER:
            raise ValueError('Review the native Ghidra helper before including it')
        put(dest / 'decompile', reviewed_bytes(helper), True)
    packages = json.loads((ROOT / 'port/package-lock.json').read_bytes())['packages']
    for lib in ('react', 'react-dom', 'scheduler'):
        record = packages['node_modules/' + lib]
        meta = dict(name=lib, version=record['version'], license=record['license'])
        put(dest / 'react-metadata' / lib / 'package.json', json.dumps(meta, sort_keys=True).encode())


def build(app, output, target):
    host, arch = TARGETS[target]
    mac = host == 'darwin'
    name = 'ReverseMaxxing-Studio-Next-' + target
    archive = output / (name + ('.tar.gz' if host == 'linux' else '.zip'))
    if archive.exists() or Path(str(archive) + '.sha256').exists():
        raise FileExistsError(archive)
    with tempfile.TemporaryDirectory(prefix='studio-next-') as tmp:
        staging = Path(tmp)
        kit, code, release = staging / 'kit', staging / 'go', staging / name
        payload(app, kit, target)
        release.mkdir()
        code.mkdir()
        for filename in ['main.go', 'resume.go', 'disk_unix.go', 'disk_windows.go', 'payload.txt', 'go.mod']:
            shutil.copyfile(HERE / 'launcher' / filename, code / filename)
        write_zip(kit, code / 'payload.zip', parent=False)
        executable = release / ('ReverseMaxxing-Studio.exe' if host == 'windows' else 'ReverseMaxxing-Studio')
        if mac:
            launcher = release / 'ReverseMaxxing Studio.app'
            executable = launcher / 'Contents/MacOS/ReverseMaxxing'
            executable.parent.mkdir(parents=True)
            plist = plistlib.loads((ROOT / 'port/Info.plist').read_bytes())
            plist.update(CFBundleIdentifier='local.reversemaxxing.studio.next.setup',
                         CFBundleName='ReverseMaxxing Studio', CFBundleDisplayName='ReverseMaxxing Studio')
            put(launcher / 'Contents/Info.plist', plistlib.dumps(plist))
            put(launcher / 'Contents/Resources/ReverseMaxxing.icns',
                (app / 'Contents/Resources/ReverseMaxxing.icns').read_bytes())
            engine = app / 'Contents/Resources/engines/ghidra'
            shutil.copyfile(engine / 'LICENSE', release / 'GHIDRA-LICENSE.txt')
            shutil.copyfile(engine / 'GPL/licenses/GPL_3.html', release / 'GPL_3.html')
            parser = (app.parent / 'build/cpp/pcodeparse.cc').read_text()
            exception = parser[parser.index('/* A Bison parser'):parser.index('/* C LALR')]
            put(release / 'HELPER-NOTICE.txt', ('Ghidra 12.1.4 Decompiler. Built locally from the NSA '
                'Ghidra distribution using port/decompiler.py. Apache License 2.0.\n'
                'https://github.com/NationalSecurityAgency/ghidra\n\n' + exception).encode())
        for doc in ('LICENSE', 'NOTICE.md', 'PRIVACY.md', 'docs/STUDIO-NEXT.md',
                    'docs/EXTENSIONS.md', 'docs/REVIEWS.md', 'examples/build-health.json', 'examples/review-export.json', 'tools/extensions.test.mjs',
                    'port/independent/web/release-diff.js', 'port/independent/web/extensions.js',
                    'shared/fonts/Inter-OFL.txt', 'shared/fonts/JetBrainsMono-OFL.txt'):
            put(release / doc, reviewed_bytes(ROOT / doc))
        for lib in ('react', 'react-dom', 'scheduler'):
            put(release / 'licenses' / lib / 'LICENSE',
                reviewed_bytes(app / 'Contents/Resources/licenses' / lib / 'LICENSE'))
        put(release / 'port/independent/web/package.json', b'{"type":"module"}\n')
        goroot = Path(subprocess.check_output(['go', 'env', 'GOROOT'], text=True).strip())
        license_dir = goroot.parent if goroot.name == 'libexec' and not (goroot/'LICENSE').is_file() else goroot
        shutil.copyfile(license_dir / 'LICENSE', release / 'GO-LICENSE.txt')
        subprocess.run(['go', 'build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w',
                        '-o', str(executable), '.'], cwd=code, check=True,
                       env=dict(os.environ, GOOS=host, GOARCH=arch, CGO_ENABLED='0', GOPROXY='off', GOTOOLCHAIN='local'))
        if mac:
            subprocess.run(['codesign','--force','--sign','-','--timestamp=none',launcher], check=True)
            subprocess.run(['codesign','--verify','--deep','--strict',launcher], check=True)
        if host == 'linux':
            write_linux(release, archive)
        else:
            write_zip(release, archive)
    receipt(archive)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--target', choices=TARGETS)
    args = parser.parse_args()
    app = args.app.resolve(strict=True)
    subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
    dependencies.verify(app)
    dependencies.assert_sources(dependencies.components.scan(app / 'Contents/Resources'))
    args.output.mkdir(parents=True, exist_ok=True)
    for target in ([args.target] if args.target else TARGETS):
        build(app, args.output.resolve(), target)
