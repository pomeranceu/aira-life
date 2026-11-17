"""Which nodes the clips animate, which morph targets are non-zero per mesh, finger/hair/skirt chains, materials."""
import collections
import sys

import numpy as np

from glb_io import accessor, read_glb


def main(path):
    gltf, binary = read_glb(path)
    nodes = gltf["nodes"]
    skin_joints = set(gltf["skins"][0]["joints"])

    animated = collections.Counter()
    paths = collections.Counter()
    for anim in gltf["animations"]:
        for ch in anim["channels"]:
            animated[ch["target"]["node"]] += 1
            paths[ch["target"]["path"]] += 1
    print("channels by path:", dict(paths))
    groups = collections.Counter()
    for n in animated:
        name = nodes[n]["name"]
        key = name.split("_")[0] if not name.startswith("Bip001") else "Bip001"
        groups[key] += 1
    print("animated node groups:", groups.most_common(40))
    print("animated non-joint nodes:", [nodes[n]["name"] for n in animated if n not in skin_joints])
    print("joints never animated:", sum(1 for j in skin_joints if j not in animated), "of", len(skin_joints))
    # Clip lengths
    for anim in gltf["animations"][:25]:
        t = max(float(accessor(gltf, binary, s["input"]).max()) for s in anim["samplers"])
        print(f"  clip {anim['name']}: {t:.2f}s, channels {len(anim['channels'])}")

    names = [n.get("name", "") for n in nodes]
    print("\nfinger nodes:", [n for n in names if "Finger" in n and not n.endswith("end") and "_end" not in n])
    prefixes = collections.Counter(n.rsplit("_", 1)[0].rstrip("0123456789").rstrip("_") for n in names
                                   if not n.startswith("Bip001") and "_end" not in n)
    print("non-biped name stems:", prefixes.most_common(60))

    print("\nmaterials:")
    for m in gltf["materials"]:
        pbr = m.get("pbrMetallicRoughness", {})
        print(" ", m.get("name"), "alpha", m.get("alphaMode"), m.get("alphaCutoff"), "double", m.get("doubleSided"),
              "base", pbr.get("baseColorTexture", {}).get("index"), "factor", pbr.get("baseColorFactor"),
              "normal", m.get("normalTexture", {}).get("index"), "metal", pbr.get("metallicFactor"),
              "rough", pbr.get("roughnessFactor"), "ext", list(m.get("extensions", {}).keys()))

    print("\nnon-zero morph targets per mesh:")
    for mi, mesh in enumerate(gltf["meshes"]):
        prim = mesh["primitives"][0]
        nz = []
        for ti, target in enumerate(prim.get("targets", [])):
            d = accessor(gltf, binary, target["POSITION"])
            mx = float(np.abs(d).max())
            if mx > 1e-6:
                nz.append(ti)
        has_normals = "NORMAL" in prim["targets"][0] if prim.get("targets") else False
        print(f"  mesh {mi}: {len(nz)} non-zero targets, morph normals={has_normals}, first: {nz[:20]}")


if __name__ == "__main__":
    main(sys.argv[1])
