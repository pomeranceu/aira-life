"""AIRA local speech-to-text bridge.

A tiny loopback-only HTTP server around faster-whisper. It uses only models that are
already present in the local Hugging Face cache (local_files_only=True): nothing is
downloaded. Audio is processed in memory and never written to disk.

Protocol (owned by AIRA, see docs/VOICE_PIPELINE.md):
  GET  /health                      -> {"status":"ok","model":...,"device":...,"compute_type":...}
  POST /v1/transcribe?language=cs   body: WAV (PCM 16-bit mono) or raw s16le 16 kHz mono
                                    with Content-Type audio/wav or audio/pcm
                                    -> {"text":..., "language":..., "language_probability":...,
                                        "audio_seconds":..., "processing_seconds":...}

Run with the Python environment that has faster-whisper installed, e.g.:
  C:\\Users\\<you>\\qwen-tts-env\\Scripts\\python.exe tools\\stt\\aira_stt_server.py
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


class QuietServer(ThreadingHTTPServer):
    """AIRA Next: a client that closes its connection is normal here (the core cancels speech on Stop /
    barge-in, Java's HttpClient drops idle keep-alive connections). socketserver printed a full traceback
    for each (WinError 10054); real errors are still printed."""

    daemon_threads = True

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            sys.stderr.write("[net] client closed the connection (%s)\n" % type(exc).__name__)
            return
        super().handle_error(request, client_address)

MAX_BODY_BYTES = 32 * 1024 * 1024  # ~16 minutes of 16 kHz mono PCM; far above any utterance
# Whisper always encodes a 30 s window, so latency hardly depends on utterance length.
# Measured on a Ryzen 7 5800X (int8, 8 threads): small ~2 s, large-v3-turbo ~7 s per utterance.
# On the RTX 4070 turbo takes ~0.3 s but costs graphics memory the chat model needs.
DEFAULT_MODELS = {
    "cpu": ("Systran/faster-whisper-small", "mobiuslabsgmbh/faster-whisper-large-v3-turbo"),
    "cuda": ("mobiuslabsgmbh/faster-whisper-large-v3-turbo", "Systran/faster-whisper-small"),
}


def _add_nvidia_dll_directories() -> None:
    """Make the pip-installed CUDA runtime DLLs visible to CTranslate2 on Windows."""
    if os.name != "nt":
        return
    for base in sys.path:
        root = os.path.join(base, "nvidia")
        if not os.path.isdir(root):
            continue
        for package in os.listdir(root):
            bin_dir = os.path.join(root, package, "bin")
            if os.path.isdir(bin_dir):
                try:
                    os.add_dll_directory(bin_dir)
                except OSError:
                    pass
                os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")


def _load_model(model_names, device_choice, cpu_threads):
    from faster_whisper import WhisperModel

    attempts = []
    if device_choice in ("auto", "cuda"):
        attempts.append(("cuda", "int8_float16"))
    if device_choice in ("auto", "cpu"):
        attempts.append(("cpu", "int8"))
    errors = []
    for name in model_names:
        for device, compute_type in attempts:
            try:
                model = WhisperModel(name, device=device, compute_type=compute_type, local_files_only=True,
                                     cpu_threads=cpu_threads)
                # A short dummy run proves the device really works (missing CUDA DLLs fail here).
                import numpy as np

                list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en")[0])
                return model, name, device, compute_type
            except Exception as exc:  # noqa: BLE001 - reported to the operator below
                errors.append(f"{name} on {device}/{compute_type}: {type(exc).__name__}: {exc}")
    raise RuntimeError("No usable local Whisper model. Tried:\n  " + "\n  ".join(errors))


def _decode_audio(body: bytes, content_type: str):
    import numpy as np

    if body[:4] == b"RIFF" or "wav" in content_type:
        with wave.open(io.BytesIO(body), "rb") as wav:
            if wav.getsampwidth() != 2:
                raise ValueError("WAV must be 16-bit PCM")
            channels = wav.getnchannels()
            rate = wav.getframerate()
            frames = wav.readframes(wav.getnframes())
        samples = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
        if channels > 1:
            samples = samples.reshape(-1, channels).mean(axis=1)
    else:
        rate = 16000
        samples = np.frombuffer(body[: len(body) - (len(body) % 2)], dtype="<i2").astype(np.float32) / 32768.0
    if rate != 16000:
        if rate <= 0:
            raise ValueError("invalid sample rate")
        # Linear resampling is sufficient for speech recognition input.
        target = int(round(len(samples) * 16000 / rate))
        if target <= 0:
            return np.zeros(0, dtype=np.float32)
        positions = np.linspace(0, len(samples) - 1, num=target)
        samples = np.interp(positions, np.arange(len(samples)), samples).astype(np.float32)
    return samples


class SttServer:
    def __init__(self, model, model_name, device, compute_type):
        self.model = model
        self.model_name = model_name
        self.device = device
        self.compute_type = compute_type
        self.lock = threading.Lock()

    def transcribe(self, samples, language):
        started = time.monotonic()
        with self.lock:
            segments, info = self.model.transcribe(
                samples,
                language=language or None,
                beam_size=5,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            text = " ".join(segment.text.strip() for segment in segments).strip()
        return {
            "text": text,
            "language": info.language,
            "language_probability": round(float(info.language_probability), 4),
            "audio_seconds": round(len(samples) / 16000.0, 3),
            "processing_seconds": round(time.monotonic() - started, 3),
        }


def make_handler(stt: SttServer):
    class Handler(BaseHTTPRequestHandler):
        server_version = "AiraStt/1.0"

        def log_message(self, fmt, *args):  # metadata only; never log audio or transcripts
            sys.stderr.write("[stt] %s %s\n" % (self.command, urlparse(self.path).path))

        def _json(self, status, payload):
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if urlparse(self.path).path == "/health":
                self._json(200, {"status": "ok", "model": stt.model_name, "device": stt.device,
                                 "compute_type": stt.compute_type})
            else:
                self._json(404, {"error": "not found"})

        def do_POST(self):
            parsed = urlparse(self.path)
            if parsed.path != "/v1/transcribe":
                self._json(404, {"error": "not found"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = -1
            if length <= 0:
                self._json(400, {"error": "empty or missing body"})
                return
            if length > MAX_BODY_BYTES:
                self._json(413, {"error": "audio too large"})
                return
            body = self.rfile.read(length)
            language = (parse_qs(parsed.query).get("language", [""])[0] or "").strip().lower()
            if language in ("auto", "none"):
                language = ""
            if language and not (language.isalpha() and 2 <= len(language) <= 3):
                self._json(400, {"error": "language must be a 2-3 letter code or 'auto'"})
                return
            try:
                samples = _decode_audio(body, (self.headers.get("Content-Type") or "").lower())
            except Exception as exc:  # noqa: BLE001
                self._json(400, {"error": f"cannot decode audio: {exc}"})
                return
            if len(samples) < 1600:
                self._json(200, {"text": "", "language": language, "language_probability": 0.0,
                                 "audio_seconds": round(len(samples) / 16000.0, 3), "processing_seconds": 0.0})
                return
            try:
                self._json(200, stt.transcribe(samples, language))
            except Exception as exc:  # noqa: BLE001
                self._json(500, {"error": f"transcription failed: {type(exc).__name__}: {exc}"})

    return Handler


def main() -> int:
    parser = argparse.ArgumentParser(description="AIRA local STT bridge (faster-whisper, loopback only)")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model", action="append",
                        help="Hugging Face id or local path; may be repeated. Defaults to the cached models.")
    parser.add_argument("--device", choices=("auto", "cuda", "cpu"), default="cpu",
                        help="cpu (default) keeps the graphics memory free for the chat model")
    parser.add_argument("--threads", type=int, default=max(1, min(8, (os.cpu_count() or 4) // 2)))
    args = parser.parse_args()

    _add_nvidia_dll_directories()
    try:
        models = args.model or DEFAULT_MODELS["cpu" if args.device == "cpu" else "cuda"]
        model, name, device, compute_type = _load_model(models, args.device, args.threads)
    except Exception as exc:  # noqa: BLE001
        print(f"[stt] FATAL: {exc}", file=sys.stderr)
        return 2
    stt = SttServer(model, name, device, compute_type)
    # Loopback only, by design: the bridge must never be reachable from the network.
    server = QuietServer(("127.0.0.1", args.port), make_handler(stt))
    print(f"[stt] ready on http://127.0.0.1:{args.port} model={name} device={device}/{compute_type}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
