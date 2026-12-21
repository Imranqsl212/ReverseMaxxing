"""Public tests run without a developer certificate, notary account or dependency ZIP."""
import json
import os
from pathlib import Path
import plistlib
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import archives
import distribute
import inputs
import repeat


class TemporaryCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.app = self.root/'ReverseMaxxing.app'
        self.resources = self.app/'Contents/Resources'
        self.resources.mkdir(parents=True)


class ArchiveTests(TemporaryCase):
    def test_roundtrip(self):
        program = self.resources/'local interpreter'
        program.write_bytes(b'test' * 1024)
        program.chmod(0o755)
        link = self.resources/'link'
        link.symlink_to(program.name)
        (self.resources/'empty').mkdir()
        (self.resources/'Пример.txt').write_text('тест')
        first, second = self.root/'one.zip', self.root/'two.zip'
        archives.write_zip(self.app,first)
        os.utime(program,(1,1))
        archives.write_zip(self.app,second)
        self.assertEqual(archives.sha256(first),archives.sha256(second))
        with zipfile.ZipFile(first) as z:
            self.assertTrue(all(entry.date_time == (2024,1,1,0,0,0) for entry in z.infolist()))
            self.assertTrue(all(name.startswith('ReverseMaxxing.app/') for name in z.namelist()))
            self.assertIsNone(z.testzip())
        if sys.platform == 'darwin':
            copy = self.root/'копия программы'
            subprocess.run(['/usr/bin/ditto','-x','-k',first,copy],check=True)
            self.assertEqual(archives.manifest(self.app),archives.manifest(copy/self.app.name))
        with self.assertRaises(FileExistsError):
            archives.write_zip(self.app,first)
        with self.assertRaises(ValueError):
            archives.write_zip(self.app,self.app/'recursive.zip')

    def test_out_of_tree_link_rejected(self):
        outside = self.root/'outside'
        outside.touch()
        link = self.resources/'link'
        link.symlink_to(os.path.relpath(outside,self.resources))
        with self.assertRaises(ValueError):
            archives.manifest(self.app)

    def test_repeat_pair_has_predictable_names_and_never_reuses_an_output(self):
        kit = self.resources/"Inputs.zip"
        kit.write_bytes(b"test-only")
        target = self.resources/"Проверка архивов"/"pair"
        args = ["repeat.py","--inputs",str(kit),"--output",str(target),"--compact"]
        with patch.object(sys,"argv",args), patch.object(repeat.subprocess,"run") as run, \
                patch.object(repeat,"compare") as compare:
            repeat.main()
            self.assertTrue(target.is_dir())
            first, second = target/"first", target/"second-build"
            self.assertEqual([call.args[0][-4:] for call in run.call_args_list],
                             [["--headless","--output",first,"--compact"],
                              ["--headless","--output",second,"--compact"]])
            compare.assert_called_once_with(first,second)
            saved = target/"preserve.txt"
            saved.write_text("existing")
            with patch.object(sys,"stderr"), self.assertRaises(SystemExit) as raised:
                repeat.main()
            self.assertEqual(raised.exception.code,2)
            self.assertEqual(saved.read_text(), "existing")
            self.assertEqual(run.call_count, 2)

    def test_repeat_checks_both_contents_and_container(self):
        first, second = self.app, self.resources
        with self.assertRaises(ValueError):
            repeat.compare(first,first)
        with patch.object(repeat,'inspect',side_effect=[({'demo':'one'},'a'), ({'demo':'two'},'b')]):
            with self.assertRaisesRegex(ValueError,'demo'):
                repeat.compare(first,second)
        with patch.object(repeat,'inspect',side_effect=[({},'a'),({},'b')]):
            with self.assertRaisesRegex(ValueError,'ZIPs differ'):
                repeat.compare(first,second)


class InputTests(TemporaryCase):
    def test_manifest_is_current(self):
        lock = json.loads(inputs.LOCK.read_text())
        inputs.verify_locks(lock)
        self.assertRegex(lock['sha256'], r'^[a-f0-9]{64}$')
        self.assertRegex(lock['tree_sha256'], r'^[a-f0-9]{64}$')
        self.assertGreater(lock['files'],1000)
        lock['locks']['requirements.txt'] = 'different'
        with self.assertRaisesRegex(ValueError,'Dependency files changed'):
            inputs.verify_locks(lock)

    def test_invalid_kit_stopped_before_extraction(self):
        kit = self.root/'inputs.zip'
        kit.write_bytes(b'unexpected')
        target = self.root/'output'
        with patch.object(inputs.subprocess,'run') as run:
            with self.assertRaisesRegex(ValueError,'SHA-256'):
                inputs.restore(kit,target)
            run.assert_not_called()
        self.assertFalse(target.exists())

    def test_tree_hash_detects_changed_bytes_and_execution_bit(self):
        path = self.resources/'program'
        path.write_bytes(b'program')
        path.chmod(0o644)
        first = inputs.inventory(self.resources)
        path.chmod(0o755)
        second = inputs.inventory(self.resources)
        path.write_bytes(b'changed')
        third = inputs.inventory(self.resources)
        self.assertEqual(first['files'],third['files'])
        self.assertNotEqual(first,second)
        self.assertNotEqual(second,third)


class SigningTests(TemporaryCase):
    signed = ('Authority=Developer ID Application: Example\n'
              'CodeDirectory v=20500 size=123 flags=0x10000(runtime)\n'
              'Timestamp=Example')

    @staticmethod
    def mach(kind):
        return struct.pack('<IIII',0xfeedfacf,0x0100000c,0,kind)

    def test_excludes_java_class_and_detects_universal_library(self):
        path = self.resources/'file'
        path.write_bytes(struct.pack('>IIII',0xcafebabe,65,0,0))
        self.assertIsNone(distribute.mach_type(path))
        for fat in (0xcafebabe, 0xcafebabf):
            index = struct.pack('>IIII',fat,1,0x0100000c,0)
            index += struct.pack('>I' if fat == 0xcafebabe else '>Q',32)
            path.write_bytes(index.ljust(32,b'\0')+self.mach(6))
            self.assertEqual(distribute.mach_type(path),6)

    def test_signing_plan_leaves_only_jvm_hosts_with_jit(self):
        plist = self.app/'Contents/Info.plist'
        plist.write_bytes(plistlib.dumps({'CFBundleIdentifier':'test.local.app'}))
        for name in distribute.JVM_HOSTS:
            path = self.resources/name
            path.parent.mkdir(parents=True)
            path.write_bytes(self.mach(2))
        (self.resources/'helper').write_bytes(self.mach(2))
        (self.resources/'test.dylib').write_bytes(self.mach(6))
        commands = distribute.plan(self.app, 'example')
        self.assertEqual(len(commands),5)
        self.assertEqual(commands[-1][-1],self.app)
        self.assertTrue(all('--deep' not in cmd and '--timestamp' in cmd for cmd in commands))
        self.assertEqual(sum('runtime' in cmd for cmd in commands),4)
        hosts = {cmd[-1].relative_to(self.resources).as_posix() for cmd in commands if '--entitlements' in cmd}
        self.assertEqual(hosts,distribute.JVM_HOSTS)
        alias = self.root/'alias.app'
        alias.symlink_to(self.app,target_is_directory=True)
        other = distribute.plan(alias,'example')
        self.assertEqual([cmd[:-1] for cmd in commands],[cmd[:-1] for cmd in other])
        self.assertTrue(all(cmd[-1].is_relative_to(alias) for cmd in other))
        permissions = plistlib.loads((distribute.HERE/'jvm.entitlements').read_bytes())
        self.assertEqual(permissions,{'com.apple.security.cs.allow-jit':True})

    def test_signs_embedded_mac_library_without_changing_java_classes(self):
        (self.app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier':'test.example'}))
        jar = self.resources/'test.jar'
        library = 'darwin-aarch64/example.jnilib'
        with zipfile.ZipFile(jar,'w') as archive:
            archive.writestr(library,self.mach(6))
            archive.writestr('other/example.so',b'other')
            archive.writestr('Main.class',b'class')
        self.assertEqual(list(distribute.jar_items(self.app)),[(jar,[library])])
        def sign(args):
            self.assertIn('--timestamp',args)
            self.assertNotIn('--entitlements',args)
            args[-1].write_bytes(b'signed')
        with patch.object(distribute,'sign_and_verify',side_effect=sign):
            distribute.sign_jar(self.app,jar,[library],'test')
        with zipfile.ZipFile(jar) as archive:
            self.assertEqual(archive.read(library),b'signed')
            self.assertEqual(archive.read('other/example.so'),b'other')
            self.assertEqual(archive.read('Main.class'),b'class')
        with zipfile.ZipFile(jar,'a') as archive:
            archive.writestr('META-INF/EXAMPLE.SF',b'signed')
        with self.assertRaisesRegex(ValueError,'upstream signed JAR'):
            list(distribute.jar_items(self.app))

    def test_no_notarization_of_ad_hoc_or_submission_without_explicit_profile(self):
        with patch.object(subprocess,'check_output',return_value='Signature=adhoc') as output, \
                patch.object(subprocess,'run') as run:
            with self.assertRaises(ValueError):
                distribute.notarize(self.app,'')
            output.assert_not_called()
            with self.assertRaises(ValueError):
                distribute.notarize(self.app,'test')
            self.assertEqual(output.call_count,1)
            self.assertEqual(output.call_args.args[0][0],distribute.SIGN)
            run.assert_not_called()

    def test_rejected_notary_answer_stops_before_stapling(self):
        answers = [self.signed, '{"status":"Invalid"}']
        with patch('builtins.print'), patch.object(subprocess,'check_output',side_effect=answers), \
                patch.object(subprocess,'run') as run, patch.object(distribute,'package') as package:
            with self.assertRaisesRegex(RuntimeError,'did not accept'):
                distribute.notarize(self.app,'test')
            self.assertEqual(run.call_count,1)
            self.assertEqual(run.call_args.args[0][0],'/usr/bin/ditto')
            package.assert_not_called()

    def test_acceptance_staples_then_packages_with_gatekeeper_check(self):
        answers = [self.signed, '{"id":"fixture","status":"Accepted"}']
        with patch('builtins.print'), patch.object(subprocess,'check_output',side_effect=answers) as output, \
                patch.object(subprocess,'run') as run, patch.object(distribute,'package') as package:
            distribute.notarize(self.app,'profile-name')
            submission = output.call_args.args[0]
            self.assertEqual(submission[:3], ['/usr/bin/xcrun','notarytool','submit'])
            self.assertEqual(submission[4:], ['--keychain-profile','profile-name','--wait','--output-format','json'])
            run.assert_called_with(['/usr/bin/xcrun','stapler','staple',self.app],check=True)
            package.assert_called_once_with(self.app,None,notarized=True)


if __name__ == '__main__':
    unittest.main()
