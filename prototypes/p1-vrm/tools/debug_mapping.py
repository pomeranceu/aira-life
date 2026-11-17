"""Debug helper for the FBX -> glTF vertex mapping (UV convention, duplicate control points)."""
import sys

import numpy as np

from fbx_shapes import load_fbx_shapes
from glb_io import accessor, read_glb


def main(glb_path, fbx_path):
    fbx = load_fbx_shapes(fbx_path)
    v = fbx["verts"]
    idx, d = fbx["shapes"]["jawOpen_a"]
    n = np.linalg.norm(d, axis=1)
    print("jawOpen_a moves", (n > 1e-4).sum(), "cps; max", n.max().round(3), "bbox of moved",
          v[idx[n > 1e-4]].min(0).round(2), v[idx[n > 1e-4]].max(0).round(2))
    print("cp index range of moved:", idx.min(), idx.max())

    gltf, binary = read_glb(glb_path)
    prim = gltf["meshes"][1]["primitives"][0]
    pos = accessor(gltf, binary, prim["attributes"]["POSITION"]).astype(np.float64)
    uv = accessor(gltf, binary, prim["attributes"]["TEXCOORD_0"]).astype(np.float64)
    # nearest control point for a few face vertices
    for k in (0, 500, 1500, 3000):
        dist = np.linalg.norm(v - pos[k], axis=1)
        order = np.argsort(dist)[:4]
        print(f"gltf face v{k} pos {pos[k].round(3)} uv {uv[k].round(4)} -> nearest cps {order.tolist()} dist {dist[order].round(4).tolist()}")
        for cp in order[:3]:
            pvs = np.flatnonzero(fbx["cp_of_pv"] == cp)
            print("     cp", cp, "uvs", np.unique(fbx["pv_uv"][pvs].round(4), axis=0).tolist()[:3])
    # how many face control points have duplicates at the same position
    face_cps = np.flatnonzero((v[:, 1] > 139) & (np.abs(v[:, 0]) < 8.3) & (v[:, 2] > -6.1))
    rounded = np.round(v[face_cps], 3)
    _, counts = np.unique(rounded, axis=0, return_counts=True)
    print("face-region cps", len(face_cps), "unique positions", len(counts), "max copies", counts.max())


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
