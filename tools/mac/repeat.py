"""Build twice in fresh directories or verify two completed, local ad hoc builds."""
import argparse
from pathlib import Path
import subprocess
import tempfile

from archives import manifest, sha256
from package_app import verify

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE = 'ReverseMaxxing-macOS-arm64.zip'


def inspect(folder):
    app = folder/'ReverseMaxxing.app'
    verify(app, False)
    signature = subprocess.check_output(['/usr/bin/codesign','-dv',app],
                                        stderr=subprocess.STDOUT,text=True)
    if 'Signature=adhoc' not in signature:
        raise ValueError('Repeatability checks apply to local ad hoc signatures only.')
    archive = folder/ARCHIVE
    checksum = sha256(archive)
    if Path(str(archive)+'.sha256').read_text() != f'{checksum}  {archive.name}\n':
        raise ValueError(f'Checksum mismatch for {archive}')
    return manifest(app), checksum


def compare(first, second):
    if first.samefile(second):
        raise ValueError('Specify two distinct build folders.')
    left, a = inspect(first)
    right, b = inspect(second)
    if left != right:
        diff = sorted(k for k in set(left)|set(right) if left.get(k) != right.get(k))
        raise ValueError(f'{len(diff)} different entries in the two bundles, including {diff[:10]}')
    if a != b:
        raise ValueError(f'Bundle contents match but ZIPs differ ({a}, {b}). Check compression tools.')
    print(f'Matching manifests ({len(left)} entries) and ZIP SHA-256 {a}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--inputs', type=Path, help='Pinned offline ZIP')
    group.add_argument('--compare', type=Path, nargs=2, metavar=('FIRST', 'SECOND'))
    parser.add_argument('--output', type=Path, help='Create a new directory for the two clean builds')
    parser.add_argument('--compact',action='store_true',help='Drop copied inputs after each new build')
    args = parser.parse_args()
    if args.compare:
        if args.compact or args.output:
            parser.error('--compact and --output apply only to new builds with --inputs')
        return compare(*args.compare)
    kit = args.inputs.expanduser().resolve(strict=True)
    if not kit.is_file():
        parser.error('Expected the pinned offline ZIP file.')
    if args.output:
        target = args.output.expanduser().absolute()
        try:
            target.mkdir(parents=True, exist_ok=False)
        except FileExistsError:
            parser.error('Choose a new output directory. Existing builds were left untouched.')
    else:
        (ROOT/'build').mkdir(exist_ok=True)
        target = Path(tempfile.mkdtemp(dir=ROOT/'build', prefix='repeat-'))
    print(f"Build pair directory: {target}", flush=True)
    folders = (target/'first', target/'second-build')
    for folder in folders:
        cmd = ['/bin/bash',ROOT/'port/rebuild.sh',kit,'--headless','--output',folder]
        subprocess.run(cmd+(['--compact'] if args.compact else []),check=True)
    compare(*folders)


if __name__ == '__main__':
    main()
