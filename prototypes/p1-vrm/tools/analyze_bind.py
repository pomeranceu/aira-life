"""Bind pose (from inverseBindMatrices) of the skin: is it a T-pose, which way is up/forward."""
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices


def main(path):
    gltf, binary = read_glb(path)
    nodes = gltf["nodes"]
    skin = gltf["skins"][0]
    ibm = accessor(gltf, binary, skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64)
    bind = {j: np.linalg.inv(m) for j, m in zip(skin["joints"], ibm)}
    name_to = {nodes[j]["name"].rsplit("_", 1)[0]: j for j in skin["joints"]}
    pos = lambda n: bind[name_to[n]][:3, 3]

    head, lf, rf, ltoe = pos("Bip001-Head"), pos("Bip001-L-Foot"), pos("Bip001-R-Foot"), pos("Bip001-L-Toe0")
    up = head - (lf + rf) / 2
    print("bind up:", np.round(up / np.linalg.norm(up), 3), "height", round(float(np.linalg.norm(up)), 4))
    fwd = ltoe - lf
    fwd = fwd - up * (fwd @ up) / (up @ up)
    print("bind forward:", np.round(fwd / np.linalg.norm(fwd), 3))
    left = pos("Bip001-L-Thigh") - pos("Bip001-R-Thigh")
    print("bind model-left:", np.round(left / np.linalg.norm(left), 3))
    for side in "LR":
        ua, fa, hand = pos(f"Bip001-{side}-UpperArm"), pos(f"Bip001-{side}-Forearm"), pos(f"Bip001-{side}-Hand")
        arm = hand - ua
        ang = np.degrees(np.arccos((arm @ up) / (np.linalg.norm(arm) * np.linalg.norm(up))))
        bend = np.degrees(np.arccos(((fa - ua) @ (hand - fa)) / (np.linalg.norm(fa - ua) * np.linalg.norm(hand - fa))))
        fwd_tilt = np.degrees(np.arcsin((arm @ fwd) / (np.linalg.norm(arm) * np.linalg.norm(fwd))))
        print(f"bind {side} arm from up: {ang:.1f} (T=90), elbow bend {bend:.1f}, forward tilt {fwd_tilt:.1f}")
    for side in "LR":
        th, ca, ft = pos(f"Bip001-{side}-Thigh"), pos(f"Bip001-{side}-Calf"), pos(f"Bip001-{side}-Foot")
        leg = ft - th
        print(f"bind {side} leg from down: {np.degrees(np.arccos((-leg @ up) / (np.linalg.norm(leg) * np.linalg.norm(up)))):.1f}")

    # Which space are the meshes in: world matrix of the skinned mesh nodes and the skeleton root.
    world, parent = world_matrices(gltf)
    for i, n in enumerate(nodes):
        if "mesh" in n and n["mesh"] == 1:
            print("face mesh node world:\n", np.round(world[i], 4), "skin", n.get("skin"))
    print("skeleton root:", skin.get("skeleton"), nodes[skin["joints"][0]]["name"])
    root = skin["joints"][0]
    chain = []
    while root in parent:
        root = parent[root]
        chain.append(nodes[root].get("name"))
    print("parents of first joint:", chain)
    pf = accessor(gltf, binary, gltf["meshes"][6]["primitives"][0]["attributes"]["POSITION"])
    print("body mesh bbox:", pf.min(0), pf.max(0))


if __name__ == "__main__":
    main(sys.argv[1])
