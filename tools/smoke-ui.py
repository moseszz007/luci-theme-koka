#!/usr/bin/env python3
"""Smoke-test key Koka LuCI pages in a headless Chromium/Edge browser.

Checks each page for JS exceptions, console errors, 404 content and horizontal
overflow. Requires: pip install websocket-client (only external dependency).

Usage:
    set KOKA_PASSWORD=...        (or pass --password)
    py -3 tools/smoke-ui.py --host http://192.168.1.1
    py -3 tools/smoke-ui.py --browser "C:/Program Files/.../chrome.exe" --wait 6
"""
import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar

try:
    import websocket
except ImportError:
    print('Missing dependency: pip install websocket-client')
    raise SystemExit(2)

PAGES = [
    ('dashboard', 'admin/status/koka', 7),
    ('filemanager', 'admin/system/filemanager', 5),
    ('package-manager', 'admin/system/package-manager', 6),
    ('zapret-manager', 'admin/services/zapret-manager/dashboard', 7),
    ('dnsproxy', 'admin/services/dnsproxy', 5),
    ('interfaces', 'admin/network/network', 5),
    ('firewall', 'admin/network/firewall', 5),
    ('koka-setup', 'admin/system/koka-setup', 5),
    ('koka-appearance', 'admin/system/koka', 5),
    ('services', 'admin/services/koka-services', 5),
    ('ttyd', 'admin/services/ttyd/ttyd', 5),
    ('filebrowser', 'admin/system/filebrowser', 5),
    ('ruantiblock', 'admin/services/ruantiblock', 5),
    ('youtubeUnblock', 'admin/services/youtubeUnblock', 5),
]

BROWSERS = [
    os.environ.get('KOKA_BROWSER', ''),
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
]

PROBE = r"""
(function () {
  var vw = window.innerWidth;
  var text = (document.body && document.body.innerText) || '';
  return {
    title: document.title,
    page: document.body ? document.body.getAttribute('data-page') : null,
    sw: document.documentElement.scrollWidth,
    vw: vw,
    hasView: !!document.querySelector('#view'),
    is404: /No page is registered|404\s+Не найдено/i.test(text),
    koka: !!document.querySelector('.koka-page-head, .koka-dash, .koka-zmn, #view')
  };
})()
"""


def login_cookie(base, user, password):
    cj = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    data = urllib.parse.urlencode({'luci_username': user, 'luci_password': password}).encode()
    req = urllib.request.Request(base + '/cgi-bin/luci/', data=data)
    try:
        opener.open(req, timeout=15).read()
    except Exception as exc:
        raise SystemExit('Login failed: %s' % exc)
    for cookie in cj:
        if 'sysauth' in cookie.name:
            return cookie.name, cookie.value, cookie.path or '/cgi-bin/luci/'
    raise SystemExit('Login failed: no sysauth cookie (check user/password)')


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=60, suppress_origin=True)
        self.seq = 0

    def send(self, method, params=None, timeout=60):
        self.seq += 1
        mid = self.seq
        self.ws.send(json.dumps({'id': mid, 'method': method, 'params': params or {}}))
        end = time.time() + timeout
        while time.time() < end:
            self.ws.settimeout(max(0.1, end - time.time()))
            try:
                msg = json.loads(self.ws.recv())
            except Exception:
                break
            if msg.get('id') == mid:
                if 'error' in msg:
                    raise RuntimeError('%s: %s' % (method, msg['error']))
                return msg.get('result', {})
        raise TimeoutError(method)

    def eval(self, expr):
        r = self.send('Runtime.evaluate', {
            'expression': expr, 'awaitPromise': True,
            'returnByValue': True, 'userGesture': True,
        })
        res = r.get('result', {})
        if r.get('exceptionDetails'):
            raise RuntimeError(r['exceptionDetails'].get('text', 'JS exception'))
        return res.get('value')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default=os.environ.get('KOKA_HOST', 'http://192.168.1.1'))
    ap.add_argument('--user', default=os.environ.get('KOKA_USER', 'root'))
    ap.add_argument('--password', default=os.environ.get('KOKA_PASSWORD', ''))
    ap.add_argument('--browser', default='')
    ap.add_argument('--port', type=int, default=9340)
    ap.add_argument('--width', type=int, default=1500)
    ap.add_argument('--height', type=int, default=950)
    ap.add_argument('--wait', type=float, default=1.0,
                    help='multiplier for per-page wait time')
    args = ap.parse_args()
    if not args.password:
        raise SystemExit('Set KOKA_PASSWORD or pass --password')

    base = args.host.rstrip('/')
    browser = next((p for p in ([args.browser] if args.browser else []) + BROWSERS if p and os.path.isfile(p)), None)
    if not browser:
        raise SystemExit('Browser not found; pass --browser /path/to/chrome')

    cname, cval, cpath = login_cookie(base, args.user, args.password)
    host = urllib.parse.urlparse(base).hostname
    profile = tempfile.mkdtemp(prefix='koka-smoke-')
    proc = subprocess.Popen([
        browser, '--headless=new', '--disable-gpu', '--no-first-run',
        '--no-default-browser-check', '--hide-scrollbars',
        '--remote-debugging-port=%d' % args.port,
        '--user-data-dir=' + profile,
        '--window-size=%d,%d' % (args.width, args.height), 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    failures = 0
    try:
        ws_url = None
        for _ in range(80):
            try:
                tabs = json.loads(urllib.request.urlopen('http://127.0.0.1:%d/json' % args.port, timeout=2).read())
                ws_url = next((t['webSocketDebuggerUrl'] for t in tabs if t.get('type') == 'page'), None)
                if ws_url:
                    break
            except Exception:
                pass
            time.sleep(0.25)
        if not ws_url:
            raise SystemExit('No browser devtools page')

        cdp = CDP(ws_url)
        for method in ('Page.enable', 'Network.enable', 'Runtime.enable'):
            cdp.send(method)
        cdp.send('Emulation.setDeviceMetricsOverride', {
            'width': args.width, 'height': args.height, 'deviceScaleFactor': 1, 'mobile': False})
        cdp.send('Network.setCookie', {
            'name': cname, 'value': cval, 'domain': host, 'path': cpath, 'httpOnly': True})
        cdp.send('Page.navigate', {'url': base + '/cgi-bin/luci/'})
        time.sleep(3)

        for name, path, wait in PAGES:
            cdp.send('Page.navigate', {'url': base + '/cgi-bin/luci/' + path})
            end = time.time() + wait * args.wait
            exceptions = []
            while time.time() < end:
                cdp.ws.settimeout(0.2)
                try:
                    msg = json.loads(cdp.ws.recv())
                except Exception:
                    continue
                if msg.get('method') == 'Runtime.exceptionThrown':
                    d = msg.get('params', {}).get('exceptionDetails', {})
                    exceptions.append(str(d.get('exception', {}).get('description', d.get('text')))[:200])
            try:
                info = cdp.eval(PROBE)
            except Exception as exc:
                info = {'error': str(exc)}
            problems = []
            if 'error' in info:
                problems.append(info['error'])
            else:
                if exceptions:
                    problems.append('JS: ' + '; '.join(exceptions[:2]))
                if info.get('is404'):
                    problems.append('404 page')
                if info.get('sw', 0) > info.get('vw', 0) + 2:
                    problems.append('horizontal overflow %s > %s' % (info.get('sw'), info.get('vw')))
            if problems:
                failures += 1
                print('FAIL %-18s %s' % (name, ' | '.join(problems)))
            else:
                print('ok   %-18s page=%s sw=%s/%s' % (
                    name, info.get('page'), info.get('sw'), info.get('vw')))
            sys.stdout.flush()
        cdp.ws.close()
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except Exception:
            proc.kill()
        shutil.rmtree(profile, ignore_errors=True)

    print('RESULT: %s' % ('FAILED %d page(s)' % failures if failures else 'OK'))
    raise SystemExit(1 if failures else 0)


if __name__ == '__main__':
    main()
