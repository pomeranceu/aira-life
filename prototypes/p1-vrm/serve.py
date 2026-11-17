"""Static server for the P1 viewer: 127.0.0.1 only.

/                -> this prototype folder (viewer code, vendor libraries)
/models/...      -> <data>/models      (character models, outside git)
/animations/...  -> <data>/animations  (motion files, outside git)
<data> = D:\\AI\\AIRA-Next-data, or the AIRA_NEXT_DATA environment variable.
"""
import base64
import functools
import http.server
import json
import os
import posixpath
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")
MAX_UPLOAD = 8 * 1024 * 1024
MAX_VIDEO = 300 * 1024 * 1024  # 2-minute screen recordings of the test runs
MOUNTS = {"models": os.path.join(DATA, "models"), "animations": os.path.join(DATA, "animations"),
          "speech": os.path.join(DATA, "speech"), "test-runs": os.path.join(DATA, "test-runs")}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".vrm": "application/octet-stream",
                      ".vrma": "application/octet-stream", ".glb": "model/gltf-binary"}

    def translate_path(self, path):
        path = posixpath.normpath(urllib.parse.unquote(urllib.parse.urlsplit(path).path))
        parts = [p for p in path.split("/") if p and p not in (".", "..")]
        if parts and parts[0] in MOUNTS:
            base, parts = MOUNTS[parts[0]], parts[1:]
        else:
            base = HERE
        return os.path.join(base, *parts)

    def do_GET(self):
        """/animations/vrma/index.json is generated: the .vrma files in that folder (custom animations)."""
        if urllib.parse.urlsplit(self.path).path == "/animations/vrma/index.json":
            folder = os.path.join(DATA, "animations", "vrma")
            files = sorted(f for f in os.listdir(folder) if f.lower().endswith(".vrma")) if os.path.isdir(folder) else []
            body = json.dumps(files).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_POST(self):
        """Test harness uploads: POST /p1-log/<run>/<name>.(json|jpg|webm) -> <data>/test-runs/<run>/<name>."""
        parts = [p for p in urllib.parse.urlsplit(self.path).path.split("/") if p]
        ok = (len(parts) == 3 and parts[0] == "p1-log"
              and all(re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", p) and ".." not in p for p in parts[1:])
              and parts[2].endswith((".json", ".jpg", ".webm")))
        length = int(self.headers.get("Content-Length", "0"))
        limit = MAX_VIDEO if parts[-1:] and parts[-1].endswith(".webm") else MAX_UPLOAD
        if not ok or length <= 0 or length > limit:
            self.send_error(400, "bad upload")
            return
        body = self.rfile.read(length)
        if parts[2].endswith(".jpg"):
            body = base64.b64decode(body.split(b",", 1)[-1])
        folder = os.path.join(DATA, "test-runs", parts[1])
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, parts[2]), "wb") as f:
            f.write(body)
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "404" in (fmt % args):
            sys.stderr.write(fmt % args + "\n")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler))
    print(f"P1 viewer on http://127.0.0.1:{port}/  (data from {DATA})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
