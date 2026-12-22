"""Compile the native arm64 helper from the included C++ sources."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import re
import subprocess
from unpack import BUILD, OUT, ROOT

src = BUILD / 'cpp'
objs = BUILD / 'obj'
objs.mkdir(exist_ok=True)
sdk = subprocess.check_output(['xcrun','--show-sdk-path'],text=True).strip()
modern = (BUILD / "engine122/packages/pyghidra-3.2.0.dist-info").is_dir()
flags = ['xcrun','clang++','-nostdinc++','-isystem',sdk+'/usr/include/c++/v1',
         '-std=c++17' if modern else '-std=c++14','-arch','arm64',
         '-mmacosx-version-min=14.0' if modern else '-mmacosx-version-min=13.0','-O2','-w']
make = (src / 'Makefile').read_text().replace('\\\n',' ')
units = []
for group in ('CORE','DECCORE','GHIDRA'):
    line = re.search('^'+group+r'\s*=\s*(.+)$',make,re.M)[1]
    units += [w for w in line.split() if re.fullmatch(r'[A-Za-z0-9_]+',w)]
for extra in ('coreext_*.cc','ghidraext_*.cc'):
    units += sorted(p.stem for p in src.glob(extra))

def compile_unit(unit):
    result = objs / (unit + '.o')
    source = src / (unit + '.cc')
    if not result.exists() or result.stat().st_mtime < source.stat().st_mtime:
        subprocess.run(flags+['-c',source.relative_to(ROOT),'-o',result.relative_to(ROOT)],cwd=ROOT,check=True)
    return str(result.relative_to(ROOT))

output = OUT / 'engines/ghidra/Ghidra/Features/Decompiler/os/mac_arm_64/decompile'
output.parent.mkdir(parents=True,exist_ok=True)
print('Compiling',len(units),'translation units',flush=True)
with ThreadPoolExecutor(max_workers=max(1,min(4,int(os.environ.get('RMX_BUILD_JOBS','4'))))) as pool:
    files = list(pool.map(compile_unit, units))
subprocess.run(flags+files+['-Wl,-reproducible','-lz','-o',output.relative_to(ROOT)],cwd=ROOT,check=True)
subprocess.run(['file',str(output)],check=True)
