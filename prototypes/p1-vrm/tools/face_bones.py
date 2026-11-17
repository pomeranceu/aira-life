"""Prints face joints: parent, bind position relative to the head joint (cm), local axes in bind space."""
import sys

import numpy as np

from glb_io import accessor, read_glb


def main(path):
    gltf, binary = read_glb(path)
    nodes = gltf["nodes"]
    skin = gltf["skins"][0]
    ibm = accessor(gltf, binary, skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64)
    bind = {j: np.linalg.inv(m) for j, m in zip(skin["joints"], ibm)}
    parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
    head = next(j for j in skin["joints"] if nodes[j]["name"].startswith("Bip001-Head"))
    hp = bind[head][:3, 3]
    for j in skin["joints"]:
        name = nodes[j]["name"]
        if name.split("_")[0] in ("Bon", "BON", "mouth", "Bone") and "_end" not in name:
            m = bind[j]
            r = m[:3, :3] / np.linalg.norm(m[:3, :3], axis=0)
            print(f"{name:26s} parent {nodes[parent[j]]['name']:24s} pos {np.round(m[:3, 3] - hp, 2)} "
                  f"x {np.round(r[:, 0], 2)} y {np.round(r[:, 1], 2)} scale {np.round(np.linalg.norm(m[:3, :3], axis=0), 3)}")


if __name__ == "__main__":
    main(sys.argv[1])
