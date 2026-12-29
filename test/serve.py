"""
Simple HTTP server for the cache bypass test page.
Adds Cache-Control: max-age=3600 so the browser caches the page and
sends conditional GETs (304) on subsequent loads when bypassCache is OFF.

Also exposes /test/reload-status (no-cache JSON) so the test page can
reliably detect 304 vs 200, working around Firefox's Performance API
limitations where 304 responses are reconstituted as 200 in JS.

Usage:
    python test/serve.py
    # then open http://localhost:8080/test/
"""

import http.server
import json
import os
import socketserver
import sys
import threading

PORT = 8080
CACHE_SECONDS = 3600

MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css':  'text/css',
    '.js':   'application/javascript',
    '.json': 'application/json',
    '.png':  'image/png',
    '.ico':  'image/x-icon',
}

# Paths that count as "the test page" for cache stat tracking
_TEST_PATHS = frozenset(['/test/', '/test/index.html', '/test'])

# Thread-safe stats — tracks the last response code for the test page
_stats_lock = threading.Lock()
_stats = {'last_status': None, 'full_fetches': 0}


class CachingHandler(http.server.SimpleHTTPRequestHandler):
    _response_code = None

    def send_response(self, code, message=None):
        self._response_code = code
        super().send_response(code, message)

    def end_headers(self):
        clean_path = self.path.split('?')[0]
        is_test_page = clean_path in _TEST_PATHS

        # Record whether this test page load was a full fetch or a revalidation
        if is_test_page and self._response_code in (200, 304):
            with _stats_lock:
                _stats['last_status'] = self._response_code
                if self._response_code == 200:
                    _stats['full_fetches'] += 1

        # Add cache headers for cacheable content (skip on 304 — no body)
        if self._response_code != 304:
            ext = os.path.splitext(clean_path)[1].lower()
            if ext in MIME_TYPES or is_test_page:
                self.send_header('Cache-Control', f'public, max-age={CACHE_SECONDS}')

        super().end_headers()

    def do_GET(self):
        if self.path.split('?')[0] == '/test/reload-status':
            with _stats_lock:
                payload = json.dumps(_stats).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        else:
            super().do_GET()

    def log_message(self, fmt, *args):
        print(f'  {self.address_string()} — {fmt % args}')


class ReusableTCPServer(socketserver.TCPServer):
    # Allow restarting without waiting for the OS to release the port
    allow_reuse_address = True


if __name__ == '__main__':
    os.chdir(os.path.join(os.path.dirname(__file__), '..'))
    try:
        with ReusableTCPServer(('127.0.0.1', PORT), CachingHandler) as httpd:
            print(f'Serving on http://localhost:{PORT}/')
            print(f'Open:  http://localhost:{PORT}/test/')
            print('Press Ctrl+C to stop.\n')
            httpd.serve_forever()
    except OSError as e:
        print(f'Error: {e}', file=sys.stderr)
        print(f'Is port {PORT} already in use? Try: netstat -ano | findstr :{PORT}', file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        print('\nStopped.')

