# SPDX-License-Identifier: MIT
"""Download a fixed set of vendor files, then assemble a new local Studio app."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import urllib.parse

HERE = Path(__file__).resolve().parent
HOSTS = {'github.com', 'files.pythonhosted.org', 'raw.githubusercontent.com',
         'registry.npmjs.org', 'runno.dev', 'www.lua.org'}
BIN = '/usr/bin:/bin:/usr/sbin:/sbin'


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def check_setup(folder):
    files = json.loads((folder / 'contents.json').read_bytes())
    seen = set()
    for p in folder.rglob('*'):
        if p.is_symlink():
            raise ValueError('Unexpected link in setup folder')
        if p.is_dir() or p.name == '.DS_Store' or p == folder / 'contents.json':
            continue
        name = p.relative_to(folder).as_posix()
        if not p.is_file() or digest(p) != files.get(name):
            raise ValueError('Unexpected or changed installer file: ' + name)
        seen.add(name)
    if seen != set(files):
        raise ValueError('Incomplete installer. Extract the full release ZIP.')


def validate(name, spec):
    url = urllib.parse.urlsplit(spec['url'])
    if (not name or name in ('.', '..') or Path(name).name != name or
            url.scheme != 'https' or url.netloc not in HOSTS or
            len(spec['sha256']) != 64 or not 0 < spec['size'] <= 600_000_000):
        raise ValueError('Unexpected download record: ' + name)


def verify(path, spec):
    if (path.is_symlink() or not path.is_file() or path.stat().st_size != spec['size']
            or digest(path) != spec['sha256']):
        raise ValueError('Size or SHA-256 mismatch. No file was replaced: ' + str(path))


def fetch(cache, name, spec, offline):
    validate(name, spec)
    target = cache / name
    if not (target.exists() or target.is_symlink()):
        if offline:
            raise ValueError('Missing cached file: ' + name)
        if spec['size'] > 10_000_000:
            print('Downloading', name, 'from', urllib.parse.urlsplit(spec['url']).hostname, flush=True)
        with tempfile.TemporaryDirectory(dir=cache) as temp:
            path = Path(temp) / name
            subprocess.run(['/usr/bin/curl', '-q', '--proto', '=https', '--proto-redir', '=https',
                            '--fail', '--silent', '--show-error', '--location', '--retry', '3',
                            '--connect-timeout', '30', '--max-time', '1800',
                            '--max-filesize', str(spec['size']), '--output', path, spec['url']], check=True)
            verify(path, spec)
            try:
                os.link(path, target)
            except FileExistsError:
                pass
    verify(target, spec)
    return target


def fresh_destination(out):
    if out.exists() or out.is_symlink():
        raise FileExistsError('Keeping existing destination. Pick a new --output folder: ' + str(out))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path.home() / 'Applications' / 'ReverseMaxxing Studio 2.0.0 RC 1')
    parser.add_argument('--cache', type=Path, default=Path.home() / 'Library/Caches/ReverseMaxxing/Studio-19')
    parser.add_argument('--offline', action='store_true', help='Use a complete verified cache only')
    parser.add_argument('--verify-only', action='store_true', help='Check extracted setup files without network access')
    args = parser.parse_args()
    check_setup(HERE)
    print('Studio installer contents verified.', flush=True)
    if args.verify_only:
        return
    if (platform.system() != 'Darwin' or platform.machine() != 'arm64'
            or int(platform.mac_ver()[0].split('.')[0]) < 14):
        raise ValueError('Studio requires native Apple Silicon and macOS 14 or later.')
    os.environ['PATH'] = BIN
    for tool in ('clang++', 'install_name_tool'):
        subprocess.run(['/usr/bin/xcrun', '--find', tool], check=True, stdout=subprocess.DEVNULL)
    out = args.output.expanduser().absolute()
    cache = args.cache.expanduser().absolute()
    fresh_destination(out)
    if cache.is_symlink() or cache.resolve().is_relative_to(out.resolve()) or any(
            p.resolve().is_relative_to(HERE) for p in (out, cache)):
        raise ValueError('Use independent cache and output folders outside the installer.')
    out.parent.mkdir(exist_ok=True, parents=True)
    cache.mkdir(exist_ok=True, parents=True, mode=0o700)
    if shutil.disk_usage(out.parent).free < 5 * 1024**3:
        raise ValueError('Allow 5 GiB of free space to assemble Studio.')
    specs = json.loads((HERE / 'downloads.json').read_bytes())
    print('Checking 55 vendor files (up to 887 MB). Downloads can be resumed by running setup again.', flush=True)
    ordered = sorted(specs, key=lambda n: -specs[n]['size'])
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        jobs = [pool.submit(fetch, cache, n, specs[n], args.offline) for n in ordered]
        for i, job in enumerate(concurrent.futures.as_completed(jobs), 1):
            job.result()
            if i % 10 == 0 or i == len(jobs):
                print('Verified %d/%d' % (i, len(jobs)), flush=True)
    with tempfile.TemporaryDirectory(prefix='.studio-', dir=out.parent) as tmp:
        work = Path(tmp).resolve()
        files = work / 'verified'
        files.mkdir()
        for name, spec in specs.items():
            # Use verified private copies, independent of later cache changes.
            shutil.copyfile(cache / name, files / name)
            verify(files / name, spec)
        subprocess.run(['/usr/bin/tar', '-xzf', files / 'python.tar.gz', '-C', work], check=True)
        python = work / 'python/bin/python3.12'
        env = dict(PATH=BIN, HOME=str(work), TMPDIR=str(work), LC_ALL='en_US.UTF-8',
                   SOURCE_DATE_EPOCH='1704067200', TZ='UTC')
        subprocess.run([python, '-IB', HERE / 'assemble.py'], cwd=work, env=env, check=True)
        out.mkdir(mode=0o755)
        (work / 'ReverseMaxxing.app').rename(out / 'ReverseMaxxing.app')
    print('Studio is ready. Open', out / 'ReverseMaxxing.app')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit('Studio setup stopped. ' + str(error))
