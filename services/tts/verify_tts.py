"""Does the TTS speak every word? Sends each text to the TTS bridge exactly as AIRA's core would, transcribes the
returned audio with the STT bridge (Whisper) and reports which words are missing.
Usage: python verify_tts.py [--tts http://127.0.0.1:8766] [--lang cs] [text ...]   (no texts = built-in set)
"""
import argparse
import io
import json
import re
import sys
import urllib.request
import wave

SAMPLES = [
    "Ahoj! Já jsem dobrá, díky.",
    "Ty? Jak je u tebe?",
    "Jasně! Tak se dívej, jak tancuju.",
    "Dvakrát sedm je čtrnáct. To je jednoduché.",
    "Fotosyntéza je proces, ve kterém rostliny, řasy a některé bakterie využívají energii slunečního světla.",
    "Hm, to opravdu nevím. Možná by to šlo jinak.",
    "Super! Povedlo se! Děkuju ti moc za pomoc.",
    "Listy jsou zelené díky chlorofylu – ten pohlcuje modré a červené světlo, ale zelené odráží.",
]


def tts(url, text, lang):
    body = json.dumps({"input": text, "voice": "aira-female-reference", "response_format": "pcm", "language": lang}).encode()
    req = urllib.request.Request(url + "/v1/audio/speech", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return int(r.headers.get("X-Audio-Sample-Rate", "24000")), r.read()


def stt(rate, pcm, lang):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    req = urllib.request.Request(f"http://127.0.0.1:8765/v1/transcribe?language={lang}", data=buf.getvalue(),
                                 headers={"Content-Type": "audio/wav"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["text"]


def words(t):
    return re.sub(r"[^\w\s]", " ", t.lower()).split()


def missing(ref, hyp):
    """Reference words not found in order in the hypothesis (greedy alignment)."""
    h = words(hyp)
    out, j = [], 0
    for w in words(ref):
        k = next((i for i in range(j, min(len(h), j + 4)) if h[i] == w or h[i][:4] == w[:4]), None)
        if k is None:
            out.append(w)
        else:
            j = k + 1
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tts", default="http://127.0.0.1:8766")
    ap.add_argument("--lang", default="cs")
    ap.add_argument("texts", nargs="*")
    a = ap.parse_args()
    report = []
    for text in a.texts or SAMPLES:
        rate, pcm = tts(a.tts, text, a.lang)
        heard = stt(rate, pcm, a.lang)
        miss = missing(text, heard)
        report.append({"text": text, "audioS": round(len(pcm) / 2 / rate, 2), "heard": heard, "missing": miss,
                       "missingShare": round(len(miss) / max(1, len(words(text))), 2)})
    json.dump(report, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
