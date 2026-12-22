# SPDX-License-Identifier: MIT
"""Exercise ordinary Studio and 1.5 document requests on disposable libraries.

All examples are inert serialized documents. No program is opened or run.
"""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from check_app import check, start


def capture(app, family):
    resources = app.resolve() / "Contents/Resources"
    records = {}
    first = None
    with TemporaryDirectory(prefix="rmx-compat-") as temp:
        with start(resources, Path(temp)) as api:
            check(api.request("/health")["version"].startswith(family), "Wrong input package")
            plain = "?legacy=true" if family == "1.6." else ""
            for language in ("python", "c", "rust"):
                name = "Касса · "+language
                pid = api.request("/projects", "POST", document={"name":name})["id"]
                project = "/projects/"+pid
                if first is None:
                    first = project
                path = project+"/pipeline"
                draft = path+"-draft"

                def remember(key, data):
                    records[f"{language} / {key}"] = data

                remember("blank",api.request(path+plain))
                remember("empty draft",api.request(draft))
                layout = {"selected":"Source","label":"Чек "+language,"panels":["Info","ASM"]}
                remember("save layout",api.request(project+"/layout", "PUT", document={"layout":layout}))
                basic = {"operations":[{"op":"reverse"}],"data":"41 42 43","language":language}
                remember("plain write",api.request(path, "PUT", document=basic))
                remember("plain read",api.request(path+plain))
                check(api.request(draft)["revision"]==1, "Incorrect revision of first document")
                original = {**basic,"table_text":[" Строка А\r\n\tБ ",""],
                            "origin":{"kind":"scalar","binary_sha256":"a"*64,"binary_name":"пример",
                                      "function_name":"total","function_address":"0x200"}}
                payload = {"pipeline":original,"expected_revision":1}
                saved = api.request(draft+plain, "PUT",document=payload)
                check(saved["revision"]==2 and saved["pipeline"]["table_text"]==original["table_text"],
                      "Lost text or revision")
                remember("save details",saved)
                api.request(draft+plain,"PUT",document=payload,expected=409)
                after = api.request(draft)
                check(after==saved,"Replaced document despite conflict")
                remember("unchanged on conflict",after)
                remember("read details",api.request(path+plain))
                manifest = api.request(project+"/export"+plain)
                remember("manifest", (manifest["format"], *(manifest["project"][k] for k in
                         ("name","layout","binaries","annotations"))))
                check(manifest["project"]["layout"]==layout,"Layout differs")
                if family != "1.5.":
                    api.request(path,"PUT",document=basic,studio=True,expected=409)
                    check(api.request(path,studio=True)==saved,"Unversioned Studio write was accepted")
                if family == "1.6.":
                    continue
                # A real unmodified 1.5 client can replace an extended document.
                # In Preview the full previous document remains accessible as a local revision.
                remember("old replacement",api.request(path,"PUT",document=basic))
                remember("old replacement plain",api.request(path))
                remember("old replacement draft",api.request(draft))
                if family=="2.":
                    previous=api.request(path+"-history/2")
                    check(previous["pipeline"]==saved["pipeline"],"Local backup incomplete")
                    api.request(path+"-history/2/restore","POST",document={"expected_revision":2},expected=409)
                    recovered=api.request(path+"-history/2/restore","POST",document={"expected_revision":3})
                    check(recovered=={**saved,"revision":4},"Local restore was lossy")
                else:
                    recovered = api.request(draft,"PUT",document={**payload,"expected_revision":3})
                remember("recover to revision 4",recovered)
        with start(resources, Path(temp)) as api:
            reopened = api.request(first+"/pipeline-draft")
            check(reopened["pipeline"]==records["python / save details"]["pipeline"],
                  "First project changed on reopen")
            records["reopened document"] = reopened["pipeline"]
            records["reopened plain"] = api.request(first+"/pipeline"+plain)
            if family == "2.":
                check(reopened["revision"]==4,"Reopened revision lost")
                check(api.request(first+"/pipeline-history/2")["pipeline"]==reopened["pipeline"],
                      "Prior version not available after restart")
    return records


def compare(args):
    old = capture(args.old,"1.5.")
    studio = capture(args.studio,"1.6.")
    current = capture(args.preview,"2.")
    check(set(old)==set(current) and set(studio)<set(current), "Missing project results")
    for label, reference in [("1.5", old), ("1.6",studio)]:
        for name,value in reference.items():
            check(current[name]==value, f"{label} mismatch: {name}")
            print(label,name,"OK")
        print(label,"document comparisons",len(reference),"/",len(reference))
    print("All three 1.5 unversioned replacements are recoverable.")
    print("Studio refused all three unversioned replacements. Revision 4 and backups survived restart.")


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("studio", type=Path)
    parser.add_argument("preview", type=Path)
    compare(parser.parse_args())
