"""Test packaged 1.5-compatible events, debugger and shutdown on the add35 example.
Use the new app's Contents/Resources/python/bin/python3.12 -BS port/check_compat.py NEW.app.
"""
from pathlib import Path
import json
import sys
import tempfile
import time

from check_app import check, start


def wait(api, path, state):
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        row = api.request(path)
        if row["state"] == state:
            return row
        time.sleep(.1)
    raise RuntimeError(f"Expected {state}, got {row['state']}")


def debug(api, bid):
    root = "/debug/sessions"
    spec = {"binary_id":bid,"environment":"local","consent":True}
    api.request(root, "POST", document={**spec,"consent":False}, expected=422)
    first, second = [api.request(root, "POST", document=spec)["id"] for _ in range(2)]
    api.request(root, "POST", document=spec, expected=409)
    check([row["id"] for row in api.request(root)] == [first,second], "Missing session")
    path = root + "/" + first
    api.request(path+"/action","POST",document={"action":"launch"},expected=422)
    check(api.request(path)["state"]=="loaded", "Launch was not declined")
    points = path+"/breakpoints"
    for func in ["main","add35"]:
        point = api.request(points, "POST", document={"location":func})
        check(api.request(path)["breakpoints"]==[point], "Wrong breakpoint")
        if func == "main":
            api.request(points+"/"+str(point["number"])+"/remove","POST")
        else:
            for enabled in (False, True):
                changed = api.request(points,"POST",document={"location":func,"enabled":enabled})
                check(changed == {**point,"enabled":enabled}, "Source breakpoint update lost its number")
    api.request(path+"/action","POST",document={"action":"launch","consent":True})
    stopped = wait(api,path,"stopped")
    check("add35" in stopped["frame"]["func"] and stopped["threads"], "No add35 frame")
    check(stopped["frame"] == stopped["stack"][0] and stopped["frame"]["fullname"] == "demo.c",
          "Missing source reference")
    check(all(frame["level"] == i and frame["addr"] is None for i, frame in enumerate(stopped["stack"])),
          "Frame numbering")
    check(stopped["threads"][0]["selected"] and stopped["threads"][0]["frame"] == stopped["frame"],
          "Missing selected thread")
    check(all(isinstance(t["name"],str) and t["state"] == "stopped" for t in stopped["threads"]),
          "Thread names or states missing")
    check(stopped["modules"] and all(m["name"] and m["base"] is None for m in stopped["modules"]),
          "Module list missing")
    check(stopped["breakpoints"][0]["number"] == point["number"] and
          stopped["breakpoints"][0]["hits"] == 1 and stopped["breakpoints"][0]["enabled"],
          "Breakpoint number or hit count missing")
    api.request(path+"/action","POST",document={"action":"continue"})
    result = wait(api,path,"exited")
    check(result["exit_code"]==0 and "100" in "".join(result["output"]), "Wrong result")
    check(api.request(root+"/"+second)["state"]=="loaded", "Second session changed")
    rows = api.request(path+"/events")
    check({"loaded","breakpoint","stopped","exited"} <= {e["kind"] for e in rows}, "Lost events")
    check(any(e["kind"]=="stopped" and e["payload"]["frame"]==stopped["frame"] for e in rows),
          "Missing live source position")
    check(any(e["kind"]=="breakpoint" and e["payload"].get("func")=="add35"
              and not e["payload"]["enabled"] for e in rows), "Missing breakpoint change")
    check(all(set(r["payload"]) <= {"count","stops"} for r in api.request("/debug/events")["entries"]),
          "Live details leaked to the library journal")
    check(api.request(path+"/events?limit=1&after="+str(rows[0]["sequence"]))==rows[1:2],"Cursor")
    for key in [first,second]:
        api.request(root+"/"+key+"/close","POST")
    check(not api.request(root), "Sessions stayed open")
    check(api.request(path+"/events")[-1]["kind"]=="closed", "Missing close event")
    print("LLDB 1.5 API: two sessions, consent, breakpoints, stack, thread, exit 100, history OK", flush=True)
    return path+"/events", api.request(path+"/events")


def verify_service(resources, folder):
    sys.path.insert(0,str(resources/"packages"))
    from websockets.sync.client import connect
    from websockets.exceptions import ConnectionClosedError
    with start(resources,folder) as api:
        url = f"ws://127.0.0.1:{api.port}/api/events"
        options = dict(proxy=None,origin=f"http://127.0.0.1:{api.port}")
        with connect(url,**options) as ws:
            ws.send('{"token":"invalid"}')
            try:
                ws.recv(timeout=5)
            except ConnectionClosedError as exc:
                check(exc.rcvd.code == 1008, "Wrong rejection code")
            else:
                raise RuntimeError("Unauthenticated stream")
        with connect(url,**options) as ws:
            ws.send(json.dumps({"token":api.token}))
            def receive():
                return json.loads(ws.recv(timeout=10))
            check(receive()["type"]=="connected","Subscription not confirmed")
            pid = api.request("/projects","POST",document={"name":"Test"})["id"]
            demo = resources/"examples/add35-arm64"
            bid = api.request(f"/projects/{pid}/binaries","POST",
                              upload=(demo.name,demo.read_bytes()))["binary"]["id"]
            api.wait_for_file(bid)
            events = []
            while not events or events[-1]["type"] != "binary":
                events.append(receive())
            check([e["status"] for e in events if e["type"]=="job" and e["binary_id"]==bid]
                  == ["running","done"] and events[-1]["binary_id"]==bid,"Wrong update order")
            print("WebSocket 1.5 API: authorization, job progress, completion OK",flush=True)
            journal = debug(api,bid)
            check(api.request("/shutdown","POST")["stopping"],"Shutdown refused")
            kinds = set()
            while True:
                event = receive()
                if event["type"] == "shutdown":
                    break
                if event["type"] == "debug":
                    check(isinstance(event.get("sequence"),int) and event["created"]>0,
                          "Cannot correlate live and saved events")
                    if event["kind"]=="stopped":
                        check("add35" in event["payload"]["frame"]["func"],"Missing live WebSocket position")
                    kinds.add(event["kind"])
            check({"loaded","closed","stopped","exited"} <= kinds,"Lost socket transitions")
    print("WebSocket 1.5 API: LLDB updates and service shutdown OK")
    return journal


def verify(bundle):
    resources = bundle.resolve()/"Contents/Resources"
    with tempfile.TemporaryDirectory() as temp:
        path, saved = verify_service(resources, Path(temp))
        with start(resources, Path(temp)) as api:
            check(api.request(path) == saved, "History changed after restart")
            check(api.request("/debug/sessions") == [], "A live process was restored")
            api.request("/debug/events", anonymous=True)
            events = api.request("/debug/events?limit=2")
            latest = events["entries"][0]["sequence"]
            older = api.request("/debug/events?before="+str(events["next"]))
            entries = events["entries"] + older["entries"]
            numbers = [row["sequence"] for row in entries]
            check(numbers == sorted(set(numbers),reverse=True), "Overlapping event pages")
            check(all(set(r["payload"]) <= {"count","stops"} for r in entries), "Private event payload")
            clear = "/debug/events/clear"
            api.request(clear, "POST", document={"confirmed":False,"through":latest}, expected=422)
            check(api.request(path) == saved, "Unconfirmed deletion")
            cleared = api.request(clear, "POST", document={"confirmed":True,"through":latest})
            check(cleared["removed"] == len(entries) and api.request(path) == [], "History not cleared")
        with start(resources, Path(temp)) as api:
            check(not api.request("/debug/events")["entries"], "Cleared events returned")
    print("LLDB history: restart, pagination, protected clear and reopen OK")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
