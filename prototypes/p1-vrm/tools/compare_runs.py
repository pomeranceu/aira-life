"""Side-by-side before/after images from two test runs (same scenario, same frame numbers).

Usage: python compare_runs.py <before run> <after run> <out.png> <frame prefix> [<frame prefix> ...] [--crop F]
A frame prefix is e.g. f012 (first file in the run starting with it is used).
"""
import os
import sys

from PIL import Image, ImageDraw


def find(run, prefix):
    return next(os.path.join(run, n) for n in sorted(os.listdir(run)) if n.startswith(prefix) and n.endswith(".jpg"))


def tile(path, crop, label):
    im = Image.open(path)
    w, h = im.size
    cw = int(w * crop)
    im = im.crop(((w - cw) // 2, 0, (w + cw) // 2, h))
    im.thumbnail((360, 520))
    ImageDraw.Draw(im).text((4, 4), label, fill=(255, 255, 120))
    return im


def main(argv):
    crop = 0.42
    if "--crop" in argv:
        i = argv.index("--crop")
        crop = float(argv[i + 1])
        argv = argv[:i] + argv[i + 2:]
    before, after, out, *prefixes = argv
    rows = []
    for p in prefixes:
        a = tile(find(before, p), crop, f"PŘED {os.path.basename(find(before, p))[:-6]}")
        b = tile(find(after, p), crop, f"PO {os.path.basename(find(after, p))[:-6]}")
        row = Image.new("RGB", (a.size[0] + b.size[0] + 6, max(a.size[1], b.size[1])), (60, 60, 70))
        row.paste(a, (0, 0))
        row.paste(b, (a.size[0] + 6, 0))
        rows.append(row)
    sheet = Image.new("RGB", (max(r.size[0] for r in rows) * len(rows) + 6 * (len(rows) - 1), rows[0].size[1]), (20, 22, 32))
    x = 0
    for r in rows:
        sheet.paste(r, (x, 0))
        x += r.size[0] + 6
    sheet.save(out)
    print(out)


if __name__ == "__main__":
    main(sys.argv[1:])
