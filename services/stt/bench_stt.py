"""STT latency and accuracy: the same faster-whisper settings as aira_stt_server.py (beam 5, VAD filter),
for each model/device pair, on every <data>/speech/<name>.wav that has a <name>.txt with its text.
Accuracy = word error rate against that text (lower case, no punctuation). Only cached models are used.
Usage: python bench_stt.py [model@device ...]   e.g. Systran/faster-whisper-small@cpu
"""
import glob
import json
import os
import re
import subprocess
import sys
import time
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aira_stt_server as bridge  # noqa: E402

DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")
PAIRS = sys.argv[1:] or ["Systran/faster-whisper-small@cpu", "Systran/faster-whisper-small@cuda",
                         "mobiuslabsgmbh/faster-whisper-large-v3-turbo@cuda"]


def words(text):
    return re.sub(r"[^\w\s]", " ", text.lower()).split()


def wer(ref, hyp):
    r, h = words(ref), words(hyp)
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
            prev, d[j] = d[j], cur
    return d[len(h)] / max(1, len(r))


def vram_mb():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
        return int(out.strip().splitlines()[0])
    except Exception:  # noqa: BLE001
        return None


def main():
    bridge._add_nvidia_dll_directories()
    clips = []
    for wav in sorted(glob.glob(os.path.join(DATA, "speech", "*.wav"))):
        txt = wav[:-4] + ".txt"
        if os.path.exists(txt):
            with open(wav, "rb") as f:
                samples = bridge._decode_audio(f.read(), "audio/wav")
            with open(txt, encoding="utf-8") as f:
                clips.append((os.path.basename(wav), samples, f.read().strip()))
    report = []
    for pair in PAIRS:
        name, device = pair.rsplit("@", 1)
        before = vram_mb()
        try:
            model, _, dev, ctype = bridge._load_model([name], device, 8)
        except Exception as exc:  # noqa: BLE001
            report.append({"model": pair, "error": str(exc)[:300]})
            continue
        stt = bridge.SttServer(model, name, dev, ctype)
        stt.transcribe(clips[0][1], "cs")  # warm-up
        rows = []
        for clip, samples, ref in clips:
            r = stt.transcribe(samples, "cs")
            rows.append({"clip": clip, "audioS": r["audio_seconds"], "procS": r["processing_seconds"],
                         "wer": round(wer(ref, r["text"]), 3), "text": r["text"]})
        report.append({"model": pair, "device": f"{dev}/{ctype}", "vramMB": (vram_mb() or 0) - (before or 0),
                       "meanProcS": round(sum(x["procS"] for x in rows) / len(rows), 3),
                       "meanWer": round(sum(x["wer"] for x in rows) / len(rows), 3), "clips": rows})
        del stt, model
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
