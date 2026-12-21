"""Async client for one private, read-only Ghidra worker.

Only file identities are retained here. A worker holds at most one program at
a time. Switching documents reopens the matching immutable library artifact.
"""
import asyncio
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import sys
import tempfile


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


def _address(value):
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", value):
        raise ValueError("Expected a hexadecimal function address.")
    return hex(int(value, 16))


def _packages():
    packaged = _ROOT / "packages"
    if packaged.is_dir():
        return packaged
    # Allow a separately installed PyGhidra in the source-based test suite.
    spec = importlib.util.find_spec("pyghidra")
    if not spec or not spec.origin:
        raise RuntimeError("PyGhidra 3.1 is unavailable.")
    return Path(spec.origin).resolve().parents[1]


async def _stop():
    global _process, _temporary, _active, _links
    worker, directory, links = _process, _temporary, _links
    _active = _temporary = _process = _links = None
    try:
        if worker and worker.returncode is None:
            worker.stdin.close()
            try:
                await asyncio.wait_for(worker.communicate(), 4)
            except (TimeoutError, BrokenPipeError, ConnectionResetError):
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
    if os.name != "posix" or all(map(_classpath_path, (packages, ghidra))):
        return packages
    # Ghidra writes to XDG_CACHE_HOME/ghidra. A link in that location
    # would place the cache inside the signed bundle. Isolate aliases
    # even when the private work folder itself can be used as parent.
    parent = work if _classpath_path(work) else ("/private/tmp" if sys.platform == "darwin" else "/tmp")
    _links = tempfile.TemporaryDirectory(dir=parent, prefix="rmx-classpath-")
    directory = Path(_links.name)
    for name, target in (("python-packages", packages), ("engine-install", ghidra)):
        (directory / name).symlink_to(target.resolve(strict=True), target_is_directory=True)
    env["GHIDRA_INSTALL_DIR"] = str(directory / "engine-install")
    return directory / "python-packages"


async def _start():
    global _process, _temporary
    if _process and _process.returncode is None:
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
    except (OSError, ValueError, RuntimeError, asyncio.CancelledError):
        await _stop()
        raise


async def _exchange(command):
    packet = json.dumps(command).encode("utf-8") + b"\n"
    _process.stdin.write(packet)
    await _process.stdin.drain()
    length = int.from_bytes(await _process.stdout.readexactly(4), "big")
    if not 0 < length <= _MAX_REPLY:
        raise RuntimeError("Static analysis returned an unexpected response size.")
    data = await _process.stdout.readexactly(length)
    return await asyncio.to_thread(json.loads, data)


async def _request(operation, timeout, **values):
    try:
        reply = await asyncio.wait_for(_exchange({"op": operation, **values}), timeout)
    except (asyncio.CancelledError, TimeoutError, OSError, EOFError, ValueError, RuntimeError) as exc:
        # A partial reply must never be read as the result of a subsequent command.
        await _stop()
        if isinstance(exc, asyncio.CancelledError):
            raise
        if isinstance(exc, TimeoutError):
            raise RuntimeError("Static analysis timed out. Reopen the file to retry.") from None
        raise RuntimeError("Static analysis stopped. Reopen the file to retry.") from None
    if "error" in reply:
        if reply.get("invalid"):
            raise ValueError(reply["error"])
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
        result = await _request("load", 420, source=str(source), digest=digest)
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


async def close() -> None:
    async with _LOCK:
        _documents.clear()
        await _stop()
