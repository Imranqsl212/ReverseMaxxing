"""Exercise library copy, independent edits, rollback and reopen on a Mac.

Run python3 -B port/check_libraries.py OLD.app STUDIO.app RC.app
    --from-preview PREVIEW.app --require-current-helper --check-cancel-window.
The only profiles created here live inside a disposable temporary directory.
"""
import argparse
from contextlib import closing
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import plistlib
import re
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
import time
from typing import NamedTuple

from check_app import start, check


class Sample(NamedTuple):
    project: str
    binary: str
    baseline: dict
    turns: list
    revision: int = 1


def digest_tree(root):
    result = {}
    for path in root.rglob("*"):
        if path.is_file() and not path.is_symlink():
            checksum = sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1 << 20), b""):
                    checksum.update(chunk)
            result[path.relative_to(root)] = checksum.digest()
    return result


def history_snapshot(home):
    uri = (home / "library.sqlite3").as_uri() + "?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        turns = list(db.execute("SELECT id,binary_id,role,content,created FROM conversations ORDER BY id"))
        metadata = []
        if db.execute("PRAGMA table_info(guide_turn)").fetchone():
            metadata = list(db.execute("SELECT turn,binary_id,kind,refs,note,coverage FROM guide_turn ORDER BY turn"))
        return turns, metadata


def seed_history(home, lesson, archive, address, title):
    # The services create the real project schemas. Insert synthetic history
    # after shutdown so no model, provider, API key or personal profile is used.
    script = [
        ("user", "Сколько стоит вход в музей? 🎟️\nДвое взрослых и ребёнок.", "offline_user"),
        ("assistant", "Локальная справка · без ИИ\nБилеты считаются отдельно.", "offline_ask"),
        ("user", "Поясни схему для экскурсии «Бишкек» · e\u0301 / é · 中文", None),
        ("assistant", "Путь по залам\n    1. Касса\n    2. Экспозиция 🎭", "overview"),
        ("user", "Покажи формулу для трёх билетов.\r\nЧто значит total?", None),
        ("assistant", "Пример для кассы 👩🏽‍💻\n2 × 350 + 150 = 850 сом.", "function"),
    ]
    with closing(sqlite3.connect(home / "library.sqlite3")) as db, db:
        tagged = bool(db.execute("PRAGMA table_info(guide_turn)").fetchone())
        for i in range(1, 85):
            role, message, kind = script[(i - 1) % len(script)]
            text = f"Запись {i:03} · {title}\n{message}"
            created = 1700000000.125 + (i - 1) // 2
            turn = db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                              (lesson.binary, role, text, created)).lastrowid
            refs, coverage = [], {}
            if tagged and kind:
                refs = [address] if role == "assistant" else []
                coverage = {"local": kind.startswith("offline_")}
                db.execute("INSERT INTO guide_turn(turn,binary_id,kind,refs,note,coverage) VALUES(?,?,?,?,?,?)",
                           (turn, lesson.binary, kind, json.dumps(refs), "Заметка · касса ☕", json.dumps(coverage)))
            lesson.turns.append(dict(id=turn, role=role, content=text, created=created, refs=refs,
                                     coverage=coverage, kind=kind if tagged else None))
            # Interleave two histories of the same file bytes as well as
            # older records with no file ID. The UI must not mix these up.
            if i % 21 == 0:
                text = f"Запись архива {i} · только во втором проекте"
                other = db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                                   (archive.binary, role, text, created)).lastrowid
                archive.turns.append(dict(id=other, role=role, content=text, created=created,
                                          refs=[], coverage={}, kind=None))
            if i in (16, 65):
                db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(NULL,?,?,?)",
                           (role, "Старая запись без файла", created))
        settings = [
            ("copilot", {"provider":"gpt", "model":"offline-test", "endpoint":"https://api.openai.com/v1"}),
            ("copilot.privacy.v1", {"local_only":False, "revision":8}),
        ]
        db.executemany("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                       [(name, json.dumps(value)) for name, value in settings])
    display = {"intro":False, "motion":False, "navigation":"ru", "codeSize":14}
    (home / "workspace.json").write_text(json.dumps({"rmx-display-v1":json.dumps(display)}), "utf8")


def create_sample(resources, home, lesson, title):
    with start(resources, home) as api:
        def project_with_file(name):
            pid = api.request("/projects", "POST", document={"name": name + " · " + title})["id"]
            project = "/projects/" + pid
            upload = api.request(project + "/binaries", "POST", upload=("tickets", lesson))
            bid = upload["binary"]["id"]
            api.wait_for_file(bid)
            return project, bid

        earlier, other_id = project_with_file("Архив")
        archive = Sample(earlier, other_id, api.request(earlier + "/portable"), [])
        project, bid = project_with_file("Музей")
        check(bid != other_id, "Duplicate file identity across projects")
        api.request(project + "/layout", "PUT", document={"layout":{"label":"Касса", "tab":"Source"}})
        path = "/binaries/" + bid
        address = next(f["address"] for f in api.request(path + "/functions") if f["name"] == "admission")
        note = {"address":address, "name":"check_ticket", "comment":"Городской музей 🎭", "bookmark":True}
        api.request(path + "/annotations", "PUT", document=note)
        draft = {"operations":[], "data":"41 42", "language":"c", "table_text":["Перенос · " + title]}
        api.request(project + "/pipeline-draft", "PUT", document={"expected_revision":0, "pipeline":draft})
        primary = Sample(project, bid, api.request(project + "/portable"), [])
    seed_history(home, primary, archive, address, title)
    return primary, archive


def verify_history(api, sample):
    url = "/copilot/program/" + sample.binary + "/history"
    page = api.request(url)
    turns = page["turns"]
    check(len(turns) == min(60, len(sample.turns)), "Unexpected history page size")
    check(page["more"] == (len(sample.turns) > 60), "Unexpected history page count")
    if page["more"]:
        earlier = api.request(url + "?before=" + str(turns[0]["id"]))
        check(not earlier["more"], "Unexpected additional history entries")
        turns = earlier["turns"] + turns
    check(turns == sample.turns, "Missing, changed, duplicate or misplaced history and metadata")
    legacy = [{key: turn[key] for key in ("id", "role", "content", "created")} | {"binary_id":sample.binary}
              for turn in sample.turns[-40:]]
    check(api.request("/copilot/history/" + sample.binary) == legacy, "Legacy history differs")


def verify_project(api, sample):
    exported = api.request(sample.project + "/portable")
    # The viewer may add a new panel state when opening an older project.
    layout = sample.baseline["layout"]
    for name, value in layout.items():
        check(exported["layout"].get(name) == value, "Project layout changed")
    check({**exported, "layout":layout} == sample.baseline, "Project payload differs after copy")
    if sample.baseline.get("pipeline") is not None:
        draft = api.request(sample.project + "/pipeline-draft")
        check(draft["revision"] == sample.revision and draft["pipeline"] == sample.baseline["pipeline"],
              "Saved document or revision differs")
    for private in ("Запись 084", "Запись архива", "Старая запись без файла", "offline-test", "Продолжение беседы"):
        check(private not in json.dumps(exported, ensure_ascii=False), "History or provider exported")
    verify_history(api, sample)


def edit_project(api, sample, label, *, draft=True):
    """Edit using the running version. Derive expectations from the old copy."""
    updated = deepcopy(sample)
    note = updated.baseline["binaries"][0]["annotations"][0]
    note["comment"] = f"Заметка · {label} · ☕"
    api.request("/binaries/" + sample.binary + "/annotations", "PUT",
                document={key:note[key] for key in ("address", "name", "bookmark", "comment")})
    if draft:
        pipeline = updated.baseline["pipeline"]
        pipeline["table_text"] = ["Перенос · " + label + "\r\n🎭 e\u0301"]
        payload = {"pipeline":pipeline, "expected_revision":sample.revision}
        url = sample.project + "/pipeline-draft"
        saved = api.request(url, "PUT", document=payload)
        updated = updated._replace(revision=sample.revision + 1)
        check(saved["revision"] == updated.revision and saved["pipeline"] == pipeline, "Edit was not saved")
        api.request(url, "PUT", document=payload, expected=409)
    verify_project(api, updated)
    return updated


def continue_history(home, sample, label, *, consent=False):
    """Add only synthetic messages, with the service stopped. No provider is called."""
    previous, tagged = history_snapshot(home)
    turns = sample.turns.copy()
    with closing(sqlite3.connect(home / "library.sqlite3")) as db, db:
        for role, text, kind in (("user", "Третий билет?", "offline_user"),
                                 ("assistant", "Добавим ещё 150 сом. 🎟️", "offline_ask")):
            content = f"Продолжение беседы · {label}\n{text}"
            created = 1700000075.75
            turn = db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                              (sample.binary, role, content, created)).lastrowid
            db.execute("INSERT INTO guide_turn(turn,binary_id,kind,refs,note,coverage) VALUES(?,?,?,?,?,?)",
                       (turn, sample.binary, kind, "[]", "Проверка · " + label, '{"local":true}'))
            turns.append(dict(id=turn, role=role, content=content, created=created, kind=kind, refs=[],
                              coverage={"local":True}))
        if consent:
            db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('copilot.privacy.v1',?)",
                       ('{"local_only":false,"revision":18}',))
    history = history_snapshot(home)
    check(history[0][:-2] == previous and history[1][:-2] == tagged, "An earlier conversation row changed")
    return sample._replace(turns=turns), history


def continue_offline(api, sample):
    """Have the destination itself write a new pair using only the built-in guide."""
    privacy = api.request("/copilot/privacy")
    recipient = api.request("/copilot/config")
    check(privacy["local_only"] is True and recipient["provider"] == "offline",
          "Refusing any assistant other than the built-in offline guide")
    question = "Продолжение беседы · RC\nКак читать расчёт стоимости билета? 🎟️"
    address = sample.baseline["binaries"][0]["annotations"][0]["address"]
    payload = {"binary_id":sample.binary, "address":address, "mode":"MENTOR", "message":question,
               "recipient":recipient, "consent":True, "privacy_revision":privacy["revision"]}
    api.request("/copilot/chat", "POST", document={**payload, "consent":False}, expected=422)
    verify_history(api, sample)
    reply = api.request("/copilot/chat", "POST", document=payload)
    check(reply.get("evidence", {}).get("local") is True and reply["answer"], "Answer is not local")
    saved = api.request("/copilot/program/" + sample.binary + "/history")["turns"][-2:]
    check([(row["role"], row["kind"], row["content"]) for row in saved] ==
          [("user", "offline_user", question), ("assistant", "offline_function", reply["answer"])],
          "The built-in guide did not save the exact question and answer")
    check(saved[1]["id"] > saved[0]["id"] > sample.turns[-1]["id"] and
          all(row["coverage"]["local"] is True for row in saved), "Unmarked or out-of-order local history")
    result = sample._replace(turns=sample.turns + saved)
    verify_project(api, result)
    return result


def isolated_env(work):
    return {"PATH":"/usr/bin:/bin", "LANG":"en_US.UTF-8", "HOME":str(work),
            "CFFIXED_USER_HOME":str(work), "RMX_USER_HOME":str(work)}


def verify_transfer_script(resources, home, work, history):
    # Run the checkout helper against both *real* legacy schemas, including
    # while a Preview bundle is still being rebuilt in another directory.
    with TemporaryDirectory(prefix="script-check-", dir=work) as folder:
        target = Path(folder) / "copy"
        script = Path(__file__).resolve().with_name("migrate.py")
        command = [resources / "python/bin/python3.12", "-IBS", script, home, target]
        subprocess.run(command, cwd=work, env=isolated_env(work), check=True, timeout=30)
        check(history_snapshot(target) == history, "Checkout helper changed conversation rows")
        copied = digest_tree(target)
        # XDG_CACHE_HOME shares the cache directory. Only per-file JSON cache
        # entries belong to the library, not Java's own runtime files.
        expected = {Path("library.sqlite3")}
        for name, digest in digest_tree(home).items():
            if (name.parts[0] in ("artifacts", "workspace.json")
                    or re.fullmatch(r"cache/[0-9a-f]{64}/[0-9a-f]{64}\.json", name.as_posix())):
                expected.add(name)
                check(copied.get(name) == digest, f"Changed or missing {name.parts[0]} data")
                check(not (home / name).samefile(target / name), "Original and copy share a file")
        check(set(copied) == expected, "Unexpected files included in checkout copy")
        check(sum(name.parts[0] == "artifacts" for name in copied) == 1, "Duplicate or missing file")
        check(any(name.parts[0] == "cache" for name in copied), "No file cache to test")
        uri = (target / "library.sqlite3").as_uri() + "?mode=ro&immutable=1"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            settings = dict(db.execute("SELECT key,value FROM settings"))
            check("copilot.privacy.v1" not in settings, "Copied an obsolete provider permission")
            check(json.loads(settings["copilot"])["model"] == "offline-test", "Missing provider preference")
        again = subprocess.run(command, cwd=work, env=isolated_env(work), timeout=30, capture_output=True)
        check(again.returncode != 0 and digest_tree(target) == copied, "Retry replaced an existing copy")
        check(not list(Path(folder).glob(".rmx-copy-*")), "Incomplete checkout copy left behind")


def helper(resources, source, target):
    return [resources / "python/bin/python3.12", "-IBS", resources / "migrate.py", source, target]


def verify_cancel_window(application, home, work):
    """Ask AppKit to use the cancel button while a real helper holds the draft."""
    with TemporaryDirectory(prefix="cancel-window-", dir=work) as folder:
        base = Path(folder)
        staging = base / "build"
        fixture = staging / "copy-test"
        source = fixture / "ReverseMaxxing Studio 2/Library"
        source.parent.mkdir(parents=True)
        (fixture / ".fixture").touch()
        resources = application / "Contents/Resources"
        options = dict(cwd=base, env=isolated_env(base))
        subprocess.run(helper(resources, home, source), **options, check=True, timeout=30)
        blob, = (source / "artifacts").iterdir()
        # Enough small independent entries to exercise cancellation after
        # SQLite has been copied, even on a fast local SSD.
        cache = source / "cache" / blob.name
        cache.mkdir(parents=True, exist_ok=True)
        for i in range(256):
            with (cache / f"{i+1:064x}.json").open("xb") as stream:
                stream.write(b'{"lesson":"' + b" " * 98304 + b'"}')
        before = digest_tree(source)
        proc = subprocess.run([application / "Contents/MacOS/ReverseMaxxing", "--self-check",
                               "--check-library-cancel"], **options, timeout=45, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        picker = {"Checked copy-picker-quit", "Checked copy-picker-open", "LIBRARY CANCEL CHECK OK"}
        if proc.returncode or not picker.issubset(proc.stdout.splitlines()):
            print(*(line[:180] for line in proc.stdout.splitlines() if line.startswith("Alert:")))
            raise RuntimeError("Native library cancellation did not complete")
        check(not list(staging.glob("ui-*")) and not list(staging.glob(".rmx-copy-*")),
              "Native cancellation left a library or scratch files")
        check(digest_tree(source) == before, "Native cancellation changed the source")
        print("Native picker Quit and Open, cancel button OK, clean helper exit and unchanged source", flush=True)


def verify_interruption(resources, home, work, history):
    # Exercise failures on another independent disposable copy, never on the
    # fixture that will be opened by an old build during the rollback test.
    with TemporaryDirectory(prefix="cancel-check-", dir=work) as folder:
        base = Path(folder)
        source, target = base / "source", base / "destination"
        options = dict(cwd=work, env=isolated_env(work))
        subprocess.run(helper(resources, home, source), **options, check=True, timeout=30)
        command = helper(resources, source, target)

        def no_copy():
            check(not target.exists() and not list(base.glob(".rmx-copy-*")), "Incomplete library left after failure")

        with closing(sqlite3.connect(source / "library.sqlite3")) as db:
            db.execute("BEGIN IMMEDIATE")
            busy = subprocess.run(command, **options, timeout=20, capture_output=True)
            check(busy.returncode == 1 and b"Close the original" in busy.stderr, "Busy database accepted")
            no_copy()
        blob, = (source / "artifacts").iterdir()
        data = blob.read_bytes()
        blob.write_bytes(bytes([data[0] ^ 1]) + data[1:])
        damaged = subprocess.run(command, **options, timeout=20, capture_output=True)
        check(damaged.returncode == 1 and b"SHA-256" in damaged.stderr, "Damaged file accepted")
        no_copy()
        blob.write_bytes(data)
        # Allow the monitor to see a real transfer even on fast storage.
        cache = source / "cache" / blob.name / ("0" * 64 + ".json")
        with cache.open("xb") as stream:
            stream.write(b'{"lesson":"')
            for _ in range(8):
                stream.write(b" " * (1 << 20))
            stream.write(b'"}')
        before = digest_tree(source)
        deadline = time.monotonic() + 15
        with subprocess.Popen(command, **options, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
            while process.poll() is None and time.monotonic() < deadline:
                if any(base.glob(".rmx-copy-*/snapshot/library.sqlite3")):
                    process.terminate()
                    break
                time.sleep(.001)
            output = process.communicate(timeout=20)
            check(process.returncode == 130 and output == (b"", b""), "Cancellation did not finish cleanly")
        no_copy()
        check(digest_tree(source) == before, "Cancellation changed source data")
        subprocess.run(command, **options, check=True, timeout=30)
        check(history_snapshot(target) == history, "Retry changed history")
        check(digest_tree(target) == before == digest_tree(source), "Retry after cancellation changed files")


def run_window(application, work, title, evidence):
    process = subprocess.run([application.resolve() / "Contents/MacOS/ReverseMaxxing", "--self-check", "--check-library"],
                             cwd=work, env=isolated_env(work), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             timeout=280, text=True)
    steps = [s[8:] for s in process.stdout.splitlines() if s.startswith("Checked ")]
    print(title, "WebKit", len(steps), ", ".join(steps), flush=True)
    if evidence:
        folder = evidence / title
        folder.mkdir(parents=True, exist_ok=False)
        for image in (work / "build").glob("ui-*/*.png"):
            if image.name in {"copy-function.png", "copy-history.png", "copy-history-first.png",
                             "copy-table.png", "failed.png"}:
                (folder / image.name).write_bytes(image.read_bytes())
    if process.returncode != 0 or "GUI CHECK OK" not in process.stdout:
        for line in process.stdout.splitlines():
            if "Alert:" in line or "Timeout " in line:
                print(line[:280])
        raise RuntimeError("Transfer window did not complete")
    expected = {"copy-picker-quit", "copy-picker-open", "copy-home", "copy-function",
                "copy-history", "copy-history-first", "copy-draft",
                "copy-document", "copy-table", "copy-manifest", "copy-transfer", "copy-to-15",
                "copy-ready", "export"}
    check(expected <= set(steps), "Missing transfer checks")
    target, = list((work / "build").glob("ui-*"))
    return target


def verify_return_to_classic(resources, target, work):
    """Open the file created by the new UI in a second, empty 1.5 profile."""
    exported = target / "Exports"
    payload = (exported / "rmx-project-1.5.json").read_bytes()
    project = json.loads(payload)
    check(project == json.loads((exported / "rmx-project.json").read_bytes()),
          "The compatibility export dropped part of the project")
    check(project["binaries"][0]["annotations"][0]["bookmark"], "Missing bookmark before return")
    check("Перенос" in project["pipeline"]["table_text"][0], "Missing document before return")
    check(set(project) == {"format","name","layout","pipeline","binaries"}, "Unexpected private fields")
    check("Запись 084" not in payload.decode(), "History was embedded in the transfer")
    with TemporaryDirectory(prefix="return to 1.5 ", dir=work) as root:
        with start(resources, Path(root)) as api:
            check(not api.request("/projects"), "Return destination is not empty")
            copied = api.request("/projects/import", "POST", upload=("return.json", payload))
            for row in copied["binaries"]:
                api.wait_for_file(row["id"])
                check(not api.request("/copilot/history/" + row["id"]), "Chat leaked to transferred copy")
            name = "/projects/" + copied["id"]
            check(api.request(name + "/portable") == project, "1.5 return transfer changed data")
        with start(resources, Path(root)) as api:
            check(api.request(name + "/portable") == project, "1.5 restart changed returned data")
    print("Actual 1.5 import, byte-for-byte file payload, notes, draft, layout and restart OK", flush=True)


def verify_version(original, application, work, title, directory, evidence=None, ancestor=None, interruption=True,
                   cancel_window=False):
    base = work / "build" / "copy-test"
    home = base / directory
    home.parent.mkdir(parents=True)
    (base / ".fixture").touch()
    dest = application.resolve() / "Contents/Resources"
    old = original.resolve() / "Contents/Resources"
    lesson = (dest / "examples/tickets").read_bytes()
    if ancestor:
        # A Preview library originally copied from 1.5/1.6 can already contain
        # changes. RC must take those changes from Preview, not the older app.
        first = work / "ancestor"
        first.mkdir()
        primary, archive = create_sample(ancestor.resolve() / "Contents/Resources", first, lesson, title)
        previous = digest_tree(first)
        subprocess.run(helper(old, first, home), cwd=work, env=isolated_env(work), check=True, timeout=30)
        with start(old, home) as api:
            verify_project(api, primary)
            verify_project(api, archive)
            primary = edit_project(api, primary, "Preview", draft=False)
        primary, _ = continue_history(home, primary, "Preview", consent=True)
        check(digest_tree(first) == previous, "Preview changed the earlier profile")
    else:
        home.mkdir()
        primary, archive = create_sample(old, home, lesson, title)
    history = history_snapshot(home)
    check(len(history[0]) == (92 if ancestor else 90), "Unexpected synthetic history size")
    before = digest_tree(home)
    verify_transfer_script(dest, home, work, history)
    check(digest_tree(home) == before, "Checkout helper changed original data")
    print(title, "checkout helper OK. Files, settings, history, retry,", len(history[1]), "tagged turns.", flush=True)
    if cancel_window:
        verify_cancel_window(application.resolve(), home, work)
    if interruption:
        verify_interruption(dest, home, work, history)
        check(digest_tree(home) == before, "Failure checks changed the original profile")
        print(title, "packaged helper OK. Busy database, damaged file, SIGTERM (130), cleanup and retry.", flush=True)
    target = run_window(application, work, title, evidence)
    if title == "1.5":
        verify_return_to_classic(old, target, work)
    check(not (home / "library.sqlite3").samefile(target / "library.sqlite3"), "Databases share a file")
    check(history_snapshot(target) == history, "Stored history differed after WebKit")
    check(digest_tree(home) == before, "Application changed original data")
    with start(dest, target) as api:
        check(api.request("/copilot/privacy")["local_only"], "Old provider was enabled")
        check(api.request("/copilot/config")["provider"] == "offline", "Non-local provider on migration")
        for sample in (primary, archive):
            verify_project(api, sample)
        updated = continue_offline(api, edit_project(api, primary, "RC"))
    new_history = history_snapshot(target)
    check(new_history[0][:-2] == history[0] and new_history[1][:-2] == history[1],
          "Adding a local conversation altered a previous row")
    with start(dest, target) as api:
        check(api.request("/copilot/privacy")["local_only"], "Local-only changed on restart")
        verify_project(api, updated)
        verify_project(api, archive)
    check(history_snapshot(target) == new_history, "Restart altered stored conversations")
    check(digest_tree(home) == before, "Original changed before rollback")
    saved = digest_tree(target)
    again = subprocess.run(helper(dest, home, target), cwd=work, env=isolated_env(work),
                           timeout=30, capture_output=True)
    check(again.returncode == 1 and digest_tree(target) == saved, "Repeat migration destroyed independent edits")
    check(digest_tree(home) == before, "Repeat migration changed original data")
    print(title, "destination reopened. Note, draft, conflict, rejected request, offline reply and retry. Original bytes unchanged.",
          flush=True)

    # Run the actual old service on its original synthetic library, make
    # independent changes, restart it, then reopen the destination once more.
    with start(old, home) as api:
        verify_project(api, primary)
        verify_project(api, archive)
        restored = edit_project(api, primary, "После возврата")
    check(history_snapshot(home) == history, "Rollback changed an earlier conversation")
    restored, rollback_history = continue_history(home, restored, "После возврата")
    check(new_history != rollback_history, "Test failed to exercise divergent histories")
    with start(old, home) as api:
        verify_project(api, restored)
        verify_project(api, archive)
    check(history_snapshot(home) == rollback_history, "Old version did not retain its new history")
    check(digest_tree(target) == saved, "Rollback changed the independent destination")
    rolled_back = digest_tree(home)
    with start(dest, target) as api:
        check(api.request("/copilot/privacy")["local_only"], "Rollback changed privacy")
        verify_project(api, updated)
        verify_project(api, archive)
    check(history_snapshot(target) == new_history, "Destination lost its own conversation")
    check(digest_tree(home) == rolled_back, "Opening the destination changed the original after rollback")
    if ancestor:
        check(digest_tree(first) == previous, "Earlier version changed during rollback")
    print(title, "OK. Rollback and both restarts. Two projects,", len(history[0]), "initial messages,",
          len(new_history[0]), "on each independent branch. Local-only destination.", flush=True)


def version(bundle):
    info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
    return str(info["CFBundleShortVersionString"]) + " (" + str(info["CFBundleVersion"]) + ")"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("studio", type=Path)
    parser.add_argument("application", type=Path)
    parser.add_argument("--from-preview", type=Path, help="Also migrate all three Preview profiles")
    parser.add_argument("--only", choices=("1.5", "1.6", "preview", "preview-1.5", "preview-1.6"))
    parser.add_argument("--evidence", type=Path, help="Use a new evidence folder on each invocation")
    parser.add_argument("--require-current-helper", action="store_true")
    parser.add_argument("--check-cancel-window", action="store_true",
                        help="Also dispatch the visible AppKit cancel button during an isolated transfer")
    args = parser.parse_args()
    packaged = args.application / "Contents/Resources/migrate.py"
    matches = packaged.read_bytes() == Path(__file__).with_name("migrate.py").read_bytes()
    print("Destination", version(args.application), "migration helper matches checkout:", matches, flush=True)
    if args.require_current_helper:
        check(matches, "Rebuild the destination before release verification")
    if not matches:
        print("Different packaged helper. Skipping the packaged cancellation test.", flush=True)
    profiles = [
        (args.old, "1.5", "ReverseMaxxing", None),
        (args.studio, "1.6", "ReverseMaxxing Studio", None),
    ]
    if args.from_preview:
        profiles.extend([
            (args.from_preview, "preview", "ReverseMaxxing Studio 2/Library", None),
            (args.from_preview, "preview-1.5", "ReverseMaxxing Studio 2/From 1.5", args.old),
            (args.from_preview, "preview-1.6", "ReverseMaxxing Studio 2/From 1.6", args.studio),
        ])
    if args.only:
        profiles = [p for p in profiles if p[1] == args.only]
        if not profiles:
            parser.error("A Preview check needs --from-preview PREVIEW.app")
    if args.evidence:
        for _, label, _, _ in profiles:
            if (args.evidence / label).exists():
                parser.error("Choose a fresh evidence directory. Existing results will not be overwritten.")
    for app, title, label, ancestor in profiles:
        print("Checking", title, version(app), flush=True)
        with TemporaryDirectory(prefix="studio-copy-check-") as root:
            verify_version(app, args.application, Path(root).resolve(), title, label, args.evidence, ancestor, matches,
                           args.check_cancel_window and title == profiles[0][1])
    print("Library checks passed:", len(profiles), flush=True)
