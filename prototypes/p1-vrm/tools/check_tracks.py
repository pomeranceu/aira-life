"""Lists baked tracks in the converted VRM that are constant, or that sit on joints far from their parent."""
import sys

import numpy as np

from glb_io import accessor, read_glb


def main(path, clip_name):
    g, b = read_glb(path)
    nodes = g["nodes"]
    anim = next(a for a in g["animations"] if a["name"] == clip_name)
    const, moving, far = 0, 0, []
    for ch in anim["channels"]:
        n = nodes[ch["target"]["node"]]
        out = accessor(g, b, anim["samplers"][ch["sampler"]]["output"])
        rest = np.array(n.get("rotation" if ch["target"]["path"] == "rotation" else "translation"))
        span = np.ptp(out, axis=0).max()
        if span < 1e-4:
            const += 1
            if np.abs(out[0] - rest).max() > 1e-3 and np.abs(out[0] + rest).max() > 1e-3:
                print("  constant but != rest:", n["name"], ch["target"]["path"], out[0].round(3), rest.round(3))
        else:
            moving += 1
        if np.linalg.norm(n.get("translation", [0, 0, 0])) > 0.3 and ch["target"]["path"] == "rotation":
            far.append((n["name"], round(float(np.linalg.norm(n["translation"])), 2), round(float(span), 4)))
    print(f"{clip_name}: constant {const}, moving {moving}")
    print("rotation tracks on joints far from parent (name, offset m, span):", far)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
