"""Static server for the P1 viewer: 127.0.0.1 only.

/                -> this prototype folder (viewer code, vendor libraries)
/models/...      -> <data>/models      (character models, outside git)
/animations/...  -> <data>/animations  (motion files, outside git)
<data> = D:\\AI\\AIRA-Next-data, or the AIRA_NEXT_DATA environment variable.
"""
import functools
import http.server
import os
import posixpath
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")
MOUNTS = {"models": os.path.join(DATA, "models"), "animations": os.path.join(DATA, "animations")}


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
