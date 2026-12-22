"""Loopback-only Studio service. Native hosts bootstrap through their private pipe."""
import asyncio
import os
import secrets
import socket
import sys
from pathlib import Path

RES = Path(__file__).resolve().parent
sys.path[:0] = [str(RES), str(RES / 'packages')]


def configure(root):
    root = Path(root).resolve()
    os.environ.setdefault("RMX_USER_HOME",str(Path.home()))
    os.umask(0o077)
    root.mkdir(exist_ok=True, parents=True, mode=0o700)
    for name in ('settings', 'cache', 'tmp'):
        (root / name).mkdir(exist_ok=True, mode=0o700)
    os.chdir(root)
    java = str(RES / 'jre')
    # Only the separately reviewed Mac kit provides this optional decoder.
    # Never take its path from a selected program or the launch environment.
    os.environ.pop("LIBCAPSTONE_PATH", None)
    decoder = RES / 'decoder'
    native = decoder / 'capstone/lib/libcapstone.dylib'
    if sys.platform == 'darwin' and native.is_file() and native.resolve() == native:
        sys.path.insert(0, str(decoder))
        os.environ["LIBCAPSTONE_PATH"] = str(native.parent)
    paths = [str(RES / 'jre' / 'bin'), '/usr/bin', '/bin']
    if os.name == 'nt':
        system = Path(os.environ['SYSTEMROOT'])
        paths = [paths[0], str(system / 'System32'), str(system)]
        os.environ.update(USERPROFILE=str(root), LOCALAPPDATA=str(root/'cache'),
                          APPDATA=str(root/'settings'), TMP=str(root/'tmp'), TEMP=str(root/'tmp'))
    os.environ.update(HOME=str(root), TMPDIR=str(root/'tmp'), RMX_DATA_DIR=str(root),
                      JAVA_HOME=java, JAVA_HOME_OVERRIDE=java,
                      GHIDRA_INSTALL_DIR=str(RES/'engines/ghidra'), PATH=os.pathsep.join(paths),
                      XDG_CONFIG_HOME=str(root/'settings'), XDG_CACHE_HOME=str(root/'cache'))
    return root


async def serve(desktop=None):
    import uvicorn
    from starlette.staticfiles import StaticFiles
    # The pipe-based integration runner and the browser use the same inventory.
    # Choose the platform before any routes inspect cached component metadata.
    if sys.platform in ('win32', 'linux'):
        from reversemaxxing import components
        components.configure_desktop('windows-x86_64' if os.name == 'nt' else 'linux-x86_64', RES)
    from reversemaxxing import app as api
    from reversemaxxing.config import TOKEN

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    api.ORIGINS.append(origin)
    # Only a --self-check session asks for route templates. Keep identifiers,
    # request bodies, credentials and query strings out of the evidence.
    audit = os.environ.pop("RMX_CHECK_ROUTES", "") == "1"
    observed = set()

    @api.app.middleware('http')
    async def local_ui(request, call_next):
        if request.headers.getlist('host') != ['127.0.0.1:'+str(port)]:
            return api.Response(status_code=403)
        if desktop is not None and request.headers.getlist('origin') not in ([], [origin]):
            return api.Response(status_code=403)
        response = await call_next(request)
        if audit and 200 <= response.status_code < 300:
            template = getattr(request.scope.get("route"), "path", "")
            key = request.method + " " + template
            if template.startswith("/api/") and key not in observed:
                observed.add(key)
                print("UI ROUTE", key, file=sys.stderr, flush=True)
        response.headers['Content-Security-Policy'] = (
            "default-src 'none'; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; "
            f"connect-src 'self' ws://127.0.0.1:{port}; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
        )
        if request.url.path == '/runtime-worker.js':
            response.headers['Content-Security-Policy'] = (
                "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
                "connect-src 'self'; worker-src 'none'; base-uri 'none'")
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'no-referrer'
        response.headers['Cache-Control'] = 'no-store'
        if desktop is not None:
            response.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
            response.headers['Cross-Origin-Opener-Policy'] = 'same-origin'
        return response

    if desktop is not None:
        desktop.install(api, origin, TOKEN)
    api.app.mount('/', StaticFiles(directory=RES/'web', html=True),name='web')
    server = uvicorn.Server(uvicorn.Config(api.app, host='127.0.0.1', port=port,
                            proxy_headers=False, log_level='warning', access_log=False, ws_max_size=4096,
                            ws_max_queue=4, timeout_graceful_shutdown=3))
    def stop():
        server.should_exit = True
    api.app.state.request_shutdown = stop
    loop = asyncio.get_running_loop()
    def closed():
        if not os.read(0,128):
            loop.remove_reader(0)
            stop()
    if desktop is None:
        loop.add_reader(0,closed)
    task = asyncio.create_task(server.serve(sockets=[sock]))
    try:
        while not server.started and not task.done():
            await asyncio.sleep(.035)
        if server.started:
            if desktop is None:
                print(f'{port} {TOKEN}',flush=True)
            else:
                await desktop.ready(origin)
    except BaseException:
        stop()
        raise
    finally:
        if desktop is not None and desktop.check:
            stop()
        await task


def main():
    if len(sys.argv) != 2 or sys.stdout.isatty():
        raise SystemExit('Open ReverseMaxxing.app')
    os.environ['RMX_TOKEN'] = secrets.token_hex(32)
    root = configure(sys.argv[1])
    asyncio.run(serve())


if __name__ == '__main__':
    main()
