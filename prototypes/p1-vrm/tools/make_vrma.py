"""Writes a small VRMA (VRM Animation 1.0) test gesture of our own: "cheer" (both arms up, two fist pumps).

Purpose: a license-clean file to prove that custom .vrma files dropped into <data>/animations/vrma are
loaded and played without code changes. Rest pose = T-pose with identity rotations, so keyframe values are
rotations on the VRM normalized rig (same Euler XYZ degrees as catalog.json).
Usage: python make_vrma.py [out.vrma]
"""
import math
import os
import struct
import sys

from glb_io import write_glb

DATA = os.environ.get("AIRA_NEXT_DATA", r"D:\AI\AIRA-Next-data")

# bone -> (parent, translation in metres, rough T-pose proportions)
SKELETON = {
    "hips": (None, (0, 0.9, 0)), "spine": ("hips", (0, 0.1, 0)), "chest": ("spine", (0, 0.1, 0)),
    "upperChest": ("chest", (0, 0.1, 0)), "neck": ("upperChest", (0, 0.12, 0)), "head": ("neck", (0, 0.1, 0)),
}
for side, s in (("left", 1), ("right", -1)):
    SKELETON.update({
        f"{side}Shoulder": ("upperChest", (s * 0.02, 0.08, 0)), f"{side}UpperArm": (f"{side}Shoulder", (s * 0.1, 0, 0)),
        f"{side}LowerArm": (f"{side}UpperArm", (s * 0.25, 0, 0)), f"{side}Hand": (f"{side}LowerArm", (s * 0.22, 0, 0)),
    })
    for finger, z in (("Index", 0.025), ("Middle", 0.008), ("Ring", -0.01), ("Little", -0.026)):
        parent = f"{side}Hand"
        for seg, length in (("Proximal", 0.08), ("Intermediate", 0.04), ("Distal", 0.025)):
            SKELETON[f"{side}{finger}{seg}"] = (parent, (s * length, 0, z))
            parent = f"{side}{finger}{seg}"

REST_L = {"leftUpperArm": (-8, 0, -72), "leftLowerArm": (0, -14, 0)}


def mirror(pose):
    """Left-side keys -> right side (negate Y and Z rotation)."""
    return {k.replace("left", "right"): (x, -y, -z) for k, (x, y, z) in pose.items()}


def arms(up, elbow, fist):
    """Pose of both arms: upper arm roll `up` (deg, +up), elbow bend, finger curl 0..1."""
    left = {"leftUpperArm": (-10, 0, up), "leftLowerArm": (0, -elbow, 0), "leftHand": (0, 0, 0)}
    for finger in ("Index", "Middle", "Ring", "Little"):
        left[f"left{finger}Proximal"] = (0, 0, -(12 + 63 * fist))
        left[f"left{finger}Intermediate"] = (0, 0, -(18 + 72 * fist))
        left[f"left{finger}Distal"] = (0, 0, -(10 + 50 * fist))
    return {**left, **mirror(left)}


# (time s, pose); the first and last key equal the neutral stance so the gesture blends in and out cleanly.
KEYS = [
    (0.0, {**arms(-72, 14, 0), "chest": (0, 0, 0), "head": (0, 0, 0)}),
    (0.45, {**arms(48, 25, 1), "chest": (-4, 0, 0), "head": (-7, 0, 0)}),
    (0.75, {**arms(32, 45, 1), "chest": (-2, 0, 0), "head": (-4, 0, 0)}),
    (1.05, {**arms(50, 22, 1), "chest": (-5, 0, 0), "head": (-8, 0, 0)}),
    (1.35, {**arms(32, 45, 1), "chest": (-3, 0, 0), "head": (-5, 0, 0)}),
    (1.7, {**arms(46, 25, 1), "chest": (-4, 0, 0), "head": (-6, 0, 0)}),
    (2.4, {**arms(-72, 14, 0), "chest": (0, 0, 0), "head": (0, 0, 0)}),
]


def quat_xyz(x, y, z):
    """three.js Euler 'XYZ' (degrees) -> quaternion [x, y, z, w]."""
    hx, hy, hz = (math.radians(a) / 2 for a in (x, y, z))
    c1, c2, c3 = math.cos(hx), math.cos(hy), math.cos(hz)
    s1, s2, s3 = math.sin(hx), math.sin(hy), math.sin(hz)
    return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]


def build():
    names = list(SKELETON)
    index = {n: i for i, n in enumerate(names)}
    nodes = []
    for n in names:
        node = {"name": n, "translation": list(SKELETON[n][1])}
        kids = [index[c] for c, (p, _) in SKELETON.items() if p == n]
        if kids:
            node["children"] = kids
        nodes.append(node)
    binary = bytearray()
    accessors, views = [], []

    def add(values, kind, count, extra=None):
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": 4 * len(values)})
        binary.extend(struct.pack(f"<{len(values)}f", *values))
        accessors.append({"bufferView": len(views) - 1, "componentType": 5126, "count": count, "type": kind, **(extra or {})})
        return len(accessors) - 1

    times = [t for t, _ in KEYS]
    t_acc = add(times, "SCALAR", len(times), {"min": [min(times)], "max": [max(times)]})
    animated = sorted({b for _, pose in KEYS for b in pose})
    channels, samplers = [], []
    for bone in animated:
        values = []
        for _, pose in KEYS:
            values += quat_xyz(*pose.get(bone, (0, 0, 0)))
        samplers.append({"input": t_acc, "output": add(values, "VEC4", len(KEYS)), "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": index[bone], "path": "rotation"}})
    gltf = {
        "asset": {"version": "2.0", "generator": "AIRA-Next make_vrma.py"},
        "extensionsUsed": ["VRMC_vrm_animation"],
        "extensions": {"VRMC_vrm_animation": {"specVersion": "1.0",
                                              "humanoid": {"humanBones": {n: {"node": index[n]} for n in names}}}},
        "scene": 0, "scenes": [{"nodes": [index["hips"]]}], "nodes": nodes,
        "animations": [{"name": "cheer", "channels": channels, "samplers": samplers}],
        "buffers": [{"byteLength": len(binary)}], "bufferViews": views, "accessors": accessors,
    }
    return gltf, bytes(binary)


def main(out=None):
    out = out or os.path.join(DATA, "animations", "vrma", "cheer.vrma")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    gltf, binary = build()
    write_glb(out, gltf, binary)
    assert quat_xyz(0, 0, 0) == [0, 0, 0, 1]
    print(f"{out}: {len(gltf['animations'][0]['channels'])} channels, {KEYS[-1][0]} s")


if __name__ == "__main__":
    main(*sys.argv[1:2])
