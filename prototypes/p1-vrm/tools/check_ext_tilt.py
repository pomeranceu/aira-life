"""Pelvis tilt (deg from bind orientation) over time for each source clip, in the new frame, plus which nodes Ext clips animate."""
import sys

import numpy as np

import convert_to_vrm as cv


def main(path):
    src = cv.Source(path)
    a_rest, t_rest, new_parent, human, _ = cv.build_rest(src)
    pelvis = src.joint("Bip001-Pelvis")
    chain = []
    n = pelvis
    while n is not None:
        chain.append(n)
        n = src.parent.get(n)
    for anim in src.gltf["animations"][:6] + [a for a in src.gltf["animations"] if "Think" in a["name"]]:
        chans = {}
        for ch in anim["channels"]:
            chans.setdefault(ch["target"]["node"], {})[ch["target"]["path"]] = anim["samplers"][ch["sampler"]]
        dur = max(float(cv.accessor(src.gltf, src.bin, s["input"]).max()) for c in chans.values() for s in c.values())
        out = []
        for t in np.linspace(0, dur, 4):
            w = np.eye(4)
            for node_index in reversed(chain):
                node = src.nodes[node_index]
                rest = cv.local_matrix(node)
                c = chans.get(node_index, {})
                m = rest
                if c:
                    tt = np.array([t])
                    tr = cv.sample_channel(src, c["translation"], tt, "translation")[0] if "translation" in c else rest[:3, 3]
                    rot = cv.quat_to_mats(cv.sample_channel(src, c["rotation"], tt, "rotation"))[0] if "rotation" in c else cv.orthonormal(rest)[:3, :3]
                    sc = cv.sample_channel(src, c["scale"], tt, "scale")[0] if "scale" in c else np.linalg.norm(rest[:3, :3], axis=0)
                    m = np.eye(4)
                    m[:3, :3] = rot * sc
                    m[:3, 3] = tr
                w = w @ m
            nmat = cv.orthonormal(src.k_frame @ w @ src.ibm[pelvis] @ cv.S_CM @ a_rest[pelvis])
            ang = np.degrees(np.arccos(np.clip((np.trace(nmat[:3, :3].T @ a_rest[pelvis][:3, :3]) - 1) / 2, -1, 1)))
            out.append(f"t={t:.1f}: {ang:5.1f} deg pos {nmat[:3, 3].round(2)}")
        animated_chain = [src.nodes[c]["name"] for c in chain if c in chans]
        print(anim["name"], "| animated in pelvis chain:", animated_chain)
        print("   ", "; ".join(out))
    ext = next(a for a in src.gltf["animations"] if "Ext_Wave" in a["name"])
    print("Ext_Wave animates:", sorted({src.nodes[c["target"]["node"]]["name"] for c in ext["channels"]}))


if __name__ == "__main__":
    main(sys.argv[1])
