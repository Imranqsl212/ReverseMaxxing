"""Compatibility of the independent storage package, using only temporary test data."""
import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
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

