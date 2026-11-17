"""Finds the frame K that maps the source's animated world space to the new rest space.

Candidates: from the root joint, from the mesh node, and from aligning the pelvis in the first frame of
Original_Idle. Reports how far torso/head joints land from their bind pose for each candidate.
"""
import sys

import numpy as np

import convert_to_vrm as cv
from glb_io import world_matrices


def main(path):
    src = cv.Source(path)
    a_rest, t_rest, new_parent, human, _ = cv.build_rest(src)
    anim = next(a for a in src.gltf["animations"] if a["name"].endswith("Original_Idle"))
    # Evaluate old world at t=0 via bake helpers: reuse world computation with a one-frame clip.
    channels = {}
    for ch in anim["channels"]:
        if ch["target"]["path"] in ("translation", "rotation", "scale"):
            channels.setdefault(ch["target"]["node"], {})[ch["target"]["path"]] = anim["samplers"][ch["sampler"]]
    times = np.array([0.0])
    cache = {}

    def world(n):
        if n in cache:
            return cache[n]
        node = src.nodes[n]
        rest = cv.local_matrix(node)
        ch = channels.get(n, {})
        t = cv.sample_channel(src, ch["translation"], times, "translation")[0] if "translation" in ch else rest[:3, 3]
        r = cv.quat_to_mats(cv.sample_channel(src, ch["rotation"], times, "rotation"))[0] if "rotation" in ch else cv.orthonormal(rest)[:3, :3]
        s = cv.sample_channel(src, ch["scale"], times, "scale")[0] if "scale" in ch else np.linalg.norm(rest[:3, :3], axis=0)
        m = np.eye(4)
        m[:3, :3] = r * s
        m[:3, 3] = t
        p = src.parent.get(n)
        cache[n] = m if p is None else world(p) @ m
        return cache[n]

    def x(j):
        return world(j) @ src.ibm[j] @ cv.S_CM @ a_rest[j]

    rest_world, _ = world_matrices(src.gltf)
    root = src.joints[0]
    mesh_node = next(i for i, n in enumerate(src.nodes) if "mesh" in n)
    pelvis = src.joint("Bip001-Pelvis")
    cands = {
        "root joint": cv.S_M @ np.linalg.inv(rest_world[root] @ src.ibm[root]),
        "mesh node": cv.S_M @ np.linalg.inv(rest_world[mesh_node]),
        "pelvis align": a_rest[pelvis] @ np.linalg.inv(x(pelvis)),
    }
    for name, k in cands.items():
        print(f"== {name}: scale {np.linalg.norm(k[:3, :3], axis=0).round(5)}")
        for bone in ("Bip001-Pelvis", "Bip001-Spine1", "Bip001-Head", "Bip001-L-Foot", "Bip001-L-Hand"):
            j = src.joint(bone)
            n = cv.orthonormal(k @ x(j))
            a = a_rest[j]
            dpos = np.linalg.norm(n[:3, 3] - a[:3, 3])
            dang = np.degrees(np.arccos(np.clip((np.trace(n[:3, :3].T @ a[:3, :3]) - 1) / 2, -1, 1)))
            print(f"   {bone:16s} pos err {dpos:.3f} m  rot err {dang:6.1f} deg  world pos {n[:3, 3].round(3)}")


if __name__ == "__main__":
    main(sys.argv[1])
