# SPDX-License-Identifier: MIT
"""Reader → Studio → Reader, offline, with disposable files and SQLite."""
import argparse
import asyncio
import hashlib
import importlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[1]
MIB = 1 << 20
MAX = 108 * MIB
VALUES = [2**53-1, 2**53, 2**53+1, -(2**53-1), -2**53, -(2**53+1), -(2**63), 2**63-1, 2**64-1]


def check(ok, message):
    if not ok:
        raise AssertionError(message)


def node(home, action, amount=0):
    subprocess.run(["node", ROOT/"tools/transfer-fixture.mjs", action, home, str(amount)], check=True)


def verify_numbers(value):
    got = value["layout"]["numbers"]
    print("Integer tokens", got, flush=True)
    check(got == VALUES and all(type(n) is int for n in got), "Changed integer tokens")


def identity(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


async def transfer(home, api, client, size):
    reader = home/"reader.json"
    metadata = {"numbers": VALUES} if not size else {"edition": "été"}
    (home/"metadata.json").write_text(json.dumps(metadata), encoding="utf8")
    previous = len(api.store.projects())
    node(home, "generate", size)
    if size > MAX:
        # The preceding test wrote exactly MAX. One additional legal whitespace
        # byte must fail before a new project and its records can be created.
        check(reader.stat().st_size == MAX, "Missing boundary document")
        with reader.open("ab") as output:
            output.write(b" ")
    with reader.open("rb") as src:
        response = await client.post("/api/projects/import", files={"file": ("copy.json", src)})
    print("Studio import", reader.stat().st_size, "bytes, HTTP", response.status_code, flush=True)
    expected = 413 if size > MAX else 200
    check(response.status_code == expected, f"Expected {expected}, got {response.status_code}")
    check(len(api.store.projects()) == previous + (expected == 200), "Partial or missing import")
    if expected == 413:
        return
    pid = response.json()["id"]
    # Reopen the SQLite library and all stored files without a live UI session.
    api.store = api.Store(api.store.root)
    url = f"/api/projects/{pid}/"
    project = api.store.project(pid)
    check(project["name"] == "Musée" and len(project["binaries"]) == 2, "Missing files")
    check(project["layout"]["rmxPlaygroundV1"]["progress"]["completed"] == [0, 4], "Progress changed")
    if not size:
        verify_numbers(project)
    for kind, route in [("portable","portable"), ("legacy","portable?target=1.5"), ("classic","export?legacy=true")]:
        if size and kind != "portable":
            continue
        output = await client.get(url+route)
        check(output.status_code == 200, f"Export failed: {output.status_code}")
        if size:
            check(len(output.content) == size, "Unexpected encoded size")
        (home/"studio.json").write_bytes(output.content)
        del output
        node(home, "save", size or kind)
        if not size:
            saved = json.loads((home/"saved.json").read_bytes())
            verify_numbers(saved["project"] if kind == "classic" else saved)
        if kind == "portable":
            node(home, "reopen", size)
            check(identity(reader) == identity(home/"again.json"), "Round trip changed the document")
            print("Identical Reader round trip", identity(reader), flush=True)
    if not size:
        for route in ["export", "export?legacy=true"]:
            original = await client.get(url+route)
            check(original.status_code == 200, "Manifest export failed")
            with patch.object(api.project_io, "JSON_LIMIT", len(original.content)-1):
                check((await client.get(url+route)).status_code == 413, "Oversized manifest accepted")
    if size == MAX:
        first = project["binaries"][0]["id"]
        api.store.annotate(first, api.Annotation(address="0x0000", name="entry", comment="café!", bookmark=True))
        rejected = await client.get(url+"portable")
        print("Studio oversized export HTTP", rejected.status_code, flush=True)
        check(rejected.status_code == 413, "Oversized export reached the save dialog")
        check(api.store.annotations(first)[0]["comment"] == "café!", "Large export refusal lost work")


async def suite(home, only):
    runpy.run_path(str(ROOT/"port/independent/stage.py"))["service"](home)
    sys.path.insert(0, str(home))
    with patch.dict(os.environ, HOME=str(home), RMX_USER_HOME=str(home), RMX_DATA_DIR=str(home/"library")):
        api = importlib.import_module("reversemaxxing.app")
        headers = {"Authorization":"Bearer "+api.TOKEN, "X-RMX-Client":"studio"}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), headers=headers,
                                     base_url="http://offline.invalid", trust_env=False) as client:
            # Inert bytes are only for project storage. No engine or model needed.
            with patch.object(api, "start_analysis", return_value=None):
                if only != "size":
                    await transfer(home, api, client, 0)
                    print("PASS integer metadata, annotations and course", flush=True)
                if only != "numbers":
                    failures = []
                    for size in [100*MIB-1, 100*MIB, 100*MIB+1, MAX-1, MAX, MAX+1]:
                        try:
                            await transfer(home, api, client, size)
                        except (AssertionError, subprocess.CalledProcessError) as error:
                            print("FAILED", size, str(error), flush=True)
                            failures.append(size)
                    check(not failures, f"Failed boundaries: {failures}")
                    print("PASS transfer boundaries and refusal", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=["size", "numbers"])
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="rmx-transfer-") as folder:
        asyncio.run(suite(Path(folder).resolve(), args.only))
