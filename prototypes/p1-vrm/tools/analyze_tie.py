"""Tie bones in the converted VRM: chains, rest positions, which mesh they skin, and the chest surface in front of them."""
import sys

import numpy as np

from glb_io import accessor, read_glb, world_matrices


def main(path):
    g, b = read_glb(path)
    nodes = g["nodes"]
    world, parent = world_matrices(g)
    joints = g["skins"][0]["joints"]
    tie = [j for j in joints if "tie" in nodes[j]["name"].lower() or "Tie" in nodes[j]["name"]]
    for j in tie:
        p = world[j][:3, 3]
        print(f"{nodes[j]['name']:24s} parent {nodes[parent[j]]['name']:22s} pos {p.round(3)}")
    springs = g["extensions"]["VRMC_springBone"]["springs"]
    for s in springs:
        if "tie" in s["name"].lower():
            print("spring", s["name"], [nodes[x["node"]]["name"] for x in s["joints"]], s["joints"][0])
    # Which meshes do the tie bones skin, and how many vertices.
    tie_idx = {joints.index(j) for j in tie}
    for mi, mesh in enumerate(g["meshes"]):
        prim = mesh["primitives"][0]
        jj = accessor(g, b, prim["attributes"]["JOINTS_0"])
        ww = accessor(g, b, prim["attributes"]["WEIGHTS_0"])
        mask = np.zeros(len(jj), bool)
        for k in tie_idx:
            mask |= ((jj == k) & (ww > 0.3)).any(1)
        if mask.any():
            pos = accessor(g, b, prim["attributes"]["POSITION"])
            print(f"mesh {mi} {mesh['name']}: {mask.sum()} tie vertices, bbox {pos[mask].min(0).round(3)} .. {pos[mask].max(0).round(3)}")
    # Chest surface: front-most z of non-tie body vertices near x=0 at several heights.
    for mi in (6, 7):
        prim = g["meshes"][mi]["primitives"][0]
        pos = accessor(g, b, prim["attributes"]["POSITION"])
        jj = accessor(g, b, prim["attributes"]["JOINTS_0"])
        ww = accessor(g, b, prim["attributes"]["WEIGHTS_0"])
        tie_mask = np.zeros(len(jj), bool)
        for k in tie_idx:
            tie_mask |= ((jj == k) & (ww > 0.05)).any(1)
        for y in np.arange(1.00, 1.36, 0.04):
            sel = (~tie_mask) & (np.abs(pos[:, 0]) < 0.03) & (np.abs(pos[:, 1] - y) < 0.02)
            if sel.any():
                print(f"mesh {mi} y={y:.2f}: front z {pos[sel, 2].max():.3f}  (n={sel.sum()})")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else r"D:\AI\AIRA-Next-data\models\esper-zero\esper-zero.vrm")
