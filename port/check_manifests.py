"""Check real 1.5 manifest fields on the shipped classroom samples.

Use disposable libraries only. A normal 1.5 request must not require any new
headers, flags or local preferences. Never print document text or file paths.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse

from check_app import check, start
from compare_versions import EXAMPLES


def snapshot(bundle, examples):
    with TemporaryDirectory(prefix="studio-manifest-") as folder:
        with start(bundle.resolve()/"Contents/Resources", Path(folder)) as api:
            project = api.request("/projects", "POST", document={"name":"Музей"})
            pid = project["id"]
            base = "/projects/"+pid
            layout = {"selected":"Source", "test":{"tabs":["Info","ASM"],"label":"Зал 3"}}
            api.request(base+"/layout", "PUT", document={"layout":layout})
            ids = []
            for name, key in EXAMPLES:
                header = api.request(base+"/binaries", "POST", upload=(name, (examples/name).read_bytes()))
                bid = header["binary"]["id"]
                ids.append(bid)
                api.wait_for_file(bid)
                first = api.request("/binaries/"+bid+"/functions")[0]
                api.request("/binaries/"+bid+"/annotations", "PUT", document={
                    "address":first["address"], "name":"Price", "comment":"Зал 3\r\nБилет", "bookmark":True})
            manifest = api.request(base+"/export")
            check(manifest["format"]=="rmx-project-manifest-v1", "Manifest schema changed")
            record = manifest["project"]
            check(record["id"]==pid and record["layout"]==layout, "Project selection lost")
            check([b["id"] for b in record["binaries"]]==ids, "Incorrect file sequence")
            check(set(record["annotations"])==set(ids), "Annotation keys do not match files")
            check(record["name"]=="Музей", "Project name changed")
            if api.request("/health")["version"].startswith("2."):
                check(api.request(base+"/export?legacy=true")==manifest, "Flag unexpectedly required")
                compact = api.request(base+"/export?legacy=false")
                check(compact["name"]==record["name"] and "project" not in compact,
                      "Studio compact manifest unavailable")
            normalized = {"schema":sorted(manifest), "project":sorted(record)}
            tables = {}
            for b in record["binaries"]:
                check(b["project_id"]==pid and b["created"]>=record["created"], "Invalid file origin")
                notes = record["annotations"][b["id"]]
                check(len(notes)==1 and notes[0]["comment"]=="Зал 3\r\nБилет", "Lost annotation")
                for note in notes:
                    if "binary_id" in note:
                        check(note.pop("binary_id")==b["id"], "Incorrect annotation origin")
                meta = b.pop("metadata")
                tables[b["name"]] = meta
                normalized[b["name"]] = {k:v for k,v in b.items() if k not in ("id","project_id","created")}
                normalized[b["name"]]["annotations"] = notes
    return normalized, tables

def compare(old,new):
    examples = new.resolve()/"Contents/Resources/examples"
    first, details = snapshot(old,examples)
    second, latest = snapshot(new,examples)
    check(set(details)==set(latest), "Missing manifest file")
    for key in first:
        if first[key]!=second.get(key):
            if isinstance(first[key],dict):
                print(key, "changed", [name for name in first[key] if first[key][name]!=second[key].get(name)])
            else:
                print(key, "different schema")
    for name, old_record in details.items():
        record = latest[name]
        same = [k for k in old_record if k in record and record[k]==old_record[k]]
        expected=set(old_record)-{"detection","protections"}
        check(len(expected)>=16 and expected.issubset(same),
              "Changed common metadata in "+name+": "+str(sorted(expected.difference(same))))
        section_keys=("name","address","rva","offset","size","file_size","mapped","flags","entropy","unusual")
        def sections(meta):
            return [tuple(part.get(k) for k in section_keys) for part in meta["sections"]]
        check(sections(old_record)==sections(record), "Changed section mapping in "+name)
        print(name,"matching",len(same),"of",len(old_record),"and",len(section_keys),"common section keys")
        print("  omitted",sorted(set(old_record)-set(record)))
        print("  different",sorted(set(old_record).intersection(record)-set(same)))
        print("  additional",sorted(set(record)-set(old_record)))
    check(first==second, "Manifest fields, notes or file records changed")
    print("Manifest v1 project, layout, attachment order, file identities and annotations match.")


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old",type=Path)
    parser.add_argument("new",type=Path)
    args=parser.parse_args()
    compare(args.old,args.new)
