"""Canonical, portable ZIPs for local releases and dependency snapshots."""
import hashlib
import os
from pathlib import Path
import stat
import zipfile

BLOCK = 1024 * 1024


def sha256(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def entries(root):
    root = root.resolve(strict=True)
    for path in sorted(root.rglob('*'), key=lambda p: p.relative_to(root).as_posix()):
        name = path.relative_to(root).as_posix()
        if path.is_symlink():
            path.resolve(strict=True).relative_to(root)
            link = os.readlink(path)
            if os.path.isabs(link):
                raise ValueError(f'Absolute symlink in input: {name}')
            yield path, name, stat.S_IFLNK | 0o777, os.fsencode(link)
        elif path.is_dir():
            yield path, name+'/', stat.S_IFDIR | 0o755, b''
        elif path.is_file():
            mode = 0o755 if path.stat().st_mode & 0o111 else 0o644
            yield path, name, stat.S_IFREG | mode, None
        else:
            raise ValueError(f'Unsupported entry in input: {name}')


def manifest(root):
    return {name: f'{mode:o} ' + (sha256(path) if data is None else hashlib.sha256(data).hexdigest())
            for path, name, mode, data in entries(root)}


def write_zip(root, destination, parent=True):
    """Exclude host metadata, dates and absolute paths. Refuse to overwrite a release."""
    destination.resolve().parent.mkdir(parents=True, exist_ok=True)
    if destination.resolve().is_relative_to(root.resolve()):
        raise ValueError('ZIP output must be outside the input folder')
    prefix = root.name+'/' if parent else ''
    with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_DEFLATED) as out:
        for path, name, mode, data in entries(root):
            item = zipfile.ZipInfo(prefix+name, (2024, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (mode << 16) | (16 if stat.S_ISDIR(mode) else 0)
            if data is None:
                item.compress_type = zipfile.ZIP_DEFLATED
                item.file_size = path.stat().st_size
                with out.open(item, 'w') as dst, path.open('rb') as src:
                    while chunk := src.read(BLOCK):
                        dst.write(chunk)
            else:
                out.writestr(item, data)


def receipt(path):
    digest = sha256(path)
    with Path(str(path)+'.sha256').open('x', encoding='utf-8') as f:
        f.write(f'{digest}  {path.name}\n')
    print(f'{digest}  {path.name}', flush=True)
