"""Run the explicit Developer ID and notarization steps on a fresh release copy."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import tempfile
import zipfile
from archives import entries
from package_app import package, verify

HERE = Path(__file__).resolve().parent
SIGN = '/usr/bin/codesign'
JVM_HOSTS = {'python/bin/python3.12', 'jre/bin/java'}


def mach_type(path):
    """Inspect file headers without executing a bundled helper. Reject Java class files."""
    with path.open('rb') as src:
        first = src.read(16)
        if len(first)<16:
            return
        if first[:4] in (b'\xca\xfe\xba\xbe', b'\xca\xfe\xba\xbf'):
            size = int.from_bytes(first[4:8], 'big')
            if not 0 < size <= 16:  # .class magic collides with FAT_MAGIC
                return
            offset = int.from_bytes(src.read(8 if first[3]==191 else 4),'big')
            src.seek(offset)
            first = src.read(16)
        if len(first) >= 16 and first[:4] in (b'\xcf\xfa\xed\xfe', b'\xce\xfa\xed\xfe'):
            return struct.unpack_from('<I',first,12)[0]


def code_items(app):
    resources = app/'Contents/Resources'
    for path,name,_,_ in entries(resources):
        if path.is_symlink():
            continue
        if path.is_dir():
            if path.suffix in ('.framework','.app','.xpc','.appex'):
                raise ValueError(f'New nested bundle needs explicit signing order: {name}')
            continue
        kind = mach_type(path)
        if kind in (2,6,8):  # MH_EXECUTE, MH_DYLIB and MH_BUNDLE
            # entries() resolves aliases for containment checks, including
            # macOS /var -> /private/var. Keep the caller's spelling for signing.
            yield resources/name,kind == 2


def identity(request):
    listing = subprocess.check_output(['/usr/bin/security','find-identity','-v','-p','codesigning'],text=True)
    matches = [key for key, name in re.findall(r'([0-9A-F]{40}) "(Developer ID Application: [^"]+)"',listing)
               if request in (key,name)]
    if len(matches)!=1:
        raise ValueError('Specify one valid Developer ID Application identity by full name or fingerprint.')
    return matches[0]


def component_id(identifier,relative):
    suffix=hashlib.sha256(relative.encode()).hexdigest()[:20]
    return f'{identifier}.component.{suffix}'


def sign_and_verify(args):
    subprocess.run(args,check=True)
    subprocess.run([SIGN,'--verify','--strict',args[-1]],check=True)


def jar_items(app):
    """JNA and FlatLaf may extract their own Apple Silicon libraries at runtime."""
    for jar in sorted((app/'Contents/Resources').rglob('*.jar')):
        if jar.is_symlink():
            continue
        with zipfile.ZipFile(jar) as src:
            names=src.namelist()
            native=[n for n in names if n.endswith(('.dylib','.jnilib'))
                    and ('arm64' in n.lower() or 'aarch64' in n.lower())]
            if not native:
                continue
            if len(set(names))!=len(names):
                raise ValueError(f'Duplicate members in {jar.name}')
            if any(re.match(r'^META-INF/(SIG-|[^/]+\.(SF|RSA|DSA|EC)$)',n,re.I) for n in names):
                raise ValueError(f'Cannot repack an upstream signed JAR: {jar.name}')
            yield jar,native


def sign_jar(app,jar,members,key):
    # Never extract a ZIP member by its archive path. Keep all Java classes,
    # licenses and resources for other platforms intact in the release copy.
    bundle_id=plistlib.loads((app/'Contents/Info.plist').read_bytes())['CFBundleIdentifier']
    with tempfile.TemporaryDirectory(dir=app.parent,prefix='jar-') as temp:
        result=Path(temp)/'signed.jar'
        with zipfile.ZipFile(jar) as src, zipfile.ZipFile(result,'x') as dst:
            dst.comment=src.comment
            for info in src.infolist():
                data=src.read(info)
                if info.filename in members:
                    library=Path(temp)/'component.dylib'
                    library.write_bytes(data)
                    if mach_type(library) not in (6,8):
                        raise ValueError(f'Unexpected library type in {jar.name}')
                    reference=jar.relative_to(app).as_posix()+'!/'+info.filename
                    sign_and_verify([SIGN,'--force','--sign',key,'--timestamp',
                                     '--identifier',component_id(bundle_id,reference),library])
                    data=library.read_bytes()
                dst.writestr(info,data)
        with zipfile.ZipFile(result) as check:
            if check.testzip() is not None:
                raise ValueError(f'Unable to verify {jar.name}')
        result.replace(jar)


def command(app,identifier,key,path=None,executable=True):
    args=[SIGN,'--force','--sign',key,'--timestamp']
    if executable:
        args.extend(['--options','runtime'])
    if path is None:
        return args+[app]
    relative=path.relative_to(app/'Contents/Resources').as_posix()
    args.extend(['--identifier',component_id(identifier,relative)])
    if executable and relative in JVM_HOSTS:
        args.extend(['--entitlements',HERE/'jvm.entitlements'])
    return args+[path]


def plan(app,key):
    bundle_id=plistlib.loads((app/'Contents/Info.plist').read_bytes())['CFBundleIdentifier']
    commands=[command(app,bundle_id,key,path,main) for path,main in code_items(app)]
    if sum('--entitlements' in cmd for cmd in commands)!=2:
        raise ValueError('Missing Java or Python executable')
    commands.append(command(app,bundle_id,key))
    return commands


def developer_id(app,folder,requested):
    key=identity(requested)
    folder=folder.expanduser().resolve()
    if folder.is_relative_to(app):
        raise ValueError('Choose a destination outside the input app')
    folder.mkdir(parents=True,exist_ok=False)
    dest=folder/app.name
    subprocess.run(['/usr/bin/ditto',app,dest],check=True)
    commands=plan(dest,key)
    for jar,members in list(jar_items(dest)):
        sign_jar(dest,jar,members,key)
    for args in commands:
        sign_and_verify(args)
    verify(dest,False)
    print('Signed copy:',dest)


def notarize(app,profile):
    if not profile.strip():
        raise ValueError('Require an existing notarytool profile.')
    # Reject ad hoc and development builds before running any network command.
    info=subprocess.check_output([SIGN,'-d','--verbose=4',app],stderr=subprocess.STDOUT,text=True)
    required=(r'^Authority=Developer ID Application: .+', r'^CodeDirectory .*flags=.+\b(runtime)\b', r'^Timestamp=.+')
    if not all(re.search(pattern,info,re.MULTILINE) for pattern in required):
        raise ValueError('Requires a timestamped Developer ID release with hardened runtime.')
    with tempfile.TemporaryDirectory(dir=app.parent,prefix='notary-') as tmp:
        submitted=Path(tmp)/'submission.zip'
        subprocess.run(['/usr/bin/ditto','-c','-k','--keepParent',app,submitted],check=True)
        answer=json.loads(subprocess.check_output(['/usr/bin/xcrun','notarytool','submit',submitted,
                  '--keychain-profile',profile,'--wait','--output-format','json']))
        print('Apple submission:',answer.get('id'),answer.get('status'))
        if answer.get('status')!='Accepted':
            raise RuntimeError('Apple did not accept this build. Review the notarytool log.')
    subprocess.run(['/usr/bin/xcrun','stapler','staple',app],check=True)
    package(app, None, notarized=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest='action',required=True)
    for action in ('plan','sign','notarize'):
        p=sub.add_parser(action)
        p.add_argument('app',type=Path)
        if action=='sign':
            p.add_argument('--identity',required=True)
            p.add_argument('--output',required=True,type=Path)
        if action=='notarize':
            p.add_argument('--profile',required=True)
    args=parser.parse_args()
    app=args.app.expanduser().resolve(strict=True)
    if app.name!='ReverseMaxxing.app':
        parser.error('Expected ReverseMaxxing.app')
    verify(app,False)
    if args.action=='plan':
        commands=plan(app,'local-preview')
        print('Nested code:',len(commands)-1,'Hardened executables:',sum('--options' in c for c in commands))
        print('Apple Silicon libraries embedded in JARs:',sum(len(items) for _,items in jar_items(app)))
        print('JVM hosts:', ', '.join(sorted(JVM_HOSTS)))
    elif args.action=='sign':
        developer_id(app,args.output,args.identity)
    else:
        notarize(app,args.profile)


if __name__=='__main__':
    main()
