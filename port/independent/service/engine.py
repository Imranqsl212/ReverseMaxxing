"""Async client for one private, read-only Ghidra worker.

Only file identities are retained here. The serialized worker can keep the
previous small program for A/B review, with one active decompiler.
"""
import asyncio
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import tempfile
import time


_ROOT = Path(__file__).resolve().parent.parent
# CPython does not search PATH for imported extension dependencies. Keep this
# handle alive while JPype uses the C++ runtime shipped in the private JRE.
_WINDOWS_DLLS = (
    "import os; "
    "_java_bin = os.add_dll_directory(os.path.join(os.environ['JAVA_HOME'], 'bin')); "
)
_START = (
    "import importlib,sys; "
    "sys.path[:0] = sys.argv[1:3]; "
    "importlib.import_module(sys.argv[3]).main()"
)
_MAX_REPLY = 64 << 20
_LOCK = asyncio.Lock()
_documents = {}
_process = None
_temporary = None
_links = None
_active = None
_compact = False
_fragment_timer = None

# Opt-in smoke diagnostics for a disposable, single-import profile. The
# worker's stderr stays private. Only these fixed labels can leave the service,
# once per process. No file names, addresses, session IDs or exception text.
_SMOKE = os.environ.get("RMX_SMOKE_PHASES") == "1"
_WORKER_PHASES = ("worker-started", "copy-verified", "metadata-ready", "runtime-ready",
                  "program-loaded", "analysis-complete", "result-created")
_PHASES = {*_WORKER_PHASES, "request-received", "job-started", "result-stored",
           "job-failed", "job-cancelled"}
_observed = set()


def smoke_phase(name):
    if _SMOKE and name in _PHASES and name not in _observed and sys.stderr is not None:
        _observed.add(name)
        with contextlib.suppress(OSError, ValueError):
            print("RMX-SMOKE", name, file=sys.stderr, flush=True)


def _address(value):
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", value):
        raise ValueError("Expected a hexadecimal function address.")
    return hex(int(value, 16))


def is_loaded(digest):
    """Scheduling hint only. Each actual read rechecks its document under the lock."""
    return bool(digest and _active == digest and _process is not None and _process.returncode is None)


def _packages():
    packaged = _ROOT / "packages"
    if packaged.is_dir():
        return packaged
    # Allow a separately installed PyGhidra in the source-based test suite.
    spec = importlib.util.find_spec("pyghidra")
    if not spec or not spec.origin:
        raise RuntimeError("The required PyGhidra runtime is unavailable.")
    return Path(spec.origin).resolve().parents[1]


async def _dispose(worker, directory, links, interrupted_load):
    try:
        if worker and worker.returncode is None:
            worker.stdin.close()
            try:
                # EOF lets an idle worker finish normally. A busy loader
                # cannot observe it until analysis returns. Give only that
                # private process a short grace period on cancellation.
                if interrupted_load:
                    try:
                        await asyncio.wait_for(worker.communicate(), 0.15)
                        return
                    except TimeoutError:
                        if worker.returncode is None:
                            with contextlib.suppress(ProcessLookupError):
                                if os.name == "posix":
                                    os.killpg(worker.pid, signal.SIGTERM)
                                else:
                                    worker.terminate()
                await asyncio.wait_for(worker.communicate(), 1.5 if interrupted_load else 4)
            except (TimeoutError, BrokenPipeError, ConnectionResetError):
                if worker.returncode is None:
                    with contextlib.suppress(ProcessLookupError):
                        if os.name == "posix":
                            os.killpg(worker.pid, signal.SIGKILL)
                        else:
                            worker.kill()
                await worker.communicate()
    finally:
        try:
            if links is not None:
                await asyncio.to_thread(links.cleanup)
        finally:
            if directory is not None:
                await asyncio.to_thread(directory.cleanup)


async def _stop(*, interrupted_load=False):
    global _process, _temporary, _active, _links, _fragment_timer
    if _fragment_timer is not None:
        _fragment_timer.cancel()
        _fragment_timer = None
    worker, directory, links = _process, _temporary, _links
    _active = _temporary = _process = _links = None
    if worker is None and directory is None and links is None:
        return
    # A second cancellation (e.g. quit during Stop) must not leave the
    # worker alive or release the document lock ahead of its finalizer.
    finish = asyncio.create_task(_dispose(worker, directory, links, interrupted_load))
    cancelled = False
    while not finish.done():
        try:
            await asyncio.shield(finish)
        except asyncio.CancelledError:
            cancelled = True
    finish.result()
    if cancelled:
        raise asyncio.CancelledError()


def _classpath_path(path):
    text = os.fspath(path)
    return text.isascii() and os.pathsep not in text


def _windows_classpath(path):
    """Keep the ASCII spelling returned by Windows. resolve() expands it again."""
    if _classpath_path(path):
        return path
    import ctypes
    from ctypes import wintypes
    short = ctypes.WinDLL("kernel32", use_last_error=True).GetShortPathNameW
    short.argtypes = (wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD)
    short.restype = wintypes.DWORD
    text = os.fspath(path)
    size = short(text, None, 0)
    if 0 < size <= 32768:
        buffer = ctypes.create_unicode_buffer(size)
        if 0 < short(text, buffer, size) < size and _classpath_path(buffer.value):
            return Path(buffer.value)
    # NTFS may have 8.3 name generation disabled. Leave user data where it is.
    raise RuntimeError("No ASCII path for the Java classpath. Restart Studio with "
                       "--install-root pointing to a writable ASCII folder without semicolons.")


def _runtime_paths(packages, env, work):
    """JPype requires ASCII for both JARs with Ghidra's system class loader.

    Use process-owned links only for the installed runtimes. The private
    document, settings and Java temporary data stay under the normal work
    folder. Nothing is written to the signed application.
    """
    global _links
    ghidra = Path(env["GHIDRA_INSTALL_DIR"])
    if os.name == "nt":
        packages = _windows_classpath(packages)
        env["GHIDRA_INSTALL_DIR"] = str(_windows_classpath(ghidra))
        return packages
    # Sleigh 12.2 opens sibling lock files while enumerating languages.
    # An ad-hoc signed .app can be writable by its owner. Keep the engine's
    # writable view under the worker's lifetime, even for an ASCII app path.
    bundled = (sys.platform == "darwin" and
               ghidra.parts[-4:] == ("Contents", "Resources", "engines", "ghidra"))
    if os.name != "posix" or (not bundled and all(map(_classpath_path, (packages, ghidra)))):
        return packages
    # Ghidra writes to XDG_CACHE_HOME/ghidra. A link in that location
    # would place the cache inside the signed bundle. Isolate aliases
    # even when the private work folder itself can be used as parent.
    # /tmp is available on both macOS and Linux. Do not resolve it here:
    # macOS resolves it to /private/tmp and Linux has no /private/tmp.
    parent = work if _classpath_path(work) else "/tmp"
    _links = tempfile.TemporaryDirectory(dir=parent, prefix="rmx-classpath-")
    directory = Path(_links.name)
    for name, target in (("python-packages", packages), ("engine-install", ghidra)):
        (directory / name).symlink_to(target.resolve(strict=True), target_is_directory=True)
    if bundled:
        env["RMX_ENGINE_VIEW"] = str(directory)
    env["GHIDRA_INSTALL_DIR"] = str(directory / "engine-install")
    return directory / "python-packages"


async def _start(*, compact=False):
    global _process, _temporary, _compact
    # JPype cannot change a running VM's heap or processor count. Never
    # reuse a compact process for legacy Studio or a standard Deep project.
    if _process and _process.returncode is None and _compact == compact:
        return
    await _stop()
    if not os.environ.get("GHIDRA_INSTALL_DIR"):
        raise RuntimeError("Ghidra installation is unavailable.")
    packages = _packages()
    _temporary = tempfile.TemporaryDirectory(prefix="rmx-static-")
    work = _temporary.name
    env = {key: os.environ[key] for key in (
        "JAVA_HOME", "JAVA_HOME_OVERRIDE", "GHIDRA_INSTALL_DIR", "PATH", "SYSTEMROOT"
    ) if key in os.environ}
    env.update(HOME=work, TMPDIR=work, TEMP=work, TMP=work, XDG_CONFIG_HOME=work,
               XDG_CACHE_HOME=work, LANG="en_US.UTF-8")
    if compact:
        env["RMX_COMPACT_JVM"] = "1"
    startup = _START
    if os.name == "nt":
        startup = _WINDOWS_DLLS + startup
        env.update(USERPROFILE=work, APPDATA=work, LOCALAPPDATA=work,
                   PATHEXT=".COM;.EXE;.BAT;.CMD")
    try:
        packages = _runtime_paths(packages, env, work)
        _process = await asyncio.create_subprocess_exec(
            sys.executable, "-IBS", "-X", "utf8", "-c", startup, str(_ROOT), str(packages),
            __package__ + ".engine_worker", cwd=work, env=env, start_new_session=os.name == "posix",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        _compact = compact
    except (OSError, ValueError, RuntimeError, asyncio.CancelledError):
        await _stop()
        raise


async def _read_reply():
    length = int.from_bytes(await _process.stdout.readexactly(4), "big")
    if not 0 < length <= _MAX_REPLY:
        raise RuntimeError("Static analysis returned an unexpected response size.")
    data = await _process.stdout.readexactly(length)
    reply = await asyncio.to_thread(json.loads, data)
    if not isinstance(reply, dict):
        raise RuntimeError("Invalid static analysis response.")
    return reply


async def _exchange(command):
    observe = _SMOKE and command.get("op") == "load"
    if observe:
        command = {**command, "report_phases": True}
    packet = json.dumps(command).encode("utf-8") + b"\n"
    _process.stdin.write(packet)
    await _process.stdin.drain()
    reply = await _read_reply()
    if observe:
        # Each frame is part of the same time-limited request. Accept only
        # the bounded sequence, including a terminal error at any point.
        for expected in _WORKER_PHASES:
            if "phase" not in reply:
                break
            if reply != {"phase": expected}:
                raise RuntimeError("Unexpected static analysis phase.")
            smoke_phase(expected)
            reply = await _read_reply()
    if "phase" in reply or ("error" not in reply and "result" not in reply):
        raise RuntimeError("Unexpected static analysis reply.")
    return reply


async def _request(operation, timeout, **values):
    try:
        reply = await asyncio.wait_for(_exchange({"op": operation, **values}), timeout)
    except (asyncio.CancelledError, TimeoutError, OSError, EOFError, ValueError, RuntimeError) as exc:
        # A partial reply must never be read as the result of a subsequent command.
        cancelled = isinstance(exc, asyncio.CancelledError)
        await _stop(interrupted_load=cancelled and operation in ("load", "deep_load", "deep_read", "fragment"))
        if cancelled:
            raise
        if isinstance(exc, TimeoutError):
            raise RuntimeError("Static analysis timed out. Reopen the file to retry.") from None
        raise RuntimeError("Static analysis stopped. Reopen the file to retry.") from None
    if "error" in reply:
        if reply.get("invalid"):
            raise ValueError(reply["error"])
        if (operation == "deep_load" and reply.keys() == {"error", "code"}
                and reply["code"] == "deep-temporary-space" and isinstance(reply["error"], str)):
            from .deep_inputs import DiskReserveError
            raise DiskReserveError(reply["error"])
        raise RuntimeError(reply["error"])
    return reply["result"]


async def _load(path, digest, *, force=False):
    global _active
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Expected the file's SHA-256 digest.")
    source = Path(path).absolute()
    await _start()
    if force or _active != digest or _documents.get(digest) != source:
        _active = None
        # Only an already indexed, unchanged library path may reuse a program.
        # Explicit analysis, a new path and diagnostic imports always run in full.
        resume = not force and not _SMOKE and _documents.get(digest) == source
        result = await _request("load", 420, source=str(source), digest=digest, resume=resume)
        _documents[digest] = source
        _active = digest
        return result


async def analyze(path: Path, digest: str) -> tuple[dict, dict]:
    """Read a library artifact and return (file metadata, function index)."""
    async with _LOCK:
        metadata, summary = await _load(path, digest, force=True)
        return metadata, summary


async def ensure(path: Path, digest: str) -> None:
    """Resume an already indexed document after a service restart."""
    async with _LOCK:
        await _load(path, digest)


async def _select(digest):
    path = _documents.get(digest)
    if path is None:
        raise ValueError("Open the file before selecting a function.")
    await _load(path, digest)


async def detail(digest: str, address: str, *, path: Path | None = None) -> dict:
    target = _address(address)
    async with _LOCK:
        # Keep the selection and the read together. Separate ensure() and
        # detail() locks made simultaneous A/B reads load A, B, A, B.
        if path is not None:
            await _load(path, digest)
        else:
            await _select(digest)
        return await _request("detail", 60, address=target)


async def guide(digest: str, addresses: list, bodies: bool) -> list:
    """Read only the requested graph rows or code fragments, in input order."""
    if len(addresses) > (4 if bodies else 100):
        raise ValueError("Split the request into smaller groups of functions.")
    keys = [_address(a) for a in addresses]
    if not keys:
        return []
    async with _LOCK:
        await _select(digest)
        return await _request("guide", 75, addresses=keys, bodies=bool(bodies))


async def browse(path: Path, digest: str, action: str, **options) -> dict:
    """Bind each listing or graph request to a single document under the worker lock."""
    if action not in ("listing", "callgraph"):
        raise ValueError("Unknown document view.")
    async with _LOCK:
        await _load(path, digest)
        return await _request(action, 60, **options)


def _deep_identity(path, digest):
    """Detect replacement of staged files without hashing every page.

    Each import verifies the expected digest while copying. Pages always
    read the worker's private snapshot, never the caller's mutable file.
    """
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Choose a regular file for Deep Analysis.")
    return ("deep", digest, path, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


async def deep(path: Path, digest: str, action: str = "open", *, cursor=None, limit=256, rvas=None,
               compact=False) -> dict:
    """Read one page from the current or freshly reimported Deep module.

    Functions and edges use the opaque next cursor. Bodies return a prefix
    of the requested RVAs in order. Enqueue the remainder on the next call.
    Module switches share the same lock and private worker as legacy views.
    """
    global _active
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Expected the file's SHA-256 digest.")
    if action not in ("open", "functions", "edges", "bodies"):
        raise ValueError("Unknown Deep Analysis view.")
    if type(compact) is not bool:
        raise ValueError("Choose a supported memory profile.")
    if type(limit) is not int or not 1 <= limit <= 1024:
        raise ValueError("Choose a page of 1 to 1024 items.")
    if cursor is not None and (action not in ("functions", "edges") or not isinstance(cursor, str)
                               or not 1 <= len(cursor) <= 256):
        raise ValueError("Invalid Deep Analysis cursor.")
    if action == "bodies":
        if (not isinstance(rvas, list) or not 1 <= len(rvas) <= 16
                or any(not isinstance(x, str) or not re.fullmatch(r"-?0x[0-9a-fA-F]{1,16}", x) for x in rvas)):
            raise ValueError("Choose 1 to 16 hexadecimal function offsets.")
        rvas = [hex(int(x, 16)) for x in rvas]
    elif rvas is not None:
        raise ValueError("Function offsets are only used for reading bodies.")
    source = Path(path).absolute()
    started = time.monotonic()
    async with _LOCK:
        waited = time.monotonic() - started
        identity = _deep_identity(source, digest)
        spin = time.monotonic()
        await _start(compact=compact)
        startup = time.monotonic() - spin
        loaded = identity != _active
        timings = {}
        if loaded:
            # A handled import error still leaves an idle private worker.
            # Retain its ownership marker until deep_close or a new view.
            _active = ("deep",)
            report = await _request("deep_load", 420, source=str(source), digest=digest)
            timings = report["timings_ms"]
            _active = identity
        if not loaded or action != "open":
            report = await _request("deep_read", 60, digest=digest, action=action,
                                    cursor=cursor, limit=limit, rvas=rvas)
        report["timings_ms"].update(timings, queue=round(waited * 1000, 3), startup=round(startup * 1000, 3),
                                    elapsed=round((time.monotonic() - started) * 1000, 3))
        report["loaded"] = loaded
        return report


async def _expire_fragment(owner):
    async with _LOCK:
        if _active is owner:
            await _stop()


async def fragment(packet):
    """Use the idle compact worker for a short sequence of isolated previews."""
    from .deep_fragments import Busy
    global _active, _fragment_timer
    if _LOCK.locked():
        raise Busy("The local engine is busy.")
    async with _LOCK:
        if _active is not None and not (isinstance(_active, tuple) and _active[0] == "fragment"):
            raise Busy("The local engine belongs to an open document.")
        if _active is None and _process is not None and _process.returncode is None:
            raise Busy("Another reader owns the local engine.")
        await _start(compact=True)
        if _fragment_timer is not None:
            _fragment_timer.cancel()
            _fragment_timer = None
        owner = _active = ("fragment", object())
        try:
            return await _request("fragment", 45, packet=packet)
        finally:
            if _active is owner:
                loop = asyncio.get_running_loop()
                _fragment_timer = loop.call_later(30, lambda: loop.create_task(_expire_fragment(owner)))


async def deep_close() -> None:
    """Release the active Deep document without evicting an intervening legacy view."""
    async with _LOCK:
        if isinstance(_active, tuple) and _active[0] == "deep":
            await _stop()


async def close() -> None:
    async with _LOCK:
        _documents.clear()
        await _stop()
