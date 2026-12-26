"""Offline Windows smoke identity tests. No installer or browser is launched."""
from contextlib import redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import plistlib
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

HERE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('studio_archive', HERE / 'tools/studio/windows_archive.py')
archive = importlib.util.module_from_spec(SPEC)
with patch.object(sys, 'path', sys.path[:]), patch.dict(sys.modules):
    SPEC.loader.exec_module(archive)


class WindowsArchive(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.root / 'Проверка № 1.zip'
        self.expected = self.example()
        self.enterContext(patch.object(archive, 'checkout_sources', return_value=self.sources))

    def example(self, *, stale=False, duplicate=False):
        # A data-only header and ZIP entries exercise the actual ZIP checker.
        # The byte string has no executable code and is never written as an EXE.
        payload = io.BytesIO()
        plist = plistlib.dumps({'CFBundleVersion': '101'})
        self.sources = {'port/Info.plist': archive.digest(plist)}
        with ZipFile(payload, 'w') as inner:
            inner.writestr('target.txt', 'windows-x86_64')
            inner.writestr('source/port/Info.plist', plist)
            inner.writestr('core/Contents/Info.plist', plist)
            for runtime, source in archive.PAIRS.items():
                data = ('fixture ' + runtime).encode()
                self.sources[source] = archive.digest(data)
                inner.writestr('source/' + source, data)
                if stale and runtime == 'reversemaxxing/engine_worker.py':
                    data += b' changed'
                inner.writestr(archive.RES + runtime, data)
            inner.writestr(archive.RES + 'examples/tickets', b'fixture')
        header = b'MZ' + bytes(58) + (64).to_bytes(4, 'little') + b'PE\0\0\x64\x86'
        with ZipFile(self.path, 'w') as outer:
            name = 'ReverseMaxxing-Studio-Next-windows-x86_64/ReverseMaxxing-Studio.exe'
            outer.writestr(name, header + payload.getvalue())
            if duplicate:
                outer.writestr(name.lower(), b'other')
        return archive.digest(self.path.read_bytes())

    def test_inspection_is_offline_redacted_and_never_runs_a_launcher(self):
        report = self.root / 'report'
        args = ['verify', str(self.path), '--inspect-only', '--sha256', self.expected,
                '--output', str(report)]
        output = io.StringIO()
        with patch.object(sys, 'argv', args), redirect_stdout(output), patch.object(archive.subprocess, 'run') as proc:
            self.assertEqual(archive.main(), 0)
            proc.assert_not_called()
            with self.assertRaises(SystemExit):
                archive.main()  # Preserve the previous report.
        summary = json.loads((report / 'summary.json').read_text(encoding='utf-8'))
        identity = json.loads((report / 'identity.json').read_text(encoding='utf-8'))
        self.assertEqual(identity['identity'], summary['identity'])
        self.assertEqual(identity['stage'], 'verify-archive')
        self.assertEqual(summary['stage'], 'archive-verified-only')
        self.assertEqual(summary['completedRuns'], 0)
        self.assertTrue(summary['identity']['payloadSourcesMatchCheckout'])
        self.assertEqual(summary['identity']['archiveSha256'], self.expected)
        self.assertEqual(summary['identity']['build'], '101')
        self.assertNotIn(str(self.root), output.getvalue())

    def test_digest_precedes_unpack_and_stale_or_duplicate_payload_is_rejected(self):
        with patch.object(archive, 'launcher') as unpack:
            with self.assertRaisesRegex(archive.CheckFailed, 'archive-digest-mismatch'):
                archive.identify(self.path, '0' * 64)
            unpack.assert_not_called()
        with self.assertRaisesRegex(archive.CheckFailed, 'stale-core'):
            archive.identify(self.path, self.example(stale=True))
        with self.assertRaisesRegex(archive.CheckFailed, 'duplicate-member'):
            archive.identify(self.path, self.example(duplicate=True))

    def test_historical_sources_cannot_be_reported_as_the_candidate(self):
        args = SimpleNamespace(archive=self.path, sha256=self.expected, source_revision=None,
                               historical=False, inspect_only=True, output=None)
        status = {}
        with patch.object(archive, 'checkout_sources', return_value={}):
            with self.assertRaisesRegex(archive.CheckFailed, 'checkout-mismatch'):
                archive.run(args, status)
            args.historical = True
            archive.run(args, status)
        self.assertFalse(status['identity']['payloadSourcesMatchCheckout'])
        self.assertEqual(status['stage'], 'archive-verified-only')

    def test_verify_exact_runner_and_four_complete_launch_records(self):
        identity, _ = archive.identify(self.path, self.expected)
        report = self.root / 'run.jsonl'
        rows = [dict(phase='runner', platform='win32', arch='x64', runnerSha256=identity['runnerSha256'],
                     diagnosticsSha256=identity['diagnosticsSha256']),
                dict(phase='install-started', launcherSha256=identity['launcherSha256']),
                dict(phase='runtime', workerSha256=identity['workerSha256'], sampleSha256=identity['sampleSha256'],
                     serviceTrace=True)]
        for unicode_name in (True, False):
            for restart in (False, True):
                events = ['note-restored'] if restart else [
                    'open-submitted', 'request-received', 'open-accepted', 'job-started', 'job-running',
                    'runtime-ready', 'result-created', 'result-stored', 'job-done', 'note-written']
                events += ['binary-verified', 'detail-received', 'source-visible', 'selection-verified', 'note-verified',
                           'exit-clean', 'assertions-passed']
                rows.extend(dict(phase=phase, unicodeName=unicode_name, unicodePath=unicode_name,
                                 restart=restart) for phase in events)
        rows.append(dict(phase='passed'))

        def check(data):
            report.write_text(''.join(json.dumps(row) + '\n' for row in data), encoding='utf-8')
            archive.verify_run(report, identity)

        check(rows)
        with self.assertRaisesRegex(archive.CheckFailed, 'incomplete-evidence'):
            check([row for row in rows if row['phase'] != 'runtime-ready'])
        with self.assertRaisesRegex(archive.CheckFailed, 'profiles-incomplete'):
            check([row for row in rows if not row.get('restart')])
        with self.assertRaisesRegex(archive.CheckFailed, 'unexpected-reanalysis'):
            check([*rows[:-1], dict(phase='job-started', restart=True, unicodeName=True), rows[-1]])
        with self.assertRaisesRegex(archive.CheckFailed, 'run-identity-mismatch'):
            check([rows[0], {**rows[1], 'launcherSha256': '0' * 64}, *rows[2:]])
