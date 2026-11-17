"""Are the 178 morph targets facial shapes or baked animation frames? Magnitude, region and weight curves."""
import sys

import numpy as np

from glb_io import accessor, read_glb


def main(path):
    gltf, binary = read_glb(path)
    for mi in (1, 6, 8):
        prim = gltf["meshes"][mi]["primitives"][0]
        base = accessor(gltf, binary, prim["attributes"]["POSITION"])
        print(f"mesh {mi} bbox {base.min(0).round(2)} {base.max(0).round(2)}")
        mags = []
        for ti, t in enumerate(prim["targets"]):
            d = accessor(gltf, binary, t["POSITION"])
            n = np.linalg.norm(d, axis=1)
            moved = n > 0.05 * n.max()
            c = base[moved].mean(0)
            mags.append((ti, float(n.max()), int(moved.sum()), c.round(1), float(n.mean())))
        for row in mags[:12] + mags[80:84] + mags[-6:]:
            print("   target %3d max %.4f moved %6d centroid %s mean %.5f" % row)
        allmax = np.array([m[1] for m in mags])
        print("   max displacement stats: min %.4f median %.4f max %.4f" % (allmax.min(), np.median(allmax), allmax.max()))

    for anim in gltf["animations"]:
        for ch in anim["channels"]:
            if ch["target"]["path"] == "weights" and ch["target"]["node"] == next(
                    i for i, n in enumerate(gltf["nodes"]) if n.get("name") == "EsperZero_Mesh_01"):
                s = anim["samplers"][ch["sampler"]]
                times = accessor(gltf, binary, s["input"]).ravel()
                w = accessor(gltf, binary, s["output"]).reshape(len(times), -1)
                active = [(round(float(times[k]), 2), np.flatnonzero(w[k] > 1e-3).tolist()[:6],
                           np.round(w[k][w[k] > 1e-3][:6], 2).tolist()) for k in range(0, len(times), max(1, len(times) // 8))]
                print(f"clip {anim['name']} weights: {len(times)} keys, interp {s.get('interpolation')}")
                for a in active:
                    print("   ", a)
                nonzero_any = np.flatnonzero(w.max(0) > 1e-3)
                print("    targets ever used:", len(nonzero_any), nonzero_any[:30].tolist())


if __name__ == "__main__":
    main(sys.argv[1])
