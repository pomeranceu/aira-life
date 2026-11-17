"""Finds small separate geometry pieces (buttons) on the shirt front near the tie and measures how far they
stand out in front of the tie's back surface (converted VRM, rest pose)."""
import sys

import numpy as np

from analyze_tie_deep import components
from glb_io import accessor, read_glb


def pieces(indices, n):
    parent = np.arange(n)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b, c in indices.reshape(-1, 3):
        for x, y in ((a, b), (b, c)):
            rx, ry = find(x), find(y)
            if rx != ry:
                parent[rx] = ry
    roots = np.array([find(i) for i in range(n)])
    out = {}
    for i, r in enumerate(roots):
        out.setdefault(r, []).append(i)
    return [np.array(v) for v in out.values()]


def main(path):
    g, b = read_glb(path)
    joints = g["skins"][0]["joints"]
    names = [g["nodes"][j]["name"] for j in joints]
    mi = next(i for i, m in enumerate(g["meshes"]) if m["name"].endswith("mint_4"))
    prim = g["meshes"][mi]["primitives"][0]
    pos = accessor(g, b, prim["attributes"]["POSITION"])
    jj = accessor(g, b, prim["attributes"]["JOINTS_0"]).astype(int)
    ww = accessor(g, b, prim["attributes"]["WEIGHTS_0"])
    idx = accessor(g, b, prim["indices"]).ravel()
    tie_cols = [i for i, n in enumerate(names) if n.startswith("Bn_r_tie")]
    seeds = np.flatnonzero((np.isin(jj, tie_cols) & (ww > 0)).any(1))
    tie = components(idx, len(pos), seeds)
    tie_p = pos[tie]
    print(f"mesh {mi}: tie piece {len(tie)} vertices")
    for comp in pieces(idx, len(pos)):
        p = pos[comp]
        size = (p.max(0) - p.min(0))
        c = p.mean(0)
        if size.max() > 0.03 or abs(c[0]) > 0.03 or not (1.12 < c[1] < 1.38) or np.isin(comp, tie).any():
            continue
        # tie surface right in front of/behind this piece
        near = tie_p[(np.abs(tie_p[:, 0] - c[0]) < 0.012) & (np.abs(tie_p[:, 1] - c[1]) < 0.012)]
        tie_back = near[:, 2].min() if len(near) else None
        tie_front = near[:, 2].max() if len(near) else None
        dom = names[jj[comp[0], ww[comp[0]].argmax()]]
        print(f"  piece {len(comp):3d} v  centre {c.round(4)} size {np.round(size * 1000, 1)} mm  z {p[:, 2].min():.4f}..{p[:, 2].max():.4f}"
              f"  bone {dom}  tie back/front z {tie_back and round(float(tie_back), 4)}/{tie_front and round(float(tie_front), 4)}"
              f"  first vertex {comp.min()}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\AI\AIRA-Next-data\models\esper-zero\esper-zero.vrm")
