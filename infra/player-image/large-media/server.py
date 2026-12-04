# Stands in for the supervisor on 127.0.0.1:7421 during check-large-media.sh: answers the health
# check kiosk-browser waits for, serves the page and the large body, and writes what the page
# reports to report.txt. Runs inside the image's root, on the image's Python.
import http.server
import os
from urllib.parse import unquote

here = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path, _, query = self.path.partition('?')
        if path == '/local/health':
            body, kind = b'{"status":"ok"}', 'application/json'
        elif path == '/':
            with open(os.path.join(here, 'index.html'), 'rb') as f:
                body, kind = f.read(), 'text/html; charset=utf-8'
        elif path == '/large.bin':
            with open(os.path.join(here, 'large.bin'), 'rb') as f:
                body, kind = f.read(), 'application/octet-stream'
        elif path == '/report':
            with open(os.path.join(here, 'report.txt'), 'a') as f:
                f.write(unquote(query) + '\n')
            body, kind = b'ok', 'text/plain'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except ConnectionError:
            pass


http.server.ThreadingHTTPServer(('127.0.0.1', 7421), Handler).serve_forever()
