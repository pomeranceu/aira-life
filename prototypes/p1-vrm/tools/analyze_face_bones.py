"""Which joints skin the face mesh, and how the face joints move in the game's original clips."""
import collections
import sys

import numpy as np

from glb_io import accessor, read_glb


def main(path):
    gltf, binary = read_glb(path)
    nodes = gltf["nodes"]
    joints = gltf["skins"][0]["joints"]
    for mi in (1, 3, 2, 0):
        prim = gltf["meshes"][mi]["primitives"][0]
        j = accessor(gltf, binary, prim["attributes"]["JOINTS_0"])
        w = accessor(gltf, binary, prim["attributes"]["WEIGHTS_0"])
        total = collections.Counter()
        for jj, ww in zip(j.ravel(), w.ravel()):
            if ww > 0:
                total[nodes[joints[jj]]["name"]] += float(ww)
        print(f"mesh {mi} skin influence:", [(k, round(v, 1)) for k, v in total.most_common(40)])

    face = [i for i, n in enumerate(nodes) if n.get("name", "").split("_")[0] in ("Bon", "BON", "mouth", "Bone")
            and "_end" not in n["name"]]
    for anim in gltf["animations"][:2]:
        print("clip", anim["name"])
        for ch in anim["channels"]:
            if ch["target"]["node"] in face:
                s = anim["samplers"][ch["sampler"]]
                out = accessor(gltf, binary, s["output"])
                rng = out.max(0) - out.min(0)
                if rng.max() > 1e-3:
                    print(f"   {nodes[ch['target']['node']]['name']:28s} {ch['target']['path']:11s} keys {len(out):4d} range {np.round(rng, 4).tolist()}")


if __name__ == "__main__":
    main(sys.argv[1])
