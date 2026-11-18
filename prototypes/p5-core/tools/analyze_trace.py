"""Reads the core's speech trace (<home>/trace/speech-<date>.jsonl) and reports, per turn, every stage of the
reply: user text -> model raw stream -> visible reply -> pieces for speech -> text for the voice -> audio ->
heard, plus the audio check (words the voice did not say) and the coverage verdict.
Usage: python analyze_trace.py <trace.jsonl> [--since ISO-time] [--json out.json]
"""
import argparse
import json
import re
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("trace")
    ap.add_argument("--since", default="")
    ap.add_argument("--json", default="")
    a = ap.parse_args()
    events = []
    with open(a.trace, encoding="utf-8") as f:
        for line in f:
            e = json.loads(line)
            if e["ts"] >= a.since:
                events.append(e)
    turns, order, seq_turn = {}, [], {}
    current = None
    for e in events:
        ev = e["ev"]
        if ev == "turn.start":
            current = e["turnId"]
            turns[current] = {"turnId": current, "user": e["userText"], "raw": [], "parts": [], "tts": {}, "heard": [],
                              "verify": {}, "avatar": [], "visible": None, "coverage": None}
            order.append(current)
        elif ev == "model.raw" and e["turnId"] in turns:
            turns[e["turnId"]]["raw"].append({"round": e["round"], "text": e["text"], "tools": e.get("toolCalls"), "thinking": e.get("thinking")})
        elif ev == "tts.part" and e["turnId"] in turns:
            turns[e["turnId"]]["parts"].append(e["text"])
        elif ev == "tts.in" and current:
            seq_turn[e["seq"]] = current
            turns[current]["tts"][e["seq"]] = {"text": e["text"], "voiceText": e["voiceText"]}
        elif ev == "tts.out" and e["seq"] in seq_turn:
            turns[seq_turn[e["seq"]]]["tts"][e["seq"]].update({"seconds": e["seconds"], "announced": e["announced"], "cancelled": e["cancelled"]})
        elif ev == "heard" and e["seq"] in seq_turn:
            turns[seq_turn[e["seq"]]]["heard"].append(e["seq"])
        elif ev == "tts.verify" and e.get("seq") in seq_turn:
            turns[seq_turn[e["seq"]]]["verify"][e["seq"]] = {"heard": e.get("heard"), "missing": e.get("missing"), "error": e.get("error")}
        elif ev == "avatar":
            tid = e.get("turnId")
            if tid in turns:
                turns[tid]["avatar"].append(e["event"])
        elif ev == "reply.visible" and e["turnId"] in turns:
            turns[e["turnId"]]["visible"] = e["text"]
            turns[e["turnId"]]["status"] = e["status"]
            turns[e["turnId"]]["droppedGreeting"] = e.get("droppedGreeting")
        elif ev == "turn.coverage" and e["turnId"] in turns:
            turns[e["turnId"]]["coverage"] = e["coverage"]
    summary = {"turns": len(order), "sentences": 0, "verified": 0, "sentencesWithMissingWords": 0, "missingWords": 0,
               "verdicts": {}}
    for tid in order:
        t = turns[tid]
        print(f"\n=== {tid}  {t['user']}")
        for r in t["raw"]:
            print(f"  model[{r['round']}] think={r['thinking']} tools={r['tools']}: {r['text'][:300]}")
        print(f"  visible: {t['visible']}")
        for seq, s in t["tts"].items():
            v = t["verify"].get(seq, {})
            summary["sentences"] += 1
            if v and not v.get("error"):
                summary["verified"] += 1
                if v.get("missing"):
                    summary["sentencesWithMissingWords"] += 1
                    summary["missingWords"] += len(v["missing"])
            changed = "" if s["voiceText"] == s["text"] else f"  -> voice: {s['voiceText']}"
            heard = "heard" if seq in t["heard"] else "NOT HEARD"
            print(f"   #{seq} [{s.get('seconds')} s, {heard}] {s['text']}{changed}")
            if v:
                print(f"        audio says: {v.get('heard')}  missing={v.get('missing')} {v.get('error') or ''}")
        for a_ in t["avatar"]:
            print(f"  avatar: {a_}")
        cov = t["coverage"] or {}
        verdict = cov.get("verdict", "none")
        summary["verdicts"][verdict] = summary["verdicts"].get(verdict, 0) + 1
        print(f"  coverage: {verdict} notSent={cov.get('notSentToSpeech')} notSynth={cov.get('notSynthesized')} "
              f"notHeard={cov.get('notHeard')} audioMissing={cov.get('audioMissing')} droppedGreeting={cov.get('droppedGreeting')!r}")
    print("\nSUMMARY", json.dumps(summary, ensure_ascii=False))
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump({"summary": summary, "turns": [turns[t] for t in order]}, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
