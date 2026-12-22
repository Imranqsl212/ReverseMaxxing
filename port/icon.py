"""Render original vector artwork as the complete macOS icon set."""
from pathlib import Path
import subprocess
import sys
from unpack import OUT, BUILD

def render(OUT=OUT):
    here = Path(__file__).resolve().parent
    destination = BUILD / 'ReverseMaxxing.iconset'
    destination.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    subprocess.run(['xcrun','swift','-module-cache-path',str(BUILD/'module-cache'),
                    str(here/'icon.swift'), str(destination)],check=True)
    subprocess.run(['/usr/bin/iconutil','-c','icns',str(destination),'-o',str(OUT/'ReverseMaxxing.icns')],check=True)
if __name__ == '__main__':
    render(Path(sys.argv[1]).resolve()/"Contents/Resources" if len(sys.argv)>1 else OUT)
