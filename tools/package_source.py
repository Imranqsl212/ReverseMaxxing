# SPDX-License-Identifier: MIT
"""Check an explicit file list and prepare fresh source trees and ZIPs."""
from __future__ import annotations
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import stat
import subprocess
import unicodedata
import zipfile
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
INVENTORY = ROOT / 'tools/source-files.txt'
READER = {'LICENSE', '.gitignore', '.gitattributes', '.github/workflows/portable.yml',
          'docs/PLAYGROUND.md', 'tools/playground.test.mjs', 'tools/reader-ui.cjs', 'tools/reader-review-ui.cjs',
          'port/independent/web/playground.js', 'port/independent/web/playground.css',
          'port/independent/web/playground-lab.js', 'port/independent/web/playground-lab.css',
          'tools/lesson-proof.mjs', 'tools/lesson-proof.test.mjs', 'tools/lesson-proof-ui.cjs',
          'port/independent/web/lessons.js', 'port/independent/web/worksheet.js', 'tools/worksheet.test.mjs',
          'docs/PLATFORMS.md', 'docs/BENCHMARKS.md', 'docs/demo/index.html',
          'docs/media/reader.png', 'docs/media/trace.gif', 'docs/media/trace.png',
          'tools/benchmark.mjs', 'tools/map.test.mjs', 'tools/build-demo.mjs',
          'tools/capture-demo.cjs', 'tools/demo-ui.cjs', 'port/mark.svg', 'port/receipt.c',
          'port/map.css', 'port/map-view.js', 'port/map-assets.cjs', 'port/map-model.js'}
READER_PREFIXES = ('portable/', 'shared/fonts/', 'shared/lessons/', 'tools/browser/')
FORBIDDEN = {'.git', 'node_modules', 'build', '.venv', '.DS_Store', '__pycache__', '.env',
             '.codex', '.ssh', '.aws', '.npmrc', '.netrc', '.pypirc', '__MACOSX'}
# Every rule has a necessary literal. A quick bytes search lets the ZIP audit
# skip expensive regular expressions on most compressed or compiled resources.
_RULES = (
    (b'Users', re.compile(rb'/[U]sers/[^/\s]+/|[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+[\\/]')),
    (b'/home/', re.compile(rb'/[h]ome/[^/\s]+/')),
    (b'/private/var', re.compile(rb'/[p]rivate/var/folders/')),
    (b'/var/folders/', re.compile(rb'/var/folders/[^/\s]{2}/[A-Za-z_0-9-]{25,}/')),
    (b'PRIVATE KEY', re.compile(rb'-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----')),
    (b'Bearer', re.compile(rb'Bearer[ \t]{1,12}[A-Za-z0-9._-]{24,}')),
    (b'eyJ', re.compile(rb'eyJ[A-Za-z0-9_-]{14,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}')),
    (b'gh', re.compile(rb'gh[pousr]_[A-Za-z0-9_]{24,}')),
    (b'github_', re.compile(rb'github[_]pat_[A-Za-z0-9_]{24,}')),
    (b'sk-', re.compile(rb'(?<![A-Za-z0-9_])sk[-](?:proj-|ant-)?[A-Za-z0-9_-]{24,}')),
    (b'://', re.compile(rb'https?://[^/\s"<>]*:[^/\s"<>]+@[^/\s"<>]+')),
)
PRIVATE = re.compile(b'|'.join(rule.pattern for _,rule in _RULES))
LINKS = re.compile(r'\]\(([^)\s]+)\)|<img [^>]*src="([^"]+)"')


def has_private(data):
    return any(marker in data and rule.search(data) for marker,rule in _RULES)


def valid_source_name(name):
    p = PurePosixPath(name)
    excluded = {v.casefold() for v in FORBIDDEN}
    return (name and name != '.' and name.isprintable() and p.as_posix() == name and not p.is_absolute()
            and not any(char in name for char in ':\\*?"<>|')
            and not name.casefold().startswith(('port/base/', 'port/original/'))
            and all(part.casefold() not in excluded and not part.endswith((' ', '.'))
                    and not re.fullmatch(r'(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?', part, re.I)
                    and not part.casefold().startswith(('.env.', '._'))
                    and not part.casefold().endswith('.app') for part in p.parts)
            and not re.search(r'\.(?:sqlite3?|db)-(?:wal|shm|journal)$',name,re.I)
            and p.suffix.lower() not in {'.log', '.sqlite3', '.sqlite', '.db', '.zip', '.pem', '.key',
                                         '.p8', '.p12', '.pfx', '.jks', '.pyc', '.mobileprovision', '.keychain-db',
                                         '.keystore', '.dmg', '.pkg', '.exe', '.dylib', '.dll', '.o', '.so',
                                         '.gz', '.tgz', '.tar', '.jar', '.whl', '.wasm', '.bak', '.xcuserstate'}
            and not has_private(name.encode('utf8')))


def files(reader=False):
    if INVENTORY.resolve(strict=True) != INVENTORY:
        raise ValueError('Source inventory must be a regular file')
    listed = INVENTORY.read_text('utf8').splitlines()
    if (not listed or sorted(set(listed)) != listed or
            len({unicodedata.normalize('NFC', p).casefold() for p in listed}) != len(listed)):
        raise ValueError('Inventory must be sorted and unique on case-insensitive systems')
    result = {}
    for line, name in enumerate(listed, 1):
        if not valid_source_name(name):
            raise ValueError(f'Unsafe source inventory entry on line {line}')
        item = ROOT/name
        if item.resolve(strict=True)!=item or not item.is_file():
            raise ValueError('Expected regular source file '+name)
        if not reader or name in READER or name.startswith(READER_PREFIXES):
            result[name] = item
    if reader:
        if 'tools/reader-readme.md.in' not in listed:
            raise ValueError('Reader README template must appear in the reviewed inventory')
        result['README.md'] = ROOT/'tools/reader-readme.md.in'
        missing = READER.difference(result)
        if missing:
            raise ValueError(f'Missing Reader files {sorted(missing)}')
    return dict(sorted(result.items()))


def reviewed_bytes(item, approved=None):
    if item.resolve(strict=True) != item or not item.is_file():
        raise ValueError('A reviewed source path changed. Use the original regular files.')
    data = item.read_bytes()
    if approved is not None and hashlib.sha256(data).hexdigest() != approved.get(item):
        raise ValueError('Source changed after review. Freeze the files before packaging again.')
    return data


def source_identity(hashes):
    """Content identity shared by source staging, ZIP checks and release inventories."""
    data = json.dumps(hashes, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf8')
    return hashlib.sha256(data).hexdigest()


def markdown_anchors(text):
    """Match local links to the ATX headings and explicit anchors used in these guides."""
    anchors = set()
    fence = None
    for line in text.splitlines():
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if marker:
            value = marker.group(1)
            if fence is None:
                fence = value
            elif value.startswith(fence) and not line[marker.end():].strip():
                fence = None
            continue
        if fence:
            continue
        anchors.update(re.findall(r"""<a\s+(?:id|name)=["']([^"']+)["']""",line))
        heading = re.match(r"^ {0,3}#{1,6}\s+(.+)",line)
        if not heading:
            continue
        title = re.sub(r"\s+#+$", "", heading.group(1)).strip().lower()
        title = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", title)
        slug = re.sub(r"[^\w -]", "", title).replace(" ", "-")
        anchor, index = slug, 0
        while anchor in anchors:
            index += 1
            anchor = f"{slug}-{index}"
        anchors.add(anchor)
    return anchors


def check(paths, approved=None):
    links = 0
    anchors = {}
    for name, item in paths.items():
        data = reviewed_bytes(item, approved)
        if has_private(data):
            raise ValueError('Review local path or private data in '+name)
        if not name.endswith('.md'):
            continue
        for dest, image in LINKS.findall(data.decode('utf8')):
            parsed = urlsplit(dest or image)
            if parsed.scheme in {'https','http','mailto'}:
                continue
            link = unquote(parsed.path)
            if parsed.scheme or parsed.netloc or link.startswith('/') or '\\' in link or '\0' in link:
                raise ValueError(f'{name} contains a non-portable link')
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), link)) if link else name
            if target not in paths and not any(p.startswith(target+'/') for p in paths):
                raise ValueError(f'{name} contains an unresolved local link')
            if parsed.fragment and target.endswith('.md') and target in paths:
                if target not in anchors:
                    text = reviewed_bytes(paths[target],approved).decode('utf8')
                    anchors[target] = markdown_anchors(text)
                if unquote(parsed.fragment) not in anchors[target]:
                    raise ValueError(f'{name} contains an unresolved heading link')
            links += 1
    print(f'Checked {len(paths)} files and {links} local links')


def excluded_digests():
    manifest = ROOT/'tools/excluded.sha256'
    if manifest.resolve(strict=True) != manifest:
        raise ValueError('Expected a regular source exclusion manifest')
    entries = manifest.read_text('ascii').splitlines()
    if not entries or len(set(entries)) != len(entries) or not all(re.fullmatch('[a-f0-9]{64}', value) for value in entries):
        raise ValueError('Invalid source exclusion list')
    return set(entries)


def review_sources(paths):
    """Reject known excluded inputs, including copies under a different name."""
    if any(p.exists() or p.is_symlink() for p in (ROOT/'port/base', ROOT/'port/original')):
        raise ValueError('Private inputs must be outside the release source tree')
    denied = excluded_digests()
    approved = {}
    for name, file in paths.items():
        signature = hashlib.sha256(reviewed_bytes(file)).hexdigest()
        if signature in denied:
            raise ValueError('Excluded third-party file in source archive: '+name)
        approved[file] = signature
    # A Git push may include more than the export ZIP. Check that boundary too.
    if (ROOT/'.git').exists():
        listing = subprocess.check_output(
            ['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=ROOT)
        candidates = {entry.decode('utf8') for entry in listing.split(b'\0') if entry}
        unexpected = candidates.symmetric_difference(paths)
        if unexpected:
            # Unreviewed names may contain local details. Keep them out of CI logs.
            raise ValueError(f'Git and the inventory differ by {len(unexpected)} paths. Review the local file list.')
    return approved


def package(output, edition, paths, approved=None):
    base = 'ReverseMaxxing-'+edition
    archive = output/(base+'.zip')
    sidecar = output/(archive.name+'.sha256')
    if any(f.exists() or f.is_symlink() for f in (archive, sidecar)):
        raise FileExistsError('Choose an empty output directory for '+archive.name)
    # Complete the source-only payload before creating an externally visible ZIP.
    draft = io.BytesIO()
    with zipfile.ZipFile(draft, 'w') as z:
        for name, path in paths.items():
            info = zipfile.ZipInfo(base+'/'+name, date_time=(2024,1,1,0,0,0))
            mode = 0o755 if name.endswith('.sh') else 0o644
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | mode) << 16
            z.writestr(info, reviewed_bytes(path, approved), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(draft) as z:
        if len(z.infolist()) != len(paths):
            raise ValueError('Wrong file count')
        for name, path in paths.items():
            if z.read(base+'/'+name) != reviewed_bytes(path, approved):
                raise ValueError('Different archived contents for '+name)
    digest = hashlib.sha256(draft.getbuffer()).hexdigest()
    with archive.open('xb') as f:
        f.write(draft.getbuffer())
    with archive.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            raise ValueError('Stored source archive changed during preparation')
    with sidecar.open('x',encoding='ascii',newline='\n') as f:
        f.write(digest+'  '+archive.name+'\n')
    print(digest, archive.name)


def require_empty(folder):
    if (folder.is_symlink() or any(p.casefold().endswith('.app') or p.casefold() == '.git' for p in folder.resolve().parts)
            or folder.exists() and (not folder.is_dir() or any(folder.iterdir()))):
        raise ValueError('Choose a new or empty staging directory outside version control metadata and app bundles')


def stage(folder, paths, approved=None):
    """Write only the reviewed bytes. Do not inherit paths, xattrs or symlinks."""
    require_empty(folder)
    folder.mkdir(parents=True,exist_ok=True)
    base = folder.resolve(strict=True)
    for name, item in paths.items():
        if not valid_source_name(name):
            raise ValueError('Unsafe source member')
        dest = base / name
        dest.parent.mkdir(parents=True,exist_ok=True)
        if dest.parent.resolve(strict=True) != dest.parent:
            raise ValueError('Source or destination changed while staging')
        data = reviewed_bytes(item, approved)
        with dest.open('xb') as out:
            out.write(data)
        dest.chmod(0o755 if name.endswith('.sh') else 0o644)
    for name, path in paths.items():
        if (base / name).read_bytes() != reviewed_bytes(path, approved):
            raise ValueError('Source changed during staging. Rebuild in a fresh directory.')
    print(f'Staged {len(paths)} files')


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--check',action='store_true',help='Validate the checkout without writing files')
    cli.add_argument('--output',type=Path,help='Destination for both source ZIPs and SHA-256 receipts')
    cli.add_argument('--tree',type=Path,help='New or empty folder for the full public tree')
    cli.add_argument('--reader-tree',type=Path,help='New or empty folder for the separate Reader tree')
    args=cli.parse_args()
    targets=[p for p in (args.tree,args.reader_tree) if p is not None]
    if args.check and (args.output or targets) or not (args.check or args.output or targets):
        cli.error('Use --check alone or specify one or more output destinations')
    for path in targets:
        require_empty(path)
        if any(other is not path and other.resolve().is_relative_to(path.resolve())
               for other in targets + ([args.output] if args.output else [])):
            cli.error('Keep the archive destination and other trees outside the staged source tree')
    if args.output:
        if (args.output.is_symlink() or any(p.casefold().endswith('.app') or p.casefold() == '.git' for p in args.output.resolve().parts)
                or any(f.exists() or f.is_symlink() for name in ('source','Reader-source')
                       for suffix in ('.zip','.zip.sha256') for f in [args.output/('ReverseMaxxing-'+name+suffix)])):
            cli.error('Choose a fresh archive destination')
    listings={'source':files(), 'Reader-source':files(True)}
    approved = review_sources(listings['source'])
    for edition, items in listings.items():
        check(items, approved)
    if args.tree:
        stage(args.tree, listings['source'], approved)
    if args.reader_tree:
        stage(args.reader_tree, listings['Reader-source'], approved)
    if args.output:
        args.output.mkdir(parents=True,exist_ok=True)
        for edition, items in listings.items():
            package(args.output, edition, items, approved)


if __name__ == '__main__':
    try:
        main()
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit('Source preparation failed. Check paths and permissions (' + type(exc).__name__ + ').') from None
