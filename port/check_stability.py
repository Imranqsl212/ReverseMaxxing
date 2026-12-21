# SPDX-License-Identifier: MIT
"""Repeated in-app service checks. The library and all its files are generated for this run."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import argparse
import json
import math
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time

from check_app import start, check


def progress(tick):
    return {"format":"rmx.playground/1", "lesson":"receipt", "exercise":1,
            "attempts":[tick]+[0]*17, "completed":[0], "inputs":[3,120,20]}


def reading(pid):
    # The resource sample is descriptive. It covers this one service process only.
    try:
        return int(subprocess.check_output(["/bin/ps","-o","rss=","-p",str(pid)],text=True,timeout=3).strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def verify_library(home, expected_messages):
    with closing(sqlite3.connect((home/"library.sqlite3").as_uri()+"?mode=ro",uri=True)) as db:
        check(db.execute("PRAGMA quick_check").fetchall()==[("ok",)], "SQLite quick_check failed")
        check(not db.execute("PRAGMA foreign_key_check").fetchall(), "Invalid project reference")
        check(db.execute("SELECT count(*) FROM conversations").fetchone()[0]==expected_messages,
              "Conversation count changed across restarts")


def one_turn(client, bid, address):
    options = client.request("/copilot/config")
    check(options and options["provider"]=="offline", "The assistant is not offline")
    result=client.request("/copilot/chat","POST",document={
        "binary_id":bid,"address":address,"mode":"MENTOR","message":"Как читать эту функцию?",
        "recipient":options,"consent":True,"privacy_revision":0})
    check(result["evidence"]["local"] and result["evidence"]["items"],"Missing local evidence")
    return result["answer"]


def verify(args):
    root=args.app.resolve()/"Contents/Resources"
    sample=(root/"examples/tickets").read_bytes()
    check(1<=args.rounds<=9000 and 1<=args.sessions<=args.rounds and 0<=args.interval<=180,
          "Invalid test duration or session count")
    began=time.monotonic()
    spans=[]
    readings=[]
    messages=0
    revision=0
    totals={"archives":0,"conflicts":0,"restores":0,"reads":0}
    with tempfile.TemporaryDirectory(prefix="rmx-stability-") as scratch, ThreadPoolExecutor(4) as pool:
        home=Path(scratch).resolve()
        for session in range(args.sessions):
            with start(root,home) as client:
                gate=client.request("/copilot/privacy")
                check(gate=={"local_only":True,"revision":0}, "Unexpected provider permission")
                if not session:
                    client.request("/projects/open","POST",upload=("note.txt",b"Ticket"),expected=422)
                    check(not client.request("/projects"),"Invalid import created a project")
                    entry=client.request("/projects/open","POST",upload=("tickets",sample))["binary"]
                    pid,bid=entry["project_id"],entry["id"]
                    base="/projects/"+pid
                    client.wait_for_file(bid)
                    code="/binaries/"+bid
                    address=next(row["address"] for row in client.request(code+"/functions")
                                 if row["name"]=="main")
                    history="/copilot/history/"+bid
                    pipeline=base+"/pipeline"
                    project=client.request(base+"/portable")
                check(client.request(base+"/portable")==project,"Project changed while closed")
                check(client.request(pipeline+"-draft")["revision"]==revision,"Lost a revision")
                check(len(client.request(history))==min(messages,40),"Lost messages")
                answer=one_turn(client,bid,address)
                messages+=2
                check(client.request(history)[-1]["content"]==answer,"Wrong saved reply")
                check("conversations" not in project and answer not in json.dumps(project,ensure_ascii=False),
                      "Export contains the chat")
                last=(session+1)*args.rounds//args.sessions
                for i in range(session*args.rounds//args.sessions+1,last+1):
                    started=time.monotonic()
                    def commit(label):
                        return client.request(pipeline,"PUT",expected=(200,409),document={
                            "revision":revision, "pipeline":{"operations":[],"data":f"{i} · {label}",
                            "table_text":[f"Строка {i}\r\nМузей 🎟"]}})
                    # Two concurrent changes share a base revision. Exactly one may commit.
                    contenders=[pool.submit(commit,name) for name in ("Левая","Правая")]
                    pending=pool.submit(client.request,base+"/portable")
                    put=pool.submit(client.request,base+"/playground","PUT",
                                    document={"revision":i-1,"progress":progress(i)})
                    changes=[future.result() for future in contenders]
                    check(sorted(code for code,value in changes)==[200,409],"Lost a competing edit")
                    totals["conflicts"]+=1
                    revision+=1
                    winner=next(v for status,v in changes if status==200)
                    check(winner["revision"]==revision,"Wrong revision")
                    done=put.result()
                    check(done=={"revision":i,"progress":progress(i)},"Wrong practice state")
                    snapshot=pending.result()
                    check(snapshot["pipeline"] in (project["pipeline"],winner["pipeline"]),
                          "Torn pipeline in concurrent export")
                    checkpoint=client.request(pipeline+"-history")
                    expected=min(revision-1,12)
                    check(len(checkpoint["versions"])==expected,"History exceeded its retention limit")
                    if i%11==0:
                        previous=client.request(pipeline+f"-history/{revision-1}")
                        winner=client.request(pipeline+f"-history/{revision-1}/restore","POST",
                                              document={"expected_revision":revision})
                        revision+=1
                        check(winner["pipeline"]==previous["pipeline"],"Wrong restored payload")
                        totals["restores"]+=1
                    comment=f"Билет {i}\r\nСумма оплачена"
                    client.request(code+"/annotations","PUT",
                                   document={"address":address,"comment":comment,"bookmark":bool(i%2)})
                    project=client.request(base+"/portable")
                    check(project["layout"]["rmxPlaygroundV1"]==done,"Progress missing from export")
                    check(project["pipeline"]==winner["pipeline"],"Partial write")
                    notes=project["binaries"][0]["annotations"]
                    check(len(notes)==1 and notes[0]["comment"]==comment,"Lost note")
                    check("pipeline_history" not in project,"Private history in export")
                    totals["archives"]+=2
                    totals["reads"]+=1
                    spans.append((time.monotonic()-started)*1000)
                    if i==last or i==1 or i%10==0:
                        rss=reading(client.process_id)
                        if rss is not None:
                            readings.append(rss)
                        print(json.dumps({"session":session+1,"round":i,"revision":revision,
                                "elapsed_s":round(time.monotonic()-began,2),"rss_kib":rss,
                                "round_ms":round(spans[-1],2)}),flush=True)
                    if i<args.rounds and args.interval:
                        time.sleep(max(0,args.interval-(time.monotonic()-started)))
            verify_library(home,messages)
        with start(root,home) as client:
            check(client.request(base+"/portable")==project,"Final project changed on restart")
            copied=client.request("/projects/import","POST",
                                  upload=("copy.json",json.dumps(project,ensure_ascii=False).encode()))
            duplicate="/projects/"+copied["id"]
            client.wait_for_file(copied["binaries"][0]["id"])
            check(client.request(duplicate+"/portable")==project,"Restored JSON differs")
            check(not client.request(duplicate+"/pipeline-history")["versions"],"Copied undo history")
            check(not client.request("/copilot/history/"+copied["binaries"][0]["id"]),"Chat leaked to copy")
            check(len(client.request(history))==min(messages,40),"Original history lost")
            check(client.request("/copilot/privacy")["local_only"],"Local mode changed")
        verify_library(home,messages)
    spans.sort()
    print("STABILITY OK",json.dumps({
        **totals,"rounds":len(spans),"sessions":args.sessions+1,"messages":messages,"revision":revision,
        "time_s":round(time.monotonic()-began,2),"interval_s":args.interval,
        "median_ms":round(spans[len(spans)//2],2),"p95_ms":round(spans[math.ceil(.95*len(spans))-1],2),
        "worst_ms":round(spans[-1],2),"peak_sample_kib":max(readings,default=None),
        "clean_shutdowns":args.sessions+1,"library_removed":not home.exists()}),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app",type=Path)
    parser.add_argument("--sessions",type=int,default=2)
    parser.add_argument("--rounds",type=int,default=16)
    parser.add_argument("--interval",type=float,default=0,help="Seconds between round starts")
    verify(parser.parse_args())
