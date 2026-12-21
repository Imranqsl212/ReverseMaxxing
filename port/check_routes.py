"""Exercise the Studio RC 1 implementations of 1.5 endpoints on disposable libraries.
Use the new bundle's Python with -BS and arguments OLD.app NEW.app.
Only successful requests count. Store method patterns, never request content.
"""
from pathlib import Path
import argparse
import json
import re
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from check_app import LocalAPI, check, run, start
from check_compat import verify

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/"tools/mac"), str(ROOT/"tests")]
from compatibility import normalize, routes


def window_evidence(destination, scratch, steps, completed):
    """Keep only named UI captures, never the library, environment or process log."""
    if destination is None:
        return
    captures=[]
    for name in dict.fromkeys([*steps, "failed"]):
        if not re.fullmatch("[a-zA-Z0-9_-]{1,90}", name):
            continue
        images=list(scratch.glob("build/ui-*/"+name+".png"))
        if len(images)!=1:
            continue
        image=images[0]
        if image.is_symlink() or not image.resolve().is_relative_to(scratch.resolve()):
            continue
        data=image.read_bytes()
        if data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB\x60\x82"):
            with (destination/image.name).open("xb") as out:
                out.write(data)
            captures.append(name)
    with (destination/"window.json").open("x",encoding="utf8") as out:
        json.dump(dict(completed=completed,steps=len(steps),screens=captures),out,indent=2)
        out.write("\n")


def exercise(old, new, evidence=None):
    if evidence is not None:
        evidence.mkdir(parents=True, exist_ok=False, mode=0o700)
    resources = new.resolve()/"Contents/Resources"
    sys.path.insert(0,str(resources/"packages"))
    import httpx
    import test_public
    original = routes(old)
    current = set(map(normalize,routes(new)))
    targets = [key for key in original if normalize(key) in current]
    patterns = {key:re.compile("[^/]+".join(map(re.escape, normalize(key).split("{}"))))
                for key in targets}
    hits = {key:set() for key in targets}

    def record(method, path, source):
        key = method + " " + path.split("?",1)[0]
        for name, pattern in patterns.items():
            if pattern.fullmatch(key):
                hits[name].add(source)
                break

    send = httpx.AsyncClient.send
    async def tracked_request(self, request, *args, **kwargs):
        response = await send(self,request,*args,**kwargs)
        if response.is_success and request.url.path.startswith("/api/"):
            record(request.method, request.url.path, "service")
        return response

    with patch.object(httpx.AsyncClient,"send", tracked_request):
        suite = unittest.defaultTestLoader.loadTestsFromModule(test_public)
        check(unittest.TextTestRunner(verbosity=0).run(suite).wasSuccessful(), "Offline tests failed")

    request = LocalAPI.request
    def tracked_local(self,path,method="GET",**kwargs):
        response = request(self,path,method,**kwargs)
        if not kwargs.get("anonymous") and kwargs.get("expected",200)==200:
            record(method,"/api"+path,"package")
        return response

    with patch.object(LocalAPI,"request",tracked_local):
        with tempfile.TemporaryDirectory() as temp, start(resources,Path(temp)) as api:
            project = api.request("/projects","POST",document={"name":"Coverage"})
            path = "/projects/"+project["id"]
            api.request(path+"/layout","PUT",document={"layout":{"sidebar":True}})
            check(api.request(path)["layout"]["sidebar"],"Layout lost")
            translation = api.request("/assembly","POST",document={
                "architecture":"arm64","source":"add w0, w0, w1\nret"})
            check("compute(" in translation["code"],"C listing missing")
            for extra, expected in [({"preview":"example"},"0x82"),
                                    ({"calculation":{"value_id":"line:1","inputs":{"input:w0":"30","input:w1":"12"}}},"0x2a")]:
                text = api.request("/assembly","POST",document={
                    "architecture":"arm64","source":"add w0, w0, w1\nret", **extra})
                check(text["calculation"]["solutions"][0]["value"] == expected, "Incorrect sum")
            draft = {"operations":[],"data":"414243","language":"c"}
            saved = api.request(path+"/pipeline-draft","PUT",
                                document={"expected_revision":0,"pipeline":draft})
            check(saved == api.request(path+"/pipeline-draft"),"New draft not readable")
            check(saved["pipeline"]==api.request(path+"/pipeline"),"Legacy draft differs")
            # Write only provider metadata in the disposable home, without a key or provider call.
            privacy = api.request("/copilot/privacy")
            check(privacy["local_only"] and privacy["revision"]==0,"New library must start offline")
            opened = api.request("/copilot/privacy","PUT",document={"local_only":False,"consent":True,"revision":0})
            config = api.request("/copilot/config","PUT",
                                 document={"model":"test-placeholder","provider":"gpt"})
            check(api.request("/copilot/config")==config,"Incorrect configuration")
            closed = api.request("/copilot/privacy","PUT",document={"local_only":True,"revision":opened["revision"]})
            check(closed["local_only"] and api.request("/copilot/config")["provider"]=="offline",
                  "Assistant did not return to offline mode")
            demo = resources/"examples/tickets"
            upload = api.request(path+"/binaries","POST",upload=(demo.name,demo.read_bytes()))
            bid = upload["binary"]["id"]
            binary = "/binaries/" + bid
            task = upload["job"]["id"]
            check(api.request("/jobs/"+task+"/cancel","POST")["cancelled"],"Task was not cancelled")
            job = next(j for j in api.request("/jobs") if j["id"]==task)
            check(job["status"]=="interrupted","Incorrect job state")
            api.request(binary+"/analyze","POST")
            api.wait_for_file(bid)
            address = next(row["address"] for row in api.request(binary+"/functions")
                           if row["name"]=="admission")
            api.request(binary+"/annotations","PUT",document={"address":address,"comment":"Museum"})
            context = api.request("/copilot/context/"+bid+"/"+address)
            check(context["annotation"]["comment"]=="Museum" and context["pseudocode"],"Preview mismatch")
            classic = api.request("/copilot/context/"+bid+"/"+address+"?legacy=true")
            check("bytes" in classic["instructions"][0] and "pcode" in classic["instructions"][0]
                  and "bytes" not in context["instructions"][0] and "pcode" not in context["instructions"][0]
                  and classic["annotation"]==context["annotation"] and classic["operations"],
                  "Local and model previews must stay separate")
            api.request("/copilot/chat","POST",expected=422,document={
                "binary_id":bid,"address":address,"message":"Example","recipient":config,"consent":False})
            check(not api.request("/copilot/history/"+bid),"Declined chat left history")
            local = {"provider":"offline","model":"guide","endpoint":"На этом Mac"}
            check(api.request("/copilot/config","PUT",document=local)==local, "Local help unavailable")
            reply = api.request("/copilot/chat","POST",document={
                "binary_id":bid,"address":address,"message":"Как читать эту функцию?",
                "mode":"MENTOR","recipient":local,"consent":True})
            check("Локальная справка" in reply["answer"] and "admission" in reply["answer"] and
                  reply["citations"][0]["address"]==address,"Wrong local answer")
            check(len(api.request("/copilot/history/"+bid))==2,"Missing local history")
            guide = "/copilot/program/"+bid
            api.request(guide,"POST",document={"kind":"index"})
            check(not api.request(guide+"/stop","POST")["busy"],"Indexing didn't stop")
            for mode in ("overview","full","ask"):
                payload = {"kind":mode,"recipient":"offline","consent":True}
                if mode=="ask":
                    payload.update(message="admission", address=address)
                api.request(guide,"POST",document=payload)
                end = time.monotonic() + 90
                while api.request(guide)["busy"]:
                    check(time.monotonic()<end,"Local help did not finish")
                    time.sleep(0.1)
                answer = api.request(guide+"/history")["turns"][-1]
                check(answer["kind"]=="offline_"+mode and "Локальная справка" in answer["content"]
                      and answer["refs"],"Missing local program history")
            print("Package: overview, full graph, question and saved citations OK",flush=True)
            print("Package: draft, provider settings, cancel and retry, annotation, preview, "
                  "consent denial and guide stop OK",flush=True)
        verify(new)
        record("WS","/api/events","package")
        run(new)
    # The legacy Run and Stop requests require an attached WASI client. Test
    # their effects on an actual WebKit worker in the native app. A refused
    # request or an unavailable runner cannot produce these success markers.
    with tempfile.TemporaryDirectory(prefix="studio-window-") as temp:
        try:
            ui = subprocess.run([new.resolve()/"Contents/MacOS/ReverseMaxxing","--self-check","--check-mac-demo"],
                                cwd=temp,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=400)
        except subprocess.TimeoutExpired as error:
            lines=(error.output or b"").decode("utf-8", "replace").splitlines()
            window_evidence(evidence, Path(temp), [s[8:] for s in lines if s.startswith("Checked ")], False)
            raise
        steps = [s[8:] for s in ui.stdout.splitlines() if s.startswith("Checked ")]
        window_evidence(evidence, Path(temp), steps, ui.returncode==0 and "GUI CHECK OK" in ui.stdout)
        print("WebKit",len(steps),"steps",", ".join(steps),flush=True)
        check(ui.returncode==0 and "GUI CHECK OK" in ui.stdout,"Window check failed after "+str(steps[-1:]))
        check({"javascript","lua","c","cpp","python","java","rust","output","running","stopped"}<=set(steps),
              "The packaged editor did not exercise Run and Stop")
        check({"profile","dock","pinned","manifest","program-answer","sum","lldb-disabled",
               "lldb-stop","lldb-exit","draft-checked","context-15","runtime-results"}<=set(steps), "Window coverage incomplete")
        check({"course-complete","course-return","kit-verified","quit-warning","quit-cancelled",
               "groups-restored","privacy-locked","proof-asm","proof-source","restored-again",
               "source-link","source-return"}<=set(steps), "Missing Studio window scenarios")
        log, = Path(temp).glob("build/ui-*/analysis.log")
        observed = set()
        for line in log.read_text(errors="replace").splitlines():
            if line.startswith("UI ROUTE "):
                method, pattern = line[9:].split(" ",1)
                observed.add(method+" "+normalize(pattern))
                record(method,pattern,"window")
        check({"POST /api/solver/run","POST /api/solver/{}/stop"} <= observed,
              "The window did not make both editor requests")
        print("Distinct successful HTTP templates in WebKit",len(observed),flush=True)
    for key in targets:
        print(key, " / ".join(sorted(hits[key])) or "UNTESTED")
    missing = [key for key in targets if not hits[key].intersection({"window","package"})]
    print(f"Successful packaged route exercises {len(targets)-len(missing)}/{len(targets)}. "
          f"Old methods without a route {len(original)-len(targets)}.")
    check(not missing,"Unexercised methods: " + ", ".join(missing))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old",type=Path)
    parser.add_argument("new",type=Path)
    parser.add_argument("--evidence",type=Path,help="Keep private WebKit screenshots in a new folder")
    args = parser.parse_args()
    exercise(args.old,args.new,args.evidence)
