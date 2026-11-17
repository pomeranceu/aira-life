"""Builds contact sheets from a live test run: one row per clip, frames left to right in time.

Usage: python contact_sheet.py <run dir> [rows per sheet] [crop]
crop = fraction of the width kept around the centre (the character), default 0.42
"""
import collections
import os
import re
import sys

from PIL import Image, ImageDraw


def film(run, crop, columns=10, per_sheet=40):
    """Film strip runs (files f000-<state>-x.jpg): grid in time order, labelled with frame and state."""
    frames = sorted(n for n in os.listdir(run) if re.match(r"f\d{3}-.*\.jpg$", n))
    out = []
    for s in range(0, len(frames), per_sheet):
        tiles = []
        for name in frames[s:s + per_sheet]:
            im = Image.open(os.path.join(run, name))
            w, h = im.size
            cw = int(w * crop)
            im = im.crop(((w - cw) // 2, 0, (w + cw) // 2, h))
            im.thumbnail((200, 340))
            ImageDraw.Draw(im).text((3, 3), name[:-6], fill=(255, 255, 120))
            tiles.append(im)
        tw, th = tiles[0].size
        rows = (len(tiles) + columns - 1) // columns
        sheet = Image.new("RGB", (tw * columns, th * rows), (20, 22, 32))
        for i, t in enumerate(tiles):
            sheet.paste(t, ((i % columns) * tw, (i // columns) * th))
        path = os.path.join(run, f"film-{s // per_sheet:02d}.png")
        sheet.save(path)
        out.append(path)
    print("\n".join(out))


def main(run, rows_per_sheet=6, crop=0.42):
    if any(re.match(r"f\d{3}-", n) for n in os.listdir(run)):
        film(run, crop)
        return
    groups = collections.OrderedDict()
    for name in sorted(os.listdir(run)):
        m = re.match(r"(.+)-([^-]+)\.jpg$", name)
        if m:
            groups.setdefault(m.group(1), []).append(os.path.join(run, name))
    keys = list(groups)
    out = []
    for s in range(0, len(keys), rows_per_sheet):
        rows = []
        for key in keys[s:s + rows_per_sheet]:
            frames = []
            for path in groups[key]:
                im = Image.open(path)
                w, h = im.size
                cw = int(w * crop)
                im = im.crop(((w - cw) // 2, 0, (w + cw) // 2, h))
                im.thumbnail((260, 440))
                frames.append(im)
            fw, fh = frames[0].size
            row = Image.new("RGB", (fw * len(frames), fh + 18), (20, 22, 32))
            for i, f in enumerate(frames):
                row.paste(f, (i * fw, 18))
            ImageDraw.Draw(row).text((4, 2), key, fill=(230, 230, 240))
            rows.append(row)
        width = max(r.size[0] for r in rows)
        sheet = Image.new("RGB", (width, sum(r.size[1] for r in rows)), (20, 22, 32))
        y = 0
        for r in rows:
            sheet.paste(r, (0, y))
            y += r.size[1]
        path = os.path.join(run, f"sheet-{s // rows_per_sheet:02d}.png")
        sheet.save(path)
        out.append(path)
    print("\n".join(out))


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 6, float(sys.argv[3]) if len(sys.argv) > 3 else 0.42)
    # Usage: contact_sheet.py <run dir> [rows per sheet] [crop fraction]
