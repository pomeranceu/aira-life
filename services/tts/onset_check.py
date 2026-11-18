"""Is a missing first word lost in the voice or in the measurement? Synthesises sentences once and transcribes
the same audio twice: as it is, and with 0.3 s of silence before and after (Whisper's VAD filter can clip a
word that starts at the very first sample).
Usage: python onset_check.py
"""
import io
import json
import sys
import urllib.request
import wave

sys.path.insert(0, __file__.rsplit("\\", 1)[0])
from verify_tts import missing, tts  # noqa: E402

TEXTS = ["Mám se fajn, díky za dotaz!", "Tmavá energie pak hraje klíčovou roli v rozpínání vesmíru.",
         "Duha vzniká, když se bílé světlo rozloží na jednotlivé barvy spektra.", "Teď jsem už ve stoje a mohu se protáhnout.",
         "Máš na mysli nějakou konkrétní část vesmíru, nebo tě zajímá něco jiného?", "třesk, a od té doby se stále rozpíná.",
         "Také je fascinující, že některé objekty ve vesmíru jsou obrovské;", "Ty co?"]


def stt(rate, pcm):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    req = urllib.request.Request("http://127.0.0.1:8765/v1/transcribe?language=cs", data=buf.getvalue(),
                                 headers={"Content-Type": "audio/wav"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["text"]


out = []
for text in TEXTS:
    rate, pcm = tts("http://127.0.0.1:8766", text, "cs")
    pad = b"\0\0" * int(rate * 0.3)
    raw, padded = stt(rate, pcm), stt(rate, pad + pcm + pad)
    out.append({"text": text, "raw": raw, "rawMissing": missing(text, raw), "padded": padded, "paddedMissing": missing(text, padded)})
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
