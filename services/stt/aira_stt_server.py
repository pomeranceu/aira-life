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
import re
import unicodedata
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
# Names Whisper otherwise misspells. Measured 2026-12-25 on 16 Czech commands, turbo: word errors in noise (5 dB) 0.31 -> 0.16.
# The two greetings: without them "Hej Airo." came out as "Aira, Airo.", "Ahoj Airo." as "Ahojera."
HOTWORDS = "Hej Airo! Ahoj Airo. Aira, Discord, Spotify, Steam, YouTube, OBS, Minecraft, Counter-Strike, Chrome, lofi, kalkulačka, e-mail."
HOTWORDS_EN = "Hey Aira! Hi Aira. Aira, Discord, Spotify, Steam, YouTube, OBS, Minecraft, Counter-Strike, Chrome, lofi, calculator, e-mail, dance."
# Mean log-probability under which a transcript is thrown away. Measured 2026-12-25 with turbo: 32 real commands (clean and
# 5 dB noise) -0.54 or better; several voices at once, reversed speech and cut-off words mostly below -0.65.
MIN_LOGPROB = -0.65
# English with a Czech accent is less certain: "Open YouTube" in light noise -0.71 (2026-12-26, synthetic Czech voice).
MIN_LOGPROB_EN = -0.75
# Czech speech forced into English gives confident nonsense (-0.32). Detected as Czech: Czech 0.91-0.99, accented English up to 0.80.
CZECH = 0.87
# A greeting with her name at the start; with an accent the second pass loses the name ("Hey-ya-da-da!").
GREETING_EN = re.compile(r"(hey|hi|hello)\W+aira\b", re.IGNORECASE)
# A short call ("Airo!", "Hej Airo.") gives Whisper little to go by: measured -0.61 and -0.77.
MIN_LOGPROB_CALL = -1.0
CALL = re.compile(r"((?!a[ij]r)\w+\W+)?(a[ij]r[aou]|jero)\W*", re.IGNORECASE)
DEFAULT_MODELS = {
    "cpu": ("Systran/faster-whisper-small", "mobiuslabsgmbh/faster-whisper-large-v3-turbo"),
    # 2026-12-26: large-v3 makes fewer errors in noise than turbo (3 dB: 2 % vs 6 % of words), 0.67 s vs 0.27 s per sentence.
    "cuda": ("Systran/faster-whisper-large-v3", "mobiuslabsgmbh/faster-whisper-large-v3-turbo", "Systran/faster-whisper-small"),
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


def echoes_hotwords(text, hotwords=HOTWORDS):
    """From a scrap of sound Whisper sometimes returns the word list itself ("Aira, Airo, Discord, ...")."""
    words = lambda s: re.findall(r"\w+", s.lower())
    return not CALL.fullmatch(text) and re.search(r"[,.!]\s", text) and set(words(text)) <= set(words(hotwords))


NAME = re.compile(r"\b(h?a[ij]+r[aou]\w*|jero)\b", re.IGNORECASE)


def sounds_like_name_en(plain):
    """The same for English, whole words only ("are", "here" and "there are" are everywhere): Era, Ira, Ayra, R.O., Aragorn."""
    return re.search(r"\b(?!(are|ere)\b)(h?[aei][iy]?r[aeo]h?|ara\w*|r\.? ?o)\b", plain.lower()) is not None


def sounds_like_name(plain):
    """`plain` was written without the word list, so her name comes out as Era, Ereboj, Ahojera, R.O., Karaboo ..."""
    text = unicodedata.normalize("NFD", plain.lower())
    text = re.sub(r"\b(kter\w*|vcera\w*)", " ", re.sub(r"[\u0300-\u036f]", "", text))
    return re.search(r"[aei]j?r[aeo]|jr[aeo]|^ro", re.sub(r"[^a-z]", "", text)) is not None


class SttServer:
    def __init__(self, model, model_name, device, compute_type):
        self.model = model
        self.model_name = model_name
        self.device = device
        self.compute_type = compute_type
        self.lock = threading.Lock()

    def _run(self, samples, language, hotwords):
        segments, info = self.model.transcribe(samples, language=language or None, beam_size=5, vad_filter=True,
                                               condition_on_previous_text=False, hotwords=hotwords)
        segments = list(segments)
        spoken = sum(s.end - s.start for s in segments)
        confidence = sum(s.avg_logprob * (s.end - s.start) for s in segments) / spoken if spoken else 0.0
        return " ".join(s.text.strip() for s in segments).strip(), confidence, info

    def warm(self):
        """Loading the chat model pushes Whisper out of the graphics memory; the next transcript then took 6-10 s (2026-12-26)."""
        import numpy as np

        started = time.monotonic()
        noise = np.random.default_rng(0).normal(0, 0.01, 16000).astype(np.float32)
        with self.lock:
            list(self.model.transcribe(noise, language="en", beam_size=5, vad_filter=False, max_new_tokens=8)[0])
        return {"seconds": round(time.monotonic() - started, 3)}

    def transcribe(self, samples, language):
        started = time.monotonic()
        hotwords = {"cs": HOTWORDS, "en": HOTWORDS_EN}.get(language)
        like_name = sounds_like_name_en if language == "en" else sounds_like_name
        with self.lock:
            text, confidence, info = self._run(samples, language, hotwords)
            if text and language == "en" and dict(self.model.detect_language(samples)[2]).get("cs", 0) >= CZECH:
                text = ""
            heard_twice = language == "en" and confidence >= MIN_LOGPROB and GREETING_EN.match(text) is not None
            # The word list makes Whisper hear her name in scraps of other words (24 of 87, 2026-12-26). Such a text
            # is written again without the list and the name counts only if something like it is there too.
            if hotwords and not heard_twice and (NAME.search(text) or echoes_hotwords(text, hotwords)):
                plain, plain_confidence, _ = self._run(samples, language, None)
                if echoes_hotwords(text, hotwords) or not like_name(plain):
                    text, confidence = plain, plain_confidence
                else:
                    heard_twice = True
        # A short call confirmed by the second pass is kept whatever its confidence: "Hej Airo" was dropped in a test call.
        unsure = confidence < (MIN_LOGPROB_CALL if CALL.fullmatch(text) else MIN_LOGPROB_EN if language == "en" else MIN_LOGPROB)
        if unsure and not (heard_twice and len(text.split()) <= 4) or "titulky vytvořil" in text.lower():
            text = ""
        return {
            "text": text,
            "language": info.language,
            "language_probability": round(float(info.language_probability), 4),
            "confidence": round(confidence, 3),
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
            if parsed.path == "/v1/warm":
                self._json(200, stt.warm())
                return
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
