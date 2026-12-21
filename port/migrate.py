"""Copy a closed 1.5, 1.6 or 2.0 Preview library to a separate Studio profile.

The old database is only a read-only byte stream. SQLite opens the private
snapshot exclusively, so it cannot create, replay or remove source journals.
The bundled app runs this helper as a separate, short-lived process.
"""
from contextlib import closing, nullcontext
import errno
from hashlib import sha256
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import stat
import sys
import tempfile


# Count stored bytes once for each distinct file, including the database.
# Both legacy importers allow 128 MiB per binary. Leave room for larger caches.
MAX_FILE_BYTES = 1 << 30
MAX_DATABASE_BYTES = 8 << 30
MAX_LIBRARY_BYTES = 64 << 30
MAX_WORKSPACE_BYTES = 1 << 20
MAX_FILES = 200_000
FREE_RESERVE = 8 << 20
CLOSE_FIRST = "Close the original application before copying the library"
CHANGED = "Library changed during the copy"
INVALID = "Library consistency check failed"
NO_SPACE = "Not enough free space to copy this library"
PRIVACY_KEY = "copilot.privacy.v1"
EXIT_CANCELLED = 130
_cancel_requested = False


class TransferCancelled(Exception):
    """The user cancelled before the new profile was committed."""


def _request_cancel(signum, frame):
    # Never interrupt SQLite, fsync, cleanup or an atomic rename by raising
    # asynchronously. After publication the completed copy must remain usable.
    global _cancel_requested
    _cancel_requested = True


def _checkpoint():
    if _cancel_requested:
        raise TransferCancelled


def _sqlite_cancel():
    return int(_cancel_requested)


def _identity(info):
    # Exclude atime, which can change on a normal read.
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns,
            info.st_mode, getattr(info, "st_birthtime_ns", None), info.st_ctime_ns)


def _opened_identity(stream, expected):
    opened = _identity(os.fstat(stream.fileno()))
    if opened == expected:
        return opened
    # Windows CPython 3.12 may expose creation time as lstat's legacy
    # ctime while fstat returns the actual change time. Require matching
    # creation times and every other field, then track each clock separately.
    if os.name == "nt" and expected[-1] == expected[-2] and opened[:-1] == expected[:-1]:
        return opened
    raise ValueError(CHANGED)


def _stamp(path, directory=False, error=CHANGED):
    try:
        info = path.lstat()
    except (FileNotFoundError, NotADirectoryError):
        raise ValueError(error) from None
    if not (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode):
        raise ValueError(error)
    return _identity(info)


def _exists(path):
    # Missing optional files are fine. Permission and I/O errors must abort
    # instead of silently dropping preferences or cached work from the copy.
    try:
        path.lstat()
        return True
    except FileNotFoundError:
        return False


def _check_closed(database):
    # SQLite 1.5 uses WAL. Its newest committed messages may only be in the WAL.
    # A rollback journal can also contain the only consistent pre-write image.
    for suffix in ("-wal", "-shm", "-journal"):
        path = database.with_name(database.name + suffix)
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(info.st_mode) or info.st_size or suffix == "-shm":
            raise ValueError(CLOSE_FIRST)


def _reader(path):
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    return os.fdopen(os.open(path, flags | getattr(os, "O_BINARY", 0)), "rb")


def _lock_database(stream):
    # Hold a read lock through publication, including the range where SQLite
    # reserves a write transaction before creating its rollback journal.
    # In this helper no other descriptor to the original DB is opened/closed.
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBRLCK, (1 << 31) - 1)
        else:
            import fcntl
            fcntl.lockf(stream.fileno(), fcntl.LOCK_SH | fcntl.LOCK_NB)
    except OSError as error:
        raise ValueError(CLOSE_FIRST) from error


def _require_space(folder, size, entries=0):
    # Allow for directory entries and filesystem block rounding. The filesystem
    # can still fill later, so all writes and fsync must also succeed.
    if shutil.disk_usage(folder).free < size + entries * 4096 + FREE_RESERVE:
        raise ValueError(NO_SPACE)


def _copy_file(source, target, expected, stream=None):
    """Read exactly the inventoried byte count, even if the source is growing."""
    _checkpoint()
    digest = sha256()
    with nullcontext(stream) if stream is not None else _reader(source) as reader:
        opened = _opened_identity(reader, expected)
        with target.open("xb") as output:
            target.chmod(0o600)
            left = expected[2]
            while left:
                _checkpoint()
                chunk = reader.read(min(left, 1 << 20))
                if not chunk:
                    raise ValueError(CHANGED)
                digest.update(chunk)
                if output.write(chunk) != len(chunk):
                    raise ValueError("Incomplete file copy")
                left -= len(chunk)
            if reader.read(1) or _identity(os.fstat(reader.fileno())) != opened:
                raise ValueError(CHANGED)
            output.flush()
            os.fsync(output.fileno())
    return digest.hexdigest()


def _verify_file(path, size, digest):
    _checkpoint()
    stamp = _stamp(path)
    if stamp[2] != size:
        raise ValueError("Incomplete file copy")
    actual = sha256()
    with _reader(path) as stream:
        opened = _opened_identity(stream, stamp)
        left = size
        while left:
            _checkpoint()
            chunk = stream.read(min(left, 1 << 20))
            if not chunk:
                raise ValueError("Incomplete file copy")
            actual.update(chunk)
            left -= len(chunk)
        if stream.read(1) or _identity(os.fstat(stream.fileno())) != opened:
            raise ValueError(CHANGED)
    if _stamp(path) != stamp:
        raise ValueError(CHANGED)
    if actual.hexdigest() != digest:
        raise ValueError("A copied file does not match its original SHA-256")
    return stamp


def _check_sqlite(db, length):
    _checkpoint()
    db.set_progress_handler(_sqlite_cancel, 5000)
    count = db.execute("PRAGMA page_count").fetchone()[0]
    page = db.execute("PRAGMA page_size").fetchone()[0]
    if (not count or page * count != length or
            db.execute("PRAGMA quick_check(1)").fetchone() != ("ok",) or
            db.execute("PRAGMA foreign_key_check").fetchone() is not None):
        raise ValueError(INVALID)


def _prepare_database(database):
    """Validate the draft. Do not reconstruct or truncate any history table."""
    records = {}
    with closing(sqlite3.connect(database)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        _check_sqlite(db, database.stat().st_size)
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").fetchone():
            # A previous choice of remote provider never authorizes a new install.
            # Do not fire triggers from a customized legacy settings table.
            if hasattr(db, "setconfig"):
                db.setconfig(sqlite3.SQLITE_DBCONFIG_ENABLE_TRIGGER, False)
            elif db.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='settings'").fetchone():
                raise ValueError(INVALID)
            before = db.total_changes
            with db:
                db.execute("DELETE FROM settings WHERE key=?", (PRIVACY_KEY,))
                # A settings change must never cascade to another record, even
                # if SQLite was built with foreign keys enabled by default.
                if db.total_changes - before > 1:
                    raise ValueError(INVALID)
            if db.execute("SELECT 1 FROM settings WHERE key=?", (PRIVACY_KEY,)).fetchone():
                raise ValueError(INVALID)
        # Avoid an unbounded fetchall or a disk-based DISTINCT. Two projects
        # referring to the same file must agree on its length.
        for digest, size in db.execute("""
                SELECT CASE WHEN length(sha256) = 64 THEN sha256 END,
                       CASE WHEN typeof(size) = 'integer' THEN size END
                FROM binaries"""):
            _checkpoint()
            if (not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest)
                    or not isinstance(size, int) or size < 0 or size > MAX_FILE_BYTES
                    or records.setdefault(digest, size) != size):
                raise ValueError("Invalid library record")
            if len(records) > MAX_FILES:
                raise ValueError("Too many files in this library")
    # Ensure the private WAL has been checkpointed before any transfer proceeds.
    _check_closed(database)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        _check_sqlite(db, database.stat().st_size)
    return records


def _inventory(source, records, database_bytes):
    files, folders = {}, {}
    total = database_bytes

    def include(path, *, binary=False, size=None, limit=MAX_FILE_BYTES):
        nonlocal total
        _checkpoint()
        stamp = _stamp(path, error="An original file is missing or has changed")
        if size is not None and stamp[2] != size:
            raise ValueError("An original file is missing or has changed")
        total += stamp[2]
        if stamp[2] > limit or total > MAX_LIBRARY_BYTES:
            raise ValueError("Library exceeds the transfer size limit")
        files[path] = (stamp, binary)
        if len(files) + 1 > MAX_FILES:
            raise ValueError("Too many files in this library")

    artifacts, cache = source / "artifacts", source / "cache"
    if records:
        folders[artifacts] = _stamp(artifacts, directory=True)
    if records and _exists(cache):
        folders[cache] = _stamp(cache, directory=True)
    for digest, size in records.items():
        include(artifacts / digest, binary=True, size=size)
        folder = cache / digest
        if cache in folders and _exists(folder):
            folders[folder] = _stamp(folder, directory=True)
            with os.scandir(folder) as entries:
                for entry in entries:
                    _checkpoint()
                    if re.fullmatch(r"[a-f0-9]{64}\.json", entry.name):
                        include(folder / entry.name)
    workspace = source / "workspace.json"
    if _exists(workspace):
        include(workspace, limit=MAX_WORKSPACE_BYTES)
    return files, folders, total - database_bytes


def _publish(draft, target):
    # POSIX rename() may overwrite another process's *empty* directory even
    # after an existence check. Use the platform's atomic no-replace operation.
    _checkpoint()
    if os.name == "nt":
        try:
            draft.rename(target)  # Windows refuses existing destinations.
        except FileExistsError:
            raise ValueError("Destination already exists") from None
        return
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    old, new = os.fsencode(draft), os.fsencode(target)
    _checkpoint()
    if sys.platform == "darwin":
        result = libc.renamex_np(old, new, 4)  # RENAME_EXCL
    elif sys.platform.startswith("linux") and hasattr(libc, "renameat2"):
        result = libc.renameat2(-100, old, -100, new, 1)  # AT_FDCWD, RENAME_NOREPLACE
    else:
        raise OSError(errno.ENOTSUP, "No atomic exclusive rename on this system")
    if result:
        code = ctypes.get_errno()
        if code in (errno.EEXIST, errno.ENOTEMPTY):
            raise ValueError("Destination already exists")
        raise OSError(code, os.strerror(code))


def _snapshot(source, target, database, original, stream):
    source_dir = _stamp(source, directory=True)
    _require_space(target.parent, original[2])
    with tempfile.TemporaryDirectory(prefix=".rmx-copy-", dir=target.parent) as work:
        draft = Path(work) / "snapshot"
        draft.mkdir(mode=0o700)
        (draft / "artifacts").mkdir(mode=0o700)
        snapshot = draft / database.name
        digest = _copy_file(database, snapshot, original, stream)
        _verify_file(snapshot, original[2], digest)
        records = _prepare_database(snapshot)
        prepared = _stamp(snapshot)
        files, folders, needed = _inventory(source, records, prepared[2])
        _require_space(target.parent, needed, len(files) + len(folders))
        if (source / "cache") in folders:
            (draft / "cache").mkdir(mode=0o700)

        checksums = {}
        for path, (stamp, binary) in files.items():
            copy = draft / path.relative_to(source)
            copy.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            digest = _copy_file(path, copy, stamp)
            checksums[copy] = (stamp[2], path.name if binary else digest)

        for path, (size, digest) in checksums.items():
            checksums[path] = _verify_file(path, size, digest)
        _require_space(target.parent, 0)
        _check_closed(database)
        for path, stamp in folders.items():
            _checkpoint()
            if _stamp(path, directory=True) != stamp:
                raise ValueError(CHANGED)
        for path, (stamp, _) in files.items():
            _checkpoint()
            copy = draft / path.relative_to(source)
            if _stamp(path) != stamp or _stamp(copy) != checksums[copy]:
                raise ValueError(CHANGED)
        _check_closed(database)
        if (_stamp(database) != original or _stamp(snapshot) != prepared
                or _stamp(source, directory=True) != source_dir):
            raise ValueError(CHANGED)
        _publish(draft, target)
        return len(records)


def copy_library(source: Path, destination: Path):
    _checkpoint()
    if source.is_symlink() or _exists(destination):
        raise ValueError("Choose a real source directory and a new destination")
    source = source.resolve(strict=True)
    target = destination.parent.resolve(strict=True) / destination.name
    if target.is_relative_to(source):
        raise ValueError("Keep libraries separate")
    database = source / "library.sqlite3"
    original = _stamp(database, error="No local library found")
    if not 0 < original[2] <= min(MAX_DATABASE_BYTES, MAX_LIBRARY_BYTES):
        raise ValueError("Invalid library database size")
    _check_closed(database)
    try:
        with _reader(database) as stream:
            _lock_database(stream)
            _check_closed(database)
            return _snapshot(source, target, database, original, stream)
    except sqlite3.DatabaseError as error:
        _checkpoint()
        if getattr(error, "sqlite_errorcode", None) == sqlite3.SQLITE_FULL:
            raise ValueError(NO_SPACE) from error
        raise ValueError(INVALID) from error
    except OSError as error:
        _checkpoint()
        if error.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)):
            raise ValueError(NO_SPACE) from error
        raise


if __name__ == "__main__":
    os.umask(0o077)
    signal.signal(signal.SIGTERM, _request_cancel)
    signal.signal(signal.SIGINT, _request_cancel)
    if len(sys.argv) != 3:
        sys.exit("Expected a closed source library and a new destination")
    try:
        copy_library(Path(sys.argv[1]), Path(sys.argv[2]))
    except TransferCancelled:
        sys.exit(EXIT_CANCELLED)
    except (OSError, ValueError) as error:
        # Do not print private paths, database content or conversation text.
        sys.exit(str(error) if isinstance(error, ValueError) else "Library transfer failed")
