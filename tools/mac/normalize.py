"""Make the embedded interpreter relocatable before signing a local copy."""
import ast
import csv
import hashlib
import io
from pathlib import Path
import subprocess
import sys

STANDALONE_LIBRARY = '341fde8a7ba1a0ad46549807d20b73769b43c04c516e8feb4d66a0d42c887dcc'
EXCLUDED = ('__pycache__', '*.pyc', 'bin', '.lock', 'uv_cache.json', 'direct_url.json', '.DS_Store')


def normalize_records(packages):
    # uv includes hashes of discarded entry-point scripts with absolute shebangs.
    # Keep records for the files actually shipped, in a stable order.
    for record in packages.glob('*.dist-info/RECORD'):
        with record.open(newline='', encoding='utf-8') as f:
            rows = [r for r in csv.reader(f) if r and not (
                r[0].startswith(('bin/', '../')) or r[0].endswith(('/uv_cache.json', '/direct_url.json')))]
        output = io.StringIO()
        csv.writer(output, lineterminator='\n').writerows(sorted(rows))
        if output.getvalue().encode() != record.read_bytes():
            record.write_text(output.getvalue(),encoding='utf-8')


def normalize_python(runtime, *, standalone=False):
    config = runtime/'lib/python3.12/_sysconfigdata__darwin_darwin.py'
    content = config.read_text()
    marker = '/opt/reversemaxxing/python'
    if marker not in content:
        tree = ast.parse(content)
        values = ast.literal_eval(tree.body[0].value)
        prefix = values['prefix']
        # The hash-pinned standalone archive has not been relocated by uv.
        if standalone:
            if prefix != '/install' or values['exec_prefix'] != prefix:
                raise ValueError('Unexpected standalone Python prefix')
        elif not prefix.startswith('/') or 'cpython-3.12' not in prefix:
            raise ValueError('Unexpected Python sysconfig prefix')
        config.write_text(content.replace(prefix,marker) + '''
# The application may move after installation.
import sys as _sys
for _k, _v in build_time_vars.items():
    if isinstance(_v, str):
        build_time_vars[_k] = _v.replace("/opt/reversemaxxing/python", _sys.base_prefix)
''')
    lib = runtime/'lib/libpython3.12.dylib'
    if standalone:
        # The pinned python-build-standalone library already uses @rpath.
        # Reject even a slightly different binary before skipping developer tools.
        if hashlib.sha256(lib.read_bytes()).hexdigest() != STANDALONE_LIBRARY:
            raise ValueError('Unreviewed standalone Python dylib')
        return
    install = '@rpath/'+lib.name
    current = subprocess.check_output(['/usr/bin/otool','-D',lib],text=True).splitlines()
    if current[-1] != install:
        subprocess.run(['/usr/bin/install_name_tool','-id',install,lib],check=True)
        subprocess.run(['/usr/bin/codesign','--force','--timestamp=none','--sign','-',lib],check=True)


if __name__ == '__main__':
    resources = Path(sys.argv[1]).resolve(strict=True)/'Contents/Resources'
    normalize_python(resources/'python')
    normalize_records(resources/'packages')
