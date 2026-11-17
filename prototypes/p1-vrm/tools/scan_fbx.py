"""Lists blend shape channels and other named objects inside a binary FBX, without an FBX SDK.

Binary FBX stores object names as "<name>\\x00\\x01<Class>" strings; this scans for those.
"""
import collections
import re
import sys


def main(path):
    data = open(path, "rb").read()
    print("header:", data[:23], "version:", int.from_bytes(data[23:27], "little"))
    names = collections.defaultdict(list)
    for m in re.finditer(rb"([\x20-\x7e]{1,80})\x00\x01(Geometry|Deformer|SubDeformer|Model|AnimationStack|AnimationCurveNode|Material)",
                         data):
        names[m.group(2).decode()].append(m.group(1).decode(errors="replace"))
    for cls, items in names.items():
        print(f"{cls}: {len(items)}")
    shapes = [n for n in names["Geometry"] if n not in ("",)]
    print("geometry names (first 200):", shapes[:200])
    print("subdeformers (first 200):", names["SubDeformer"][:200])
    print("deformers (first 40):", names["Deformer"][:40])
    print("animation stacks:", names["AnimationStack"][:40])
    print("count of b'BlendShapeChannel':", data.count(b"BlendShapeChannel"), "b'Shape':", data.count(b"\x00\x01Geometry"))


if __name__ == "__main__":
    main(sys.argv[1])
