"""Check repeat builds and run the extracted desktop binary on the matching host."""
import argparse
import filecmp
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import zipfile

# Isolated Python (-I) omits the script directory. Always use our sibling
# packager, including when a system package is also named "build".
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import FONTS, GO_LICENSE_SHA256, HERE, OUTPUT, PLATFORMS, ROOT, check_architecture, check_resources


def check_window(program, env=None):
    """Run the packaged host without a browser, proxy or external connection."""
    with subprocess.Popen([program, '--headless'], stdin=subprocess.DEVNULL, env=env, cwd=program.parent,
                          stdout=subprocess.PIPE) as app:
        timer = threading.Timer(45, app.kill)
        timer.start()
        try:
            address = app.stdout.readline(256).decode('ascii').strip()
            match = re.fullmatch(r'http://127\.0\.0\.1:(\d+)(/[a-f0-9]{48}/)', address)
            if not match:
                raise RuntimeError('Reader did not open a local session')
            port, prefix = match.groups()
            client = http.client.HTTPConnection('127.0.0.1', int(port), timeout=25)
            try:
                for path, marker in [('', b'ReverseMaxxing Reader'), ('demo.html', b'window.RMXMap'),
                                     ('reader.js', b'revealMapAddress'), ('project.js', b'notesReport'),
                                     ('build-review.js', b'parseFeedback'), ('review-dialog.js', b'reviewDialog'),
                                     ('playground.js', b'mountPlayground'), ('playground.css', b'.pg-root'),
                                     ('worksheet.js', b'checkWorksheet'), ('lessons.js', b'runLesson'),
                                     ('lab.js', b'new Worker'), ('lab.css', b'#lab-dialog'),
                                     ('lesson-worker.js', b'runLesson'),
                                     ('course.js', b'rmxPlaygroundV1'), ('language.js', b'languagePreference'),
                                     ('history.js', b'createHistory'), ('playground-lab.js', b'mountLearningLab'),
                                     ('playground-lab.css', b'.pl-surface')]:
                    client.request('GET', prefix + path)
                    response = client.getresponse()
                    if response.status != 200 or marker not in response.read():
                        raise RuntimeError('Packaged page failed to load')
                contents = program.read_bytes()
                client.request('POST', prefix + 'read', contents, {
                    'Origin': f'http://127.0.0.1:{port}', 'X-RMX-Reader': '1'})
                response = client.getresponse()
                if response.status != 200 or json.load(response)['sha256'] != hashlib.sha256(contents).hexdigest():
                    raise RuntimeError('Packaged metadata worker failed')
                client.request('POST', prefix+'end-session', b'', {
                    'Origin': f'http://127.0.0.1:{port}', 'X-RMX-Reader': '1'})
                response = client.getresponse()
                if response.status != 204 or response.read() or app.wait(timeout=8) != 0:
                    raise RuntimeError('Reader did not exit cleanly')
            finally:
                client.close()
        finally:
            timer.cancel()
            if app.poll() is None:
                app.terminate()
            timer.join()
    print('Local session, embedded map, lesson resources, packaged metadata worker and shutdown passed.')


def build_twice(target, archive):
    # Keep the published output separate from the comparison tree. Both
    # builds stage inputs in fresh directories. Only Go's cache is shared.
    if not shutil.which('go'):
        raise SystemExit('Install Go 1.26.4 to build Reader. To test an existing ZIP, use --archive-dir with its folder.')
    command = [sys.executable, HERE/'build.py', '--target', target]
    env = {**os.environ, 'GOCACHE': os.environ.get('GOCACHE') or str(OUTPUT/'cache')}
    subprocess.run(command, env=env, check=True)
    with tempfile.TemporaryDirectory(prefix='repeat-', dir=OUTPUT) as repeat:
        subprocess.run(command, env={**env, 'RMX_READER_OUTPUT': repeat}, check=True)
        for relative in [archive.name, PLATFORMS[target].binary, archive.name+'.sha256']:
            if not filecmp.cmp(OUTPUT/relative, Path(repeat)/relative, shallow=False):
                raise RuntimeError(f'Repeat build differs in {relative}')
    print('Two builds produced byte-identical binaries, ZIPs and checksum files.')


def extract(archive, target, folder, trusted=None):
    filename = target.filename
    # Inspect and run the same archive bytes even when the input folder is
    # synchronizing with another copy during this check.
    payload = archive.read_bytes()
    digest = hashlib.sha256(payload).hexdigest()
    if trusted and trusted.lower() != digest:
        raise RuntimeError('The ZIP does not match the supplied SHA-256. No program was started.')
    if archive.with_suffix('.zip.sha256').read_bytes() != f'{digest}  {archive.name}\n'.encode('ascii'):
        raise RuntimeError('Incorrect archive checksum')
    expected = {
        'LICENSE': (ROOT/'LICENSE').read_bytes(),
        'README.md': (ROOT/'docs/PLATFORMS.md').read_bytes(),
        'licenses/Inter-OFL.txt': (FONTS/'Inter-OFL.txt').read_bytes(),
        'licenses/JetBrainsMono-OFL.txt': (FONTS/'JetBrainsMono-OFL.txt').read_bytes(),
    }
    go_notice = 'licenses/Go-LICENSE.txt'
    with zipfile.ZipFile(io.BytesIO(payload)) as package:
        if sorted(package.namelist()) != sorted([filename, go_notice, *expected]) or package.testzip() is not None:
            raise RuntimeError('Unexpected archive contents')
        if hashlib.sha256(package.read(go_notice)).hexdigest() != GO_LICENSE_SHA256:
            raise RuntimeError('The packaged Go license differs from the release toolchain')
        for member in package.infolist():
            mode = 0o100755 if member.filename == filename else 0o100644
            if member.external_attr >> 16 != mode or member.compress_type != zipfile.ZIP_STORED:
                raise RuntimeError(f'Unexpected file mode or compression on {member.filename}')
            if member.date_time != (2026, 1, 1, 0, 0, 0):
                raise RuntimeError(f'Non-reproducible date on {member.filename}')
        package.extractall(folder)
    for name, data in expected.items():
        if (folder/name).read_bytes() != data:
            raise RuntimeError(f'Packaged {name} is stale')
    program = folder/filename
    contents = program.read_bytes()
    check_architecture(contents, target)
    check_resources(contents)
    reference = archive.parent/target.binary
    if reference.exists() and not filecmp.cmp(reference, program, shallow=False):
        raise RuntimeError('Packaged executable differs from the build output')
    print(f'{digest}  {archive.name}. Contents, embedded assets, timestamp, permissions and licenses passed.')
    return program


def browser_test(program):
    if not shutil.which('node'):
        raise SystemExit('Install Node.js 22+ for --ui and run the npm setup from docs/PLATFORMS.md.')
    browser = os.environ.get('RMX_BROWSER') or shutil.which('google-chrome') or shutil.which('chromium')
    if not browser and sys.platform == 'win32':
        for var in ['ProgramFiles', 'ProgramFiles(x86)']:
            if var not in os.environ:
                continue
            for relative in ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']:
                candidate = Path(os.environ[var]) / relative
                if candidate.is_file():
                    browser = str(candidate)
                    break
            if browser:
                break
    if not browser and sys.platform == 'darwin':
        browser = next((str(candidate) for name in ('Google Chrome', 'Brave Browser', 'Chromium')
                        if (candidate := Path('/Applications') / (name+'.app') / 'Contents/MacOS' / name).is_file()), None)
    env = {**os.environ, 'RMX_READER_PROGRAM': str(program), 'RMX_READER_OUTPUT': str(program.parent)}
    if os.environ.get('RMX_READER_PLAYWRIGHT_SHELL') == '1':
        # On ARM Linux the CI runner can use the shell paired with the
        # lockfile's Playwright version instead of a system Chromium.
        env.pop('RMX_BROWSER', None)
    elif browser:
        env['RMX_BROWSER'] = browser
    else:
        raise RuntimeError('Set RMX_BROWSER to an installed Chromium-based browser')
    seconds = int(env.get('RMX_READER_SOAK_SECONDS') or 0)
    if seconds < 0 or seconds > 3600:
        raise ValueError('RMX_READER_SOAK_SECONDS must be between 0 and 3600')
    # The project size checks allow an extra 90 s per large browser transfer.
    transfer_budget = 0 if seconds else 5 * 90
    subprocess.run(['node', ROOT/'tools/reader-ui.cjs'], cwd=ROOT, timeout=300+transfer_budget+seconds, check=True, env=env)
    subprocess.run(['node', ROOT/'tools/reader-review-ui.cjs'], cwd=ROOT, timeout=120, check=True, env=env)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', choices=['host', *PLATFORMS], default=os.environ.get('RMX_TARGET', 'host'),
                        help='build a native package by default')
    parser.add_argument('--check-only', action='store_true', help='skip rebuilding, check the ZIP and run on a matching host')
    parser.add_argument('--archive-dir', type=Path, help='use ZIPs and SHA-256 files here instead of rebuilding')
    parser.add_argument('--verify-only', action='store_true', help='check an existing archive without launching it')
    parser.add_argument('--sha256', help='require this independently obtained SHA-256 for an existing ZIP')
    parser.add_argument('--ui', action='store_true', help='run the extracted native Reader in an isolated browser')
    parser.add_argument('--allow-emulation', action='store_true', help='try a translated CPU on the same family of OS')
    args = parser.parse_args()
    if args.verify_only and (args.ui or args.allow_emulation):
        parser.error('--verify-only cannot launch a UI or a translated program')
    if args.sha256 is not None and not re.fullmatch('[a-fA-F0-9]{64}', args.sha256):
        parser.error('--sha256 needs 64 hexadecimal digits')
    target = args.target
    machine = platform.machine().lower()
    arch = {'x86_64':'amd64', 'aarch64':'arm64'}.get(machine, machine)
    system = {'win32':'windows', 'linux':'linux', 'darwin':'darwin'}.get(sys.platform)
    if target == 'host':
        target = next((key for key, spec in PLATFORMS.items() if spec == (system, arch)), None)
    if target not in PLATFORMS:
        parser.error('select a target OS and CPU with --target')
    spec = PLATFORMS[target]
    archive = (args.archive_dir or OUTPUT) / (spec.label+'.zip')
    if not (args.check_only or args.verify_only or args.archive_dir or args.sha256):
        build_twice(target, archive)
    if not archive.is_file() or not archive.with_suffix('.zip.sha256').is_file():
        parser.error(f'Keep {archive.name} and {archive.name}.sha256 together. Select their directory with --archive-dir.')
    supported_os = system == spec.os
    with tempfile.TemporaryDirectory(prefix='Reader Проверка ') as folder:
        program = extract(archive, spec, Path(folder), args.sha256)
        if args.verify_only:
            print('Archive verified. No program was started.')
        elif supported_os and (arch == spec.arch or args.allow_emulation):
            print('Host', sys.platform, machine, 'CPU match' if arch == spec.arch else 'CPU translation requested')
            program.chmod(0o700)
            home = Path(folder)/'Empty profile'
            home.mkdir()
            env = {name: os.environ[name] for name in ('SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG') if name in os.environ}
            env.update({name: str(home) for name in ('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME')})
            version = subprocess.check_output([program, '--version'], timeout=15, env=env, cwd=program.parent).decode('utf-8').strip()
            if not version.startswith('ReverseMaxxing Reader ') or not version.endswith(f'{spec.os}/{spec.arch}'):
                raise RuntimeError('Incorrect product or architecture')
            print(version)
            subprocess.run([program, '--self-test'], timeout=60, check=True, env=env, cwd=program.parent)
            check_window(program, env)
            if args.ui:
                browser_test(program)
        elif args.ui or os.environ.get('GITHUB_ACTIONS') == 'true':
            raise RuntimeError('Wrong runner OS')
        else:
            print('Archive checked on a different host. Native test skipped.')

if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, zipfile.BadZipFile, FileNotFoundError) as error:
        raise SystemExit(f'Reader check failed. {error}') from None
    except PermissionError as error:
        raise SystemExit(f'Cannot access {error.filename}. Choose a readable source and a writable test folder.') from None
    except subprocess.CalledProcessError as error:
        raise SystemExit(f'Reader check failed. {Path(error.cmd[0]).name} exited with status {error.returncode}.') from None
    except subprocess.TimeoutExpired as error:
        raise SystemExit(f'Reader check incomplete. {Path(error.cmd[0]).name} did not finish within {error.timeout} seconds.') from None
