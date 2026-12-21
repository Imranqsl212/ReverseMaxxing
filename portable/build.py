#!/usr/bin/env python3
"""Package a self-contained Reader. Build inputs are local and verified before use."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from typing import NamedTuple
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUTPUT = Path(os.environ.get('RMX_READER_OUTPUT') or ROOT / 'build/portable').resolve()
DEMO = ROOT / 'docs/demo/index.html'
FONTS = ROOT / 'shared/fonts'
# Go 1.26.4's LICENSE, also recorded by the full project's SBOM builder.
GO_LICENSE_SHA256 = '911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad'

class Platform(NamedTuple):
    os: str
    arch: str

    @property
    def filename(self):
        return 'ReverseMaxxing.exe' if self.os == 'windows' else 'ReverseMaxxing'

    @property
    def label(self):
        system = {'windows': 'Windows', 'linux': 'Linux', 'darwin': 'Reader-macOS'}[self.os]
        cpu = 'x64' if self.arch == 'amd64' else self.arch
        return f'ReverseMaxxing-{system}-{cpu}'

    @property
    def binary(self):
        if self.os != 'darwin' and self.arch == 'amd64':
            # Preserve the original x64 test fixture paths for contributors.
            return Path(self.filename)
        return Path('bin') / self.label / self.filename


PLATFORMS = {
    'windows': Platform('windows', 'amd64'), 'linux': Platform('linux', 'amd64'),
    'windows-arm64': Platform('windows', 'arm64'), 'linux-arm64': Platform('linux', 'arm64'),
    'macos-arm64': Platform('darwin', 'arm64'), 'macos-x64': Platform('darwin', 'amd64'),
}
SHARED = ('playground.js', 'playground.css', 'playground-lab.js', 'playground-lab.css', 'worksheet.js', 'lessons.js')
READER = ('index.html', 'project.js', 'reader.css', 'reader.js', 'course.js', 'language.js',
          'lab.js', 'lab.css', 'lesson-worker.js', 'history.js', 'build-review.js', 'review-dialog.js')


def go(args, cwd, env):
    subprocess.run(['go', *args], cwd=cwd, env=env, check=True)


def go_license(env):
    goroot = Path(subprocess.check_output(['go', 'env', 'GOROOT'], cwd=HERE, env=env, text=True).strip())
    license_go = goroot / 'LICENSE'
    if not license_go.is_file() and goroot.name == 'libexec':  # Homebrew layout
        license_go = goroot.parent / 'LICENSE'
    if not license_go.is_file():
        raise SystemExit('The Go installation is missing LICENSE. Restore the complete Go 1.26.4 distribution.')
    notice = license_go.read_bytes()
    if hashlib.sha256(notice).hexdigest() != GO_LICENSE_SHA256:
        raise SystemExit('The Go notice differs from Go 1.26.4. Check the toolchain and its redistribution notices.')
    return notice


def stamp(archive, name, data, executable=False):
    info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    # STORED keeps hashes independent of the packager's zlib.
    archive.writestr(info, data)


def resources():
    for name in READER:
        yield HERE / 'web' / name, name
    # One lesson implementation for both Studio and Reader. No generated source
    # copies in either checkout; Go embeds only the staged resources.
    for name in SHARED:
        yield ROOT / 'port/independent/web' / name, name
    yield from [
        (DEMO, 'demo.html'), (ROOT / 'port/mark.svg', 'mark.svg'),
        (FONTS / 'InterUIMixVar.woff2', 'inter.woff2'),
        (FONTS / 'JetBrainsMonoUIMixVar.woff2', 'mono.woff2')
    ]


def check_resources(data):
    for source, _ in resources():
        if source.read_bytes() not in data:
            raise RuntimeError(f'Missing or out-of-date embedded resource {source.relative_to(ROOT)}')
    version = re.search(r'^const version = "([^"]+)"$', (HERE/'main.go').read_text('utf8'), re.M)
    if not version or version.group(1).encode() not in data:
        raise RuntimeError('The executable release number differs from portable/main.go')


def stage(folder):
    for name in ('go.mod', 'main.go', 'format.go', 'profile.go', 'writer_unix.go', 'writer_windows.go',
                 'reader_test.go', 'profile_test.go'):
        shutil.copyfile(HERE / name, folder / name)
    web = folder / 'web'
    web.mkdir()
    for source, target in resources():
        shutil.copyfile(source, web / target)


def check_architecture(data, target):
    arm = target.arch == 'arm64'
    if target.os == 'linux':
        valid = data.startswith(b'\x7fELF\x02\x01') and data[18:20] == (b'\xb7\x00' if arm else b'\x3e\x00')
    elif target.os == 'darwin':
        valid = data.startswith(b'\xcf\xfa\xed\xfe') and data[4:8] == (b'\x0c\x00\x00\x01' if arm else b'\x07\x00\x00\x01')
    else:
        offset = int.from_bytes(data[60:64], 'little')
        valid = data[:2] == b'MZ' and data[offset:offset+6] == b'PE\x00\x00' + (b'\x64\xaa' if arm else b'\x64\x86')
    if not valid:
        raise RuntimeError(f'Incorrect executable for {target.label}')


def bundle(folder, target, env, license_go):
    filename = target.filename
    flags = '-s -w -buildid='
    if target.os == 'windows':
        flags += ' -H=windowsgui'
    go(['build', '-trimpath', '-buildvcs=false', '-ldflags', flags, '-o', filename, '.'],
       folder, {**env, 'GOOS': target.os, 'GOARCH': target.arch, 'GOAMD64': 'v1', 'GOARM64': 'v8.0'})
    file = folder / filename
    data = file.read_bytes()
    check_architecture(data, target)
    check_resources(data)
    archive = folder / (target.label + '.zip')
    with zipfile.ZipFile(archive, 'w') as output:
        stamp(output, filename, data, executable=True)
        stamp(output, 'LICENSE', (ROOT / 'LICENSE').read_bytes())
        stamp(output, 'README.md', (ROOT / 'docs/PLATFORMS.md').read_bytes())
        for source in [FONTS/'Inter-OFL.txt', FONTS/'JetBrainsMono-OFL.txt']:
            stamp(output, 'licenses/' + source.name, source.read_bytes())
        stamp(output, 'licenses/Go-LICENSE.txt', license_go)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (OUTPUT / target.binary).parent.mkdir(parents=True, exist_ok=True)
    file.replace(OUTPUT / target.binary)
    archive.replace(OUTPUT / archive.name)
    (OUTPUT / (archive.name + '.sha256')).write_bytes(f'{digest}  {archive.name}\n'.encode())
    print(f'{digest}  {archive.name}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', choices=['all', 'host', *PLATFORMS], default='all')
    args = parser.parse_args()
    if not shutil.which('go'):
        raise SystemExit('Install Go 1.26.4 and make sure "go version" works in this terminal.')
    if not DEMO.is_file():
        raise SystemExit('First generate the interactive map with node tools/build-demo.mjs')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, 'GOCACHE': os.environ.get('GOCACHE') or str(OUTPUT/'cache'), 'GOWORK': 'off', 'GOPROXY': 'off',
           'GOTOOLCHAIN': 'local', 'CGO_ENABLED': '0', 'GOFLAGS': '', 'GOENV': 'off'}
    for name in ['GOOS', 'GOARCH', 'GOAMD64', 'GOARM64', 'GOEXPERIMENT']:
        env.pop(name, None)
    version = subprocess.check_output(['go', 'env', 'GOVERSION'], cwd=HERE, env=env, text=True).strip()
    parts = re.match(r'go(\d+)\.(\d+)', version)
    if parts and tuple(map(int, parts.groups())) < (1, 26):
        raise SystemExit(f'{version} cannot build this source. Install Go 1.26.4 and check "go version".')
    if version != 'go1.26.4':
        print(f'Using {version}. To match the Reader release toolchain, use go1.26.4.')
    else:
        print('Go toolchain go1.26.4')
    with tempfile.TemporaryDirectory(prefix='stage-', dir=OUTPUT) as tmp:
        folder = Path(tmp)
        stage(folder)
        go(['test', './...'], folder, env)
        if args.target == 'host':
            filename = 'reader-host.exe' if os.name == 'nt' else 'reader-host'
            go(['build', '-trimpath', '-buildvcs=false', '-ldflags', '-buildid=', '-o', filename, '.'], folder, env)
            (folder/filename).replace(OUTPUT/filename)
            subprocess.run([OUTPUT/filename, '--self-test'], check=True)
            return
        license_go = go_license(env)
        for target in (list(PLATFORMS) if args.target == 'all' else [args.target]):
            bundle(folder, PLATFORMS[target], env, license_go)


if __name__ == '__main__':
    try:
        main()
    except FileNotFoundError as error:
        raise SystemExit(f'Missing input {error.filename}. Extract the complete Reader source ZIP and try again.') from None
    except PermissionError as error:
        raise SystemExit(f'Cannot access {error.filename}. Extract to a writable folder and try again.') from None
    except subprocess.CalledProcessError as error:
        raise SystemExit(f'Reader build stopped. {Path(error.cmd[0]).name} exited with status {error.returncode}.') from None
