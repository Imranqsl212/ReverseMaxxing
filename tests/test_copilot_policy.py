# SPDX-License-Identifier: MIT
"""Isolated assistant checks. No live provider, key or user library."""
import asyncio
import hashlib
import importlib
import json
import os
from pathlib import Path
import runpy
import socket
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from isolated_service import stage, approve_batch, approve_card


PACKAGE = "_rmx_policy"
ROOT = Path(__file__).resolve().parents[1]
OFFLINE = {"provider":"offline", "model":"guide", "endpoint":"На этом Mac"}
CLOUD = {"provider":"codex", "model":"auto", "endpoint":"Codex CLI · ChatGPT"}
LOCK = {"local_only":True, "revision":0}
ADDRESS = "0x1000"
OTHER = "0x2000"


def setUpModule():
    workspace = Path(unittest.enterModuleContext(tempfile.TemporaryDirectory()))
    stage(workspace)
    (workspace / "reversemaxxing").rename(workspace / PACKAGE)
    sys.path.insert(0,str(workspace))
    unittest.addModuleCleanup(sys.path.remove,str(workspace))


def unload():
    for name in list(sys.modules):
        if name == PACKAGE or name.startswith(PACKAGE + "."):
            del sys.modules[name]


def example_card():
    return {
        "address":ADDRESS, "name":"fare", "size":16,
        "pseudocode":"\nint fare(int count)\n{\n  return count + 0x23;\n}\n",
        "parameters":[{"name":"count","type":"int","symbol_id":"local-only-id"}],
        "instructions":[
            {"address":ADDRESS, "text":"PUSH RBP", "bytes":"55"},
            {"address":"0x1004", "text":"ADD EAX,0x23", "bytes":"83 c0 23"},
            {"address":"0x1007", "text":"RET", "bytes":"c3"},
        ],
        "line_map":[
            {"line":4, "text":"return", "column":3, "end_column":9, "address":"0x1007"},
            {"line":4, "text":"+", "column":16, "end_column":17, "address":"0x1004"},
        ],
        "operations":[], "calls":[], "imports":[],
    }


def graph():
    return {"nodes":[{"address":ADDRESS,"name":"fare","size":16,"calls":[],"imports":[]},
                     {"address":OTHER,"name":"main","size":24,"calls":[ADDRESS],"imports":[]}],
            "entrypoint":OTHER,"format":"ELF","arch":"x64","links":1,"warning":0,"imports":[],
            "unexpected_future_field":"not-approved"}


class Policy(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        asyncio.get_running_loop().slow_callback_duration = 5
        home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "HOME":str(home), "RMX_USER_HOME":str(home),
            "RMX_DATA_DIR":str(home/"library"), "RMX_TOKEN":"policy-test"
        }))
        self.addCleanup(unload)
        self.api = api = importlib.import_module(PACKAGE+".app")
        self.program = importlib.import_module(PACKAGE+".program")
        self.addAsyncCleanup(api.guide.close)
        self.deny = []
        for obj, method in ((api.mac_ai, "executable"), (api.copilot,"vault"),
                            (socket.socket, "connect"), (asyncio,"create_subprocess_exec"),
                            (httpx.AsyncHTTPTransport,"handle_async_request"), (api.pool,"session")):
            self.deny.append(self.enterContext(
                patch.object(obj,method,side_effect=AssertionError("Unexpected "+method))))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api.app), trust_env=False,
            base_url="http://unit.test/api/copilot/",
            headers={"Authorization":"Bearer policy-test"}))
        pid = api.store.create_project("Museum")["id"]
        item = api.store.import_binary(pid,"tickets",b"synthetic sample only")
        self.bid,self.digest = item["id"],item["sha256"]
        self.assertEqual(api.store.root, (home/"library").resolve())
        api.store.update_binary(self.bid,"ready",{"format":"ELF","analysis_engine":api.health()["engine"]})
        api.store.cache(self.digest,self.program.MAP_KEY,graph())
        for key,text in ((ADDRESS,"return count + 0x23;"),(OTHER,"return fare(4);")):
            api.store.cache(self.digest,self.program.SRC_KEY+key,{"address":key,"code":text})
        self.card_key = f"function:{api.FUNCTION_SCHEMA_VERSION}:{ADDRESS}"
        api.store.cache(self.digest,self.card_key,example_card())
        self.path = "program/"+self.bid

    async def asyncTearDown(self):
        for guard in self.deny:
            guard.assert_not_called()

    def body(self, recipient=OFFLINE, **kwargs):
        return {"binary_id":self.bid,"address":ADDRESS,"message":"Как читать эту функцию?",
                "recipient":recipient,"consent":True,**kwargs}

    async def change(self, revision, local):
        response = await self.client.put("privacy",json={
            "local_only":local, "consent":not local, "revision":revision})
        self.assertEqual(response.json(),{"local_only":local,"revision":revision+1},response.text)

    async def program_turn(self, **fields):
        body = {"kind":"ask", "message":"main", "recipient":"offline", "consent":True, **fields}
        response = await self.client.post(self.path,json=body)
        self.assertEqual(response.status_code,200,response.text)
        if body["recipient"] == "codex":
            await approve_batch(self)
        task = self.api.guide.jobs.get(self.bid)
        if task:
            await asyncio.wait_for(task,3)
        status = self.api.guide.status(self.bid)
        self.assertEqual(status["progress"],{"stage":"Готово"})
        return self.api.guide.history(self.bid)["turns"][-1]

    async def test_fresh_workspace_and_all_model_actions_are_closed(self):
        self.assertEqual((await self.client.get("privacy")).json(),LOCK)
        self.assertEqual((await self.client.get("config")).json(),OFFLINE)
        self.assertEqual((await self.client.get("../engines")).status_code,200)
        self.assertFalse((await self.client.get(self.path)).json()["installed"])
        self.assertEqual((await self.client.get(f"context/{self.bid}/{ADDRESS}")).status_code,200)
        self.assertEqual((await self.client.get("history/"+self.bid)).json(),[])
        with patch.object(self.api.mac_ai,"ask",side_effect=AssertionError) as send:
            for name in ("codex","ollama","gpt","openai","anthropic"):
                config = dict(provider=name,model="example",endpoint="http://127.0.0.1:2")
                self.api.store.save_setting("copilot",config)
                for action in ({},{"api_key":"never-use"},{"remove_key":True}):
                    result = await self.client.put("config",json={**config,**action})
                    self.assertEqual(result.status_code,422, (name,action))
                    self.assertNotIn("never-use",result.text)
                self.assertEqual((await self.client.get("config")).json(),OFFLINE)
                denied = await self.client.post("chat",json=self.body(config))
                self.assertEqual(denied.status_code,422)
                self.assertEqual(self.api.store.setting("copilot"),config)
            send.assert_not_awaited()
        for kind in ("overview","ask","full"):
            spec = {"kind":kind,"message":"test","recipient":"codex","consent":True}
            denied = await self.client.post(self.path,json=spec)
            self.assertEqual(denied.status_code,422)
        self.assertFalse(self.api.guide.jobs)
        self.assertEqual((await self.client.get("history/"+self.bid)).json(),[])
        self.assertIsNone(self.api.store.setting(self.api.mac_ai.POLICY))

    async def test_lock_is_authenticated_strict_persistent_and_separate_from_settings(self):
        permit = {"local_only":False, "consent":True, "revision":0}
        wrong = {"Authorization":"Bearer wrong"}
        self.assertEqual((await self.client.put("privacy",json=permit,headers=wrong)).status_code,401)
        self.assertEqual((await self.client.get("privacy",headers=wrong)).status_code,401)
        for patch_fields in ({"consent":False},{"consent":1},{"local_only":"false"},
                             {"revision":False},{"ignore":True}):
            response = await self.client.put("privacy",json={**permit,**patch_fields})
            self.assertEqual(response.status_code,422,response.text)
        self.assertEqual((await self.client.get("privacy")).json(),LOCK)
        self.api.store.save_setting("copilot",CLOUD)
        await self.change(0,False)
        self.assertEqual((await self.client.get("config")).json(),CLOUD)
        await self.change(1,True)
        self.assertEqual((await self.client.put("privacy",json=permit)).status_code,409)
        self.assertEqual((await self.client.put("config",json=OFFLINE)).json(),OFFLINE)
        self.assertEqual(self.api.store.setting("copilot"),CLOUD)
        self.assertEqual((await self.client.get("config")).json(),OFFLINE)
        current = (await self.client.get("privacy?selection=true")).json()
        self.assertEqual(current,{"local_only":True,"revision":2,"saved_provider":"codex"})
        reopened = self.api.store.__class__(self.api.store.root)
        self.assertEqual(self.api.mac_ai.config(reopened),OFFLINE)
        await self.change(2,False)
        self.assertEqual(self.api.mac_ai.config(reopened),CLOUD)
        old = await self.client.post("chat",json=self.body(CLOUD,privacy_revision=1))
        self.assertEqual(old.status_code,422)
        denied = await self.client.post(self.path,json=dict(
            kind="full",recipient="codex",consent=True,privacy_revision=1))
        self.assertEqual(denied.status_code,422)

    async def test_corrupt_or_ambiguous_policy_fails_closed(self):
        self.api.store.save_setting("copilot",CLOUD)
        for raw in ('false','null','bad-json','{}','{"local_only":0,"revision":1}',
                    '{"local_only":false,"revision":0}','{"local_only":false,"revision":true}'):
            with self.api.store.db() as db:
                db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                           (self.api.mac_ai.POLICY,raw))
            self.assertEqual((await self.client.get("privacy")).json(),LOCK)
            self.assertEqual((await self.client.get("config")).json(),OFFLINE)
            self.assertEqual((await self.client.post("chat",json=self.body(CLOUD))).status_code,422)

    async def test_direct_transport_calls_require_a_current_grant(self):
        api = self.api
        with self.assertRaises(ValueError):
            await api.mac_ai.local_answer("fixture:small","","")
        with self.assertRaises(ValueError):
            await api.mac_ai.codex_answer("auto","","")
        with self.assertRaises(ValueError):
            await api.mac_ai.gpt_answer("sample","","","")
        request = api.copilot.ChatRequest(**self.body(CLOUD))
        with self.assertRaises(ValueError):
            await api.mac_ai.ask(CLOUD,request,example_card(),None)
        with self.assertRaises(ValueError):
            await api.copilot.ask(dict(CLOUD,provider="openai"),"",request,example_card())
        await self.change(0,False)
        with api.mac_ai.provider_request(api.store,"codex",1):
            with self.assertRaises(ValueError):
                await api.mac_ai.local_answer("fixture:small","","")
            await self.change(1,True)
            with self.assertRaises(ValueError):
                await api.mac_ai.codex_answer("auto","","")

    async def test_function_structure_requires_explicit_review_and_is_bounded(self):
        card = example_card()
        card.update(type_info={"types":[{"name":"Ticket","kind":"struct","debug":"DWARF",
                        "members":[{"offset":i,"name":"amount","ref":1,"hidden":"private-meta"} for i in range(10)]},
                       {"name":"int","kind":"scalar"}],
                       "variables":[{"role":"parameter","name":"order","ref":0,"source":"imported"}]},
                    cfg={"nodes":[{"id":str(i),"instructions":["unrelated bytes"]} for i in range(3)],
                         "edges":[{"source":"0","target":"1"},{"source":"0","target":"2"}]})
        self.api.store.cache(self.digest, self.card_key, card)
        guide = await self.client.post("chat", json=self.body(locale="en", message="Types and decisions"))
        self.assertIn("Ticket", guide.json()["answer"])
        self.assertIn("3 / 2 / 1", guide.json()["answer"])
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0,False)
        body = self.body(CLOUD, consent=False, locale="en", privacy_revision=1)
        initial = (await self.client.post("preview", json=body)).json()
        self.assertNotIn("Ticket",initial["prompt"])
        body["include_structure"] = True
        refused = await self.client.post("chat", json=dict(body,consent=True,approval_id=initial["approval_id"]))
        self.assertEqual(refused.status_code,409)
        pending = (await self.client.post("preview", json=body)).json()
        summary = json.loads(pending["prompt"])["function"]["structure"]
        self.assertTrue(summary["partial"])
        self.assertEqual(len(summary["records"][0]["members"]), 8)
        self.assertEqual(summary["signature"][0]["type"], "Ticket")
        self.assertNotIn("private-meta",pending["prompt"])
        self.assertNotIn("unrelated bytes",pending["prompt"])
        with patch.object(self.api.mac_ai,"codex_answer",return_value="See [L4]") as send:
            reply = await self.client.post("chat",json=dict(body,consent=True,approval_id=pending["approval_id"]))
            self.assertEqual(reply.status_code,200,reply.text)
            self.assertEqual(send.await_args.args[2],pending["prompt"])

    async def test_function_review_is_exact_private_and_single_use(self):
        self.api.store.save_setting("copilot", CLOUD)
        body = self.body(CLOUD, consent=False, message="Look at " + "/".join(("", "Users", "classroom", "Documents", "private.txt")),
                         locale="en", privacy_revision=1)
        self.assertEqual((await self.client.post("preview",json=body)).status_code,422)
        await self.change(0,False)
        with patch.object(self.api.mac_ai,"codex_answer",return_value="See [L4]") as send:
            result = await self.client.post("preview", json=body)
            self.assertEqual(result.status_code,200,result.text)
            pending = result.json()
            self.assertTrue(pending["redacted"])
            self.assertNotIn("classroom", pending["prompt"])
            self.assertEqual(set(json.loads(pending["prompt"])["function"]),{"address","name","pseudocode"})
            self.assertFalse(self.api.guide.history(self.bid)["turns"])
            refused = await self.client.post("chat",json=dict(body, consent=True))
            self.assertEqual(refused.status_code,422)
            send.assert_not_awaited()
            approved = dict(body, approval_id=pending["approval_id"], consent=True)
            reply = await self.client.post("chat",json=approved)
            self.assertEqual(reply.status_code,200,reply.text)
            self.assertEqual(reply.json()["evidence"]["file"], self.digest)
            send.assert_awaited_once_with("auto",pending["instructions"],pending["prompt"])
            self.assertEqual((await self.client.post("chat",json=approved)).status_code,409)
            pending = await approve_card(self,**body)
            self.assertEqual((await self.client.post("chat",json=dict(pending, message="edited"))).status_code,409)
            pending = await approve_card(self,**body)
            self.api.store.cache(self.digest,self.card_key,dict(example_card(),pseudocode="return 2;"))
            self.assertEqual((await self.client.post("chat",json=pending)).status_code,409)
            pending = await approve_card(self,**body)
            self.assertEqual((await self.client.post("cancel",json={"approval_id":pending["approval_id"]})).status_code,200)
            self.assertEqual((await self.client.post("chat",json=pending)).status_code,409)
            await self.change(1,True)
            self.assertFalse(self.api.guide.reviews.tickets)
            send.assert_awaited_once()
        turns = self.api.guide.history(self.bid)["turns"]
        self.assertEqual(len(turns),2)
        self.assertEqual(turns[0]["content"],body["message"])

    async def test_review_cancel_wrong_ticket_and_relock_never_start_a_provider(self):
        await self.change(0,False)
        with patch.object(self.api.mac_ai,"executable",return_value="unused"), \
                patch.object(self.api.mac_ai,"codex_answer",side_effect=AssertionError) as send:
            for lock in (False, True):
                result = await self.client.post(self.path,json=dict(kind="overview",recipient="codex",consent=True))
                self.assertEqual(result.status_code,200,result.text)
                for _ in range(250):
                    review = await self.client.get(self.path+"/review")
                    if review.status_code == 200:
                        break
                    await asyncio.sleep(.01)
                self.assertEqual(review.status_code,200)
                self.assertEqual(json.loads(review.json()["prompt"])["conversation"],{})
                for approval, confirmed in (("a"*32,True),(review.json()["approval_id"],False)):
                    denied = await self.client.post(self.path+"/review",json=dict(approval_id=approval,confirm=confirmed))
                    self.assertEqual(denied.status_code,409)
                if lock:
                    await self.change(1,True)
                else:
                    await self.client.post(self.path+"/stop")
                self.assertFalse(self.api.guide.reviews.batches)
                self.assertFalse(self.api.guide.jobs)
                self.assertFalse(self.api.guide.history(self.bid)["turns"])
            send.assert_not_awaited()

    async def test_relocking_cancels_both_tabs_and_leaves_local_index_available(self):
        self.api.store.save_setting("copilot",CLOUD)
        await self.change(0,False)
        waiting = set()
        started = asyncio.Event()
        stopped = set()
        async def pause(model,instructions,prompt,schema=None):
            kind = "program" if schema else "function"
            waiting.add(kind)
            if len(waiting)==2:
                started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.add(kind)
        with patch.object(self.api.mac_ai,"executable",return_value="unused"), \
                patch.object(self.api.mac_ai,"codex_answer",side_effect=pause):
            chat = asyncio.create_task(self.client.post("chat",json=await approve_card(self,**self.body(CLOUD))))
            reply = await self.client.post(self.path,json=dict(
                kind="overview",recipient="codex",consent=True))
            self.assertEqual(reply.status_code,200)
            await approve_batch(self)
            await asyncio.wait_for(started.wait(),3)
            await self.change(1,True)
            self.assertEqual((await asyncio.wait_for(chat,3)).status_code,422)
        self.assertEqual(stopped,{"program","function"})
        self.assertFalse(self.api.guide.jobs)
        self.assertFalse(self.api.guide.provider_jobs)
        self.assertEqual(self.api.guide.history(self.bid)["turns"],[])
        self.assertEqual((await self.program_turn())["kind"],"offline_ask")

    async def test_cancelled_function_does_not_save_a_late_provider_result(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        started = asyncio.Event()

        async def slow(*args):
            started.set()
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                # Some provider adapters complete when cancellation races with I/O.
                return "Late [L4]"

        with patch.object(self.api.mac_ai, "codex_answer", side_effect=slow):
            body = await approve_card(self, **self.body(CLOUD))
            task = asyncio.create_task(self.client.post("chat", json=body))
            await asyncio.wait_for(started.wait(), 3)
            await self.client.post("cancel", json={"approval_id":body["approval_id"]})
            reply = await asyncio.wait_for(task, 3)
        self.assertEqual(reply.status_code, 422)
        self.assertEqual(self.api.guide.history(self.bid)["turns"], [])
        self.assertFalse(self.api.guide.reviews.sending)

    async def test_late_reply_stays_in_the_original_project_history(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        item = self.api.store.binary(self.bid)
        pid = self.api.store.create_project("Second museum")["id"]
        twin = self.api.store.import_binary(pid, item["name"], self.api.store.path(self.bid).read_bytes())
        self.api.store.update_binary(twin["id"], "ready", item["metadata"])
        self.assertEqual(twin["sha256"], self.digest)
        original = (await self.client.get(f"context/{self.bid}/{ADDRESS}?selection=true")).json()
        started, finish = asyncio.Event(), asyncio.Event()

        async def delayed(*args):
            started.set()
            await asyncio.wait_for(finish.wait(), 3)
            return "Late [L4]"

        with patch.object(self.api.mac_ai, "codex_answer", side_effect=delayed) as model:
            approved = await approve_card(self, **self.body(CLOUD, selection=original["origin"]["key"]))
            model.assert_not_awaited()
            task = asyncio.create_task(self.client.post("chat", json=approved))
            try:
                await asyncio.wait_for(started.wait(), 3)
                selected = (await self.client.get(f"context/{twin['id']}/{ADDRESS}?selection=true")).json()
            finally:
                finish.set()
                response = await asyncio.wait_for(task, 3)
            model.assert_awaited_once()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(selected["project_id"], pid)
        self.assertNotEqual(selected["origin"]["key"], original["origin"]["key"])
        self.assertEqual(response.json()["evidence"]["origin"], original["origin"])
        self.assertEqual([m["content"] for m in self.api.guide.history(self.bid)["turns"]],
                         [approved["message"],"Late [L4]"])
        self.assertFalse(self.api.guide.history(twin["id"])["turns"])

    async def test_expired_approval_and_other_selection_cannot_start_a_model(self):
        """Advance the local preview clock only. No provider, delay or real profile."""
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        card = (await self.client.get(f"context/{self.bid}/{ADDRESS}?selection=true")).json()
        body = self.body(CLOUD, consent=False, privacy_revision=1, selection=card["origin"]["key"])
        review = sys.modules[PACKAGE+".message_review"]
        with patch.object(review, "time") as clock, \
                patch.object(self.api.mac_ai, "codex_answer", return_value="See [L4]") as model:
            clock.monotonic.return_value = 10
            self.assertEqual((await self.client.post("chat", json=dict(body, consent=True))).status_code, 422)
            approval = await approve_card(self, **body)
            self.assertEqual((await self.client.post("chat", json=dict(approval, consent=False))).status_code, 422)
            self.assertEqual((await self.client.post("chat", json=dict(approval, address=OTHER))).status_code, 409)
            clock.monotonic.return_value += review.REVIEW_SECONDS
            self.assertEqual((await self.client.post("chat", json=approval)).status_code, 409)
            self.assertNotIn(approval["approval_id"], self.api.guide.reviews.tickets)
            model.assert_not_awaited()
            self.assertFalse(self.api.guide.history(self.bid)["turns"])
            fresh = await approve_card(self, **body)
            model.assert_not_awaited()
            self.assertEqual((await self.client.post("chat", json=fresh)).status_code, 200)
            model.assert_awaited_once()

    async def test_no_source_or_listing_means_no_claim_evidence(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        self.api.store.cache(self.digest, self.card_key, dict(example_card(), pseudocode=""))
        text = "Confirmed [L4] 0x1004. Another claim [L999]."
        with patch.object(self.api.mac_ai, "codex_answer", return_value=text) as model:
            for listing in (False, True):
                approved = await approve_card(self, **self.body(CLOUD, include_listing=listing, locale="en"))
                result = await self.client.post("chat", json=approved)
                self.assertEqual(result.status_code, 200, result.text)
                payload = json.loads(model.await_args.args[2])["function"]
                self.assertFalse(payload["pseudocode"])
                self.assertEqual("instructions" in payload, listing)
                answer = result.json()
                self.assertEqual(answer["answer"], text)
                proof = answer["evidence"]
                self.assertNotIn("confirmed", proof)
                self.assertTrue(proof["limits"])
                self.assertEqual(proof["unmatched"], ["L4","L999"] if listing else ["L4","0x1004","L999"])
                self.assertEqual([item["kind"] for item in proof["items"]], ["asm"] if listing else [])

    async def test_function_proof_cannot_use_a_program_excerpt_after_its_card_expires(self):
        """A matching excerpt from a different cache is not a current selected card."""
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        with patch.object(self.api.mac_ai, "codex_answer", return_value="Adds 35 [L4]"):
            body = await approve_card(self, **self.body(CLOUD))
            answer = (await self.client.post("chat", json=body)).json()
        check = {key:answer["evidence"][key] for key in ("file", "items", "origin")}
        endpoint = "check/"+self.bid
        self.assertEqual((await self.client.post(endpoint,json=check)).json()["matches"], [True])
        self.api.store.cache(self.digest, self.program.SRC_KEY+ADDRESS,
                             {"address":ADDRESS,"code":example_card()["pseudocode"]})
        self.api.store.cache(self.digest, self.card_key, {})
        expired = (await self.client.post(endpoint,json=dict(check, worksheet=True))).json()
        save = {"expected":None, "note":{"address":ADDRESS,"comment":"Hypothesis"}, "suggestion":check}
        status = (await self.client.post("../binaries/"+self.bid+"/annotations", json=save)).status_code
        self.assertEqual((expired["matches"], "worksheet" in expired, status), ([False], False, 409))
        self.assertFalse(self.api.store.annotations(self.bid))
        # A real program citation can still use its matching program excerpt.
        program = self.api.copilot.origin(self.api.store.binary(self.bid), [self.program.MAP_KEY,self.program.SRC_KEY])
        allowed = (await self.client.post(endpoint,json=dict(check,origin=program))).json()
        self.assertEqual(allowed["matches"], [True])

    async def test_malformed_compound_reference_cannot_lend_a_valid_inner_marker(self):
        for text in ("[0x2000#[L4]]", "[L4 or 0x1004]", "[L4[L4]]"):
            with self.subTest(text=text):
                proof = self.api.mac_ai.result(text, example_card())["evidence"]
                self.assertEqual(proof["items"], [])

    async def test_incomplete_card_only_disables_affected_proof_rows(self):
        answer = (await self.client.post("chat",json=self.body())).json()
        proof = answer["evidence"]
        check = dict(file=proof["file"], origin=proof["origin"], items=proof["items"][1:], worksheet=True)
        self.assertEqual([item["kind"] for item in check["items"]], ["source","asm"])
        for missing,card,expected in (
                ("card", ["incomplete"], [False, False]),
                ("pseudocode", dict(example_card(),pseudocode=None), [False, False]),
                ("instructions", dict(example_card(),instructions=None), [True, False]),
                ("line_map", dict(example_card(),line_map=None), [True, False])):
            with self.subTest(missing=missing):
                self.api.store.cache(self.digest, self.card_key, card)
                result = await self.client.post("check/"+self.bid, json=check)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json()["matches"], expected)
                self.assertNotIn("worksheet", result.json())

    async def test_review_requests_unknowns_in_all_modes_and_localizes_missing_context(self):
        """Check the exact instructions and service copy. All answers are synthetic."""
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        self.api.store.cache(self.digest, self.card_key, dict(example_card(), pseudocode=""))
        for locale,language,answer,warning,limit in (
                ("ru", "Russian", "Недостаточно данных.", "Ответ модели", "Модель видела"),
                ("en", "English", "Cannot determine the result.", "This is a model", "The model received")):
            for mode in ("MENTOR", "ANALYST", "SPEEDRUN"):
                with self.subTest(locale=locale, mode=mode), \
                        patch.object(self.api.mac_ai, "codex_answer", return_value=answer) as model:
                    body = self.body(CLOUD, message="fare(4)?", locale=locale, mode=mode, consent=False)
                    preview = (await self.client.post("preview", json=body)).json()
                    model.assert_not_awaited()
                    instructions = preview["instructions"]
                    self.assertIn("Use the language of the question.", instructions)
                    self.assertIn("answer in "+language, instructions)
                    self.assertIn("what cannot be determined", instructions)
                    approved = dict(body, consent=True, approval_id=preview["approval_id"])
                    result = (await self.client.post("chat", json=approved)).json()
                    model.assert_awaited_once_with("auto", instructions, preview["prompt"])
                    self.assertEqual(result["answer"], answer)
                    self.assertIn(warning, result["verification"])
                    self.assertIn(limit, result["evidence"]["limits"][0])
                    self.assertEqual(result["evidence"]["items"], [])
                    self.assertNotIn("confirmed", result["evidence"])

    async def test_function_timeout_does_not_commit_and_requires_a_new_review(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        with patch.object(self.api.mac_ai, "codex_answer",
                          side_effect=[TimeoutError(),httpx.ReadTimeout("hidden endpoint"),"Retry [L4]"]) as model:
            for _ in range(2):
                body = await approve_card(self, **self.body(CLOUD, locale="en"))
                reply = await self.client.post("chat", json=body)
                self.assertEqual(reply.status_code, 504)
                self.assertIn("timed out", reply.json()["detail"])
                self.assertNotIn("hidden", reply.text)
                self.assertEqual(self.api.guide.history(self.bid)["turns"], [])
                self.assertEqual((await self.client.post("chat", json=body)).status_code, 409)
            body = await approve_card(self, **self.body(CLOUD))
            self.assertEqual((await self.client.post("chat", json=body)).status_code, 200)
            self.assertEqual(model.await_count, 3)
        self.assertFalse(self.api.guide.reviews.sending)

    async def test_model_result_cannot_follow_a_replaced_artifact(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        path = self.api.store.path(self.bid)

        async def replace(*args):
            path.write_bytes(b"x"*path.stat().st_size)
            return "A late answer [L4]"

        with patch.object(self.api.mac_ai, "codex_answer", side_effect=replace):
            body = await approve_card(self, **self.body(CLOUD))
            reply = await self.client.post("chat", json=body)
        self.assertEqual(reply.status_code, 409)
        self.assertEqual(self.api.guide.history(self.bid)["turns"], [])

    async def test_same_bytes_and_filename_in_another_project_are_not_the_same_reference(self):
        item = self.api.store.binary(self.bid)
        other_project = self.api.store.create_project("Museum")["id"]
        twin = self.api.store.import_binary(other_project, item["name"], self.api.store.path(self.bid).read_bytes())
        self.api.store.update_binary(twin["id"], "ready", item["metadata"])
        self.assertEqual(twin["sha256"], self.digest)
        self.assertNotEqual(twin["id"], self.bid)
        proof = (await self.client.post("chat", json=self.body())).json()["evidence"]
        check = {key:proof[key] for key in ("file","items","origin")}
        self.assertTrue((await self.client.post("check/"+self.bid, json=check)).json()["bound"])
        crossed = (await self.client.post("check/"+twin["id"], json=check)).json()
        self.assertFalse(crossed["bound"])
        self.assertFalse(any(crossed["matches"]))

    async def test_selected_proof_rejects_forged_owner_and_an_engine_switch(self):
        card = (await self.client.get(f"context/{self.bid}/{ADDRESS}?selection=true")).json()
        self.assertEqual(card["project_id"], self.api.store.binary(self.bid)["project_id"])
        selection = card["origin"]["key"]
        reply = (await self.client.post("chat", json=self.body(selection=selection))).json()
        proof = reply["evidence"]
        check = {key:proof[key] for key in ("file","items","origin")}
        self.assertEqual(card["origin"], proof["origin"])
        self.assertEqual(proof["origin"]["engine"], self.api.health()["engine"])
        url = "check/"+self.bid
        altered = dict(check, origin=dict(proof["origin"],owner=OTHER))
        self.assertFalse((await self.client.post(url, json=altered)).json()["bound"])
        altered = dict(check, items=[dict(proof["items"][1],address=OTHER)])
        self.assertFalse((await self.client.post(url, json=altered)).json()["bound"])
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        request = self.body(CLOUD, selection=selection)
        prepared = (await self.client.post("preview", json=dict(request,consent=False))).json()
        for local in (self.bid,self.digest,card["project_id"],selection):
            self.assertNotIn(local, prepared["prompt"])
        with patch.object(self.api.mac_ai, "codex_answer", side_effect=AssertionError) as model:
            self.api.store.update_binary(self.bid, "ready", {"analysis_engine":"older build"})
            self.assertFalse((await self.client.post(url, json=check)).json()["bound"])
            for route, data in [("preview",dict(request,consent=False)),
                                ("chat",dict(request,approval_id=prepared["approval_id"]))]:
                self.assertEqual((await self.client.post(route, json=data)).status_code, 409)
            model.assert_not_awaited()
        self.api.store.update_binary(self.bid, "ready", {"format":"ELF"})
        archived = (await self.client.get(f"context/{self.bid}/{ADDRESS}?selection=true")).json()
        self.assertIsNone(archived["origin"]["engine"])
        self.assertFalse((await self.client.post(url, json=check)).json()["bound"])

    async def test_suggestions_are_conditional_preserve_conflicts_and_require_local_evidence(self):
        self.api.store.save_setting("copilot", CLOUD)
        await self.change(0, False)
        posts = "../binaries/"+self.bid+"/annotations"
        original = {"address":ADDRESS,"name":"fare","comment":"Раньше 🧾","bookmark":True}
        await self.client.post(posts, json=original)
        answers = ["Adds 35 [L4]", "Subtracts 35 [L4]", "Confirmed [L999]"]
        proofs = []
        with patch.object(self.api.mac_ai, "codex_answer", side_effect=answers):
            for claim in answers:
                request = await approve_card(self, **self.body(CLOUD))
                response = (await self.client.post("chat", json=request)).json()
                self.assertEqual(response["answer"], claim)
                self.assertNotIn("confirmed", response["evidence"])
                proofs.append({k:response["evidence"][k] for k in ("file","origin","items")})
                self.assertEqual(self.api.store.annotations(self.bid)[0]["comment"], original["comment"])
        self.assertEqual(proofs[0], proofs[1])  # Two opposite hypotheses can cite the same row.
        self.assertEqual(proofs[2]["items"], [])
        edited = dict(original, comment=original["comment"]+" · Гипотеза [L4]")
        save = {"expected":original,"note":edited,"suggestion":proofs[0]}
        unsupported = dict(save, suggestion=proofs[2])
        self.assertEqual((await self.client.post(posts, json=unsupported)).status_code, 422)
        self.assertEqual((await self.client.post(posts, json=dict(save,note=dict(edited,address=OTHER)))).status_code,409)
        self.api.store.cache(self.digest, self.card_key, dict(example_card(),pseudocode="return 0;"))
        self.assertEqual((await self.client.post(posts, json=save)).status_code,409)
        self.api.store.cache(self.digest, self.card_key, example_card())
        self.assertEqual((await self.client.post(posts, json=save)).json(), edited)
        self.assertEqual((await self.client.post(posts, json=save)).status_code,409)
        undo = {"note":original,"expected":edited}
        self.assertEqual((await self.client.post(posts, json=undo)).json(), original)
        self.assertEqual((await self.client.post(posts, json=save)).status_code,200)
        other = dict(edited,comment="Другой редактор")
        await self.client.post(posts,json=other)
        self.assertEqual((await self.client.post(posts, json=undo)).status_code,409)
        self.assertEqual(self.api.store.annotations(self.bid)[0]["comment"], other["comment"])

    async def test_migration_retains_settings_and_history_but_never_authorizes_automatically(self):
        previous = self.api.store
        previous.save_setting("copilot", CLOUD)
        with previous.db() as db:
            for role,text in (("user","prior question"),("assistant","prior answer"),
                              ("user","private lookup"),("assistant","Локальная справка · без ИИ\nprivate result")):
                db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                           (self.bid,role,text,1))
            db.execute("""INSERT INTO guide_report(binary_id,total,links,warning,overview)
                          VALUES(?,?,?,?,?)""",(self.bid,2,1,0,"prior overview"))
        migration = runpy.run_path(str(ROOT/"port/migrate.py"))["copy_library"]
        original = previous.root/"library.sqlite3"
        checksum = hashlib.sha256(original.read_bytes()).digest()
        folder = previous.root.parent/"copy"
        self.assertEqual(migration(previous.root,folder),1)
        copy = previous.__class__(folder)
        self.assertEqual(copy.setting("copilot"),CLOUD)
        self.api.store = self.api.guide.store = copy
        self.assertEqual((await self.client.get("privacy")).json(),LOCK)
        self.assertEqual((await self.client.get("config")).json(),OFFLINE)
        history = (await self.client.get("history/"+self.bid)).json()
        self.assertEqual([m["content"] for m in history[:2]],["prior question","prior answer"])
        self.assertEqual((await self.client.post("chat",json=self.body(CLOUD))).status_code,422)
        self.assertEqual((await self.client.post("chat",json=self.body())).status_code,200)
        await self.program_turn(message="offline-query")
        await self.change(0,False)
        self.assertEqual((await self.client.get("config")).json(),CLOUD)
        captured = []
        async def simulate(model, instructions, prompt, schema=None):
            captured.append(json.loads(prompt))
            return json.dumps({"answer":"model reply","sources":[],"memory":"note from model"})
        with patch.object(self.api.mac_ai,"executable",return_value="unused"), \
                patch.object(self.api.mac_ai,"codex_answer",side_effect=simulate):
            await self.program_turn(recipient="codex")
            await self.program_turn(recipient="codex",include_history=True)
            await self.program_turn(recipient="codex")
        for pos in (0,2):
            self.assertEqual(captured[pos]["conversation"],{})
            self.assertEqual(captured[pos]["prior_file_overview"],"")
            self.assertNotIn("prior ",json.dumps(captured[pos]))
        with_history = captured[1]
        self.assertEqual(with_history["prior_file_overview"],"prior overview")
        self.assertIn(["assistant","prior answer"],with_history["conversation"]["recent"])
        all_prompts = json.dumps(captured,ensure_ascii=False)
        for phrase in ("private lookup","private result","offline-query","Локальная справка",
                       "local-only-id","not-approved"):
            self.assertNotIn(phrase,all_prompts)
        await self.change(1,True)
        self.assertEqual(copy.setting("copilot"),CLOUD)
        self.assertEqual((await self.client.get("history/"+self.bid)).json()[:4],history)
        self.assertEqual(hashlib.sha256(original.read_bytes()).digest(),checksum)

    async def test_operating_locally_does_not_schedule_a_cloud_action(self):
        await self.change(0,False)
        self.assertEqual((await self.client.get("config")).json(),OFFLINE)
        spec = dict(kind="ask",message="fare",recipient="offline",consent=True,include_history=True)
        self.assertEqual((await self.client.post(self.path,json=spec)).status_code,422)
        await self.change(1,True)
        self.assertEqual((await self.client.post("chat",json=self.body())).status_code,200)
        await self.program_turn(kind="full")
        await self.change(2,False)
        self.assertFalse(self.api.guide.provider_jobs)

    async def test_local_explanation_matches_actual_line_and_instruction(self):
        reply = (await self.client.post("chat",json=self.body())).json()
        self.assertIn("Строка 4",reply["answer"])
        self.assertIn("35 (0x23)",reply["answer"])
        card, source, asm = reply["evidence"]["items"]
        self.assertEqual(card["address"],ADDRESS)
        self.assertEqual(source,{"kind":"source","line":4,"text":"  return count + 0x23;","address":ADDRESS})
        self.assertEqual(asm,{"kind":"asm","source_line":4,"instruction":"0x1004",
                              "text":"ADD EAX,0x23","address":ADDRESS})
        history = self.api.guide.history(self.bid)["turns"]
        self.assertEqual(history[-1]["coverage"]["evidence"],reply["evidence"])
        self.assertNotIn("83 c0 23",json.dumps(reply))
        self.assertNotIn("local-only-id",json.dumps(reply))
        # A stale token, unrecognised address, or comment gives no line attribution.
        for fields in ({"column":2},{"kind":"comment"},{"text":"returns"},{"address":"0x9090"}):
            detail = example_card()
            detail["line_map"][0].update(fields)
            self.api.store.cache(self.digest,self.card_key,detail)
            reply = (await self.client.post("chat",json=self.body())).json()
            self.assertNotIn("Строка 4",reply["answer"])
            self.assertEqual(reply["evidence"]["items"],[card])
        detail = example_card()
        detail["address"] = "0x9000"
        with self.assertRaises(ValueError):
            self.api.copilot.offline_help(OFFLINE, self.api.copilot.ChatRequest(**self.body()), detail)
        with patch.object(self.api, "function_detail", return_value=detail):
            self.assertEqual((await self.client.post("chat",json=self.body())).status_code,422)

    async def test_mismatched_cached_card_and_refresh_never_reach_chat(self):
        detail = dict(example_card(), address="0x9000")
        self.api.store.cache(self.digest, self.card_key, detail)
        # An explicit chat may request a fresh card. Simulate the worker also
        # returning the wrong address without ever starting a real analyzer.
        with patch.object(self.api.pool, "session") as session, patch.object(self.api.mac_ai, "ask") as ask:
            session.return_value.request = AsyncMock(return_value=detail)
            response = await self.client.post("chat",json=self.body())
            self.assertEqual(response.status_code,409)
            session.assert_called_once_with(self.bid)
            session.return_value.request.assert_awaited_once_with("detail",address=ADDRESS)
            ask.assert_not_awaited()
        self.assertFalse(self.api.guide.history(self.bid)["turns"])

    async def test_verify_current_bytes_and_rows_without_running_analyzer(self):
        reply = (await self.client.post("chat",json=self.body(locale="en"))).json()
        url = "check/"+self.bid
        items = reply["evidence"]["items"]
        bound = dict(file=self.digest,items=items)
        good = (await self.client.post(url,json=bound)).json()
        self.assertEqual(good,{"bound":True,"file_matches":True,"matches":[True,True,True]})
        sheet = (await self.client.post(url,json=dict(bound,worksheet=True))).json()["worksheet"]
        self.assertIn("Pseudocode line 4", sheet)
        self.assertIn("0x1004",sheet)
        for private in ["fare", "return count", "Museum", self.digest, self.bid, "ADD EAX", "Локальная"]:
            self.assertNotIn(private, sheet)
        self.assertNotIn("worksheet",(await self.client.post(url,json=dict(items=items,worksheet=True))).json())
        self.assertFalse((await self.client.post(url,json=dict(items=items))).json()["bound"])
        changed = dict(file=self.digest,items=[
            dict(items[0],name="wrong"),dict(items[1],line=2),dict(items[2],source_line=1)])
        self.assertEqual((await self.client.post(url,json=changed)).json()["matches"],[False]*3)
        self.assertNotIn("worksheet",(await self.client.post(url,json=dict(changed,worksheet=True))).json())
        wrong = (await self.client.post(url,json=dict(bound,file="a"*64))).json()
        self.assertFalse(wrong["file_matches"])
        self.assertEqual(wrong["matches"],[False]*3)
        program = (await self.program_turn(kind="overview"))["coverage"]["evidence"]
        program_items = dict(file=program["file"], items=program["items"])
        match = (await self.client.post(url,json=program_items)).json()
        self.assertTrue(all(match["matches"]))
        edge = next(row for row in program["items"] if row["kind"]=="edge")
        edge["target_name"]="old label"
        self.assertIn(False,(await self.client.post(url,json=program_items)).json()["matches"])
        self.assertEqual((await self.client.post(url,json={"items":items*5})).status_code,422)
        self.api.store.cache(self.digest,self.card_key,dict(example_card(),pseudocode="return 2;"))
        self.assertEqual((await self.client.post(url,json=bound)).json()["matches"],[True,False,False])
        p=self.api.store.path(self.bid)
        p.write_bytes(b"x"*p.stat().st_size)
        self.assertEqual((await self.client.post(url,json=bound)).json(),
                         {"bound":False, "file_matches":False, "matches":[False]*3})

    async def test_english_card_examples_and_ambiguous_or_malformed_evidence(self):
        card = example_card()
        reply = (await self.client.post("chat", json=self.body(locale="en",message="Explain simply"))).json()
        self.assertIn("Line 4. Add 35 (0x23) to count", reply["answer"])
        self.assertIn("no code run", reply["answer"])
        self.assertIn("10 + 35 = 45", reply["answer"])
        self.assertNotRegex(reply["answer"], "[А-Яа-я]")
        for topic, present, absent in (("What inputs does it take?", "Parameters", "Calls within"),
                                        ("What functions does it call?", "Calls within", "Parameters")):
            turn = (await self.client.post("chat", json=self.body(locale="en", message=topic))).json()
            self.assertIn(present, turn["answer"])
            self.assertNotIn(absent, turn["answer"])
        card["instructions"].append({"address":"0X01004","text":"Different row"})
        proof = self.api.mac_ai.result("0x1004 [0x1000#L95]", card, locale="en")["evidence"]
        self.assertEqual(proof["items"], [])
        self.assertEqual(proof["unmatched"], ["0x1004"])
        card["line_map"].append(dict(card["line_map"][0],address=ADDRESS))
        self.api.store.cache(self.digest,self.card_key,card)
        fresh = (await self.client.post("chat",json=self.body(locale="en"))).json()
        self.assertNotIn("Line 4.", fresh["answer"])
        self.assertEqual([i["kind"] for i in fresh["evidence"]["items"]],["function"])
        program = await self.program_turn(locale="en",kind="full")
        self.assertIn("2 of 2", program["content"])
        self.assertNotRegex(program["content"], "[А-Яа-я]")
        with self.api.store.db() as db:
            memory, _ = sys.modules[PACKAGE+".program"].memory_for(db,self.bid,"fare")
        self.assertEqual(memory["messages_on_file"],0)

    async def test_only_sent_rows_and_addresses_are_accepted_as_model_references(self):
        detail = example_card()
        detail["instructions"] += [{"address":hex(0x8000+n),"text":"NOP"} for n in range(180)]
        detail["pseudocode"] += "z"*25000 + "\nreturn absent;"
        model = self.api.mac_ai.result
        result = model("0X00001000 [L4] 0x1004 0x80b3 0xdead [L7] [L8] [L1]", detail)
        self.assertEqual(result["citations"],[
            {"address":ADDRESS,"in_context":True}, {"address":"0x1004","in_context":True},
            {"address":"0x80b3","in_context":False}, {"address":"0xdead","in_context":False}])
        proof = result["evidence"]
        self.assertEqual([x["kind"] for x in proof["items"]],["function","source","asm"])
        self.assertEqual(proof["unmatched"],["0x80b3","0xdead","L7","L8","L1"])
        short = model("[L4] 0x1004",detail,short=True)
        self.assertEqual(short["citations"],[{"address":"0x1004","in_context":False}])
        self.assertEqual([x["kind"] for x in short["evidence"]["items"]],["source"])
        truncated = model("x"*65536 + " 0x1000 [L4]",detail)
        self.assertEqual(truncated["citations"],[])
        self.assertEqual(truncated["evidence"]["items"],[])
        empty = model("No reference",detail)
        self.assertEqual(empty["evidence"]["items"],[])
        self.assertEqual(empty["citations"],[])
        self.assertEqual(model("0x10000000000000000",detail)["citations"],[])
        self.assertEqual(model("[L0]",detail)["evidence"]["items"],[])

    async def test_partial_line_never_creates_a_clickable_quote(self):
        detail = example_card()
        for cutoff,short in ((6000,True),(24000,False)):
            detail["pseudocode"] = " "* (cutoff-4)+"\nreturn unavailable;"
            result = self.api.mac_ai.result("[L2]",detail,short=short)
            self.assertEqual(result["evidence"]["items"],[])
            self.assertEqual(result["evidence"]["unmatched"],["L2"])

    async def test_program_notes_never_invent_a_source(self):
        # A hexadecimal constant in prose and a previous note are not citations.
        index = {"name":"main","address":OTHER,"size":8,"calls":[],"imports":[]}
        deck = [[OTHER,"main",[]]]
        supplied = [dict(index,code="return 45;",incomplete=False)]
        sources, proof = self.api.copilot.program_evidence(
            {"answer":"0x2000","sources":[ADDRESS,"0x20000000000000000",None]},deck,supplied,False)
        self.assertEqual(sources,[])
        self.assertEqual(proof["items"],[])
        self.assertIn(ADDRESS,proof["unmatched"])
        sources, proof = self.api.copilot.program_evidence(
            {"answer":"Count","sources":["0X00002000",OTHER]},deck,[],False)
        self.assertEqual(sources,[OTHER])
        self.assertEqual(proof["items"],[{"kind":"index","address":OTHER,"name":"main"}])
        cited = {"answer":"[0x2000#L1] [0x1000#L1] [0x2000#L3]", "sources":[OTHER]}
        _, proof = self.api.copilot.program_evidence(cited,deck,supplied,False)
        self.assertEqual(proof["items"][-1],{"kind":"source","address":OTHER,
                                              "line":1,"text":"return 45;"})
        self.assertEqual(proof["unmatched"],["0x1000#L1","0x2000#L3"])
        _, proof = self.api.copilot.program_evidence(cited,deck,[dict(supplied[0],code_offset=200)],False)
        self.assertEqual([item["kind"] for item in proof["items"]],["excerpt"])
        await self.change(0,False)
        replies = [
            {"answer":"One","sources":[ADDRESS],"memory":"summary"},
            {"answer":"Number 0x1000","sources":["0xffff"],"memory":"summary"},
            {"answer":"Nothing cited","sources":[],"memory":""}]
        with patch.object(self.api.mac_ai,"executable",return_value="unused"), \
                patch.object(self.api.mac_ai,"codex_answer",side_effect=[json.dumps(r) for r in replies]):
            valid = await self.program_turn(recipient="codex",kind="overview")
            self.assertEqual(valid["refs"],[ADDRESS])
            invalid = await self.program_turn(recipient="codex",kind="overview")
            self.assertEqual(invalid["refs"],[])
            self.assertEqual(self.api.guide.status(self.bid)["refs"],[])
            missing = await self.program_turn(recipient="codex")
            self.assertEqual(missing["refs"],[])
            self.assertEqual(missing["coverage"]["evidence"]["items"],[])

    async def test_graph_links_match_the_file_and_reject_unknown_focus(self):
        local = await self.program_turn(message="fare")
        proof = local["coverage"]["evidence"]
        self.assertEqual(proof["items"][1],{"kind":"edge","address":OTHER,
            "target":ADDRESS,"name":"main","target_name":"fare"})
        history = self.api.guide.history(self.bid)
        for stale in ("0xffff","0x1001"):
            with self.assertRaises(ValueError):
                await self.api.copilot.program_help(graph(),"ask","main",stale,lambda *_:None)
        self.assertEqual(history,self.api.guide.history(self.bid))


if __name__ == "__main__":
    unittest.main()
