# SPDX-License-Identifier: MIT
"""Independent arithmetic, observation coverage and export boundary checks."""
from contextlib import redirect_stderr, redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import hashlib
import io
import json
import tempfile
import unittest

spec = spec_from_file_location('width_verify', Path(__file__).resolve().parents[1] / 'tools/width_verify.py')
verifier = module_from_spec(spec)
spec.loader.exec_module(verifier)


def sample():
    def build(side, offset):
        model = dict(bits=32, signed=False, steps=[['mul','3'],['add',offset],['div','4']])
        return dict(side=side, modules=[], link=None, model=model)
    return dict(version=1, method='studio-width/1', domain=['8','11'], unit='px',
                builds=[build('A','0'),build('B','2')],
                selected=dict(input='9', a='6', b='7', traceA=['27','27','6'], traceB=['27','29','7'],
                              kind='different', origin='observed', error=''),
                summary=dict(equal=2,different=2,unknown=0,firstObservedOrPredictedDifference='9',issues=[]),
                verification='checked-against-observations')


CSV = ('build,input,output,unit\nA,8,6,px\nA,9,6,px\nA,10,7,px\nA,11,8,px\n'
       'B,8,6,px\nB,9,7,px\nB,10,8,px\nB,11,8,px\nC,8,6,px\n')


class Arithmetic(unittest.TestCase):
    def test_wrap_each_step_all_operations(self):
        model = dict(bits=8,signed=False,steps=[
            ['add','2'],['sub','2'],['mul','2'],['shr','1'],['shl','2'],
            ['and','61'],['xor','1'],['or','128'],['div','2']])
        evaluate = verifier.compile_steps(model)
        self.assertEqual(evaluate(255), ['1','255','254','127','252','60','61','189','94'])
        self.assertEqual(evaluate(256), [])
        self.assertEqual(evaluate(-1), [])

    def test_signed_wrapping_shift_and_division(self):
        model = dict(bits=8,signed=True,steps=[['add','2'],['shr','1'],['div','3']])
        self.assertEqual(verifier.compile_steps(model)(127), ['-127','-64','-21'])
        model['steps'] = [['div','-1']]
        self.assertEqual(verifier.compile_steps(model)(-128), [])
        self.assertEqual(verifier.compile_steps(model)(-127), ['127'])
        model.update(bits=64,steps=[['div','3']])
        self.assertEqual(verifier.compile_steps(model)(-(1<<63)), ['-3074457345618258602'])
        model.update(signed=False,steps=[['add','1']])
        self.assertEqual(verifier.compile_steps(model)((1<<64)-1), ['0'])

    def test_bad_operands(self):
        for step in (['div','0'],['shr','8'],['shl','-1'],['add','256'],['call','1'],
                     ['mul','00'],['add',True],['add','-0'], ['xor','18446744073709551616']):
            with self.subTest(step=step), self.assertRaises(ValueError):
                verifier.compile_steps(dict(bits=8,signed=False,steps=[step]))
        for invalid in (dict(bits=7),dict(bits=True),dict(signed=0),dict(opcode='ignored'),
                        dict(steps=[]), dict(steps=[['add','1']]*33)):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                verifier.compile_steps({**sample()['builds'][0]['model'], **invalid})


class Replay(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)
        self.csv = self.tmp/'measurements.csv'
        self.csv.write_text(CSV)
        self.record = sample()

    def test_selected_is_not_an_observed_series(self):
        result = verifier.verify(self.record)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['summary_check'], 'unavailable')
        self.assertIsNone(result['observation_summary'])
        self.assertEqual(result['model_values_compared'], 2)
        self.assertEqual(result['model_summary'][verifier.FIRST], '9')

    def test_full_measurements_custom_names(self):
        self.csv.write_text('\ufeff'+CSV.replace('A,','old,').replace('B,','new,'))
        result = verifier.verify(self.record, csv=self.csv, a='old', b='new')
        self.assertEqual(result['status'], 'agree')
        self.assertEqual(result['model_values_compared'], 8)
        self.assertEqual(result['observation_summary'], result['model_summary'])
        self.assertEqual(result['summary_check'], 'observations')

    def test_changed_trace_or_summary(self):
        for part, change in [('selected',dict(traceA=['27','28','6'])),('selected',dict(b='8')),
                             ('selected',dict(input='8')),('selected',dict(kind='equal')),
                             ('summary',dict(equal=3,different=1)),('summary',{verifier.FIRST:'10'})]:
            data = sample()
            data[part].update(change)
            with self.subTest(change=change):
                self.assertEqual(verifier.verify(data,csv=self.csv)['status'], 'mismatch')

    def test_hidden_conflict_even_if_summary_and_selection_agree(self):
        self.csv.write_text(CSV.replace(',11,8,',',11,5,'))
        result = verifier.verify(self.record,csv=self.csv)
        self.assertEqual(result['model_summary'], result['observation_summary'])
        self.assertEqual(result['status'], 'mismatch')
        self.assertEqual(result['model_conflicts'], 2)
        self.assertEqual(result['first_conflict'],dict(side='A',input='11',model='8',observation='5'))

    def test_gap_cannot_be_filled_from_models(self):
        self.csv.write_text(CSV.replace('A,10,7,px\n',''))
        self.assertEqual(verifier.verify(self.record,csv=self.csv)['status'], 'mismatch')
        self.record['summary'].update(different=1,unknown=1,issues=['incomplete-observations'])
        self.record['verification'] = 'partial'
        result = verifier.verify(self.record,csv=self.csv)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['observation_summary']['unknown'], 1)
        self.assertEqual(result['model_summary']['unknown'], 0)
        self.assertEqual(result['model_values_compared'], 7)

    def test_observations_without_model(self):
        for side in self.record['builds']:
            side['model'] = None
        self.record['selected'].update(traceA=[],traceB=[])
        self.record['summary']['issues'] = ['missing-model']
        self.record['verification'] = 'partial'
        self.assertEqual(verifier.verify(self.record)['status'], 'insufficient')
        result = verifier.verify(self.record,csv=self.csv)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['model_values_compared'], 0)
        self.assertEqual(result['observation_summary']['different'], 2)
        self.assertEqual(result['model_summary']['unknown'], 4)

    def test_model_only(self):
        self.record['selected']['origin'] = 'model'
        self.record['verification'] = 'model-only'
        result = verifier.verify(self.record)
        self.assertEqual(result['status'], 'agree')
        self.assertEqual(result['summary_check'], 'models')
        self.assertIsNone(result['observation_summary'])
        self.record['summary'].update(equal=3,different=1)
        self.assertEqual(verifier.verify(self.record)['status'], 'mismatch')

    def test_signed_overflow_unavailable_in_selected(self):
        for side in self.record['builds']:
            side['model'] = dict(bits=8,signed=True,steps=[['div','-1']])
        self.record.update(domain=['-128','-128'], verification='partial')
        self.record['selected'].update(input='-128',a=None,b=None,traceA=[],traceB=[],kind='unknown',
                                       origin='unknown',error='unsupported-model')
        self.record['summary'].update(equal=0,different=0,unknown=1,issues=['unsupported-model'],
                                      firstObservedOrPredictedDifference=None)
        self.assertEqual(verifier.verify(self.record)['status'], 'partial')

    def test_unverified_link_cannot_supply_a_trace(self):
        h = 'a'*64
        self.record['builds'][0].update(modules=[h],link=dict(callerModule=h,calleeModule=h,
            callRva='0x1',entryRva='0x2',status='unverified'))
        self.record['selected']['traceA'] = []
        self.record['summary']['issues'] = ['unverified-link']
        self.record['verification'] = 'partial'
        result = verifier.verify(self.record,csv=self.csv)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['model_values_compared'], 4)
        self.assertEqual(result['model_summary']['unknown'], 4)
        self.record['selected']['traceA'] = ['27','27','6']
        self.assertEqual(verifier.verify(self.record,csv=self.csv)['status'], 'mismatch')

    def test_summary_requires_consistent_issues(self):
        self.record['summary'].update(equal=1,unknown=1)
        self.assertEqual(verifier.verify(self.record)['status'], 'mismatch')
        self.record['summary'].update(equal=2,unknown=0,issues=['unsupported-model'])
        self.record['verification'] = 'partial'
        self.assertEqual(verifier.verify(self.record,csv=self.csv)['status'], 'mismatch')

    def test_reject_malformed_domains_and_ids(self):
        for bounds in (['8','4104'],['10','8'],['8','8'],['0'],['8.0','10'],[True,'9']):
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                verifier.verify(dict(self.record,domain=bounds))
        for bad in (CSV+ 'A,10,7,px\n',CSV.replace('px','ms'),CSV.replace('A,9','A,09'),
                    CSV.replace('B,8,6,px','B,8,6,pt'),CSV.replace('A,','constructor,')):
            self.csv.write_text(bad)
            with self.assertRaises(ValueError):
                verifier.verify(self.record,csv=self.csv)
        self.csv.write_text(CSV)
        for build in ('A', 'missing'):
            with self.assertRaises(ValueError):
                verifier.verify(self.record,csv=self.csv,b=build)

    def test_declared_hash_sets_only(self):
        folders = [self.tmp/'old',self.tmp/'new']
        for folder, build in zip(folders,self.record['builds']):
            folder.mkdir()
            payload = build['side'].encode()
            (folder/'sample').write_bytes(payload)
            h = hashlib.sha256(payload).hexdigest()
            build.update(modules=[h],link=dict(callerModule=h,calleeModule=h,callRva='0x1',entryRva='0x2',
                                               status='declared'))
        result = verifier.verify(self.record,csv=self.csv,folder_a=folders[0],folder_b=folders[1])
        self.assertEqual(result['module_hash_matches'],{'A':True,'B':True})
        self.assertIn('unverified',result['scope'])
        (folders[1]/'other').write_bytes(b'changed')
        self.assertEqual(verifier.verify(self.record,folder_b=folders[1])['status'],'mismatch')
        (folders[0]/'unexpected').symlink_to(self.csv)
        with self.assertRaises(ValueError):
            verifier.verify(self.record,folder_a=folders[0])

    def test_cli_exit_codes(self):
        report = self.tmp/'selected.json'
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            report.write_text(json.dumps(self.record))
            self.assertEqual(verifier.main([str(report),'--observations',str(self.csv)]),0)
            self.assertEqual(verifier.main([str(report),'--observations',str(self.csv),'--b','C']),1)
            report.write_text('{"a":1,"a":2}')
            self.assertEqual(verifier.main([str(report)]),2)


if __name__ == '__main__':
    unittest.main()
