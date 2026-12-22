# SPDX-License-Identifier: MIT
"""Function and program guides run against an isolated service without a provider."""
import asyncio
import importlib
import os
from pathlib import Path
import socket
import sys
import tempfile
import unittest
from unittest.mock import patch

import httpx

from isolated_service import stage


PACKAGE = "_rmx_offline_test"
CONFIG = {"provider": "offline", "model": "guide", "endpoint": "На этом Mac"}
ADDRESS = "0x1000"


class OfflineHelp(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        asyncio.get_running_loop().slow_callback_duration = 5
        home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        stage(home)
        (home / "reversemaxxing").rename(home / PACKAGE)
        self.enterContext(patch.dict(os.environ, {"HOME":str(home), "RMX_USER_HOME":str(home),
            "RMX_DATA_DIR":str(home / "library"), "RMX_TOKEN":"offline-fixture"}))
        self.enterContext(patch.object(sys, "path", [str(home), *sys.path]))
        self.addCleanup(self.unload)
        self.api = api = importlib.import_module(PACKAGE + ".app")
        self.addAsyncCleanup(api.guide.close)
        for obj, method in ((api.mac_ai, "executable"), (api.mac_ai, "question"),
                            (api.copilot, "vault"), (socket.socket, "connect"),
                            (asyncio, "create_subprocess_exec"), (httpx.AsyncHTTPTransport, "handle_async_request")):
            self.enterContext(patch.object(obj, method, side_effect=AssertionError("Unexpected "+method)))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api.app), base_url="http://fixture/api/copilot/",
            headers={"Authorization":"Bearer offline-fixture"}, trust_env=False))
        project = api.store.create_project("Учебный проект")["id"]
        row = api.store.import_binary(project, "receipt", b"example")
        self.bid = row["id"]
        api.store.cache(row["sha256"], f"function:{api.FUNCTION_SCHEMA_VERSION}:{ADDRESS}", {
            "address":ADDRESS, "name":"ticket_total", "size":17, "signature":"undefined ticket_total(void)",
            "parameters":[{"name":"price", "type":"int"}],
            "calls":["0x1300"], "imports":["print_line"],
            "pseudocode":"unrelated text", "instructions":[], "operations":[]})
        self.question = {"message":"Как читать эту функцию?", "binary_id":self.bid, "address":ADDRESS,
                         "mode":"MENTOR", "recipient":CONFIG, "consent":True}

    @staticmethod
    def unload():
        for key in list(sys.modules):
            if key == PACKAGE or key.startswith(PACKAGE + "."):
                del sys.modules[key]

    async def test_explicit_choice_real_answer_and_local_history(self):
        self.assertIsNone(self.api.store.setting("copilot"))
        self.assertEqual((await self.client.put("config", json=CONFIG)).json(), CONFIG)
        self.assertEqual((await self.client.get("config")).json(), CONFIG)
        for changed in ({"consent":False}, {"consent":1}, {"recipient":dict(CONFIG, endpoint="elsewhere")}):
            declined = await self.client.post("chat", json={**self.question, **changed})
            self.assertEqual(declined.status_code, 422)
        response = await self.client.post("chat", json=self.question)
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        for text in ("Локальная справка · без ИИ", "ticket_total", "17 Б", "price", "int", "0x1300", "print_line"):
            self.assertIn(text, data["answer"])
        self.assertNotIn("unrelated text", data["answer"])
        self.assertNotIn("ticket_total(void)", data["answer"])
        self.assertEqual(data["citations"], [{"address":ADDRESS, "in_context":True}])
        self.assertEqual(data["tools"], [])
        stored = (await self.client.get("history/"+self.bid)).json()
        self.assertEqual([r["content"] for r in stored], [self.question["message"], data["answer"]])
        self.assertEqual((await self.client.post("chat", json=self.question)).json(), data)

    async def test_offline_mode_rejects_keys_and_other_endpoints(self):
        for fields in ({"api_key":"fixture"}, {"remove_key":True}, {"model":"sample"},
                       {"endpoint":"https://example.invalid"}):
            result = await self.client.put("config", json={**CONFIG, **fields})
            self.assertEqual(result.status_code, 422)
        self.assertIsNone(self.api.store.setting("copilot"))

    async def test_card_context_and_three_supported_modes(self):
        await self.client.put("config", json=CONFIG)
        preview = (await self.client.get(f"context/{self.bid}/{ADDRESS}")).json()
        self.assertEqual(preview["name"], "ticket_total")
        self.assertNotIn("parameters", preview)
        for mode in ("MENTOR","ANALYST","SPEEDRUN"):
            reply = await self.client.post("chat",json=dict(self.question,mode=mode))
            self.assertEqual(reply.status_code,200,reply.text)
            self.assertIn("без ИИ", reply.json()["answer"])

    async def test_topics_and_missing_metadata(self):
        await self.client.put("config", json=CONFIG)
        for topic, present, absent in (("Какие функции она вызывает?", "print_line", "price"),
                                       ("Какие данные она принимает?", "price", "print_line")):
            result = await self.client.post("chat", json=dict(self.question, message=topic))
            self.assertIn(present, result.json()["answer"])
            self.assertNotIn(absent, result.json()["answer"])
        request = self.api.copilot.ChatRequest(**self.question)
        answer = self.api.copilot.offline_help(CONFIG, request, {"address": ADDRESS, "name":"test"})
        self.assertIn("нет описания параметров", answer["answer"])
        self.assertIn("нет данных", answer["answer"])

    async def test_additional_card_fields_never_extend_model_context(self):
        detail = {"address":ADDRESS, "instructions":[{"text":"ret", "bytes":"00", "pcode":["raw"]}],
                  "xrefs":list(range(101)), "legacy_xrefs":[{"name":"private"}], "parameters":[1],
                  "cfg":{"nodes":[2]}, "lief":{}, "operations":[{"opcode":"RETURN"}]}
        self.assertEqual(self.api.copilot.context(detail), {
            "address":ADDRESS, "instructions":[{"text":"ret"}], "xrefs":list(range(80)),
            "operations":[{"opcode":"RETURN"}]})
        self.assertIn("pcode", detail["instructions"][0])

    def seed_program(self):
        # Status advertises whether the CLI is installed. No CLI is required.
        self.enterContext(patch.object(self.api.mac_ai, "executable", return_value=None))
        self.program = importlib.import_module(PACKAGE+".program")
        store = self.api.store
        store.update_binary(self.bid, "ready", {"format":"ELF"})
        store.cache(store.digest(self.bid), self.program.MAP_KEY, {
            "nodes":[{"address":ADDRESS, "name":"main", "size":17, "calls":["0x2000"], "imports":[]},
                     {"address":"0x2000", "name":"ticket_total", "size":14, "calls":[], "imports":["print_line"]}],
            "entrypoint":ADDRESS, "links":1, "warning":0, "format":"ELF", "arch":"x64", "imports":[]})
        self.path = "program/"+self.bid

    async def program_turn(self, kind, message=""):
        result = await self.client.post(self.path, json=dict(kind=kind, message=message,
                                             recipient="offline", consent=True))
        self.assertEqual(result.status_code, 200, result.text)
        task = self.api.guide.jobs.get(self.bid)
        if task:
            await asyncio.wait_for(task, 4)
        status = (await self.client.get(self.path)).json()
        self.assertEqual(status["progress"], {"stage":"Готово"})
        self.assertEqual((status["covered"], status["counts"],status["overview"]), (0,{},""))
        turns = (await self.client.get(self.path+"/history")).json()["turns"]
        self.assertEqual([t["kind"] for t in turns[-2:]], ["offline_user","offline_"+kind])
        self.assertTrue(turns[-1]["coverage"]["local"])
        return turns[-1]

    async def test_map_retains_ordered_imports_and_refreshes_old_80_name_previews(self):
        store = self.api.store
        program = importlib.import_module(PACKAGE+".program")
        store.update_binary(self.bid, "ready", {"format":"ELF"})
        digest = store.digest(self.bid)
        addresses = [hex(0x1000+n) for n in (0, 79, 80, 81, 200)]
        names = {addr: ["билет🎟" if i % 7 == 0 else f"print_{i}" for i in range(n)]
                 for addr,n in zip(addresses, (0,79,80,81,200))}
        store.cache(digest, "functions", {"imagebase":"0x0", "functions":[
            {"address":addr, "name":"receipt", "size":12} for addr in addresses]})
        requests = []
        async def read(action, addresses, bodies):
            self.assertEqual(action, "guide")
            self.assertFalse(bodies)
            requests.extend(addresses)
            return [{"address":addr, "imports":names[addr]} for addr in addresses]
        with patch.object(self.api.DocumentSession, "request", side_effect=read):
            await self.api.guide.index(self.bid, digest)
            path = f"program/{self.bid}/map"
            new = (await self.client.get(path)).raise_for_status().json()
            self.assertEqual([len(row["imports"]) for row in new["nodes"]], [0,79,80,81,200])
            self.assertEqual({r["address"]:r["imports"] for r in new["nodes"]}, names)
            self.assertEqual(requests, addresses)
            old = {"nodes":[dict(row, imports=row["imports"][:80]) for row in new["nodes"]]}
            store.cache(digest, program.MAP_KEY, old)
            requests.clear()
            migrated = (await self.client.get(path)).raise_for_status().json()
            self.assertEqual({r["address"]:r["imports"] for r in migrated["nodes"]}, names)
            self.assertEqual(requests, addresses[2:])
            self.assertEqual(store.cached(digest, program.MAP_KEY), old)

    async def test_program_overview_search_full_and_private_history(self):
        self.seed_program()
        for fields in ({"consent":True}, {"recipient":"offline", "consent":False},
                       {"recipient":"offline","consent":1}):
            result = await self.client.post(self.path, json=dict(kind="overview", **fields))
            self.assertEqual(result.status_code,422)
        overview = await self.program_turn("overview")
        self.assertEqual(overview["refs"], [ADDRESS,"0x2000"])
        full = await self.program_turn("full")
        self.assertIn("2 из 2", full["content"])
        for term in ("ticket_total","0x2000","TICKET"):
            result = await self.program_turn("ask", term)
            self.assertIn("print_line", result["content"])
            self.assertEqual(result["refs"], ["0x2000",ADDRESS])
        missing = await self.program_turn("ask", "0x9000")
        self.assertEqual(missing["refs"], [])
        self.assertNotIn("0x9000", missing["content"])
        with self.api.store.db() as db:
            memory, refs = self.program.memory_for(db,self.bid,"ticket_total")
        self.assertEqual((memory["messages_on_file"], memory["previous_note"], refs), (0,"",[]))
        self.assertIsNone(self.api.store.setting("copilot"))

    async def test_cancel_before_index_and_retry(self):
        self.seed_program()
        entered = asyncio.Event()
        async def paused_index(*args):
            entered.set()
            await asyncio.Event().wait()
        request = dict(kind="full", recipient="offline", consent=True)
        with patch.object(self.api.guide, "index", side_effect=paused_index):
            self.assertEqual((await self.client.post(self.path,json=request)).status_code,200)
            await asyncio.wait_for(entered.wait(),3)
            self.assertEqual((await self.client.post(self.path,json=request)).status_code,409)
            stopped = (await self.client.post(self.path+"/stop",json={})).json()
            self.assertEqual(stopped["progress"], {"stage":"Остановлено"})
            self.assertFalse(stopped["busy"])
        self.assertEqual((await self.client.get(self.path+"/history")).json()["turns"],[])
        await self.program_turn("full")

    async def test_card_and_legacy_transcript_stay_local(self):
        self.seed_program()
        await self.client.put("config",json=CONFIG)
        result = await self.client.post("chat",json=self.question)
        self.assertEqual(result.status_code,200,result.text)
        with self.api.store.db() as db:
            for role,text in (("user","старый вопрос"),("assistant",result.json()["answer"]),
                              ("user","обычный вопрос"),("assistant","обычный ответ")):
                db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                           (self.bid,role,text,1))
            memory, refs = self.program.memory_for(db,self.bid,"вопрос")
        self.assertEqual(memory["recent"],[["user","обычный вопрос"],["assistant","обычный ответ"]])
        self.assertEqual(refs,[])
        turns = (await self.client.get(self.path+"/history")).json()["turns"]
        self.assertEqual(turns[1]["kind"],"offline_function")


if __name__ == "__main__":
    unittest.main()
