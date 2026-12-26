"""Public, offline regression tests for the staged service, without a signed app or user data."""
import asyncio
import base64
import hashlib
import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

import httpx
from isolated_service import approve_batch, approve_card


ROOT = Path(__file__).resolve().parents[1]
PORT = ROOT / "port"
PACKAGE = "_rmx_public"
FILE_BYTES = b"MZ\x00fixture-only-no-executable"
DEMO_KEY = "synthetic-test-value"
ADDRESS = "0x1000"


def setUpModule():
    from isolated_service import stage
    staging = Path(unittest.enterModuleContext(tempfile.TemporaryDirectory()))
    stage(staging)
    (staging / "reversemaxxing").rename(staging / PACKAGE)
    sys.path.insert(0, str(staging))
    unittest.addModuleCleanup(sys.path.remove, str(staging))


def unload_fixture():
    for name in list(sys.modules):
        if name == PACKAGE or name.startswith(PACKAGE + "."):
            del sys.modules[name]


class Workspace(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        # Importing the service in a new interpreter can take longer than asyncio's default 100 ms.
        asyncio.get_running_loop().slow_callback_duration = 5
        # config.py binds its data path on import. Every test gets a new service and database.
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "HOME": str(self.home),
            "RMX_DATA_DIR": str(self.home / "library"),
            "RMX_USER_HOME": str(self.home),
            "RMX_TOKEN": "local-test-fixture",
        }))
        self.addCleanup(unload_fixture)
        self.enterContext(patch.object(asyncio, "create_subprocess_exec",
                                       side_effect=AssertionError("Unexpected subprocess")))
        self.enterContext(patch.object(httpx.AsyncHTTPTransport, "handle_async_request",
                                       side_effect=AssertionError("Unexpected network request")))
        self.api = importlib.import_module(PACKAGE + ".app")
        self.store = self.api.store
        self.assertEqual(self.store.root, (self.home / "library").resolve())
        self.enterContext(patch.object(self.api.pool, "session",
                                       side_effect=AssertionError("Unexpected analysis session")))
        self.provider = self.enterContext(patch.object(self.api.mac_ai, "executable", return_value=None))
        self.vault = Mock()
        self.enterContext(patch.object(self.api.copilot, "vault", return_value=self.vault))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.api.app), base_url="http://testserver",
            headers={"Authorization": "Bearer local-test-fixture", "X-RMX-Client":"studio"}, trust_env=False,
        ))
        self.addAsyncCleanup(self.api.guide.close)
        self.project = self.store.create_project("Чек ☕")["id"]
        record = self.store.import_binary(self.project, "sample.exe", FILE_BYTES)
        self.bid = record["id"]
        self.digest = record["sha256"]
        self.store.update_binary(self.bid, "ready", {"format": "PE"})
        self.path = "/api/copilot/program/" + self.bid
        self.guide = importlib.import_module(PACKAGE + ".program")
        self.index = {
            "nodes": [{"name": "total", "address": ADDRESS, "size": 12, "calls": [], "imports": []}],
            "entrypoint": ADDRESS, "links": 0, "warning": 0, "format": "PE", "arch": "x64", "imports": [],
        }
        self.store.cache(self.digest, self.guide.MAP_KEY, self.index)
        self.store.cache(self.digest, self.guide.SRC_KEY + ADDRESS, {
            "address": ADDRESS, "code": "return price + tax;", "clipped": False,
        })
        self.store.cache(self.digest, f"function:{self.api.FUNCTION_SCHEMA_VERSION}:{ADDRESS}", {
            "address": ADDRESS, "name": "total", "pseudocode": "return price + tax;",
            "instructions": [{"address": ADDRESS}], "operations": [], "xrefs": [],
            "irrelevant_field": "not-part-of-a-prompt",
        })
        self.store.annotate(self.bid, self.api.Annotation(
            address=ADDRESS, comment="Сумма покупки", bookmark=True,
        ))

    async def test_original_classroom_source_requires_both_checked_files(self):
        """A familiar attachment name or a renamed project must not select code."""
        sheets = importlib.import_module(PACKAGE + ".study_sheet")
        folder = self.home / "resources" / "examples"
        folder.mkdir(parents=True)
        self.enterContext(patch.object(sheets, "EXAMPLES", folder))
        source = b"int main(void) { return 35; }\n"
        assets = {"examples/tickets.c": source, "examples/tickets": FILE_BYTES, "LICENSE": b"MIT"}
        inventory = {"files": {}}
        for name, data in assets.items():
            (folder.parent / name).write_bytes(data)
            inventory["files"][name] = {"sha256": hashlib.sha256(data).hexdigest()}
        manifest = folder.parent / "DEPENDENCIES.json"
        manifest.write_text(json.dumps(inventory))
        route = "/api/binaries/{}/lesson-source"
        other = self.store.import_binary(self.project, "tickets", b"different")
        self.assertIsNone((await self.client.get(route.format(other["id"]))).json())
        url = route.format(self.bid)
        result = (await self.client.get(url)).json()
        self.assertEqual(result, {"text": source.decode(), "file": "tickets.c", "sha256": self.digest})
        for name in assets:
            path = folder.parent / name
            path.write_bytes(b"unexpected replacement")
            self.assertIsNone((await self.client.get(url)).json())
            path.write_bytes(assets[name])
        path = folder / "tickets.c"
        path.unlink()
        public = self.home / "our-example.c"
        public.write_bytes(source)
        path.symlink_to(public)
        self.assertIsNone((await self.client.get(url)).json())
        path.unlink()
        path.write_bytes(source)
        self.assertEqual((await self.client.get(url)).json(), result)
        self.store.path(self.bid).write_bytes(b"_" * len(FILE_BYTES))
        self.assertIsNone((await self.client.get(url)).json())
        manifest.write_text("not json")
        self.assertIsNone((await self.client.get(url)).json())

    async def review(self, document):
        return await self.client.post(f"/api/projects/{self.project}/notes/preview",
                                      files={"file": ("Читатель.json", json.dumps(document).encode(), "application/json")})

    async def test_legacy_note_review_layouts_reopen_and_repeat(self):
        """Identical original bytes can have two independent sets of notes."""
        second = self.store.import_binary(self.project, "東京 🎫.exe", FILE_BYTES)["id"]
        self.store.update_binary(second, "ready", {"format": "PE"})
        expected = [
            (second, dict(address="0x00FA", name="Label", comment="Зал\r\n🎫", bookmark=True)),
            (second, dict(address="0xB", name=None, comment="cafe\u0301", bookmark=False)),
            (self.bid, dict(address=ADDRESS, name="Total", comment="Чек ☕", bookmark=True)),
        ]
        base = f"/api/projects/{self.project}/notes/"
        for mode in ("inline", "keyed", "dual", "mixed", "numeric", "compact"):
            with self.subTest(mode=mode):
                # Deliberately reverse the target order and use unrelated source IDs.
                ids = [27, 0] if mode == "numeric" else ["north", "south"]
                project = {"name": "Музей", "binaries": []}
                for i, (bid, name) in enumerate([(second, "東京 🎫.exe"), (self.bid, "sample.exe")]):
                    file = dict(name=name, sha256=self.digest, size=len(FILE_BYTES))
                    project["binaries"].append(file)
                    rows = [value for key, value in expected if key == bid]
                    if mode == "compact":
                        file["annotations"] = rows
                        continue
                    file["id"] = ids[i]
                    if mode in ("inline", "dual", "numeric") or (mode == "mixed" and i == 0):
                        file["annotations"] = [dict(row, old_id=j) for j, row in enumerate(rows)]
                    if mode in ("keyed", "dual", "numeric") or (mode == "mixed" and i == 1):
                        project.setdefault("annotations", {})[str(ids[i])] = [
                            dict(row, binary_id=ids[i], bookmark=int(row["bookmark"])) for row in rows]
                doc = {"format": "rmx-project-manifest-v1"}
                doc.update(project if mode == "compact" else {"project": project})
                source = self.home / f"{mode}.json"
                original = json.dumps(doc, ensure_ascii=False).encode()
                source.write_bytes(original)
                result = await self.client.post(base+"preview", files={"file": (source.name, source.read_bytes())})
                self.assertEqual(result.status_code, 200, result.text[:180])
                self.assertEqual(result.json()["skipped"], [])
                changes = result.json()["changes"]
                self.assertEqual([(c["file_id"], c["after"]) for c in changes], expected)
                saved = await self.client.post(base+"apply", json={"changes": changes})
                self.assertEqual(saved.status_code, 200)
                self.assertEqual(saved.json()["count"], 3)
                # Every store operation closes its SQLite connection. Open a new store too.
                self.api.store = self.store = self.api.Store(self.store.root)
                for bid in (self.bid, second):
                    self.assertEqual(self.store.annotations(bid),
                                     [dict(row, binary_id=key) for key, row in expected if key == bid])
                repeated = (await self.review(doc)).json()
                self.assertEqual((repeated["changes"], repeated["unchanged"], repeated["skipped"]), ([], 3, []))
                self.assertEqual(source.read_bytes(), original)
                undo = await self.client.post(base+"apply", json={"changes": saved.json()["undo"]})
                self.assertEqual(undo.status_code, 200)
                self.assertEqual(self.store.annotations(second), [])
                self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")

    async def test_legacy_note_review_rejects_conflicts_with_count_and_reason(self):
        row = {"address": ADDRESS, "comment": "Incoming"}
        file = dict(id="27", name="sample.exe", size=len(FILE_BYTES), sha256=self.digest)
        cases = [
            ([dict(file, annotations=[row])], {"27": [dict(row, comment="Other")]}, "lists disagree", 1),
            ([dict(file, annotations=[row])], {"27": []}, "lists disagree", 1),
            ([file], {"27": [dict(row, binary_id="wrong")]}, "file ID does not match", 1),
            ([dict(file, annotations=[dict(row, binary_id="wrong")])], {}, "file ID does not match", 1),
            ([file, dict(file, id=27)], {"27": [row]}, "duplicate file ID", 2),
            ([file], {"missing": [row, dict(row, address="0x1")]}, "unknown file ID", 2),
            ([dict(file, annotations=[dict(row, bookmark="yes")])], {}, "unsupported note", 1),
            ([dict(file, annotations=[{"address": "0x1", "text": "unrecognized"}])], {}, "unsupported note", 1),
            ([dict(file, annotations=[row, dict(row, address="0x01000")])], {}, "duplicate address", 2),
        ]
        original = self.store.annotations(self.bid)
        for binaries, index, reason, affected in cases:
            with self.subTest(reason=reason, files=len(binaries)):
                doc = {"format": "rmx-project-manifest-v1",
                       "project": {"name": "Test", "binaries": binaries, "annotations": index}}
                result = await self.review(doc)
                self.assertEqual(result.status_code, 422, result.text[:180])
                self.assertIn(reason, result.json()["detail"])
                self.assertIn(f"({affected})", result.json()["detail"])
                self.assertEqual(self.store.annotations(self.bid), original)

    async def test_legacy_note_review_sparse_and_ambiguous_sources(self):
        file = dict(id="one", name="sample.exe", size=len(FILE_BYTES), sha256=self.digest)
        other = dict(file, id="two", name="Копия.exe", annotations=[dict(address=ADDRESS, comment="Copy")])
        doc = {"format": "rmx-project-manifest-v1", "project": {"name": "Test", "binaries": [file, other]}}
        # The only entry with notes is absent from the destination. A sibling
        # with the same digest must never receive those notes by default.
        result = (await self.review(doc)).json()
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["skipped"], [{"reason": "ambiguous", "count": 1, "name": other["name"]}])
        second = self.store.import_binary(self.project, other["name"], FILE_BYTES)["id"]
        result = (await self.review(doc)).json()
        self.assertEqual([c["file_id"] for c in result["changes"]], [second])
        file["name"] = other["name"]
        result = (await self.review(doc)).json()
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["skipped"], [{"reason": "ambiguous", "count": 1, "name": other["name"]}])

    async def test_legacy_note_review_rolls_back_both_files_after_late_conflict(self):
        second = self.store.import_binary(self.project, "Копия.exe", FILE_BYTES)["id"]
        files = [dict(id=str(i), name=name, size=len(FILE_BYTES), sha256=self.digest,
                      annotations=[dict(address=ADDRESS, comment=name)])
                 for i, name in enumerate(("sample.exe", "Копия.exe"))]
        doc = {"format": "rmx-project-manifest-v1", "project": {"name": "Test", "binaries": files}}
        changes = (await self.review(doc)).json()["changes"]
        self.assertEqual([c["file_id"] for c in changes], [self.bid, second])
        self.store.annotate(second, self.api.Annotation(address=ADDRESS, comment="Concurrent edit"))
        denied = await self.client.post(f"/api/projects/{self.project}/notes/apply", json={"changes": changes})
        self.assertEqual(denied.status_code, 409)
        reopened = self.api.Store(self.store.root)
        self.assertEqual(reopened.annotations(self.bid)[0]["comment"], "Сумма покупки")
        self.assertEqual(reopened.annotations(second)[0]["comment"], "Concurrent edit")

    async def test_search_notes_uses_project_boundaries_unicode_and_original_files(self):
        # Two files with identical bytes can have completely different sets of notes.
        second = self.store.import_binary(self.project, "Ёлка 🎟.exe", FILE_BYTES)["id"]
        neighbor = self.store.create_project("Чужой проект")["id"]
        unrelated = self.store.import_binary(neighbor, "Ёлка 🎟.exe", FILE_BYTES)["id"]
        for target, comment in ((second, "Kasse\nＳtraße"), (unrelated, "Нельзя показывать")):
            self.store.annotate(target, self.api.Annotation(
                address="0x002A", comment=comment, name="Price"))
        self.store.annotate(self.bid, self.api.Annotation(address="0x41"))
        path = f"/api/projects/{self.project}/notes/search"
        found = await self.client.post(path, json={})
        self.assertEqual(found.status_code, 200)
        self.assertEqual({item["binary_id"] for item in found.json()["items"]}, {self.bid, second})
        self.assertNotIn("Нельзя", found.text)
        self.assertNotIn(self.digest, found.text)
        self.assertNotIn("Local chat", found.text)
        for query in ("Е\u0308ЛКА", "🎟", "STRASSE", "PRICE", "0x002a"):
            rows = (await self.client.post(path, json={"query": query})).json()["items"]
            self.assertEqual([item["binary_id"] for item in rows], [second])
            self.assertEqual(rows[0]["comment"], "Kasse\nＳtraße")
        for body in ({"starred": True}, {"query": "пОкУпКи"}):
            rows = (await self.client.post(path, json=body)).json()["items"]
            self.assertEqual([item["binary_id"] for item in rows], [self.bid])
            self.assertTrue(rows[0]["ready"])

    async def test_open_saved_note_requires_one_current_function_in_the_same_project(self):
        path = f"/api/projects/{self.project}/notes/locate"
        target = {"binary_id": self.bid, "address": "0x00" + ADDRESS[2:]}
        self.assertEqual((await self.client.post(path, json=target)).status_code, 409)
        functions = [{"name": "charge", "address": ADDRESS}]
        self.store.cache(self.digest, "functions", {"functions": functions})
        response = await self.client.post(path, json=target)
        self.assertEqual(response.json(), {"binary_id": self.bid, "address": ADDRESS})
        other = self.store.create_project("Copy")
        other_path = f"/api/projects/{other['id']}/notes/locate"
        self.assertEqual((await self.client.post(other_path, json=target)).status_code, 409)
        self.store.cache(self.digest, "functions", {"functions": functions * 2})
        self.assertEqual((await self.client.post(path, json=target)).status_code, 409)
        self.store.cache(self.digest, "functions", {"functions": functions})
        self.store.annotate(self.bid, self.api.Annotation(address=ADDRESS))
        self.assertEqual((await self.client.post(path, json=target)).status_code, 409)

    async def test_undo_creation_requires_the_exact_row_and_redo_requires_an_empty_slot(self):
        path = f"/api/binaries/{self.bid}/annotations"
        row = {"name": "admission", "address": "0x00002A", "bookmark": True, "comment": "東京\r\n☕"}
        creation = {"note":row, "expected":None}
        remove = {"undo_creation":True, "expected":row}
        self.assertEqual((await self.client.put(path, json=creation)).json(), row)
        for stale in (dict(row, address="0x2a"), dict(row, bookmark=False),
                      dict(row, comment="東京\n☕"), dict(row, name="price")):
            response = await self.client.put(path, json=dict(remove, expected=stale))
            self.assertEqual(response.status_code, 409)
        for invalid in ({"expected":row}, {"undo_creation":True, "expected":None},
                        dict(remove, expected=dict(row, binary_id="other"))):
            self.assertEqual((await self.client.put(path, json=invalid)).status_code, 422)
        self.assertEqual(len(self.store.annotations(self.bid)), 2)
        self.assertEqual((await self.client.put(path, json=remove)).json(), {"removed": True})
        self.assertEqual(len(self.store.annotations(self.bid)), 1)
        self.assertEqual((await self.client.put(path, json=remove)).status_code, 409)
        self.assertEqual((await self.client.put(path, json=creation)).json(), row)
        self.assertEqual((await self.client.put(path, json=creation)).status_code, 409)
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], row["comment"])

    async def test_search_notes_pages_are_bounded_and_do_not_drop_matches(self):
        path = f"/api/projects/{self.project}/notes/search"
        for number in range(51):
            self.store.annotate(self.bid, self.api.Annotation(
                address=hex(0x100000+number), comment="X"*9999 + "Я"))
        seen = set()
        for page, expected in enumerate((20, 20, 11, 0)):
            result = await self.client.post(path, json={"query": "я", "page": page})
            self.assertEqual(result.status_code, 200)
            data = result.json()
            self.assertEqual(len(data["items"]), expected)
            self.assertEqual(data["more"], page < 2)
            seen.update(item["address"] for item in data["items"])
        self.assertEqual(len(seen), 51)
        for payload in ({"query":"x"*201}, {"page":-1}, {"starred":"yes"}):
            self.assertEqual((await self.client.post(path, json=payload)).status_code, 422)

    async def test_review_notes_preserves_original_file_and_chat_and_can_undo(self):
        self.add_message(self.bid, "Local chat only")
        doc = self.api.project_io.manifest(self.store, self.project)
        notes = doc["binaries"][0]["annotations"]
        notes[0].update(address="0x001000", name="ticket", comment="Новая цена\r\n東京")
        notes.append(dict(address="0x1001", comment="Second", bookmark=True))
        result = await self.review(doc)
        self.assertEqual(result.status_code, 200)
        self.assertNotIn("Local chat only", result.text)
        self.assertNotIn("fixture-only", result.text)
        changes = result.json()["changes"]
        self.assertEqual(len(changes), 2)
        self.assertEqual(changes[0]["before"]["address"], ADDRESS)
        self.assertEqual(changes[0]["after"]["address"], ADDRESS)
        self.assertEqual(len(self.store.annotations(self.bid)), 1)
        endpoint = f"/api/projects/{self.project}/notes/apply"
        applied = await self.client.post(endpoint, json={"changes":changes})
        self.assertEqual(applied.status_code, 200)
        self.assertEqual(len(self.store.annotations(self.bid)), 2)
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Новая цена\r\n東京")
        self.assertEqual((await self.review(doc)).json()["unchanged"], 2)
        self.assertEqual((await self.client.post(endpoint, json={"changes":changes})).status_code, 409)
        self.assertEqual((await self.client.post(endpoint, json={"changes":applied.json()["undo"]})).status_code, 200)
        original = self.store.annotations(self.bid)
        self.assertEqual(len(original), 1)
        self.assertEqual(original[0]["comment"], "Сумма покупки")
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT content FROM conversations WHERE binary_id=?",
                                        (self.bid,)).fetchone()[0], "Local chat only")
        self.assertEqual(self.store.path(self.bid).read_bytes(), FILE_BYTES)

    async def test_review_rejects_stale_or_modified_batch_without_partial_write(self):
        doc = self.api.project_io.export_project(self.store, self.project)
        notes = doc["binaries"][0]["annotations"]
        notes[0]["comment"] = "edited"
        notes.insert(0, dict(address="0x42", comment="extra"))
        changes = (await self.review(doc)).json()["changes"]
        endpoint = f"/api/projects/{self.project}/notes/apply"
        other = self.store.create_project("Other")["id"]
        self.assertEqual((await self.client.post(f"/api/projects/{other}/notes/apply",
                          json={"changes":changes})).status_code, 409)
        self.store.annotate(self.bid, self.api.Annotation(address=ADDRESS,comment="Latest"))
        self.assertEqual((await self.client.post(endpoint, json={"changes":changes})).status_code, 409)
        self.assertEqual(len(self.store.annotations(self.bid)), 1)
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Latest")
        changes[0]["after"]["comment"] = "Not reviewed"
        self.assertEqual((await self.client.post(endpoint, json={"changes":changes[:1]})).status_code, 409)
        self.assertEqual(len(self.store.annotations(self.bid)), 1)
        doc["binaries"][0]["data"] = "YWJj"
        self.assertEqual((await self.review(doc)).status_code, 422)

    async def test_review_ambiguous_files_and_canonical_note_addresses_are_safe(self):
        doc = self.api.project_io.manifest(self.store, self.project)
        file = doc["binaries"][0]
        file["annotations"][0]["comment"] = "From Reader"
        self.store.import_binary(self.project, "renamed.exe", FILE_BYTES)
        self.assertEqual(len((await self.review(doc)).json()["changes"]), 1)
        file["name"] = "different.exe"
        result = (await self.review(doc)).json()
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["skipped"][0]["reason"], "ambiguous")
        file["sha256"] = "a"*64
        self.assertEqual((await self.review(doc)).json()["skipped"][0]["reason"], "missing")
        file["annotations"].append(dict(address="0x00001000", comment="Collision"))
        self.assertEqual((await self.review(doc)).status_code, 422)
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")

    def add_message(self, bid, text):
        with self.store.db() as db:
            db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                       (bid, "user", text, 0))

    async def allow_mock_models(self):
        policy = "/api/copilot/privacy"
        self.assertEqual((await self.client.get(policy)).json(), {"local_only":True, "revision":0})
        response = await self.client.put(policy, json={"local_only":False,"consent":True,"revision":0})
        self.assertEqual(response.json(), {"local_only":False, "revision":1})

    async def program_action(self, **payload):
        result = await self.client.post(self.path, json=payload)
        self.assertEqual(result.status_code, 200, result.text)
        if payload.get("recipient") == "codex":
            await approve_batch(self)
        task = self.api.guide.jobs.get(self.bid)
        if task is not None:
            await asyncio.wait_for(task, timeout=5)
        self.assertEqual(self.api.guide.progress[self.bid]["stage"], "Готово")

    async def test_text_offsets_utf16_statistics_and_manifest_are_local(self):
        data = b"MZ\x00hello\x00" + "LOCAL".encode("utf-16le") + b"\x00"
        row = self.store.import_binary(self.project, "text.exe", data)
        bid = row["id"]
        metadata = {"format":"PE","imagebase":"0x1000","sections":[
            {"name":"text","offset":"0x3","file_size":5,"mapped":True,"address":"0x1120"}]}
        self.store.update_binary(bid, "ready", metadata)
        self.store.cache(row["sha256"],"functions",{"imagebase":"0x3000"})
        path = "/api/binaries/" + bid
        view = (await self.client.get(path+"/strings")).json()
        self.assertEqual(view["strings"],[
            {"offset":"0x3","value":"hello","encoding":"ASCII","address":"0x3120"},
            {"offset":"0x9","value":"LOCAL","encoding":"UTF-16LE","address":None}])
        self.assertEqual(view["entropy_map"][0]["size"],len(data))
        self.assertFalse(view["strings_truncated"])
        self.assertEqual(self.store.binary(bid)["metadata"],metadata)
        self.assertNotIn("strings",(await self.client.get(path)).json()["metadata"])
        self.assertEqual((await self.client.get(path+"?legacy=true")).json()["metadata"]["strings"],
                         view["strings"])
        base = f"/api/projects/{self.project}/export"
        self.assertNotIn("LOCAL",(await self.client.get(base)).text)
        legacy = (await self.client.get(base+"?legacy=true")).json()["project"]
        self.assertIn(bid,legacy["annotations"])
        self.assertIn("LOCAL",json.dumps(legacy))
        long_text = self.api.listing.strings(("a"*10000).encode("utf-16le"))
        self.assertEqual([s["value"] for s in long_text],["a"*4096])
        self.assertEqual(len(self.api.listing.strings(b"word\0"*12,limit=5)),5)

    async def test_source_link_is_scoped_to_project_and_never_certifies_operations(self):
        self.store.cache(self.digest,"functions",{"functions":[{"name":"total","address":ADDRESS}]})
        path = f"/api/projects/{self.project}/pipeline-source"
        origin = {"kind":"scalar","binary_sha256":self.digest,"function_address":"0x0001000"}
        async def send(**changes):
            body = {"origin":{**origin,**changes},"operations":[{"op":"unknown"}]}
            return await self.client.post(path,json=body)
        value = (await send()).json()
        self.assertEqual(value["function_name"],"total")
        self.assertEqual(value["status"],"source_found")
        self.assertIsNone(value["mapping_verification"])
        self.assertEqual((await send(kind="buffer")).json()["function_address"],ADDRESS)
        self.assertEqual((await send(function_address="0x1001")).status_code,422)
        self.assertEqual((await send(binary_sha256="a"*64)).status_code,422)
        self.assertEqual((await send(kind="bytes",offset=0,length=2)).json()["binary_id"],self.bid)
        self.assertEqual((await send(kind="bytes",offset=1,length=len(FILE_BYTES))).status_code,422)
        path = "/api/projects/"+self.store.create_project("Other")["id"]+"/pipeline-source"
        self.assertEqual((await send()).status_code,422)

    async def test_local_runtime_report_distinguishes_editor_from_host(self):
        path = "/api/solver/runtimes"
        catalog = (await self.client.get(path)).json()
        self.assertEqual(len(catalog["runtimes"]),7)
        self.assertFalse(any(r["ready"] for r in catalog["runtimes"]))
        row, = (await self.client.get(path+"?language=java&refresh=true")).json()["runtimes"]
        self.assertEqual(row["language"],"java")
        self.assertFalse(row["editor_ready"])
        self.assertEqual((await self.client.get(path+"?language=unknown")).status_code,422)

    async def test_debug_launch_explicit_consent_and_closed_session(self):
        base = "/api/debug/sessions"
        self.assertEqual((await self.client.get(base)).json(),[])
        for consent in (False,"true",1):
            reply = await self.client.post(base,json={"consent":consent,"environment":"local","binary_id":self.bid})
            self.assertEqual(reply.status_code,422)
        self.assertEqual((await self.client.post(base+"/none/action",json={"action":"launch"})).status_code,422)
        self.assertEqual((await self.client.get(base+"/none")).status_code,404)
        self.assertEqual((await self.client.post("/api/shutdown")).status_code,409)

    async def test_job_events_cancel_and_retry(self):
        queue = asyncio.Queue(maxsize=4)
        self.api.subscribers.add(queue)
        self.addCleanup(self.api.subscribers.discard,queue)
        running = asyncio.Event()
        async def blocked(path,digest):
            running.set()
            await asyncio.Event().wait()
        with patch.object(self.api.engine,"analyze",blocked):
            for _ in range(2):
                job = (await self.client.post(f"/api/binaries/{self.bid}/analyze")).json()
                await asyncio.wait_for(running.wait(),2)
                running.clear()
                self.assertEqual((await self.client.get("/api/jobs")).json()[0]["status"],"running")
                cancel = await self.client.post("/api/jobs/"+job["id"]+"/cancel")
                self.assertTrue(cancel.json()["cancelled"])
                self.assertEqual([queue.get_nowait()["status"] for _ in range(2)],["running","interrupted"])
                self.assertEqual(queue.get_nowait(),{"type":"binary","binary_id":self.bid})
        for i in range(7):
            await self.api.emit(i)
        self.assertEqual([queue.get_nowait() for _ in range(4)],[3,4,5,6])
        self.assertEqual(self.store.path(self.bid).read_bytes(),FILE_BYTES)

    async def test_15_byte_search_offsets_context_and_resume(self):
        path = f"/api/binaries/{self.bid}/search"
        first = await self.client.post(path, json={"kind": "bytes", "query": "0x4D 5a", "limit": 1})
        self.assertEqual(first.status_code, 200, first.text)
        value = first.json()
        self.assertEqual(value["items"][0]["offset"], "0x0")
        self.assertEqual(value["items"][0]["text"], FILE_BYTES[:16].hex(" "))
        self.assertEqual(value["query"], "4d 5a")
        self.assertEqual(value["next"], "0x1")
        again = await self.client.post(path, json={"kind":"bytes","query":"4d5a","start":value["next"]})
        self.assertEqual(again.json()["items"], [])
        v16 = await self.client.post(path, json={"text":"MZ","mode":"utf8"})
        self.assertEqual(v16.json()["offsets"], [0])

    async def test_15_invalid_searches_are_rejected_locally(self):
        path = f"/api/binaries/{self.bid}/search"
        for kind, term in (("constant","1.0"),("constant",str(2**64)),("references","xyz"),
                           ("bytes","4D 5"),("instruction","   ")):
            with self.subTest(kind=kind, term=term):
                response = await self.client.post(path, json={"kind":kind, "query":term})
                self.assertEqual(response.status_code, 422, response.text)

    async def test_15_hex_view_rebases_mapped_bytes_leaves_source_intact(self):
        path = f"/api/binaries/{self.bid}"
        sections = [
            {"name":"empty","offset":"0x0","address":"0x1010","file_size":4,"mapped":False},
            {"name":"data","offset":"0x3","address":"0x1010","file_size":6,"mapped":True},
            {"name":"bss","offset":"0x0","address":"0x1020","file_size":0,"mapped":True}]
        raw = {"format":"PE","sections": sections, "imagebase":"0x1000","entrypoint":"0x1010"}
        self.store.update_binary(self.bid, "ready", raw)
        self.store.cache(self.digest, "functions", {"imagebase":"0x2000","functions":[]})
        meta = (await self.client.get(path)).json()["metadata"]
        self.assertEqual(meta["entrypoint"], "0x2010")
        self.assertEqual(meta["sections"][0]["address"], "0x1010")
        self.assertEqual(meta["sections"][1]["offset"], 3)
        self.assertEqual(self.store.binary(self.bid)["metadata"], raw)
        preview = (await self.client.get(path+"/hex?address=0x2011&length=4")).json()
        self.assertEqual(preview["bytes"], FILE_BYTES[4:8].hex())
        self.assertEqual(preview["offset"], 4)
        self.assertTrue(preview["readonly"])
        for query in ("address=0x2016","address=0x1020","address=0x2020","address=-1",
                      "length=65537","offset=10000"):
            self.assertEqual((await self.client.get(path+"/hex?"+query)).status_code, 422)
        self.assertEqual((await self.client.get(path+"/hex?size=2")).json()["hex"],"4d5a")

    async def test_15_functions_alias_scope_and_call_graph_cache(self):
        idx = {"functions":[{"name":"total", "address":ADDRESS}]}
        self.store.cache(self.digest, "functions", idx)
        self.store.cache(self.digest, "callgraph", {"nodes":idx["functions"],"edges":[]})
        path = f"/api/binaries/{self.bid}"
        await self.client.put(path+"/annotations", json={"name":"amount", "address":ADDRESS})
        row = (await self.client.get(path+"/functions")).json()[0]
        self.assertEqual((row["name"],row["original_name"]), ("amount","total"))
        self.assertEqual(self.store.cached(self.digest,"functions"),idx)
        self.assertEqual((await self.client.get(path+"/callgraph")).json()["nodes"],idx["functions"])
        duplicate = self.store.import_binary(self.project, "copy.exe", FILE_BYTES)
        rows = (await self.client.get("/api/binaries/"+duplicate["id"]+"/functions")).json()
        self.assertEqual(rows,idx["functions"])

    async def test_15_layout_does_not_overwrite_newer_assembly(self):
        path = f"/api/projects/{self.project}"
        assembly = {"format":"rmx.assembly/1","name":"demo","architecture":"arm64",
                    "source":"ret","input":"1","target":"1","mode":"translate"}
        saved = await self.client.put(path+"/assembly", json={"revision":0,"assembly":assembly})
        self.assertEqual(saved.status_code,200,saved.text)
        result = await self.client.put(path+"/layout", json={"layout":{"tab":"ASM"}})
        self.assertEqual(result.json(),{"saved":True})
        self.assertEqual(self.store.project(self.project)["layout"]["tab"],"ASM")
        self.assertEqual((await self.client.get(path+"/assembly")).json(),saved.json())
        await self.client.put(path+"/layout", json={"tab":"Source","rmxAssemblyV1":None})
        self.assertEqual((await self.client.get(path+"/assembly")).json(),saved.json())

    async def test_15_pipeline_save_and_revisioned_load(self):
        path = f"/api/projects/{self.project}/pipeline"
        self.assertIsNone((await self.client.get(path+"?legacy=true")).json())
        doc = {"data":"414243","language":"c","operations":[{"op":"reverse","value":0,"table":[]}]}
        self.assertEqual((await self.client.put(path,json=doc)).json(),{"saved":True})
        raw = (await self.client.get(path+"?legacy=true")).json()
        self.assertEqual(raw["operations"], doc["operations"])
        self.assertEqual((await self.client.get(path+"-draft")).json(),{"revision":1,"pipeline":raw})
        raw["table_text"] = ["..."]
        reply = await self.client.put(path+"-draft",json={"expected_revision":1,"pipeline":raw})
        self.assertEqual(reply.status_code,200)
        self.assertEqual((await self.client.put(path,json=doc)).status_code,409)
        self.assertEqual((await self.client.get(path)).json()["pipeline"],raw)

    async def test_classic_draft_defaults_conflicts_and_unknown_fields(self):
        root = "/api/projects/"+self.project+"/pipeline"
        simple = {"data":"4142", "operations":[{"op":"reverse"}]}
        saved = await self.client.put(root,json=simple)
        self.assertEqual(saved.json(),{"saved":True})
        expected = {"data":"4142","operations":[{"op":"reverse","value":0,"table":[]}],
                    "origin":None,"language":"python","table_text":[]}
        self.assertEqual((await self.client.get(root+"?legacy=true")).json(), expected)
        classic = root+"-draft?legacy=true"
        origin={"binary_sha256":self.digest,"binary_name":"пример","kind":"scalar",
                "function_name":"total","function_address":ADDRESS}
        change={"expected_revision":1,"pipeline":{**simple,"origin":origin,"table_text":[" A\r\nБ "]}}
        response=await self.client.put(classic,json=change)
        value=response.json()
        self.assertEqual(value,{"revision":2,"pipeline":{**expected,"origin":{**origin,"operation_id":None},
                                                      "table_text":[" A\r\nБ "]}})
        self.assertEqual((await self.client.put(classic,json=change)).status_code,409)
        for invalid in ({"operations":[{"op":"reverse","table":[1]*4097}]}, {"operations":[{"kind":"new"}]},
                        {"origin":{**origin,"binary_sha256":"wrong"}}):
            bad={"expected_revision":2,"pipeline":{**simple,**invalid}}
            self.assertEqual((await self.client.put(classic,json=bad)).status_code,422)
        self.assertEqual((await self.client.get(root+"-draft")).json(),value)
        self.assertEqual((await self.client.put(root,json=simple)).status_code,409)
        other={"operations":[{"kind":"new","notes":"keep"}],"table_text":["  "]}
        self.assertEqual((await self.client.put(root,json={"revision":2,"pipeline":other})).status_code,200)
        self.assertEqual((await self.client.get(root)).json()["pipeline"]["operations"],other["operations"])

    async def test_docking_preserves_layout_and_rejects_duplicate_or_empty_tabs(self):
        root = "/api/projects/"+self.project
        tabs=["Source","ASM","P-code","Graph","Sections","Strings","Bytes","Search","Info"]
        dock={"order":tabs,"hidden":["Search"],"rail":True,"position":"bottom","pinned":"Info","split":42}
        view={"side":"right","width":206,"dock":dock}
        url=root+"/workspace-view"
        put=await self.client.put(url,json={"revision":0,"view":view})
        self.assertEqual(put.json(),{"revision":1,"view":view})
        for invalid in ({"order":["Info"]*9},{"hidden":["Info"]},{"hidden":tabs[:-1]},
                        {"split":1},{"hidden":["Graph","Graph"]}):
            result=await self.client.put(url,json={"revision":1,"view":{**view,"dock":{**dock,**invalid}}})
            self.assertEqual(result.status_code,422)
        await self.client.put(root+"/layout",json={"layout":{"pane":"Source"}})
        self.assertEqual((await self.client.get(url)).json(),put.json())
        saved=(await self.client.get(root+"/portable")).json()
        self.assertEqual(saved["layout"]["rmxWorkspaceV1"],put.json())

    async def test_source_must_still_match_library_contents(self):
        path = "/api/projects/"+self.project+"/pipeline-source"
        source={"operations":[],"origin":{"kind":"bytes","binary_sha256":self.digest,"offset":0,"length":1}}
        self.assertTrue((await self.client.post(path,json=source)).json()["file_verified"])
        local=self.store.path(self.bid)
        local.write_bytes(b"x"*len(FILE_BYTES))
        self.assertEqual((await self.client.post(path,json=source)).status_code,422)

    async def test_15_chat_history_is_per_file_and_orders_latest_forty(self):
        for i in range(43):
            self.add_message(self.bid, str(i))
        peer = self.store.import_binary(self.project, "peer", FILE_BYTES)
        self.add_message(peer["id"], "other")
        response = await self.client.get("/api/copilot/history/"+self.bid)
        self.assertEqual([x["content"] for x in response.json()], [str(i) for i in range(3,43)])
        self.assertEqual((await self.client.get("/api/copilot/history/unknown")).status_code,404)

    async def test_local_map_uses_cache_without_dispatch_to_codex(self):
        with patch.object(self.api.mac_ai, "codex_answer", side_effect=AssertionError) as codex:
            await self.program_action(kind="index")
            response = await self.client.get(self.path + "/map")
            self.assertEqual(response.json()["nodes"], self.index["nodes"])
            codex.assert_not_awaited()
        self.assertEqual(self.api.guide.history(self.bid)["turns"], [])

    async def test_local_upload_rejects_empty_wrong_or_oversized_input_before_storing(self):
        path = f"/api/projects/{self.project}/binaries"
        original = self.store.binaries(self.project)
        with patch.object(self.api, "start_analysis") as enqueue, patch.object(self.api, "MAX_UPLOAD", 8):
            for data, status in [(b"", 422), (b"text", 422), (b"MZ" + b"." * 7, 413)]:
                with self.subTest(size=len(data)):
                    result = await self.client.post(path, files={"file": ("example", data)})
                    self.assertEqual(result.status_code, status)
                    self.assertEqual(self.store.binaries(self.project), original)
            enqueue.assert_not_called()

    async def test_portable_limits_include_every_file_and_preserve_existing_projects(self):
        self.store.import_binary(self.project, "copy.exe", FILE_BYTES)
        projects = self.store.projects()
        payload = self.api.project_io.export_project(self.store, self.project)
        with patch.object(self.api.project_io, "LIMIT", len(FILE_BYTES)):
            response = await self.client.get(f"/api/projects/{self.project}/portable")
            self.assertEqual(response.status_code, 422)
            result = await self.client.post("/api/projects/import", files={"file": ("copy.json", json.dumps(payload))})
            self.assertEqual(result.status_code, 422)
        self.assertEqual(self.store.projects(), projects)

    async def test_program_request_needs_consent_and_recipient(self):
        await self.allow_mock_models()
        self.provider.return_value = "fixture-cli"
        for kind in ("overview", "full", "ask"):
            for missing in ("consent", "recipient"):
                payload = dict(kind=kind, consent=True, recipient="codex", message="What is the total?")
                del payload[missing]
                with self.subTest(kind=kind, missing=missing):
                    result = await self.client.post(self.path, json=payload)
                    self.assertEqual(result.status_code, 422, result.text)
                    self.assertNotIn(self.bid, self.api.guide.jobs)
        self.assertEqual(self.api.guide.history(self.bid)["turns"], [])

    async def test_stop_then_resume_preserves_completed_work_without_repeating_it(self):
        await self.allow_mock_models()
        self.provider.return_value = "fixture-cli"
        second = "0x2000"
        self.index["nodes"].append({"address": second, "name": "shipping", "size": 8, "calls": [], "imports": []})
        self.store.cache(self.digest, self.guide.MAP_KEY, self.index)
        self.store.cache(self.digest, self.guide.SRC_KEY + second, {"address": second, "code": "return 45;"})
        payload = dict(kind="full", consent=True, recipient="codex")
        started = asyncio.Event()
        attempted = []

        async def simulated_provider(model, instructions, prompt, schema):
            address = json.loads(prompt)["excerpts"][0]["address"]
            attempted.append(address)
            if len(attempted) == 2:
                started.set()
                await asyncio.Event().wait()  # The stop request cancels this task.
            return json.dumps({"answer": "sample reply", "sources": [address], "memory": "saved part"})

        with patch.object(self.guide, "GROUP", 1), patch.object(
            self.api.mac_ai, "codex_answer", side_effect=simulated_provider
        ):
            response = await self.client.post(self.path, json=payload)
            self.assertEqual(response.status_code, 200)
            part1 = await approve_batch(self)
            part2 = await approve_batch(self)
            self.assertTrue(part1["more"])
            self.assertFalse(part2["more"])
            self.assertNotEqual(part1["approval_id"], part2["approval_id"])
            await asyncio.wait_for(started.wait(), timeout=5)
            stopped = await self.client.post(self.path + "/stop")
            self.assertEqual(stopped.json()["covered"], 1)
            self.assertFalse(stopped.json()["busy"])
            self.assertEqual(self.api.guide.history(self.bid)["turns"], [])
            await self.program_action(**payload)
        self.assertEqual(attempted, [ADDRESS, second, second])
        self.assertEqual(self.api.guide.status(self.bid)["covered"], 2)
        self.assertEqual(len(self.api.guide.history(self.bid)["turns"]), 2)

    async def test_function_request_needs_consent_and_current_recipient(self):
        await self.allow_mock_models()
        target = {"provider": "codex", "model": "auto", "endpoint": "Codex CLI · ChatGPT"}
        self.store.save_setting("copilot", target)
        prompt = dict(binary_id=self.bid, address=ADDRESS, mode="MENTOR", message="Explain the total")
        with patch.object(self.api.mac_ai, "ask", side_effect=AssertionError) as send:
            for consent, recipient in [(False, target), (True, dict(target, model="different"))]:
                response = await self.client.post("/api/copilot/chat",
                                                  json=dict(prompt, consent=consent, recipient=recipient))
                self.assertEqual(response.status_code, 422, response.text)
            send.assert_not_awaited()
        self.assertEqual(self.api.guide.history(self.bid)["turns"], [])

    async def test_program_chat_reuses_only_same_record_history_with_explicit_permission(self):
        await self.allow_mock_models()
        other = self.store.import_binary(self.project, "duplicate.exe", FILE_BYTES)
        self.add_message(other["id"], "private-message-in-another-record")
        config = {"provider": "ollama", "model": "sample:tiny", "endpoint": "Ollama · on this Mac"}
        self.store.save_setting("copilot", config)
        with patch.object(self.api.mac_ai, "local_answer", return_value="local-only-reply") as ollama:
            response = await self.client.post("/api/copilot/chat", json=await approve_card(self, **{
                "binary_id": self.bid, "address": ADDRESS, "message": "Local question",
                "mode": "MENTOR", "consent": True, "recipient": config,
            }))
            self.assertEqual(response.status_code, 200, response.text)
            function = json.loads(ollama.await_args.args[2])["function"]
            self.assertEqual(set(function), {"name", "address", "pseudocode"})
        self.provider.return_value = "fixture-cli"
        reply = json.dumps({"answer": "The total includes tax.", "sources": [ADDRESS], "memory": "sum"})
        with patch.object(self.api.mac_ai, "codex_answer", return_value=reply) as codex:
            await self.program_action(kind="ask", recipient="codex", consent=True,
                                      message="Explain again", include_history=True)
            codex.assert_awaited_once()
            raw = codex.await_args.args[2]
            data = json.loads(raw)
            self.assertIn(["assistant", "local-only-reply"], data["conversation"]["recent"])
            self.assertEqual(data["excerpts"][0]["code"], "return price + tax;")
            for omitted in ("private-message-in-another-record", "sample.exe", self.digest,
                            base64.b64encode(FILE_BYTES).decode(), "fixture-only-no-executable"):
                self.assertNotIn(omitted, raw)
        self.assertEqual(len(self.api.guide.history(self.bid)["turns"]), 4)

    async def test_direct_provider_preview_matches_context_and_omits_unrelated_fields(self):
        await self.allow_mock_models()
        preview = await self.client.get(f"/api/copilot/context/{self.bid}/{ADDRESS}")
        self.assertEqual(preview.status_code, 200, preview.text)
        target = {"provider": "gpt", "model": "sample", "endpoint": "https://api.openai.com/v1"}
        self.store.save_setting("copilot", target)
        self.vault.get_password.return_value = DEMO_KEY
        with patch.object(self.api.mac_ai, "gpt_answer", return_value="answer") as send:
            result = await self.client.post("/api/copilot/chat", json=await approve_card(self, **{
                "binary_id": self.bid, "address": ADDRESS, "message": "What is tax?",
                "include_notes": True, "include_listing": True,
                "mode": "ANALYST", "consent": True, "recipient": target,
            }))
            self.assertEqual(result.status_code, 200, result.text)
            payload = json.loads(send.await_args.args[3])
            self.assertEqual(payload["function"], preview.json())
            self.assertEqual(payload["function"]["annotation"]["comment"], "Сумма покупки")
            self.assertNotIn("irrelevant_field", payload["function"])
            self.assertNotIn(DEMO_KEY, json.dumps(payload))

    async def test_direct_gpt_requests_store_false(self):
        await self.allow_mock_models()
        def reply(request):
            self.assertEqual(str(request.url), "https://api.openai.com/v1/responses")
            body = json.loads(request.content)
            self.assertIs(body["store"], False)
            self.assertEqual(body["input"], "sample question")
            self.assertNotIn(DEMO_KEY, request.content.decode())
            return httpx.Response(200, json={"output": [
                {"type": "message", "content": [{"type": "output_text", "text": "sample answer"}]}
            ]})

        with self.api.mac_ai.provider_request(self.store, "gpt", 1):
            response = await self.api.mac_ai.gpt_answer(
                "sample", DEMO_KEY, "instructions", "sample question", httpx.MockTransport(reply))
        self.assertEqual(response, "sample answer")

    async def test_compatible_and_anthropic_requests_use_selected_endpoint_and_function(self):
        await self.allow_mock_models()
        detail = await self.api.function_detail(self.bid, ADDRESS)
        endpoint = "https://model.example.invalid/v1"
        for provider, path in [("openai", "/chat/completions"), ("anthropic", "/messages")]:
            with self.subTest(provider=provider):
                settings = dict(provider=provider, endpoint=endpoint, model="test-model")
                question = self.api.copilot.ChatRequest(
                    binary_id=self.bid, address=ADDRESS, mode="MENTOR", message="What is tax?",
                    recipient=settings, consent=True,
                )

                def reply(request):
                    self.assertEqual(str(request.url), endpoint + path)
                    body = json.loads(request.content)
                    self.assertEqual(body["model"], settings["model"])
                    content = body["messages"][-1]["content"]
                    self.assertIn(question.message, content)
                    self.assertIn("return price + tax;", content)
                    self.assertNotIn(DEMO_KEY, content)
                    self.assertNotIn("not-part-of-a-prompt", content)
                    if provider == "anthropic":
                        return httpx.Response(200, json={"content": [{"type": "text", "text": ADDRESS}]})
                    return httpx.Response(200, json={"choices": [{"message": {"content": ADDRESS}}]})

                with self.api.mac_ai.provider_request(self.store, provider, 1):
                    result = await self.api.copilot.ask(
                        settings, DEMO_KEY, question, detail, None, httpx.MockTransport(reply))
                self.assertEqual(result["citations"], [{"address": ADDRESS, "in_context": True}])

    async def test_long_chat_recall_is_limited_without_truncating_local_history(self):
        for i in range(12):
            self.add_message(self.bid, f"receipt {i}")
        self.add_message(self.bid, "A" * 38000)
        with self.store.db() as db:
            memory, _ = self.guide.memory_for(db, self.bid, "receipt")
        self.assertEqual(memory["recent"], [["user", "A" * 36000]])
        self.assertEqual(memory["recalled"], [["user", f"receipt {i}"] for i in range(4, 12)])
        saved = self.api.guide.history(self.bid)["turns"]
        self.assertEqual(len(saved), 13)
        self.assertEqual(saved[-1]["content"], "A" * 38000)

    async def test_preview_keeps_instruction_bytes_and_token_positions_local(self):
        item = {"address":"0x20", "mnemonic":"ret", "bytes":"c3"}
        preview = self.api.copilot.context({"instructions":[item],"line_map":[{"line":1}]})
        self.assertEqual(preview,{"instructions":[{"address":"0x20","mnemonic":"ret"}]})
        self.assertEqual(item["bytes"], "c3")

    async def test_local_preview_caps_each_category_and_preserves_original_data(self):
        detail = {"address": ADDRESS, "name": "total", "pseudocode": "q" * 25000,
                  "instructions": list(range(200)), "operations": list(range(200)),
                  "xrefs": list(range(100)), "annotation": {"comment": "example"}}
        preview = self.api.copilot.context(detail)
        for field, limit in [("pseudocode", 24000), ("instructions", 180), ("operations", 180), ("xrefs", 80)]:
            with self.subTest(field=field):
                self.assertGreater(len(detail[field]), limit)
                self.assertEqual(preview[field], detail[field][:limit])

    async def test_provider_preferences_are_separate_from_keychain_entry(self):
        await self.allow_mock_models()
        settings = {"provider": "gpt", "model": "sample", "endpoint": "https://api.openai.com/v1"}
        response = await self.client.put("/api/copilot/config", json=dict(settings, api_key=DEMO_KEY))
        self.assertEqual(response.json(), settings)
        self.assertEqual(self.store.setting("copilot"), settings)
        reported = await self.client.get("/api/copilot/config")
        self.assertEqual(reported.status_code,200)
        self.assertEqual(reported.json(),settings)
        self.assertNotIn(DEMO_KEY,reported.text)
        service = "ReverseMaxxing"
        key_id = self.api.copilot.key_id(settings)
        self.vault.set_password.assert_called_once_with(service, key_id, DEMO_KEY)
        self.vault.get_password.return_value = DEMO_KEY
        removed = await self.client.put("/api/copilot/config", json=dict(settings, remove_key=True))
        self.assertEqual(removed.json(), settings)
        self.vault.delete_password.assert_called_once_with(service, key_id)

    async def test_portable_export_embeds_file_and_notes_but_omits_chat_and_settings(self):
        self.store.save_layout(self.project, {"pane": "notes"})
        self.add_message(self.bid, "message-not-for-export")
        self.store.save_setting("copilot", {"model": "local-preference"})
        response = await self.client.get(f"/api/projects/{self.project}/portable")
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(set(payload), {"format", "name", "layout", "binaries", "pipeline"})
        self.assertEqual(payload["format"], "rmx-portable-project-v2")
        self.assertEqual(base64.b64decode(payload["binaries"][0]["data"]), FILE_BYTES)
        for private in ("message-not-for-export", "local-preference"):
            self.assertNotIn(private, response.text)
        with patch.object(self.api, "start_analysis") as enqueue:
            imported = await self.client.post("/api/projects/import", files={"file": ("copy.json", response.content)})
            self.assertEqual(imported.status_code, 200, imported.text)
            copy = imported.json()
            self.assertEqual(copy["layout"], {"pane": "notes"})
            child = copy["binaries"][0]["id"]
            self.assertNotEqual(child, self.bid)
            self.assertEqual(self.store.annotations(child)[0]["comment"], "Сумма покупки")
            self.assertEqual(self.api.guide.history(child)["turns"], [])
            enqueue.assert_called_once_with(child)

    async def test_manifest_does_not_embed_file_bytes(self):
        response = await self.client.get(f"/api/projects/{self.project}/export")
        self.assertEqual(response.json()["format"], "rmx-project-manifest-v1")
        self.assertIn(self.digest, response.text)
        self.assertNotIn(base64.b64encode(FILE_BYTES).decode(), response.text)

    async def test_import_previous_project_format_without_new_optional_fields(self):
        payload = {"format": "rmx-portable-project-v1", "name": "Чек", "binaries": [{
            "name": "sample.exe", "sha256": self.digest, "data": base64.b64encode(FILE_BYTES).decode(),
        }]}
        with patch.object(self.api, "start_analysis") as enqueue:
            response = await self.client.post("/api/projects/import", files={"file": ("old.json", json.dumps(payload))})
            self.assertEqual(response.status_code, 200, response.text)
            copy = response.json()
            self.assertEqual(copy["layout"], {})
            self.assertEqual(copy["name"], "Чек")
            child = copy["binaries"][0]["id"]
            self.assertEqual(self.store.path(child).read_bytes(), FILE_BYTES)
            self.assertEqual(self.store.annotations(child), [])
            self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")
            enqueue.assert_called_once_with(child)

    async def test_corrupt_portable_file_is_rejected_before_project_creation(self):
        payload = self.api.project_io.export_project(self.store, self.project)
        payload["binaries"][0]["data"] = base64.b64encode(FILE_BYTES + b"changed").decode()
        projects = self.store.projects()
        with patch.object(self.api, "start_analysis") as enqueue:
            response = await self.client.post("/api/projects/import", files={"file": ("copy.json", json.dumps(payload))})
            self.assertEqual(response.status_code, 422, response.text)
            self.assertEqual(self.store.projects(), projects)
            enqueue.assert_not_called()

    async def test_duplicate_import_reuses_bytes_and_cache_but_not_notes(self):
        other = self.store.import_binary(self.project, "second/sample.exe", FILE_BYTES)
        self.assertEqual(self.store.path(other["id"]), self.store.path(self.bid))
        self.assertEqual(other["name"], "sample.exe")
        self.assertEqual(self.store.path(self.bid).name, hashlib.sha256(FILE_BYTES).hexdigest())
        for bid, expected in [(self.bid, "Сумма покупки"), (other["id"], None)]:
            detail = await self.api.function_detail(bid, ADDRESS)
            self.assertEqual((detail["annotation"] or {}).get("comment"), expected)

    async def test_reopen_preserves_records_and_marks_unfinished_work(self):
        self.add_message(self.bid, "saved message")
        record = self.store.import_binary(self.project, "waiting.exe", FILE_BYTES)
        job = self.store.new_job(record["id"], "static")
        reopened = self.api.Store(self.store.root)
        self.assertEqual(reopened.binary(self.bid)["status"], "ready")
        self.assertEqual(reopened.binary(record["id"])["status"], "interrupted")
        self.assertEqual(reopened.jobs()[0]["id"], job["id"])
        self.assertEqual(reopened.jobs()[0]["status"], "interrupted")
        guide = self.guide.ProgramGuide(reopened, None)
        self.assertEqual(guide.history(self.bid)["turns"][0]["content"], "saved message")
        self.assertEqual(reopened.cached(self.digest, self.guide.MAP_KEY), self.index)
        self.assertEqual(reopened.annotations(self.bid)[0]["comment"], "Сумма покупки")

    async def test_parallel_detail_misses_share_one_engine_read_but_not_notes(self):
        other = self.store.import_binary(self.project, "copy.exe", FILE_BYTES)["id"]
        reads = []

        class Session:
            async def request(self, action, address):
                reads.append((action, address))
                await asyncio.sleep(.02)
                return {"address": address, "pseudocode": "return 7;"}

        with patch.object(self.api.pool, "session", return_value=Session()):
            address = "0x0044"
            self.store.annotate(other, self.api.Annotation(address=address, comment="Only here"))
            a, b = await asyncio.gather(self.api.function_detail(self.bid, "0x44"),
                                        self.api.function_detail(other, address))
        self.assertEqual(reads, [("detail", "0x44")])
        self.assertIsNone(a["annotation"])
        self.assertEqual(b["annotation"]["comment"], "Only here")
        self.assertEqual(a["pseudocode"], b["pseudocode"])

    async def test_detail_reads_one_note_and_rechecks_after_slow_work(self):
        store, bid = self.store, self.bid
        key = "0x0000000000000aBC"
        note = self.api.Annotation(address=key, name="small", comment="one")
        store.annotate(bid, note)
        class Session:
            async def request(self, action, address):
                store.annotate(bid, note.model_copy(update={"comment": "updated\r\nλ"}))
                return {"address": address, "pseudocode": "return 0;"}
        with patch.object(self.api.pool, "session", return_value=Session()), \
                patch.object(store, "annotations", side_effect=AssertionError("loaded every note")):
            for address in ("0xabc", "0x0ABC"):
                result = await self.api.function_detail(bid, address)
                self.assertEqual(result["annotation"]["address"], key)
                self.assertEqual(result["annotation"]["comment"], "updated\r\nλ")
                self.assertNotIn("binary_id", result["annotation"])
            with store.db() as db:
                db.execute("INSERT INTO annotations VALUES(?,?,?,?,?)", (bid,"0xabc","other","second",1))
            self.assertIsNone((await self.api.function_detail(bid, key))["annotation"])
        self.assertEqual(len(store.annotations(bid)), 3)

    async def test_cached_views_reject_missing_or_replaced_artifact_and_keep_notes(self):
        base = f"/api/binaries/{self.bid}"
        path = self.store.path(self.bid)
        self.store.cache(self.digest, "functions", {"functions": [{"address": ADDRESS, "name": "total"}]})
        self.store.cache(self.digest, "callgraph:" + self.api.ANALYSIS_ENGINE, {"nodes": [], "edges": []})
        endpoints = ["/functions", "/callgraph", "/functions/" + ADDRESS, "/functions/" + ADDRESS + "?legacy=true"]
        for suffix in endpoints:
            self.assertEqual((await self.client.get(base + suffix)).status_code, 200, suffix)
        initial = path.stat()
        path.write_bytes(FILE_BYTES[:-1] + b"!")
        os.utime(path, ns=(initial.st_atime_ns, initial.st_mtime_ns))
        for operation in ("same size and mtime", "missing"):
            if operation == "missing":
                path.unlink()
            for suffix in endpoints:
                with self.subTest(operation=operation, path=suffix):
                    response = await self.client.get(base + suffix)
                    self.assertEqual(response.status_code, 409)
                    self.assertEqual(response.headers.get("X-RMX-Problem"), "artifact_changed")
                    self.assertNotIn(str(path), response.text)
                    self.assertNotIn("return price", response.text)
            before = self.store.annotations(self.bid)
            request = {"note": {"address": ADDRESS, "name": "wrong"}, "expected": before[0]}
            rejected = await self.client.put(base + "/annotations", json=request)
            self.assertEqual(rejected.status_code, 409)
            self.assertEqual(rejected.headers.get("X-RMX-Problem"), "artifact_changed")
            self.assertEqual(self.store.annotations(self.bid), before)
        path.write_bytes(FILE_BYTES)
        detail = (await self.client.get(base + "/functions/" + ADDRESS)).json()
        self.assertEqual(detail["pseudocode"], "return price + tax;")
        self.assertEqual(detail["annotation"]["comment"], "Сумма покупки")

    async def test_bytes_replaced_during_live_read_do_not_enter_cache(self):
        path = self.store.path(self.bid)
        class Session:
            async def request(self, action, address):
                path.write_bytes(FILE_BYTES[:-1] + b"!")
                return {"address": address, "pseudocode": "initial file only"}

        with patch.object(self.api.pool, "session", return_value=Session()):
            response = await self.client.get(f"/api/binaries/{self.bid}/functions/0x35")
            self.assertEqual(response.status_code, 409)
        self.assertIsNone(self.store.cached(self.digest, f"function:{self.api.FUNCTION_SCHEMA_VERSION}:0x35"))
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")

    async def test_callgraph_rechecks_the_saved_copy_after_a_long_read(self):
        path = self.store.path(self.bid)

        async def browse(*_):
            path.write_bytes(FILE_BYTES[:-1] + b"!")
            return {"nodes": [], "edges": []}

        with patch.object(self.api.engine, "browse", side_effect=browse):
            response = await self.client.get(f"/api/binaries/{self.bid}/callgraph")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.headers.get("X-RMX-Problem"), "artifact_changed")
        self.assertIsNone(self.store.cached(self.digest, "callgraph:" + self.api.ANALYSIS_ENGINE))

    async def test_stale_live_detail_never_fills_a_different_file(self):
        store, bid = self.store, self.bid
        other = store.import_binary(self.project, "other.exe", b"other example")
        class Session:
            async def request(self, action, address):
                with store.db() as db:
                    db.execute("UPDATE binaries SET sha256=? WHERE id=?", (other["sha256"],bid))
                return {"address": address, "pseudocode": "first build only"}
        with patch.object(self.api.pool, "session", return_value=Session()):
            response = await self.client.get(f"/api/binaries/{bid}/functions/0x35")
            self.assertEqual(response.status_code, 409)
        for digest in (other["sha256"], self.digest):
            self.assertIsNone(store.cached(digest, f"function:{self.api.FUNCTION_SCHEMA_VERSION}:0x35"))

    async def test_wrong_address_and_obsolete_type_cache_cannot_supply_detail(self):
        current = self.api.FUNCTION_SCHEMA_VERSION
        old = f"rmx-studio-v10:{self.api.health()['engine']}"
        self.store.cache(self.digest, f"function:{old}:0x53", {"address":"0x53","pseudocode":"old"})
        self.store.cache(self.digest, f"function:{current}:0x54", {"address":"0x55","pseudocode":"other"})

        class Session:
            async def request(self, action, address):
                return {"address": address, "pseudocode": "current"}

        with patch.object(self.api.pool, "session", return_value=Session()):
            texts = [(await self.api.function_detail(self.bid, key))["pseudocode"]
                     for key in ("0x53", "0x54")]
        self.assertEqual(texts, ["current", "current"])
        self.assertEqual(self.store.cached(self.digest, f"function:{old}:0x53")["pseudocode"], "old")

    async def test_current_index_is_marked_partial_and_old_engine_does_not_mix_views(self):
        path = f"/api/binaries/{self.bid}"
        active = self.api.health()["engine"]
        self.store.update_binary(self.bid, "ready", {"analysis_engine":active})
        for flag in (True, False):
            self.store.cache(self.digest, "functions", {"functions": [], "clipped":flag, "analysis_engine":active})
            current = (await self.client.get(path)).json()
            self.assertIs(current.get("clipped"), flag)
            self.assertNotIn("clipped", self.store.binary(self.bid))
        self.store.update_binary(self.bid, "ready", {"analysis_engine":"Ghidra previous"})
        self.assertIs((await self.client.get(path)).json().get("analysis_outdated"), True)
        for suffix in ("/functions", "/callgraph", "/functions/"+ADDRESS):
            self.assertEqual((await self.client.get(path+suffix)).status_code, 409, suffix)
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")

    async def test_previous_cache_is_read_without_overwrite(self):
        folder = self.store.root / "cache" / self.digest
        legacy = folder / "8365d2f50399c62ca5358cbd3e19643f11077cf42596de3e7f4dbdb0b5b847ec.json"
        previous = b'{"functions": []}'
        legacy.write_bytes(previous)
        self.assertEqual(self.store.cached(self.digest, "functions"), {"functions": []})
        self.store.cache(self.digest, "functions", {"functions": [{"address": ADDRESS}]})
        self.assertEqual(legacy.read_bytes(), previous)
        self.assertEqual(self.store.cached(self.digest, "functions")["functions"][0]["address"], ADDRESS)

    async def test_missing_index_cannot_report_an_empty_complete_build(self):
        path = f"/api/binaries/{self.bid}"
        alternate = [{"address": "0x88", "name": "file_symbol"}]
        for invalid in ([], {"functions": None}, {"functions": [None]}, {"clipped": False}):
            self.store.cache(self.digest, "functions", invalid)
            self.store.update_binary(self.bid, "ready", {"analysis_engine": self.api.health()["engine"],
                                                        "functions": alternate})
            state = (await self.client.get(path)).json()
            self.assertIs(state.get("clipped"), True)
            self.assertIs(state.get("analysis_missing"), True)
            self.assertEqual((await self.client.get(path + "/functions")).json(), [])
        self.store.update_binary(self.bid, "ready", {"functions": alternate})
        self.assertEqual((await self.client.get(path + "/functions")).json(), alternate)
        self.assertIs((await self.client.get(path)).json()["clipped"], True)
        self.assertNotIn("analysis_missing", (await self.client.get(path)).json())
        self.store.cache(self.digest, "functions", {"functions": [], "clipped": False})
        self.assertNotIn("analysis_missing", (await self.client.get(path)).json())
        self.assertEqual(self.store.annotations(self.bid)[0]["comment"], "Сумма покупки")

    async def test_missing_metadata_still_marks_foreign_or_partial_index(self):
        path = f"/api/binaries/{self.bid}"
        self.store.update_binary(self.bid, "ready", {})
        self.store.cache(self.digest, "functions", {"functions": [], "analysis_engine": "older engine"})
        state = (await self.client.get(path)).json()
        self.assertIs(state.get("analysis_outdated"), True)
        self.assertNotIn("analysis_missing", state)
        self.assertEqual((await self.client.get(path + "/functions")).status_code, 409)
        self.store.cache(self.digest, "functions", {"functions": [], "analysis_engine": self.api.health()["engine"]})
        state = (await self.client.get(path)).json()
        self.assertIs(state.get("clipped"), True)
        self.assertNotIn("analysis_outdated", state)
        self.assertNotIn("analysis_missing", state)
        self.store.cache(self.digest, "functions", ["damaged"])
        state = (await self.client.get(path)).json()
        self.assertIs(state.get("analysis_missing"), True)


if __name__ == "__main__":
    unittest.main()
