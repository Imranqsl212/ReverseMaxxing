# SPDX-License-Identifier: MIT
"""Offline tests for the Studio CI staging boundary and comparison with a clean build."""
import importlib.util
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo


def load_candidate():
    path = Path.cwd() / 'tools/studio/ci-candidate.py'
    spec = importlib.util.spec_from_file_location('ci_candidate', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ci = load_candidate()


class StudioCandidateTests(unittest.TestCase):
    def test_reject_unverified_seed_before_extraction(self):
        with tempfile.TemporaryDirectory() as d:
            archive, dest = Path(d)/'untrusted.zip', Path(d)/'out'
            archive.write_bytes(b'not an installer')
            with patch.object(ci, 'launcher') as load:
                with self.assertRaisesRegex(ValueError, 'pinned Studio 21'):
                    ci.refresh(archive, dest)
                load.assert_not_called()
            self.assertFalse(dest.exists())

    def test_staging_checks_copy_logic_separately_from_file_list(self):
        base = 'def web(dest):\n    for name in ("boot.js", "app.js"):\n        copy(name, dest)'
        more = base.replace('"app.js"', '"app.js", "analysis-status.js"')
        logic, names = ci.stage_plan(base)
        updated, extra = ci.stage_plan(more)
        self.assertEqual(logic, updated)
        self.assertEqual(extra - names, {'analysis-status.js'})
        self.assertNotEqual(ci.stage_plan(more.replace('copy(', 'change('))[0], logic)
        for bad in ('boot.js', '../outside.js'):
            with self.assertRaisesRegex(ValueError, 'Unexpected web stage list'):
                ci.stage_plan(base.replace('app.js', bad))

    def test_kit_comparison_tracks_bytes_names_and_modes_across_compression_methods(self):
        def digest(text=b'test', name='entry', mode=0o100644, compression=ZIP_STORED):
            binary = BytesIO()
            with ZipFile(binary, 'w') as archive:
                item = ZipInfo(name)
                item.external_attr = mode << 16
                archive.writestr(item, text, compress_type=compression)
            with patch.object(ci, 'launcher', return_value=b'launcher' + binary.getvalue()):
                return ci.kit_digest(None, 'windows-x86_64')
        expected = digest()
        self.assertEqual(expected, digest(compression=ZIP_DEFLATED))
        self.assertNotEqual(expected, digest(mode=0o100755))
        self.assertNotEqual(expected, digest(text=b'changed'))
        self.assertNotEqual(expected, digest(name='moved'))


if __name__ == '__main__':
    unittest.main()
