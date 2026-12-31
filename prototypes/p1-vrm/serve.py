"""Static server for the P1 viewer: 127.0.0.1 only.

/                -> this prototype folder (viewer code, vendor libraries)
/models/...      -> <data>/models      (character models, outside git)
/animations/...  -> <data>/animations  (motion files, outside git)
/models/index.json: the characters on disk and the ones characters.json can download; POST /models/<id>/download
                    fetches one of those (nothing else can be asked for).
<data> = D:\\AI\\AIRA-Next-data, or the AIRA_NEXT_DATA environment variable.
"""
import base64
import ctypes
import functools
import hashlib
import http.server
import json
import os
import posixpath
import re
import sys
import threading
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")
MAX_UPLOAD = 8 * 1024 * 1024
MAX_VIDEO = 300 * 1024 * 1024  # 2-minute screen recordings of the test runs
MOUNTS = {"models": os.path.join(DATA, "models"), "animations": os.path.join(DATA, "animations"),
          "speech": os.path.join(DATA, "speech"), "test-runs": os.path.join(DATA, "test-runs")}


DOWNLOAD_LOCK = threading.Lock()
FACES = os.environ.get("AIRA_LIFE_FACES", r"D:\AI\AIRA-Life-data\faces")
OWN_MODELS = os.path.join(os.path.dirname(FACES), "models")  # characters only AIRA Life has


def face(wanted):
    """FACES/<id>.jpg (tools/portrait.js), else the portrait stored in the character's file (VRM 0 and 1); (bytes, type) or None."""
    if not re.fullmatch(r"[\w-]+", wanted):
        return None
    try:
        with open(os.path.join(FACES, wanted + ".jpg"), "rb") as f:
            return f.read(), "image/jpeg"
    except OSError:
        pass
    folder = next((f for f in (OWN_MODELS, MOUNTS["models"]) if os.path.isfile(os.path.join(f, wanted, wanted + ".vrm"))), MOUNTS["models"])
    try:
        with open(os.path.join(folder, wanted, wanted + ".vrm"), "rb") as f:
            f.seek(12)
            length = int.from_bytes(f.read(4), "little")
            f.seek(20)
            doc = json.loads(f.read(length))
            ext = doc.get("extensions", {})
            image = ext.get("VRMC_vrm", {}).get("meta", {}).get("thumbnailImage")
            texture = ext.get("VRM", {}).get("meta", {}).get("texture")
            if image is None and isinstance(texture, int) and texture >= 0:
                image = doc["textures"][texture]["source"]
            if image is not None:
                info = doc["images"][image]
                view = doc["bufferViews"][info["bufferView"]]
                f.seek(28 + length + view.get("byteOffset", 0))
                if info.get("mimeType") in ("image/png", "image/jpeg"):
                    return f.read(view["byteLength"]), info["mimeType"]
    except (OSError, ValueError, KeyError, IndexError):
        pass
    return None


BASIC = {"lilith", "arielle", "rika-yandere", "hackerka"}  # the user's choice (2026-12-28); everyone else is in the tab "Přidané"
NAMES = {"lilith": "Lilith · gotička", "rika-yandere": "Rika · yandere", "arielle": "Arielle · princezna", "hackerka": "Nyx · hackerka", "flow": "Sakura · panenka", "shino": "Mio · námořnice", "shuera": "Kira · sportovkyně"}


def name_of(wanted):
    """What a character is called; name.txt = added in the settings (p4-overlay/characters.js)."""
    try:
        with open(os.path.join(OWN_MODELS, wanted, "name.txt"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return NAMES.get(wanted) or wanted.replace("-", " ").title()


def foreground():
    """The program whose window is in front, only its name ("chrome"); "" when unknown."""
    user, kernel = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
    user.GetForegroundWindow.restype = kernel.OpenProcess.restype = ctypes.c_void_p
    pid = ctypes.c_ulong()
    user.GetWindowThreadProcessId(ctypes.c_void_p(user.GetForegroundWindow()), ctypes.byref(pid))
    process = ctypes.c_void_p(kernel.OpenProcess(0x1000, False, pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    if not process:
        return ""
    name, size = ctypes.create_unicode_buffer(1024), ctypes.c_ulong(1024)
    found = kernel.QueryFullProcessImageNameW(process, 0, name, ctypes.byref(size))
    kernel.CloseHandle(process)
    return os.path.splitext(os.path.basename(name.value))[0] if found else ""


def characters():
    """AIRA's own body, the known free models and any other models/<id>/<id>.vrm. `added` = in the tab
    "Přidané" of the settings, `removable` = the user added it there."""
    with open(os.path.join(HERE, "characters.json"), encoding="utf-8") as f:
        known = json.load(f)
    folder = MOUNTS["models"]
    on_disk = {d for f in (folder, OWN_MODELS) if os.path.isdir(f) for d in os.listdir(f) if os.path.isfile(os.path.join(f, d, d + ".vrm"))}
    listed = [{"id": c["id"], "label": c["label"], "size": c["size"], "downloaded": c["id"] in on_disk} for c in known]
    own = on_disk - {c["id"] for c in known} - {"esper-zero"}
    everyone = [{"id": "esper-zero", "label": "Aira · agentka", "downloaded": True}] + listed + [
        {"id": d, "label": name_of(d), "downloaded": True} for d in sorted(own)]
    return [{**c, "added": c["id"] not in BASIC, "removable": os.path.isfile(os.path.join(OWN_MODELS, c["id"], "name.txt"))} for c in everyone]


def download_character(wanted):
    """False when `wanted` is not in characters.json. The file must have exactly the size and hash listed there."""
    with open(os.path.join(HERE, "characters.json"), encoding="utf-8") as f:
        c = next((c for c in json.load(f) if c["id"] == wanted), None)
    if c is None:
        return False
    target = os.path.join(MOUNTS["models"], c["id"], c["id"] + ".vrm")
    with DOWNLOAD_LOCK:
        if os.path.isfile(target):
            return True
        with urllib.request.urlopen(c["url"], timeout=60) as res:
            data = res.read(c["size"] + 1)
        if len(data) != c["size"] or hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest() != c["gitBlob"]:
            raise ValueError("downloaded file differs from characters.json")
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target + ".part", "wb") as f:
            f.write(data)
        os.replace(target + ".part", target)
    return True


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".vrm": "application/octet-stream",
                      ".vrma": "application/octet-stream", ".glb": "model/gltf-binary"}

    def translate_path(self, path):
        path = posixpath.normpath(urllib.parse.unquote(urllib.parse.urlsplit(path).path))
        parts = [p for p in path.split("/") if p and p not in (".", "..")]
        if parts and parts[0] in MOUNTS:
            own = parts[0] == "models" and os.path.join(OWN_MODELS, *parts[1:])
            base, parts = MOUNTS[parts[0]], parts[1:]
            if own and os.path.isfile(own):
                return own
        else:
            base = HERE
        return os.path.join(base, *parts)

    def do_GET(self):
        """/animations/vrma/index.json is generated: the .vrma files in that folder (custom animations)."""
        if urllib.parse.urlsplit(self.path).path == "/models/index.json":
            self._json(characters())
            return
        if urllib.parse.urlsplit(self.path).path == "/foreground":
            if self.headers.get("Host", "").split(":")[0] not in ("127.0.0.1", "localhost"):  # not through a foreign name
                self.send_error(403)
                return
            self._json({"app": foreground()})
            return
        parts = urllib.parse.urlsplit(self.path).path.split("/")
        if len(parts) == 4 and parts[1] == "models" and parts[3] == "face":
            found = face(parts[2])
            if not found:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", found[1])
            self.send_header("Content-Length", str(len(found[0])))
            self.end_headers()
            self.wfile.write(found[0])
            return
        if urllib.parse.urlsplit(self.path).path == "/animations/vrma/index.json":
            folder = os.path.join(DATA, "animations", "vrma")
            files = sorted(f for f in os.listdir(folder) if f.lower().endswith(".vrma")) if os.path.isdir(folder) else []
            self._json(files)
            return
        super().do_GET()

    def _json(self, value):
        body = json.dumps(value).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        """Test harness uploads: POST /p1-log/<run>/<name>.(json|jpg|webm) -> <data>/test-runs/<run>/<name>."""
        parts = [p for p in urllib.parse.urlsplit(self.path).path.split("/") if p]
        if len(parts) == 3 and parts[0] == "models" and parts[2] == "download":
            try:
                found = download_character(parts[1])
            except (OSError, ValueError) as exc:
                self.send_error(502, "download failed", str(exc))
                return
            if found:
                self._json({"ok": True})
            else:
                self.send_error(404)
            return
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
