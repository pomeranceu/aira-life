"""AIRA local neural TTS bridge (Czech, with Pocket also English).

A loopback-only HTTP server that speaks the same protocol as the RealtimeTTS Qwen server, so
AIRA's existing streaming client can use it unchanged:

  GET  /health, GET /ready             -> {"status": ...}
  GET  /v1/audio/voices                -> {"voices": [{"name": ..., "downloaded": ...}, ...]}
  POST /v1/audio/voices/prepare  JSON {voice, language}  -> ready to speak (downloads a ready voice)
  POST /v1/audio/speech  JSON {input, voice, response_format:"pcm", language}
                                       -> chunked audio/pcm (s16le mono) + X-Audio-* headers
  errors                               -> {"error": {"message": ..., "type": ...}}

Engines:
  pocket  Kyutai Pocket TTS with the Czech checkpoint vvolhejn/pocket-tts-czech (CC-BY 4.0).
          Runs on the CPU, so it uses no graphics memory. English: Kyutai's own model with its
          ready voices (PRESETS). They speak Czech too: the Czech model clones a sentence they say.
  xtts    Coqui XTTS-v2 via the maintained `coqui-tts` package. Runs on the GPU (~2-3 GB).
          Its weights are under the non-commercial Coqui Public Model License.
  qwen    Qwen3-TTS 0.6B Base (Apache-2.0) through qwentts.cpp. English only here, on the GPU (~2.5 GB), first
          sound in ~40 ms. Each voice needs NAME.txt with the words of NAME.wav next to it.

Voices are plain WAV reference recordings (5-15 s of clean speech) in --voice-dir; the file
name without ".wav" is the voice name. Text and audio are never logged or written to disk.
Closing the HTTP connection stops synthesis.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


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

SAMPLE_RATE = 24000
MAX_BODY_BYTES = 64 * 1024
MAX_TEXT_CHARS = 1000
POCKET_CONFIG = "hf://vvolhejn/pocket-tts-czech/czech.yaml@7c1fbd0acba765617749dd17f3dbddc2be791cc7"


ENGLISH_REPO = "kyutai/pocket-tts-without-voice-cloning"
ENGLISH_REVISION = "a7056f505a4a8ca72d8b5fb1440071d6f1a35739"
ENGLISH_VOICE = "anna"  # for the recorded voices: the English model here cannot clone a recording
# Ready voices of the English model; each is downloaded (4-8 MB) when it is first chosen.
# The model has 27 (kyutai/pocket-tts-without-voice-cloning, languages/english/embeddings); the user kept these.
PRESETS = ("anna", "azelma", "eve", "jane")
# Read by a ready voice in English to make the recording the Czech model clones.
REFERENCE_TEXT = ("Hello there, I am really happy that you came back today. "
                  "I made some tea, so sit down and tell me how your day was.")


class SpeechError(Exception):
    def __init__(self, status, message, kind="invalid_request_error"):
        super().__init__(message)
        self.status, self.message, self.kind = status, message, kind


def to_pcm16(chunk) -> bytes:
    """float tensor/array in [-1, 1] -> s16le bytes."""
    import numpy as np

    data = chunk.detach().cpu().numpy() if hasattr(chunk, "detach") else np.asarray(chunk)
    return (np.clip(data.reshape(-1), -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


def read_wav_mono(path):
    """16-bit PCM WAV -> (float32 samples in [-1, 1], sample rate)."""
    import wave

    import numpy as np

    with wave.open(str(path), "rb") as wav:
        if wav.getsampwidth() != 2:
            raise ValueError("reference WAV must be 16-bit PCM")
        channels, rate = wav.getnchannels(), wav.getframerate()
        data = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    return np.ascontiguousarray(data), rate


class PocketEngine:
    languages = ("cs",)
    presets = ()

    def __init__(self, threads):
        import torch
        from pocket_tts import TTSModel

        torch.set_num_threads(threads)
        self.torch = torch
        self.model = TTSModel.load_model(config=POCKET_CONFIG, temp=0.3)
        assert self.model.sample_rate == SAMPLE_RATE, self.model.sample_rate
        try:
            self.english = TTSModel.load_model(language="english")
            assert self.english.sample_rate == SAMPLE_RATE, self.english.sample_rate
            self.english.get_state_for_audio_prompt(ENGLISH_VOICE)  # already downloaded?
            self.languages = ("cs", "en")
            self.presets = PRESETS
        except Exception as exc:  # noqa: BLE001 - Czech must work without it
            print(f"[tts] no English: {type(exc).__name__}: {exc}", file=sys.stderr)

    def prepare(self, name, wav_path, language):
        if language == "en":
            return self.english.get_state_for_audio_prompt(ENGLISH_VOICE if wav_path else name)
        if wav_path:
            return self.model.get_state_for_audio_prompt(str(wav_path))
        voice = self.english.get_state_for_audio_prompt(name)
        self.torch.manual_seed(0)  # the same Czech voice every time
        recording = self.torch.cat(list(self.english.generate_audio_stream(voice, REFERENCE_TEXT)))
        return self.model.get_state_for_audio_prompt(recording.reshape(1, -1))

    def downloaded(self, name):
        from huggingface_hub import try_to_load_from_cache

        return isinstance(try_to_load_from_cache(ENGLISH_REPO, f"languages/english/embeddings/{name}.safetensors",
                                                 revision=ENGLISH_REVISION), str)

    def stream(self, state, text, language, stop):
        model = self.english if language == "en" else self.model
        for chunk in model.generate_audio_stream(state, text, stop=stop):
            yield to_pcm16(chunk)


class XttsEngine:
    languages = ("cs", "en", "de", "fr", "es", "it", "pl", "pt", "ru", "nl", "tr", "hu", "ar", "zh-cn", "ja", "ko", "hi")
    presets = ()

    def __init__(self, device):
        import torch
        from TTS.api import TTS

        self.torch = torch
        self.model = TTS("tts_models/multilingual/multi-dataset/xtts_v2").synthesizer.tts_model
        self.model.to(device)
        self.model.eval()

    def prepare(self, name, wav_path, language):
        # Same steps as Xtts.get_conditioning_latents, but the WAV is read with the standard
        # library: coqui's loader needs torchcodec, which needs FFmpeg DLLs on Windows.
        import torchaudio.functional as F

        rate = 22050
        samples, source_rate = read_wav_mono(wav_path)
        audio = F.resample(self.torch.from_numpy(samples)[None, :], source_rate, rate)[:, : rate * 30]
        audio = audio.to(self.model.device)
        with self.torch.inference_mode():
            speaker_embedding = self.model.get_speaker_embedding(audio, rate)
            gpt_latent = self.model.get_gpt_cond_latents(audio, rate, length=6, chunk_length=6)
        return gpt_latent, speaker_embedding

    def stream(self, state, text, language, stop):
        gpt_latent, speaker_embedding = state
        with self.torch.inference_mode():
            # Smaller chunks than the default 20 tokens make the first audio arrive sooner.
            for chunk in self.model.inference_stream(text, language, gpt_latent, speaker_embedding,
                                                     stream_chunk_size=8, enable_text_splitting=False):
                if stop.is_set():
                    return
                yield to_pcm16(chunk)


class QwenEngine:
    languages = ("en",)
    presets = ()

    def __init__(self):
        from qwentts_cpp import QwenTTS

        # Only the files already in the cache: this service never downloads.
        self.model = QwenTTS.from_pretrained("Qwen/Qwen3-TTS-12Hz-0.6B-Base", quant="Q8_0", local_files_only=True,
                                             codec_chunk_sec=4)  # 24 s (default) takes 0.3 GB more for its buffers

    def prepare(self, name, wav_path, language):
        import numpy as np

        # Computed once and kept next to the recording: extracting loads an encoder that then holds 0.5 GB of graphics memory.
        saved = Path(wav_path).with_suffix(".npz")
        if not saved.exists() or saved.stat().st_mtime < Path(wav_path).stat().st_mtime:
            samples, rate = read_wav_mono(wav_path)
            if rate != SAMPLE_RATE:
                raise ValueError(f"reference WAV must be {SAMPLE_RATE} Hz")
            ref = self.model.extract_voice_ref(samples)
            np.savez(saved, emb=ref.ref_spk_emb, codes=ref.ref_codes)
        with np.load(saved) as data:
            ref = data["emb"], data["codes"]
        state = ref, Path(wav_path).with_suffix(".txt").read_text(encoding="utf-8").strip()
        for _ in self.stream(state, "Hello.", language, threading.Event()):  # the very first synthesis took 30 s
            pass
        return state

    def stream(self, state, text, language, stop):
        (emb, codes), ref_text = state
        # The token limit (12.5 per second of speech) ends a runaway; normal speech needs about 0.8 per character.
        for chunk, _rate in self.model.stream(text=text, lang="english", ref_spk_emb=emb, ref_codes=codes,
                                              ref_text=ref_text, max_new_tokens=60 + 2 * len(text), cancel_event=stop):
            if stop.is_set():
                return
            yield to_pcm16(chunk)


class Voices:
    def __init__(self, engine, voice_dir: Path, synth_lock):
        self.engine, self.voice_dir, self.synth_lock = engine, voice_dir, synth_lock
        self.cache, self.lock = {}, threading.Lock()

    def recorded(self):
        return sorted(p.stem for p in self.voice_dir.glob("*.wav")) if self.voice_dir.is_dir() else []

    def names(self):
        return self.recorded() + list(self.engine.presets)

    def listing(self):
        return [{"name": n, "downloaded": True} for n in self.recorded()] + [
            {"name": n, "downloaded": self.engine.downloaded(n)} for n in self.engine.presets]

    def state(self, name, language):
        if name not in self.names():  # also rejects path tricks: only listed file stems are accepted
            raise SpeechError(404, f"Unknown voice '{name}'. Available: {', '.join(self.names()) or 'none'}")
        with self.lock:
            key = (name, language)
            if key not in self.cache:
                wav = self.voice_dir / f"{name}.wav" if name in self.recorded() else None
                with self.synth_lock:
                    self.cache[key] = self.engine.prepare(name, wav, language)
            return self.cache[key]


def make_handler(engine, voices, engine_name, synth_lock):
    class Handler(BaseHTTPRequestHandler):
        server_version = "AiraTts/1.0"
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # metadata only; never log text or audio
            sys.stderr.write("[tts] %s %s\n" % (self.command, urlparse(self.path).path))

        def _json(self, status, payload):
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _error(self, err: SpeechError):
            self._json(err.status, {"error": {"message": err.message, "type": err.kind}})

        def do_GET(self):
            path = urlparse(self.path).path
            if path in ("/health", "/ready"):
                self._json(200, {"status": "ok", "engine": engine_name, "languages": list(engine.languages)})
            elif path == "/v1/audio/voices":
                self._json(200, {"voices": voices.listing()})
            else:
                self._error(SpeechError(404, "not found", "not_found"))

        def _body(self):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = -1
            if length <= 0 or length > MAX_BODY_BYTES:
                raise SpeechError(400 if length <= 0 else 413, "missing or oversized JSON body")
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                raise SpeechError(400, "body must be JSON")
            if not isinstance(body, dict):
                raise SpeechError(400, "body must be a JSON object")
            return body

        def _request(self, body):
            text = str(body.get("input") or "").strip()
            if not text:
                raise SpeechError(400, "input is empty")
            if len(text) > MAX_TEXT_CHARS:
                raise SpeechError(400, f"input longer than {MAX_TEXT_CHARS} characters")
            if (body.get("response_format") or "pcm") != "pcm":
                raise SpeechError(400, "only response_format 'pcm' is supported")
            return text

        def _voice(self, body):
            language = str(body.get("language") or engine.languages[0]).strip().lower()
            if language not in engine.languages:
                raise SpeechError(400, f"language '{language}' not supported by {engine_name}")
            return voices.state(str(body.get("voice") or "").strip(), language), language

        def do_POST(self):
            path = urlparse(self.path).path
            if path not in ("/v1/audio/speech", "/v1/audio/voices/prepare"):
                self._error(SpeechError(404, "not found", "not_found"))
                return
            try:
                body = self._body()
                if path == "/v1/audio/voices/prepare":  # downloads the voice if needed, so its first sentence is not late
                    self._voice(body)
                    self._json(200, {"status": "ok"})
                    return
                text = self._request(body)
                state, language = self._voice(body)
            except SpeechError as err:
                self._error(err)
                return
            except Exception as exc:  # noqa: BLE001 - e.g. unreadable reference WAV
                self._error(SpeechError(500, f"voice preparation failed: {type(exc).__name__}", "server_error"))
                return
            stop = threading.Event()
            with synth_lock:  # one synthesis at a time: AIRA speaks sentence by sentence anyway
                self.send_response(200)
                self.send_header("Content-Type", "audio/pcm")
                self.send_header("Transfer-Encoding", "chunked")
                self.send_header("X-Audio-Encoding", "s16le")
                self.send_header("X-Audio-Sample-Rate", str(SAMPLE_RATE))
                self.send_header("X-Audio-Channels", "1")
                self.send_header("X-Audio-Bits-Per-Sample", "16")
                self.end_headers()
                try:
                    for pcm in engine.stream(state, text, language, stop):
                        if pcm:
                            self.wfile.write(b"%x\r\n%s\r\n" % (len(pcm), pcm))
                            self.wfile.flush()
                    self.wfile.write(b"0\r\n\r\n")
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    stop.set()  # client closed the connection: AIRA was interrupted
                    self.close_connection = True
                except Exception as exc:  # noqa: BLE001 - headers are sent; end the stream
                    stop.set()
                    sys.stderr.write(f"[tts] synthesis failed: {type(exc).__name__}\n")
                    self.close_connection = True

    return Handler


def main() -> int:
    parser = argparse.ArgumentParser(description="AIRA local neural TTS bridge (loopback only)")
    parser.add_argument("--engine", choices=("pocket", "xtts", "qwen"), default="pocket")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--voice-dir", type=Path, default=Path.home() / ".aira" / "voices")
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda", help="xtts only")
    parser.add_argument("--threads", type=int, default=max(1, min(8, (os.cpu_count() or 4) // 2)), help="pocket only")
    args = parser.parse_args()

    started = time.monotonic()
    try:
        engine = {"pocket": lambda: PocketEngine(args.threads), "xtts": lambda: XttsEngine(args.device), "qwen": QwenEngine}[args.engine]()
    except Exception as exc:  # noqa: BLE001
        print(f"[tts] FATAL: cannot load {args.engine}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    synth_lock = threading.Lock()
    voices = Voices(engine, args.voice_dir, synth_lock)
    for name in voices.recorded():  # warm the cache so the first sentence is not delayed
        try:
            for language in engine.languages[:2]:
                voices.state(name, language)
        except Exception as exc:  # noqa: BLE001
            print(f"[tts] voice '{name}' unusable: {type(exc).__name__}", file=sys.stderr)
    # Loopback only, by design: the bridge must never be reachable from the network.
    server = QuietServer(("127.0.0.1", args.port), make_handler(engine, voices, args.engine, synth_lock))
    print(f"[tts] ready on http://127.0.0.1:{args.port} engine={args.engine} voices={len(voices.names())} "
          f"load={time.monotonic() - started:.1f}s", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
