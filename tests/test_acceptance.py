# SPDX-License-Identifier: MIT
"""End-to-end project preservation, with only generated data and the staged API.

The browser driver at tools/acceptance-ui.cjs also reuses this dataset. No native
application, real library, service port or file analysis is required.
"""
import asyncio
import base64
from contextlib import closing, contextmanager
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import runpy
import sqlite3
import sys
import unittest
from unittest.mock import patch

import test_public as fixture
from test_public import setUpModule

COPY = runpy.run_path(str(fixture.PORT / "migrate.py"))["copy_library"]
DATA = "Учебная квитанция ☕\r\n".encode()
DIGEST = sha256(DATA).hexdigest()
METADATA = {"format": "PE", "arch": "x64", "imagebase": "0x1000",
            "sections": [{"name": "название", "offset": "0x0", "size": len(DATA),
                          "file_size": len(DATA), "mapped": True, "address": "0x1000"}],
            "extra": {"version": 1, "tags": [None, "e\u0301", "🎫", 18]}}
COMMENT = "Чек № 123\r\ncafe\u0301 — ☕"
PRIVATE = "Локальная история для старого проекта"
OLD_LAYOUT = {
    "global": {"tabEnableClose": False, "splitterSize": 5},
    "borders": [],
    "layout": {"type": "row", "children": [
        {"type": "tabset", "weight": 22, "selected": 0, "children": [
            {"type": "tab", "component": "explorer", "name": "Файлы"}]},
        {"type": "row", "weight": 78, "children": [
            {"type": "tabset", "selected": 1, "weight": 68, "children": [
                {"type": "tab", "component": "assembly"},
                {"type": "tab", "component": "decompiler", "config": {"fold": [2, 4]}}]},
            {"type": "tabset", "selected": 0, "weight": 32, "children": [
                {"type": "tab", "component": "hex"},
                {"type": "tab", "component": "inspector"}]}]}]},
}
DRAFT = {"operations": [], "data": "414243", "language": "python",
         "origin": {"kind": "buffer", "binary_sha256": DIGEST, "binary_name": "Апрель.exe",
                    "function_address": "0x1000", "function_name": "total", "operation_id": None},
         "table_text": ["строка\r\nвторая строка"]}
VIEW = {"width": 287, "side": "right", "dock": {
    "order": ["Source", "Info", "Bytes", "Search", "Graph", "ASM", "Strings", "P-code", "Sections"],
    "hidden": ["Graph", "ASM", "Strings", "P-code", "Sections"],
    "pinned": None, "position": "right", "split": 42, "rail": True,
    "tree": {"kind": "column", "weight": 100, "children": [
        {"kind": "tabs", "weight": 70, "tabs": ["Source", "Info"], "active": "Info"},
        {"kind": "row", "weight": 30, "children": [
            {"kind": "tabs", "weight": 60, "tabs": ["Bytes"], "active": "Bytes"},
            {"kind": "tabs", "weight": 40, "tabs": ["Search"], "active": "Search"}]}]}}}
SECTIONS = {
    "workspace-view": ("rmxWorkspaceV1", {"view": VIEW}),
    "pipeline-view": ("rmxPipelineViewV1", {"view": {
        "mode": "hex", "hex_group": 4, "library": False, "code": False, "wrap": True, "split": 43}}),
    "playground": ("rmxPlaygroundV1", {"progress": {
        "format": "rmx.playground/1", "lesson": "receipt", "exercise": 1, "completed": [0],
        "attempts": [2] + [0] * 17, "inputs": [2, 375, 15]}}),
    "assembly": ("rmxAssemblyV1", {"assembly": {
        "format": "rmx.assembly/1", "architecture": "arm64", "name": "Текстовый документ",
        "mode": "translate", "source": "// Квитанция\r\n", "line": 1, "step": 0, "input": "", "target": ""}}),
}


def legacy_library(source):
    """Write 1.5-style user records independently of the current store's writer."""
    (source / "artifacts").mkdir(parents=True)
    (source / "artifacts" / DIGEST).write_bytes(DATA)
    preferences = {"rmx-display-v1": json.dumps({"intro": False, "codeSize": 17,
                                                "navigation": "en", "motion": False}),
                   "rmx-workspace-v1": json.dumps({"active": "notes", "tabs": [2, 1]})}
    (source / "workspace.json").write_bytes(json_bytes(preferences))
    with closing(sqlite3.connect(source / "library.sqlite3")) as db, db:
        db.executescript("""
            CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, created REAL, layout TEXT);
            CREATE TABLE binaries(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, sha256 TEXT, size INTEGER,
                status TEXT, metadata TEXT, error TEXT, created REAL);
            CREATE TABLE annotations(binary_id TEXT, address TEXT, name TEXT, comment TEXT,
                bookmark INTEGER, PRIMARY KEY(binary_id, address));
            CREATE TABLE pipelines(project_id TEXT PRIMARY KEY, payload TEXT, revision INTEGER DEFAULT 1);
            CREATE TABLE conversations(id INTEGER PRIMARY KEY, binary_id TEXT, role TEXT, content TEXT, created REAL);
            CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE saved_filters(project_id TEXT, expression TEXT);
        """)
        for pid, name, filename, timestamp in [
                ("alpha", "Касса ☕", "Апрель.exe", 2), ("beta", "Журнал", "Май.exe", 1)]:
            record = pid + "-file"
            current = pid == "alpha"
            layout = OLD_LAYOUT if current else {"custom": {"columns": ["sum", "price"]}}
            db.execute("INSERT INTO projects VALUES(?,?,?,?)", (pid, name, timestamp, json.dumps(layout)))
            db.execute("INSERT INTO binaries VALUES(?,?,?,?,?,'ready',?,NULL,?)",
                       (record, pid, filename, DIGEST, len(DATA), json.dumps(METADATA), timestamp))
            db.execute("INSERT INTO annotations VALUES(?,?,?,?,?)",
                       (record, "0x00001000" if current else "0x1000", "sum_" + pid,
                        COMMENT if current else "Отдельная заметка", int(current)))
            draft = DRAFT if current else {**DRAFT, "data": "515253", "origin": None, "table_text": []}
            db.execute("INSERT INTO pipelines VALUES(?,?,?)", (pid, json.dumps(draft), 9 if current else 2))
        db.execute("INSERT INTO conversations VALUES(17,'alpha-file','user',?,10)", (PRIVATE,))
        db.execute("INSERT INTO settings VALUES('font', '14')")
        db.execute("INSERT INTO saved_filters VALUES('alpha','цена')")


def contents(root):
    return {p.relative_to(root): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


class Acceptance(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await fixture.Workspace.asyncSetUp(self)
        self.scheduled = self.enterContext(patch.object(self.api, "start_analysis", return_value=None))

    async def read(self, path):
        response = await self.client.get("/api/" + path)
        self.assertEqual(response.status_code, 200, response.text[:200])
        return response.json()

    async def restore(self, document, status=200):
        result = await self.client.post("/api/projects/import", files={
            "file": ("проект.json", json_bytes(document), "application/json")})
        self.assertEqual(result.status_code, status, result.text[:200])
        return result.json()

    async def test_closed_library_to_studio_with_parallel_classic_and_versioned_saves(self):
        old = self.home / "Старая библиотека"
        new = self.home / "Копия"
        legacy_library(old)
        source = contents(old)
        self.assertEqual(COPY(old, new), 1)  # Two projects share one physical file.
        self.api.store = self.api.Store(new)
        base = "projects/alpha/"
        other = await self.read("projects/beta")
        self.assertEqual(await self.read(base + "pipeline"), {"revision": 9, "pipeline": DRAFT})
        self.assertEqual((await self.read("projects/alpha"))["layout"], OLD_LAYOUT)
        classic = deepcopy(OLD_LAYOUT)
        classic["global"]["splitterSize"] = 8
        expected = dict(classic)
        # The whole-layout client may write before, between or after section writes.
        for revision in range(3):
            classic["layout"]["children"][0]["weight"] = 23 + revision
            writes = [self.client.put("/api/" + base + path, json={"revision": revision, **body})
                      for path, (_, body) in SECTIONS.items()]
            writes.append(self.client.put("/api/" + base + "layout", json={"layout": classic}))
            for result in await asyncio.gather(*writes):
                self.assertEqual(result.status_code, 200, result.text[:200])
            for path, (field, body) in SECTIONS.items():
                expected[field] = {"revision": revision + 1, **body}
                self.assertEqual(await self.read(base + path), expected[field])
            self.assertEqual((await self.read("projects/alpha"))["layout"], expected)
            self.assertEqual(await self.read("projects/beta"), other)

        self.api.store = self.api.Store(new)
        project = await self.read("projects/alpha")
        self.assertEqual(project["layout"], expected)
        self.assertEqual(project["binaries"][0]["metadata"], METADATA)
        self.assertEqual((await self.read("projects/alpha?compact=true"))["binaries"][0]["metadata"], {"format": "PE"})
        self.assertEqual(await self.read("projects/beta"), other)
        self.assertEqual(json.loads((await self.read("projects"))[0]["layout"]), expected)
        with closing(sqlite3.connect(new / "library.sqlite3")) as db:
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone()[0], "ok")
            self.assertEqual(db.execute("SELECT * FROM saved_filters").fetchall(), [("alpha", "цена")])
            self.assertEqual(db.execute("SELECT content FROM conversations WHERE id=17").fetchone()[0], PRIVATE)
            self.assertEqual(db.execute("SELECT value FROM settings WHERE key='font'").fetchone()[0], "14")
        self.assertEqual((new / "workspace.json").read_bytes(), source[Path("workspace.json")])
        self.assertEqual(contents(old), source)

        # Real multipart HTTP restore, including forward and backward serialization.
        package = await self.read(base + "portable")
        self.assertEqual(package["layout"], expected)
        self.assertEqual(package["pipeline"], DRAFT)
        self.assertNotIn(PRIVATE, json_bytes(package).decode())
        self.assertEqual(base64.b64decode(package["binaries"][0]["data"]), DATA)
        self.assertEqual(package["binaries"][0]["annotations"], [
            {"name": "sum_alpha", "address": "0x00001000", "comment": COMMENT, "bookmark": True}])
        clone = await self.restore(package)
        bid = clone["binaries"][0]["id"]
        self.scheduled.assert_called_once_with(bid)
        self.assertNotEqual(clone["id"], "alpha")
        self.assertNotEqual(bid, "alpha-file")
        self.assertEqual(await self.read(f"projects/{clone['id']}/portable"), package)
        self.assertEqual(self.api.store.path(bid).read_bytes(), DATA)
        self.assertEqual(await self.read("projects/beta"), other)
        self.assertEqual(contents(old), source)

    async def test_stale_window_reload_and_conflict_preserve_unrelated_sections(self):
        base = f"/api/projects/{self.project}/"
        stable = await self.client.put(base + "pipeline-view", json={"revision": 0, **SECTIONS["pipeline-view"][1]})
        self.assertEqual(stable.status_code, 200)
        choices = [{**VIEW, "width": w} for w in [210, 290]]
        outcomes = await asyncio.gather(*(self.client.put(base + "workspace-view",
                                          json={"revision": 0, "view": view}) for view in choices))
        self.assertEqual(sorted(item.status_code for item in outcomes), [200, 409])
        winner = next(index for index, item in enumerate(outcomes) if item.status_code == 200)
        self.assertEqual((await self.client.get(base + "workspace-view")).json(),
                         {"revision": 1, "view": choices[winner]})
        # A rejected, oversized old layout cannot erase the winning view or another document.
        rejected = await self.client.put(base + "layout", json={"layout": {"text": "x" * 200_001}})
        self.assertIn(rejected.status_code, [413, 422])
        saved = (await self.client.get(base + "portable")).json()["layout"]
        self.assertEqual(saved, {"rmxWorkspaceV1": outcomes[winner].json(), "rmxPipelineViewV1": stable.json()})

    async def test_edit_existing_legacy_address_without_a_second_note(self):
        old = await self.read(f"projects/{self.project}/portable")
        old["format"] = "rmx-portable-project-v1"
        record = old["binaries"][0]["annotations"][0]
        record.update(address="0x00AF", name="total")
        copy = await self.restore(old)
        bid = copy["binaries"][0]["id"]
        annotations = f"binaries/{bid}/annotations"
        self.store.cache(self.digest, "functions", {"functions": [{"name": "price", "address": "0xaf"}]})
        self.store.cache(self.digest, f"function:{self.api.FUNCTION_SCHEMA_VERSION}:0xaf", {"address": "0xaf"})
        self.assertEqual((await self.read(f"binaries/{bid}/functions"))[0]["name"], "total")
        note = (await self.read(f"binaries/{bid}/functions/0xaf"))["annotation"]
        self.assertIsNotNone(note)
        self.assertEqual(note["comment"], record["comment"])
        for method, address in [("POST", "0xaf"), ("PUT", "0x00Af")]:
            changed = {**record, "address": address, "comment": "Изменено " + method, "name": "amount"}
            reply = await self.client.request(method, "/api/" + annotations, json=changed)
            self.assertEqual(reply.status_code, 200)
            saved = await self.read(annotations)
            self.assertEqual(len(saved), 1)
            self.assertEqual(saved[0]["comment"], changed["comment"])
            self.assertEqual(int(saved[0]["address"], 16), 175)
            package = await self.read(f"projects/{copy['id']}/portable")
            self.assertEqual([n["comment"] for n in package["binaries"][0]["annotations"]], [changed["comment"]])
        self.assertEqual((await self.read(f"binaries/{self.bid}/annotations"))[0]["comment"], "Сумма покупки")

    async def test_two_windows_racing_to_create_then_update_one_legacy_note(self):
        path = f"binaries/{self.bid}/annotations"
        url = "/api/" + path
        draft = {"address": "0x0000Af", "name": "receipt", "comment": COMMENT, "bookmark": False}
        choices = [draft, {**draft, "name": "total"}]
        created = await asyncio.gather(*(self.client.put(url, json={"note": row, "expected": None})
                                         for row in choices))
        self.assertEqual(sorted(x.status_code for x in created), [200, 409])
        winner = next(i for i in range(2) if created[i].status_code == 200)
        self.assertEqual(created[winner].json(), choices[winner])
        # Pass a complete GET result, including its binary_id, back as the snapshot.
        snapshot = next(row for row in await self.read(path) if row["address"] == draft["address"])
        self.assertEqual(snapshot, {**choices[winner], "binary_id": self.bid})
        edits = [{**snapshot, "address": "0xaf", "name": "renamed"},
                 {**snapshot, "address": "0xAF", "bookmark": True}]
        replies = await asyncio.gather(*(self.client.put(url, json={"note": row, "expected": snapshot})
                                         for row in edits))
        self.assertEqual(sorted(x.status_code for x in replies), [200, 409])
        winner = next(i for i in range(2) if replies[i].status_code == 200)
        self.assertIn("другом окне", replies[1-winner].json()["detail"])
        saved = {**edits[winner], "address": draft["address"]}
        self.assertEqual(replies[winner].json(), {k: v for k, v in saved.items() if k != "binary_id"})
        self.assertEqual([row for row in await self.read(path) if int(row["address"], 16) == 175], [saved])
        # A deliberate retry against the winner can preserve both edits.
        merged = {**draft, "name": "renamed", "bookmark": True}
        result = await self.client.put(url, json={"note": merged, "expected": saved})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json(), merged)
        package = await self.read(f"projects/{self.project}/portable")
        self.assertIn(merged, package["binaries"][0]["annotations"])

    async def test_conditional_note_requires_exact_snapshot_after_classic_write(self):
        path = f"binaries/{self.bid}/annotations"
        url = "/api/" + path
        initial = {"address": "0x00AF", "comment": COMMENT, "name": "total", "bookmark": True}
        self.store.annotate(self.bid, initial)
        proposed = {**initial, "address": "0xaf", "comment": "Другой текст"}
        for wrong in [None, {**initial, "address": "0xaf"}, {**initial, "name": None},
                      {**initial, "comment": COMMENT.replace("\r\n", "\n")}, {**initial, "bookmark": False}]:
            with self.subTest(expected=wrong):
                response = await self.client.put(url, json={"note": proposed, "expected": wrong})
                self.assertEqual(response.status_code, 409)
        for invalid in [{"note": proposed}, {"note": proposed, "expected": {**initial, "address": "0x1000"}},
                        {"note": proposed, "expected": {**initial, "binary_id": "another-file"}},
                        {"note": {**proposed, "binary_id": "another-file"}, "expected": initial}]:
            with self.subTest(body=invalid):
                response = await self.client.put(url, json=invalid)
                self.assertEqual(response.status_code, 422)
        self.assertIn({**initial, "binary_id": self.bid}, await self.read(path))
        newer = {**initial, "comment": COMMENT.replace("\r\n", "\n")}
        reply = await self.client.post(url, json={**newer, "address": "0xaf"})
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json(), newer)
        stale = await self.client.put(url, json={"note": proposed, "expected": initial})
        self.assertEqual(stale.status_code, 409)
        self.assertIn({**newer, "binary_id": self.bid}, await self.read(path))
        # A blank note is still an occupied address, distinct from expected=null.
        blank = {"note": {"address": "0x0000A1"}, "expected": None}
        self.assertEqual((await self.client.put(url, json=blank)).status_code, 200)
        self.assertEqual((await self.client.put(url, json=blank)).status_code, 409)

    async def test_conditional_write_checks_again_after_waiting_for_a_sqlite_writer(self):
        path = f"binaries/{self.bid}/annotations"
        snapshot = (await self.read(path))[0]
        change = {"expected": snapshot, "note": {**snapshot, "name": "proposed_label"}}
        connect = self.store.db
        loop = asyncio.get_running_loop()
        waiting = asyncio.Event()

        def trace(sql):
            if sql == "BEGIN IMMEDIATE":
                loop.call_soon_threadsafe(waiting.set)

        @contextmanager
        def observed():
            with connect() as db:
                db.set_trace_callback(trace)
                yield db

        # A read on another connection can still see the old text until this
        # writer commits. Observe the actual write-lock attempt instead of sleeping.
        with patch.object(self.store, "db", observed):
            with connect() as writer:
                writer.execute("BEGIN IMMEDIATE")
                writer.execute("UPDATE annotations SET comment=? WHERE binary_id=?",
                               (COMMENT, self.bid))
                request = asyncio.create_task(self.client.put("/api/" + path, json=change))
                await asyncio.wait_for(waiting.wait(), 5)
                self.assertFalse(request.done())
            response = await request
        self.assertEqual(response.status_code, 409)
        self.assertEqual(await self.read(path), [{**snapshot, "comment": COMMENT}])

    async def test_partial_or_duplicate_notes_never_publish_a_partial_import(self):
        old = await self.read(f"projects/{self.project}/portable")
        before = await self.read("projects")
        artifacts = contents(self.store.root / "artifacts")
        new = {"name": "Чек.exe", "data": base64.b64encode(DATA).decode(), "sha256": DIGEST}
        for defect in ["corrupt", "same-address", "same-value"]:
            with self.subTest(defect=defect):
                body = deepcopy(old)
                file = body["binaries"][0]
                if defect == "corrupt":
                    file["data"] = base64.b64encode(b"Incomplete transfer").decode()
                else:
                    previous = file["annotations"][0]
                    address = previous["address"] if defect == "same-address" else "0x00001000"
                    file["annotations"].append({**previous, "address": address, "comment": "Другой текст"})
                body["binaries"].insert(0, new)
                await self.restore(body, status=422)
                self.assertEqual(await self.read("projects"), before)
                self.assertEqual(contents(self.store.root / "artifacts"), artifacts)
                self.scheduled.assert_not_called()

    async def test_duplicate_filename_and_content_never_jump_to_the_wrong_record(self):
        other = self.store.import_binary(self.project, "sample.exe", fixture.FILE_BYTES)
        self.store.annotate(other["id"], self.api.Annotation(address="0x1000", comment="Заметка второго файла"))
        origin = {"kind": "bytes", "binary_id": other["id"], "binary_sha256": self.digest,
                  "binary_name": other["name"], "offset": 1, "length": 2}
        draft = {"operations": [], "origin": origin}
        path = f"/api/projects/{self.project}/pipeline"
        save = await self.client.put(path, json={"revision": 0, "pipeline": draft})
        self.assertEqual(save.status_code, 200)
        direct = await self.client.post(path + "-source", json=draft)
        self.assertEqual(direct.json()["binary_id"], other["id"])
        copy = await self.restore(await self.read(f"projects/{self.project}/portable"))
        base = f"projects/{copy['id']}/pipeline"
        restored = (await self.read(base))["pipeline"]
        result = await self.client.post("/api/" + base + "-source", json=restored)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["binary_id"], copy["binaries"][1]["id"])
        # An older, ambiguous selection without an entry index needs user input.
        ambiguous = await self.client.post("/api/" + base + "-source", json=draft)
        self.assertEqual(ambiguous.status_code, 409)
        for original, copied in zip([self.bid, other["id"]], copy["binaries"], strict=True):
            before = (await self.read(f"binaries/{original}/annotations"))[0]["comment"]
            after = (await self.read(f"binaries/{copied['id']}/annotations"))[0]["comment"]
            self.assertEqual(before, after)

    async def test_edited_source_label_cannot_redirect_selection_after_transfer(self):
        other = self.store.import_binary(self.project, "copy.exe", fixture.FILE_BYTES)
        # The document properties dialog edits the displayed file name. Its
        # label can now match a different project entry with the same contents.
        draft = {"operations": [], "origin": {
            "kind": "bytes", "binary_id": other["id"], "binary_sha256": self.digest,
            "binary_name": "sample.exe", "offset": 0, "length": 2}}
        base = f"/api/projects/{self.project}/pipeline"
        saved = await self.client.put(base, json={"revision": 0, "pipeline": draft})
        self.assertEqual(saved.status_code, 200)
        before = await self.client.post(base + "-source", json=draft)
        self.assertEqual(before.json()["binary_id"], other["id"])
        package = await self.read(f"projects/{self.project}/portable")
        copy = await self.restore(package)
        origin = package["pipeline"]["origin"]
        self.assertEqual(origin["binary_name"], "sample.exe")
        result = await self.client.post(f"/api/projects/{copy['id']}/pipeline-source", json=package["pipeline"])
        if result.status_code == 200:
            self.assertEqual(result.json()["binary_id"], copy["binaries"][1]["id"])
        else:
            self.assertEqual(result.status_code, 409)

    async def test_existing_ambiguous_comments_remain_readable_after_refused_edit(self):
        # An older library could already contain padded and unpadded addresses.
        with self.store.db() as db:
            db.execute("INSERT INTO annotations VALUES(?, '0x00001000', NULL, ?, 0)",
                       (self.bid, "Второй текст из старой библиотеки"))
        path = f"binaries/{self.bid}/annotations"
        before = await self.read(path)
        self.assertEqual(len(before), 2)
        edit = await self.client.post("/api/" + path, json={"address": "0x1000", "comment": "Замена"})
        self.assertEqual(edit.status_code, 409)
        conditional = await self.client.put("/api/" + path, json={
            "note": {**before[0], "comment": "Замена"}, "expected": before[0]})
        self.assertEqual(conditional.status_code, 409)
        self.assertEqual(await self.read(path), before)
        summary = await self.read(f"projects/{self.project}/export")
        self.assertEqual([x["comment"] for x in summary["binaries"][0]["annotations"]],
                         [x["comment"] for x in before])
        response = await self.client.get(f"/api/projects/{self.project}/portable")
        self.assertEqual(response.status_code, 409)

    async def test_classic_layout_save_retains_readers_last_position(self):
        hint = {"format": "rmx.reader/1", "pane": "library", "active": 0, "files": [
            {"sha256": self.digest, "tab": "notes", "row": 0, "address": "0x1000"}]}
        package = await self.read(f"projects/{self.project}/portable")
        package["layout"] = {**OLD_LAYOUT, "rmxReaderV1": hint}
        copy = await self.restore(package)
        replacement = {**OLD_LAYOUT, "global": {"tabEnableClose": False, "splitterSize": 3}}
        result = await self.client.put(f"/api/projects/{copy['id']}/layout", json={"layout": replacement})
        self.assertEqual(result.status_code, 200)
        exported = await self.read(f"projects/{copy['id']}/portable")
        self.assertEqual(exported["layout"], {**replacement, "rmxReaderV1": hint})

    async def test_known_invalid_view_never_creates_an_uneditable_copy(self):
        package = await self.read(f"projects/{self.project}/portable")
        projects = await self.read("projects")
        future = {"rmxFutureV9": {"unknown": [True, None, "текст"]}}
        for _, (section, body) in SECTIONS.items():
            with self.subTest(section=section):
                candidate = {"revision": 2, **deepcopy(body)}
                if section == "rmxWorkspaceV1":
                    candidate["view"]["width"] = 170
                else:
                    candidate["revision"] = -1
                invalid = {**future, section: candidate}
                await self.restore({**package, "layout": invalid}, 422)
                # A classic whole-layout write must reject the same malformed
                # section before it can make a valid project impossible to reopen.
                rejected = await self.client.put(f"/api/projects/{self.project}/layout",
                                                 json={"layout": invalid})
                self.assertEqual(rejected.status_code, 422)
                self.assertEqual((await self.read(f"projects/{self.project}/portable"))["layout"],
                                 package["layout"])
                self.assertEqual(await self.read("projects"), projects)
        self.scheduled.assert_not_called()
        copy = await self.restore({**package, "layout": future})
        self.assertEqual((await self.read(f"projects/{copy['id']}/portable"))["layout"], future)

    async def test_single_file_open_is_atomic_even_when_the_artifact_is_unavailable(self):
        # The first error happens before publication, the second after creation
        # of the candidate project row in the importer transaction.
        path = "/api/projects/open"
        projects = await self.read("projects")
        artifacts = contents(self.store.root / "artifacts")
        sample = ("Счёт.exe", fixture.FILE_BYTES, "application/octet-stream")
        response = await self.client.post(path, files={"file": ("Счёт.txt", DATA, "text/plain")})
        self.assertEqual(response.status_code, 422)
        with patch.object(self.store, "_artifact", side_effect=ValueError("Unavailable artifact")):
            response = await self.client.post(path, files={"file": sample})
            self.assertEqual(response.status_code, 422)
        self.assertEqual(await self.read("projects"), projects)
        self.assertEqual(contents(self.store.root / "artifacts"), artifacts)
        self.scheduled.assert_not_called()
        stored = await self.client.post(path, files={"file": sample})
        self.assertEqual(stored.status_code, 200)
        row = stored.json()["binary"]
        self.scheduled.assert_called_once_with(row["id"])
        self.assertEqual(row["name"], sample[0])
        self.assertEqual(row["sha256"], self.digest)
        self.assertNotEqual(row["project_id"], self.project)
        self.assertEqual((await self.read("projects/" + row["project_id"]))["name"], sample[0])
        self.assertEqual(contents(self.store.root / "artifacts"), artifacts)

    async def test_file_count_boundary_repeated_import_and_compact_selection(self):
        # Maximum record count, repeated bytes and independent per-record annotations.
        files = []
        for i in range(100):
            body = DATA + bytes([i % 10]) * 1024
            files.append({"name": f"Счёт {i}.exe", "data": base64.b64encode(body).decode(),
                          "sha256": sha256(body).hexdigest(),
                          "annotations": [{"name": None, "comment": f"{i} — {j} {COMMENT}",
                                           "address": hex(0x1000 + j), "bookmark": j == 0}
                                          for j in range(10)]})
        doc = {"format": "rmx-portable-project-v2", "name": "Копии", "binaries": files,
               "pipeline": DRAFT, "layout": OLD_LAYOUT}
        await self.restore({**doc, "binaries": [*files, files[0]]}, status=422)
        self.scheduled.assert_not_called()
        copies = [await self.restore(doc) for _ in range(2)]
        self.assertEqual(self.scheduled.call_count, 200)
        self.assertEqual(len({row["id"] for item in copies for row in item["binaries"]}), 200)
        self.assertEqual(len(contents(self.store.root / "artifacts")), 11)  # 10 new + 1 original.
        for item in copies:
            path = "projects/" + item["id"]
            compact = await self.read(path + "?compact=true")
            self.assertEqual([row["name"] for row in compact["binaries"]], [file["name"] for file in files])
            self.assertEqual(await self.read(path + "/portable"), doc)


async def browser_fixture():
    """Serve the offline Playwright driver over stdin/stdout. No listening socket."""
    import importlib
    import os
    import tempfile
    import httpx
    from isolated_service import stage

    with tempfile.TemporaryDirectory(prefix="rmx-accept-") as temp:
        root = Path(temp)
        stage(root)
        web = runpy.run_path(str(fixture.PORT / "independent/stage.py"))["web"]
        # The Mac build kit may keep dependencies in a separate input tree.
        # Link that read-only tree into this test only, never into the checkout.
        build = fixture.ROOT / "build"
        if (build / "node_modules/react").is_dir():
            web(root)
        else:
            (root / "build").symlink_to(build / "clean-inputs", target_is_directory=True)
            (root / "shared").symlink_to(fixture.ROOT / "shared", target_is_directory=True)
            with patch.dict(web.__globals__, ROOT=root):
                web(root)
        legacy_library(root / "old")
        COPY(root / "old", root / "copy")
        os.environ.update(HOME=temp, RMX_USER_HOME=temp, RMX_DATA_DIR=str(root / "copy"),
                          RMX_TOKEN="local-test-fixture")
        sys.path.insert(0, temp)
        app = importlib.import_module("reversemaxxing.app")
        assert app.store.root == (root / "copy").resolve()
        # The viewer has a single, prewritten classroom label. Populate both
        # read paths upfront so opening a note can never start an engine.
        label = {"address": "0x1000", "name": "total", "size": 4}
        app.store.cache(DIGEST, "functions", {"functions": [label]})
        app.store.cache(DIGEST, f"function:{app.FUNCTION_SCHEMA_VERSION}:0x1000",
                        {**label, "pseudocode": "// Сумма заказа", "instructions": [], "xrefs": []})
        output = {"root": str(root / "web"),
                  "preferences": json.loads((root / "copy/workspace.json").read_bytes())}
        with (patch.object(app, "start_analysis", return_value=None),
              patch.object(app.pool, "session", side_effect=AssertionError("No analysis in this test")),
              patch.object(httpx.AsyncHTTPTransport, "handle_async_request",
                           side_effect=AssertionError("No network in this test"))):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                         base_url="http://testserver", trust_env=False) as client:
                for name, (_, section) in SECTIONS.items():
                    response = await client.put("/api/projects/alpha/" + name,
                                                headers={"Authorization": "Bearer local-test-fixture"},
                                                json={"revision": 0, **section})
                    response.raise_for_status()
                print(json.dumps(output), flush=True)
                for line in sys.stdin:
                    query = json.loads(line)
                    if not (query["path"].startswith("/api/projects") or
                            query["path"].startswith("/api/binaries/alpha-file") or
                            query["path"] == "/api/copilot/privacy?selection=true"):
                        raise ValueError("Unexpected test route")
                    response = await client.request(query["method"], query["path"], headers=query["headers"],
                                                    content=base64.b64decode(query.get("body", "")))
                    print(json.dumps({"id": query["id"], "status": response.status_code, "body": response.text}),
                          flush=True)
            await app.guide.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--offline-browser"]:
        asyncio.run(browser_fixture())
    else:
        unittest.main()

