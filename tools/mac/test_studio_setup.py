# SPDX-License-Identifier: MIT
"""Offline release boundary and one-time installation tests."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import normalize

ROOT = Path(__file__).resolve().parents[2]


def script(name):
    spec = importlib.util.spec_from_file_location('studio_' + name, ROOT / 'tools/studio' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


setup = script('setup')
assemble = script('assemble')
pack = script('package')


class StudioSetup(unittest.TestCase):
    def test_offline_setup_carries_all_mac_inventory_readers(self):
        import ast
        modules = set()
        for name in pack.MAC:
            if not name.endswith(".py"):
                continue
            tree = ast.parse((ROOT / "tools/mac" / name).read_text())
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    modules.update(alias.name for alias in node.names)
                elif isinstance(node, ast.ImportFrom) and node.module:
                    modules.add(node.module)
        for module in sorted(modules):
            if (ROOT / "tools/mac" / (module + ".py")).is_file():
                self.assertIn(module + ".py", pack.MAC)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_runtime_kits_do_not_ship(self):
        for name in ['engines/ghidra/GPL/DMG/lib/DMG.jar', 'packages/lief/_lief.so',
                     'jre/bin/java', 'python/bin/python3.12', 'web/languages/clang.wasm',
                     'web/runtime-worker.js', 'licenses/editor/editor.lock.json']:
            self.assertFalse(pack.included('Resources/' + name), name)
        for name in ['MacOS/ReverseMaxxing', 'Resources/web/react.js', 'Resources/licenses/react/LICENSE',
                     'Resources/web/fonts/Inter-OFL.txt', 'Resources/NOTICE.md']:
            self.assertTrue(pack.included(name))

    def test_exact_vendor_records(self):
        records = json.loads((ROOT / 'tools/studio/downloads.json').read_bytes())
        self.assertEqual(len(records), 55)
        self.assertEqual(sum(x['size'] for x in records.values()), 887148201)
        for name, row in records.items():
            setup.validate(name, row)
            self.assertRegex(row['sha256'], r'^[0-9a-f]{64}$')
        lock = json.loads((ROOT / 'tools/mac/editor.lock.json').read_bytes())
        for name, row in lock.items():
            self.assertEqual(records[name]['sha256'], row['sha256'])
        self.assertTrue(records['clang-LICENSE']['url'].endswith('/llvm/LICENSE.TXT'))
        self.assertEqual(records['clang-8.0.1-LICENSE']['url'], lock['clang-LICENSE']['url'])
        self.assertNotEqual(records['clang-LICENSE']['sha256'], records['clang-8.0.1-LICENSE']['sha256'])
        self.assertEqual(sum(name.endswith('.whl') for name in records), 25)

    def test_next_target_manifests_keep_common_inputs(self):
        builder = script('build_next')
        mac = builder.downloads('macos-arm64')
        for target, jre, suffix, count in [
                ('windows-x86_64', 'jre.zip', 'win_amd64', 56),
                ('linux-x86_64', 'jre.tar.gz', 'manylinux', 55)]:
            with self.subTest(target=target):
                records = builder.downloads(target)
                self.assertEqual(len(records), count)
                self.assertIn(jre, records)
                self.assertNotIn('jdk.tar.gz', records)
                compiled = [key for key in records if '-cp312-' in key]
                self.assertEqual(len(compiled), 4)
                self.assertTrue(all(suffix in key for key in compiled))
                for key, row in records.items():
                    setup.validate(key, row)
                    self.assertRegex(row['sha256'], r'^[0-9a-f]{64}$')
                    if key in mac and key not in ('python.tar.gz', 'esbuild.tgz'):
                        self.assertEqual(row, mac[key])
                self.assertEqual(records['ghidra.zip'], mac['ghidra.zip'])
        with self.assertRaises(KeyError):
            builder.downloads('unreviewed')

    def test_linux_archive_is_reproducible_without_owner_metadata(self):
        import os
        import tarfile
        builder = script('build_next')
        checker = script('check_next')
        host = 'linux-x86_64'
        folder = self.root / ('ReverseMaxxing-Studio-Next-' + host)
        folder.mkdir()
        binary = folder / 'ReverseMaxxing-Studio'
        binary.write_bytes(b'\x7fELF\x02' + bytes(13) + b'\x3e\0')
        binary.chmod(0o755)
        a, b = self.root / 'first.tar.gz', self.root / 'second.tar.gz'
        builder.write_linux(folder, a)
        os.utime(binary, (1234567890, 1234567890))
        builder.write_linux(folder, b)
        self.assertEqual(a.read_bytes(), b.read_bytes())
        self.assertEqual(checker.launcher(a, host), binary.read_bytes())
        with tarfile.open(a) as archive:
            for item in archive:
                self.assertEqual((item.uid, item.gid, item.uname, item.gname), (0, 0, '', ''))
        with self.assertRaises(FileExistsError):
            builder.write_linux(folder, a)

    def test_no_unverified_cache_or_overwrite(self):
        spec = dict(url='https://github.com/example/archive', size=4,
                    sha256=hashlib.sha256(b'test').hexdigest())
        with patch.object(setup.subprocess, 'run') as process:
            with self.assertRaises(ValueError):
                setup.fetch(self.root, 'input', spec, True)
            f = self.root / 'input'
            f.write_bytes(b'fail')
            with self.assertRaises(ValueError):
                setup.fetch(self.root, 'input', spec, False)
            self.assertEqual(f.read_bytes(), b'fail')
            f.write_bytes(b'test')
            self.assertEqual(setup.fetch(self.root, 'input', spec, True), f)
            process.assert_not_called()
        with self.assertRaises(FileExistsError):
            setup.fresh_destination(self.root)
        self.assertEqual(f.read_bytes(), b'test')
        for name, url in [('../outside', spec['url']), ('input', 'http://github.com/f'),
                          ('input', 'https://example.invalid/file')]:
            with self.assertRaises(ValueError):
                setup.validate(name, {**spec, 'url': url})

    def test_damaged_installer(self):
        f = self.root / 'app'
        f.write_bytes(b'original')
        (self.root / 'contents.json').write_text(json.dumps({'app': setup.digest(f)}))
        setup.check_setup(self.root)
        f.write_bytes(b'changed!')
        with self.assertRaises(ValueError):
            setup.check_setup(self.root)

    def test_reject_parent_path(self):
        with zipfile.ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('../outside', b'test')
            with self.assertRaises(ValueError):
                assemble.copy_member(z, z.infolist()[0], '../outside', self.root)

    def test_standalone_sysconfig_only_for_direct_download(self):
        folder = self.root / 'lib/python3.12'
        folder.mkdir(parents=True)
        conf = folder / '_sysconfigdata__darwin_darwin.py'
        conf.write_text("build_time_vars = {'prefix':'/install', 'exec_prefix':'/install'}")
        with self.assertRaises(ValueError):
            normalize.normalize_python(self.root)
        lib = self.root / 'lib/libpython3.12.dylib'
        lib.write_bytes(b'fixture')
        with patch.object(normalize, 'STANDALONE_LIBRARY', hashlib.sha256(b'fixture').hexdigest()), \
                patch.object(normalize.subprocess, 'check_output', side_effect=AssertionError('otool')), \
                patch.object(normalize.subprocess, 'run', side_effect=AssertionError('developer tools')):
            normalize.normalize_python(self.root, standalone=True)
            lib.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'dylib'):
                normalize.normalize_python(self.root, standalone=True)
        self.assertIn('/opt/reversemaxxing/python', conf.read_text())
        conf.write_text("build_time_vars = {'prefix':'/other', 'exec_prefix':'/other'}")
        with self.assertRaises(ValueError):
            normalize.normalize_python(self.root, standalone=True)
