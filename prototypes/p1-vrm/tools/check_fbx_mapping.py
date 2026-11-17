"""Checks that FBX blend shapes can be mapped onto every glTF mesh vertex (prints match statistics)."""
import sys

import numpy as np

from fbx_shapes import build_index, dense_delta, load_fbx_shapes, map_vertices
from glb_io import accessor, read_glb


def main(glb_path, fbx_path):
    fbx = load_fbx_shapes(fbx_path)
    v = fbx["verts"]
    print("FBX", fbx["version"], fbx["name"], "control points", len(v), "bbox", v.min(0).round(2), v.max(0).round(2))
    print("shapes:", len(fbx["shapes"]))
    gltf, binary = read_glb(glb_path)
    table, by_pos, amb = build_index(fbx)
    print("index keys", len(table), "ambiguous pos+uv keys", amb)
    for mi, mesh in enumerate(gltf["meshes"]):
        prim = mesh["primitives"][0]
        pos = accessor(gltf, binary, prim["attributes"]["POSITION"]).astype(np.float64)
        uv = accessor(gltf, binary, prim["attributes"]["TEXCOORD_0"]).astype(np.float64)
        cps, stats = map_vertices(pos, uv, table, by_pos)
        used = []
        for name, shape in fbx["shapes"].items():
            d = dense_delta(shape, len(v))[cps[cps >= 0]]
            if d.size and np.abs(d).max() > 1e-4:
                used.append(name)
        print(f"mesh {mi} verts {len(pos)} bbox {pos.min(0).round(1)}..{pos.max(0).round(1)} match {dict(stats)}"
              f" shapes moving it: {len(used)} {used[:8]}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
