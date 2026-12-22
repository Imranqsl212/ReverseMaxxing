# SPDX-License-Identifier: MIT
"""Verify one pinned Studio Windows ZIP and smoke its exact launcher on Windows.

Use --inspect-only for offline package checks on any host. No archive entry is
imported as Python. Only the verified EXE is materialized for installation.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from check_next import kit_from_binary, launcher
from package import MAC
from package_source import files, source_identity

TARGET = 'windows-x86_64'
RUNNER = HERE / 'windows-smoke.cjs'
OBSERVER = HERE / 'windows-diagnostics.cjs'
RES = 'core/Contents/Resources/'
PAIRS = {
    'server.py': 'port/server.py',
    'desktop.py': 'port/desktop.py',
    'reversemaxxing/app.py': 'port/independent/service/app.py',
    'reversemaxxing/engine.py': 'port/independent/service/engine.py',
    'reversemaxxing/engine_worker.py': 'port/independent/service/engine_worker.py',
    'web/app.js': 'port/independent/web/app.js',
    'web/studio.js': 'port/independent/web/studio.js',
    'examples/tickets.c': 'port/independent/tickets.c',
}


class CheckFailed(Exception):
    """Fixed public diagnostic code, never a path or command line."""


def require(value, code):
    if not value:
        raise CheckFailed(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checkout_sources():
    # Same source subset as build_next.payload(). Excludes the smoke runner,
    # which has an independent identity and can test a historical release.
    return {name: digest(path.read_bytes()) for name, path in files().items()
            if name.startswith(('port/', 'shared/fonts/'))
            or name in ('LICENSE', 'NOTICE.md', 'PRIVACY.md', 'portable/web/build-review.js')
            or (name.startswith('tools/mac/') and path.name in MAC)}


def bounded(archive):
    members = archive.infolist()
    require(len(members) <= 2048 and sum(m.file_size for m in members) <= 128 << 20, 'archive-limit')
    require(len({m.filename.casefold() for m in members}) == len(members), 'duplicate-member')


def identify(path, expected):
    require(re.fullmatch('[a-fA-F0-9]{64}', expected), 'invalid-sha256')
    require(path.is_file() and 0 < path.stat().st_size <= 64 << 20, 'archive-size')
    raw = path.read_bytes()
    require(digest(raw) == expected.lower(), 'archive-digest-mismatch')
    with ZipFile(io.BytesIO(raw)) as outer:
        bounded(outer)
    binary = launcher(io.BytesIO(raw), TARGET)
    with kit_from_binary(binary) as kit:
        bounded(kit)
        require(kit.testzip() is None and kit.read('target.txt') == TARGET.encode(), 'invalid-payload')
        plist = plistlib.loads(kit.read('core/Contents/Info.plist'))
        build = plist.get('CFBundleVersion')
        require(isinstance(build, str) and re.fullmatch('[0-9]{1,10}', build), 'invalid-build')
        sources = {m.filename[7:]: digest(kit.read(m)) for m in kit.infolist()
                   if m.filename.startswith('source/') and not m.is_dir()}
        for resource, source in PAIRS.items():
            require(digest(kit.read(RES + resource)) == sources.get(source), 'stale-core')
        require(digest(kit.read('core/Contents/Info.plist')) == sources.get('port/Info.plist'),
                'stale-build')
        info = {
            'build': build, 'archiveSha256': expected.lower(), 'launcherSha256': digest(binary),
            'payloadSourceSha256': source_identity(sources),
            'payloadSourcesMatchCheckout': sources == checkout_sources(),
            'workerSha256': sources[PAIRS['reversemaxxing/engine_worker.py']],
            'sampleSha256': digest(kit.read(RES + 'examples/tickets')),
            'runnerSha256': digest(RUNNER.read_bytes()), 'diagnosticsSha256': digest(OBSERVER.read_bytes()),
            'verifierSha256': digest(Path(__file__).read_bytes()),
        }
    return info, binary


def verify_run(report, identity):
    require(report.is_file() and 0 < report.stat().st_size <= 320 * 1024, 'report-size')
    rows = [json.loads(line) for line in report.read_text(encoding='utf-8').splitlines()]
    require(0 < len(rows) <= 192 and rows[-1].get('phase') == 'passed', 'run-incomplete')
    for phase, keys in [('runner', ('runnerSha256', 'diagnosticsSha256')),
                        ('install-started', ('launcherSha256',)), ('runtime', ('workerSha256', 'sampleSha256'))]:
        matches = [row for row in rows if row.get('phase') == phase]
        require(len(matches) == 1 and all(matches[0].get(k) == identity[k] for k in keys),
                'run-identity-mismatch')
    require(rows[0].get('platform') == 'win32' and rows[0].get('arch') == 'x64', 'wrong-host')
    traced = next(row for row in rows if row.get('phase') == 'runtime').get('serviceTrace') is True
    require(traced or not identity['payloadSourcesMatchCheckout'], 'missing-phase-support')
    passed = [(row.get('unicodeName'), row.get('restart')) for row in rows
              if row.get('phase') == 'assertions-passed']
    require(passed == [(True, False), (True, True), (False, False), (False, True)], 'profiles-incomplete')
    require(not any(row.get('phase') in {'failed', 'run-failed', 'forced-cleanup'} for row in rows),
            'run-failed')
    for unicode_name, restart in passed:
        events = [row for row in rows if row.get('unicodeName') is unicode_name and row.get('restart') is restart]
        phases = {row['phase'] for row in events}
        required = {'binary-verified', 'detail-received', 'source-visible', 'selection-verified',
                    'note-verified', 'exit-clean'}
        if restart:
            required.add('note-restored')
            require(not {'open-submitted', 'job-started', 'job-running'}.intersection(phases), 'unexpected-reanalysis')
        else:
            required.update({'open-submitted', 'open-accepted', 'job-running', 'job-done', 'note-written'})
            if traced:
                required.update({'request-received', 'job-started', 'runtime-ready', 'result-created', 'result-stored'})
        require(required <= phases, 'incomplete-evidence')
        if unicode_name:
            require(all(row.get('unicodePath') is True for row in events), 'missing-unicode-path')


def run(args, status):
    status['stage'] = 'verify-archive'
    identity, binary = identify(args.archive, args.sha256)
    status['identity'] = identity
    if args.source_revision:
        require(re.fullmatch('[0-9a-f]{40}|[0-9a-f]{64}', args.source_revision), 'invalid-revision')
        status['declaredSourceRevision'] = args.source_revision
    # The host can stop an installation before the final summary. Keep an
    # immutable identity record alongside the runner's incremental events.
    if args.output is not None:
        with (args.output / 'identity.json').open('x', encoding='utf-8') as dest:
            json.dump(status, dest, sort_keys=True, indent=2)
            dest.write('\n')
    require(args.historical or identity['payloadSourcesMatchCheckout'], 'checkout-mismatch')
    if args.inspect_only:
        status['stage'] = 'archive-verified-only'
        return
    status['stage'] = 'check-host'
    require(sys.platform == 'win32' and platform.machine().lower() in ('amd64', 'x86_64')
            and sys.maxsize > 2**32, 'windows-x64-required')
    require(args.output is not None, 'fresh-output-directory-required')
    require(args.download or args.cache.is_dir(), 'missing-cache-directory')
    options = ['--download'] if args.download else ['--cache', str(args.cache.resolve(strict=True))]
    # Auto-clean only the one EXE we put in this new directory. Each invocation
    # of Node owns a different install, library pair and set of browser profiles.
    folder = Path(tempfile.mkdtemp(prefix='Проверка Studio '))
    executable = folder / 'ReverseMaxxing-Studio.exe'
    try:
        with executable.open('xb') as stream:
            stream.write(binary)
        for n in range(1, args.runs + 1):
            status['stage'] = 'run-' + str(n)
            require(digest(executable.read_bytes()) == identity['launcherSha256'], 'launcher-changed')
            report = args.output / ('run-' + str(n) + '.jsonl')
            proc = subprocess.run(['node', RUNNER, executable, *options],
                                  env=dict(os.environ, RMX_SMOKE_REPORT=str(report.resolve())))
            require(proc.returncode == 0, 'smoke-failed')
            verify_run(report, identity)
            status['completedRuns'] = n
    finally:
        executable.unlink(missing_ok=True)
        folder.rmdir()
    status['stage'] = 'passed'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--sha256', required=True, help='Independently verified ZIP SHA-256')
    parser.add_argument('--source-revision', help='Optional source commit supplied by the package owner')
    parser.add_argument('--historical', action='store_true', help='Allow a different payload source tree')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--inspect-only', action='store_true')
    mode.add_argument('--download', action='store_true')
    mode.add_argument('--cache', type=Path)
    parser.add_argument('--runs', type=int, default=3, choices=[1, 2, 3])
    parser.add_argument('--output', type=Path, help='New directory for the sanitized report')
    args = parser.parse_args()
    if args.output is not None:
        try:
            args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
        except OSError:
            sys.exit('Choose a fresh writable report directory.')
    status = dict(startUtc=datetime.now(timezone.utc).isoformat(), historical=args.historical,
                  requestedRuns=0 if args.inspect_only else args.runs, completedRuns=0)
    try:
        run(args, status)
    except CheckFailed as error:
        status['failure'] = str(error)
    except Exception:
        # Installer and OS exception strings can contain private filenames.
        status['failure'] = 'unexpected-error'
    status['endUtc'] = datetime.now(timezone.utc).isoformat()
    text = json.dumps(status, sort_keys=True, indent=2) + '\n'
    print(text, end='')
    if args.output is not None:
        try:
            with (args.output / 'summary.json').open('x', encoding='utf-8') as dest:
                dest.write(text)
        except OSError:
            sys.exit('Could not save the diagnostic summary.')
    return int('failure' in status)


if __name__ == '__main__':
    sys.exit(main())
