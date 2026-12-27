# SPDX-License-Identifier: MIT
"""Local browser host for a packaged Studio distribution."""
import argparse
import asyncio
import base64
from contextlib import contextmanager
import json
import mimetypes
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time

RES = Path(__file__).resolve().parent
SAMPLES = {'example': 'tickets', 'macDemo': 'add35-arm64', 'byteMap': 'byte-map', 'callers': 'callers'}
PREFERENCES = {'rmx-display-v1': 8192, 'rmx-workspace-v1': 8192,
               'rmx-reading-v1': 8192, 'rmx-width-v1': 8192, 'rmx-reports-v1': 256 * 1024}


def default_library():
    if os.name == 'nt':
        base = Path(os.environ.get('LOCALAPPDATA') or Path.home() / 'AppData/Local')
    elif sys.platform == 'darwin':
        base = Path.home() / 'Library/Application Support'
    else:
        base = Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share')
    return base / 'ReverseMaxxing' / 'Studio'


@contextmanager
def library_lock(folder):
    """A second server must not mark another process's jobs interrupted."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = folder / '.studio-lock'
    if lock.is_symlink():
        raise ValueError("Unexpected link in profile")
    with lock.open('a+b') as handle:
        try:
            if os.name == 'nt':
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("Studio already has this library open. Quit the other instance first.") from None
        yield


def open_browser(url, environment):
    # Use the original desktop profile, never the isolated service home.
    if os.name == 'nt':
        os.startfile(url)
    else:
        command = '/usr/bin/open' if sys.platform == 'darwin' else '/usr/bin/xdg-open'
        subprocess.Popen([command, url], env=environment, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


class Desktop:
    def __init__(self, *, check=False, headless=False):
        self.check = check
        self.headless = headless
        self.environment = os.environ.copy()
        self.ticket = secrets.token_hex(32)
        self.claimed = False
        self.expires = 0

    def exchange(self, ticket):
        if ((not self.claimed and time.monotonic() > self.expires)
                or not secrets.compare_digest(self.ticket.encode(), ticket.encode())):
            return None
        # Only a one-time continuation key can be kept in tab storage. API
        # authorization stays in memory and is never sent in the launch URL.
        self.claimed = True
        self.ticket = secrets.token_hex(32)
        return self.ticket

    def install(self, api, origin, token):
        from fastapi import HTTPException, Request
        from fastapi.responses import HTMLResponse
        mimetypes.add_type('text/javascript', '.js')
        mimetypes.add_type('application/wasm', '.wasm')
        page = (RES / 'web/index.html').read_text(encoding='utf-8')
        if page.count('src="/boot.js"') != 1 or not (RES / 'web/desktop.js').is_file():
            raise RuntimeError('The Studio browser adapter is missing. Check the installation.')
        page = page.replace('src="/boot.js"', 'src="/desktop.js"')

        @api.app.get('/')
        @api.app.get('/index.html')
        async def index():
            return HTMLResponse(page)

        @api.app.post('/desktop/open')
        async def connect(request: Request):
            if request.headers.get('origin') != origin:
                raise HTTPException(403, 'Local session required')
            refresh = self.exchange(request.headers.get('x-studio-ticket', ''))
            if not refresh:
                raise HTTPException(401, 'Open Studio with a fresh local link')
            settings = {k: api.store.setting('desktop.' + k) for k in PREFERENCES}
            return dict(token=token, continuation=refresh, settings=settings)

        @api.app.put('/desktop/preferences/{key}', dependencies=api.auth)
        async def preference(key: str, request: Request):
            if key not in PREFERENCES:
                raise HTTPException(404, 'Unknown preference')
            payload = bytearray()
            async for chunk in request.stream():
                if len(payload) + len(chunk) > PREFERENCES[key]:
                    raise HTTPException(413, 'Preference too large')
                payload.extend(chunk)
            try:
                value = payload.decode('utf-8')
                json.loads(value)
            except (ValueError, RecursionError):
                raise HTTPException(422, 'Invalid preference') from None
            api.store.save_setting('desktop.' + key, value)
            return True

        @api.app.get('/desktop/example/{name}', dependencies=api.auth)
        async def example(name: str):
            if name not in SAMPLES:
                raise HTTPException(404, 'Unknown example')
            path = RES / 'examples' / SAMPLES[name]
            if not path.is_file() or path.resolve() != path or path.stat().st_size > 2 ** 20:
                raise HTTPException(404, 'Example unavailable')
            return base64.b64encode(path.read_bytes()).decode('ascii')

    async def ready(self, origin):
        self.expires = time.monotonic() + 300
        url = origin + '/#' + self.ticket
        if self.check:
            await self.self_check(origin)
            return
        if not self.headless:
            try:
                open_browser(url, self.environment)
            except OSError:
                print('Open the private link in your browser.', file=sys.stderr)
        print(url, flush=True)
        print('Private one-time link, valid for 5 minutes. Keep this window open. '
              'Quit in Studio or press Ctrl+C to stop the service.', file=sys.stderr)

    async def self_check(self, origin):
        import httpx

        def check(ok, label):
            if not ok:
                raise RuntimeError('Studio self-check failed: ' + label)

        async with httpx.AsyncClient(base_url=origin, trust_env=False, timeout=20) as session:
            page = await session.get('/')
            check(page.status_code == 200 and 'src="/desktop.js"' in page.text, 'bootstrap')
            check("frame-ancestors 'none'" in page.headers.get('content-security-policy', ''), 'CSP')
            check((await session.get('/', headers={'Host': 'localhost'})).status_code == 403, 'host')
            check((await session.get('/api/projects')).status_code == 401, 'private library')
            headers = {'Origin': origin, 'X-Studio-Ticket': self.ticket}
            check((await session.post('/desktop/open', headers={**headers, 'Origin': 'null'})).status_code == 403,
                  'origin')
            granted = await session.post('/desktop/open', headers=headers)
            check(granted.status_code == 200, 'open')
            check((await session.post('/desktop/open', headers=headers)).status_code == 401, 'replay')
            session.headers.update({'Origin': origin, 'Authorization': 'Bearer ' + granted.json()['token']})
            check((await session.get('/api/health')).json().get('status') == 'ok', 'health')
            catalog = (await session.get('/api/engines/check', timeout=180)).json()
            check(catalog.get('verified'), 'component catalog ' + str(catalog.get('status')))
            check((await session.get('/api/projects')).json() == [], 'isolated library')
            check((await session.post('/api/debug/load', json={})).status_code == 501, 'native debugger disabled')
            for name in SAMPLES:
                check((await session.get('/desktop/example/' + name)).status_code == 200, name)
            check((await session.put('/desktop/preferences/rmx-display-v1', content='{"locale":"ru"}')).is_success,
                  'preferences')
            check((await session.put('/desktop/preferences/other', content='{}')).status_code == 404, 'preference scope')
            check((await session.get('/desktop/example/other')).status_code == 404, 'example scope')
            renewed = await session.post('/desktop/open', headers={'X-Studio-Ticket': granted.json()['continuation']})
            check(renewed.json()['settings']['rmx-display-v1'] == '{"locale":"ru"}', 'preferences on reload')
        print('Studio loopback, host, origin, CSP, one-time link, health, components, samples and preferences OK.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=default_library())
    parser.add_argument('--headless', action='store_true', help='Print the private launch URL without opening a browser')
    parser.add_argument('--self-check', action='store_true', help='Test in a disposable profile without opening a browser')
    args = parser.parse_args()
    sys.path.insert(0, str(RES))
    import server

    def launch(root):
        host = Desktop(check=args.self_check, headless=args.headless)
        os.environ['RMX_TOKEN'] = secrets.token_hex(32)
        os.environ['RMX_BROWSER_STUDIO'] = '1'
        server.configure(root)
        asyncio.run(server.serve(host))

    if args.self_check:
        previous = Path.cwd()
        with tempfile.TemporaryDirectory(prefix='studio-check-') as tmp:
            try:
                launch(Path(tmp))
            finally:
                os.chdir(previous)
    else:
        os.umask(0o077)
        with library_lock(args.data_dir):
            launch(args.data_dir)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
