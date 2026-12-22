"""Package a signed Mac app, verify every unpacked member and write its checksum locally."""
import argparse
from pathlib import Path
import subprocess
import tempfile

from archives import manifest, receipt, write_zip


def verify(app, notarized):
    subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], check=True)
    if notarized:
        subprocess.run(['/usr/bin/xcrun','stapler','validate',app],check=True)
        subprocess.run(['/usr/sbin/spctl','--assess','--type','execute','--verbose',app],check=True)


def package(app, target, notarized=False):
    app=app.expanduser().resolve(strict=True)
    if app.name!='ReverseMaxxing.app' or not app.is_dir():
        raise ValueError('Expected a ReverseMaxxing.app bundle')
    resources=app/'Contents/Resources'
    if (resources/'original').exists():
        raise ValueError('This earlier application is private. Choose the Studio build output.')
    for relative in ('python/bin/python3.12','python/lib/libpython3.12.dylib','jre/bin/java',
                     'jre/lib/server/libjvm.dylib','engines/ghidra/Ghidra/application.properties',
                     'LICENSE','THIRD-PARTY.md','DEPENDENCIES.json','reversemaxxing/engine.py','web/studio.js',
                     'reversemaxxing/components.py','reversemaxxing/pipeline_store.py','reversemaxxing/workspace.py',
                     'web/lessons.js','web/worksheet.js','web/playground.js','web/playground.css',
                     'web/editor.js','web/runtime.js','web/runtime-worker.js','web/languages/wasi.js',
                     'web/languages/python-3.11.3.wasm','web/languages/python.fs','web/languages/lua.wasm',
                     'web/languages/wasmedge_quickjs.wasm','web/languages/clang.wasm',
                     'web/languages/clang.fs','web/languages/wasm-ld.wasm','web/pipeline.js','web/arithmetic.js','web/debug.js','web/findbytes.js',
                     'reversemaxxing/lesson_worker.py','reversemaxxing/scripts.py','examples/byte-map','examples/callers'):
        if not (resources/relative).is_file():
            raise FileNotFoundError(relative)
    target=(target or app.with_name('ReverseMaxxing-macOS-arm64.zip')).expanduser().absolute()
    if target.resolve().is_relative_to(app) or target.is_symlink():
        raise ValueError('Choose an external ZIP path')
    sidecar=Path(str(target)+'.sha256')
    if target.exists() or sidecar.exists() or sidecar.is_symlink():
        raise FileExistsError(f'Archive or checksum already exists for {target}')
    verify(app,notarized)
    target.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=target.parent,prefix='Проверка ReverseMaxxing ') as tmp:
        checked=Path(tmp)/'unpacked'
        draft=Path(tmp)/target.name
        if notarized:
            # Apple tickets and filesystem metadata must survive the round trip.
            subprocess.run(['/usr/bin/ditto','-c','-k','--keepParent',app,draft],check=True)
        else:
            write_zip(app,draft)
        subprocess.run(['/usr/bin/ditto','-x','-k',draft,checked],check=True)
        clone=checked/app.name
        verify(clone,notarized)
        original,restored=manifest(app),manifest(clone)
        if original!=restored:
            diff=sorted(k for k in set(original)|set(restored) if original.get(k)!=restored.get(k))
            raise ValueError(f'ZIP contents differ after unpacking: {diff[:8]}')
        print(f'Verified {len(original)} entries in the unpacked signed app.',flush=True)
        # Link instead of replacing any concurrently created release.
        target.hardlink_to(draft)
    receipt(target)


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('app',type=Path)
    p.add_argument('target',type=Path,nargs='?')
    p.add_argument('--notarized',action='store_true',help='Preserve a stapled ticket and require Gatekeeper acceptance')
    args=p.parse_args()
    package(args.app,args.target,args.notarized)
