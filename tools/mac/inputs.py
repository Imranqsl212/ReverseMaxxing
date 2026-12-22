# SPDX-License-Identifier: MIT
"""Create or inspect portable macOS build inputs without launching their contents."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import posixpath
import shutil
import stat
import subprocess
import tempfile
import unicodedata
import zipfile

from archives import manifest, receipt, sha256, write_zip
from normalize import EXCLUDED, normalize_python, normalize_records

ROOT = Path(__file__).resolve().parents[2]
LOCK = Path(__file__).with_name('inputs.lock.json')
PYTHON_DIR = 'cpython-3.12-macos-aarch64-none'
JLINK_MODULES = ('java.se,jdk.unsupported,jdk.compiler,jdk.zipfs,jdk.charsets,jdk.crypto.ec,'
                 'jdk.localedata,jdk.management,jdk.jdi,jdk.attach,jdk.naming.dns,jdk.jsobject,'
                 'jdk.xml.dom,jdk.security.auth,jdk.nio.mapmode,jdk.jartool')


def materials():
    return {name:sha256(ROOT/'port'/name) for name in
            ('requirements.txt', 'package.json', 'package-lock.json')}


def verify_locks(data):
    if data['locks'] != materials():
        raise ValueError('Dependency files changed. Prepare and review a new input snapshot.')


def inventory(root):
    return tree_identity(manifest(root))


def tree_identity(files):
    data = json.dumps(files,separators=(',',':'),sort_keys=True).encode()
    return {'files':len(files), 'tree_sha256':hashlib.sha256(data).hexdigest()}


def locked(source):
    lock = json.loads(LOCK.read_text())
    verify_locks(lock)
    if source.is_symlink() or not source.is_file() or sha256(source) != lock['sha256']:
        raise ValueError('Unexpected snapshot SHA-256. No dependencies were extracted.')
    return lock


def zip_inventory(z):
    """Compute the same logical tree as archives.manifest, entirely inside the ZIP."""
    files, links, names, prefixes = {}, {}, {}, set()
    if z.comment:
        raise ValueError('Unexpected dependency archive metadata')
    for item in z.infolist():
        name = item.filename
        stem = name.removesuffix('/')
        path = PurePosixPath(stem)
        key = unicodedata.normalize('NFC', stem).casefold()
        mode = item.external_attr >> 16
        if (not stem or stem == '.' or path.is_absolute() or path.as_posix() != stem or '..' in path.parts
                or ':' in stem or '\\' in stem or name != item.orig_filename or key in names
                or item.comment or item.extra or item.flag_bits & 1 or not name.isprintable()
                or mode not in (0o40755, 0o100644, 0o100755, 0o120777)
                or item.is_dir() != stat.S_ISDIR(mode) or item.is_dir() and item.file_size):
            raise ValueError('Review unexpected dependency archive member')
        names[key] = item.is_dir()
        prefixes.update(p.as_posix() for p in PurePosixPath(key).parents)
        if stat.S_ISLNK(mode):
            if item.file_size > 4096:
                raise ValueError('Unexpected dependency link size')
            target = z.read(item).decode('utf8')
            if not target or target.startswith('/') or not target.isprintable() or ':' in target or '\\' in target:
                raise ValueError('Expected a relative dependency link')
            links[stem] = posixpath.normpath(posixpath.join(posixpath.dirname(stem), target))
        with z.open(item) as src:
            digest = hashlib.file_digest(src, 'sha256').hexdigest()
        files[name] = f'{mode:o} {digest}'
    if any(not names.get(name, True) for name in prefixes):
        raise ValueError('A dependency file cannot also be a parent directory')
    if not files or any(target not in files or target in links for target in links.values()):
        raise ValueError('Empty dependency archive or unresolved dependency link')
    return files


def engine_selector():
    # Only import our checked-in selection rules. The inspected archive stays data.
    spec = importlib.util.spec_from_file_location('kit_engine_selector', ROOT/'port/unpack.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def engine_inventory(archive, files, selector):
    selected = {name.removeprefix('engine/'):row for name,row in files.items()
                if name.startswith('engine/') and not name.endswith('/')}
    digest = hashlib.sha256()
    omitted = []
    # Match Path ordering and raw digest bytes in port/unpack.selected_files.
    for name in sorted(selected, key=lambda item:PurePosixPath(item).parts):
        mode, fingerprint = selected[name].split()
        if mode not in ('100644','100755') or selector.destination(name) is None:
            raise ValueError('Unexpected engine input type or location')
        digest.update(name.encode('utf8') + b'\0' + bytes.fromhex(fingerprint))
        if name.startswith(selector.SERVER_WRAPPER):
            omitted.append('engine/'+name)
    if selector.WHEEL not in selected or digest.hexdigest() != selector.FINGERPRINT:
        raise ValueError('Selected engine inputs differ from the checked-in fingerprint')
    return dict(verified_inputs=len(selected), selected_sha256=digest.hexdigest(),
                server_launcher_omissions=len(omitted),
                omitted_bytes=sum(archive.getinfo(p).file_size for p in omitted),
                wheel=selector.WHEEL, wheel_sha256=selected[selector.WHEEL].split()[1])


def npm_inventory(archive, files):
    """Review installed package metadata, including the non-shipping build tools."""
    lock = json.loads((ROOT/'port/package-lock.json').read_bytes())['packages']
    build_only = {'esbuild','@esbuild/darwin-arm64'}
    names = build_only | {'react','react-dom','scheduler'}
    expected = {'node_modules/'+name+'/package.json' for name in names}
    if {p for p in files if p.startswith('node_modules/') and p.endswith('/package.json')} != expected:
        raise ValueError('Unexpected npm package set in the base snapshot')
    result = []
    for name in sorted(names):
        key = 'node_modules/'+name
        path = key+'/package.json'
        item = json.loads(archive.read(path))
        spec = lock[key]
        if (item.get('name') != name or item.get('version') != spec['version']
                or item.get('license') != spec['license'] or spec['license'] != 'MIT'):
            raise ValueError('Installed npm package metadata differs from package-lock.json')
        notice = 'node_modules/esbuild/LICENSE.md' if name in build_only else key+'/LICENSE'
        if notice not in files or not archive.getinfo(notice).file_size:
            raise ValueError('Missing npm package notice')
        result.append(dict(name=name, version=item['version'], license=item['license'],
                           role='build-only' if name in build_only else 'bundled-ui',
                           metadata=path, metadata_sha256=files[path].split()[1],
                           notice=notice, notice_sha256=files[notice].split()[1],
                           notice_status='shared-package-notice' if name.startswith('@esbuild/') else 'bundled',
                           lock_tarball_integrity=spec['integrity']))
    return result


def verify(source, *, details=False):
    """Offline preflight for both the compressed ZIP and the unpacked inventory."""
    lock = locked(source)
    with zipfile.ZipFile(source) as archive:
        files = zip_inventory(archive)
        if tree_identity(files) != {k: lock[k] for k in ('files', 'tree_sha256')}:
            raise ValueError('Archived dependency files differ from the locked tree')
        report = {'format': 'rmx-mac-inputs-v1', **lock, 'entries': files}
        if details:
            report['engine'] = engine_inventory(archive,files,engine_selector())
            report['npm'] = npm_inventory(archive,files)
    return report


def jre(target):
    java = subprocess.check_output(['/usr/libexec/java_home','-v','21'],text=True).strip()
    subprocess.run([Path(java)/'bin/jlink','--add-modules',JLINK_MODULES,
                    '--no-header-files','--no-man-pages','--strip-debug','--compress=zip-6',
                    '--output',target],check=True)


def create(args):
    src = args.dependencies.resolve(strict=True)
    if args.output.is_symlink() or args.output.exists():
        raise FileExistsError('Choose a new archive name')
    output = args.output.resolve()
    sidecar = output.with_name(output.name + '.sha256')
    if sidecar.is_symlink() or sidecar.exists():
        raise FileExistsError('Choose a new archive and receipt name')
    if args.record and (args.record.is_symlink() or args.record.exists()
                        or args.record.resolve() in (output, sidecar)):
        raise FileExistsError('Record the candidate lock at a separate new path')
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='inputs-',dir=output.parent) as temp:
        stage = Path(temp)/'contents'
        sdk = args.engine or src/'ghidra-12.1.4'
        py = src/'runtime'/PYTHON_DIR
        for path,name in engine_selector().selected_files(sdk):
            target = stage/'engine'/name
            target.parent.mkdir(exist_ok=True,parents=True)
            shutil.copyfile(path,target)
        for name in ('packages',):
            shutil.copytree(src/name,stage/name,symlinks=True,ignore=shutil.ignore_patterns(*EXCLUDED))
            normalize_records(stage/name)
        shutil.copytree(src/'node_modules',stage/'node_modules',symlinks=True,
                        ignore=shutil.ignore_patterns('.DS_Store','.package-lock.json'))
        rt = stage/'runtime'/PYTHON_DIR
        (rt/'bin').mkdir(parents=True)
        shutil.copy2(py/'bin/python3.12',rt/'bin/python3.12')
        shutil.copytree(py/'include',rt/'include')
        shutil.copytree(py/'lib/python3.12',rt/'lib/python3.12',ignore=shutil.ignore_patterns(
            '__pycache__','*.pyc','.DS_Store','site-packages','ensurepip','idlelib',
            'tkinter','_tkinter*','turtledemo','test'))
        shutil.copy2(py/'lib/libpython3.12.dylib',rt/'lib/libpython3.12.dylib')
        normalize_python(rt)
        jre(stage/'jre')
        # No home directory, credentials, package-manager caches or project files.
        for path in stage.rglob('*'):
            if path.is_symlink() or not path.is_file():
                continue
            if str(Path.home()).encode()+b'/' in path.read_bytes():
                raise ValueError(f'Personal path in {path.relative_to(stage)}')
        lock = {'locks':materials(), **inventory(stage)}
        archive = Path(temp)/output.name
        write_zip(stage, archive, parent=False)
        lock['sha256'] = sha256(archive)
        if args.record:
            with args.record.open('x') as f:
                json.dump(lock,f,indent=2,sort_keys=True)
                f.write('\n')
        elif lock != json.loads(LOCK.read_text()):
            raise ValueError('Input differs from the pinned snapshot. Use --record to review a new lock.')
        output.hardlink_to(archive)
        receipt(output)


def restore(source,target):
    lock = verify(source)
    target.mkdir(parents=True,exist_ok=False)
    subprocess.run(['/usr/bin/ditto','-x','-k',source,target],check=True)
    if inventory(target) != {k:lock[k] for k in ('files','tree_sha256')}:
        raise ValueError('Extracted dependency files differ from the locked tree')
    print('Offline dependencies verified and staged',flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    actions=p.add_subparsers(dest='action',required=True)
    make=actions.add_parser('create')
    make.add_argument('dependencies',type=Path,help='Prepared build directory')
    make.add_argument('output',type=Path)
    make.add_argument('--engine',type=Path,help='Prepared engine inputs outside the build directory')
    make.add_argument('--record',type=Path,help='Write a new lock for review instead of enforcing the pinned lock')
    load=actions.add_parser('restore')
    load.add_argument('source',type=Path)
    load.add_argument('target',type=Path)
    audit=actions.add_parser('verify', help='Verify the compressed and logical inventory without extracting')
    audit.add_argument('source',type=Path)
    audit.add_argument('--report',type=Path,help='New local manifest JSON')
    java=actions.add_parser('jre')
    java.add_argument('target',type=Path)
    args=p.parse_args()
    if args.action=='verify':
        try:
            report=verify(args.source,details=True)
            if args.report:
                with args.report.open('x',encoding='utf8',newline='\n') as f:
                    json.dump(report,f,sort_keys=True,indent=2)
                    f.write('\n')
            print(f'Verified {report["files"]} entries, ZIP SHA-256 {report["sha256"]}, tree SHA-256 {report["tree_sha256"]}')
            print(f'Engine inputs {report["engine"]["verified_inputs"]}, server launcher omissions '
                  f'{report["engine"]["server_launcher_omissions"]}, npm packages {len(report["npm"])}')
        except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as exc:
            p.error(str(exc) if type(exc) is ValueError else 'Unable to read the snapshot or write a new report')
    elif args.action=='create':create(args)
    elif args.action=='jre':jre(args.target)
    else:restore(args.source,args.target)
