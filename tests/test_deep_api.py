# SPDX-License-Identifier: MIT
"""End-to-end local REST and worker scheduling with deterministic, inert PE metadata."""
import asyncio
import hashlib
import importlib
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

import httpx
from isolated_service import stage
from test_deep_catalog import declaration
from test_deep_graph import edge
from test_deep_facts import Body, number, p
from test_deep_store import function, response

PACKAGE = "_deep_studio_local"
EDITOR = declaration("editor.dll", "save", supplier="paint.dll", symbol="paint")
LIB = declaration("paint.dll", "paint")
DEFAULT = (("Editor/bin/editor.dll", EDITOR), ("Editor/bin/paint.dll", LIB))


def setUpModule():
    workspace = Path(unittest.enterModuleContext(TemporaryDirectory()))
    stage(workspace)
    (workspace/"reversemaxxing").rename(workspace/PACKAGE)
    sys.path.insert(0, str(workspace))
    unittest.addModuleCleanup(sys.path.remove, str(workspace))


def unload():
    for name in list(sys.modules):
        if name == PACKAGE or name.startswith(PACKAGE + "."):
            del sys.modules[name]


class LocalEngine:
    """Synthetic function, call and body pages. Only the scheduler is real."""

    def __init__(self):
        self.calls = []
        self.memory = []
        self.started = asyncio.Event()
        self.block = self.fail = None
        self.cancelled = 0

    async def deep(self, path, digest, action, **kwargs):
        data = path.read_bytes()
        assert hashlib.sha256(data).hexdigest() == digest
        caller = data == EDITOR
        name = "save" if caller else "paint"
        self.calls.append((name, action))
        self.memory.append(kwargs.get("compact", False))
        if self.block == self.calls[-1]:
            self.started.set()
            try:
                await asyncio.Future()
            except asyncio.CancelledError:
                self.cancelled += 1
                raise
        if self.fail == self.calls[-1]:
            raise TimeoutError()
        if action == "open":
            return response(loaded=True)
        if action == "functions":
            return response([function(256, name), function(257, name + "_details")])
        if action == "edges":
            items = [edge(256, 257)]
            if caller:
                items.append(edge(257, kind="import", symbol="paint", library="paint.dll"))
            return response(items)
        if action == "bodies":
            return response([dict(status="ok", rva=r, pseudocode="/* sample */", name=name,
                                  instructions=[], parameters=[], line_map=[], calls=[]) for r in kwargs["rvas"]])
        raise AssertionError(action)

    async def deep_close(self):
        pass


class API(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        asyncio.get_running_loop().slow_callback_duration = 3
        self.home = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, dict(
            HOME=str(self.home), RMX_USER_HOME=str(self.home), RMX_DATA_DIR=str(self.home/"library"),
            RMX_TOKEN="local-test")))
        self.addCleanup(unload)
        self.api = importlib.import_module(PACKAGE + ".app")
        self.addAsyncCleanup(self.api.deep.close)
        self.addAsyncCleanup(self.api.guide.close)
        intake = importlib.import_module(PACKAGE + ".deep_inputs")
        self.check_disk = intake.space
        self.enterContext(patch.object(intake, "space", return_value=20 << 30))
        self.backend = LocalEngine()
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.api.app), trust_env=False, base_url="http://local.test/api/deep",
            headers={"Authorization": "Bearer local-test"}))

    def runner(self):
        runner = self.api.deep.local()
        runner.backend = self.backend
        return runner

    async def call(self, path="", *, code=200, method="GET", **kwargs):
        result = await self.client.request(method, str(self.client.base_url).rstrip("/") + path, **kwargs)
        self.assertEqual(result.status_code, code, result.text[:500])
        return result.json()

    async def post(self, path, **kwargs):
        return await self.call(path, method="POST", **kwargs)

    async def submit(self, files=DEFAULT, base=None, **extra):
        self.runner()
        selection = dict(name="Local drawing board", files=[dict(path=k, size=len(b)) for k, b in files],
                         base=base, **extra)
        pid = "/" + (await self.post("", json=selection))["id"]
        for idx, (_, content) in enumerate(files):
            if content:
                uploaded = await self.post(pid + f"/chunks/{idx}?offset=0", content=content)
                self.assertTrue(uploaded["done"])
        await self.post(pid + "/start")
        return pid

    async def finish(self, pid, status="complete"):
        await asyncio.wait_for(asyncio.shield(self.runner().worker), 5)
        state = await self.call(pid)
        self.assertEqual(state["status"], status, state)
        return state

    async def test_value_preview_and_inventory_use_the_local_index(self):
        first = await self.submit()
        await self.finish(first)
        second = await self.submit((("Other/paint.dll", LIB),))
        await self.finish(second)
        module = (await self.call(first + "/modules"))["items"][0]["id"]
        body = Body((32, False), (32, False))
        value = body.op("INT_ADD", 32, p(0), number(7))
        with self.api.deep.local().store.db(True) as db:
            db.execute("""UPDATE bodies SET payload=? WHERE fid=(SELECT fid FROM functions
                WHERE mid=? AND rva=?)""", (zlib.compress(json.dumps(body).encode()), module, "0x1000"))
        request = dict(module=module, rva="0x1000", operation=value["source"], inputs={"0": "35"})
        await self.post(first + "/value-preview", json=request, headers={"Authorization": ""}, code=401)
        result = await self.post(first + "/value-preview", json=request)
        self.assertEqual(result["value"]["decimal"], "42")
        await self.post(first + "/value-preview", json=dict(request, inputs={"0": "4294967296"}), code=422)
        page = await self.call(first + "/compare-inventory", params=dict(other=second[1:], limit=1))
        self.assertEqual(page["side"], "before")
        self.assertTrue(page["catalogs_ready"])
        await self.call(first + "/compare-inventory", params=dict(other=first[1:]), code=422)
        await self.call(first + "/performance", headers={"Authorization": ""}, code=401)
        initial = await self.call(first + "/performance")
        self.assertIsNone(initial["current"]["cpu_percent"])
        self.assertGreater(initial["current"]["index_bytes"], 0)
        self.assertGreater(initial["current"]["recorded_jobs"], 0)
        self.assertEqual(len((await self.call(first + "/performance"))["history"]), 2)

    async def test_capacity_is_authenticated_read_only_and_includes_the_creation_guard(self):
        intake = importlib.import_module(PACKAGE + ".deep_inputs")
        home = self.home / "library"
        home.mkdir(exist_ok=True)
        folder = home / "deep-v1"
        await self.call("/capacity", headers={"Authorization": ""}, code=401)
        current = await self.call("/capacity")
        self.assertTrue(current["free"].isdecimal())
        self.assertIsNone(self.api.deep._runner)
        self.assertFalse(folder.exists())
        folder.mkdir()
        reserve, overhead = 8 << 30, 16 << 20
        required = reserve + overhead + 2 * 4096
        files = [{"path": "image", "size": 12000}, {"path": "empty", "size": 0}]
        with patch.object(intake.shutil, "disk_usage") as usage, patch.object(intake, "space", self.check_disk):
            usage.return_value.free = required - 1
            self.assertEqual(await self.call("/capacity"), dict(
                free=str(required - 1), reserve=reserve, overhead=overhead, probe=4096, copies=3))
            usage.assert_called_once_with(folder)
            self.assertFalse(list(folder.iterdir()))
            await self.post("", json=dict(name="Small", files=files), code=503)
            usage.return_value.free = required
            receipt = await self.post("", json=dict(name="Small", files=files))
            self.assertEqual((receipt["free"], receipt["estimate"]), (required, 48000))
            usage.side_effect = OSError("private/path")
            error = await self.call("/capacity", code=503)
            self.assertNotIn("private/path", str(error))

    async def test_heap_profile_is_pinned_on_creation_and_inherited_only_for_a_compatible_base(self):
        first = await self.submit(memory="compact")
        state = await self.finish(first)
        self.assertEqual((state["memory"], state["heap_mib"]), ("compact", 900))
        self.assertTrue(self.backend.memory and all(self.backend.memory))
        old = (await self.call(first + "/modules"))["items"][0]["id"]
        await self.api.deep.close()
        self.backend.memory.clear()
        same = await self.submit(base=first[1:])
        self.assertEqual((await self.finish(same))["reused"], 2)
        self.assertEqual(self.backend.memory, [])
        changed = await self.submit(base=first[1:], memory="standard")
        result = await self.finish(changed)
        self.assertEqual((result["memory"], result["heap_mib"], result["reused"]), ("standard", 1800, 0))
        self.assertTrue(self.backend.memory and not any(self.backend.memory))
        modules = (await self.call(changed + "/modules"))["items"]
        self.assertNotIn(old, [x["id"] for x in modules])
        self.assertEqual((await self.call(first))["memory"], "compact")

    async def test_verified_rebuild_uses_stored_images_in_a_separate_profile(self):
        first = await self.submit(memory="compact")
        before = await self.finish(first)
        old = (await self.call(first + "/modules"))["items"]
        self.assertTrue(before["compatible"])
        params = {"expected": before["profile"], "memory": "standard"}
        await self.post(first + "/revision", json={**params, "expected": "stale"}, code=409)
        await self.post(first + "/revision", json={**params, "memory": "compact"}, code=422)
        await self.post(first + "/revision", json={**params, "path": "forbidden"}, code=422)
        opened = await self.post(first + "/revision", json=params)
        self.assertEqual(opened["profile"], before["profiles"]["standard"])
        next_pid = "/" + opened["id"]
        self.assertNotEqual(first, next_pid)
        self.assertEqual((opened["base"], opened["created"], opened["modules"]), (first[1:], True, 2))
        self.assertEqual((await self.call())["active"], first[1:])
        after = await self.call(next_pid)
        self.assertEqual((after["memory"], after["loaded"], after["status"]), ("standard", 0, "paused"))
        self.assertTrue(after["resumable"])
        self.assertEqual((await self.call(first + "/files"))["items"], (await self.call(next_pid + "/files"))["items"])
        self.assertEqual((await self.post(first + "/revision", json=params)), dict(opened, created=False))
        await self.post(next_pid + "/resume")
        self.assertEqual((await self.finish(next_pid))["successful"], before["successful"])
        self.assertEqual((await self.call(first))["profile"], before["profile"])
        self.assertEqual((await self.call(first + "/modules"))["items"], old)
        self.assertEqual(len((await self.call())["projects"]), 2)

    async def test_rebuild_rechecks_the_actual_content_before_writing_any_new_project(self):
        source = await self.submit(memory="standard")
        state = await self.finish(source)
        copy = self.runner().store.blobs / hashlib.sha256(EDITOR).hexdigest()
        copy.write_bytes(EDITOR[:-1] + bytes([EDITOR[-1] ^ 1]))
        rejected = await self.post(source + "/revision", json={"expected": state["profile"], "memory": "compact"}, code=422)
        self.assertIn("stored image changed", rejected["detail"])
        self.assertEqual(len((await self.call())["projects"]), 1)

    async def test_declaration_index_is_explicit_resumable_and_scoped_to_the_source(self):
        original = self.backend.deep

        async def describe(path, digest, action, **kwargs):
            answer = await original(path, digest, action, **kwargs)
            if action == "bodies":
                for item in answer["items"]:
                    item.update(address=hex(0x400000+int(item["rva"],16)), type_info={
                        "partial":False, "types":[dict(kind="scalar", size=4, name="Pixel", signed=False)],
                        "variables":[dict(role="return", name="", ref=0, source="inferred")]})
            return answer

        self.backend.deep = describe
        pid = await self.submit()
        before = await self.finish(pid)
        jobs = await self.call(pid + "/jobs")
        report = await self.call(pid + "/report")
        calls = list(self.backend.calls)
        path = pid + "/declarations"
        initial = await self.call(path)
        self.assertEqual((initial["progress"]["available"], initial["progress"]["indexed"]), (4,0))
        self.assertEqual(initial["items"], [])
        disabled = await self.post(path, json=dict(enabled=False))
        self.assertEqual(disabled["status"], "disabled")
        first = await self.post(path, json=dict(limit=1))
        self.assertEqual((first["progress"]["indexed"], first["progress"]["remaining"]), (1,3))
        await self.api.deep.close()
        self.assertEqual((await self.call(path))["progress"], first["progress"])
        for _ in range(3):
            next_step = await self.post(path, json=dict(limit=1))
        self.assertEqual(next_step["status"], "caught-up")
        self.assertTrue(next_step["progress"]["complete"])
        self.assertEqual((await self.post(path,json={}))["written"],0)
        response = await self.client.get(str(self.client.base_url).rstrip("/")+path,
                                         params=dict(kind="types", q="Pixel", limit=1))
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["cache-control"])
        page = response.json()
        self.assertIsNotNone(page["next"])
        type_key = page["items"][0]["type_key"]
        second = await self.call(path, params=dict(kind="types",q="Pixel",limit=1,cursor=page["next"]))
        self.assertNotEqual(type_key, second["items"][0]["type_key"])
        self.assertEqual(page["snapshot"], second["snapshot"])
        matches = await self.call(path, params=dict(kind="uses",type_key=type_key))
        self.assertEqual([r["role"] for r in matches["items"]], ["return","return"])
        self.assertEqual({r["ref"]["module"] for r in matches["items"]},
                         {page["items"][0]["ref"]["module"]})
        self.assertNotIn("/* sample */", str(matches))
        self.assertEqual(len((await self.call(path,params=dict(kind="functions",q="save")))["items"]),2)
        self.assertEqual(await self.call(pid),before)
        self.assertEqual(await self.call(pid + "/report"),report)
        self.assertEqual(await self.call(pid + "/jobs"),jobs)
        self.assertEqual(calls,self.backend.calls)
        self.assertEqual((await self.call(path,params=dict(enabled="false")))["items"],[])

    async def test_declarations_reject_bad_filters_and_unrelated_modules(self):
        pid = await self.submit()
        await self.finish(pid)
        path = pid + "/declarations"
        for data in (dict(limit=65),dict(limit=0),dict(limit=True),dict(enabled="yes"),dict(extra="x")):
            await self.post(path, json=data, code=422)
        for params in (dict(limit=101),dict(kind="source"),dict(q="a"*129),dict(type_key="abc")):
            await self.call(path,params=params,code=422)
        await self.call(path,params=dict(module="a"*64),code=404)
        await self.post(path,json=dict(module="a"*64),code=404)
        self.assertEqual((await self.call(path))["progress"]["indexed"],0)
        for invalid in ["--memory", "medium", 900, ["compact"], None]:
            await self.post("", json=dict(name="Demo", files=[dict(path="a", size=3)], memory=invalid), code=422)

    async def test_class_evidence_requires_project_and_snapshot(self):
        pid = await self.submit()
        await self.finish(pid)
        left, right = [f["id"] for f in (await self.call(pid + "/modules"))["items"]]
        url = pid + "/classes"
        result = await self.call(url, params=dict(module=left))
        self.assertEqual(result["items"], [])
        self.assertEqual(result["status"], "unavailable")
        self.assertIn("unsupported-image", result["reasons"])
        self.assertTrue(result["partial"])
        self.assertNotIn("classes", result)
        await self.call(url, params=dict(module="1"*64), code=404)
        await self.call(url, params=dict(module=left, limit=201), code=422)
        await self.call(url, params=dict(module=left), headers={"Authorization": ""}, code=401)
        source = importlib.import_module(PACKAGE + ".deep_engine_cpp")
        rows = [{"name": "Base", "rtti": {"rva": "0x20"}},
                {"name": "Round", "rtti": {"rva": "0x30"}}, {"name": "Plain", "rtti": None}]
        async def checked(store, project, module):
            return dict(result, module=module, classes=rows)
        with patch.object(source, "classes", checked):
            first = await self.call(url, params=dict(module=left, limit=1))
            self.assertEqual(first["items"], rows[:1])
            rest = await self.call(url, params=dict(module=left, cursor=first["next"]))
            self.assertEqual(rest["items"], rows[1:])
            self.assertIsNone(rest["next"])
            await self.call(url, params=dict(module=right, cursor=first["next"]), code=422)
            await self.call(url, params=dict(module=left, rtti="0x30", cursor=first["next"]), code=422)
            self.assertEqual((await self.call(url, params=dict(module=left, rtti="0x0030")))["items"], rows[1:2])
            self.assertEqual((await self.call(url, params=dict(module=left, rtti="0x40")))["items"], [])
            rows[0]["name"] = "Corrected"
            await self.call(url, params=dict(module=left, cursor=first["next"]), code=422)

    async def test_lazy_authenticated_and_bounded(self):
        self.assertIsNone(self.api.deep._runner)
        self.assertIsNone((await self.call("/recent"))["active"])
        self.assertIsNone(self.api.deep._runner)
        await self.call(headers={"Authorization": ""}, code=401)
        self.assertIsNone(self.api.deep._runner)
        self.assertEqual((await self.call())["projects"], [])
        await self.post("", json={"name": "test", "files": [dict(path="x", size=4)], "unused": True}, code=422)
        await self.post("", content=b"{}", code=422)
        pid = "/" + (await self.post("", json=dict(name="project", files=[dict(path="art", size=100)])))["id"]
        await self.post(pid + "/chunks/0?offset=0", content=b"x", headers={"Content-Length": "4194305"}, code=413)
        await self.post(pid + "/start", code=422)
        await self.call(pid + "/files?limit=201", code=422)
        await self.call(pid + "/functions?start=0", code=422)
        await self.call(pid + "/api-calls?limit=61", code=422)
        await self.call(pid + "/api-calls", params=dict(q="i"*257), code=422)
        self.assertTrue((await self.call(pid + "/api-calls"))["partial"])
        await self.call("/" + "1" * 32, code=404)
        self.assertEqual(self.backend.calls, [])

    async def test_reactivation_keeps_independent_locations_for_two_projects_with_a_shared_module(self):
        first = await self.submit()
        await self.finish(first)
        changed = declaration("paint.dll", "paint", tag=2)
        second = await self.submit((DEFAULT[0], (DEFAULT[1][0], changed)), first[1:])
        await self.finish(second)
        a, a_library = (await self.call(first + "/modules"))["items"]
        b, b_library = (await self.call(second + "/modules"))["items"]
        self.assertEqual(a["id"], b["id"])
        self.assertNotEqual(a_library["id"], b_library["id"])
        left = dict(module=a["id"], rva="0x1010")
        right = dict(module=b_library["id"], rva="0x1010")
        for project, point in ((first,left),(second,right)):
            result = (await self.post(project + "/select", json=point))["function"]
            self.assertEqual({key:result[key] for key in point}, point)
        self.assertEqual(await self.post(first + "/activate"), {"active":first[1:]})
        await self.api.deep.close()
        self.assertEqual((await self.call("/recent"))["active"]["selection"], left)
        self.assertEqual((await self.call(first))["selection"], left)
        self.assertEqual((await self.call(second))["selection"], right)
        folder = dict(module=a_library["id"], rva=None)
        self.assertEqual(await self.post(first + "/select",json=folder), {"selection":folder})
        await self.post(second + "/activate")
        await self.api.deep.close()
        self.assertEqual((await self.call("/recent"))["active"]["selection"], right)
        self.assertEqual((await self.call(first))["selection"], folder)

    async def test_save_reload_verify_and_changed_module(self):
        pid = await self.submit()
        summary = await self.finish(pid)
        self.assertEqual((summary["links"], summary["successful"], summary["known"]), (3, 4, 4))
        first, second = (await self.call(pid + "/modules"))["items"]
        ref = dict(module=first["id"], rva="0x1010")
        detail = await self.post(pid + "/select", json=ref)
        self.assertEqual(detail["outgoing"][0]["target"]["module"], second["id"])
        self.assertIn("facts", detail["body"])
        self.assertEqual((await self.call(pid + "/function", params=dict(ref, refine="false")))["function"]["name"],
                         "save_details")
        data = dict(ref, text="private memo", group="private group", revision=0)
        self.assertEqual((await self.post(pid + "/note", json=data))["revision"], 1)
        await self.post(pid + "/note", json=data, code=409)
        report = await self.call(pid + "/report")
        for value in ("private memo", "private group", "Local drawing board", "paint.dll", "/* sample */"):
            self.assertNotIn(value, json.dumps(report))
        self.assertTrue((await self.post(pid + "/verify", json=report))["matches"])
        await self.api.deep.close()
        recent = (await self.call("/recent"))["active"]
        self.assertEqual(recent["id"], pid[1:])
        self.assertEqual(recent["selection"], ref)
        self.assertEqual(recent["name"], "Local drawing board")
        self.assertNotIn("private memo", json.dumps(recent))
        self.assertEqual((await self.call(pid))["selection"], ref)
        self.assertEqual((await self.call(pid + "/function", params=ref))["note"]["text"], data["text"])
        changed = declaration("paint.dll", "paint", tag=2)
        next_pid = await self.submit((DEFAULT[0], (DEFAULT[1][0], changed)), pid[1:])
        self.assertEqual((await self.finish(next_pid))["reused"], 1)
        self.assertEqual(self.backend.calls.count(("save", "open")), 1)
        self.assertTrue((await self.call(next_pid + "/function", params=ref))["note"]["inherited"])
        self.assertFalse((await self.post(next_pid + "/verify", json=report))["matches"])
        comparison = await self.call(pid + "/compare", params=dict(ref, other=next_pid[1:]))
        self.assertEqual(comparison["status"], "review")
        pair = {"current": pid[1:], "other": next_pid[1:], "support": None}
        self.assertEqual(comparison["projects"], pair)
        page = await self.call(pid + "/compare", params=dict(other=next_pid[1:], limit=1))
        self.assertEqual(page["items"][0]["status"], "stable")
        self.assertEqual(page["projects"], pair)
        reverse = await self.call(next_pid + "/compare", params=dict(ref, other=pid[1:]))
        self.assertEqual(reverse["projects"], {"current": next_pid[1:], "other": pid[1:], "support": None})
        self.assertEqual((await self.post(pid + "/activate"))["active"], pid[1:])

    async def test_disk_reserve_at_grouping_reports_reason_and_keeps_commits(self):
        # Exercise the real reserve policy with one byte too little. Only the
        # in-memory usage report is synthetic. The worker still owns the job.
        intake = importlib.import_module(PACKAGE + ".deep_inputs")
        groups = importlib.import_module(PACKAGE + ".deep_groups")
        build = groups.build
        def short_by_one(folder, needed):
            with patch.object(intake.shutil, "disk_usage") as usage:
                usage.return_value.free = intake.RESERVE + needed - 1
                return self.check_disk(folder, needed)
        def shortage(*args):
            with patch.object(intake, "space", short_by_one):
                return build(*args)
        with patch.object(groups, "build", shortage):
            pid = await self.submit()
            paused = await self.finish(pid, "paused")
        self.assertEqual(paused["phase"], "groups")
        self.assertIn("8 GiB", paused["reason"])
        self.assertFalse(paused["grouped"])
        self.assertGreater(paused["known"], 0)
        self.assertGreater(paused["successful"], 0)
        self.assertEqual(paused["errors"], 0)
        await self.post(pid + "/resume")
        finished = await self.finish(pid)
        self.assertTrue(finished["grouped"])
        self.assertEqual(finished["known"], paused["known"])
        self.assertEqual(finished["successful"], paused["known"])

    async def test_export_layout_is_local_bound_and_does_not_change_selection(self):
        pid = await self.submit()
        await self.finish(pid)
        before = await self.call(pid)
        module = (await self.call(pid + "/modules"))["items"][0]["id"]
        url = pid + "/export-layout"
        record = await self.call(url, params=dict(module=module))
        raw = await self.call(pid + "/catalog", params=dict(module=module, kind="exports"))
        self.assertEqual(record["project"], pid[1:])
        self.assertEqual(record["module"], module)
        self.assertEqual(record["catalog_snapshot"], raw["metadata"]["snapshot"])
        self.assertEqual(record["digest"], raw["metadata"]["digest"])
        self.assertEqual(record["indexed"], raw["metadata"]["indexed"])
        self.assertEqual(record["window"]["count"], raw["total"])
        await self.call(url, params=dict(module="f"*64), code=404)
        await self.call(url, params=dict(module=module), headers={"Authorization": ""}, code=401)
        for patch in (dict(region="e"*64), dict(cursor="!"), dict(limit=0), dict(limit=61), dict(start=2)):
            await self.call(url, params=dict(module=module, **patch), code=422)
        after = await self.call(pid)
        self.assertEqual(after["selection"], before["selection"])
        self.assertEqual(after["revision"], before["revision"])

    async def test_action_search_accepts_only_bounded_words_and_reports_limited_coverage(self):
        pid = await self.submit()
        await self.finish(pid)
        path = pid + "/action-calls"
        query = dict(groups=[["draw","paint"],["window"]],module=None,cursor=None,limit=24)
        reply = await self.post(path,json=query)
        self.assertTrue(reply["partial"] and reply["selection_only"])
        self.assertEqual((reply["project"],reply["groups"],reply["total"]), (pid[1:],query["groups"],0))
        self.assertEqual(reply["status"],"unavailable")
        await self.post(path,json=dict(query,module="f"*64),code=404)
        for groups in ([],[[]],[["a"]],[["paint%"]],[["file path"]],[["UPPER"]],[["дай"]],
                       [["window","window"]],[["word"]]*4,[["paint"]*5],[["abc"*9]],["width"]):
            await self.post(path,json=dict(query,groups=groups),code=422)
        for changes in (dict(limit=True),dict(limit=0),dict(limit=25),dict(cursor="!"),dict(q="extra")):
            await self.post(path,json=dict(query,**changes),code=422)

    async def test_static_call_context_refuses_unknown_sites_and_unsupported_frames(self):
        pid = await self.submit()
        await self.finish(pid)
        mid = (await self.call(pid + "/modules"))["items"][0]["id"]
        path = pid + "/call-context"
        request = dict(module=mid, symbol="paint", anchors=["prepare", "finish"])
        reply = await self.post(path, json=request)
        self.assertEqual(reply["project"], pid[1:])
        self.assertEqual(reply["result"]["status"], "unknown")
        self.assertEqual(reply["result"]["reason"], "unsupported-image")
        self.assertIsNone(reply["result"]["role"])
        self.assertIsNone(reply["global_unique"])
        self.assertTrue(reply["partial"])
        for changes in (dict(anchors=[]),dict(anchors=["prepare"]),dict(anchors=["paint","finish"]),
                        dict(anchors=["one"]*7),dict(anchors=["a","a"]),dict(symbol=" "),
                        dict(role="verified"),dict(selection={"owner":"0x10","site":"0x13"})):
            await self.post(path, json=dict(request, **changes), code=422)
        await self.post(path, json=dict(request,module="f"*64), code=404)

    async def test_saved_call_checks_never_trust_client_answers_or_another_project(self):
        pid = await self.submit()
        await self.finish(pid)
        mid = (await self.call(pid + "/modules"))["items"][0]["id"]
        path = pid + "/call-checks"
        self.assertEqual(await self.call(path), {"items": [], "next": None})
        request = dict(module=mid, symbol="paint", anchors=["prepare", "finish"],
                       selection=dict(owner="0x600", site="0x600", thunk="0x650"))
        invalid = dict(query=request,expected="f"*64)
        await self.post(path,json={**invalid,"result":{"status":"supported"}},code=422)
        await self.post(path,json=invalid,code=409)
        await self.post(path,json={**invalid,"query":dict(request,selection=None)},code=422)
        await self.call(path + "/" + "e"*64,code=404)
        self.assertEqual(await self.call(path), {"items": [], "next": None})
        report = await self.call(pid + "/report")
        self.assertEqual(report["call_checks"],[])
        self.assertFalse(report["call_checks_clipped"])

    async def test_operation_observations_preserve_body_and_have_a_local_boundary(self):
        pid = await self.submit()
        await self.finish(pid)
        left = (await self.call(pid + "/modules"))["items"][0]
        ref = dict(module=left["id"], rva="0x1000")
        basic = await self.call(pid + "/function", params=dict(ref, refine=False))
        detailed = await self.call(pid + "/function", params=ref)
        self.assertFalse(basic["body"]["observations"]["enabled"])
        obs = detailed["body"]["observations"]
        self.assertTrue(obs["enabled"])
        self.assertTrue(obs["partial"])
        self.assertEqual(obs["items"], [])  # the mock engine has no high-level operations
        def original(row):
            return {k: v for k, v in row["body"].items() if k not in ("facts", "observations")}
        self.assertEqual(original(basic), original(detailed))
        local = detailed["outgoing"][0]
        self.assertEqual(local["target"]["module"], left["id"])
        other = await self.call(pid + "/function", params=dict(ref, rva="0x1010"))
        imported = other["outgoing"][0]
        self.assertNotEqual(imported["target"]["module"], left["id"])
        observations = importlib.import_module(PACKAGE + ".deep_facts_observations")
        with patch.object(observations, "call_observations", wraps=observations.call_observations) as observe:
            local_result = await self.call(pid + "/call", params=dict(edge=local["id"]))
            self.assertEqual(local_result["observations"]["items"], [])
            left_body, right_body, site = observe.call_args.args
            self.assertEqual(site, local_result["site"])
            for item in (left_body, right_body):
                self.assertEqual(item["module_sha256"], left["sha256"])
                self.assertEqual(item["module"], left["id"])
                self.assertEqual(item["architecture"], left["architecture"])
            cross = await self.call(pid + "/call", params=dict(edge=imported["id"]))
            self.assertNotIn("observations", cross)
            observe.assert_called_once()

    async def test_questions_are_local_to_one_project_and_reviewable(self):
        pid = await self.submit()
        await self.finish(pid)
        first, second = (await self.call(pid + "/modules"))["items"]
        start = dict(module=first["id"], rva="0x1000")
        goal = dict(module=second["id"], rva="0x1000")
        request = dict(kind="path", query="private question", start=start, goal=goal)
        before = len(self.backend.calls)
        result = await self.post(pid + "/question", json=request)
        self.assertEqual(result["status"], "observed")
        self.assertRegex(result["token"], "^[a-f0-9]{64}$")
        self.assertEqual([link["kind"] for link in result["links"]], ["direct", "import"])
        self.assertEqual(result["links"][-1]["target"]["module"], second["id"])
        self.assertEqual(result["steps"][0]["address"], "0x401004")
        self.assertEqual((await self.call(pid + "/questions"))["items"], [])
        saved = await self.post(pid + "/questions", json=dict(request, expected=result["token"]))
        self.assertFalse(saved["stale"])
        self.assertEqual(saved["token"], result["token"])
        self.assertEqual((await self.post(pid + "/questions", json=request))["id"], saved["id"])
        await self.api.deep.close()
        record, = (await self.call(pid + "/questions"))["items"]
        self.assertEqual(record["request"], request)
        self.assertEqual(record["token"], result["token"])
        self.assertEqual([i["name"] for i in record["anchors"]], ["save", "paint"])
        self.assertEqual([i["module"] for i in record["anchors"]], [first["id"], second["id"]])
        await self.post(pid + "/note", json=dict(goal, rva="0x1010", text="unrelated", revision=0))
        self.assertFalse((await self.call(pid + "/questions"))["items"][0]["stale"])
        self.assertEqual((await self.post(pid + "/question", json=request))["token"], record["token"])
        await self.post(pid + "/note", json=dict(start, rva="0x1010", text="review", revision=0))
        await self.post(pid + "/questions", json=dict(request, expected=result["token"]), code=409)
        self.assertTrue((await self.call(pid + "/questions"))["items"][0]["stale"])
        refreshed = await self.post(pid + "/question", json=request)
        self.assertNotEqual(refreshed["token"], record["token"])
        self.assertEqual((await self.call(pid + "/questions"))["items"][0]["token"], record["token"])
        report = await self.call(pid + "/report")
        self.assertTrue(report["questions"][0]["stale"])
        self.assertNotIn("token", report["questions"][0])
        self.assertEqual(report["questions"][0]["links"][-1]["target"], goal)
        for secret in ("private question", "paint.dll", "editor.dll", "save_details", "private memo", "/* sample */"):
            self.assertNotIn(secret, json.dumps(report))
        updated = await self.post(pid + "/questions", json=dict(request, expected=refreshed["token"]))
        self.assertFalse(updated["stale"])
        self.assertEqual((updated["id"], updated["token"]), (record["id"], refreshed["token"]))
        self.assertEqual((await self.call(pid + "/questions"))["items"][0]["token"], refreshed["token"])
        self.assertEqual(len(self.backend.calls), before)
        other = await self.submit(files=(DEFAULT[0],), base=pid[1:])
        await self.finish(other)
        self.assertEqual((await self.call(other + "/questions"))["items"], [])
        await self.post(other + "/question", json=request, code=404)

    async def test_questions_validation_and_negative_answers(self):
        pid = await self.submit()
        await self.finish(pid)
        for payload in (dict(kind="path"), dict(kind="field", query="x", offset=True),
                        dict(kind="path", query="x", offset=0), dict(kind="return", query="x", parameter=256),
                        dict(kind="rounding", query="x"*501), dict(kind="rounding", query="x", parameter=1.0),
                        dict(kind="field", query="x", offset=2**31), dict(kind="field", query="\x00")):
            await self.post(pid + "/question", json=payload, code=422)
        for query in ("this symbol was never compiled", "never" * 100):
            result = await self.post(pid + "/question", json=dict(kind="return", query=query))
            self.assertEqual((result["status"], result["steps"]), ("unknown", []))
            self.assertTrue(result["limits"])
            await self.post(pid + "/questions", json=dict(kind="return", query=query))
        page = await self.call(pid + "/questions?limit=1")
        self.assertIsNotNone(page["next"])
        more = await self.call(pid + "/questions", params=dict(cursor=page["next"]))
        self.assertNotEqual(more["items"][0]["id"], page["items"][0]["id"])
        self.assertIsNone(more["next"])
        result = await self.post(pid + "/question", json=dict(kind="field", query="0x1000"))
        self.assertEqual((result["status"], len(result["anchors"])), ("unknown", 2))

    async def test_pause_restart_cancel_resume_do_not_repeat_saved_pages(self):
        self.backend.block = ("save", "bodies")
        pid = await self.submit()
        await asyncio.wait_for(self.backend.started.wait(), 5)
        self.assertEqual((await self.post(pid + "/pause"))["status"], "paused")
        await self.finish(pid, "paused")
        self.assertEqual(self.backend.cancelled, 1)
        first = (await self.call(pid + "/functions?limit=1"))["items"][0]
        self.assertEqual(first["status"], "pending")
        point = {k: first[k] for k in ("module", "rva")}
        self.assertIsNone((await self.post(pid + "/select", json=point))["body"])
        await self.api.deep.close()
        self.runner()
        self.backend.started.clear()
        await self.post(pid + "/resume")
        await asyncio.wait_for(self.backend.started.wait(), 5)
        await self.post(pid + "/cancel")
        await self.finish(pid, "cancelled")
        self.backend.block = None
        await self.post(pid + "/resume")
        self.assertEqual((await self.finish(pid))["successful"], 4)
        self.assertEqual(self.backend.cancelled, 2)
        for phase in ("open", "functions", "edges"):
            self.assertEqual(self.backend.calls.count(("save", phase)), 1)
        self.assertEqual((await self.call(pid + "/function", params=point))["body"]["status"], "ok")

    async def test_retry_supplier_rebuilds_links_without_reopening_caller(self):
        self.backend.fail = ("paint", "open")
        pid = await self.submit()
        first = await self.finish(pid, "partial")
        self.assertEqual((first["blocked"], first["unresolved"]), (1, 1))
        self.backend.fail = None
        await self.post(pid + "/resume")
        result = await self.finish(pid)
        self.assertEqual((result["links"], result["unresolved"]), (3, 0))
        self.assertEqual(self.backend.calls.count(("save", "open")), 1)
        self.assertEqual(self.backend.calls.count(("paint", "open")), 2)
        self.assertTrue(any("timed out" in row["reason"] for row in (await self.call(pid + "/jobs"))["items"]))

    async def test_shared_supplier_retry_marks_the_other_project_for_relinking(self):
        self.backend.fail = ("paint", "functions")
        first = await self.submit()
        await self.finish(first, "partial")
        second = await self.submit()
        await self.finish(second, "partial")
        self.backend.fail = None
        await self.post(first + "/resume")
        self.assertEqual((await self.finish(first))["links"], 3)
        pending = await self.call(second)
        self.assertFalse(pending["linked"])
        self.assertTrue(pending["resumable"])
        count = len(self.backend.calls)
        await self.post(second + "/resume")
        self.assertEqual((await self.finish(second))["links"], 3)
        self.assertEqual(count, len(self.backend.calls))

    async def test_inventory_only_selection_is_not_complete(self):
        pid = await self.submit([("notes.txt", b"art work"), ("empty", b"")])
        self.assertEqual((await self.finish(pid, "partial"))["modules"], 0)
        self.assertEqual(self.backend.calls, [])

    async def test_verify_checks_the_local_bytes_and_missing_objects(self):
        pid = await self.submit()
        await self.finish(pid)
        report = await self.call(pid + "/report")
        stored = self.runner().store.blobs
        changed = hashlib.sha256(EDITOR).hexdigest()
        missing = hashlib.sha256(LIB).hexdigest()
        (stored/changed).write_bytes(EDITOR[:-1] + bytes([EDITOR[-1] ^ 1]))
        (stored/missing).rename(self.home/"unavailable")
        verified = await self.post(pid + "/verify", json=report)
        self.assertFalse(verified["matches"])
        self.assertNotIn("progress", verified)
        self.assertEqual(verified["matched"], 0)
        self.assertEqual(verified["changed"], [changed])
        self.assertEqual(verified["unavailable"], [missing])
        self.assertEqual((await self.call(pid + "/report"))["images"], report["images"])

    async def test_label_check_uses_the_local_byte_view_and_does_not_modify_results(self):
        from test_deep_addresses import picture, CAPSTONE
        pid = await self.submit([("preview", picture())])
        state = await self.finish(pid)
        mid = (await self.call(pid + "/modules"))["items"][0]["id"]
        point = {"module": mid, "rva": "0x1000", "label": "export-image"}
        path = str(self.client.base_url).rstrip("/") + pid + "/label"
        result = await self.client.post(path, json=point)
        self.assertEqual(result.status_code, 200, result.text[:250])
        self.assertIn("no-store", result.headers["cache-control"])
        self.assertNotIn(point["label"], str(result.request.url))
        data = result.json()
        if CAPSTONE:
            self.assertTrue(data["fragmentable"])
            self.assertEqual([v.get("label") for v in data["references"]], [None, point["label"]])
        await self.post(pid + "/label", json=dict(point, rva="0x1001"), code=404)
        await self.post(pid + "/label", json=dict(point, label="a"*97), code=422)
        await self.post(pid + "/label", json=dict(point, module="0"*64), code=404)
        self.assertNotIn(point["label"], str(await self.call(pid + "/report")))
        self.assertEqual(state, await self.call(pid))

    async def test_browse_catalog_starts_without_touching_engine_counts_or_annotations(self):
        from test_deep_catalog import unwind_table
        image, first = unwind_table(115, 0x400000)
        pid = await self.submit([("catalog-input", image)])
        status = await self.finish(pid)
        self.assertEqual(status["early"]["starts"], 115)
        report = await self.call(pid + "/report")
        self.assertEqual(report["summary"]["early"], status["early"])
        self.assertNotIn("catalog-input", json.dumps(report))
        verified = await self.post(pid + "/verify", json=report)
        self.assertEqual(verified["progress"]["starts"], ["115", "115"])
        self.assertEqual(verified["progress"]["known"], [str(status["known"])] * 2)
        module = (await self.call(pid + "/modules"))["items"][0]["id"]
        endpoint = pid + "/starts"
        chosen = await self.call(endpoint, params={"start":104, "limit":3})
        self.assertEqual([r["row"] for r in chosen["items"]], [104, 105, 106])
        again = await self.call(endpoint, params={"cursor":chosen["start_cursor"],"limit":3})
        self.assertEqual(chosen, again)
        exact = await self.call(endpoint, params={"module":module,"q":hex(first+103*4)})
        self.assertEqual(exact["items"], chosen["items"][:1])
        await self.call(endpoint, params={"cursor":chosen["next"],"q":"something"}, code=422)
        await self.call(endpoint, params={"module":"f"*64}, code=404)
        self.assertEqual(await self.call(pid), status)

    async def test_report_counters_are_untrusted_and_require_the_same_modules_and_profile(self):
        pid = await self.submit()
        await self.finish(pid)
        report = await self.call(pid + "/report")
        # A v1 report may predate the loader catalog totals.
        old = report["summary"]
        old.pop("early", None)
        old.update(successful=2, remaining=2, private_field="private note")
        checked = await self.post(pid + "/verify", json=report)
        self.assertEqual(checked["progress"]["successful"], ["2", "4"])
        self.assertEqual(checked["progress"]["remaining"], ["2", "0"])
        self.assertNotIn("starts", checked["progress"])
        self.assertNotIn("private", json.dumps(checked))
        old.update(known=2, links=2**53 + 1, early={"starts": True, "sites": -1})
        checked = await self.post(pid + "/verify", json=report)
        self.assertTrue(checked["matches"])
        self.assertNotIn("successful", checked["progress"])
        self.assertNotIn("starts", checked["progress"])
        self.assertNotIn("sites", checked["progress"])
        self.assertEqual(checked["progress"]["links"], ["9007199254740993", "3"])
        old.update(profile="another analysis")
        checked = await self.post(pid + "/verify", json=report)
        self.assertTrue(checked["matches"])
        self.assertFalse(checked["profile_matches"])
        self.assertNotIn("progress", checked)

    async def test_walk_a_verified_direct_call_into_an_export_before_engine_navigation(self):
        from test_deep_engine_unwind import CAPSTONE
        from test_deep_range_imports import drawing
        from test_deep_engine_plt import image
        if not CAPSTONE:
            self.skipTest("Frame routes use the optional Capstone decoder")
        # Two separate arithmetic frames. Only the second asks the shared library.
        source = bytearray(drawing())
        source[0x600:0x605] = bytes.fromhex("90 90 90 90 90")
        pid = await self.submit([("editor.so", bytes(source)), ("paint.so", image(supplier=True))])
        before = await self.finish(pid)
        mid, lib = [m["id"] for m in (await self.call(pid + "/modules"))["items"]]
        frame = await self.call(pid + "/preview", params=dict(module=mid, rva="0x600", unwind=True))
        point = {k: frame[k] for k in ("module", "rva", "fingerprint")}
        jobs, native = await self.call(pid + "/jobs"), len(self.backend.calls)
        endpoint = pid + "/frame-route"
        data = dict(point, q="Paint_WiDtH")
        reply = await self.client.post(str(self.client.base_url).rstrip("/") + endpoint, json=data)
        self.assertEqual(reply.status_code, 200, reply.text[:200])
        self.assertIn("no-store", reply.headers["cache-control"])
        self.assertNotIn(data["q"], str(reply.request.url))
        result = reply.json()
        self.assertEqual(result["status"], "found")
        self.assertTrue(result["partial"])
        self.assertEqual(result["digest"], hashlib.sha256(source).hexdigest())
        self.assertEqual(result["project"], pid.strip("/"))
        first, second = result["steps"]
        self.assertEqual((first["source"], first["site"], first["target"]), ("0x600", "0x605", "0x610"))
        self.assertEqual((second["source"], second["site"], second["target"]), ("0x610", "0x610", None))
        self.assertEqual(second["name"], "paint_width")
        self.assertEqual(second["thunk"], "0x650")
        self.assertEqual(second["import"]["candidates"][0]["mid"], lib)
        self.assertEqual((await self.post(endpoint, json=dict(point, q="0x610")))["steps"], [first])
        negative = await self.post(endpoint, json=dict(point, q="missingAPI"))
        self.assertEqual((negative["status"], negative["steps"]), ("unknown", []))
        self.assertIn("static-only", result["limits"])
        for q in ("a", "\t", "one\ntwo", "Q"*129, "0x???"):
            await self.post(endpoint, json=dict(point, q=q), code=422)
        await self.post(endpoint, json=dict(data, fingerprint="0"*64), code=409)
        await self.post(endpoint, json=dict(data, module="0"*64), code=404)
        self.assertEqual((before, jobs, native), (await self.call(pid), await self.call(pid+"/jobs"),
                                                  len(self.backend.calls)))

    async def test_frame_place_survives_a_restart_without_copying_a_query_or_raising_priority(self):
        from test_deep_addresses import picture, CAPSTONE
        if not CAPSTONE:
            self.skipTest("Checked frame navigation uses Capstone")
        source = picture()
        pid = await self.submit([("Editor", source)])
        before = await self.finish(pid)
        self.assertIsNone(before["place"])
        module = (await self.call(pid + "/modules"))["items"][0]["id"]
        frame = await self.post(pid + "/label", json=dict(module=module, rva="0x1000", label="export-image"))
        point = {k: frame[k] for k in ("module", "rva", "digest", "fingerprint")}
        point["site"] = "0x1007"
        jobs = await self.call(pid + "/jobs")
        published = await self.call(pid + "/report")
        prior_calls = len(self.backend.calls)
        response = await self.post(pid + "/place", json=dict(point, expected=None))
        first = response["place"]
        self.assertEqual(set(first), set(point) | {"token"})
        self.assertEqual({k: first[k] for k in point}, point)
        await self.api.deep.close()
        self.assertEqual(await self.call(pid), dict(before, place=first))
        self.assertEqual(await self.call(pid + "/jobs"), jobs)
        self.assertEqual(await self.call(pid + "/report"), published)
        self.assertEqual(len(self.backend.calls), prior_calls)
        with self.runner().store.db() as db:
            self.assertNotIn("export-image", str([tuple(row) for row in db.execute("SELECT * FROM settings")]))
        next_place = dict(point, site="0x1000", expected=first["token"])
        await self.post(pid + "/place", json=dict(next_place, label="never saved"), code=422)
        await self.post(pid + "/place", json=dict(next_place, expected=None), code=409)
        second = (await self.post(pid + "/place", json=next_place))["place"]
        self.assertNotEqual(first["token"], second["token"])
        self.assertEqual(second["site"], "0x1000")
        await self.post(pid + "/place", json=next_place, code=409)
        await self.post(pid + "/forget-place", json={"expected":first["token"]}, code=409)
        self.assertEqual((await self.call(pid))["place"], second)
        copy = await self.submit([("Renamed", source)], base=pid[1:])
        self.assertIsNone((await self.finish(copy))["place"])
        self.assertEqual((await self.call(pid))["place"], second)
        self.assertEqual(await self.post(pid + "/forget-place", json={"expected":second["token"]}),
                         {"place":None})
        self.assertEqual((await self.call(pid))["place"], None)
        self.assertEqual((await self.call("/recent"))["active"]["id"], copy[1:])

    async def test_recheck_frame_before_remembering_an_instruction(self):
        from test_deep_addresses import picture, CAPSTONE
        if not CAPSTONE:
            self.skipTest("Checked frame navigation uses Capstone")
        pid = await self.submit([("Editor", picture())])
        state = await self.finish(pid)
        module = (await self.call(pid + "/modules"))["items"][0]["id"]
        frame = await self.call(pid + "/preview", params=dict(module=module, rva="0x1000", unwind=True))
        point = {k: frame[k] for k in ("module", "rva", "digest", "fingerprint")}
        point.update(site="0x1007", expected=None)
        for changes in (dict(site="0x1001"), dict(digest="f"*64), dict(fingerprint="f"*64)):
            await self.post(pid + "/place", json=dict(point, **changes), code=409)
        await self.post(pid + "/place", json=dict(point,module="f"*64), code=404)
        await self.post(pid + "/place", json=dict(point,site="x"), code=422)
        store = self.runner().store
        with store.db() as db:
            blob = store.blob(db.execute("SELECT * FROM modules WHERE mid=?",(module,)).fetchone())
        with blob.open("r+b") as stream:
            stream.seek(0x1007)
            stream.write(b"\x00")
        await self.post(pid + "/place", json=point, code=409)
        self.assertEqual(state, await self.call(pid))

    async def test_find_a_label_from_the_project_before_selecting_any_function(self):
        from test_deep_addresses import picture, CAPSTONE
        from test_deep_registrations import sample
        pid = await self.submit([("Tools/control",sample()), ("Images/control",picture(b"show-lesson"))])
        state = await self.finish(pid)
        path = pid + "/labels"
        params = {"label":"show-lesson"}
        result = await self.client.post(str(self.client.base_url).rstrip("/") + path, json=params)
        self.assertEqual(result.status_code, 200, result.text[:250])
        self.assertIn("no-store", result.headers.get("cache-control",""))
        self.assertNotIn(params["label"], str(result.request.url))
        self.assertNotIn(params["label"], result.text)
        items = result.json()["items"]
        if CAPSTONE:
            self.assertEqual([r["path"] for r in items], ["Tools/control","Images/control"])
            for item in items:
                preview = await self.post(pid + "/label",json=dict(params,module=item["module"],rva=item["rva"]))
                self.assertEqual(item["fingerprint"],preview["fingerprint"])
                self.assertTrue(any(ref["site"]==item["site"] and ref.get("label")==params["label"]
                                    for ref in preview["references"]))
        else:
            self.assertFalse(items)
        await self.post(path,json=dict(params,module="e"*64),code=404)
        for invalid in (dict(label=""),dict(label="x"*97),dict(params,cursor="truncated"),
                        dict(params,instructions=[]),dict(params,module="invalid")):
            await self.post(path,json=invalid,code=422)
        self.assertEqual(state,await self.call(pid))
        self.assertNotIn(params["label"], str(await self.call(pid + "/report")))

    async def test_frame_endpoint_accepts_only_stored_locations_and_cancels_with_project(self):
        from test_deep_fragments import example, receipt, frames
        if not frames.CAPSTONE:
            self.skipTest("Needs the optional x86-64 decoder")
        started = asyncio.Event()

        async def render(packet):
            if packet["rva"] != "0x1000":
                started.set()
                await asyncio.Future()
            return receipt(packet)

        self.backend.fragment = render
        self.backend.block = ("paint", "open")
        pid = await self.submit([("graphic", example())])
        await asyncio.wait_for(self.backend.started.wait(), 5)
        mid = (await self.call(pid + "/modules"))["items"][0]["id"]
        point = {"module": mid, "rva": "0x1000"}
        path = pid + "/fragment"
        await self.post(path, json=point, code=409)
        await self.post(pid + "/pause")
        paused = await self.finish(pid, "paused")
        await self.post(path, json=dict(point, instructions=[]), code=422)
        await self.post(path, json=dict(point, module="0"*64), code=404)
        saved = await self.post(path, json=point)
        self.assertTrue(saved["partial"])
        self.assertFalse(saved["cached"])
        await self.api.deep.close()
        self.runner()
        result = await self.client.post(str(self.client.base_url).rstrip("/") + path, json=point)
        self.assertIn("no-store", result.headers["cache-control"])
        self.assertEqual(result.json(), dict(saved, cached=True))
        self.assertEqual(paused, await self.call(pid))
        self.assertNotIn(saved["body"]["pseudocode"], str(await self.call(pid+"/report")))
        await self.post(path, json=dict(point, rva="0x1007"), code=404)
        pending = asyncio.create_task(self.post(path, json=dict(point, rva="0x1008"), code=409))
        await asyncio.wait_for(started.wait(), 5)
        await self.post(path, json=point, code=409)
        await self.post(pid + "/cancel")
        await asyncio.wait_for(pending, 5)
        self.assertEqual((await self.call(pid))["status"], "cancelled")

    async def test_find_exact_start_and_reject_unobserved_addresses(self):
        pid = await self.submit()
        summary = await self.finish(pid)
        mid = (await self.call(pid + "/modules"))["items"][0]["id"]
        point = {"module": mid, "rva": "0x1000"}
        page = await self.call(pid + "/catalog", params=dict(point, kind="starts"))
        self.assertEqual(page["items"][0]["rva"], "0x1000")
        await self.call(pid + "/catalog", params=dict(point, kind="exports"), code=422)
        await self.call(pid + "/preview", params=dict(point, rva="0x1001"), code=404)
        self.assertTrue((await self.call(pid + "/preview", params=point))["partial"])
        missing = await self.call(pid + "/missing", params={"module": mid})
        self.assertNotIn(point["rva"], [r["rva"] for r in missing["items"]])
        self.assertEqual(summary["known"], (await self.call(pid))["known"])

    async def test_history_has_a_frozen_boundary_and_jobs_can_run_backwards(self):
        pid = await self.submit()
        await self.finish(pid)
        refs = [dict(module=row["id"], rva="0x1000") for row in (await self.call(pid + "/modules"))["items"]]
        for revision in range(4):
            await self.post(pid + "/note", json=dict(refs[0], revision=revision, text=str(revision)))
        page = await self.call(pid + "/history", params=dict(refs[0], limit=1))
        self.assertEqual(page["items"][0]["revision"], 3)
        await self.post(pid + "/note", json=dict(refs[0], revision=4, text="latest"))
        after = await self.call(pid + "/history", params=dict(refs[0], cursor=page["next"]))
        self.assertEqual([r["revision"] for r in after["items"]], [2, 1])
        self.assertIsNone(after["next"])
        await self.call(pid + "/history", params=dict(refs[1], cursor=page["next"]), code=422)
        latest = await self.call(pid + "/jobs", params=dict(direction="desc", limit=2))
        older = await self.call(pid + "/jobs", params=dict(direction="desc", after=latest["next"]))
        all_items = (await self.call(pid + "/jobs"))["items"]
        self.assertEqual(latest["items"] + older["items"], all_items[::-1])
