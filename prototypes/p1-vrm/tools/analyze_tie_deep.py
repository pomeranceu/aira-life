"""Deep tie analysis: which vertices form the tie, their weights along its length, rest geometry vs. the
shirt surface, source (GLB, cm) vs. converted VRM (m), and the bone/end-bone directions the spring uses.

Usage: python analyze_tie_deep.py <source.glb> <converted.vrm>
"""
import collections
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices

TIE = ("Bn_r_tie_001", "Bn_r_tie_002", "Bn_r_tie_003", "Bn_r_tie_004", "Bn_r_tie_005")


def components(indices, n, seeds):
    """Connected vertex components (by triangles) that contain any seed vertex."""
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
    roots = {find(s) for s in seeds}
    return np.array([i for i in range(n) if find(i) in roots])


def load(path, scale):
    g, b = read_glb(path)
    joints = g["skins"][0]["joints"]
    names = [g["nodes"][j]["name"] for j in joints]
    mesh = next(m for m in g["meshes"] if "mint_4" in (m.get("name") or "")
                or g["materials"][m["primitives"][0].get("material", 0)]["name"].endswith("mint_4"))
    prim = mesh["primitives"][0]
    pos = accessor(g, b, prim["attributes"]["POSITION"]).astype(np.float64) * scale
    jj = accessor(g, b, prim["attributes"]["JOINTS_0"]).astype(int)
    ww = accessor(g, b, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
    idx = accessor(g, b, prim["indices"]).ravel()
    return g, b, joints, names, pos, jj, ww, idx


def main(src_path, vrm_path):
    for label, path, scale in (("SOURCE glb (cm->m)", src_path, 0.01), ("CONVERTED vrm", vrm_path, 1.0)):
        g, b, joints, names, pos, jj, ww, idx = load(path, scale)
        base = [n.rsplit("_", 1)[0] if n[-1].isdigit() and n.count("_") > 2 else n for n in names]
        tie_cols = [i for i, n in enumerate(names) if any(n.startswith(t) for t in TIE)]
        seeds = np.flatnonzero((np.isin(jj, tie_cols) & (ww > 0)).any(1))
        comp = components(idx, len(pos), seeds)
        print(f"\n== {label}: tie-weighted vertices {len(seeds)}, connected tie geometry {len(comp)} vertices")
        p = pos[comp]
        print("   bbox", p.min(0).round(3), p.max(0).round(3))
        # Weights along the tie's length (bins over height).
        ys = np.linspace(p[:, 1].max(), p[:, 1].min(), 9)
        for y0, y1 in zip(ys[:-1], ys[1:]):
            sel = comp[(pos[comp, 1] <= y0) & (pos[comp, 1] > y1 - 1e-6)]
            if not len(sel):
                continue
            influence = collections.Counter()
            for v in sel:
                for k in range(4):
                    if ww[v, k] > 0:
                        influence[names[jj[v, k]].split("_0")[0] if "tie" not in names[jj[v, k]] else names[jj[v, k]][:12]] += ww[v, k]
            tot = sum(influence.values())
            top = ", ".join(f"{k} {100 * w / tot:.0f}%" for k, w in influence.most_common(4))
            zs = pos[sel, 2]
            unweighted = int((ww[sel].sum(1) < 1e-6).sum())
            print(f"   y {y1:.3f}-{y0:.3f}: {len(sel):4d} v, z {zs.min():.3f}..{zs.max():.3f}  zero-weight {unweighted}  | {top}")
        if label.startswith("CONVERTED"):
            world, parent = world_matrices(g)
            print("   bone chain (world pos, direction to child):")
            node_names = [n["name"] for n in g["nodes"]]
            chain = [node_names.index(n) for n in ("Bn_r_tie_001", "Bn_r_tie_002", "Bn_r_tie_003", "Bn_r_tie_004",
                                                    "Bn_r_tie_005", "Bn_r_tie_005_end")]
            for a, c in zip(chain, chain[1:] + [None]):
                pa = world[a][:3, 3]
                d = "" if c is None else str(np.round((world[c][:3, 3] - pa) / np.linalg.norm(world[c][:3, 3] - pa), 2))
                print(f"     {node_names[a]:20s} {pa.round(3)} -> {d}")
            # The tie geometry hanging below the last real bone.
            last = world[chain[4]][:3, 3]
            below = p[p[:, 1] < last[1] - 0.005]
            if len(below):
                print(f"   geometry below Bn_r_tie_005 (y<{last[1]:.3f}): {len(below)} v, extends to y {below[:, 1].min():.3f},"
                      f" z {below[:, 2].min():.3f}..{below[:, 2].max():.3f}; direction from 005 to lowest point "
                      f"{np.round((below[below[:, 1].argmin()] - last) / np.linalg.norm(below[below[:, 1].argmin()] - last), 2)}")
            # Shirt surface right behind the tie (non-tie vertices, |x|<1.5 cm), per height.
            mask = np.ones(len(pos), bool)
            mask[comp] = False
            print("   gap tie(back face) -> body surface behind it:")
            for y in np.arange(round(p[:, 1].max(), 2), p[:, 1].min(), -0.02):
                t = p[np.abs(p[:, 1] - y) < 0.01]
                s = pos[mask & (np.abs(pos[:, 0]) < 0.015) & (np.abs(pos[:, 1] - y) < 0.01)]
                if len(t) and len(s):
                    front = s[:, 2].max()
                    print(f"     y {y:.2f}: tie z {t[:, 2].min():.3f}..{t[:, 2].max():.3f}, body front z {front:.3f}, gap {(t[:, 2].min() - front) * 1000:.0f} mm")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
