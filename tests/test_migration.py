"""Closed-library snapshots use only synthetic local fixtures."""
from contextlib import closing, contextmanager
import errno
from hashlib import sha256
import os
from pathlib import Path
import runpy
import sqlite3
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

HELPER = Path(__file__).resolve().parents[1] / "port/migrate.py"
copy_library = runpy.run_path(str(HELPER))["copy_library"]
MIGRATION = copy_library.__globals__


def contents(directory):
    return {p.relative_to(directory): sha256(p.read_bytes()).digest()
            for p in directory.rglob("*") if p.is_file() and not p.is_symlink()}


class Migration(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.source = root / "old"
        self.target = root / "Studio"
        (self.source / "artifacts").mkdir(parents=True)
        content = b"private example"
        digest = sha256(content).hexdigest()
        self.blob = self.source / "artifacts" / digest
        self.blob.write_bytes(content)
        self.db = self.source / "library.sqlite3"
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("CREATE TABLE binaries(sha256 TEXT, size INTEGER)")
            db.executemany("INSERT INTO binaries VALUES(?,?)", [(digest,len(content))]*2)
            db.execute("CREATE TABLE conversations(content TEXT)")
            db.execute("INSERT INTO conversations VALUES('История')")
        self.cache = self.source / "cache" / digest / ("0"*64 + ".json")
        self.cache.parent.mkdir(parents=True)
        self.cache.write_bytes(b'{"functions":[]}')
        self.workspace = self.source / "workspace.json"
        self.workspace.write_bytes(b"{}")
        (self.source / "analysis.log").write_bytes(b"not exported")

    def assert_no_copy(self):
        self.assertFalse(os.path.lexists(self.target))
        self.assertEqual(list(self.target.parent.glob(".rmx-copy-*")), [])

    def during_copy(self, action):
        original = MIGRATION["_copy_file"]

        def wrapped(source, target, *args):
            result = original(source, target, *args)
            action(source, target)
            return result

        return patch.dict(MIGRATION, _copy_file=wrapped)

    def cli(self):
        return [sys.executable, "-IBS", str(HELPER), str(self.source), str(self.target)]

    def test_windows_path_and_handle_times_match_without_masking_changes(self):
        # CPython 3.12 on Windows exposes creation time as path ctime but
        # may report change time for the same file's open descriptor.
        fields = dict(st_dev=1, st_ino=2, st_size=2, st_mtime_ns=40,
                      st_birthtime_ns=10, st_ctime_ns=10, st_mode=0o100600)
        def info(**changes):
            return SimpleNamespace(**(fields | changes))

        target = self.target / "copy"
        self.target.mkdir()
        real_fstat = os.fstat
        for offset, change in enumerate(({}, {"st_ctime_ns": 31}, {"st_birthtime_ns": 11},
                                         {"st_ino": 9}, {"st_mtime_ns": 41})):
            with self.subTest(change=change):
                with self.workspace.open("rb") as stream:
                    initial = info(st_ctime_ns=30)
                    final = info(**({"st_ctime_ns": 30} | change))
                    stats = iter([initial, final])
                    def handle_stat(fd):
                        return next(stats) if fd == stream.fileno() else real_fstat(fd)
                    with patch.object(os, "name", "nt"), patch.object(os, "fstat", handle_stat):
                        expected = MIGRATION["_identity"](info())
                        args = self.workspace, target.with_suffix(f".{offset}"), expected, stream
                        if change:
                            with self.assertRaisesRegex(ValueError, "changed"):
                                MIGRATION["_copy_file"](*args)
                        else:
                            self.assertEqual(MIGRATION["_copy_file"](*args), sha256(b"{}").hexdigest())

    def test_preserve_history_cache_and_independent_files(self):
        original = self.db.read_bytes()
        self.assertEqual(copy_library(self.source, self.target), 1)
        self.assertEqual(self.db.read_bytes(), original)
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(db.execute("SELECT content FROM conversations").fetchone()[0], "История")
            self.assertEqual(db.execute("SELECT count(*) FROM binaries").fetchone()[0], 2)
        for path in (self.blob, self.cache, self.source / "workspace.json"):
            copy = self.target / path.relative_to(self.source)
            self.assertEqual(copy.read_bytes(), path.read_bytes())
            self.assertFalse(copy.samefile(path))
        self.assertFalse((self.target / "analysis.log").exists())

    def test_no_overwrite(self):
        self.target.mkdir()
        with self.assertRaises(ValueError):
            copy_library(self.source, self.target)
        self.assertFalse(list(self.target.iterdir()))

    def test_history_without_files_or_window_preferences_is_not_discarded(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DELETE FROM binaries")
        self.workspace.unlink()
        before = contents(self.source)
        self.assertEqual(copy_library(self.source, self.target), 0)
        self.assertEqual(set(contents(self.target)), {Path("library.sqlite3")})
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(list(db.execute("SELECT content FROM conversations")), [("История",)])
        self.assertEqual(contents(self.source), before)

    @unittest.skipUnless(hasattr(sqlite3, "SQLITE_DBCONFIG_ENABLE_TRIGGER"), "Needs SQLite trigger control")
    def test_resetting_provider_consent_cannot_edit_history_via_an_old_trigger(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("""
                CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO settings VALUES ('copilot.privacy.v1', '{}');
                CREATE TRIGGER old_setting_change AFTER DELETE ON settings BEGIN
                    INSERT INTO conversations VALUES('Запись о смене настроек');
                END;
            """)
        before = contents(self.source)
        copy_library(self.source, self.target)
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(list(db.execute("SELECT content FROM conversations")), [("История",)])
            self.assertEqual(list(db.execute("SELECT * FROM settings")), [])
        self.assertEqual(contents(self.source), before)

    def test_corrupt_bytes_leave_no_partial_target(self):
        self.blob.write_bytes(b"X"*self.blob.stat().st_size)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            copy_library(self.source, self.target)
        self.assertFalse(self.target.exists())

    def test_busy_source_does_not_publish_a_stale_snapshot(self):
        (self.source / "library.sqlite3-wal").write_bytes(b"busy")
        with self.assertRaises(ValueError):
            copy_library(self.source, self.target)
        self.assertFalse(self.target.exists())

    def test_copy_preserves_conversations_but_never_grants_provider_access(self):
        with closing(sqlite3.connect(self.db)) as db:
            with db:
                db.execute("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
                db.executemany("INSERT INTO settings VALUES(?,?)", [
                    ("copilot.privacy.v1", '{"local_only":false,"revision":9}'),
                    ("copilot", '{"provider":"ollama","model":"local"}')])
                db.executemany("INSERT INTO conversations VALUES(?)",[(f"Заметка {i}",) for i in range(300)])
        original = self.db.read_bytes()
        copy_library(self.source, self.target)
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM conversations").fetchone()[0],301)
            self.assertEqual(dict(db.execute("SELECT * FROM settings")),{
                "copilot": '{"provider":"ollama","model":"local"}'})
        self.assertEqual(self.db.read_bytes(),original)
        if sys.platform != "win32":
            for path in (self.target, *self.target.rglob("*")):
                self.assertEqual(path.stat().st_mode & 0o077,0)

    def test_symlinked_database_and_other_destinations_left_in_place(self):
        other = self.source/"untouched"
        self.db.rename(other)
        self.db.symlink_to(other)
        with self.assertRaisesRegex(ValueError,"No local library"):
            copy_library(self.source,self.target)
        self.assertFalse(self.target.exists())
        self.assertTrue(other.is_file())

    def test_data_directory_changes_abort_before_publication(self):
        def move(old, new):
            if old.samefile(self.blob):
                (self.db.parent / "library.sqlite3-journal").write_bytes(b"active")
        with self.during_copy(move):
            with self.assertRaisesRegex(ValueError,"Close the original application"):
                copy_library(self.source,self.target)
        self.assert_no_copy()

    def test_history_all_rows_metadata_and_unicode_survive_retry_and_edits(self):
        # Include older unscoped messages, holes in the ID sequence, equal
        # timestamps, repeated text and decomposed Unicode. Ordering is by ID.
        turns = [
            ("user", "Музей открыт в субботу? 🎟️\r\n2 взрослых + 1 ребёнок", "offline_user"),
            ("assistant", "Локальная справка · без ИИ\nИтого 850 сом. ☕", "offline_ask"),
            ("user", "Касса «Бишкек» · e\u0301 / é · 中文 · العربية", None),
            ("assistant", "Формула\n    2 * 350 + 150\nОтвет = 850 👩🏽‍💻", "function"),
            ("user", "Повтори, пожалуйста.", None),
            ("assistant", "Детский билет — 150 сом.", "overview"),
        ]
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("""
                DROP TABLE conversations;
                CREATE TABLE conversations(id INTEGER PRIMARY KEY AUTOINCREMENT,
                    binary_id TEXT, role TEXT NOT NULL, content TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE guide_turn(turn INTEGER PRIMARY KEY, binary_id TEXT, kind TEXT,
                    refs TEXT, note TEXT, coverage TEXT);
                CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO settings VALUES('copilot.privacy.v1', '{"local_only":false}');
                INSERT INTO settings VALUES('display', 'ночной режим');
                PRAGMA user_version=7;
            """)
            for i in range(245):
                role, text, kind = turns[i % len(turns)]
                record = 7 + i * 3
                bid = None if i == 0 else "second" if i % 7 == 0 else "first"
                db.execute("INSERT INTO conversations VALUES(?,?,?,?,?)",
                           (record, bid, role, text * (2048 if i == 121 else 1), 1700000000.125 + i // 4))
                if kind and bid:
                    db.execute("INSERT INTO guide_turn VALUES(?,?,?,?,?,?)",
                               (record, bid, kind, '["0x1180"]', "Касса · сумма", '{"local":true}'))
            tables = ("conversations", "guide_turn", "sqlite_sequence")
            expected = {table: list(db.execute(f"SELECT * FROM {table} ORDER BY 1")) for table in tables}
        before = contents(self.source)
        self.assertEqual(copy_library(self.source, self.target), 1)
        with closing(sqlite3.connect(self.target / self.db.name)) as db, db:
            for table, rows in expected.items():
                self.assertEqual(list(db.execute(f"SELECT * FROM {table} ORDER BY 1")), rows)
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 7)
            self.assertEqual(dict(db.execute("SELECT * FROM settings")), {"display": "ночной режим"})
            db.execute("UPDATE conversations SET content='Только в копии' WHERE id=7")
        copy = contents(self.target)
        with self.assertRaises(ValueError):
            copy_library(self.source, self.target)
        self.assertEqual(contents(self.source), before)
        self.assertEqual(contents(self.target), copy)

    def test_live_wal_refused_then_last_message_included_after_clean_close(self):
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
            db.execute("PRAGMA wal_autocheckpoint=0")
            with db:
                db.execute("INSERT INTO conversations VALUES('Недавний ответ ☕')")
            self.assertGreater((self.source / "library.sqlite3-wal").stat().st_size, 0)
            active = contents(self.source)
            with self.assertRaisesRegex(ValueError, "Close the original"):
                copy_library(self.source, self.target)
            self.assert_no_copy()
            self.assertEqual(contents(self.source), active)
        closed = contents(self.source)
        copy_library(self.source, self.target)
        self.assertEqual(contents(self.source), closed)
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(list(db.execute("SELECT content FROM conversations ORDER BY rowid")),
                             [("История",), ("Недавний ответ ☕",)])

    def test_rollback_writer_reserved_before_its_first_write_is_detected(self):
        # Match main.swift by running the migration in a separate process.
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("BEGIN IMMEDIATE")
            self.assertFalse((self.source / "library.sqlite3-journal").exists())
            result = subprocess.run(self.cli(), capture_output=True, timeout=15)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Close the original application", result.stderr)
            self.assert_no_copy()
            db.execute("INSERT INTO conversations VALUES('Сохранённый вопрос')")
            db.commit()
        subprocess.run(self.cli(), check=True, timeout=15)
        with closing(sqlite3.connect(self.target / self.db.name)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM conversations").fetchone()[0], 2)

    def test_writer_cannot_start_during_copy(self):
        # On Windows a mandatory range lock can block even the header read
        # inside sqlite3.connect. Start a real, idle connection beforehand so
        # this test specifically exercises BEGIN IMMEDIATE during the copy.
        probe = """
import sqlite3, sys
from pathlib import Path
with sqlite3.connect(sys.argv[1], timeout=0) as db:
    db.execute('BEGIN IMMEDIATE')
    db.rollback()
    Path(sys.argv[2]).touch()
    if sys.stdin.readline().strip() != 'begin':
        sys.exit(3)
    try:
        db.execute('BEGIN IMMEDIATE')
    except sqlite3.OperationalError as exc:
        sys.exit(0 if exc.sqlite_errorcode == sqlite3.SQLITE_BUSY else 2)
    sys.exit(1)
"""
        attempts = []
        ready = self.source.parent / "writer-ready"
        command = [sys.executable, "-IBS", "-c", probe, self.db, ready]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as writer:
            try:
                deadline = time.monotonic() + 15
                while not ready.exists():
                    self.assertIsNone(writer.poll(), "Writer failed before the copy")
                    self.assertLess(time.monotonic(), deadline, "Writer did not become ready")
                    time.sleep(0.01)

                def competing_writer(old, new):
                    if old == self.workspace:
                        writer.communicate(b"begin\n", timeout=15)
                        attempts.append(writer.returncode)

                before = contents(self.source)
                with self.during_copy(competing_writer):
                    copy_library(self.source, self.target)
            finally:
                if writer.poll() is None:
                    writer.kill()
        self.assertEqual(attempts, [0])
        self.assertEqual(contents(self.source), before)
        with closing(sqlite3.connect(self.db, timeout=0)) as db:
            db.execute("BEGIN IMMEDIATE")

    def test_unclosed_sidecars_and_broken_links_abort_before_copy(self):
        for suffix in ("-wal", "-journal", "-shm"):
            journal = self.source / (self.db.name + suffix)
            for link in (False, True):
                with self.subTest(suffix=suffix, link=link):
                    if link:
                        journal.symlink_to(self.source / "missing")
                    else:
                        journal.write_bytes(b"" if suffix == "-shm" else b"active")
                    with self.assertRaisesRegex(ValueError, "Close the original"):
                        copy_library(self.source, self.target)
                    self.assert_no_copy()
                    self.assertTrue(os.path.lexists(journal))
                    journal.unlink()

    def test_concurrent_migrations_publish_one_complete_copy(self):
        before = contents(self.source)
        with subprocess.Popen(self.cli(), stderr=subprocess.PIPE) as left, \
                subprocess.Popen(self.cli(), stderr=subprocess.PIPE) as right:
            for process in (left, right):
                process.communicate(timeout=15)
            self.assertEqual(sorted([left.returncode, right.returncode]), [0, 1])
        self.assertEqual(contents(self.source), before)
        self.assertEqual(list(self.target.parent.glob(".rmx-copy-*")), [])
        for path in (self.blob, self.cache, self.workspace):
            self.assertEqual((self.target / path.relative_to(self.source)).read_bytes(), path.read_bytes())

    def test_destination_created_during_the_last_step_is_never_replaced(self):
        publish = MIGRATION["_publish"]

        def race(draft, target):
            target.mkdir()
            publish(draft, target)

        with patch.dict(MIGRATION, _publish=race):
            with self.assertRaises(ValueError):
                copy_library(self.source, self.target)
        self.assertEqual(list(self.target.iterdir()), [])
        self.assertEqual(list(self.target.parent.glob(".rmx-copy-*")), [])

    def test_abrupt_stop_never_opens_a_partial_library_on_retry(self):
        # Exit only the disposable child, after writing the last payload but
        # before verification and publication. No Python cleanup can run.
        interrupted = """
import os, runpy, sys
from pathlib import Path
copy = runpy.run_path(sys.argv[1])['copy_library']
transfer = copy.__globals__['_copy_file']
def stop(old, new, *args):
    result = transfer(old, new, *args)
    if old.name == 'workspace.json':
        os._exit(39)
    return result
copy.__globals__['_copy_file'] = stop
copy(Path(sys.argv[2]), Path(sys.argv[3]))
"""
        before = contents(self.source)
        result = subprocess.run([sys.executable, "-IBS", "-c", interrupted,
                                 HELPER, self.source, self.target], timeout=15)
        self.assertEqual(result.returncode, 39)
        self.assertFalse(self.target.exists())
        stale, = self.target.parent.glob(".rmx-copy-*")
        stale_before = contents(stale)
        self.assertTrue(stale_before)
        self.assertEqual(copy_library(self.source, self.target), 1)
        self.assertEqual(contents(stale), stale_before)
        self.assertEqual(contents(self.source), before)

    def test_damaged_database_is_never_published(self):
        good = self.db.read_bytes()
        for data in (b"", b"not SQLite", good[:-1], good[:-4096], good + b"unexpected tail"):
            with self.subTest(size=len(data)):
                self.db.write_bytes(data)
                with self.assertRaises(ValueError):
                    copy_library(self.source, self.target)
                self.assertEqual(self.db.read_bytes(), data)
                self.assert_no_copy()

    def test_bad_file_records_and_missing_original_are_rejected(self):
        for digest, size in (
            (None, 0), ("x" * 64, 0), ("bad", 0), (self.blob.name, -1),
            (self.blob.name, None), (self.blob.name, 0.5), (self.blob.name, 1),
            ("a" * 64, 1), ("a" * 64, MIGRATION["MAX_FILE_BYTES"] + 1),
        ):
            with self.subTest(digest=digest, size=size):
                with closing(sqlite3.connect(self.db)) as db, db:
                    db.execute("UPDATE binaries SET sha256=?, size=? WHERE rowid=1", (digest, size))
                before = contents(self.source)
                with self.assertRaises(ValueError):
                    copy_library(self.source, self.target)
                self.assert_no_copy()
                self.assertEqual(contents(self.source), before)
        self.blob.unlink()
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DELETE FROM binaries WHERE rowid=1")
        with self.assertRaises(ValueError):
            copy_library(self.source, self.target)
        self.assert_no_copy()

    def test_source_changes_after_transfer_prevent_publication(self):
        for changed in (self.db, self.blob, self.cache, self.workspace):
            with self.subTest(path=changed.name):
                def touch(old, copy):
                    if old == self.workspace:
                        info = changed.stat()
                        os.utime(changed, ns=(info.st_atime_ns, info.st_mtime_ns + 2_000_000_000))

                with self.during_copy(touch):
                    with self.assertRaisesRegex(ValueError, "changed"):
                        copy_library(self.source, self.target)
                self.assert_no_copy()

    def test_original_shrinks_or_grows_between_open_and_read(self):
        reader = MIGRATION["_reader"]
        original = self.blob.read_bytes()
        for replacement in (original[:-2], original + b"still writing"):
            with self.subTest(size=len(replacement)):
                self.blob.write_bytes(original)

                @contextmanager
                def changed_reader(path):
                    with reader(path) as stream:
                        if path != self.blob:
                            yield stream
                            return

                        def read(size):
                            if not stream.tell():
                                path.write_bytes(replacement)
                            return stream.read(size)

                        yield SimpleNamespace(read=read, fileno=stream.fileno)

                with patch.dict(MIGRATION, _reader=changed_reader):
                    with self.assertRaisesRegex(ValueError, "changed"):
                        copy_library(self.source, self.target)
                self.assertEqual(self.blob.read_bytes(), replacement)
                self.assert_no_copy()

    def test_new_cache_entry_invalidates_inventory(self):
        extra = self.cache.with_name("9" * 64 + ".json")

        def add_entry(old, copy):
            if old == self.workspace:
                extra.write_bytes(b'{"more":1}')

        with self.during_copy(add_entry):
            with self.assertRaisesRegex(ValueError, "changed"):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        self.assertEqual(extra.read_bytes(), b'{"more":1}')

    def test_short_and_same_size_corrupt_writes_are_both_detected(self):
        before = contents(self.source)
        for changed in (self.db, self.blob, self.cache, self.workspace):
            for short in (True, False):
                with self.subTest(path=changed.name, short=short):
                    def damage(old, copy):
                        if old == changed:
                            data = copy.read_bytes()
                            copy.write_bytes(data[:-1] if short else bytes([data[0] ^ 1]) + data[1:])

                    with self.during_copy(damage):
                        with self.assertRaisesRegex(ValueError, "Incomplete" if short else "SHA-256"):
                            copy_library(self.source, self.target)
                    self.assert_no_copy()
                    self.assertEqual(contents(self.source), before)

    def test_oversize_and_file_count_limits_before_payload_writes(self):
        before = contents(self.source)
        total = sum(path.stat().st_size for path in (self.db, self.blob, self.cache, self.workspace))
        for key, limit in (
            ("MAX_DATABASE_BYTES", self.db.stat().st_size - 1),
            ("MAX_LIBRARY_BYTES", total - 1),
            ("MAX_WORKSPACE_BYTES", self.workspace.stat().st_size - 1),
            ("MAX_FILE_BYTES", self.blob.stat().st_size - 1),
            ("MAX_FILES", 3),
        ):
            with self.subTest(key=key):
                copied = []
                with patch.dict(MIGRATION, {key: limit}), \
                        self.during_copy(lambda old, copy: copied.append(old)):
                    with self.assertRaises(ValueError):
                        copy_library(self.source, self.target)
                self.assertEqual(copied, [] if key == "MAX_DATABASE_BYTES" else [self.db])
                self.assert_no_copy()
                self.assertEqual(contents(self.source), before)
        # The two database records point at one shared file, counted once.
        with patch.dict(MIGRATION, MAX_LIBRARY_BYTES=total, MAX_FILES=4):
            self.assertEqual(copy_library(self.source, self.target), 1)

    def test_disk_space_preflight_and_late_shortfall_leave_no_copy(self):
        before = contents(self.source)
        plenty = SimpleNamespace(free=1 << 32)
        full = SimpleNamespace(free=0)
        for readings in ([full], [plenty, full], [plenty, plenty, full]):
            with self.subTest(readings=len(readings)):
                with patch("shutil.disk_usage", side_effect=readings):
                    with self.assertRaisesRegex(ValueError, "free space"):
                        copy_library(self.source, self.target)
                self.assert_no_copy()
                self.assertEqual(contents(self.source), before)

    def test_disk_filled_during_write_fails_cleanly_and_retry_works(self):
        before = contents(self.source)
        with patch("os.fsync", side_effect=[None, OSError(errno.ENOSPC, "no room")]):
            with self.assertRaisesRegex(ValueError, "free space"):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        self.assertEqual(contents(self.source), before)
        self.assertEqual(copy_library(self.source, self.target), 1)
        self.assertEqual(contents(self.source), before)

    def test_linked_inputs_and_nested_or_linked_destinations_are_refused(self):
        for path in (self.blob, self.workspace, self.cache, self.cache.parent, self.blob.parent):
            with self.subTest(path=path.name):
                moved = path.with_name("saved")
                path.rename(moved)
                path.symlink_to(moved, target_is_directory=moved.is_dir())
                with self.assertRaises(ValueError):
                    copy_library(self.source, self.target)
                self.assert_no_copy()
                path.unlink()
                moved.rename(path)
        nested = self.source / "nested"
        with self.assertRaises(ValueError):
            copy_library(self.source, nested)
        self.assertFalse(nested.exists())
        self.target.symlink_to(nested, target_is_directory=True)
        with self.assertRaises(ValueError):
            copy_library(self.source, self.target)
        self.assertTrue(self.target.is_symlink())
        self.assertFalse(nested.exists())

    def test_only_recognized_attachments_and_preferences_are_transferred(self):
        (self.blob.parent / ("1" * 64)).write_bytes(b"orphan file")
        (self.cache.parent / "history.json").write_bytes(b"not a cache entry")
        (self.source / "unused.tmp").write_bytes(b"unrelated")
        copy_library(self.source, self.target)
        expected = {p.relative_to(self.source) for p in (self.db, self.blob, self.cache, self.workspace)}
        self.assertEqual(set(contents(self.target)), expected)

    @unittest.skipIf(os.name == "nt", "POSIX signals are used by the Mac host")
    def test_cli_termination_during_copy_cleans_draft_and_returns_130(self):
        # Deliver a real signal at a deterministic point, without sleep or
        # changes to the production helper's command line.
        cancel = """
import os, runpy, signal, sys
signum = getattr(signal, sys.argv.pop(1))
sys.argv.pop(0)
flush = os.fsync
def interrupt(fd):
    flush(fd)
    signal.raise_signal(signum)
os.fsync = interrupt
runpy.run_path(sys.argv[0], run_name="__main__")
"""
        before = contents(self.source)
        for name in ("SIGTERM", "SIGINT"):
            with self.subTest(signal=name):
                result = subprocess.run([sys.executable, "-IBS", "-c", cancel, name,
                                         HELPER, self.source, self.target], capture_output=True, timeout=15)
                self.assertEqual(result.returncode, 130)
                self.assertEqual(result.stdout + result.stderr, b"")
                self.assertEqual(contents(self.source), before)
                self.assert_no_copy()
        subprocess.run(self.cli(), check=True, timeout=15)
        self.assertEqual(contents(self.source), before)
        self.assertEqual(self.db.read_bytes(), (self.target / self.db.name).read_bytes())

    def test_cancellation_during_sqlite_integrity_check_cleans_draft(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executemany("INSERT INTO conversations VALUES(?)", (("Запись №" + str(i),) for i in range(4000)))
        before = contents(self.source)

        def cancel():
            MIGRATION["_request_cancel"](None, None)
            return 1

        with patch.dict(MIGRATION, _sqlite_cancel=cancel):
            with self.assertRaises(MIGRATION["TransferCancelled"]):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        self.assertEqual(contents(self.source), before)

    def test_cancellation_stops_readback_and_does_not_block_retry(self):
        reader = MIGRATION["_reader"]
        before = contents(self.source)

        @contextmanager
        def interrupt_verification(path):
            with reader(path) as stream:
                if self.source not in path.parents and path.name == self.blob.name:
                    MIGRATION["_request_cancel"](None, None)
                yield stream

        with patch.dict(MIGRATION, _reader=interrupt_verification):
            with self.assertRaises(MIGRATION["TransferCancelled"]):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        self.assertEqual(contents(self.source), before)
        self.assertEqual(copy_library(self.source, self.target), 1)

    def test_cancellation_around_atomic_commit_preserves_all_complete_profiles(self):
        before = contents(self.source)
        publish = MIGRATION["_publish"]

        def stop_first(draft, target):
            MIGRATION["_request_cancel"](None, None)
            publish(draft, target)

        def stop_last(draft, target):
            publish(draft, target)
            MIGRATION["_request_cancel"](None, None)

        with patch.dict(MIGRATION, _publish=stop_first):
            with self.assertRaises(MIGRATION["TransferCancelled"]):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        with patch.dict(MIGRATION, _publish=stop_last):
            self.assertEqual(copy_library(self.source, self.target), 1)
        self.assertEqual(contents(self.source), before)
        self.assertEqual((self.target / self.db.name).read_bytes(), self.db.read_bytes())
        self.assertEqual(list(self.target.parent.glob(".rmx-copy-*")), [])

    def test_copy_changed_after_readback_is_not_published(self):
        verify = MIGRATION["_verify_file"]
        before = contents(self.source)

        def late_change(path, size, digest):
            stamp = verify(path, size, digest)
            if path.name == self.workspace.name:
                duplicate = path.parent / "artifacts" / self.blob.name
                duplicate.write_bytes(b"x" * duplicate.stat().st_size)
            return stamp

        with patch.dict(MIGRATION, _verify_file=late_change):
            with self.assertRaisesRegex(ValueError, "changed"):
                copy_library(self.source, self.target)
        self.assert_no_copy()
        self.assertEqual(contents(self.source), before)

    def test_unexpected_settings_cascade_cannot_remove_a_conversation(self):
        connect = sqlite3.connect
        with closing(connect(self.db)) as db, db:
            db.executescript("""
                CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO settings VALUES ('copilot.privacy.v1', '{}');
                ALTER TABLE conversations ADD COLUMN preference TEXT REFERENCES settings(key) ON DELETE CASCADE;
                UPDATE conversations SET preference='copilot.privacy.v1';
            """)
        before = contents(self.source)

        def enforce_keys(*args, **kwargs):
            db = connect(*args, **kwargs)
            db.execute("PRAGMA foreign_keys=ON")
            return db

        with patch("sqlite3.connect", side_effect=enforce_keys):
            with self.assertRaisesRegex(ValueError, "consistency"):
                copy_library(self.source, self.target)
        self.assertEqual(contents(self.source), before)
        self.assert_no_copy()

    def test_five_profiles_keep_separate_histories_across_rollback(self):
        root = self.source.parent
        preview = root / "ReverseMaxxing Studio 2"
        preview.mkdir()
        final = root / "ReverseMaxxing Studio RC"
        final.mkdir()
        sources = {
            "From 1.5": root / "ReverseMaxxing",
            "From 1.6": root / "ReverseMaxxing Studio",
            "From Preview Library": preview / "Library",
            "From Preview 1.5": preview / "From 1.5",
            "From Preview 1.6": preview / "From 1.6",
        }

        def append(folder, message, consent=False):
            with closing(sqlite3.connect(folder / self.db.name)) as db, db:
                db.execute("INSERT INTO conversations VALUES(?)", (message,))
                if consent:
                    db.execute("CREATE TABLE IF NOT EXISTS settings(key PRIMARY KEY,value TEXT)")
                    db.execute("INSERT INTO settings VALUES('copilot.privacy.v1', ?)",
                               ('{"local_only":false,"revision":22}',))

        def turns(folder):
            with closing(sqlite3.connect(folder / self.db.name)) as db:
                return [r[0] for r in db.execute("SELECT content FROM conversations ORDER BY rowid")]

        expected = {}
        for name, old in sources.items():
            version = name.rsplit(" ", 1)[-1]
            seed = sources["From " + version] if "Preview 1." in name else self.source
            copy_library(seed, old)
            append(old, name + " · До перехода 🎭", consent=True)
            expected[name] = turns(old)
            original = contents(old)
            copy_library(old, final / name)
            self.assertEqual(contents(old), original)
            self.assertEqual(turns(final / name), expected[name])
            with closing(sqlite3.connect(final / name / self.db.name)) as db:
                self.assertEqual(list(db.execute("SELECT * FROM settings")), [])
            append(final / name, name + " · RC")
        for name, old in sources.items():
            self.assertEqual(turns(old), expected[name])
            append(old, name + " · После возврата")
            before, after = contents(old), contents(final / name)
            with self.assertRaises(ValueError):
                copy_library(old, final / name)
            self.assertEqual(contents(old), before)
            self.assertEqual(contents(final / name), after)
            self.assertEqual(turns(old), [*expected[name], name + " · После возврата"])
            self.assertEqual(turns(final / name), [*expected[name], name + " · RC"])
