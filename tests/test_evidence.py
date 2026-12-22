# SPDX-License-Identifier: MIT
"""Offline Studio review storage, project isolation and evidence resolution."""
import asyncio
from contextlib import contextmanager
from copy import deepcopy
import os
import unittest
from unittest.mock import AsyncMock, patch

import test_public as fixture
from test_public import setUpModule

EMPTY = dict(revision=0, cards=[], tabs=[], pins=[], active=None)
REVIEW = "ab" * 16
ENGINE = "Ghidra 12.1.4"
SECOND = fixture.FILE_BYTES + b"-second"


class Evidence(unittest.IsolatedAsyncioTestCase):
    async def test_native_demangler_composition_distinguishes_analysis_without_editing_old_results(self):
        self.props.write_text("application.version=12.2\n",encoding="utf-8")
        root = self.props.parent.parent / "GPL/DemanglerGnu/os/mac_arm_64"
        root.mkdir(parents=True)
        ev = self.api.evidence
        with patch("sys.platform", "darwin"), patch("platform.machine", return_value="arm64"):
            self.assertEqual(ev.engine_id(), "Ghidra 12.2")
            modern = root / "demangler_gnu_v2_41"
            classic = root / "demangler_gnu_v2_24"
            modern.write_bytes(b"fixture A")
            modern.chmod(0o755)
            self.assertIn("incomplete",ev.engine_id())
            classic.write_bytes(b"fixture B")
            classic.chmod(0o755)
            first = ev.engine_id()
            self.assertTrue(first.startswith("Ghidra 12.2 + GNU 2.41,2.24 @"))
            self.assertEqual(first,ev.engine_id())
            classic.write_bytes(b"fixture C")
            self.assertNotEqual(first,ev.engine_id())
            self.assertLessEqual(len(ev.engine_id()),128)
            if os.name == "posix":
                classic.chmod(0o644)
                self.assertIn("incomplete",ev.engine_id())
        with patch("sys.platform","linux"):
            self.assertEqual(ev.engine_id(), "Ghidra 12.2")

    async def asyncSetUp(self):
        await fixture.Workspace.asyncSetUp(self)
        self.props = self.home / "Тест комплекта" / "Ghidra" / "application.properties"
        self.props.parent.mkdir(parents=True)
        self.props.write_text("application.version=12.1.4\n", encoding="utf-8")
        self.enterContext(patch.dict(os.environ, {"GHIDRA_INSTALL_DIR": str(self.props.parent.parent)}))
        self.second = self.store.import_binary(self.project, "sample.exe", SECOND)
        self.ids = [self.bid, self.second["id"]]
        self.hashes = [self.digest, self.second["sha256"]]
        for bid in self.ids:
            self.store.update_binary(bid, "ready", dict(format="PE", analysis_engine=ENGINE))
        self.base = f"/api/projects/{self.project}"
        self.url = self.base + "/reviews"

    def feedback(self, **changes):
        return dict(format="rmx-feedback-v1", id="cd" * 16, reviewId=REVIEW, revision=1,
                    hashes=self.hashes, decision="disputed", text="Требуется второй пример 📎") | changes

    def notebook(self):
        refs = [dict(sha256=digest, engine=ENGINE, rva=address, size=12, digest=None, state="indexed")
                for digest, address in zip(self.hashes, ("0x10", "0x24"))]
        review = dict(format="rmx-evidence-v1", id=REVIEW, revision=1, group="functions",
                      item="total", segment="", refs=refs, observation="Адреса отличаются",
                      interpretation="Проверить на одном входе · e\u0301", decision="unresolved",
                      example=dict(origin="user", input="2", a="4", b="4"))
        card = dict(review=review, files=list(self.ids), pane="ASM", scroll=[41, 72], zoom=16,
                    addresses=["0x1010", "0x2024"], feedback=[self.feedback()])
        return dict(revision=0, cards=[card], tabs=[REVIEW], active=REVIEW, pins=[REVIEW])

    def reopen(self):
        self.api.store = self.store = self.api.Store(self.store.root)

    async def read(self):
        result = await self.client.get(self.url)
        self.assertEqual(result.status_code, 200, result.text[:200])
        return result.json()

    async def commit(self, book):
        result = await self.client.put(self.url, json=book)
        self.assertEqual(result.status_code, 200, result.text[:200])
        self.assertEqual(result.json(), {"revision": book["revision"] + 1})
        return book | result.json()

    async def test_analysis_stamps_version_and_rechecks_live_file_and_engine(self):
        url = self.base + "/evidence/" + self.bid
        expected = dict(sha256=self.digest, engine=ENGINE, state="ok")
        self.store.update_binary(self.bid, "ready", {"format": "PE"})
        self.assertEqual((await self.client.get(url)).json(), dict(expected, engine="", state="unknown"))
        job = self.store.new_job(self.bid, "static")
        index = {"functions": [], "clipped": False}
        with patch.object(self.api.engine, "analyze", AsyncMock(return_value=({"format": "PE"}, index))):
            await self.api.analyze(self.bid, job["id"])
        self.assertEqual((await self.client.get(url)).json(), expected)
        with patch.object(self.api.engine, "is_loaded", return_value=True) as resident:
            response = await self.client.get(url)
            self.assertEqual(response.json(), dict(expected, loaded=True))
            self.assertEqual(response.headers["cache-control"], "no-store")
            resident.assert_called_once_with(self.digest)
        self.assertIs(self.api.binary(self.bid)["clipped"], False)
        self.assertEqual(self.store.cached(self.digest, "functions")["analysis_engine"], ENGINE)
        self.assertEqual((await self.client.get("/api/health")).json()["engine"], ENGINE)
        path = self.store.path(self.bid)
        moved = path.rename(self.home / "Перемещённый файл.bin")
        self.assertEqual((await self.client.get(url)).json(), dict(expected, state="missing"))
        for replacement in (b"x", b"x" * len(fixture.FILE_BYTES)):
            path.write_bytes(replacement)
            with patch.object(self.api.engine, "is_loaded", return_value=True) as resident:
                self.assertEqual((await self.client.get(url)).json(), dict(expected, state="stale"))
                resident.assert_not_called()
        moved.replace(path)
        self.assertEqual((await self.client.get(url)).json(), expected)
        self.store.update_binary(self.bid, "interrupted")
        self.assertEqual((await self.client.get(url)).json(), dict(expected, state="unknown"))
        self.store.update_binary(self.bid, "ready")
        self.props.write_text("application.version=13.0\n", encoding="utf-8")
        self.assertEqual((await self.client.get(url)).json(), dict(expected, state="stale"))
        self.props.unlink()
        self.assertNotEqual((await self.client.get(url)).json()["state"], "ok")

    async def test_legacy_library_upgrade_and_portable_formats_exclude_notebook(self):
        before = (await self.client.get(self.base + "/portable")).json()
        with self.store.db() as db:
            db.execute("DROP TABLE review_notebooks")  # simulate an existing pre-review library
        self.reopen()
        self.assertEqual(await self.read(), EMPTY)
        saved = await self.commit(self.notebook())
        self.reopen()
        self.assertEqual(await self.read(), saved)
        self.assertEqual((await self.client.get(self.base + "/portable")).json(), before)
        for legacy in ("true", "false"):
            response = await self.client.get(self.base + "/export?legacy=" + legacy)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(REVIEW, response.text)
        for version in ("v1", "v2"):
            restored = self.api.project_io.import_project(
                self.store, dict(before, format="rmx-portable-project-" + version))
            restored_url = f"/api/projects/{restored['id']}/reviews"
            self.assertEqual((await self.client.get(restored_url)).json(), EMPTY)
            note = self.store.annotations(restored["binaries"][0]["id"])[0]
            self.assertEqual(note["comment"], "Сумма покупки")
        self.assertEqual(await self.read(), saved)

    async def test_file_ids_do_not_cross_projects_or_follow_names(self):
        other = self.store.create_project("Чек ☕")["id"]
        duplicate = self.store.import_binary(other, "sample.exe", fixture.FILE_BYTES)
        self.assertEqual(self.digest, duplicate["sha256"])
        for pid, bid in ((self.project, duplicate["id"]), (other, self.bid), (self.project, "absent")):
            result = await self.client.get(f"/api/projects/{pid}/evidence/{bid}")
            self.assertEqual(result.status_code, 404)
            self.assertNotIn(self.digest, result.text)
        for files in ([duplicate["id"], self.ids[1]], self.ids[::-1], [self.bid, self.bid]):
            book = self.notebook()
            book["cards"][0]["files"] = files
            self.assertEqual((await self.client.put(self.url, json=book)).status_code, 422)
        for request in (self.client.get("/api/projects/absent/reviews"),
                        self.client.put("/api/projects/absent/reviews", json=EMPTY)):
            self.assertEqual((await request).status_code, 404)
        self.assertEqual(await self.read(), EMPTY)

    async def test_missing_record_preserves_notes_and_allows_content_matched_relink(self):
        book = await self.commit(self.notebook())
        old_id = self.ids[1]
        with self.store.db() as db:
            db.execute("DELETE FROM binaries WHERE id=?", (old_id,))
        self.reopen()
        self.assertEqual(await self.read(), book)
        card = book["cards"][0]
        card["review"].update(revision=2, interpretation="Запросить потерянную сборку")
        book = await self.commit(book)
        wrong = self.store.import_binary(self.project, "sample.exe", fixture.FILE_BYTES)
        card["files"][1] = wrong["id"]
        self.assertEqual((await self.client.put(self.url, json=book)).status_code, 422)
        self.assertEqual((await self.read())["cards"][0]["files"][1], old_id)
        match = self.store.import_binary(self.project, "Копия проекта.exe", SECOND)
        card["files"][1] = match["id"]
        book = await self.commit(book)
        self.reopen()
        self.assertEqual(await self.read(), book)
        # A file match does not imply that its new analysis is ready.
        result = await self.client.get(self.base + "/evidence/" + match["id"])
        self.assertEqual(result.json()["state"], "unknown")

    async def test_missing_record_allows_an_unresolved_fork_of_the_same_saved_pair_only(self):
        book = await self.commit(self.notebook())
        with self.store.db() as db:
            db.execute("DELETE FROM binaries WHERE id=?", (self.ids[1],))
        original = book["cards"][0]
        original["review"].update(revision=2, interpretation="Запросить архив")
        book = await self.commit(book)
        copy = deepcopy(original)
        key = "ef" * 16
        copy["review"].update(id=key, interpretation="Проверить резервную копию")
        copy["feedback"] = []
        book["cards"].append(copy)
        book["tabs"].append(key)
        book["active"] = key
        for change in (
            lambda c: c.update(files=[self.ids[0], "unknown"]),
            lambda c: c["review"]["refs"][1].update(rva="0x48"),
            lambda c: c["review"].update(item="unrelated"),
            lambda c: c["review"].update(decision="confirmed"),
            lambda c: c.update(manual=[False, True]),
            lambda c: c.update(feedback=[self.feedback(reviewId=key)]),
        ):
            candidate = deepcopy(book)
            change(candidate["cards"][1])
            self.assertEqual((await self.client.put(self.url, json=candidate)).status_code, 422)
        self.assertEqual((await self.read())["cards"], [original])
        saved = await self.commit(book)
        self.reopen()
        self.assertEqual(await self.read(), saved)

    async def test_competing_writers_retry_and_retain_both_corrections(self):
        saved = await self.commit(self.notebook())
        first, second = deepcopy(saved), deepcopy(saved)
        for draft, text in ((first, "Уточнение автора"), (second, "Ответ коллеги")):
            draft["cards"][0]["review"].update(revision=2, interpretation=text)
        responses = await asyncio.gather(*(self.client.put(self.url, json=b) for b in (first, second)))
        self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
        winner, loser = (first, second) if responses[0].status_code == 200 else (second, first)
        current = await self.read()
        self.assertEqual(current, dict(winner, revision=2))
        original = current["cards"][0]["feedback"][0]
        # Two copies of the same Reader response can be edited independently.
        correction = dict(original, text=loser["cards"][0]["review"]["interpretation"])
        current["cards"][0]["feedback"].append(correction)
        saved = await self.commit(current)
        self.reopen()
        self.assertEqual(await self.read(), saved)
        self.assertEqual((await self.client.put(self.url, json=current)).status_code, 409)
        self.assertEqual((await self.read())["cards"][0]["feedback"], [original, correction])

    async def test_simulated_interruption_between_sql_write_and_commit_rolls_back(self):
        saved = await self.commit(self.notebook())
        candidate = deepcopy(saved)
        candidate["cards"][0].update(zoom=24, pane="Map", scroll=[100, 0])
        real_db = self.store.db

        @contextmanager
        def interrupted():
            with real_db() as db:
                yield db
                row = db.execute("SELECT payload FROM review_notebooks WHERE project_id=?",
                                 (self.project,)).fetchone()
                self.assertIn('"zoom":24', row[0])
                raise InterruptedError("synthetic interruption before commit")

        with patch.object(self.store, "db", interrupted), self.assertRaises(InterruptedError):
            self.api.evidence.save(self.store, self.project, self.api.evidence.Notebook.model_validate(candidate))
        self.reopen()
        self.assertEqual(await self.read(), saved)
        retried = await self.commit(candidate)
        self.reopen()
        self.assertEqual(await self.read(), retried)

    async def test_malformed_and_duplicate_feedback_rejected_without_mutation(self):
        saved = await self.commit(self.notebook())
        for changes in ({"revision": 2}, {"revision": True}, {"reviewId": "10" * 16},
                        {"hashes": self.hashes[::-1]}, {"decision": "complete"},
                        {"text": " "}, {"text": "x" * 4001}, {"private": "never reflect"}, {}):
            with self.subTest(fields=list(changes)):
                draft = deepcopy(saved)
                draft["cards"][0]["feedback"].append(self.feedback(**changes))
                response = await self.client.put(self.url, json=draft)
                self.assertEqual(response.status_code, 422)
                self.assertNotIn("never reflect", response.text)
        self.assertEqual(await self.read(), saved)

    async def test_revision_and_immutable_evidence_cannot_be_rewritten(self):
        saved = await self.commit(self.notebook())
        for change in (dict(interpretation="Changed without revision"), dict(revision=2, item="other"),
                       dict(revision=2, segment="other"), dict(revision=2, group="sections")):
            draft = deepcopy(saved)
            draft["cards"][0]["review"].update(change)
            self.assertEqual((await self.client.put(self.url, json=draft)).status_code, 422)
        draft = deepcopy(saved)
        draft["cards"][0]["review"]["revision"] = 2
        draft["cards"][0]["review"]["refs"][0]["rva"] = "0x11"
        for candidate in (draft, dict(EMPTY, revision=1), dict(saved, pins=["01" * 16]),
                          dict(saved, tabs=[]), dict(saved, cards=saved["cards"] * 2),
                          dict(saved, cards=[dict(saved["cards"][0], feedback=[])])):
            self.assertEqual((await self.client.put(self.url, json=candidate)).status_code, 422)
        self.assertEqual(await self.read(), saved)

    async def test_exact_view_citations_survive_restart_and_require_a_new_revision(self):
        draft = self.notebook()
        anchors = [dict(pane="Source", line=7, instruction=None, view="e1" * 32),
                   dict(pane="ASM", line=12, instruction="0xffffffffffffffff", view="a2" * 32)]
        draft["cards"][0].update(manual=[True, False], lines=[7, 11], anchors=anchors)
        saved = await self.commit(draft)
        self.reopen()
        self.assertEqual(await self.read(), saved)
        # Navigation alone does not invalidate a Reader response.
        saved["cards"][0]["lines"] = [10, 0]
        saved = await self.commit(saved)
        for change in (dict(manual=[False, False]), dict(anchors=[None, None]),
                       dict(anchors=[dict(anchors[0], line=9), anchors[1]])):
            attempt = deepcopy(saved)
            attempt["cards"][0].update(change)
            self.assertEqual((await self.client.put(self.url, json=attempt)).status_code, 422)
        self.assertEqual(await self.read(), saved)
        saved["cards"][0]["anchors"][1] = None
        saved["cards"][0]["review"]["revision"] = 2
        saved = await self.commit(saved)
        self.reopen()
        self.assertEqual(await self.read(), saved)
        self.assertEqual(saved["cards"][0]["feedback"], [self.feedback()])
        self.assertNotIn(anchors[0]["view"], (await self.client.get(self.base + "/portable")).text)

    async def test_invalid_anchor_or_manual_selection_never_overwrites_a_notebook(self):
        source = dict(pane="Source", line=7, instruction=None, view="e1" * 32)
        listing = dict(pane="ASM", line=12, instruction="0x1018", view="a2" * 32)
        for bad in (dict(source, pane="Info"), dict(source, instruction="0x1"),
                    dict(source, line=0), dict(source, line=True), dict(source, line=100001),
                    dict(source, view="f" * 63), dict(source, text="private"),
                    dict(listing, line=4097), dict(listing, instruction=None),
                    dict(listing, instruction="0x10000000000000000")):
            draft = self.notebook()
            draft["cards"][0]["anchors"] = [bad, None]
            self.assertEqual((await self.client.put(self.url, json=draft)).status_code, 422)
        for change in (dict(manual=[1, 0]), dict(manual=[True]), dict(lines=[True, 10]),
                       dict(anchors=[source]), dict(anchors=[listing, source, None])):
            draft = self.notebook()
            draft["cards"][0].update(change)
            self.assertEqual((await self.client.put(self.url, json=draft)).status_code, 422)
        for change in (dict(manual=[True, False]), dict(lines=[7, 0]), dict(anchors=[source, None])):
            draft = self.notebook()
            draft["cards"][0].update(change)
            draft["cards"][0]["review"]["refs"][0]["state"] = "ambiguous"
            self.assertEqual((await self.client.put(self.url, json=draft)).status_code, 422)
        self.assertEqual(await self.read(), EMPTY)

    async def test_concurrent_views_load_each_side_only_once(self):
        opened = []

        async def reader(op, timeout, **params):
            await asyncio.sleep(0)
            if op == "load":
                opened.append(params["digest"])
                return [{}, {}]
            return {"selected": opened[-1]}

        engine = self.api.engine
        with patch.object(engine, "_start"), patch.object(engine, "_request", side_effect=reader):
            views = await asyncio.gather(*(self.api.DocumentSession(bid).request("detail", address="0x10")
                                           for bid in self.ids))
        self.assertEqual([v["selected"] for v in views], self.hashes)
        self.assertEqual(len(opened), 2)

    async def test_quit_releases_pending_view_without_waiting_for_worker_cleanup(self):
        api = self.api
        started, cancelled, finish = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def pending(*args, **kwargs):
            started.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()
                await finish.wait()

        with patch.object(api.pool, "session", return_value=AsyncMock(request=AsyncMock(side_effect=pending))), \
                patch.object(api.app.state, "request_shutdown", lambda: None, create=True):
            view = asyncio.create_task(self.client.get(f"/api/binaries/{self.bid}/functions/0x10"))
            try:
                await asyncio.wait_for(started.wait(), 1)
                self.assertEqual((await self.client.post("/api/shutdown")).status_code, 200)
                await asyncio.wait_for(cancelled.wait(), 1)
                self.assertEqual((await asyncio.wait_for(view, 1)).status_code, 204)
            finally:
                finish.set()
                view.cancel()
                await asyncio.gather(view, return_exceptions=True)
