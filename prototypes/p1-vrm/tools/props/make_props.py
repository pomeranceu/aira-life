"""Builds props/props.glb: the things she holds (src/props.js). Run tools/props/build.ps1, it draws the atlas first.

blender --background --factory-startup --python make_props.py -- <atlas.png> <out.glb> [out.blend]

All coordinates are those of props.js (metres, +Y up, +Z away from her). Every object is called <kind>-<part>.
Textures: atlas.html for everything printed, the grain of leather, cloth and wood is computed here.
"""
import math
import random
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

ATLAS_PNG, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
BLEND = (sys.argv[sys.argv.index('--') + 1:] + [None])[2]
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
TAU = 2 * math.pi
ATLAS = {'write': (0, 0, 700, 963), 'sketch': (4, 968, 692, 692), 'left': (700, 0, 670, 963), 'right': (1370, 0, 670, 963),
         'screen': (701, 965, 898, 561), 'canopy': (1601, 966, 446, 1080), 'keys': (700, 1531, 900, 350), 'cat': (701, 1885, 158, 158),
         'star': (863, 1885, 158, 158), 'aira': (1025, 1885, 158, 158), 'label': (1191, 1885, 398, 162), 'edges': (4, 1670, 330, 370)}


def atlas(name, u, v):
    """u to the right, v up, both 0-1 in the picture `name`."""
    x, y, w, h = ATLAS[name]
    return (x + u * w) / 2048, 1 - (y + (1 - v) * h) / 2048


# ---------- materials ----------
def image(name, rgb):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h)
    img.pixels.foreach_set(np.dstack([np.clip(rgb, 0, 1), np.ones((h, w))]).astype(np.float32).ravel())
    img.pack()
    return img


def normals(height, strength):
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.dstack([-dx, -dy, np.ones_like(dx)])
    return n / np.linalg.norm(n, axis=2, keepdims=True) * 0.5 + 0.5


rng = np.random.default_rng(3)
N = 256
yy, xx = np.mgrid[0:N, 0:N] / N


def cells(count):
    p = rng.random((count, 2))
    a, b = np.full((N, N), 9.0), np.full((N, N), 9.0)
    for px, py in p:
        dx, dy = np.abs(xx - px), np.abs(yy - py)
        d = np.hypot(np.minimum(dx, 1 - dx), np.minimum(dy, 1 - dy))
        b = np.where(d < a, a, np.minimum(b, d))
        a = np.minimum(a, d)
    return np.minimum(1, (b - a) * math.sqrt(count) * 2.2)


leather = image('leather', normals(cells(420), 1.1))
weave = image('weave', normals(np.maximum(np.abs(np.sin(TAU * 16 * xx)) * (np.sin(TAU * 16 * xx) * np.sin(TAU * 16 * yy) > 0), np.abs(np.sin(TAU * 16 * yy)) * (np.sin(TAU * 16 * xx) * np.sin(TAU * 16 * yy) <= 0)), 1.0))
bend = 0.05 * np.sin(TAU * yy) + 0.02 * np.sin(TAU * 3 * yy + 1)
grain = 0.5 + 0.5 * np.sin(TAU * (7 * (xx + bend) + 1.2 * np.sin(TAU * 2 * (xx + bend))))
fibre = np.repeat(rng.random((N // 16, N)), 16, 0)
wood_rgb = np.array([0.30, 0.155, 0.08]) + (0.55 * grain + 0.45 * fibre)[..., None] * np.array([0.27, 0.17, 0.10])
wood = image('wood', wood_rgb)
printed = bpy.data.images.load(ATLAS_PNG)
printed.pack()
M = {}


def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def mat(name, color='#ffffff', metal=0.0, rough=0.5, tex=None, bump=None, depth=1.0, glow=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    base = (*srgb(color), 1)
    lit = (*(c * 0.3 for c in base[:3]), 1) if glow else base  # what shines by itself needs little light
    p.inputs['Base Color'].default_value = lit
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if tex:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = tex
        nt.links.new(t.outputs['Color'], p.inputs['Emission Color' if glow else 'Base Color'])
    if bump:
        bump.colorspace_settings.name = 'Non-Color'
        t, nm = nt.nodes.new('ShaderNodeTexImage'), nt.nodes.new('ShaderNodeNormalMap')
        t.image = bump
        nm.inputs['Strength'].default_value = depth
        nt.links.new(t.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], p.inputs['Normal'])
    if glow:
        if not tex:
            p.inputs['Emission Color'].default_value = base
        p.inputs['Emission Strength'].default_value = glow
    if alpha < 1:
        p.inputs['Alpha'].default_value = alpha
        m.surface_render_method = 'BLENDED'
    m.use_backface_culling = False
    M[name] = m


mat('print', rough=0.85, tex=printed)
mat('sticker', rough=0.35, tex=printed)
mat('screen', '#000000', rough=0.2, tex=printed, glow=0.95)
mat('canopy', rough=0.62, tex=printed)
mat('paper', '#fbf5e6', rough=0.9)
mat('kraft', '#b98d5e', rough=0.9, bump=weave, depth=0.3)
mat('rose', '#d9587a', rough=0.55, bump=leather, depth=0.8)
mat('rosedark', '#a93a5a', rough=0.6)
mat('indigo', '#4a5cb8', rough=0.7, bump=weave)
mat('navy', '#34429a', rough=0.72, bump=weave)
mat('ribbon', '#d9486c', rough=0.5)
mat('gold', '#f3c566', metal=0.55, rough=0.3)
mat('chrome', '#e4e7ee', metal=1, rough=0.16)
mat('steel', '#a9adb8', metal=1, rough=0.32)
mat('alu', '#c3cad9', metal=0.75, rough=0.38)
mat('aludark', '#8f97aa', metal=0.8, rough=0.4)
mat('black', '#20222b', rough=0.45)
mat('glossy', '#14151c', rough=0.12)
mat('rubber', '#2b2d37', rough=0.85)
mat('key', '#2b2e3a', rough=0.55, tex=printed)
mat('pink', '#ff8fb3', rough=0.3)
mat('pearl', '#f6f4fa', rough=0.25)
mat('cushion', '#3c3a48', rough=0.6, bump=leather)
mat('yellow', '#f2b83c', rough=0.28)
mat('lead', '#3a3a42', rough=0.4, metal=0.3)
mat('pencilwood', '#e6bf8c', rough=0.8)
mat('eraser', '#f08fa6', rough=0.9)
mat('wood', rough=0.38, tex=wood)
mat('cabinet', '#2b2e3c', rough=0.5)
mat('baffle', '#3a3e52', rough=0.6)
mat('cone', '#4a4f63', rough=0.75, bump=weave, depth=0.5)
mat('glow', '#ff6f9d', rough=0.3, glow=0.9)
mat('glass', '#d8f0ff', rough=0.02, alpha=0.16)


# ---------- shapes: each adds (points, faces, uv per corner or None, material) to a part ----------
class Part:
    def __init__(self, name, at=(0, 0, 0), sharp=32, parent=None):
        self.name, self.at, self.sharp, self.parent = name, at, sharp, parent
        self.pieces = []
        self.move = None  # applied to what is added from now on

    def add(self, pts, faces, material, uv=None, closed=True):
        pts = np.asarray(pts, float)
        if self.move:
            pts = self.move(pts)
        self.pieces.append((pts, faces, uv, material, closed))

    def skin(self, rings, material, around=True, caps=True, uv=None):
        """Rings of the same number of points joined to a surface; uv(ring, k) for the corner k of n (k = n closes it)."""
        n = len(rings[0])
        pts = [p for r in rings for p in r]
        faces, uvs = [], []
        for j in range(len(rings) - 1):
            for i in range(n if around else n - 1):
                k = (i + 1) % n
                faces.append((j * n + i, j * n + k, (j + 1) * n + k, (j + 1) * n + i))
                if uv:
                    uvs += [uv(j, i), uv(j, i + 1), uv(j + 1, i + 1), uv(j + 1, i)]
        if caps and around:
            for j in (0, len(rings) - 1):
                faces.append(tuple(j * n + i for i in range(n)))
                if uv:
                    uvs += [uv(j, i) for i in range(n)]
        self.add(pts, faces, material, uvs or None, caps and around)

    def slab(self, w, d, y0, y1, r, bevel, material, x=0, z=0, seg=6, shape=None):
        """A plate lying down with round corners and rounded edges."""
        layers = [(bevel * (1 - math.sin(a)), y0 + bevel * (1 - math.cos(a))) for a in np.linspace(0, math.pi / 2, 4)]
        layers += [(i, y0 + y1 - y) for i, y in reversed(layers)]
        ring = shape or (lambda inset: rounded(w - 2 * inset, d - 2 * inset, max(r - inset, 1e-5), seg))
        self.skin([[(x + a, y, z + b) for a, b in ring(i)] for i, y in layers], material)

    def box(self, w, h, d, bevel, material, x=0, y=0, z=0, r=None):
        """Standing on y, its face to +Z with round corners `r`."""
        layers = [(bevel * (1 - math.sin(a)), bevel * (1 - math.cos(a))) for a in np.linspace(0, math.pi / 2, 4)]
        layers += [(i, d - q) for i, q in reversed(layers)]
        self.skin([[(x + a, y + h / 2 + b, z - d / 2 + q) for a, b in rounded(w - 2 * i, h - 2 * i, max((r or bevel) - i, 1e-5), 6)] for i, q in layers], material)

    def lathe(self, profile, material, axis='y', at=(0, 0, 0), seg=32, flute=None, scale=0.05):
        """Turned around an axis; profile = (radius, height) from one end to the other. flute(angle, j) changes the radius."""
        rings = []
        for j, (r, h) in enumerate(profile):
            ring = []
            for i in range(seg):
                a = TAU * i / seg
                q = max(r, 1e-5) * (flute(a, j) if flute else 1)
                c, s = q * math.cos(a), q * math.sin(a)
                p = {'y': (c, h, s), 'z': (c, s, h), 'x': (h, c, s)}[axis]
                ring.append(tuple(p[k] + at[k] for k in range(3)))
            rings.append(ring)
        big = max(r for r, _ in profile)
        self.skin(rings, material, uv=lambda j, i: (round(TAU * big / scale + 0.5) * i / seg, profile[j][1] / scale))

    def ring(self, R, r, material, axis='y', at=(0, 0, 0), seg=40, sides=10, squash=1.0):
        """A torus."""
        faces, pts, uvs = [], [], []
        for i in range(seg):
            a = TAU * i / seg
            for k in range(sides):
                b = TAU * k / sides
                q, h = R + r * math.cos(b), r * squash * math.sin(b)
                c, s = q * math.cos(a), q * math.sin(a)
                p = {'y': (c, h, s), 'z': (c, s, h), 'x': (h, c, s)}[axis]
                pts.append(tuple(p[m] + at[m] for m in range(3)))
                i2, k2 = (i + 1) % seg, (k + 1) % sides
                faces.append((i * sides + k, i2 * sides + k, i2 * sides + k2, i * sides + k2))
                u = lambda ii, kk: (ii / seg * round(TAU * R / 0.02), kk / sides * max(1, round(TAU * r / 0.02)))
                uvs += [u(i, k), u(i + 1, k), u(i + 1, k + 1), u(i, k + 1)]
        self.add(pts, faces, material, uvs)

    def tube(self, path, r, material, seg=10, flat=1.0, wide=(0, 0, 1)):
        """A wire along points; flat < 1 makes it a strap, `wide` is the direction of its width."""
        path = np.asarray(path, float)
        radius = r if callable(r) else (lambda t: r)
        rings = []
        for j, p in enumerate(path):
            t = path[min(j + 1, len(path) - 1)] - path[max(j - 1, 0)]
            t /= np.linalg.norm(t)
            side = np.asarray(wide, float)
            side = side - t * side.dot(t)
            if np.linalg.norm(side) < 1e-3:
                side = np.cross(t, (1, 0, 0.1))
            side /= np.linalg.norm(side)
            up = np.cross(t, side)
            q = radius(j / (len(path) - 1))
            rings.append([tuple(p + side * q * math.cos(TAU * i / seg) + up * q * flat * math.sin(TAU * i / seg)) for i in range(seg)])
        self.skin(rings, material)

    def plate(self, corner, right, up, material, picture, nu=1, nv=1, lift=None, span=(0, 0, 1, 1)):
        """A printed sheet: from its lower left corner along `right` and `up`."""
        corner, right, up = (np.asarray(v, float) for v in (corner, right, up))
        pts, faces, uvs = [], [], []
        at = lambda i, j: atlas(picture, span[0] + (span[2] - span[0]) * i / nu, span[1] + (span[3] - span[1]) * j / nv)
        for j in range(nv + 1):
            for i in range(nu + 1):
                p = corner + right * i / nu + up * j / nv
                pts.append(tuple(p + (np.asarray(lift(i / nu, j / nv)) if lift else 0)))
        for j in range(nv):
            for i in range(nu):
                a = j * (nu + 1) + i
                faces.append((a, a + 1, a + nu + 2, a + nu + 1))
                uvs += [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]
        self.add(pts, faces, material, uvs, closed=False)

    def solid(self, outline, place, depth, material):
        """A flat figure (points x, y) with a thickness; place(x, y, h) puts it into space."""
        self.skin([[place(x * k, y * k, h) for x, y in outline] for k, h in ((1, 0), (1, depth * 0.7), (0.93, depth))], material)

    def text(self, words, size, place, depth, material, font=None):
        c = bpy.data.curves.new('t', 'FONT')
        c.body, c.size, c.align_x, c.align_y, c.extrude, c.resolution_u = words, size, 'CENTER', 'CENTER', depth / 2, 4
        if font:
            c.font = font
        o = bpy.data.objects.new('t', c)
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.update()
        me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        self.add([place(v.co.x, v.co.y, v.co.z + depth / 2) for v in me.vertices], [tuple(p.vertices) for p in me.polygons], material)
        bpy.data.objects.remove(o)

    def build(self):
        import bmesh
        me = bpy.data.meshes.new(self.name)
        slots = list(dict.fromkeys(p[3] for p in self.pieces))
        for s in slots:
            me.materials.append(M[s])
        bm = bmesh.new()
        layer = bm.loops.layers.uv.new('UVMap')
        origin = np.asarray(self.at, float)
        for pts, faces, uv, material, closed in self.pieces:
            vs = [bm.verts.new((p[0], -p[2], p[1])) for p in pts - origin]
            made, k = [], 0
            for f in faces:
                face = bm.faces.new([vs[i] for i in f])
                face.material_index, face.smooth = slots.index(material), True
                for loop, i in zip(face.loops, f):
                    if uv:
                        loop[layer].uv = uv[k]
                        k += 1
                made.append(face)
            if closed:
                bmesh.ops.recalc_face_normals(bm, faces=made)
            if not uv:  # seen from the nearest side, 2 cm to a repeat
                bm.normal_update()
                for face in made:
                    n = [abs(c) for c in face.normal]
                    a, b = [(1, 2), (0, 2), (0, 1)][n.index(max(n))]
                    for loop in face.loops:
                        loop[layer].uv = (loop.vert.co[a] / 0.02, loop.vert.co[b] / 0.02)
        bm.to_mesh(me)
        bm.free()
        me.set_sharp_from_angle(angle=math.radians(self.sharp))
        o = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(o)
        o.location = (origin[0], -origin[2], origin[1])
        if self.parent:
            o.parent = self.parent
            o.location = np.array(o.location) - np.array(self.parent.location)
        return o


def rounded(w, h, r, seg):
    out = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * i / seg)), cy + r * math.sin(math.radians(a0 + 90 * i / seg))) for i in range(seg + 1)]
    return out


def heart(s, n=40):
    return [(s * math.sin(a) ** 3, s * (13 * math.cos(a) - 5 * math.cos(2 * a) - 2 * math.cos(3 * a) - math.cos(4 * a)) / 16) for a in (TAU * i / n for i in range(n))]


def star(s):
    return [(s * (1 if i % 2 == 0 else 0.45) * math.sin(TAU * i / 10), s * (1 if i % 2 == 0 else 0.45) * math.cos(TAU * i / 10)) for i in range(10)]


def below(y, x0=0, z0=0):
    """On an underside: the reader looks up from below, the top away from her."""
    return lambda x, y2, h: (x0 + x, y - h, z0 + y2)


built = {}


def frame_line(part, w, d, y, r, material, wire=0.0007, x=0, z=0):
    pts = [(x + a, y, z + b) for a, b in rounded(w, d, r, 6)]
    part.tube(pts + pts[:2], wire, material, seg=6)


def spiral(part, width, y, z, count, R=0.0075):
    for i in range(count):
        for k in (-0.0011, 0.0011):
            part.ring(R, 0.00065, 'chrome', axis='x', at=(width * ((i + 0.5) / count - 0.5) + k, y, z), seg=22, sides=6)


# ---------- notepad and pen ----------
p = Part('write-pad')
p.slab(0.138, 0.188, -0.0052, -0.0028, 0.008, 0.0009, 'rose')
for i in range(11):
    p.slab(0.127 + random.uniform(-.0008, .0008), 0.176, -0.0027 + i * 0.0008, -0.0027 + i * 0.0008 + 0.00062, 0.005, 0.0002, 'paper', x=random.uniform(-.0006, .0006), z=-0.003 + random.uniform(-.0006, .0006), seg=3)
curl = lambda u, v: (0, 0.007 * max(0, u - 0.55) ** 2 * max(0, 0.45 - v) / 0.09 * 2, 0)
p.plate((0.0625, 0.0065, -0.089), (-0.125, 0, 0), (0, 0, 0.172), 'print', 'write', 14, 18, curl)
spiral(p, 0.118, 0.001, 0.0895, 17)
frame_line(p, 0.108, 0.160, -0.0053, 0.006, 'gold', x=-0.006, z=-0.004)
frame_line(p, 0.102, 0.154, -0.0053, 0.004, 'gold', 0.0004, x=-0.006, z=-0.004)
p.text('Notes', 0.030, below(-0.0052, -0.006, 0.022), 0.0008, 'gold')
p.solid(heart(0.011), below(-0.0052, -0.006, -0.016), 0.0014, 'gold')
for s in (-1, 1):
    p.solid(star(0.0045), below(-0.0052, s * 0.024 - 0.006, -0.014), 0.001, 'gold')
    p.tube([(s * (0.008 + 0.028 * t) - 0.006, -0.0053, -0.040 + 0.004 * math.sin(t * 7) * (1 - t)) for t in np.linspace(0, 1, 24)], 0.0006, 'gold', seg=6)
strap = [(0.055, y, z) for y, z in ((0.0071, 0.078), (0.0071, 0), (0.0071, -0.09), (0.006, -0.0955), (0.001, -0.0965), (-0.005, -0.0955), (-0.0062, -0.09), (-0.0062, 0), (-0.0062, 0.078))]
p.tube(strap, 0.0032, 'rosedark', seg=8, flat=0.16, wide=(1, 0, 0))
built['write-pad'] = p.build()


def pen(name):
    q = Part(name)
    q.lathe([(0.0003, 0), (0.0006, 0.0008), (0.0008, 0.003), (0.0026, 0.010), (0.0036, 0.016), (0.0038, 0.0165)], 'chrome', seg=24)
    q.lathe([(0.0042 + 0.0004 * (k % 2), 0.0165 + k * 0.0016) for k in range(18)], 'rubber', seg=24)
    q.lathe([(0.0044, 0.0452), (0.0049, 0.0458), (0.0049, 0.0478), (0.0044, 0.0484)], 'gold', seg=24)
    q.lathe([(0.0044, 0.0484), (0.0048, 0.055), (0.0049, 0.09), (0.0046, 0.118)], 'yellow', seg=28)
    q.lathe([(0.0046, 0.118), (0.0051, 0.1185), (0.0051, 0.122), (0.0044, 0.1235), (0.0030, 0.1245)], 'chrome', seg=24)
    q.lathe([(0.0025, 0.124), (0.0025, 0.131), (0.0021, 0.1325), (0.0008, 0.1328)], 'chrome', seg=20)
    q.tube([(0.004, 0.1205, 0), (0.0075, 0.121, 0), (0.0085, 0.118, 0), (0.0080, 0.100, 0), (0.0062, 0.086, 0), (0.0056, 0.083, 0), (0.0066, 0.080, 0)], 0.0019, 'chrome', flat=0.35)
    return q.build()


built['write-pen'] = pen('write-pen')

# ---------- sketchbook and pencil ----------
p = Part('draw-pad')
p.slab(0.184, 0.186, -0.0055, -0.003, 0.007, 0.0009, 'indigo')
for i in range(10):
    p.slab(0.173 + random.uniform(-.001, .001), 0.174, -0.0029 + i * 0.00092, -0.0029 + i * 0.00092 + 0.0007, 0.003, 0.0002, 'paper', x=random.uniform(-.0007, .0007), z=random.uniform(-.0012, 0), seg=3)
p.plate((0.085, 0.0072, -0.085), (-0.17, 0, 0), (0, 0, 0.17), 'print', 'sketch', 8, 8)
spiral(p, 0.164, 0.001, 0.0905, 23)
p.slab(0.104, 0.046, -0.0064, -0.0052, 0.004, 0.0004, 'gold', z=0.030)
p.plate((-0.049, -0.00645, 0.0095), (0.098, 0, 0), (0, 0, 0.041), 'print', 'label')
for a in (-1, 1):
    for b in (-1, 1):  # metal corners
        if b < 0:
            p.skin([[(a * (0.0925 - i), y, b * (0.0935 - j)) for i, j in ((0, 0), (0.022, 0), (0, 0.022))] for y in (-0.0063, -0.0022)], 'gold')
frame_line(p, 0.164, 0.158, -0.0056, 0.005, 'gold', z=-0.008)
p.solid(star(0.012), below(-0.0055, 0, -0.033), 0.0014, 'gold')
p.solid(star(0.006), below(-0.0055, -0.024, -0.042), 0.001, 'gold')
p.solid(star(0.006), below(-0.0055, 0.024, -0.042), 0.001, 'gold')
built['draw-pad'] = p.build()

p = Part('draw-pen', sharp=25)
hexagon = lambda a, j: math.cos(math.pi / 6) / math.cos((a % (TAU / 6)) - math.pi / 6)
p.lathe([(0.0003, 0), (0.0006, 0.001), (0.0015, 0.007)], 'lead', seg=24)
p.lathe([(0.0015, 0.007), (0.0040, 0.020)], 'pencilwood', seg=24)
p.lathe([(0.0040, 0.0185), (0.0044, 0.0215), (0.0044, 0.118)], 'yellow', seg=24, flute=hexagon)
p.lathe([(0.0045, 0.100), (0.00455, 0.1001), (0.00455, 0.103), (0.0045, 0.1031)], 'gold', seg=24, flute=hexagon)
p.lathe([(0.0042 + 0.0004 * (k % 2), 0.118 + 0.0012 * k) for k in range(10)], 'gold', seg=24)
p.lathe([(0.0039, 0.128), (0.0039, 0.136), (0.0033, 0.138), (0.0015, 0.1388)], 'eraser', seg=24)
built['draw-pen'] = p.build()

# ---------- laptop ----------
p = Part('type-pad')
p.slab(0.264, 0.174, -0.005, 0.0045, 0.012, 0.003, 'alu')
p.slab(0.238, 0.0945, 0.0040, 0.0047, 0.004, 0.0003, 'black', z=0.026)
KW, KD = 0.23 / 14, 0.088 / 6
for r, n in enumerate((14, 14, 14, 13, 12, 0)):
    spots = [((i + 0.5) / n, 0.23 / n) for i in range(n)] if n else [(0.045, 0.019), (0.125, 0.015), (0.2, 0.018), (0.48, 0.108), (0.755, 0.018), (0.83, 0.015), (0.94, 0.026)]
    for u, w in spots:
        w, d = w - 0.0022, KD - 0.0022 - (0.003 if r == 0 else 0)
        x, z = 0.115 - 0.23 * u, 0.026 + 0.044 - KD * (r + 0.5)
        start = len(p.pieces)
        p.slab(w, d, 0.0046, 0.0066, 0.0016, 0.0005, 'key', x=x, z=z, seg=2)
        pts, faces, _, m, c = p.pieces[start]
        p.pieces[start] = (pts, faces, [atlas('keys', min(1, max(0, (0.115 - pts[i][0]) / 0.23)), min(1, max(0, (pts[i][2] + 0.018) / 0.088))) for f in faces for i in f], m, c)
p.slab(0.092, 0.050, 0.0044, 0.0049, 0.005, 0.0002, 'aludark', z=-0.052)
p.slab(0.0905, 0.0485, 0.0046, 0.0051, 0.0045, 0.0002, 'alu', z=-0.052)
for s in (-1, 1):
    for i in range(3):
        for j in range(14):
            p.lathe([(0.0008, 0.0044), (0.0008, 0.0047)], 'black', at=(s * (0.1225 + i * 0.0026), 0, -0.012 + j * 0.0058), seg=6)
    for k, w in enumerate((0.009, 0.009, 0.013)):  # sockets
        p.box(w, 0.0034, 0.0016, 0.0006, 'black', r=0.0015)
        pts, f, u, m, c = p.pieces.pop()
        p.pieces.append((np.array([(s * (0.1318 + q[2] * 0.5), q[1] - 0.0022, 0.055 - k * 0.018 + q[0]) for q in pts]), f, u, m, c))
    for b in (-1, 1):
        p.lathe([(0.006, -0.0045), (0.0057, -0.0062), (0.004, -0.0066)], 'rubber', at=(s * 0.112, 0, b * 0.07), seg=20)
for i in range(16):  # air slots underneath
    p.box(0.0022, 0.0006, 0.03, 0.0002, 'black', x=-0.045 + i * 0.006, y=-0.0054, z=0.045)
p.lathe([(0.0034, -0.095), (0.0042, -0.0945), (0.0042, 0.0945), (0.0034, 0.095)], 'aludark', axis='x', at=(0, 0.0035, 0.0845), seg=20)
tilt = math.radians(18)


def lid(pts):
    """Standing on the hinge, the screen to her (-Z), leaning back."""
    y, z = pts[:, 1].copy(), pts[:, 2].copy()
    return np.column_stack([pts[:, 0], y * math.cos(tilt) - z * math.sin(tilt) + 0.003, y * math.sin(tilt) + z * math.cos(tilt) + 0.086])


p.move = lid
p.box(0.264, 0.174, 0.0066, 0.0022, 'alu', y=0.002, r=0.012)
p.box(0.256, 0.166, 0.001, 0.0003, 'glossy', y=0.006, z=-0.0033, r=0.009)
p.plate((0.12, 0.0145, -0.00395), (-0.24, 0, 0), (0, 0.15, 0), 'screen', 'screen')
p.lathe([(0.0014, -0.0040), (0.0011, -0.0037)], 'steel', axis='z', at=(0, 0.1682, 0), seg=14)
back = lambda x0, y0: (lambda x, y, h: (x0 + x, y0 + y, 0.0033 + h))
p.ring(0.0235, 0.0007, 'chrome', axis='z', at=(0, 0.092, 0.0034), seg=56, sides=8)
p.solid(heart(0.0165, 56), back(0, 0.091), 0.0012, 'glow')
frame = [(a, 0.089 + b, 0.0034) for a, b in rounded(0.248, 0.158, 0.008, 6)]
p.tube(frame + frame[:2], 0.00035, 'aludark', seg=6)
for name, x, y, s, turn in (('cat', 0.088, 0.045, 0.036, 9), ('star', -0.092, 0.137, 0.032, -12), ('aira', -0.084, 0.040, 0.040, 6)):
    c, q = math.cos(math.radians(turn)) * s, math.sin(math.radians(turn)) * s
    edge = rounded(1, 1, 0.22, 6)
    place = lambda a, b, h: (x + a * c - b * q, y + a * q + b * c, h)
    p.add([place(a * 1.1, b * 1.1, 0.0035) for a, b in edge], [tuple(range(len(edge)))], 'pearl', closed=False)
    p.add([place(a, b, 0.0037) for a, b in edge], [tuple(range(len(edge)))], 'sticker', [atlas(name, a + 0.5, b + 0.5) for a, b in edge], closed=False)
built['type-pad'] = p.build()

# ---------- book ----------
p = Part('read-pad')
OPEN = math.radians(14)


def half(s):
    def move(pts):
        x, y = pts[:, 0].copy(), pts[:, 1].copy()
        return np.column_stack([s * (x * math.cos(OPEN) - y * math.sin(OPEN)), x * math.sin(OPEN) + y * math.cos(OPEN), pts[:, 2]])
    return move


swell = lambda u: 0.0135 * (math.sin(math.pi * min(1, u * 1.15 + 0.02)) ** 0.55 if u < 0.84 else 0) + 0.0085 * u  # the open block over the cover
swell = lambda u: 0.004 + 0.0125 * (1 - math.exp(-u * 9)) * (1 - 0.42 * u * u)
for s, page in ((-1, 'right'), (1, 'left')):
    p.move = half(s)
    p.slab(0.121, 0.182, -0.003, 0.0006, 0.004, 0.0012, 'navy', x=0.0675)
    p.slab(0.114, 0.174, 0.0005, 0.0011, 0.002, 0.0002, 'kraft', x=0.064, seg=3)
    us = np.linspace(0, 1, 25)
    X = lambda u: 0.0015 + 0.116 * u
    for zz in (-1, 1):  # head and foot of the block
        pts = [(X(u), y, zz * 0.0835) for u in us for y in (0.001, swell(u))]
        faces = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(24)]
        p.add(pts, faces, 'print', [atlas('edges', (pts[k][0] / 0.12), min(1, pts[k][1] / 0.017)) for f in faces for k in f], closed=False)
    pts = [(X(1), y, z) for z in (-0.0835, 0.0835) for y in (0.001, swell(1))]
    p.add(pts, [(0, 1, 3, 2)], 'print', [atlas('edges', a, b) for a, b in ((0, 0), (0, 0.7), (1, 0.7), (1, 0))], closed=False)
    for layer, (lift, more) in enumerate(((0, 0), (0.0012, 0.004), (0.0026, 0.010)) if s > 0 else ((0, 0), (0.0012, 0.006))):  # loose leaves over it
        pts, faces, uvs = [], [], []
        for z in (-0.0835, 0.0835):
            pts += [(X(u) - more * 0.25 * u, swell(u) + lift * math.sin(math.pi * min(1, u * 1.4) / 2) + more * u ** 3, z) for u in us]
        for i in range(24):
            faces.append((i, i + 1, i + 26, i + 25))
            for k, v in ((i, 0), (i + 1, 0), (i + 1, 1), (i, 1)):
                uvs.append(atlas(page, 1 - us[k] if s < 0 else us[k], v))
        p.add(pts, faces, 'print', [atlas(page, us[k] if s < 0 else 1 - us[k], v) for i in range(24) for k, v in ((i, 0), (i + 1, 0), (i + 1, 1), (i, 1))], closed=False)
    for zz in (-1, 1):  # gold corners
        o = (0.1285, zz * 0.0915)
        p.skin([[(o[0] - a, y, o[1] - zz * b) for a, b in ((0, 0), (0.02, 0), (0.013, 0.005), (0.005, 0.013), (0, 0.02))] for y in (-0.0037, 0.0012)], 'gold')
    for w, d, wire in ((0.100, 0.160, 0.0008), (0.093, 0.153, 0.0004)):
        frame_line(p, w, d, -0.0031, 0.006, 'gold', wire, x=0.068)
    for zz in (-1, 1):
        for xx in (-1, 1):  # curls in the corners of the frame
            c = [(0.068 + xx * (0.042 - t * 0.011 * math.cos(t * 5)), -0.0032, zz * (0.072 - t * 0.011 * math.sin(t * 5) - 0.006 * t)) for t in np.linspace(0.1, 1.5, 22)]
            p.tube(c, 0.0005, 'gold', seg=6)
p.move = None
p.move = half(1)
cover = lambda z0: (lambda x, y, h: (0.068 + x, -0.003 - h, z0 + y))
p.text('Hvězdy', 0.021, cover(0.046), 0.0009, 'gold')
p.text('nad městem', 0.0115, cover(0.029), 0.0008, 'gold')
p.solid(star(0.017), cover(-0.010), 0.0016, 'gold')
p.move = half(-1)
p.solid(heart(0.012), lambda x, y, h: (0.068 + x, -0.003 - h, y), 0.0014, 'gold')
for m in (1, -1):
    p.move = half(m)
    for r in (0.023, 0.026):
        p.ring(r, 0.0005, 'gold', at=(0.068, -0.0031, -0.010 if m > 0 else 0), seg=44, sides=6)
p.move = None
spine = [(0.0125 * math.cos(a), 0.0015 - 0.0062 * math.sin(a)) for a in np.linspace(-0.2, math.pi + 0.2, 15)]
inner = [(x * 0.82, y + 0.0016) for x, y in reversed(spine)]
p.skin([[(x, y, z) for x, y in spine + inner] for z in np.linspace(-0.091, 0.091, 9)], 'navy')
for z in (-0.068, -0.040, 0.040, 0.068):
    p.tube([(x * 1.02, y - 0.0003, z) for x, y in spine[1:-1]], 0.0013, 'gold', seg=8)
p.tube([(0.002, 0.005, 0.088), (0.003, 0.0105, 0.06), (0.004, 0.012, 0), (0.005, 0.011, -0.07), (0.006, 0.004, -0.092), (0.009, -0.014, -0.100), (0.007, -0.034, -0.103), (0.011, -0.052, -0.101)], 0.0032, 'ribbon', seg=8, flat=0.1, wide=(1, 0, 0))
built['read-pad'] = p.build()

# ---------- magnifying glass ----------
p = Part('search-glass')
p.lathe([(0.0465, -0.0045), (0.0485, -0.0062), (0.0530, -0.0062), (0.0560, -0.0042), (0.0562, -0.0020), (0.0550, -0.0014), (0.0550, 0.0014), (0.0562, 0.0020), (0.0560, 0.0042), (0.0530, 0.0062), (0.0485, 0.0062), (0.0465, 0.0045)], 'gold', axis='z', seg=72)
p.pieces[-1] = (p.pieces[-1][0], [f for f in p.pieces[-1][1] if len(f) == 4] + [(k, (k + 1) % 72, 11 * 72 + (k + 1) % 72, 11 * 72 + k) for k in range(72)], None, 'gold', True)
for i in range(72):  # knurled edge
    a = TAU * i / 72
    if abs(a - 1.5 * math.pi) > 0.12:
        p.tube([(0.0552 * math.cos(a), 0.0552 * math.sin(a), z) for z in (-0.0014, 0, 0.0014)], 0.0011, 'gold', seg=5)
p.lathe([(0.001, -0.0042), (0.016, -0.0038), (0.032, -0.0025), (0.0468, -0.0003), (0.0468, 0.0003), (0.032, 0.0025), (0.016, 0.0038), (0.001, 0.0042)], 'glass', axis='z', seg=56)
p.lathe([(0.0050, -0.0535), (0.0072, -0.0560), (0.0072, -0.0585), (0.0050, -0.0600), (0.0050, -0.0640), (0.0066, -0.0655), (0.0078, -0.0680), (0.0078, -0.0715), (0.0088, -0.0725), (0.0088, -0.0750), (0.0076, -0.0760)], 'gold', seg=32)
p.lathe([(0.0074, -0.0755), (0.0080, -0.0800), (0.0072, -0.0870), (0.0068, -0.0930), (0.0078, -0.1050), (0.0096, -0.1220), (0.0102, -0.1360), (0.0094, -0.1470), (0.0080, -0.1510)], 'wood', seg=36)
p.lathe([(0.0082, -0.1505), (0.0092, -0.1515), (0.0092, -0.1540), (0.0078, -0.1560), (0.0045, -0.1590), (0.0036, -0.1610), (0.0040, -0.1635), (0.0025, -0.1655), (0.0003, -0.1660)], 'gold', seg=32)
built['search-glass'] = p.build()

# ---------- headphones: the cup of her left side (outside = +Y), and the band lying straight (x = -1 to 1 from ear to ear, props.js bends it) ----------
p = Part('phones-cup')
p.lathe([(0.030, -0.0125), (0.0385, -0.0115), (0.0400, -0.0080), (0.0400, -0.0010), (0.0392, 0.0005)], 'pearl', seg=56)
p.lathe([(0.0392, 0.0000), (0.0402, 0.0006), (0.0402, 0.0024), (0.0392, 0.0030)], 'gold', seg=56)
p.lathe([(0.0392, 0.0028), (0.0385, 0.0070), (0.0350, 0.0110), (0.0300, 0.0128), (0.0285, 0.0122), (0.0270, 0.0112), (0.0100, 0.0118)], 'pink', seg=56)
p.ring(0.0285, 0.0011, 'gold', at=(0, 0.0122, 0), seg=56)
p.lathe([(0.0265, 0.0108), (0.0262, 0.0126), (0.0245, 0.0136)] + [(0.022 - 0.0024 * k, 0.0138 + 0.00006 * k) for k in range(9)] + [(0.0005, 0.0143)], 'pearl', seg=48)
p.solid(heart(0.0135, 48), lambda x, y, h: (-y, 0.0140 + h, x), 0.0018, 'glow')  # up in her world = -x here
for i in range(40):  # seam and folds of the cushion
    a = TAU * i / 40
    p.tube([((0.0300 + 0.0107 * math.cos(b)) * math.cos(a), -0.0185 + 0.0088 * math.sin(b), (0.0300 + 0.0107 * math.cos(b)) * math.sin(a)) for b in np.linspace(-0.6, 0.6, 5)], 0.00035, 'rubber', seg=4)
p.ring(0.0290, 0.0115, 'cushion', at=(0, -0.0185, 0), seg=64, sides=20, squash=0.75)
p.lathe([(0.0005, -0.0150), (0.0230, -0.0150), (0.0230, -0.0130)], 'rubber', seg=40)
p.box(0.018, 0.019, 0.016, 0.0035, 'pearl', r=0.0045)
pts, f, u, m, c = p.pieces.pop()
p.pieces.append((np.array([(-0.0445 + q[0] * 0.8, q[1] - 0.0095, q[2]) for q in pts]), f, None, m, c))
p.ring(0.0040, 0.0010, 'gold', at=(-0.0445, 0.0095, 0), seg=24)
p.lathe([(0.0036, 0.0090), (0.0036, 0.0105), (0.0005, 0.0108)], 'chrome', at=(-0.0445, 0, 0), seg=20)
for i in range(3):  # buttons on the lower rim
    a = math.radians(-24 + 24 * i)
    p.lathe([(0.0025, 0.0385), (0.0025, 0.0412), (0.0018, 0.0417), (0.0002, 0.0418)], 'pink' if i == 1 else 'black', axis='x', seg=14)
    pts, f, u, m, c = p.pieces.pop()
    p.pieces.append((np.array([(q[0] * math.cos(a) - q[2] * math.sin(a), q[1] - 0.0050, q[0] * math.sin(a) + q[2] * math.cos(a)) for q in pts]), f, None, m, c))
built['phones-cup'] = p.build()

p = Part('phones-band')  # x in units, y and z in metres
LONG = 0.16
strip = lambda half_w, lo, hi, n=14: [(half_w * math.copysign(abs(math.cos(a)) ** 0.6, math.cos(a)), (hi + lo) / 2 + (hi - lo) / 2 * math.copysign(abs(math.sin(a)) ** 0.7, math.sin(a))) for a in (TAU * i / n for i in range(n))]
def rail(x0, x1, n, half_w, lo, hi, material, ends=True):
    rings = []
    for k, x in enumerate(np.linspace(x0, x1, n)):
        e = min(1, 0.55 + 0.45 * min(k, n - 1 - k) / 2) if ends else 1
        rings.append([(x, (lo + hi) / 2 + (y - (lo + hi) / 2) * e, z * e) for z, y in strip(half_w, lo, hi)])
    p.skin(rings, material, uv=lambda j, i: ((x0 + (x1 - x0) * j / (n - 1)) * LONG / 0.02, i / 14 * 2))
rail(-0.74, 0.74, 73, 0.0135, 0.0010, 0.0075, 'pearl')
for k in range(9):  # padded in nine pillows
    a = -0.62 + k * 1.24 / 9
    n = 9
    rings = []
    for j in range(n):
        puff = 0.45 + 0.55 * math.sin(math.pi * j / (n - 1)) ** 0.5
        rings.append([(a + 1.24 / 9 * j / (n - 1), 0.0015 + min(0, y) * puff, z * (0.8 + 0.2 * puff)) for z, y in strip(0.0120, -0.0075, 0.0015)])
    p.skin(rings, 'cushion', uv=lambda j, i, a=a: ((a + 0.138 * j / 8) * LONG / 0.02, i / 14 * 2))
for s in (-1, 1):
    rail(s * 0.70, s * 0.78, 7, 0.0145, -0.0008, 0.0085, 'gold')
    rail(s * 0.76, s * 0.985, 13, 0.0048, 0.0000, 0.0032, 'chrome', False)
    for k in range(5):
        p.add([(s * (0.80 + k * 0.022) + dx, 0.0033, dz) for dx, dz in ((-0.002, -0.0035), (0.002, -0.0035), (0.002, 0.0035), (-0.002, 0.0035))], [(0, 1, 2, 3)], 'rubber', closed=False)
for z in (-0.0112, 0.0112):  # stitches
    for k in range(70):
        x = -0.69 + k * 0.02
        p.tube([(x, 0.0071, z * 0.9), (x + 0.0055, 0.0077, z * 0.9), (x + 0.011, 0.0071, z * 0.9)], 0.00045, 'pink', seg=4)
# its length is in units: as metres while the shadows are baked
for i, (pts, *rest) in enumerate(p.pieces):
    p.pieces[i] = (pts * (LONG, 1, 1), *rest)
built['phones-band'] = p.build()

# ---------- loudspeaker ----------
p = Part('speakers-one')
for s in (-1, 1):
    p.box(0.014, 0.452, 0.184, 0.004, 'wood', x=s * 0.103, y=0.018)
    pts, f, u, m, c = p.pieces.pop()
    p.pieces.append((pts, f, [(pts[i][2] / 0.12 + (0.3 if abs(pts[i][0]) > 0.1095 else 0), pts[i][1] / 0.24) for q in f for i in q], m, c))
FRONT = 0.091
DRIVERS = ((0.170, 0.075), (0.360, 0.045))
p.box(0.194, 0.448, 0.172, 0.003, 'cabinet', y=0.020, z=-0.002)
p.box(0.186, 0.436, 0.010, 0.003, 'baffle', y=0.026, z=0.086, r=0.010)
for i in (-1, -2):  # open in front, the board gets its holes
    pts, f, u, m, c = p.pieces[i]
    p.pieces[i] = (pts, f[:-1], None, m, True)
board = [[(x, 0.244 + y, FRONT) for x, y in rounded(0.180, 0.430, 0.007, 6)]] + [[(r * math.cos(TAU * i / 64), y + r * math.sin(TAU * i / 64), FRONT) for i in range(64)] for y, r in DRIVERS]
p.add([q for loop in board for q in loop], tessellate_polygon([[Vector(q) for q in loop] for loop in board]), 'baffle', closed=False)
for a in (-1, 1):
    for b in (-1, 1):
        p.lathe([(0.0125, 0.0190), (0.0130, 0.0160), (0.0095, 0.0060), (0.0060, 0.0015), (0.0045, 0)], 'gold', at=(a * 0.085, 0, b * 0.068), seg=24)
for y, r in DRIVERS:
    p.lathe([(r * 1.14, FRONT - 0.002), (r * 1.14, FRONT + 0.003), (r * 1.11, FRONT + 0.0055), (r * 1.01, FRONT + 0.0055), (r * 0.985, FRONT + 0.003), (r * 0.985, FRONT - 0.002)], 'steel', axis='z', at=(0, y, 0), seg=64)
    p.pieces[-1] = (p.pieces[-1][0], [q for q in p.pieces[-1][1] if len(q) == 4], None, 'steel', False)
    for i in range(8):  # screws
        a = TAU * (i + 0.5) / 8
        q = (r * 1.06 * math.cos(a), y + r * 1.06 * math.sin(a), FRONT + 0.0052)
        p.lathe([(0.0030, 0), (0.0030, 0.0010), (0.0022, 0.0016), (0.0014, 0.0016), (0.0012, 0.0006), (0.0002, 0.0006)], 'chrome', axis='z', at=q, seg=12)
p.lathe([(0.0160, FRONT - 0.001), (0.0190, FRONT + 0.0035), (0.0170, FRONT + 0.0045), (0.0140, FRONT + 0.002), (0.0125, FRONT + 0.0004), (0.0002, FRONT + 0.0003)], 'black', axis='z', at=(-0.068, 0.262, 0), seg=36)
for i, x in enumerate((0.030, 0.052, 0.074)):  # knobs
    knurl = lambda a, j: 1 + (0.035 * (round(a / TAU * 48) % 2) if j in (1, 2) else 0)
    p.lathe([(0.0078, FRONT), (0.0078, FRONT + 0.001), (0.0072, FRONT + 0.0085), (0.0062, FRONT + 0.0095), (0.0005, FRONT + 0.0095)], 'chrome', axis='z', at=(x, 0.262, 0), seg=48, flute=knurl)
    a = math.radians(130 - 50 * i)
    p.tube([(x + q * math.cos(a), 0.262 + q * math.sin(a), FRONT + 0.0097) for q in (0.002, 0.004, 0.0058)], 0.0006, 'pink', seg=5)
p.box(0.050, 0.014, 0.002, 0.0006, 'gold', y=0.0385, z=FRONT + 0.0005, r=0.003)
p.text('aIRA', 0.0125, lambda x, y, h: (x, 0.0453 + y, FRONT + 0.0014 + h), 0.0008, 'black')
p.lathe([(0.0022, FRONT), (0.0022, FRONT + 0.0012), (0.0004, FRONT + 0.0018)], 'glow', axis='z', at=(0.076, 0.0455, 0), seg=16)
one = built['speakers-one'] = p.build()
for i, (y, r) in enumerate(DRIVERS):
    c = Part(f'cone{i}', at=(0, y, FRONT), sharp=40, parent=one)
    roll = [(r * (0.89 + 0.095 * math.cos(a)), FRONT + 0.0015 + r * 0.085 * math.sin(a)) for a in np.linspace(0, math.pi, 11)]
    c.lathe(roll, 'rubber', axis='z', at=(0, y, 0), seg=64)
    dish = [(r * (0.80 - 0.50 * t), FRONT + 0.0015 - r * 0.36 * t ** 0.8 + (0.0006 if k % 3 == 1 else 0)) for k, t in enumerate(np.linspace(0, 1, 16))]
    c.lathe(dish, 'cone', axis='z', at=(0, y, 0), seg=64, scale=0.02)
    c.lathe([(r * 0.335, FRONT - r * 0.345), (r * 0.345, FRONT - r * 0.31), (r * 0.315, FRONT - r * 0.29)], 'gold', axis='z', at=(0, y, 0), seg=48)
    c.lathe([(r * 0.32 * math.cos(a), FRONT - r * 0.31 + r * 0.26 * math.sin(a)) for a in np.linspace(0, math.pi / 2, 10)], 'cone', axis='z', at=(0, y, 0), seg=48)
    for j, (pts, faces, uv, m, closed) in enumerate(c.pieces):  # open bowls, no lid over them
        if m in ('rubber', 'cone', 'gold'):
            c.pieces[j] = (pts, [f for f in faces if len(f) == 4], uv[:4 * sum(len(f) == 4 for f in faces)], m, False)
    built[f'cone{i}'] = c.build()

# ---------- umbrella: the stick, and what opens (shape keys 0-1) ----------
p = Part('umbrella-all')
p.lathe([(0.0042, -0.02), (0.0042, 0.745)], 'steel', seg=20)
p.lathe([(0.0046, 0.735), (0.0125, 0.738), (0.0125, 0.7405), (0.0060, 0.7445), (0.0052, 0.7480), (0.0066, 0.7510), (0.0052, 0.7550), (0.0030, 0.7800), (0.0038, 0.7830), (0.0020, 0.7865), (0.0002, 0.7870)], 'gold', seg=28)
p.lathe([(0.0060, 0.045), (0.0085, 0.043), (0.0100, 0.036), (0.0085, 0.032), (0.0092, 0.029), (0.0092, 0.024), (0.0080, 0.022)], 'gold', seg=28)
p.lathe([(0.0078, 0.024), (0.0096, 0.010), (0.0104, -0.020), (0.0100, -0.060), (0.0086, -0.096)], 'wood', seg=28)
p.lathe([(0.0088, -0.094), (0.0102, -0.0955), (0.0102, -0.1005), (0.0088, -0.102)], 'gold', seg=28)
p.tube([(0, -0.100, 0), (0, -0.110, 0)] + [(0.03 - 0.03 * math.cos(a), -0.12 - 0.03 * math.sin(a), 0) for a in np.linspace(0, math.pi * 1.04, 26)], lambda t: 0.0086 - 0.0004 * t, 'wood', seg=20)
p.lathe([(0.0088, 0), (0.0094, -0.0012), (0.0094, -0.005), (0.0070, -0.008), (0.0005, -0.0095)][::-1], 'gold', at=(0.0602, -0.1165, 0), seg=24)
p.pieces[-1] = (p.pieces[-1][0] * (1, -1, 1) + (0, -0.233, 0), *p.pieces[-1][1:])
cord = [(0.0035 * math.sin(t * 9) + 0.012 * math.sin(t * 2.2), -0.097 - 0.05 * t, 0.0115 + 0.004 * math.sin(t * 3)) for t in np.linspace(0, 1.3, 30)]
p.tube(cord, 0.0011, 'ribbon', seg=6)
p.ring(0.0104, 0.0012, 'ribbon', at=(0, -0.098, 0), seg=28, sides=6)
end = cord[-1]
p.lathe([(0.0008, 0.002), (0.0040, 0), (0.0042, -0.004), (0.0030, -0.006)], 'gold', at=end, seg=16)
for i in range(14):
    a = TAU * i / 14
    p.tube([(end[0] + q * math.cos(a), end[1] - 0.005 - d, end[2] + q * math.sin(a)) for q, d in ((0.002, 0), (0.0034, 0.010), (0.0042, 0.024))], 0.0007, 'ribbon', seg=4)
umbrella = built['umbrella-all'] = p.build()

PANELS, ACROSS, ALONG, TOP, CLOTH = 8, 10, 20, 0.74, 0.56


def profile(o):
    """Radius and height of the ribs at each step from the middle."""
    r, y, out = 0.006, 0.0, []
    for j in range(ALONG + 1):
        out.append((r, y))
        k = j / ALONG
        steep = math.radians(4 + o * (82 - 38 * k))
        r += CLOTH / ALONG * math.sin(steep)
        y -= CLOTH / ALONG * math.cos(steep)
    return out


def canopy(o):
    c = Part('cloth', at=(0, TOP, 0), sharp=40, parent=umbrella)
    c.move = lambda pts: pts + (0, TOP, 0)
    line = profile(o)
    for s in range(PANELS):
        pts, faces, uvs = [], [], []
        for j, (r, y) in enumerate(line):
            k = j / ALONG
            for i in range(ACROSS + 1):
                between = math.sin(math.pi * i / ACROSS)  # of two ribs the cloth is shorter, folded it falls in
                wide = r * (1 - between * k * (0.09 * o + 0.55 * (1 - o)))
                a = TAU * (s + i / ACROSS) / PANELS + 0.9 * (1 - o) * between * k
                pts.append((wide * math.cos(a), y + 0.035 * o * between * k * k, wide * math.sin(a)))
        for j in range(ALONG):
            for i in range(ACROSS):
                a = j * (ACROSS + 1) + i
                faces.append((a, a + 1, a + ACROSS + 2, a + ACROSS + 1))
                uvs += [atlas('canopy', u / ACROSS, 1 - v / ALONG) for u, v in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
        c.add(pts, faces, 'canopy', uvs, closed=False)
    mid = 9
    slide = line[mid][1] - 0.20 * (1 - 0.55 * o)
    c.lathe([(0.0050, slide - 0.034), (0.0068, slide - 0.032), (0.0068, slide - 0.006), (0.0100, slide - 0.004), (0.0100, slide + 0.002), (0.0055, slide + 0.004)], 'black', seg=20)
    for s in range(PANELS):
        a = TAU * s / PANELS
        rib = [((r - 0.0022) * math.cos(a), y - 0.0030, (r - 0.0022) * math.sin(a)) for r, y in line]
        c.tube(rib, 0.0015, 'steel', seg=6)
        r, y = line[mid]
        for w in (-0.0016, 0.0016):  # the strut, two wires
            off = np.array((-math.sin(a) * w, 0, math.cos(a) * w))
            one, two = np.array((0.009 * math.cos(a), slide, 0.009 * math.sin(a))), np.array(((r - 0.003) * math.cos(a), y - 0.004, (r - 0.003) * math.sin(a)))
            c.tube([one + off, (one + two) / 2 + off, two + off], 0.0011, 'chrome', seg=6)
        (r0, y0), (r1, y1) = line[-2:]
        d = np.array(((r1 - r0) * math.cos(a), y1 - y0, (r1 - r0) * math.sin(a)))
        d /= np.linalg.norm(d)
        t = np.array((r1 * math.cos(a), y1 - 0.0015, r1 * math.sin(a)))
        c.tube([t - d * 0.008, t, t + d * 0.006, t + d * 0.009, t + d * 0.012, t + d * 0.0135], lambda q: [0.0020, 0.0024, 0.0020, 0.0036, 0.0036, 0.0008][round(q * 5)], 'gold', seg=10)
    return c


OPENING = (0, 0.25, 0.5, 0.75, 1)
cloth = built['cloth'] = canopy(0).build()
cloth.shape_key_add(name='closed')
for o in OPENING[1:]:
    shape = canopy(o)
    key = cloth.shape_key_add(name=f'{round(o * 100)}')
    co = np.concatenate([pts - (0, TOP, 0) for pts, *_ in shape.pieces])
    key.data.foreach_set('co', np.column_stack([co[:, 0], -co[:, 2], co[:, 1]]).astype(np.float32).ravel())

# ---------- soft shadows in the corners, baked into the vertices ----------
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 64
scene.world = bpy.data.worlds.new('w')
scene.world.light_settings.distance = 0.02
scene.render.bake.target = 'VERTEX_COLORS'
groups = {}
for name, o in built.items():
    groups.setdefault(name.split('-')[0] + ('2' if name.endswith(('pen', 'band')) else ''), []).append(o)
groups['speakers'] += groups.pop('cone0') + groups.pop('cone1')
groups.pop('cloth')
WHITE = 0.86  # the lights of the app are made for her, white paper would burn out
for o in built.values():
    o.hide_render = True
for family in groups.values():
    for o in family:
        o.hide_render = False
    for o in family:
        col = o.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        o.data.color_attributes.active_color = col
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type='AO')
        v = np.empty(len(o.data.vertices) * 4, np.float32)
        col.data.foreach_get('color', v)
        v = v.reshape(-1, 4)
        v[:, :3] = np.clip(0.34 + 0.56 * v[:, :3], 0, WHITE)
        v[:, 3] = 1
        col.data.foreach_set('color', v.ravel())
    for o in family:
        o.hide_render = True
col = cloth.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
cloth.data.color_attributes.active_color = col
col.data.foreach_set('color', np.tile([WHITE, WHITE, WHITE, 1], len(cloth.data.vertices)).astype(np.float32))
band = built['phones-band'].data  # back to -1 ... 1
for v in band.vertices:
    v.co.x /= LONG

for o in built.values():
    o.hide_render = False
    o.data.calc_loop_triangles()
    print('PROP', o.name, len(o.data.loop_triangles), 'triangles')
if BLEND:
    for i, o in enumerate(o for o in built.values() if not o.parent):
        o['place'] = list(o.location)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_vertex_color='ACTIVE', export_image_format='WEBP', export_image_quality=88,
                          export_morph=True, export_morph_normal=True, export_animations=False, export_apply=False)
