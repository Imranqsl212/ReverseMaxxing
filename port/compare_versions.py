"""Compare read-only workspace behavior on the same locally compiled examples.

Usage: python3 -B port/compare_versions.py OLD.app NEW.app
Both applications must be local, trusted builds. This runs their bundled
services with private, temporary homes. Sample programs are only read.
"""
from pathlib import Path
import argparse
import base64
import json
import tempfile

from check_app import SAMPLES, start, check


def select(rows, keys):
    return sorted(tuple(row.get(k) for k in keys) for row in rows)


def inspect_sample(api, pid, source, label):
    header = api.request(f"/projects/{pid}/binaries", "POST", upload=(source.name, source.read_bytes()))
    bid = header["binary"]["id"]
    path = "/binaries/" + bid
    record = api.wait_for_file(bid)
    meta = api.request(path+"?legacy=true")["metadata"]
    display = record["metadata"]["format"]
    check(display == meta["format"] or (display,meta["format"]) == ("Mach-O","MACHO"),
          "Unexpected display format")
    if display != meta["format"]:
        print("Display format",display,"/ legacy API",meta["format"],flush=True)
    out = {"file": (record["name"], record["size"], record["sha256"])}
    out["header"] = (meta["format"], meta["bits"], meta["entrypoint"], meta["imagebase"])
    for field in ("strings","strings_truncated","entropy","entropy_map","debug_symbols"):
        out[field] = meta[field]
    for key in ("architecture", "endianness", "original_imagebase", "imports", "exports", "functions", "source"):
        out["metadata " + key] = meta[key]
    out["sections"] = meta["sections"]
    funcs = api.request(path + "/functions")
    out["functions"] = select(funcs, ("address", "name", "size", "external"))
    addr = next((f["address"] for f in funcs if f["name"].lstrip("_") == label),
                meta["entrypoint"]) if label else meta["entrypoint"]
    graph = api.request(path + "/callgraph")
    out["graph"] = select(graph["edges"], ("source", "target", "label"))
    out["nodes"] = select(graph["nodes"], ("address", "name"))
    out["history"] = api.request("/copilot/history/" + bid)
    classic = api.request("/copilot/context/"+bid+"/"+addr+"?legacy=true")
    out["local preview"] = (classic["scope"],classic["name"],classic["address"],
                            classic["annotation"],classic["pseudocode"],classic["xrefs"],
                            [(i["address"],i["bytes"],i["pcode"]) for i in classic["instructions"]],
                            [(o["id"],o["block"],o["address"],o["opcode"]) for o in classic["operations"]])
    out["hex"] = api.request(path + "/hex?offset=0&length=13")["bytes"]
    out["byte matches"] = api.request(path + "/search", "POST", document={
        "kind":"bytes", "query":"0x" + source.read_bytes()[:3].hex(), "limit":3})
    out["instructions"] = api.request(path + "/search", "POST", document={
        "kind":"instruction", "query":"ret", "limit":2})
    if out["instructions"]["next"] is not None:
        out["next page"] = api.request(path + "/search", "POST", document={
            "kind":"instruction", "query":"ret", "limit":2, "start":out["instructions"]["next"]})
    out["constant"] = api.request(path + "/search", "POST", document={
        "kind":"constant", "query":"0x23" if not label else "0x1"})
    for entry in funcs:
        if entry["external"]:
            continue
        key = entry["address"]
        fn = api.request(path + "/functions/" + key + "?legacy=true")
        prefix = entry["name"] + " " + key + " "
        out[prefix+"High P-code listing"] = [
            (o["id"],o["address"],o["block"],o["opcode"]) for o in fn["operations"]]
        out[prefix+"code"] = fn["pseudocode"].strip().replace("\r\n", "\n")
        # Symbol ids are unique within a decompilation but can change with traversal order.
        out[prefix+"parameters"] = [
            (p["index"],p["name"],p["type"],p["size"]) for p in fn["parameters"]]
        out[prefix+"symbol ids"] = [p["symbol_id"] for p in fn["parameters"]]
        out[prefix+"references in and out"] = fn["xrefs"]
        out[prefix+"pcode"] = [i["pcode"] for i in fn["instructions"]]
        out[prefix+"cfg edges"] = fn["cfg"]["edges"]
        out[prefix+"cfg nodes"] = [(b["id"],b["address"],b["end"],b["label"],
                                     [i["address"] for i in b["instructions"]]) for b in fn["cfg"]["nodes"]]
        out[prefix+"listing"] = [r["address"] for r in fn["instructions"]]
        out[prefix+"instruction bytes"] = [r["bytes"] for r in fn["instructions"]]
        out[prefix+"source locations"] = [(t["line"],t["column"],t["end_column"],t["address"])
                                          for t in fn["line_map"] if t.get("address")]
        view = api.request(path+"/hex?address="+key+"&length=4")
        out[prefix+"address"] = (view["offset"], view["bytes"], view["readonly"])
        out[prefix+"references"] = api.request(path+"/search","POST",document={
            "kind":"references", "query":key})
    note = {"address":addr, "name":"renamed_total", "comment":"Учебный чек", "bookmark":True}
    api.request(path+"/annotations", "PUT", document=note)
    out["annotations"] = select(api.request(path+"/annotations"),tuple(note))
    out["alias"] = select(api.request(path+"/functions"), ("name", "address"))
    print("Read", source.name, len(funcs), "functions,", sum(not k.endswith(" symbol ids") for k in out), "checks", flush=True)
    return out


EXAMPLES = [(name, label) for name, _, label, _ in SAMPLES] + [
    ("byte-map", "main"), ("add35-x86_64", None),
]


def snapshot(bundle, samples, previous=None):
    result = {}
    with tempfile.TemporaryDirectory(prefix="rmx-compare-") as folder:
        root = Path(folder)
        resources = bundle.resolve() / "Contents/Resources"
        with start(resources, root) as api:
            check(api.request("/projects") == [], "Expected an empty temporary library.")
            pid = api.request("/projects", "POST", document={"name":"Studio 1.5"})["id"]
            base = "/projects/"+pid
            version = api.request("/health")["version"]
            is_preview = version.split(".")[0] == "2"
            classic_query = "?legacy=true" if version.startswith("1.6.") else ""
            if is_preview:
                locked = api.request("/copilot/privacy")
                check(locked["local_only"], "New workspace should be local")
                settings_gate = api.request("/copilot/privacy","PUT",
                    document={"local_only":False, "consent":True, "revision":locked["revision"]})
            for provider,endpoint in [("gpt","https://api.openai.com/v1"),
                                      ("anthropic","https://api.anthropic.com"),
                                      ("openai","https://example.invalid/v1")]:
                settings = {"provider":provider,"model":"sample","endpoint":endpoint}
                result[provider+" configured"] = api.request("/copilot/config", "PUT", document=settings)
                result[provider+" preferences"] = api.request("/copilot/config")
            if is_preview:
                api.request("/copilot/privacy","PUT",
                    document={"local_only":True, "revision":settings_gate["revision"]})
            for arch,source in (("intel","mov eax, edi\nadd eax, 35\nret"),
                                ("att","movl %edi, %eax\naddl $35, %eax\nret"),
                                ("arm64","add w0, w0, #35\nret")):
                reply = api.request("/assembly","POST", document={"source":source,"architecture":arch})
                for key in ("code","header","operations","listing","parameters","width"):
                    result[f"{arch} / {key}"] = reply[key]
            result["layout"] = api.request(base+"/layout","PUT",document={"layout":{"pane":"Source"}})
            simple = {"operations":[{"op":"reverse"}],"data":"4142","language":"c"}
            result["classic project write"] = api.request(base+"/pipeline","PUT", document=simple)
            result["classic project read"] = api.request(base+"/pipeline"+classic_query)
            data = {"source":"add w0, w0, w1\nret","architecture":"arm64"}
            for label,options in [("example",{"preview":"example"}),("30+12",{"calculation":{
                    "value_id":"line:1","inputs":{"input:w0":"30","input:w1":"12"}}})]:
                answer = api.request("/assembly","POST",document={**data,**options})
                result["Direct arithmetic "+label] = answer["calculation"]["solutions"][0]["value"]
            draft = {"operations":[{"op":"reverse","value":0,"table":[]}],
                     "data":"41 42 43","table_text":[],"language":"python","origin":None}
            result["draft"] = api.request(base+"/pipeline-draft","PUT",
                                         document={"pipeline":draft,"expected_revision":1})
            for name, label in EXAMPLES:
                values = inspect_sample(api, pid, samples/name, label)
                result.update({name+" / "+k:v for k,v in values.items()})
            result["saved draft"] = api.request(base+"/pipeline-draft")
            manifest = api.request(base+"/export"+classic_query)
            files = manifest["project"]["binaries"]
            notes = manifest["project"]["annotations"]
            result["classic manifest header"] = (manifest["format"],manifest["project"]["name"],
                                                 manifest["project"]["layout"])
            result["classic manifest file headers"] = select(files,("name","size","sha256"))
            result["classic manifest notes"] = sorted((b["name"],select(notes[b["id"]],
                ("address","name","comment","bookmark"))) for b in files)
            result["classic manifest sections"] = sorted((b["name"],len(b["metadata"]["sections"]))
                                                          for b in files)
            portable = api.request(base+"/portable")
            result["project"] = {k:v for k,v in portable.items() if k!="binaries"}
            for item in portable["binaries"]:
                check(base64.b64decode(item["data"],validate=True)==(samples/item["name"]).read_bytes(),
                      "File changed in project export")
                result["export "+item["name"]] = item
        with start(resources, root) as api:
            result["reopened draft"] = api.request(base+"/pipeline-draft")
            result["reopened layout"] = api.request(base)["layout"]
            if previous is not None:
                # Use the real JSON returned by the older service, including its annotations.
                restored = api.request("/projects/import", "POST", upload=(
                    "previous.json", json.dumps(previous).encode()))
                target = "/projects/" + restored["id"]
                check(len(restored["binaries"]) == len(EXAMPLES), "Lost an imported file")
                for entry in restored["binaries"]:
                    api.wait_for_file(entry["id"])
                exported = api.request(target + "/portable")
                def canonical(doc):
                    return {**doc, "binaries": sorted(doc["binaries"], key=lambda row: row["name"])}
                check(canonical(exported) == canonical(previous), "Imported 1.5 project changed on re-export")
                print("Portable project → current app → JSON: files, notes, layout and draft match", flush=True)
    return result, portable


def compare(old, new):
    samples = new.resolve()/"Contents/Resources/examples"
    before, portable = snapshot(old, samples)
    after, _ = snapshot(new, samples, portable)
    keys = sorted(before.keys() | after.keys())
    local = [k for k in keys if k.endswith(" symbol ids")]
    different_ids = []
    for k in local:
        for sample in [before,after]:
            ids = sample[k]
            check(all(isinstance(i,str) and i for i in ids) and len(set(ids))==len(ids),
                  "Invalid local parameter identities in "+k)
        if before[k]!=after[k]:
            different_ids.append(k)
            print("Session-specific ids", k, before[k], after[k])
    print("Compared parameter identity within",len(local),"functions.",
          len(different_ids),"different session id lists.")
    keys = [k for k in keys if k not in local]
    diff = [name for name in keys if name not in before or name not in after or before[name]!=after[name]]
    for name in diff:
        print("Different:",name)
        for doc in (before,after):
            val = doc.get(name)
            if name.startswith("export ") and val:
                val = {k:v for k,v in val.items() if k!="data"}
            print("   ",json.dumps(val,ensure_ascii=False)[:260])
    print(f"Matching checks {len(keys)-len(diff)}/{len(keys)}")
    return int(bool(diff))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old",type=Path)
    parser.add_argument("new",type=Path)
    args = parser.parse_args()
    raise SystemExit(compare(args.old,args.new))
