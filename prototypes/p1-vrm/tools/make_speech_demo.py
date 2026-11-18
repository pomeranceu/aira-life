"""Generates demo speech with AIRA's Czech voice (Pocket TTS bridge on 127.0.0.1:8766) for the P1 mouth test.

Writes <data>/speech/<name>.wav and <name>.txt. Usage: python make_speech_demo.py [name] [text]
"""
import json
import os
import re
import sys
import urllib.request
import wave

DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")


def synth(text):
    body = json.dumps({"input": text, "voice": "aira-female-reference", "response_format": "pcm",
                       "language": "cs"}).encode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:8766/v1/audio/speech", data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return (int(resp.headers.get("X-Audio-Sample-Rate", "24000")),
                int(resp.headers.get("X-Audio-Channels", "1")), resp.read())


def main(name="demo-cs", text="Ahoj, jsem Aira. Ráda tě vidím. Jak se dnes máš a co spolu podnikneme?"):
    # One request per sentence (Pocket TTS sometimes ended a longer input after its first "?" or "!"),
    # joined with 0.25 s of silence - the same way AIRA streams replies sentence by sentence.
    # "||" = a 1.3 s pause inside the utterance (a user who stops to think in mid-sentence).
    pcm = b""
    rate, channels = 24000, 1
    for i, chunk in enumerate(text.split("||")):
        if i:
            pcm += b"\0\0" * channels * int(rate * 1.3)
        for sentence in re.findall(r"[^.!?]+[.!?]*", chunk):
            if sentence.strip():
                rate, channels, part = synth(sentence.strip())
                pcm += part + b"\0\0" * channels * int(rate * 0.25)
    text = text.replace("||", " ")
    folder = os.path.join(DATA, "speech")
    os.makedirs(folder, exist_ok=True)
    with wave.open(os.path.join(folder, f"{name}.wav"), "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    with open(os.path.join(folder, f"{name}.txt"), "w", encoding="utf-8") as f:
        f.write(text)
    print(f"{name}.wav: {len(pcm) / 2 / rate / channels:.2f} s at {rate} Hz")


if __name__ == "__main__":
    main(*sys.argv[1:3])
