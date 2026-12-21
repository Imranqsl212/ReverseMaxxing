# SPDX-License-Identifier: MIT
"""Run two local addition examples, without opening any user projects."""
import asyncio
from pathlib import Path
import subprocess
import sys
import tempfile


# Build in a fresh directory. Keep the matching object file beside our own
# source so that the linked Mach-O's local debug map remains valid for LLDB.
THREAD_DEMO = r"""
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static unsigned answer;
static int wait_for_pause;

static void *add_in_worker(void *unused) {
    pthread_setname_np("addition");
    unsigned left = 65;
    puts("worker ready");
    fflush(stdout);
    for (unsigned tick = 0; wait_for_pause && tick < 600; ++tick) {
        usleep(50000);
    }
    answer = left + 35;
    return NULL;
}

int main(int argc, char **argv) {
    if (argc != 3 || strcmp(argv[2], "plus 35") != 0) return 2;
    wait_for_pause = strcmp(argv[1], "wait") == 0;
    unsigned expected = 100;
    pthread_t helper;
    if (pthread_create(&helper, NULL, add_in_worker, NULL)) return 3;
    if (pthread_join(helper, NULL)) return 4;
    printf("Threads: %u\n", answer);
    return answer == expected ? 0 : 5;
}
"""


def compile_threads(directory):
    source = directory / "threaded_add35.c"
    source.write_text(THREAD_DEMO, encoding="utf-8")
    obj = source.with_suffix(".o")
    executable = source.with_suffix("")
    for options in (("-g", "-O0", "-c", source, "-o", obj), (obj, "-o", executable)):
        subprocess.run(["/usr/bin/xcrun", "clang", *options], cwd=directory, check=True, timeout=30)
    line = next(i for i, text in enumerate(THREAD_DEMO.splitlines(), 1) if "answer = left" in text)
    return executable, source.name, line


async def check_threads(debugger, directory):
    from reversemaxxing.debug_session import digest

    program, filename, line = compile_threads(directory)
    original = digest(program)
    session = await debugger.load(program, original)
    assert session["state"] == "loaded" and session["source"] == ""

    async def send(op, **params):
        return await debugger.action(session["session"], op, **params)

    async def wait_for(state, marker=""):
        for _ in range(180):
            status = await send("status")
            if status["state"] == state and marker in status["output"]:
                return status
            if status["state"] == "exited":
                raise AssertionError(("unexpected exit", status["exit_code"], status["output"]))
            await asyncio.sleep(.075)
        raise TimeoutError((state, marker, status["state"]))

    await send("run", args=["wait", "plus 35"])
    running = await wait_for("running", "worker ready")
    await send("pause")
    paused = await wait_for("stopped")
    assert paused["pid"] == running["pid"] and paused["thread_count"] >= 2
    assert paused["history"][-1]["action"] == "pause"
    seen = {}
    for index, item in enumerate(paused["threads"]):
        viewed = await send("thread", thread=index)
        assert viewed["thread"] == index and viewed["history"] == paused["history"]
        assert viewed["stack"][0] == item["frame"]
        for frame, data in enumerate(viewed["stack"]):
            if data["file"] != filename:
                continue
            selected = await send("frame", frame=frame)
            assert selected["frame"] == frame and selected["thread"] == index
            assert (await send("status"))["history"] == paused["history"]
            seen[data["name"]] = (item["id"], dict(selected["locals"]))
    assert "main" in seen and "add_in_worker" in seen, list(seen)
    assert seen["main"][0] != seen["add_in_worker"][0]
    assert seen["main"][1]["expected"] == "100"
    assert seen["add_in_worker"][1]["left"] == "65"
    await send("continue")
    await asyncio.sleep(.2)
    assert (await send("status"))["state"] == "running"
    await send("stop")
    assert (await wait_for("exited"))["pid"] == running["pid"]
    print("Threaded demo • arguments, pause, two native stacks, frame locals, resume and stop OK")

    await send("breakpoint", name=f"{filename}:{line}")
    await send("run", args=["finish", "plus 35"])
    hit = await wait_for("stopped")
    assert hit["pid"] != running["pid"] and hit["total_stops"] == 1
    assert hit["thread"] == 0 and hit["frame"] == 0
    assert hit["history"][0]["thread_id"] == hit["threads"][0]["id"]
    assert hit["stack"][0] == dict(name="add_in_worker", file=filename, line=line), hit["stack"][0]
    assert ["left", "65"] in hit["locals"]
    assert hit["breakpoint_details"][0]["hits"] == 1
    assert hit["breakpoint_details"][0]["number"] > 0
    # Viewing the main thread must leave the next step on the worker.
    assert (await send("thread", thread=1))["thread"] == 1
    await send("next")
    stepped = await wait_for("stopped")
    assert stepped["thread"] == 0 and stepped["threads"][0]["id"] == hit["threads"][0]["id"]
    assert stepped["stack"][0]["line"] == line + 1
    await send("continue")
    done = await wait_for("exited")
    assert done["exit_code"] == 0 and "Threads: 100" in done["output"]
    assert digest(program) == original
    print("Threaded demo • fresh child, local source breakpoint, worker step and result 100 OK")

    await send("run", args=["wait", "plus 35"])
    await wait_for("running", "worker ready")
    worker, folder = debugger.proc, Path(debugger.folder.name)
    assert await send("close") == {"state": "closed"}
    assert worker.returncode == 0 and not folder.exists()
    try:
        await send("status")
    except ValueError:
        pass
    else:
        raise AssertionError("closed session still available")
    print("Threaded demo • close during Run, worker shutdown, temporary copy removal OK")


async def check(folder):
    sys.path.insert(0, str(Path(folder).resolve() / "Contents/Resources"))
    from reversemaxxing.debug_session import Session
    debugger = Session()
    try:
        loaded = await debugger.load()
        assert loaded["state"] == "loaded"
        assert loaded["pid"] is None and loaded["history"] == []
        assert "unsigned add35(" in loaded["source"]

        async def action(op, name="", *, args=(), frame=0, thread=0):
            info = await debugger.action(loaded["session"], op, name, args, frame, thread)
            for _ in range(150):
                if info["state"] != "running":
                    return info
                await asyncio.sleep(.075)
                info = await debugger.action(loaded["session"], "status")
            raise TimeoutError(op)

        async def rejected(op, *params, **kw):
            try:
                await action(op, *params, **kw)
            except ValueError:
                return
            raise AssertionError("Expected rejection of " + op)

        await rejected("frame", frame=0)
        await rejected("thread", thread=0)
        await rejected("enable", "main")
        await rejected("breakpoint", "demo.c:9900")
        await action("breakpoint", "main")
        await action("breakpoint", "add35")
        first = await action("run", args=["65", "plus 35"])
        assert first["pid"] > 0 and "program" in first["modules"]
        assert first["module_count"] >= len(first["modules"])
        assert first["stack"][0]["file"] == "demo.c" and first["stack"][0]["line"] == 5
        assert first["state"] == "stopped" and "main" in first["stack"][0]["name"]
        assert first["threads"][0]["frame"] == first["stack"][0]
        assert first["thread_count"] >= len(first["threads"]) > 0
        assert first["breakpoint_details"][0]["hits"] == 1
        assert (await action("thread", thread=0))["stack"] == first["stack"]
        await rejected("thread", thread=79)
        assert len(first["history"]) == 1 and first["history"][0]["action"] == "run"
        assert (await action("status"))["history"] == first["history"]
        second = await action("continue")
        assert second["pid"] == first["pid"]
        assert ["value", "65"] in second["locals"]
        assert "add35" in second["stack"][0]["name"]
        await rejected("frame", frame=35)
        parent = await action("frame", frame=1)
        assert parent["frame"] == 1 and "main" in parent["stack"][1]["name"]
        assert "value" not in dict(parent["locals"])
        assert (await action("status"))["frame"] == 1
        assert (await action("frame", frame=0))["locals"] == second["locals"]
        assert second["history"] == parent["history"] and len(second["history"]) == 2
        result = await action("continue")
        assert result["state"] == "exited" and result["exit_code"] == 0
        assert "ReverseMaxxing demo: 100" in result["output"]
        print("Mac demo • main → add35(65) → 100, PID, modules, frames and locals OK")

        disabled = await action("disable", "main")
        assert disabled["breakpoint_details"][0]["enabled"] is False
        await action("breakpoint", "add35")
        location = await action("breakpoint", "demo.c:5")
        assert location["breakpoints"] == ["main", "demo.c:5"]
        again = await action("run")
        assert again["state"] == "stopped" and again["stack"][0]["line"] == 5
        assert again["total_stops"] == 1 and not again["output"]
        assert again["pid"] > 0 and again["pid"] != first["pid"]
        step = await action("into")
        assert ["value", "65"] in step["locals"]
        assert step["history"][-1]["action"] == "into"
        back = await action("out")
        assert back["stack"][0]["name"].endswith("main")
        if back["stack"][0]["line"] == 5:
            back = await action("next")
        assert back["stack"][0]["line"] == 6
        assert ["answer", "100"] in back["locals"]
        after_print = await action("next")
        assert after_print["state"] == "stopped" and after_print["stack"][0]["line"] == 7
        assert after_print["history"][-1]["action"] == "next"
        assert (await action("breakpoint", "demo.c:5"))["breakpoints"] == ["main"]
        end = await action("continue")
        assert end["state"] == "exited" and end["exit_code"] == 0
        assert end["output"].count("ReverseMaxxing demo: 100") == 1
        print("Mac demo • restart, source lines, step in/out and stop history OK")

        ignored = await action("run")
        assert ignored["state"] == "exited" and ignored["exit_code"] == 0 and not ignored["history"]
        enabled = await action("enable", "main")
        assert enabled["breakpoint_details"][0]["enabled"] is True
        assert (await action("run"))["state"] == "stopped"
        print("Mac demo • child thread, breakpoint hit count, disable and enable OK")
        assert (await action("stop"))["state"] == "exited"
        await action("breakpoint", "main")
        final = await action("run")
        assert final["state"] == "exited" and final["exit_code"] == 0
        assert final["history"] == [] and "ReverseMaxxing demo: 100" in final["output"]
        print("Mac demo • stop and fresh launch without breakpoints OK")
        with tempfile.TemporaryDirectory(prefix="addition-test-") as directory:
            await check_threads(debugger, Path(directory).resolve())
    finally:
        await debugger.close()


if __name__ == "__main__":
    asyncio.run(check(sys.argv[1]))
