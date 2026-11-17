"""Checks the converted VRM against what P1 relies on. Self-contained (no pytest needed).

Usage: python test_converted_vrm.py [path to .vrm]
Default path: D:\\AI\\AIRA-Next-data\\models\\esper-zero\\esper-zero.vrm (outside git). Skips if missing.
"""
import os
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices

DEFAULT = r"D:\AI\AIRA-Next-data\models\esper-zero\esper-zero.vrm"
REQUIRED_BONES = ["hips", "spine", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm",
                  "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg",
                  "rightLowerLeg", "rightFoot"]
EXPRESSIONS = ["aa", "ih", "ou", "ee", "oh", "blink", "blinkLeft", "blinkRight", "happy", "angry", "sad",
               "relaxed", "surprised"]


def run(path):
    g, b = read_glb(path)
    vrm = g["extensions"]["VRMC_vrm"]
    nodes = g["nodes"]
    world, parent = world_matrices(g)
    failures = []

    def check(cond, msg):
        print(("ok   " if cond else "FAIL ") + msg)
        if not cond:
            failures.append(msg)

    check(vrm["specVersion"] == "1.0", "VRMC_vrm specVersion 1.0")
    check(vrm["meta"]["allowRedistribution"] is False, "meta forbids redistribution")
    bones = vrm["humanoid"]["humanBones"]
    check(all(k in bones for k in REQUIRED_BONES), "all required humanoid bones mapped")
    pos = {k: world[v["node"]][:3, 3] for k, v in bones.items()}

    # VRM 1.0 rest pose: T-pose, facing +Z, metres.
    for side, sign in (("left", 1), ("right", -1)):
        arm = pos[f"{side}Hand"] - pos[f"{side}UpperArm"]
        ang = np.degrees(np.arccos(np.clip(arm @ [sign, 0, 0] / np.linalg.norm(arm), -1, 1)))
        check(ang < 5, f"{side} arm horizontal in rest pose ({ang:.1f} deg)")
    height = pos["head"][1] - min(pos["leftFoot"][1], pos["rightFoot"][1])
    check(1.0 < height < 1.8, f"head above feet {height:.2f} m (metres)")
    toe = pos["leftToes"] - pos["leftFoot"]
    check(toe[2] > 0, "faces +Z (toes forward)")
    check(pos["leftUpperArm"][0] > 0, "model's left on +X")

    # Humanoid parents follow the VRM hierarchy (shoulders under upperChest, eyes under head).
    node_bone = {v["node"]: k for k, v in bones.items()}
    for child, expected in (("leftShoulder", "upperChest"), ("rightShoulder", "upperChest"), ("leftEye", "head")):
        p = parent.get(bones[child]["node"])
        check(node_bone.get(p) == expected, f"{child} parent is {expected}")

    # End bones and face bones sit next to their parent (the source export had them 0.8-1.5 m off).
    # Root-level helpers (Bip001 centre of mass, IK/weapon sockets) are legitimately far from "root".
    joints = g["skins"][0]["joints"]
    far = [nodes[j]["name"] for j in joints
           if (nodes[j]["name"].endswith("_end") or nodes[j]["name"].startswith(("Bon_", "BON_", "Bone_head", "mouth")))
           and np.linalg.norm(nodes[j].get("translation", [0, 0, 0])) > 0.15]
    check(not far, f"end and face bones within 0.15 m of their parent ({far[:5]})")

    # Expressions bind real, non-zero morph targets.
    preset = vrm["expressions"]["preset"]
    for name in EXPRESSIONS:
        binds = preset.get(name, {}).get("morphTargetBinds", [])
        moved = 0.0
        for bind in binds:
            mesh = g["meshes"][nodes[bind["node"]]["mesh"]]
            delta = accessor(g, b, mesh["primitives"][0]["targets"][bind["index"]]["POSITION"])
            moved = max(moved, float(np.abs(delta).max()))
        check(binds and moved > 0.0005, f"expression {name} moves the face ({moved * 1000:.1f} mm)")

    check(vrm["lookAt"]["type"] == "bone", "look-at uses the eye bones")
    springs = g["extensions"]["VRMC_springBone"]["springs"]
    check(len(springs) >= 20, f"spring chains for hair/skirt ({len(springs)})")
    names = [a["name"] for a in g.get("animations", [])]
    check("Original_Idle" in names, f"game idle clip present ({names})")
    for a in g.get("animations", []):
        for s in a["samplers"]:
            out = accessor(g, b, s["output"])
            if not np.isfinite(out).all():
                check(False, f"finite keys in {a['name']}")
                break
    size = os.path.getsize(path) / 1e6
    check(size < 60, f"file size {size:.1f} MB")
    return failures


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT
    if not os.path.exists(path):
        print(f"skip: {path} not found (run convert_to_vrm.py first)")
        sys.exit(0)
    sys.exit(1 if run(path) else 0)
