# SPDX-License-Identifier: MIT
"""Offline numerical replay of a studio-width/1 JSON export. Only reads data files."""
import argparse
import hashlib
import json
import operator
from pathlib import Path
import re
import sys


LIMIT = 4096
UNITS = {'px', 'ms', 's', 'samples', 'frames', 'bytes', 'pt', '%', 'subpixels'}
OPS = {'add': operator.add, 'sub': operator.sub, 'mul': operator.mul, 'shr': operator.rshift,
       'shl': operator.lshift, 'and': operator.and_, 'or': operator.or_, 'xor': operator.xor}
FIRST = 'firstObservedOrPredictedDifference'
ISSUES = {'missing-model', 'unsupported-model', 'model-conflict', 'incomplete-observations', 'unverified-link'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def integer(text):
    require(isinstance(text, str) and re.fullmatch(r'0|-?[1-9][0-9]{0,19}', text), 'Expected decimal strings')
    value = int(text)
    require(-(1 << 63) <= value < 1 << 64, 'Integer out of range')
    return value


def load_text(path):
    path = Path(path)
    require(path.is_file(), 'Expected a regular input file')
    with path.open('rb') as f:
        data = f.read(2**20 + 1)
    require(len(data) <= 2**20, 'Expected a file up to 1 MiB')
    return data.decode('utf-8-sig')


def unique(items):
    record = dict(items)
    require(len(items) == len(record), 'Duplicate JSON key')
    return record


def observations(path, a, b, unit):
    lines = load_text(path).strip().split('\n')
    require(lines[0].rstrip('\r') == 'build,input,output,unit', 'Unexpected CSV header')
    data, original = {}, None
    for line in lines[1:]:
        fields = [field.strip() for field in line.split(',')]
        require(len(fields) == 4, 'Expected four unquoted CSV fields')
        name, x, y, u = fields
        require(re.fullmatch(r'[\w.-]{1,64}', name) and name not in {'__proto__', 'constructor', 'prototype'},
                'Invalid build ID')
        require(re.fullmatch(r'[\w%/-]{1,16}', u) and (u[0].isalpha() or u[0]=='%'), 'Invalid CSV unit')
        original = original or u
        require(u == original and (u if u in UNITS else 'other') == unit, 'Inconsistent units')
        series = data.setdefault(name, {})
        require(len(data) <= 16 and len(series) < LIMIT, 'CSV exceeds the per-build or build count limit')
        require(x not in series, 'Duplicate input for one build')
        integer(x)
        integer(y)
        series[x] = y
    require(a != b and a in data and b in data, 'Select two distinct CSV build IDs')
    return data[a], data[b]


def hashes(folder):
    path = Path(folder)
    require(path.is_dir() and not path.is_symlink(), 'Expected a directory of regular files')
    result = set()
    for member in path.iterdir():
        require(not member.is_symlink() and member.is_file(), 'Expected only regular files within each folder')
        digest = hashlib.sha256()
        with member.open('rb') as f:
            for block in iter(lambda: f.read(65536), b''):
                digest.update(block)
        result.add(digest.hexdigest())
    return result


def compile_steps(model):
    """Translate a bounded list of integer operations to data for replay."""
    if model is None:
        return None
    require(isinstance(model, dict) and set(model) == {'bits', 'signed', 'steps'}, 'Invalid model')
    bits, signed, steps = model['bits'], model['signed'], model['steps']
    require(type(bits) is int and bits in (8, 16, 32, 64) and type(signed) is bool, 'Invalid integer type')
    require(isinstance(steps, list) and 1 <= len(steps) <= 32, 'Invalid number of operations')
    modulus = 1 << bits
    minimum = -(modulus // 2) if signed else 0
    compiled = []
    for step in steps:
        require(isinstance(step, list) and len(step) == 2, 'Invalid step')
        op, operand = step
        require(isinstance(op, str) and (op in OPS or op == 'div'), 'Unsupported operation')
        k = integer(operand)
        require(minimum <= k < minimum + modulus, 'Operand outside declared width')
        require(op != 'div' or k != 0, 'Zero divisor')
        require(op not in ('shl', 'shr') or 0 <= k < bits, 'Invalid shift distance')
        compiled.append((op, k))

    def trace(x):
        if not minimum <= x < minimum + modulus:
            return []
        values = []
        for op, k in compiled:
            if op == 'div':
                if signed and x == minimum and k == -1:
                    return []
                quotient = abs(x) // abs(k)
                x = -quotient if (x < 0) != (k < 0) else quotient
            else:
                x = OPS[op](x, k)
            x = (x - minimum) % modulus + minimum
            values.append(str(x))
        return values
    return trace


def inspect_build(build, side):
    require(isinstance(build, dict) and build.get('side') == side, 'Expected ordered sides A and B')
    modules = build['modules']
    require(isinstance(modules, list) and all(isinstance(h, str) and re.fullmatch('[a-fA-F0-9]{64}', h)
            for h in modules) and sorted(set(modules)) == modules, 'Invalid SHA-256 list')
    link = build['link']
    if link is not None:
        require(isinstance(link, dict) and link.get('status') in ('declared', 'unverified') and
                all(link.get(k) in modules for k in ('callerModule','calleeModule')),
                'Invalid declared module references')
        for k in ('callRva','entryRva'):
            require(isinstance(link.get(k), str) and re.fullmatch('0x[0-9a-f]{1,16}', link[k], re.I),
                    'Invalid declared module offset')
    model = compile_steps(build['model'])
    return None if link and link['status'] == 'unverified' else model


def rollup():
    return {'equal': 0, 'different': 0, 'unknown': 0, FIRST: None}


def count(summary, x, values):
    kind = 'unknown' if None in values else 'equal' if values[0] == values[1] else 'different'
    summary[kind] += 1
    if kind == 'different' and summary[FIRST] is None:
        summary[FIRST] = x
    return kind


def verify(record, *, csv=None, a='A', b='B', folder_a=None, folder_b=None):
    require(isinstance(record, dict) and type(record.get('version')) is int and record['version'] == 1
            and record.get('method') == 'studio-width/1', 'Unsupported export format')
    require(isinstance(record['domain'], list) and len(record['domain']) == 2, 'Invalid domain')
    lo, hi = map(integer, record['domain'])
    require(1 <= hi-lo+1 <= LIMIT, 'Expected an inclusive domain of 1 to 4096 inputs')
    require(record['unit'] in UNITS | {'other'}, 'Invalid exported unit')
    require(isinstance(record['builds'], list) and len(record['builds']) == 2, 'Expected two builds')
    models = [inspect_build(build, side) for build, side in zip(record['builds'], 'AB')]
    selected, summary = record['selected'], record['summary']
    require(isinstance(selected, dict) and isinstance(summary, dict), 'Invalid selection or summary')
    picked = integer(selected['input'])
    require(lo <= picked <= hi, 'Selected input outside the domain')
    for key in ('a','b'):
        if selected[key] is not None:
            integer(selected[key])
    issues = summary['issues']
    require(isinstance(issues, list) and len(set(issues)) == len(issues) and set(issues) <= ISSUES,
            'Invalid issues')
    require(all(type(summary[k]) is int and 0 <= summary[k] <= LIMIT for k in ('equal','different','unknown'))
            and sum(summary[k] for k in ('equal','different','unknown')) == hi-lo+1, 'Invalid summary counts')
    first = summary[FIRST]
    require((not summary['different'] and first is None) or (
            summary['different'] and lo <= integer(first) <= hi-summary['different']+1), 'Invalid first difference')
    require(selected['origin'] in ('observed','model','unknown'), 'Invalid selection origin')
    recorded = selected['origin'] == 'observed' or (selected['origin'] == 'unknown' and
                ('incomplete-observations' in issues or 'model-conflict' in issues))
    supplied = observations(csv,a,b,record['unit']) if csv is not None else None
    problems, folders = [], {}
    for build, folder in zip(record['builds'], (folder_a,folder_b)):
        if folder is not None:
            require(build['modules'], 'No module hashes in the export for side '+build['side'])
            ok = hashes(folder) == {h.lower() for h in build['modules']}
            folders[build['side']] = ok
            if not ok:
                problems.append('module-hashes-'+build['side'])
    if any(r['model'] is None for r in record['builds']) and not set(issues) & {'missing-model','unsupported-model'}:
        problems.append('unreported-missing-model')
    if 'missing-model' in issues and all(r['model'] is not None for r in record['builds']):
        problems.append('unexpected-missing-model')
    if any((r['link'] or {}).get('status') == 'unverified' for r in record['builds']) != ('unverified-link' in issues):
        problems.append('inconsistent-link-status')
    if recorded and summary['unknown'] and not set(issues) & {'incomplete-observations','model-conflict'}:
        problems.append('unknown-without-observation-issue')
    predicted, observed = rollup(), rollup()
    comparisons = conflicts = 0
    first_conflict = None
    errors = set()
    for x in range(lo, hi+1):
        key = str(x)
        traces = [model(x) if model else [] for model in models]
        values = [t[-1] if t else None for t in traces]
        model_kind = count(predicted, key, values)
        unavailable = any(m and not t for m,t in zip(models,traces))
        # Never synthesize a missing observation from a predicted output.
        measured = [series.get(key) for series in supplied] if supplied else None
        if measured is None and recorded and x == picked:
            measured = [selected['a'],selected['b']]
        conflict = False
        if measured is not None:
            obs_kind = count(observed, key, measured)
            for side, p, y in zip('AB',values,measured):
                if p is not None and y is not None:
                    comparisons += 1
                    if p != y:
                        conflict = True
                        conflicts += 1
                        first_conflict = first_conflict or dict(input=key,side=side,model=p,observation=y)
        if recorded and measured is None:
            continue
        pair, kind = (measured,obs_kind) if recorded else (values,model_kind)
        error = ('model-conflict' if recorded and conflict else
                 'incomplete-observations' if recorded and kind == 'unknown' else
                 'unsupported-model' if unavailable else '')
        if error:
            errors.add(error)
        if x == picked:
            actual = dict(input=key,a=pair[0],b=pair[1],traceA=traces[0],traceB=traces[1],
                          origin='unknown' if kind=='unknown' else 'observed' if recorded else 'model',
                          kind=kind,error=error)
            if actual != selected:
                problems.append('selected')
            if not summary[kind] or (first == key and kind!='different') or (kind == 'different' and (
                    first is None or integer(first) > x or (summary['different']==1 and first!=key))):
                problems.append('selected-vs-summary')
    check = 'observations' if recorded and supplied else 'unavailable' if recorded else 'models'
    if check != 'unavailable':
        expected = observed if recorded else predicted
        if any(summary[k] != v for k,v in expected.items()):
            problems.append('summary')
        if (set(issues) & {'model-conflict','incomplete-observations'}) != (
                errors & {'model-conflict','incomplete-observations'}):
            problems.append('observation-issues')
    if not errors.issubset(issues):
        problems.append('missing-issues')
    if check != 'unavailable' and all(models) and 'unsupported-model' in set(issues)-errors:
        problems.append('unexpected-unsupported-model')
    if conflicts:
        problems.append('model-conflict')
    verification = 'partial' if issues else 'checked-against-observations' if recorded else 'model-only'
    if record['verification'] != verification:
        problems.append('verification')
    status = ('mismatch' if problems else 'insufficient' if not any(models) and not supplied else
              'partial' if issues or check == 'unavailable' or (supplied and (
                  observed['unknown'] or record['unit']=='other')) else 'agree')
    return dict(status=status,problems=problems,domain=record['domain'],selected=actual,summary_check=check,
                model_summary=predicted,observation_summary=observed if supplied else None,
                observation_ids=[a,b] if supplied else None,model_values_compared=comparisons,
                model_conflicts=conflicts,first_conflict=first_conflict,module_hash_matches=folders,
                scope='Only the selected row and aggregate counts are exported. '
                      'Model extraction, code, links and observation provenance are unverified.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('record', type=Path)
    parser.add_argument('--observations', type=Path, help='build,input,output,unit CSV')
    parser.add_argument('--a', help='left CSV build ID (default A)')
    parser.add_argument('--b', help='right CSV build ID (default B)')
    parser.add_argument('--folder-a', type=Path, help='compare SHA-256 set of the direct files on side A')
    parser.add_argument('--folder-b', type=Path, help='compare SHA-256 set of the direct files on side B')
    args = parser.parse_args(argv)
    if args.observations is None and (args.a is not None or args.b is not None):
        parser.error('CSV IDs require --observations')
    try:
        report = json.loads(load_text(args.record), object_pairs_hook=unique)
        result = verify(report,csv=args.observations,a=args.a if args.a is not None else 'A',
                        b=args.b if args.b is not None else 'B',folder_a=args.folder_a,folder_b=args.folder_b)
    except (ValueError, KeyError, TypeError, OSError, RecursionError) as exc:
        print(json.dumps(dict(status='invalid',error=str(exc))), file=sys.stderr)
        return 2
    print(json.dumps(result,indent=2,ensure_ascii=False))
    return {'mismatch':1, 'insufficient':2}.get(result['status'],0)


if __name__ == '__main__':
    raise SystemExit(main())
