"""Validates the animation catalog (src/catalog.json): schema, tags, masks, keyframes and source files.

Exit code 1 on problems. `--self-test` also checks that a set of broken catalogs is rejected.
Usage: python validate_catalog.py [catalog.json] [--self-test]
"""
import copy
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")
CATALOG = os.path.join(HERE, "..", "src", "catalog.json")

LAYERS = {"base", "body", "gesture", "additive"}
TAG = re.compile(r"^(state|action|sentence|idle|listen|emotion|sit|bored|moment):[a-z0-9-]+$|^custom$")
ID = re.compile(r"^[a-z0-9-]+$")
FINGERS = [f + s for f in ("Thumb", "Index", "Middle", "Ring", "Little") for s in ("Metacarpal", "Proximal", "Intermediate", "Distal")]
BONES = {"hips", "spine", "chest", "upperChest", "neck", "head", "leftEye", "rightEye", "jaw"}
for side in ("left", "right"):
    BONES |= {f"{side}{b}" for b in ("Shoulder", "UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot", "Toes")}
    BONES |= {side + f for f in FINGERS}
GROUPS = {"@leftArm", "@rightArm"}
STATES = {"idle", "listening", "thinking", "speaking", "relaxed", "sitting"}


def source_exists(source, data_dir):
    kind, _, ref = source.partition(":")
    if kind == "mixamo":
        return os.path.isfile(os.path.join(data_dir, "animations", "mixamo", f"{ref}.fbx"))
    if kind == "vrma":
        return os.path.isfile(os.path.join(data_dir, "animations", "vrma", ref))
    return True  # pose/keys are checked in the catalog itself; vrm:* clips live inside the model


def validate(cat, data_dir=DATA, check_files=True):
    problems = []
    p = problems.append
    masks = cat.get("masks", {})
    poses = cat.get("poses", {})
    for name, mask in masks.items():
        for bone, w in mask.items():
            if bone not in BONES and bone not in GROUPS:
                p(f"mask {name}: unknown bone {bone}")
            if not isinstance(w, (int, float)) or not 0 <= w <= 1:
                p(f"mask {name}: weight of {bone} must be 0..1")
    for name, pose in poses.items():
        for bone, e in pose.items():
            if (bone not in BONES and bone != "hipsPosition") or len(e) != 3:
                p(f"pose {name}: bad entry {bone}")
    ids = set()
    tags = set()
    for e in cat.get("animations", []):
        i = e.get("id", "?")
        if not ID.match(str(i)):
            p(f"{i}: id must be lower-case letters, digits and '-'")
        if i in ids:
            p(f"{i}: duplicate id")
        ids.add(i)
        for field in ("source", "layer", "loop", "tags", "weight", "cooldown"):
            if field not in e:
                p(f"{i}: missing field {field}")
        layer = e.get("layer")
        if layer not in LAYERS:
            p(f"{i}: unknown layer {layer}")
        if not isinstance(e.get("weight", 1), (int, float)) or e.get("weight", 1) <= 0:
            p(f"{i}: weight must be > 0")
        for f in ("cooldown", "fadeIn", "fadeOut", "speed"):
            if f in e and (not isinstance(e[f], (int, float)) or e[f] < 0):
                p(f"{i}: {f} must be a number >= 0")
        r = e.get("range")
        if r is not None and not (isinstance(r, list) and len(r) == 2 and 0 <= r[0] < r[1]):
            p(f"{i}: range must be [start, end] seconds with start < end")
        for t in e.get("tags", []):
            if not TAG.match(t):
                p(f"{i}: bad tag {t}")
            tags.add(t)
        if not e.get("tags"):
            p(f"{i}: needs at least one tag")
        source = e.get("source", "")
        kind = source.partition(":")[0]
        if kind not in {"pose", "vrm", "mixamo", "vrma", "keys", "bvh", "moves"}:
            p(f"{i}: unknown source {source}")
        if kind == "moves" and source[6:] not in cat.get("moves", {}):
            problems.append(f"{e.get('id')}: unknown moves {source}")
        if kind == "pose" and source[5:] not in poses:
            p(f"{i}: pose {source[5:]} not defined")
        if layer == "gesture" and e.get("mask") not in masks:
            p(f"{i}: gesture needs a mask from 'masks'")
        if layer == "additive":
            if kind != "keys" or not isinstance(e.get("keys"), dict) or not e["keys"]:
                p(f"{i}: additive gesture needs source 'keys' and keyframes")
            for bone, keys in (e.get("keys") or {}).items():
                if bone not in BONES:
                    p(f"{i}: keys for unknown bone {bone}")
                times = [k[0] for k in keys]
                if any(len(k) != 4 for k in keys) or times != sorted(times) or len(set(times)) != len(times):
                    p(f"{i}: keys of {bone} must be [t, x, y, z] with rising times")
                elif any(abs(v) > 90 for k in keys for v in k[1:]):
                    p(f"{i}: keys of {bone} exceed 90 degrees")
                elif keys[0][1:] != [0, 0, 0] or keys[-1][1:] != [0, 0, 0]:
                    p(f"{i}: additive keys of {bone} must start and end at 0 (no jump)")
        if layer == "base" and kind == "keys":
            p(f"{i}: a base cannot be additive keys")
        if check_files and not source_exists(source, data_dir):
            p(f"{i}: source file for {source} not found")
    # Every state needs a base (sitting uses sit:enter), and the director's fixed tags must exist.
    for s in STATES - {"sitting"}:
        if f"state:{s}" not in tags:
            p(f"no base for state:{s}")
    for t in ("sit:enter", "sit:exit", "idle:variant", "idle:action", "listen:backchannel"):
        if t not in tags:
            p(f"no entry tagged {t}")
    if "neutral" not in ids:
        p("entry 'neutral' (fallback base) missing")
    return problems


def self_test(cat):
    broken = {
        "duplicate id": lambda c: c["animations"].append(copy.deepcopy(c["animations"][0])),
        "unknown layer": lambda c: c["animations"][0].update(layer="face"),
        "bad tag": lambda c: c["animations"][0]["tags"].append("Wave"),
        "jump in keys": lambda c: next(e for e in c["animations"] if e["layer"] == "additive")["keys"]["head"].append([9, 5, 0, 0]),
        "missing mask": lambda c: next(e for e in c["animations"] if e["layer"] == "gesture").update(mask="nope"),
        "missing file": lambda c: c["animations"].append({"id": "x", "source": "mixamo:Nope", "layer": "body", "loop": False,
                                                          "tags": ["action:x"], "weight": 1, "cooldown": 0}),
        "no backchannel": lambda c: [e["tags"].remove("listen:backchannel") for e in c["animations"] if "listen:backchannel" in e["tags"]],
    }
    failed = []
    for name, breaker in broken.items():
        c = copy.deepcopy(cat)
        breaker(c)
        if not validate(c):
            failed.append(name)
    return failed


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    path = args[0] if args else CATALOG
    with open(path, encoding="utf-8") as f:
        cat = json.load(f)
    problems = validate(cat)
    for prob in problems:
        print("PROBLEM", prob)
    print(f"{len(cat['animations'])} entries, {len(problems)} problems")
    if "--self-test" in argv:
        failed = self_test(cat)
        print("self-test:", "ok" if not failed else f"NOT DETECTED: {failed}")
        problems += failed
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
