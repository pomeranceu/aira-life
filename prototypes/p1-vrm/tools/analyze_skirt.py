"""Skirt analysis on the converted VRM: chains and their rest positions, which geometry each chain skins,
whether skirt vertices are also weighted to leg bones, the real thigh radius along the leg, and how far
each skirt joint sits from the thigh surface at rest.
"""
import collections
import re
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices


def seg_dist(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - (a + np.outer(t, ab) if p.ndim > 1 else a + t * ab), axis=-1)


def main(path):
    g, b = read_glb(path)
    nodes = g["nodes"]
    names = [n["name"] for n in nodes]
    world, parent = world_matrices(g)
    joints = g["skins"][0]["joints"]
    jname = [names[j] for j in joints]
    pos_of = lambda n: world[names.index(n)][:3, 3]
    skirt_re = re.compile(r"^Bn_[lmr]_(qun|peplum)")
    skirt_cols = [i for i, n in enumerate(jname) if skirt_re.match(n)]
    leg_cols = [i for i, n in enumerate(jname) if re.search(r"Thigh|Calf|legMuscle|LegMuscle|legRing|knee", n)]

    springs = g["extensions"]["VRMC_springBone"]["springs"]
    sk = [s for s in springs if skirt_re.match(s["name"])]
    print(f"skirt spring chains: {len(sk)}")
    for s in sk:
        js = [names[x["node"]] for x in s["joints"]]
        p0, p1 = pos_of(js[0]), pos_of(js[-1])
        print(f"  {s['name']:18s} {len(js)} joints  root {p0.round(3)} tip {p1.round(3)}  groups {s['colliderGroups']}"
              f"  stiff {s['joints'][0]['stiffness']} grav {s['joints'][0]['gravityPower']} hit {s['joints'][0]['hitRadius']}")

    # Mesh: skirt vertices and their weights.
    for mi, mesh in enumerate(g["meshes"]):
        prim = mesh["primitives"][0]
        jj = accessor(g, b, prim["attributes"]["JOINTS_0"]).astype(int)
        ww = accessor(g, b, prim["attributes"]["WEIGHTS_0"])
        pos = accessor(g, b, prim["attributes"]["POSITION"])
        on_skirt = (np.isin(jj, skirt_cols) & (ww > 0.05)).any(1)
        if not on_skirt.any():
            continue
        mixed = on_skirt & (np.isin(jj, leg_cols) & (ww > 0.05)).any(1)
        print(f"mesh {mi} {mesh['name']}: {on_skirt.sum()} skirt vertices, {mixed.sum()} of them also weighted to leg bones;"
              f" bbox {pos[on_skirt].min(0).round(3)} .. {pos[on_skirt].max(0).round(3)}")
        hem = pos[on_skirt][:, 1].min()
        print(f"   skirt hem lowest y {hem:.3f}")
        # Thigh radius from leg vertices (weighted mostly to thigh/calf, not skirt) around the left thigh axis.
        legs = (np.isin(jj, leg_cols) & (ww > 0.5)).any(1) & ~on_skirt
        a, c = pos_of("Bip001-L-Thigh"), pos_of("Bip001-L-Calf")
        lp = pos[legs & (pos[:, 0] > 0)]
        if len(lp):
            ab = c - a
            t = np.clip(((lp - a) @ ab) / (ab @ ab), 0, 1)
            d = np.linalg.norm(lp - (a + np.outer(t, ab)), axis=1)
            for t0 in (0.1, 0.25, 0.4, 0.55, 0.7, 0.85):
                sel = np.abs(t - t0) < 0.06
                if sel.any():
                    print(f"   left thigh at {t0:.2f} of hip->knee: radius median {np.median(d[sel]) * 1000:.0f} mm,"
                          f" max {d[sel].max() * 1000:.0f} mm")

    a_l, c_l = pos_of("Bip001-L-Thigh"), pos_of("Bip001-L-Calf")
    a_r, c_r = pos_of("Bip001-R-Thigh"), pos_of("Bip001-R-Calf")
    print("skirt joints closest to a thigh axis at rest (mm from axis):")
    rows = []
    for i in skirt_cols:
        p = world[joints[i]][:3, 3]
        rows.append((min(seg_dist(p, a_l, c_l), seg_dist(p, a_r, c_r)) * 1000, jname[i], p))
    for d, n, p in sorted(rows)[:12]:
        print(f"   {n:24s} {d:5.0f} mm  y {p[1]:.3f}")
    cols = g["extensions"]["VRMC_springBone"]["colliders"]
    for c in cols:
        if "capsule" in c["shape"]:
            print("leg collider", names[c["node"]], c["shape"]["capsule"]["radius"])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\AI\AIRA-Next-data\models\esper-zero\esper-zero.vrm")
