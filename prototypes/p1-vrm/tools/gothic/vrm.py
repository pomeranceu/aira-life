"""Step 2 of 2: python vrm.py body.glb reference.vrm out.vrm [name] - skeleton names, face expressions, toon materials and springs (VRM 1.0)."""
import json
import math
import re
import struct
import sys
import zlib


def read(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20:20 + n]), b[28 + n:]


SRC, REF, OUT = sys.argv[1:4]
NAME = (sys.argv[4:] or ["Lilith"])[0]
YANDERE = "yandere" in NAME
HACKER = "hackerka" in NAME
PRINCESS = NAME != "Lilith"  # blond, bare arms, cloth in the colours of the file
doc, data = read(SRC)
ref, _ = read(REF)
at = {n["name"]: i for i, n in enumerate(doc["nodes"])}
rn = [n.get("name") for n in ref["nodes"]]
v = ref["extensions"]["VRMC_vrm"]
face = next(i for i, n in enumerate(doc["nodes"]) if "mesh" in n and doc["meshes"][n["mesh"]]["primitives"][0].get("targets"))
rface = next(m for m in ref["meshes"] if m["primitives"][0].get("targets"))
names = lambda m: (m.get("extras") or m["primitives"][0]["extras"])["targetNames"]
here, there = names(doc["meshes"][doc["nodes"][face]["mesh"]]), names(rface)
preset = {}
for k, e in v["expressions"]["preset"].items():
    e = {**e, "morphTargetBinds": [{**t, "node": face, "index": here.index(there[t["index"]])} for t in e["morphTargetBinds"]]}
    preset[k] = e
meta = {k: x for k, x in v["meta"].items() if k != "thumbnailImage"}
doc.setdefault("extensions", {})["VRMC_vrm"] = {"specVersion": "1.0", "meta": {**meta, "name": NAME}, "lookAt": v["lookAt"], "expressions": {"preset": preset},
                                               "humanoid": {"humanBones": {k: {"node": at[rn[b["node"]]]} for k, b in v["humanoid"]["humanBones"].items()}}}


def satin(size=128):
    """PNG of a ball with a soft window light and a faint edge light: the sheen of cloth and hair (matcap)."""
    rows = b""
    for j in range(size):
        rows += b"\0"
        for i in range(size):
            x, y = 2 * (i + .5) / size - 1, 1 - 2 * (j + .5) / size
            r = min(1, (x * x + y * y) ** .5)
            v = math.exp(-((x + .30) / .20) ** 2 - ((y - .30) / .50) ** 2) + .30 * math.exp(-((x - .55) / .16) ** 2 - ((y - .1) / .6) ** 2) + .25 * max(0, r - .75) / .25
            rows += bytes(int(255 * min(1, v) * k) for k in (.96, .94, 1))
    part = lambda kind, body: struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(rows, 9)) + part(b"IEND", b"")


def image(png):
    global data
    data += b"\0" * (-len(data) % 4)
    doc["bufferViews"].append({"buffer": 0, "byteOffset": len(data), "byteLength": len(png)})
    data += png + b"\0" * (-len(png) % 4)
    doc["buffers"][0]["byteLength"] = len(data)
    doc["images"].append({"bufferView": len(doc["bufferViews"]) - 1, "mimeType": "image/png", "name": "satin"})
    doc["textures"].append({"source": len(doc["images"]) - 1})
    return len(doc["textures"]) - 1


SHEEN = image(satin())
# How strongly each cloth shines (0-1).
GLOSS = {"Smetana": .05, "Puncocha": .06, "Prechod": .10, "Latka": .10, "Latka_Podsivka": .06, "Saten": .30, "Kuze": .22, "Vinova": .12, "Ruze": .08, "Kov": .8, "Zlato": .55, "Stribro": .6, "Drahokam": .5, "Kuze_Bot": .3,
         "Boty": .3, "Podrazka": .08, "Puncocha_Cerna": .05, "Alfa_Puncocha": .05,
         "Bunda": .08, "Top": .14, "Kratasy": .08}

# ---- materials: skin, eyes and hair as in the reference, cloth with soft shading so that the folds stay visible
plain = lambda s: re.sub(r"(\.\d+)$|^(GV|PR|YA|CY)_| \(Instance\)", "", re.sub(r"\.\d+$", "", s))
rmat = {plain(m["name"]): m["extensions"]["VRMC_materials_mtoon"] for m in ref["materials"]}
CLOTH = {"Latka": ([.017, .015, .021], [.005, .004, .007]), "Latka_Podsivka": ([.014, .012, .017], [.004, .003, .005]), "Saten": ([.032, .028, .038], [.008, .007, .010]),
         "Kuze": ([.016, .014, .018], [.004, .003, .004]), "Vinova": ([.220, .014, .036], [.070, .004, .012]), "Ruze": ([.330, .030, .055], [.090, .007, .014]), "Kov": ([.720, .700, .780], [.200, .190, .240])}
for m in doc["materials"]:
    name, pbr = plain(m["name"]), m["pbrMetallicRoughness"]
    if name == "Alfa_Sit":  # thin threads flicker as a mask
        m["alphaMode"] = "BLEND"
        m.pop("alphaCutoff", None)
    tex = pbr.get("baseColorTexture")
    toon = {"specVersion": "1.0", "transparentWithZWrite": m.get("alphaMode") == "BLEND", "renderQueueOffsetNumber": 0, "shadeColorFactor": [.5, .45, .5], "shadingShiftFactor": -.1, "shadingToonyFactor": .35,
            "giEqualizationFactor": .9, "parametricRimColorFactor": [.05, .045, .06], "parametricRimFresnelPowerFactor": 4, "parametricRimLiftFactor": 0, "rimLightingMixFactor": 1, "outlineWidthMode": "none"}
    if name == "Kuze_Ramena":  # shoulders of the princess: skin
        toon.update(shadeColorFactor=[.80, .56, .60], shadingShiftFactor=-.05, shadingToonyFactor=.5, parametricRimColorFactor=[0, 0, 0])
    elif name == "Vlasy_Konecky":  # short black hair with red tips
        toon.update(shadeColorFactor=[.50, .42, .54], shadingShiftFactor=0, shadingToonyFactor=.3, parametricRimColorFactor=[0, 0, 0], matcapTexture={"index": SHEEN}, matcapFactor=[.13, .12, .16])
    elif PRINCESS and name not in rmat:
        base = pbr.get("baseColorFactor", [1, 1, 1, 1])
        toon["shadeColorFactor"] = [round(c * k, 4) for c, k in zip(base, (.42, .42, .58))]
    elif name in CLOTH:
        pbr["baseColorFactor"], toon["shadeColorFactor"] = [*CLOTH[name][0], 1], CLOTH[name][1]
    elif name in rmat:
        r = rmat[name]
        toon.update({k: r[k] for k in ("shadeColorFactor", "shadingShiftFactor", "shadingToonyFactor", "transparentWithZWrite", "renderQueueOffsetNumber") if k in r})
        toon["parametricRimColorFactor"] = [0, 0, 0]
        if "SKIN" in name:
            pbr["baseColorFactor"] = [1, .945, .92, 1]
        if "HAIR" in name:
            toon.update(shadeColorFactor=[.42, .38, .54], shadingShiftFactor=0, shadingToonyFactor=.3)
            if PRINCESS:
                toon["shadeColorFactor"] = [.74, .40, .52] if YANDERE else [.42, .38, .54] if HACKER else [.72, .56, .46]
            toon.update(matcapTexture={"index": SHEEN}, matcapFactor=[.13, .12, .16])
        elif "Body" in name:
            toon.update(shadeColorFactor=[.80, .56, .60], shadingShiftFactor=-.05, shadingToonyFactor=.5)
        elif "SKIN" in name:  # the face: a soft side shadow only, hard ones get blotchy
            toon.update(shadeColorFactor=[.84, .60, .64], shadingShiftFactor=.3, shadingToonyFactor=.5)
    if name in GLOSS:
        toon.update(matcapTexture={"index": SHEEN}, matcapFactor=[GLOSS[name]] * 3)
    if tex:
        toon["shadeMultiplyTexture"] = {"index": tex["index"]}
    pbr["metallicFactor"] = 0
    print("material", name, m.get("alphaMode"), "reference" if name in rmat else "cloth" if name in CLOTH else "default")
    m["extensions"] = {"VRMC_materials_mtoon": toon, "KHR_materials_unlit": {}}

# ---- springs
colliders, groups = [], []


def group(name, shapes):
    groups.append({"name": name, "colliders": list(range(len(colliders), len(colliders) + len(shapes)))})
    colliders.extend({"node": at[n], "shape": s} for n, s in shapes)
    return len(groups) - 1


rs = ref["extensions"]["VRMC_springBone"]
# The dress over the body. Only a part of its thickness: with all of it the shoulders pushed the long hair out to the sides
# instead of letting it hang down her back.
THICK = {"J_Bip_C_Spine": .035, "J_Bip_C_UpperChest": .025, "J_Bip_C_Neck": .012, "LowerArm": .01 if PRINCESS else .075}


def dressed(c):
    name = rn[c["node"]]
    ball = c["shape"]["sphere"]
    return name, {"sphere": {**ball, "radius": ball["radius"] + next((t for k, t in THICK.items() if k in name), 0)}}


upper = group("upper", [dressed(c) for c in rs["colliders"]] + [("J_Bip_C_Hips", {"sphere": {"offset": [0, .02, 0], "radius": .19}}), ("J_Bip_C_Hips", {"sphere": {"offset": [0, -.12, 0], "radius": .23}})])


def child(bone):
    """Offset of the next bone, in the bone's own axes."""
    return next(doc["nodes"][c]["translation"] for c in doc["nodes"][at[bone]]["children"] if doc["nodes"][c].get("name", "").startswith("J_Bip"))


THIGH = .055
legs = group("legs", [(f"J_Bip_{s}_{b}", {"capsule": {"offset": [0, 0, 0], "radius": r, "tail": child(f"J_Bip_{s}_{b}")}}) for s in "LR" for b, r in (("UpperLeg", THIGH if YANDERE else .10), ("LowerLeg", .06))])
springs = []


def spring(name, chain, use, radius, stiff, gravity, drag):
    springs.append({"name": name, "colliderGroups": use, "joints": [{"node": at[n], "hitRadius": radius, "stiffness": stiff, "gravityPower": gravity, "gravityDir": [0, -1, 0], "dragForce": drag} for n in chain]})


MOST = .05
up = {c: i for i, n in enumerate(doc["nodes"]) for c in n.get("children", [])}


def place(i):
    """Where a node is in the model at rest."""
    p = [0, 0, 0]
    while i is not None:
        n = doc["nodes"][i]
        x, y, z, w = n.get("rotation", [0, 0, 0, 1])
        t = [2 * (y * p[2] - z * p[1]), 2 * (z * p[0] - x * p[2]), 2 * (x * p[1] - y * p[0])]
        p = [p[0] + w * t[0] + y * t[2] - z * t[1], p[1] + w * t[1] + z * t[0] - x * t[2], p[2] + w * t[2] + x * t[1] - y * t[0]]
        p = [a + b for a, b in zip(p, n.get("translation", [0, 0, 0]))]
        i = up.get(i)
    return p


def gap(i, side):
    """From a node to the thigh's axis."""
    p, a, b = place(i), place(at[f"J_Bip_{side}_UpperLeg"]), place(at[f"J_Bip_{side}_LowerLeg"])
    d = [q - o for q, o in zip(b, a)]
    t = min(1, max(0, sum((q - o) * e for q, o, e in zip(p, a, d)) / sum(e * e for e in d)))
    return sum((q - o - t * e) ** 2 for q, o, e in zip(p, a, d)) ** .5


for i in range(0 if HACKER else 18):
    spring("skirt", [f"Skirt_Base_{i:02d}_{j}" for j in range(4)] + [f"Skirt_Base_{i:02d}_3_end"], [legs], .02, 3.5, .2 if YANDERE else .05, .6)
    if YANDERE:  # her narrow skirt: each joint keeps the distance from the thigh it has at rest; more blew it up into a bell
        for joint, tail in zip(springs[-1]["joints"], springs[-1]["joints"][1:]):
            joint["hitRadius"] = round(min(MOST, max(.005, min(gap(tail["node"], s) for s in "LR") - THIGH - .002)), 4)
for cage in sorted(n[:-2] for n in at if re.fullmatch(r"Hair_Cage_(._)?\d\d_0", n or "")):
    chain = [f"{cage}_{j}" for j in range(9) if f"{cage}_{j}" in at]
    spring("long hair", [*chain, chain[-1] + "_end"], [upper], .01, 1.1, .8, .45)
for s in rs["springs"]:
    if "Hair" in rn[s["joints"][0]["node"]]:
        springs.append({"name": "hair", "colliderGroups": [upper], "joints": [{**j, "node": at[rn[j["node"]]], "gravityPower": .12, "dragForce": .5} for j in s["joints"]]})
doc["extensions"]["VRMC_springBone"] = {"specVersion": "1.0", "colliders": colliders, "colliderGroups": groups, "springs": springs}
doc["extensionsUsed"] = sorted({*doc.get("extensionsUsed", []), "VRMC_vrm", "VRMC_springBone", "VRMC_materials_mtoon", "KHR_materials_unlit"})

doc["extras"] = {"armsOut": 20 if YANDERE else 24 if HACKER else 31, "bakedShade": True}  # degrees; the skirt is wider than hanging arms (life.js)
text = json.dumps(doc, separators=(",", ":")).encode()
text += b" " * (-len(text) % 4)
with open(OUT, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(data)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(data), b"BIN\0") + data)
print("written", round((28 + len(text) + len(data)) / 1e6, 1), "MB,", len(springs), "springs")
