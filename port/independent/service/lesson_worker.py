# SPDX-License-Identifier: MIT
"""Drive one developer-launched program via Apple's Python bindings."""
import json
import os
import subprocess
import sys

MAX_FRAMES = 36
MAX_THREADS = 80
MAX_MODULES = 128
MAX_STOPS = 64


def describe_frame(frame):
    line = frame.GetLineEntry()
    number = line.GetLine() if line.IsValid() else 0
    return {"name": (frame.GetFunctionName() or "—")[:160],
            "file": (line.GetFileSpec().GetFilename() or "")[:160],
            "line": number if 0 < number <= 9_999_999 else 0}


def variables(frame):
    # Static, in-scope values only. Do not run language formatters or follow
    # pointers. A frame may lack variable information in an optimized build.
    local = frame.GetVariables(True, True, False, True, lldb.eNoDynamicValues)
    result = []
    for i in range(min(local.GetSize(), 40)):
        value = local.GetValueAtIndex(i)
        value.SetPreferSyntheticValue(False)
        kind = value.GetType()
        if kind.IsPointerType() or kind.IsReferenceType():
            continue
        result.append([(value.GetName() or "")[:120], (value.GetValue() or "…")[:200]])
    return result


def check(error):
    if error is not None and error.Fail():
        raise ValueError(error.GetCString() or "LLDB error")


class Lesson:
    def __init__(self):
        self.debugger = d = lldb.SBDebugger.Create(False)
        d.SkipLLDBInitFiles(True)
        d.SkipAppInitFiles(True)
        d.SetAsync(True)
        for setting in ("target.load-script-from-symbol-file false",
                        "symbols.enable-external-lookup false"):
            result = lldb.SBCommandReturnObject()
            d.GetCommandInterpreter().HandleCommand("settings set " + setting, result)
            if not result.Succeeded():
                raise ValueError("Incompatible LLDB version")
        self.target = d.CreateTarget(os.path.abspath("program"))
        if not self.target.IsValid():
            raise ValueError("LLDB не удалось прочитать этот файл.")
        self.breakpoints = {}
        self.output = ""
        self.process = None
        self.thread = self.frame = self.total_stops = 0
        self.history = []
        self.last_stop = None
        self.last_action = "run"
        self.modules = []
        self.module_count = 0

    def state(self):
        if not self.process:
            return "loaded"
        event = lldb.SBEvent()
        while self.debugger.GetListener().GetNextEvent(event):
            pass
        for read in (self.process.GetSTDOUT, self.process.GetSTDERR):
            for _ in range(8):
                data = read(4096)
                if not data:
                    break
                self.output = (self.output + data)[-32768:]
        code = self.process.GetState()
        if code in (lldb.eStateStopped, lldb.eStateCrashed, lldb.eStateSuspended):
            return "stopped"
        if code in (lldb.eStateExited, lldb.eStateDetached, lldb.eStateInvalid, lldb.eStateUnloaded):
            return "exited"
        return "running"

    def breakpoint(self, name):
        if name in self.breakpoints:
            if not self.target.BreakpointDelete(self.breakpoints[name]):
                raise ValueError("Не удалось удалить точку останова.")
            del self.breakpoints[name]
            return
        if len(self.breakpoints) >= 128:
            raise ValueError("Удалите одну из 128 точек останова.")
        file, separator, number = name.rpartition(":")
        if separator and number.isdecimal():
            modules = lldb.SBFileSpecList()
            modules.Append(self.target.GetExecutable())
            # Only this executable. Do not silently move a requested line
            # to the nearest function when the selected line has no code.
            bp = self.target.BreakpointCreateByLocation(
                lldb.SBFileSpec(file, False), int(number), 0, 0, modules, False)
            failure = "Нет кода для этой строки. Проверьте отладочные символы и имя файла."
        else:
            bp = self.target.BreakpointCreateByName(name, self.target.GetExecutable().GetFilename())
            failure = "Нет функции с таким именем."
        if not bp.GetNumLocations():
            self.target.BreakpointDelete(bp.GetID())
            raise ValueError(failure)
        self.breakpoints[name] = bp.GetID()

    def threads(self):
        # In asynchronous mode LLDB may still select main (blocked in join)
        # after another thread hits a source breakpoint. Prefer that stop
        # reason, while preserving the selected thread for a general Pause.
        main = self.process.GetSelectedThread()
        found = [main] if main.IsValid() else []
        for index in range(min(self.process.GetNumThreads(), MAX_THREADS)):
            item = self.process.GetThreadAtIndex(index)
            if item.IsValid() and item.GetThreadID() != main.GetThreadID():
                found.append(item)
            if len(found) == MAX_THREADS:
                break
        for index, item in enumerate(found):
            if item.GetStopReason() in (lldb.eStopReasonBreakpoint, lldb.eStopReasonPlanComplete):
                found.insert(0, found.pop(index))
                break
        return found

    def act(self, op, name, args, frame=0, thread=0):
        state = self.state()
        if op == "run" and state in ("loaded", "exited"):
            info = lldb.SBLaunchInfo(args)
            info.SetWorkingDirectory(os.getcwd())
            info.SetLaunchFlags(lldb.eLaunchFlagDebug)
            info.SetEnvironmentEntries(["HOME=" + os.getcwd(), "PATH=/usr/bin:/bin",
                                        "TMPDIR=" + os.getcwd()], False)
            error = lldb.SBError()
            process = self.target.Launch(info, error)
            check(error)
            self.process = process
            self.output = ""
            self.history.clear()
            self.last_stop = None
            self.thread = self.frame = self.total_stops = 0
        elif op == "breakpoint" and state != "running" and name:
            self.breakpoint(name)
        elif op in ("enable", "disable") and state != "running":
            if name not in self.breakpoints:
                raise ValueError("Точка останова удалена.")
            bp = self.target.FindBreakpointByID(self.breakpoints[name])
            bp.SetEnabled(op == "enable")
            if not bp.IsValid() or bp.IsEnabled() != (op == "enable"):
                raise ValueError("Не удалось изменить точку останова.")
        elif state == "stopped" and op == "thread":
            if not 0 <= thread < len(self.threads()):
                raise ValueError("Этот поток недоступен.")
            self.thread = thread
            self.frame = 0
        elif state == "stopped" and op == "frame":
            threads = self.threads()
            if self.thread >= len(threads) or not 0 <= frame < min(MAX_FRAMES, threads[self.thread].GetNumFrames()):
                raise ValueError("Этот кадр недоступен.")
            self.frame = frame
        elif state == "stopped" and op == "continue":
            check(self.process.Continue())
        elif state == "stopped" and op in ("into", "next", "out"):
            threads = self.threads()
            if not threads:
                raise ValueError("Нет остановленного потока.")
            active = threads[0]
            check({"into": active.StepInto, "next": active.StepOver, "out": active.StepOut}[op]())
        elif op == "pause" and state == "running":
            check(self.process.Stop())
        elif op == "stop" and state in ("stopped", "running"):
            check(self.process.Kill())
        elif op != "status":
            raise ValueError("Недоступно в текущем состоянии.")
        if op in ("run", "continue", "into", "next", "out", "stop", "pause"):
            # With asynchronous execution LLDB may still expose the *previous*
            # stop until the next process event. Never display it as a new one.
            self.last_action = op
            return self.snapshot("running")
        return self.snapshot()

    def snapshot(self, state=None):
        state = state or self.state()
        if state != "running":
            self.module_count = self.target.GetNumModules()
            self.modules = []
            for i in range(min(MAX_MODULES, self.module_count)):
                module = self.target.GetModuleAtIndex(i)
                self.modules.append((module.GetFileSpec().GetFilename() or "—")[:120])
        frames = []
        values = []
        summaries = []
        points = []
        for name, identifier in self.breakpoints.items():
            bp = self.target.FindBreakpointByID(identifier)
            points.append({"name": name, "number": identifier, "enabled": bp.IsEnabled(),
                           "hits": bp.GetHitCount()})
        reason = ""
        threads = self.threads() if state == "stopped" else []
        if threads:
            for item in threads:
                summaries.append({
                    "id": str(item.GetThreadID()), "name": (item.GetName() or "")[:96],
                    "frame": describe_frame(item.GetFrameAtIndex(0)) if item.GetNumFrames() else None,
                })
            reason = threads[0].GetStopDescription(180) or ""
            stamp = self.process.GetStopID()
            if stamp != self.last_stop or self.thread >= len(threads):
                self.thread = self.frame = 0
            thread = threads[self.thread]
            for index in range(min(MAX_FRAMES, thread.GetNumFrames())):
                frames.append(describe_frame(thread.GetFrameAtIndex(index)))
            if frames:
                if stamp != self.last_stop:
                    self.frame = 0
                    self.total_stops += 1
                    self.last_stop = stamp
                    self.history.append(dict(frames[0], step=self.total_stops, action=self.last_action,
                                             thread_id=summaries[0]["id"]))
                    self.history = self.history[-MAX_STOPS:]
                if self.frame >= len(frames):
                    self.frame = 0
                values = variables(thread.GetFrameAtIndex(self.frame))
        return dict(state=state, reason=reason, stack=frames, locals=values,
                    frame=self.frame if frames else 0,
                    thread=self.thread if threads else 0, threads=summaries, breakpoint_details=points,
                    thread_count=self.process.GetNumThreads() if state == "stopped" else 0,
                    pid=self.process.GetProcessID() if self.process else None,
                    modules=self.modules, module_count=self.module_count,
                    history=self.history, total_stops=self.total_stops,
                    output=self.output, breakpoints=list(self.breakpoints),
                    exit_code=self.process.GetExitStatus() if state == "exited" else None)

    def close(self):
        if self.process and self.state() in ("stopped", "running"):
            self.process.Kill()
        lldb.SBDebugger.Destroy(self.debugger)


def serve():
    lesson = Lesson()
    try:
        for line in sys.stdin:
            try:
                reply = lesson.act(**json.loads(line))
            except Exception as exc:
                reply = {"error": str(exc)[:320]}
            print(json.dumps(reply), flush=True)
    finally:
        lesson.close()


if __name__ == "__main__":
    bindings = subprocess.check_output(["/usr/bin/xcrun", "lldb", "-P"], text=True, timeout=8).strip()
    sys.path.insert(0, bindings)
    import lldb
    serve()
