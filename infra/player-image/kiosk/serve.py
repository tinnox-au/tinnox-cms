"""test-kiosk.sh's server, on 127.0.0.1 in the tests container (kiosk/in-container.sh starts it
once for each mode). It stands where the supervisor does on the device, at the address the
image's player.conf names:

  GET  /              the page, kiosk/index.html
  GET  /local/health  200, which the image's kiosk-browser waits for before it starts Chromium
  POST /report        the page's one report, written whole to the file named second

  python3 serve.py <port> <page> <report file>
"""

import http.server
import os
import sys

port, page, report = int(sys.argv[1]), sys.argv[2], sys.argv[3]
# A report is a few hundred bytes; more than this is not one.
LIMIT = 1 << 20


class Handler(http.server.BaseHTTPRequestHandler):
    def answer(self, status, body=b"", kind="text/plain"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            with open(page, "rb") as file:
                self.answer(200, file.read(), "text/html; charset=utf-8")
        elif self.path == "/local/health":
            self.answer(200, b"ok\n")
        else:
            self.answer(404)

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if self.path != "/report" or not 0 < length <= LIMIT:
            self.answer(404)
            return
        body = self.rfile.read(length)
        # Whole or not at all: the script waits for the file's name.
        with open(report + ".part", "wb") as file:
            file.write(body)
        os.replace(report + ".part", report)
        self.answer(204)

    def log_message(self, *args):
        pass


http.server.HTTPServer(("127.0.0.1", port), Handler).serve_forever()
