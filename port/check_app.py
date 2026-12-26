"""Offline smoke test of a new Mac bundle, using only its bundled teaching samples.

Run with python3 -B port/check_app.py /path/to/ReverseMaxxing.app.
The test starts the packaged service twice against one disposable library.
It never launches the samples, a browser, an AI provider, or the desktop UI.
"""
import argparse
import base64
from contextlib import contextmanager, nullcontext
import hashlib
from http.client import HTTPConnection
import json
from pathlib import Path
import secrets
import select
import subprocess
import tempfile
import time


SAMPLES = [
    ("receipt.exe", "PE", "invoice", {"line_total", "discount", "shipping", "handling"}),
    ("callers", "ELF", "main", {"scale", "from_counter"}),
    ("tickets", "ELF", "admission", {"adult_fare", "child_fare", "group_saving"}),
    ("add35-arm64", "Mach-O", None, {"add35"}),
]


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


class LocalAPI:
    def __init__(self, port, token):
        self.port = port
        self.token = token

    def request(self, path, method="GET", *, document=None, upload=None, anonymous=False, expected=200, studio=False):
        # Use a direct loopback connection. Do not read proxy settings or follow redirects.
        headers = {"Origin": f"http://127.0.0.1:{self.port}"}
        if studio:
            headers["X-RMX-Client"] = "studio"
        if not anonymous:
            headers["Authorization"] = "Bearer " + self.token
        body = None
        if document is not None:
            body = json.dumps(document, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
        elif upload is not None:
            name, data = upload
            boundary = "rmx" + secrets.token_hex(16)
            headers["Content-Type"] = "multipart/form-data; boundary=" + boundary
            prefix = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                      "Content-Type: application/octet-stream\r\n\r\n")
            body = prefix.encode() + data + f"\r\n--{boundary}--\r\n".encode()
        connection = HTTPConnection("127.0.0.1", self.port, timeout=460)
        try:
            connection.request(method, "/api" + path, body=body, headers=headers)
            response = connection.getresponse()
            wanted = 401 if anonymous else expected
            check(response.status in (wanted if isinstance(wanted,tuple) else (wanted,)),
                  f"{method} {path} returned HTTP {response.status}")
            payload = json.loads(response.read())
            return (response.status, payload) if isinstance(wanted,tuple) else payload
        finally:
            connection.close()

    def wait_for_file(self, bid):
        deadline = time.monotonic() + 450
        while time.monotonic() < deadline:
            record = self.request("/binaries/" + bid)
            if record["status"] == "ready":
                return record
            if record["status"] in {"error", "interrupted", "partial"}:
                raise RuntimeError(f"Analysis of {record['name']} failed. {record.get('error') or ''}")
            time.sleep(0.25)
        raise TimeoutError("Static analysis did not finish.")

    def map(self, bid):
        path = "/copilot/program/" + bid
        self.request(path, "POST", document={"kind": "index"})
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            state = self.request(path)
            if not state["busy"]:
                check(not state["progress"].get("error"), "The function index did not finish.")
                check(self.request(path + "/history")["turns"] == [], "Indexing created a chat.")
                return self.request(path + "/map")
            time.sleep(0.2)
        raise TimeoutError("The local map did not finish.")


@contextmanager
def start(resources, library):
    script = "import sys; sys.path.insert(0,sys.argv.pop(1)); import server; server.main()"
    command = [resources / "python/bin/python3.12", "-IBS", "-c", script, resources, library]
    environment = {"HOME": str(library), "RMX_USER_HOME": str(library), "TMPDIR": str(library),
                   "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"}
    process = subprocess.Popen(command, cwd=library, env=environment,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        ready, _, _ = select.select([process.stdout], [], [], 60)
        check(ready, "The bundled service did not start in one minute.")
        fields = process.stdout.readline(256).decode("ascii").split()
        check(len(fields) == 2 and fields[0].isdigit(), "No local service connection information.")
        client = LocalAPI(int(fields[0]), fields[1])
        client.process_id = process.pid
        client.request("/health", anonymous=True)
        health = client.request("/health")
        check(health["status"] == "ok", "The local service did not report ready.")
        print("Local API", health["version"], health.get("engine", ""), "authorization OK", flush=True)
        yield client
    finally:
        process.stdin.close()
        process.stdout.close()
        try:
            process.wait(timeout=25)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise RuntimeError("The bundled service did not shut down.") from None
    check(process.returncode == 0, "The local service exited unexpectedly.")


def inspect(api, project, examples, sample):
    name, fmt, function, expected = sample
    data = (examples / name).read_bytes()
    header = api.request(f"/projects/{project}/binaries", "POST", upload=(name, data))
    bid = header["binary"]["id"]
    row = api.wait_for_file(bid)
    expected_digest = hashlib.sha256(data).hexdigest()
    check(row["sha256"] == expected_digest, "Imported file digest differs from the example.")
    meta = row["metadata"]
    check(meta["format"] == fmt and meta["sections"], f"Wrong or incomplete {fmt} header.")
    path = f"/binaries/{bid}"
    check(api.request(path + "/bytes?size=8")["hex"] == data[:8].hex(), "Byte preview mismatch.")
    found = api.request(path + "/search", "POST",
                        document={"text": data[:4].hex(), "mode": "hex"})
    check(found["offsets"][0] == 0, "Header search failed.")
    texts = api.request(path + "/strings")
    check(texts["strings"] and sum(b["size"] for b in texts["entropy_map"])==len(data),
          "Missing strings or incomplete byte statistics")
    for row in texts["strings"]:
        encoded = row["value"].encode(row["encoding"])
        begin = int(row["offset"],16)
        check(data[begin:begin+len(encoded)]==encoded,"Text doesn't match original bytes")
    functions = api.request(path + "/functions")
    labels = {fn["address"]: fn["name"].lstrip("_") for fn in functions}
    selected = next((k for k, v in labels.items() if v == function), None) if function else meta["entrypoint"]
    check(selected in labels, f"No expected function for {name}.")
    link = api.request(f"/projects/{project}/pipeline-source", "POST", document={
        "operations":[], "origin":{"binary_sha256":expected_digest,"kind":"scalar","function_address":selected}})
    check(link["binary_id"]==bid and link["function_address"]==selected and
          link["status"]=="source_found" and link["file_verified"] and link["mapping_verification"] is None,"Wrong source link")
    detail = api.request(path + "/functions/" + selected)
    check(detail["address"] == selected and len(detail["pseudocode"]) > 40, f"No pseudocode for {name}.")
    check(detail["instructions"] and detail["operations"] and detail["blocks"], f"No listing for {name}.")
    summary = api.request(path + "/functions/" + selected + "/intelligence")
    check(summary["address"]==selected and summary["source"]=="Ghidra HighFunction" and summary["partial"],
          "Missing structural summary")
    counts = summary["summary"]
    check(counts["instructions"]==len(detail["instructions"]) and counts["blocks"]==len(detail["cfg"]["nodes"])
          and counts["locals"]==len(detail["locals"]) and
          counts["operations"]==len(detail["high_operations"])==sum(x["count"] for x in summary["counts"])>0,
          "Summary counts differ")
    # Exercise the 1.5 navigation protocol through the packaged server.
    page = api.request(path + "/hex?address=" + selected + "&length=8")
    position = page["offset"]
    check(page["readonly"] and page["bytes"] == data[position:position+8].hex(), "Wrong file address.")
    query = detail["instructions"][0]["mnemonic"]
    hits = api.request(path + "/search", "POST", document={
        "kind":"instruction", "query":query, "start":selected, "limit":1})
    check(hits["items"][0]["function_address"] == selected, "Listing destination differs.")
    old_hits = api.request(path + "/search", "POST", document={
        "kind":"bytes", "query":data[:4].hex(), "limit":1})
    check(old_hits["items"][0]["offset"] == "0x0", "Legacy offset missing.")
    graph = api.map(bid)
    nodes = {n["address"]: n for n in graph["nodes"]}
    check(set(labels) == set(nodes), f"Function map mismatch for {name}.")
    calls = nodes[selected]["calls"]
    check(expected <= {labels[target] for target in calls}, f"Missing sample links for {name}.")
    legacy = api.request(path + "/callgraph")
    links = {e["target"] for e in legacy["edges"] if e["source"] == selected}
    check(set(calls) <= links, "Incoming calls differ from the map.")
    refs = api.request(path + "/search","POST",document={"kind":"references","query":calls[0]})
    check(selected in {r["function_address"] for r in refs["items"]}, "Caller missing.")
    check(api.request("/copilot/history/"+bid)==[], "Unrequested conversation.")
    note = {"address": selected, "name": "reviewed_total", "comment": "Учебный пример · " + fmt,
            "bookmark": True}
    api.request(path + "/annotations", "POST", document=note)
    saved = api.request(path + "/functions/" + selected)["annotation"]
    check(saved["comment"] == note["comment"] and saved["bookmark"], "Missing annotation.")
    print(fmt, meta["architecture"], len(functions), "functions,", graph["links"], "calls,",
          len(detail["pseudocode"]), "characters of pseudocode", flush=True)
    return {"id": bid, "data": data, "note": note, "next": calls[0]}


def run(bundle, keep_profile=False):
    resources = bundle.resolve() / "Contents/Resources"
    prefix = "rmx-bundle-check-"
    workspace = nullcontext(tempfile.mkdtemp(prefix=prefix)) if keep_profile else tempfile.TemporaryDirectory(prefix=prefix)
    with workspace as temporary:
        library = Path(temporary).resolve()
        with start(resources, library) as api:
            catalog = api.request("/solver/runtimes?refresh=true")["runtimes"]
            check({r["language"] for r in catalog if r["editor_ready"]} ==
                  {"c","cpp","python","javascript","lua","java","rust"}
                  and {r["language"] for r in catalog if r["mode"]=="lesson"}=={"java","rust"}
                  and not any(r["ready"] for r in catalog),
                  "Runtime inventory differs from packaged assets")
            check(api.request("/engines/check")["status"] == "verified", "Bundled files differ")
            engines = {e["id"]:e for e in api.request("/engines")}
            check(all(e["installed"] and e["version"] and e["capabilities"] and e["install"]
                      for e in engines.values() if e["bundled"]) and {"lldb","copilot"}<=engines.keys(),
                  "Missing component in the assembled app")
            check(not api.request("/projects"), "Expected an empty temporary library.")
            pid = api.request("/projects", "POST", document={"name": "Учебные примеры"})["id"]
            files = {s[0]: inspect(api, pid, resources / "examples", s) for s in SAMPLES}
            views = {"workspace-view":{"width":292, "side":"right"},
                     "pipeline-view":{"mode":"hex", "hex_group":4,"code":True,
                                      "library":False,"split":54,"wrap":True}}
            for route,view in views.items():
                url = f"/projects/{pid}/"+route
                check(api.request(url)=={"revision":0,"view":None},"Expected no saved layout")
                payload = {"revision":0,"view":view}
                check(api.request(url,"PUT",document=payload)=={"revision":1,"view":view},"View lost")
                api.request(url,"PUT",document=payload,expected=409)
            api.request(f"/projects/{pid}/layout","PUT",document={"layout":{"pane":"Files"}})
            base = f"/projects/{pid}"
            manifest = api.request(base+"/export")["project"]
            check(manifest==api.request(base+"/export?legacy=true")["project"],
                  "Original 1.5 export needs a parameter")
            brief = api.request(base+"/export?legacy=false")
            check("project" not in brief and len(brief["binaries"])==len(files),
                  "Studio's small manifest was lost")
            check(set(manifest["annotations"])=={f["id"] for f in files.values()},
                  "Legacy manifest didn't include notes for every file")
            result = api.request("/scripts/run", "POST", document={
                "source": "n=int(input())\nprint(n+35)", "stdin": "65\n"})
            check(result["stdout"] == "100\n" and result["exit_code"] == 0, "Python lesson failed.")
            saved = api.request(f"/projects/{pid}/pipeline", "PUT", document={"revision": 0,
                "pipeline": {"operations": [{"kind": "toHex"}], "data": "RMAX!!"}})
            check(saved["revision"] == 1, "Pipeline was not saved.")
            path = base+"/pipeline"
            check(api.request(path)==saved["pipeline"], "1.5 GET requires a parameter")
            check(api.request(path+"?legacy=false")==saved, "Missing Studio revision")
            check(api.request(path,"PUT",document={"data":"AB","operations":[]})=={"saved":True},
                  "Classic 1.5 writer unavailable")
            copied = api.request(path+"-history/1")
            check(copied["pipeline"]==saved["pipeline"],"Replaced data missing from local history")
            api.request(path+"-history/1/restore","POST",document={"expected_revision":1},expected=409)
            reset = api.request(path+"-history/1/restore","POST",document={"expected_revision":2})
            check(reset=={**saved,"revision":3},"Restore did not append a new revision")
            print("1.5 and Studio manifests, save, conflict and history restore OK", flush=True)
            doc = api.request(f"/projects/{pid}/portable")
            check(doc["pipeline"] == saved["pipeline"], "Pipeline changed on export.")
            check(doc["format"] == "rmx-portable-project-v2", "Unexpected portable format.")
            check(len(doc["binaries"]) == len(files), "Portable file count changed.")
            for item in doc["binaries"]:
                original = files[item["name"]]
                check(base64.b64decode(item["data"], validate=True) == original["data"], "File bytes changed.")
                check(item["annotations"] == [original["note"]], "Portable annotation mismatch.")
            restored = api.request("/projects/import", "POST", upload=("sample.json", json.dumps(doc).encode()))
            check(restored["id"] != pid and len(restored["binaries"]) == len(files), "Import did not create a copy.")
            for item in restored["binaries"]:
                check(item["id"] != files[item["name"]]["id"], "Import replaced an existing record.")
                api.wait_for_file(item["id"])
            print("Portable project restored and reanalyzed", flush=True)

        with start(resources, library) as api:
            check(len(api.request("/projects")) == 2, "Reopening the library lost a project.")
            check(api.request(f"/projects/{restored['id']}/portable") == doc, "Portable round trip changed.")
            check(len(api.request(path+"-history")["versions"])==2,
                  "Local revision history did not survive a restart")
            check(not api.request(f"/projects/{restored['id']}/pipeline-history")["versions"],
                  "Portable export copied the private history")
            for route,view in views.items():
                for key in [pid,restored["id"]]:
                    check(api.request(f"/projects/{key}/"+route)=={"revision":1,"view":view},
                          "Saved views differ after import or restart")
            for original in files.values():
                bid = original["id"]
                graph = api.request(f"/copilot/program/{bid}/map")
                check(graph["links"] > 0, "Local graph cache did not survive a restart.")
                notes = api.request(f"/binaries/{bid}/annotations")
                check(notes[0]["comment"] == original["note"]["comment"], "An annotation was lost.")
            # Force a fresh Ghidra session for one previously unviewed function.
            first = files["receipt.exe"]
            fresh = api.request(f"/binaries/{first['id']}/functions/{first['next']}")
            check(fresh["pseudocode"], "Could not reopen an uncached function.")
    print("Reopen, cache, annotations and fresh function OK.",
          "Isolated library retained." if keep_profile else "Temporary library removed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--keep-profile", action="store_true",
                        help="Preserve the isolated test library in the temporary directory for diagnostics")
    args = parser.parse_args()
    run(args.bundle, args.keep_profile)
