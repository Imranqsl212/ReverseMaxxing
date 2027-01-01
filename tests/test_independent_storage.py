"""Compatibility of the independent storage package, using only temporary test data."""
import asyncio
import base64
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib
import json
import os
from pathlib import Path
import runpy
import sqlite3
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from isolated_service import stage


SAMPLE = b"MZ\x00bookkeeping fixture"
ADDRESS = "0x0010"
FILE_HASH = hashlib.sha256(SAMPLE).hexdigest()


def file_entry(data=SAMPLE, name="sample.bin"):
    return {"name": name, "sha256": hashlib.sha256(data).hexdigest(),
            "data": base64.b64encode(data).decode("ascii")}


def document(*files):
    return {"format": "rmx-portable-project-v2", "name": "Библиотека", "binaries": list(files)}


class Library(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.home = Path(temp).resolve()
        stage(cls.home)
        cls.enterClassContext(patch.dict(os.environ, {
            "HOME": str(cls.home), "RMX_USER_HOME": str(cls.home), "RMX_DATA_DIR": str(cls.home / "library"),
        }))
        cls.enterClassContext(patch.object(sys, "path", [str(cls.home), *sys.path]))
        # Don't import the user's installed package or leave our test instance loaded.
        def selected():
            return [n for n in sys.modules if n in ("library", "reversemaxxing") or n.startswith("reversemaxxing.")]
        original = {n: sys.modules.pop(n) for n in selected()}

        def unload():
            for name in selected():
                del sys.modules[name]
            sys.modules.update(original)

        cls.addClassCleanup(unload)
        cls.storage = importlib.import_module("reversemaxxing.storage")
        cls.io = importlib.import_module("reversemaxxing.project_io")
        cls.models = importlib.import_module("reversemaxxing.models")

    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory(dir=self.home)))
        self.store = self.storage.Store(self.directory)
        self.pid = self.store.create_project("Дневник проекта")["id"]

    def add(self, name="example.bin", data=SAMPLE):
        return self.store.import_binary(self.pid, name, data)["id"]

    def test_artifact_compares_descriptor_timestamps_with_descriptors(self):
        bid = self.add()
        real_fstat = os.fstat

        def windows_fstat(fd):
            result = real_fstat(fd)
            fields = {key: getattr(result, key) for key in
                      ("st_dev", "st_ino", "st_mode", "st_size", "st_mtime_ns", "st_ctime_ns")}
            fields["st_ctime_ns"] += 1
            return SimpleNamespace(**fields)

        # Some platforms report different change times for path and fd stats.
        with patch.object(self.storage.os, "fstat", side_effect=windows_fstat):
            self.assertTrue(self.store.matches_artifact(FILE_HASH, size=len(SAMPLE)))
        self.store.path(bid).write_bytes(b"x" * len(SAMPLE))
        self.assertFalse(self.store.matches_artifact(FILE_HASH))

    def test_type_hints_are_local_to_record_and_address_after_restart_and_undo(self):
        first, second = self.add(), self.add()
        other = self.store.project_from_file("Other", "example.bin", SAMPLE)
        original = self.store.annotate(first, self.models.Annotation(
            address=ADDRESS, name="subtotal", comment="Note\r\n第二行", bookmark=True))
        blank = {"text": "", "revision": 0}
        text = "unsigned coût(const struct Panier *p)"
        self.assertEqual(self.store.type_hint(self.pid, first, ADDRESS), blank)
        saved = self.store.save_type_hint(self.pid, first, ADDRESS, text, 0)
        self.assertEqual(saved, {"text": text, "revision": 1})
        reopened = self.storage.Store(self.directory)
        self.assertEqual(reopened.type_hint(self.pid, first, "0x10"), saved)
        self.assertEqual(reopened.type_hint(self.pid, first, "0x11"), blank)
        self.assertEqual(reopened.type_hint(self.pid, second, ADDRESS), blank)
        self.assertEqual(reopened.type_hint(other["project_id"], other["id"], ADDRESS), blank)
        with self.assertRaises(KeyError):
            reopened.type_hint(other["project_id"], first, ADDRESS)
        with self.assertRaises(self.storage.AmbiguousNote):
            reopened.save_type_hint(self.pid, first, ADDRESS, "wrong build", 1, sha256="0"*64)
        self.assertIsNone(reopened.save_type_hint(self.pid, first, ADDRESS, "stale", 0))
        cleared = reopened.save_type_hint(self.pid, first, ADDRESS, "", 1)
        self.assertEqual(cleared, {"text": "", "revision": 2})
        self.assertIsNone(self.store.save_type_hint(self.pid, first, ADDRESS, "stale", 0))
        self.assertEqual(self.store.save_type_hint(self.pid, first, ADDRESS, text, 2),
                         {"text": text, "revision": 3})
        self.assertEqual(self.store.annotations(first), [dict(binary_id=first, **original)])
        self.assertNotIn(text, json.dumps(self.io.manifest(self.store, self.pid), ensure_ascii=False))

    def test_type_hints_round_trip_without_local_ids_or_changes_to_legacy_notes(self):
        first = self.add("Панель.bin")
        second = self.add("Панель.bin")
        empty = self.add("Панель.bin")
        self.store.annotate(second, self.models.Annotation(address=ADDRESS, comment="Original", bookmark=True))
        layout = {"tab": "Source", "future": {"version": 5, "opaque": ["δ"]}}
        self.store.save_layout(self.pid, layout)
        original = self.io.export_project(self.store, self.pid)
        for bid, text in [(first, "int первая(void)"), (second, "unsigned second(void)")]:
            self.store.save_type_hint(self.pid, bid, ADDRESS, text, 0)
        # Existing 1.5 clients can still save a pane layout or update a note.
        self.store.save_layout(self.pid, layout)
        self.store.annotate(first, self.models.Annotation(address=ADDRESS, name="first"))
        for legacy in (False, True):
            portable = self.io.export_project(self.store, self.pid, for_15=legacy)
            self.assertEqual(set(portable), set(original))
            self.assertEqual(portable["binaries"][1], original["binaries"][1])
            self.assertNotIn(first, json.dumps(portable))
            self.assertNotIn(second, json.dumps(portable))
            copy = self.io.import_project(self.store, portable)
            self.assertEqual(copy["layout"], layout)
            self.assertEqual(self.io.export_project(self.store, copy["id"], for_15=legacy), portable)
            for source, target in zip((first, second, empty), copy["binaries"], strict=True):
                self.assertNotEqual(source, target["id"])
                self.assertEqual(self.store.type_hint(copy["id"], target["id"], ADDRESS),
                                 self.store.type_hint(self.pid, source, ADDRESS))
            self.store.save_type_hint(copy["id"], copy["binaries"][0]["id"], ADDRESS, "new", 1)
            self.assertEqual(self.store.type_hint(self.pid, first, ADDRESS)["text"], "int первая(void)")

    def test_type_hint_revisions_survive_closed_library_backup_and_15_reopen(self):
        first, second = self.add(), self.add()
        self.store.annotate(first, self.models.Annotation(address=ADDRESS, comment="book", bookmark=True))
        for bid, text in ((first, "int count(void)"), (second, "")):
            self.store.save_type_hint(self.pid, bid, ADDRESS, "int", 0)
            self.store.save_type_hint(self.pid, bid, ADDRESS, text, 1)
        parent = Path(self.enterContext(tempfile.TemporaryDirectory(dir=self.home)))
        destination = parent / "saved"
        copy_library = runpy.run_path(str(self.home / "migrate.py"))["copy_library"]
        self.assertEqual(copy_library(self.directory, destination), 1)
        previous = self.storage.Library15(destination)
        self.assertEqual(previous.annotations(first), self.store.annotations(first))
        self.assertNotIn("count", json.dumps(previous.project(self.pid)))
        reopened = self.storage.Store(destination)
        for bid in (first, second):
            self.assertEqual(reopened.type_hint(self.pid, bid, ADDRESS), self.store.type_hint(self.pid, bid, ADDRESS))
            self.assertIsNone(reopened.save_type_hint(self.pid, bid, ADDRESS, "stale", 0))
            self.assertEqual(reopened.save_type_hint(self.pid, bid, ADDRESS, "copy", 2)["revision"], 3)
            self.assertEqual(self.store.type_hint(self.pid, bid, ADDRESS)["revision"], 2)

    def test_type_hint_transfer_validates_owners_and_preserves_unknown_sections(self):
        first = self.add()
        self.store.save_type_hint(self.pid, first, ADDRESS, "unsigned", 0)
        original = self.io.export_project(self.store, self.pid)
        key = "rmxTypeHintsV1"
        for changes in ({"index": 1}, {"index": False}, {"sha256": "0"*64}, {"name": "other.bin"},
                        {"hints": [{"address": "0x1", "text": "one"}, {"address": "0x01", "text": "two"}]},
                        {"hints": [{"address": "0x1", "text": "a\nb"}]}, {"extra": "unknown"}):
            document = deepcopy(original)
            document["layout"][key]["files"][0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.io.import_project(self.store, document)
        self.assertEqual(len(self.store.projects()), 1)
        untouched = deepcopy(original)
        untouched["layout"][key] = {"format": "future/9", "opaque": True}
        copy = self.io.import_project(self.store, untouched)
        self.store.save_layout(copy["id"], {})
        self.assertEqual(self.io.export_project(self.store, copy["id"]), untouched)
        self.assertEqual(self.store.type_hint(copy["id"], copy["binaries"][0]["id"], ADDRESS)["text"], "")
        with self.assertRaises(ValueError):
            self.store.save_layout(self.pid, original["layout"])
        bid = copy["binaries"][0]["id"]
        self.assertTrue(self.store.type_hint(copy["id"], bid, ADDRESS)["read_only"])
        with self.assertRaisesRegex(ValueError, "Unsupported type-hint"):
            self.store.save_type_hint(copy["id"], bid, ADDRESS, "new", 0)
        self.assertEqual(self.io.export_project(self.store, copy["id"]), untouched)

    def legacy_hints(self):
        records = [self.add() for _ in range(3)]
        for i, bid in enumerate(records):
            self.store.save_type_hint(self.pid, bid, ADDRESS, "Сигнатура " + str(i), 0)
        data = self.io.export_project(self.store, self.pid)
        data["layout"]["zoom"] = 3
        # A client without type-hint support preserves the extension as layout.
        old = self.store.restore_project("Старая", data["layout"],
            [("example.bin", SAMPLE, []) for _ in records], None)
        return old["id"], [r["id"] for r in old["binaries"]], data["layout"]

    def test_legacy_hints_are_visible_and_migrate_only_on_confirmed_edit(self):
        pid, ids, layout = self.legacy_hints()
        for i, bid in enumerate(ids):
            self.assertEqual(self.store.type_hint_addresses(pid,bid), {"addresses":["0x10"],"partial":False})
            self.assertEqual(self.store.type_hint(pid,bid,ADDRESS), {"text":"Сигнатура " + str(i),"revision":1})
        self.assertIsNone(self.store.save_type_hint(pid,ids[1],ADDRESS,"stale",0))
        self.assertEqual(self.store.project(pid)["layout"], layout)
        self.assertEqual(self.io.export_project(self.store,pid)["layout"], layout)
        self.assertEqual(self.store.project_snapshot(pid)[0]["layout"], {"zoom":3})
        self.assertEqual(self.store.save_type_hint(pid,ids[1],ADDRESS,"другая",1),
                         {"text":"другая","revision":2})
        reopened = self.storage.Store(self.directory)
        self.assertEqual(reopened.project(pid)["layout"], {"zoom":3})
        for i, bid in enumerate(ids):
            expected = "другая" if i == 1 else "Сигнатура " + str(i)
            self.assertEqual(reopened.type_hint(pid,bid,"0x10")["text"], expected)
        roundtrip = self.io.import_project(reopened,self.io.export_project(reopened,pid))
        for old, moved in zip(ids,roundtrip["binaries"]):
            self.assertEqual(reopened.type_hint(pid,old,ADDRESS)["text"],
                             reopened.type_hint(roundtrip["id"],moved["id"],ADDRESS)["text"])

    def test_legacy_hints_migration_rolls_back_late_failures(self):
        pid,ids,layout = self.legacy_hints()
        original = self.storage._write_hint
        def fail(*args):
            if args[-1] == 2:
                raise ValueError("interrupted")
            return original(*args)
        with patch.object(self.storage,"_write_hint",fail), self.assertRaisesRegex(ValueError,"interrupted"):
            self.store.save_type_hint(pid,ids[0],ADDRESS,"не записано",1)
        self.assertEqual(self.store.project(pid)["layout"],layout)
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM type_hints WHERE project_id=?", (pid,)).fetchone()[0],0)
        self.assertEqual(self.store.type_hint(pid,ids[0],ADDRESS),{"text":"Сигнатура 0","revision":1})
        self.assertEqual(self.store.save_type_hint(pid,ids[1],"0x11","новая",0), {"text":"новая","revision":1})
        self.assertEqual(self.store.type_hint(pid,ids[1],ADDRESS)["text"],"Сигнатура 1")

    def test_legacy_hints_with_any_wrong_owner_never_move(self):
        pid, ids, layout = self.legacy_hints()
        with self.store.db() as db:
            db.execute("UPDATE binaries SET name='different' WHERE id=?", (ids[2],))
        with self.assertRaisesRegex(ValueError, "do not match"):
            self.store.type_hint_addresses(pid,ids[1])
        with self.assertRaisesRegex(ValueError, "do not match"):
            self.store.save_type_hint(pid,ids[0],ADDRESS,"тест",1)
        self.assertEqual(self.store.project(pid)["layout"],layout)

    def test_legacy_hints_do_not_resurrect_after_a_conflicting_clear(self):
        pid, ids, layout = self.legacy_hints()
        with self.store.db() as db:
            self.storage._write_hint(db,pid,ids[1],FILE_HASH,ADDRESS,"",2)
        for action in (lambda:self.store.type_hint_addresses(pid,ids[1]),
                       lambda:self.store.type_hint(pid,ids[1],ADDRESS),
                       lambda:self.io.export_project(self.store,pid)):
            with self.assertRaisesRegex(ValueError,"Conflicting type-hint"):
                action()
        self.assertEqual(self.store.project(pid)["layout"],layout)
        self.assertNotIn("rmxTypeHintsV1", self.store.project_snapshot(pid)[0]["layout"])

    def test_type_hint_transfer_limits_never_truncate_stored_data(self):
        bid = self.add()
        for invalid in ("x"*513, "\ud800", "name\nnext"):
            with self.assertRaises(ValueError):
                self.store.save_type_hint(self.pid, bid, ADDRESS, invalid, 0)
            self.assertEqual(self.store.type_hint(self.pid, bid, ADDRESS)["revision"], 0)
        text = "я" * 512
        self.store.save_type_hint(self.pid, bid, ADDRESS, text, 0)
        self.store.save_layout(self.pid, {"pane": "x" * 198000})
        with self.assertRaisesRegex(ValueError, "1.5 limit"):
            self.io.export_project(self.store, self.pid, for_15=True)
        self.assertIn(text, json.dumps(self.io.export_project(self.store, self.pid), ensure_ascii=False))
        self.store.save_layout(self.pid, {"pane": "x" * 199900})
        with self.assertRaisesRegex(ValueError, "layout is too large"):
            self.io.export_project(self.store, self.pid)
        self.assertEqual(self.store.type_hint(self.pid, bid, ADDRESS), {"text": text, "revision": 1})
        self.assertEqual(self.store.project(self.pid)["layout"], {"pane": "x" * 199900})

    def test_old_client_embedded_layout_stays_out_of_manifests_and_checks_owners(self):
        first = self.add()
        self.store.save_type_hint(self.pid, first, ADDRESS, "int count(void)", 0)
        layout = self.io.export_project(self.store, self.pid)["layout"]
        layout["opaque"] = {"pane": 3}
        # An older client may have stored a complete transfer layout as-is.
        prior = self.store.project_from_file("Prior", "example.bin", SAMPLE)["project_id"]
        with self.store.db() as db:
            db.execute("UPDATE projects SET layout=? WHERE id=?", (json.dumps(layout), prior))
        project, _, _ = self.store.project_snapshot(prior, compact=False)
        self.assertEqual(project["layout"], {"opaque": {"pane": 3}})
        self.assertEqual(self.io.export_project(self.store, prior)["layout"], layout)
        with self.store.db() as db:
            db.execute("UPDATE binaries SET name='different.bin' WHERE project_id=?", (prior,))
        with self.assertRaisesRegex(ValueError, "match the project file"):
            self.io.export_project(self.store, prior)
        self.assertEqual(self.store.project(prior)["layout"], layout)

    def test_type_hint_same_size_replacement_cannot_be_read_or_overwritten(self):
        bid = self.add()
        self.store.save_type_hint(self.pid, bid, ADDRESS, "signed", 0)
        self.store.path(bid).write_bytes(b"!" * len(SAMPLE))
        with self.assertRaises(self.storage.AmbiguousNote):
            self.store.type_hint_addresses(self.pid, bid)
        with self.assertRaises(self.storage.AmbiguousNote):
            self.store.type_hint(self.pid, bid, ADDRESS)
        with self.assertRaises(self.storage.AmbiguousNote):
            self.store.save_type_hint(self.pid, bid, ADDRESS, "unsigned", 1)
        self.store.path(bid).write_bytes(SAMPLE)
        self.assertEqual(self.store.type_hint(self.pid, bid, ADDRESS), {"text": "signed", "revision": 1})

    def test_type_hint_index_caps_live_rows_and_isolates_identical_files(self):
        bid, second = self.add(), self.add()
        with self.store.db() as db:
            db.executemany("""INSERT INTO type_hints(project_id,binary_id,sha256,address,text,revision)
                              VALUES (?,?,?,?,?,1)""", ((self.pid, bid, FILE_HASH, hex(i), "int" if i else "")
                                                        for i in range(4098)))
        empty = {"addresses": [], "partial": False}
        self.assertEqual(self.store.type_hint_addresses(self.pid, second), empty)
        expected = sorted(hex(i) for i in range(1, 4098))
        self.assertEqual(self.store.type_hint_addresses(self.pid, bid, sha256=FILE_HASH),
                         {"addresses": expected[:4096], "partial": True})
        self.store.save_type_hint(self.pid, bid, "0x01", "", 1)
        self.assertEqual(self.store.type_hint_addresses(self.pid, bid),
                         {"addresses": expected[1:], "partial": False})
        with self.store.db() as db:
            db.execute("UPDATE type_hints SET sha256=? WHERE binary_id=? AND address='0x2'", ("0" * 64, bid))
        with self.assertRaises(self.storage.AmbiguousNote):
            self.store.type_hint_addresses(self.pid, bid)

    def test_cancel_analysis_keeps_the_file_and_allows_retry(self):
        app = importlib.import_module("reversemaxxing.app")
        self.enterContext(patch.object(app, "store", self.store))
        bid = self.add()

        async def exercise():
            running = asyncio.Event()

            async def wait_for_cancel(path, digest):
                running.set()
                await asyncio.Event().wait()

            with patch.object(app.engine, "analyze", wait_for_cancel):
                for queued in (True, False):
                    job = app.start_analysis(bid)
                    if not queued:
                        await asyncio.wait_for(running.wait(), 2)
                    result = await app.cancel_analysis(job["id"])
                    self.assertTrue(result["cancelled"])
                    self.assertEqual(self.store.binary(bid)["status"], "interrupted")
                    self.assertEqual(self.store.path(bid).read_bytes(), SAMPLE)
                    self.assertNotIn(bid, app.tasks)
                    with self.assertRaises(app.HTTPException):
                        await app.cancel_analysis(job["id"])

        asyncio.run(exercise())

    def test_assembly_versions_and_original_draft_api_roundtrip(self):
        app = importlib.import_module("reversemaxxing.app")
        self.enterContext(patch.object(app, "store", self.store))
        self.add()
        self.store.save_layout(self.pid, {"past": {"panel": "source"}})
        self.assertEqual(app.read_assembly(self.pid), {"revision": 0, "assembly": None})
        change = app.AssemblyChange(revision=0, assembly={
            "format": "rmx.assembly/1", "name": "sum", "architecture": "arm64",
            "source": "add w0, w0, #35\nret", "input": "65", "target": "100",
            "mode": "translate", "step": 1, "line": 2})
        one = app.save_assembly(self.pid, change)
        self.assertEqual(one.revision, 1)
        with self.assertRaises(app.HTTPException) as stale:
            app.save_assembly(self.pid, change)
        self.assertEqual(stale.exception.status_code, 409)
        saved = app.save_legacy_draft(self.pid, app.PipelineDraftUpdate(
            expected_revision=0, pipeline={"operations": [{"op": "reverse", "value": 0, "table": []}],
                                           "data": "4142"}))
        doc = self.io.PortableProject.model_validate(self.io.export_project(self.store, self.pid))
        project = self.io.import_project(self.store, doc)
        self.assertEqual(app.read_assembly(project["id"]), one)
        self.assertEqual(project["layout"]["past"], {"panel": "source"})
        self.assertEqual(app.read_pipeline(project["id"]), saved)
        self.assertNotIn("rmxAssemblyV1", json.dumps(self.io.manifest(self.store, project["id"])))

    def test_pipeline_api_conflict_and_transfer(self):
        app = importlib.import_module("reversemaxxing.app")
        self.enterContext(patch.object(app, "store", self.store))
        self.add()
        self.assertEqual(app.read_pipeline(self.pid), {"revision": 0, "pipeline": None})
        old = {"data": "abc", "language": "python", "operations": [{"name": "opaque", "args": [1, 2]}]}
        first = app.PipelineChange(revision=0, pipeline=old)
        saved = app.write_pipeline(self.pid, first)
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(app.read_pipeline(self.pid), saved)
        with self.assertRaises(app.HTTPException) as conflict:
            app.write_pipeline(self.pid, first)
        self.assertEqual(conflict.exception.status_code, 409)
        self.assertEqual(app.read_pipeline(self.pid), saved)
        portable = self.io.PortableProject.model_validate(self.io.export_project(self.store, self.pid))
        copy = self.io.import_project(self.store, portable)
        self.assertEqual(app.read_pipeline(copy["id"])["pipeline"], first.pipeline)
        with self.assertRaises(KeyError):
            app.write_pipeline("missing", first)
        second = app.PipelineChange(revision=1, pipeline={"data": "123", "operations": []})
        self.assertEqual(app.write_pipeline(self.pid, second)["revision"], 2)
        self.assertEqual(app.read_pipeline(copy["id"])["pipeline"].data, "abc")

    def test_two_records_share_bytes_and_keep_separate_notes(self):
        first = self.add("one/example.bin")
        second = self.add(r"folder\copy.bin")
        self.assertNotEqual(first, second)
        self.assertEqual(self.store.binary(second)["name"], "copy.bin")
        self.assertEqual(self.store.path(second), self.directory / "artifacts" / FILE_HASH)
        self.assertEqual(self.store.path(first), self.store.path(second))
        result = self.store.annotate(first, self.models.Annotation(address=ADDRESS, comment="Note", bookmark=True))
        self.assertNotIn("binary_id", result)
        self.assertEqual(self.store.annotations(second), [])
        self.store.annotate(first, self.models.Annotation(address=ADDRESS, comment="Replacement"))
        self.assertEqual([n["comment"] for n in self.store.annotations(first)], ["Replacement"])
        self.store.update_binary(first, "ready", {"format": "PE", "extra": "preserved"})
        self.store.update_binary(first, "ready")
        self.assertEqual(self.store.binary(first)["metadata"]["extra"], "preserved")
        self.assertEqual(self.store.project(self.pid, compact=True)["binaries"][0]["metadata"], {"format": "PE"})
        self.assertEqual(self.store.projects()[0]["binary_count"], 2)
        with self.assertRaises(KeyError):
            self.store.import_binary("missing", "test", b"unused")
        self.assertEqual(len(list((self.directory / "artifacts").iterdir())), 1)

    def test_parallel_import_and_cache_publication(self):
        with ThreadPoolExecutor(max_workers=4) as executor:
            records = list(executor.map(self.add, [f"copy-{i}" for i in range(8)]))
            list(executor.map(lambda bid: self.store.cache(FILE_HASH, "result", {"id": bid}), records))
        self.assertEqual(len(set(records)), 8)
        self.assertEqual(self.store.projects()[0]["binary_count"], 8)
        self.assertIn(self.store.cached(FILE_HASH, "result")["id"], records)
        self.assertEqual(list((self.directory / "artifacts").iterdir()), [self.store.path(records[0])])

    def test_cache_replace_retries_windows_contention_and_preserves_last_result(self):
        self.store.cache(FILE_HASH, "result", {"id": "old"})
        target = self.store.cache_path(FILE_HASH, "result")
        replace = Path.replace
        drafts = []

        def contested(draft, destination):
            drafts.append(draft)
            self.assertEqual(destination, target)
            self.assertEqual(self.store.cached(FILE_HASH, "result"), {"id": "old"})
            if len(drafts) <= 2:
                error = PermissionError("competing open handle")
                error.winerror = (5, 32)[len(drafts) - 1]
                raise error
            return replace(draft, destination)

        with patch.object(Path, "replace", contested):
            self.store.cache(FILE_HASH, "result", {"id": "new"})
        self.assertEqual(len(drafts), 3)
        self.assertEqual(len(set(drafts)), 1)
        for code in (5, None):
            error = PermissionError("denied")
            error.winerror = code
            with self.subTest(code=code), patch.object(Path, "replace", side_effect=error) as attempt:
                with self.assertRaises(PermissionError):
                    self.store.cache(FILE_HASH, "result", {"id": "lost"})
                self.assertEqual(attempt.call_count, 4 if code else 1)
                self.assertEqual(self.store.cached(FILE_HASH, "result"), {"id": "new"})
                self.assertEqual(list(target.parent.iterdir()), [target])

    def test_import_v1_defaults_and_private_export_boundary(self):
        item = file_entry()
        v1 = {**document(item), "format": "rmx-portable-project-v1"}
        copy = self.io.import_project(self.store, self.io.PortableProject.model_validate(v1))
        self.assertEqual(copy["layout"], {})
        bid = copy["binaries"][0]["id"]
        self.assertEqual(self.store.path(bid).read_bytes(), SAMPLE)
        self.assertEqual(self.store.binary(bid)["status"], "imported")
        self.assertEqual(self.store.annotations(bid), [])
        self.store.save_setting("copilot", {"model": "private-model"})
        with self.store.db() as db:
            db.execute("INSERT INTO conversations (binary_id,role,content,created) VALUES (?,?,?,?)",
                       (bid, "user", "private message", 1))
        self.store.cache(FILE_HASH, "map", {"note": "private cache"})
        payload = self.io.export_project(self.store, copy["id"])
        self.assertEqual(payload, {**document({**item, "annotations": []}), "layout": {}, "pipeline": None})
        summary = self.io.manifest(self.store, copy["id"])
        self.assertEqual(summary["format"], "rmx-project-manifest-v1")
        self.assertIn(FILE_HASH, json.dumps(summary))
        self.assertNotIn(item["data"], json.dumps(summary))
        self.assertNotIn("private", json.dumps(summary))

    def test_v2_preserves_layout_pipeline_and_notes_as_inert_data(self):
        item = file_entry()
        item["annotations"] = [{"address": ADDRESS, "comment": "Сумма", "name": "total", "bookmark": True}]
        pipeline = {"data": "plain text", "language": "rust", "operations": [{"name": "saved", "args": [2]}],
                    "origin": {"kind": "text", "selection": [1, 3]}, "table_text": ["row"]}
        payload = {**document(item), "layout": {"panel": ["notes"]}, "pipeline": pipeline}
        with patch("subprocess.Popen", side_effect=AssertionError("Unexpected process")):
            saved = self.io.import_project(self.store, payload)
            self.assertEqual(self.io.export_project(self.store, saved["id"]), payload)
        clone = self.io.import_project(self.store, payload)
        self.assertNotEqual(saved["binaries"][0]["id"], clone["binaries"][0]["id"])

    def test_failed_validation_creates_no_rows_or_files(self):
        bad = [
            {"data": "!invalid!"}, {"sha256": "0" * 64}, {"name": ""},
            {"annotations": [{"address": "not an address"}]}, {"data": ""},
            {"annotations": [{"address": ADDRESS, "name": "bad name"}]},
        ]
        for changes in bad:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.io.import_project(self.store, document(file_entry(), {**file_entry(), **changes}))
        self.assertEqual(len(self.store.projects()), 1)
        self.assertEqual(list((self.directory / "artifacts").iterdir()), [])

    def test_limits_count_duplicate_files_on_both_import_and_export(self):
        self.add()
        self.add()
        with patch.object(self.io, "LIMIT", len(SAMPLE)):
            with self.assertRaises(ValueError):
                self.io.export_project(self.store, self.pid)
            with self.assertRaises(ValueError):
                self.io.import_project(self.store, document(file_entry(), file_entry()))
        with self.assertRaises(ValueError):
            self.io.import_project(self.store, document(*([file_entry()] * 101)))
        self.assertEqual(len(self.store.projects()), 1)

    def test_transaction_rolls_back_files_and_records_without_removing_existing_bytes(self):
        retained = self.add()
        with self.store.db() as db:
            db.execute("""CREATE TRIGGER reject_test_note BEFORE INSERT ON annotations
                          BEGIN SELECT raise(ABORT, 'test write failure'); END""")
        last = file_entry(b"second file")
        last["annotations"] = [{"address": ADDRESS}]
        with self.assertRaises(sqlite3.IntegrityError):
            self.io.import_project(self.store, document(file_entry(), last))
        self.assertEqual(len(self.store.projects()), 1)
        self.assertEqual([self.store.path(retained)], list((self.directory / "artifacts").iterdir()))
        self.assertEqual(self.store.path(retained).read_bytes(), SAMPLE)

    def test_mismatched_artifact_is_never_overwritten_or_exported(self):
        path = self.store.path(self.add())
        path.write_bytes(b"!" * len(SAMPLE))
        with self.assertRaises(ValueError):
            self.add()
        with self.assertRaises(ValueError):
            self.io.export_project(self.store, self.pid)
        self.assertEqual(path.read_bytes(), b"!" * len(SAMPLE))

    def test_read_only_previous_cache_and_current_schema(self):
        folder = self.directory / "cache" / FILE_HASH
        folder.mkdir()
        old = folder / "8365d2f50399c62ca5358cbd3e19643f11077cf42596de3e7f4dbdb0b5b847ec.json"
        original = b'{"functions": []}'
        old.write_bytes(original)
        body = {"address": "0x10", "code": "sample", "clipped": False}
        (folder / "source.json").write_text(json.dumps(body))
        self.assertEqual(self.store.cached(FILE_HASH, "guide:1:source:0x10"), body)
        self.assertEqual(self.store.cached(FILE_HASH, "functions"), {"functions": []})
        self.store.cache(FILE_HASH, "functions", {"functions": [1]})
        current = folder / "e5996f724751d2c7f01b89da4d02fda112e6efa7bb85701852960f5638ac219a.json"
        self.assertEqual(self.store.cache_path(FILE_HASH, "functions"), current)
        self.assertEqual(json.loads(current.read_text()), {"functions": [1]})
        self.assertEqual(old.read_bytes(), original)
        current.write_bytes(b"{")
        self.assertIsNone(self.store.cached(FILE_HASH, "functions"))
        with self.assertRaises(ValueError):
            self.store.cache("../artifacts", "functions", {})

    def test_reopening_preserves_completed_parts_and_marks_only_in_progress_work(self):
        ready, busy, imported = self.add(), self.add(), self.add()
        self.store.update_binary(ready, "ready", {"format": "PE"})
        self.store.update_binary(imported, "imported")
        done = self.store.new_job(ready, "static")
        self.store.update_job(done["id"], "complete", "done", 100)
        running = self.store.new_job(busy, "static")
        self.store.update_job(running["id"], "running", "reading", 17)
        self.store.save_setting("copilot", {"model": "example"})
        opened = self.storage.Store(self.directory)
        self.assertEqual(opened.setting("copilot"), {"model": "example"})
        self.assertEqual(opened.setting("unknown", 5), 5)
        self.assertEqual(opened.binary(ready)["status"], "ready")
        self.assertEqual(opened.binary(imported)["status"], "imported")
        self.assertEqual(opened.binary(busy)["status"], "interrupted")
        self.assertEqual([(j["status"], j["progress"]) for j in opened.jobs()],
                         [("interrupted", 17), ("complete", 100)])

    def test_project_summary_keeps_classic_layout_untouched(self):
        self.store.save_layout(self.pid, {"legacy": "日" * 2000})
        projects = self.store.projects()
        summaries = self.store.projects(compact=True)
        self.assertEqual(summaries, [{k:v for k,v in row.items() if k != "layout"} for row in projects])
        self.assertEqual(self.store.project(self.pid)["layout"], json.loads(projects[0]["layout"]))
        self.assertLess(len(json.dumps(summaries)), len(json.dumps(projects)) // 10)
        with self.store.db() as db:
            self.assertEqual(list(map(tuple, db.execute("SELECT * FROM migrations ORDER BY version"))),
                             [(1,), (2,), (3,)])

    def test_older_export_preserves_valid_content_and_refuses_lossy_conversion(self):
        self.add()
        exported = self.io.export_project(self.store, self.pid)
        self.assertEqual(self.io.export_project(self.store, self.pid, for_15=True), exported)
        self.store.save_layout(self.pid, {"legacy": "日" * 40000})
        with self.assertRaisesRegex(ValueError, "layout"):
            self.io.export_project(self.store, self.pid, for_15=True)
        self.assertEqual(len(self.io.export_project(self.store, self.pid)["layout"]["legacy"]), 40000)
        self.store.save_layout(self.pid, {})
        with self.store.db() as db:
            doc = json.dumps({"operations": [], "origin": {"kind":"new-unsaved-field"}})
            db.execute("INSERT INTO pipelines(project_id,payload) VALUES (?,?)", (self.pid, doc))
        with self.assertRaisesRegex(ValueError, "draft"):
            self.io.export_project(self.store, self.pid, for_15=True)
        self.assertEqual(self.io.export_project(self.store, self.pid)["pipeline"]["origin"],
                         {"kind":"new-unsaved-field"})

    def test_active_jobs_keep_their_scope_and_ignore_finished_items(self):
        first, second = self.add(), self.add()
        mine = self.store.new_job(first, "static")
        done = self.store.new_job(first, "static")
        self.store.update_job(done["id"], "complete", "done", 100)
        other = self.store.new_job(second, "static")
        self.assertEqual(self.store.jobs(active_for=first, limit=1), [mine])
        self.assertEqual(self.store.jobs(active_for=second), [other])
        self.assertEqual(len(self.store.jobs()), 3)

    def test_open_an_older_library_without_losing_extra_tables(self):
        folder = self.directory / "older"
        folder.mkdir()
        connection = sqlite3.connect(folder / "library.sqlite3")
        try:
            connection.executescript("""
                CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, created REAL);
                INSERT INTO projects VALUES ('previous', 'Preserved', 42);
                CREATE TABLE pipelines (project_id TEXT PRIMARY KEY, payload TEXT);
                INSERT INTO pipelines VALUES ('previous', '{"operations":[]}');
                CREATE TABLE conversations (id INTEGER PRIMARY KEY, role TEXT, content TEXT, created REAL);
                INSERT INTO conversations VALUES (17, 'user', 'Existing note', 42);
                CREATE TABLE separate_feature (saved TEXT);
                INSERT INTO separate_feature VALUES ('retained');
            """)
        finally:
            connection.close()
        migrated = self.storage.Store(folder)
        self.assertEqual(migrated.project("previous")["layout"], {})
        self.assertEqual(self.io.export_project(migrated, "previous")["pipeline"]["operations"], [])
        with migrated.db() as db:
            self.assertEqual(db.execute("SELECT saved FROM separate_feature").fetchone()[0], "retained")
            self.assertEqual(db.execute("SELECT content FROM conversations WHERE id=17").fetchone()[0], "Existing note")
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone()[0], "ok")

    def test_guide_reads_preserved_turns_and_file_level_counts(self):
        # Only the in-memory guide and existing SQLite records are exercised.
        guide = importlib.import_module("reversemaxxing.program")
        self.enterContext(patch.object(guide.mac_ai, "executable", return_value=None))
        bid = self.add()
        self.store.update_binary(bid, "ready")
        guide.ProgramGuide(self.store, None)
        with self.store.db() as db:
            turn = db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES (?,?,?,?)",
                              (bid, "assistant", "Preserved text", 2)).lastrowid
            db.execute("INSERT INTO guide_turn(turn,binary_id,kind,refs,note,coverage) VALUES (?,?,?,?,?,?)",
                       (turn, bid, "ask", json.dumps([ADDRESS]), "", '{"reviewed":1}'))
            db.execute("INSERT INTO guide_covered (binary_id,address) VALUES (?,?)", (bid, ADDRESS))
        reopened = guide.ProgramGuide(self.storage.Store(self.directory), None)
        self.assertEqual(reopened.status(bid)["covered"], 1)
        saved = reopened.history(bid)["turns"][0]
        self.assertEqual(saved["content"], "Preserved text")
        self.assertEqual(saved["refs"], [ADDRESS])
        self.assertEqual(saved["coverage"], {"reviewed": 1})


if __name__ == "__main__":
    unittest.main()

