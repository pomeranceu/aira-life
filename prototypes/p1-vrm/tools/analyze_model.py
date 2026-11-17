"""Reports what the VRM conversion depends on: rest pose (T or A), facing, scale, textures, morph targets.

Usage: python analyze_model.py <model.glb>
"""
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices


def find(nodes, prefix):
    for i, n in enumerate(nodes):
        if n.get("name", "").startswith(prefix):
            return i
    return None


def main(path):
    gltf, binary = read_glb(path)
    nodes = gltf["nodes"]
    world, _ = world_matrices(gltf)
    pos = {i: world[i][:3, 3] for i in range(len(nodes))}

    def p(prefix):
        i = find(nodes, prefix)
        return None if i is None else pos[i]

    head, pelvis = p("Bip001-Head_"), p("Bip001-Pelvis_")
    lfoot, rfoot = p("Bip001-L-Foot_"), p("Bip001-R-Foot_")
    ltoe = p("Bip001-L-Toe0_")
    print("height head-pelvis-foot (world):", head, pelvis, lfoot)
    up = head - (lfoot + rfoot) / 2
    print("up axis:", np.round(up / np.linalg.norm(up), 3), "height:", round(float(np.linalg.norm(up)), 3))
    fwd = ltoe - lfoot
    fwd = fwd - up * (fwd @ up) / (up @ up)
    print("forward (foot->toe):", np.round(fwd / np.linalg.norm(fwd), 3))
    left = p("Bip001-L-Thigh_") - p("Bip001-R-Thigh_")
    print("model-left axis:", np.round(left / np.linalg.norm(left), 3))

    for side in "LR":
        ua, fa, hand = p(f"Bip001-{side}-UpperArm_"), p(f"Bip001-{side}-Forearm_"), p(f"Bip001-{side}-Hand_")
        arm = hand - ua
        cos = (arm @ up) / (np.linalg.norm(arm) * np.linalg.norm(up))
        print(f"{side} arm angle from vertical-up: {np.degrees(np.arccos(cos)):.1f} deg "
              f"(T-pose = 90, A-pose ~ 125-145); elbow bend: "
              f"{np.degrees(np.arccos(((fa - ua) @ (hand - fa)) / (np.linalg.norm(fa - ua) * np.linalg.norm(hand - fa)))):.1f}")

    root_scale = [n.get("scale") for n in nodes if n.get("scale") and n.get("scale") != [1, 1, 1]]
    print("nodes with non-unit scale:", len(root_scale), root_scale[:3])

    print("\nimages:")
    for i, img in enumerate(gltf.get("images", [])):
        view = gltf["bufferViews"][img["bufferView"]] if "bufferView" in img else None
        print(" ", i, img.get("name"), img.get("mimeType"), img.get("uri"), view and view["byteLength"])
    print("materials:", [m.get("name") for m in gltf["materials"]])

    print("\nmeshes:")
    for mi, mesh in enumerate(gltf["meshes"]):
        prim = mesh["primitives"][0]
        positions = accessor(gltf, binary, prim["attributes"]["POSITION"])
        mat = gltf["materials"][prim.get("material", 0)].get("name")
        print(f"  mesh {mi} {mesh.get('name')} material={mat} verts={len(positions)} targets={len(prim.get('targets', []))}"
              f" weights={len(mesh.get('weights', []))} nonzero={sum(1 for w in mesh.get('weights', []) if w)}")
    skin_nodes = [i for i, n in enumerate(nodes) if "mesh" in n]
    print("mesh nodes:", [(i, nodes[i].get("name"), nodes[i]["mesh"]) for i in skin_nodes])


if __name__ == "__main__":
    main(sys.argv[1])
