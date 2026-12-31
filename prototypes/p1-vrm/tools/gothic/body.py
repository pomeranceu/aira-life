"""Step 1 of 2: blender -b --factory-startup -P body.py -- goticka-model.glb (or princezna-, yandere-, hackerka-model.glb) reference.vrm out.glb
Arms from the A pose to the reference's T pose, about a third of the triangles, feet on the ground, end bones for the springs."""
import json
import struct
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

HANG = 7  # degrees
SRC, REF, OUT = sys.argv[sys.argv.index("--") + 1:]
KEEP = {"Skirt_Tiers": .25, "Under_Tiers": .25, "Bodice": .2, "Boot_L": .2, "Boot_R": .2, "Sleeve_L": .25, "Sleeve_R": .25,
        "Bonnet": .25, "Rose": .25, "Hair_Long": .4, "Bow_Back": .4,
        "Diadem": .3, "Kvetiny": .25, "Ramena": .3, "Copy": .4, "Noha_L": .4, "Noha_R": .4}
if "princezna" in SRC:
    KEEP.update(Skirt_Tiers=.16, Hair_Long=.35)
if "yandere" in SRC:
    KEEP = {"Boot_L": .13, "Boot_R": .13, "Culik_L": .2, "Culik_R": .2, "Hair_Cap": .14, "Ramena": .3, "Retezy": .35, "Spodni_Top": .2,
            "Tilko": .4, "Masle_L": .25, "Masle_R": .25, "Puncocha_L": .4, "Puncocha_R": .3, "Obvaz": .4}

if "hackerka" in SRC:
    KEEP = {"Bob": .15, "Boot_L": .15, "Boot_R": .15, "Bunda": .2, "Kapuce": .3, "Kratasy": .15, "Top": .3, "Potisk": .5, "Puncocha_L": .4, "Puncocha_R": .4, "Ramena": .4}

b = open(REF, "rb").read()
doc = json.loads(b[20:20 + struct.unpack("<I", b[12:16])[0]])
nodes, ref = doc["nodes"], {}


def walk(i, parent):
    n = nodes[i]
    x, y, z, w = n.get("rotation", [0, 0, 0, 1])
    here = parent @ Matrix.LocRotScale(Vector(n.get("translation", [0, 0, 0])), Quaternion((w, x, y, z)), Vector(n.get("scale", [1, 1, 1])))
    p = here.to_translation()
    ref[n.get("name")] = Vector((p.x, -p.z, p.y))
    for c in n.get("children", []):
        walk(c, here)


for r in doc["scenes"][0]["nodes"]:
    walk(r, Matrix.Identity(4))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
meshes = [o for o in bpy.data.objects if o.type == "MESH" and any(m.type == "ARMATURE" for m in o.modifiers)]
for o in [o for o in bpy.data.objects if o not in meshes and o != arm]:
    bpy.data.objects.remove(o)
for o in [arm, *meshes]:
    o.animation_data_clear()
    if o.type == "MESH" and o.data.shape_keys:
        o.data.shape_keys.animation_data_clear()
        for k in o.data.shape_keys.key_blocks:
            k.value = 0
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
for p in arm.pose.bones:
    p.matrix_basis = Matrix.Identity(4)
bpy.context.view_layer.update()
if "hackerka" in SRC:  # the cage of her short hair kept the names of a skirt
    for x in arm.data.bones:
        x.name = x.name.replace("Skirt_Base", "Hair_Cage")


def armpits():
    """The files bind her sides to the nearest bone, which is the arm hanging next to them: lifted arms tore the waist up.
    The arm moves only what lies on it (its surface faces away from the arm bone), with a soft edge measured along the skin."""
    skin = next((o for o in meshes if o.name.split(".")[0] == "Ramena"), None)
    if not skin:
        return
    armful = [f"J_Bip_{s}_{b}" for s in "LR" for b in ("UpperArm", "LowerArm", "Hand")]

    def read(o):
        n = len(o.data.vertices)
        P, N = np.empty(n * 3), np.empty(n * 3)
        o.data.vertices.foreach_get("co", P)
        o.data.vertices.foreach_get("normal", N)
        M = np.array(o.matrix_world)
        return P.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3], N.reshape(-1, 3) @ M[:3, :3].T

    def write(o, a):
        """`a` = how much each vertex belongs to the arm; the bones within the arm and within the body keep their shares."""
        name = {g.index: g.name for g in o.vertex_groups}
        group = lambda n: o.vertex_groups.get(n) or o.vertex_groups.new(name=n)
        x = read(o)[0][:, 0]
        for v in o.data.vertices:
            old = {name[g.group]: g.weight for g in v.groups if g.weight > 0}
            limb = {n: w for n, w in old.items() if n in armful}
            rest = {n: w for n, w in old.items() if n not in armful}
            limb = limb if sum(limb.values()) > .02 else {f"J_Bip_{'L' if x[v.index] > 0 else 'R'}_UpperArm": 1}
            rest = rest if sum(rest.values()) > .02 else {"J_Bip_C_UpperChest": 1}
            for part, share in ((limb, a[v.index]), (rest, 1 - a[v.index])):
                total = sum(part.values())
                for n, w in part.items():
                    group(n).add([v.index], float(w / total * share), "REPLACE")

    P, N = read(skin)
    arms = np.zeros(len(P))
    for s in "LR":
        a, b, c = (np.array(arm.matrix_world @ arm.data.bones[f"J_Bip_{s}_{n}"].head_local) for n in ("UpperArm", "LowerArm", "Hand"))
        side = np.sign(P[:, 0]) == np.sign(a[0])
        for start, end, first in ((a, b, .015), (b, c, 0)):
            d = (end - start) / np.linalg.norm(end - start)
            t = (P - start) @ d
            out = P - start - t[:, None] * d
            far = np.linalg.norm(out, axis=1)
            arms[side & (t > first) & (far < .065) & ((np.sum(out * N, 1) > .2 * far) | (start is b) | (t > .15))] = 1
    _, same = np.unique(np.round(P, 5), axis=0, return_inverse=True)  # the file splits vertices along seams
    same = same.ravel()
    e = np.array([x.vertices[:] for x in skin.data.edges])
    e = np.unique(np.sort(same[e], 1), axis=0)
    e = e[e[:, 0] != e[:, 1]]
    n = same.max() + 1
    much = np.bincount(e.ravel(), minlength=n).clip(1)
    w = np.bincount(same, arms) / np.bincount(same)
    for _ in range(ROUNDS):
        w = .5 * w + .5 * (np.bincount(e[:, 0], w[e[:, 1]], n) + np.bincount(e[:, 1], w[e[:, 0]], n)) / much
    w = w[same]
    write(skin, w)
    for o in meshes:  # sleeveless tops stay on the body
        if o.name.split(".")[0] in ("Tilko", "Spodni_Top", "Top"):
            write(o, np.zeros(len(o.data.vertices)))
    print("GOT armpits", len(P), "on the arm", round(float(w.mean()), 3))


ROUNDS = 40
armpits()


def fit(shirt, under, skin):
    """The shirt lies on the body instead of hanging from the chest; what it covers of the layers below goes away, so nothing comes through."""
    part = {o.name.split(".")[0]: o for o in meshes}
    shirt, under, skin = part[shirt], part[under], part[skin]

    def tree(o):
        M = o.matrix_world
        return BVHTree.FromPolygons([M @ v.co for v in o.data.vertices], [p.vertices[:] for p in o.data.polygons])

    bare = tree(skin)
    M, inv = shirt.matrix_world, shirt.matrix_world.inverted()
    P = [M @ v.co for v in shirt.data.vertices]
    cloth = {i for p in shirt.data.polygons if "Tilko" in shirt.data.materials[p.material_index].name for i in p.vertices}
    hems = [i for i in range(len(P)) if i not in cloth]
    hem = KDTree(len(hems))
    for i in hems:
        hem.insert(P[i], i)
    hem.balance()
    inside = lambda p: min(1, hem.find(p)[2] / .02)  # 0 at a hem, 1 well under the shirt
    chest = (arm.matrix_world @ arm.data.bones["J_Bip_C_Chest"].head_local).z
    # 1 at the arm holes: there the shirt lies right on the skin, without the layer below, or its edge gapes
    hole = lambda p: float(np.interp(abs(p.x), [.055, .07], [0, 1]) * np.interp(p.z - chest, [.02, .05], [0, 1]))
    # the layer below goes down to the skin first, a little wider than the holes, and with it the straps
    U, back = under.matrix_world, under.matrix_world.inverted()
    for v in under.data.vertices:
        p = U @ v.co
        w = max(np.interp(abs(p.x), [.035, .052], [0, 1]) * np.interp(p.z - chest, [0, .025], [0, 1]), np.interp(p.z - chest, [.08, .11], [0, 1]))
        at, n, _, far = bare.find_nearest(p, .05)
        if at is not None and w:
            v.co = back @ (p + n * float(w) * min(0, .0005 - (p - at).dot(n)))
    below = tree(under)
    move = np.zeros((len(P), 3))
    for i in cloth:
        layers = [(below, .0035 - .006 * inside(P[i])), (bare, .004)]
        for surface, above in [(bare, .002)] + layers if hole(P[i]) > .5 or P[i].z > chest + .1 else layers:
            at, n, _, far = surface.find_nearest(P[i], .05)
            if at is None:
                continue
            out = (P[i] - at).dot(n)
            if far - abs(out) < .003:  # over the layer, not beside its edge
                move[i] = n * min(0, above - out)
                break
    _, same = np.unique(np.round(np.array(P), 5), axis=0, return_inverse=True)
    same = same.ravel()
    e = np.array([x.vertices[:] for x in shirt.data.edges if x.vertices[0] in cloth and x.vertices[1] in cloth])
    e = np.unique(np.sort(same[e], 1), axis=0)
    e = e[e[:, 0] != e[:, 1]]
    n = same.max() + 1
    much = np.bincount(e.ravel(), minlength=n).clip(1)
    mine = np.array(sorted(cloth))
    count = np.bincount(same[mine], minlength=n).clip(1)
    for k in range(3):
        w = np.bincount(same[mine], move[mine, k], n) / count
        for _ in range(12):
            w = .5 * w + .5 * (np.bincount(e[:, 0], w[e[:, 1]], n) + np.bincount(e[:, 1], w[e[:, 0]], n)) / much
        move[mine, k] = w[same[mine]]
    near = KDTree(len(mine))
    for i in mine:
        near.insert(P[i], int(i))
    near.balance()
    for i, v in enumerate(shirt.data.vertices):  # the hems go with the cloth beside them
        v.co = inv @ (P[i] + Vector(move[i if i in cloth else near.find(P[i])[1]]))
    print("GOT shirt closer by mm", np.percentile(np.linalg.norm(move[mine], axis=1) * 1000, [10, 50, 90]).round(1))
    over = tree(shirt)
    for o, deep in ((under, .007), (skin, .003)):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        if o is under:
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.normal_update()
        turn = o.matrix_world.to_3x3()
        hidden = {v for v in bm.verts if (o is skin or (o.matrix_world @ v.co).z < chest + .11) and over.ray_cast(o.matrix_world @ v.co - turn @ v.normal * .006, turn @ v.normal, .02)[0]}
        for v in hidden:
            v.co -= v.normal * deep * (1 if o is skin else inside(o.matrix_world @ v.co))
        for _ in range(4):  # a rim stays under the hems
            hidden = {v for v in hidden if all(x.other_vert(v) in hidden for x in v.link_edges) and not v.is_boundary}
        if o is under:
            hidden |= {v for v in bm.verts if hole(o.matrix_world @ v.co) > .5}
        bmesh.ops.delete(bm, geom=list(hidden), context="VERTS")
        bm.to_mesh(o.data)
        bm.free()
        print("GOT hidden under the shirt", o.name, len(hidden))


if "yandere" in SRC:
    fit("Tilko", "Spodni_Top", "Ramena")
if "yandere" in SRC:  # her skirt stood out too much: every pleat hangs lower, half way to straight down
    for i in range(18):
        for j, turn in ((0, HANG), (1, HANG * .6)):
            p = arm.pose.bones[f"Skirt_Base_{i:02d}_{j}"]
            down = Vector((0, 0, -1))
            axis = down.cross(Vector((-p.head.x, -p.head.y, 0)).normalized())
            p.matrix = Matrix.Translation(p.head) @ Matrix.Rotation(np.radians(turn), 4, axis) @ Matrix.Translation(-p.head) @ p.matrix
            bpy.context.view_layer.update()

for side in "LR":
    todo = [f"J_Bip_{side}_{n}" for n in ["UpperArm", "LowerArm", "Hand"]] + [f"J_Bip_{side}_{f}{i}" for f in ("Thumb", "Index", "Middle", "Ring", "Little") for i in (1, 2)]
    for n in todo:
        p = arm.pose.bones[n]
        kids = [c for c in p.children if c.name in ref and c.name.startswith("J_Bip")]
        now = np.array([(c.head - p.head).normalized() for c in kids])
        goal = np.array([(ref[c.name] - ref[n]).normalized() for c in kids])
        if len(kids) > 1:  # the hand: also the turn of the palm
            u, _, vt = np.linalg.svd(goal.T @ now)
            rot = Matrix((u @ np.diag([1, 1, np.sign(np.linalg.det(u @ vt))]) @ vt).tolist())
        else:
            rot = Vector(now[0]).rotation_difference(Vector(goal[0])).to_matrix()
        p.matrix = Matrix.Translation(p.head) @ rot.to_4x4() @ Matrix.Translation(-p.head) @ p.matrix
        bpy.context.view_layer.update()
print("GOT hand", arm.pose.bones["J_Bip_L_Hand"].head[:], "reference", ref["J_Bip_L_Hand"][:])

for o in meshes:
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    ratio = KEEP.get(o.name.split(".")[0])
    if ratio:
        d = o.modifiers.new("less", "DECIMATE")
        d.ratio, d.use_collapse_triangulate = ratio, True
        bpy.ops.object.modifier_move_to_index(modifier=d.name, index=0)
        bpy.ops.object.modifier_apply(modifier=d.name)
    if not o.data.shape_keys:  # the face hangs on the head, which did not move
        bpy.ops.object.modifier_apply(modifier=next(m.name for m in o.modifiers if m.type == "ARMATURE"))
bpy.ops.object.select_all(action="DESELECT")
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode="POSE")
bpy.ops.pose.armature_apply(selected=False)
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
for e in [e for e in eb if e.name.startswith(("Skirt_Base", "Hair_Cage")) and not e.children]:
    end = eb.new(e.name + "_end")
    end.head = e.head * 2 - e.parent.head
    end.tail = end.head + (end.head - e.head) * .3
    end.parent = e
bpy.ops.object.mode_set(mode="OBJECT")
floor = min((o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices)
for o in meshes:
    if not o.data.shape_keys:
        o.modifiers.new("Kostra", "ARMATURE").object = arm
    v = o.data.vertices
    used = {g.group for x in v for g in x.groups if g.weight > .002}
    for g in [g for g in o.vertex_groups if g.index not in used]:
        o.vertex_groups.remove(g)
arm.location.z -= floor
for o in [arm, *meshes]:
    o.select_set(True)
for o in [o for o in meshes if o.parent != arm]:
    o.location.z -= floor
bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
print("GOT floor", floor, "triangles", sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons))

# ---- soft contact shadows (folds, under the collar, between strands) in vertex colours, tinted as in the original.
# Own rays: Blender's bake starts them exactly on the vertex, where thin strands and folds hit themselves and turn black.
DARK = {"SKIN": (.80, .56, .60), "HAIR": (.42, .38, .54), "_FACE": None, "_EYE": None,
        "PR_Kuze_Ramena": (.80, .56, .60), "PR_Latka": (.26, .27, .46), "PR_Saten": (.26, .27, .46), "PR_Prechod": (.36, .37, .56), "PR_": (.66, .62, .76)}  # None: eyes, mouth, brows and lashes stay as they are
if "princezna" in SRC:
    DARK["HAIR"] = (.82, .69, .58)  # blond: brown shadows look like another hair colour
if "yandere" in SRC:
    DARK["HAIR"] = (.74, .42, .54)
    DARK = {"YA_Tilko": (.62, .58, .70), "YA_Obvaz": (.70, .58, .62), "YA_Jizva": None, "YA_Naplast": None, **DARK}
if "hackerka" in SRC:  # red lining and hair tips stay red in the shade, what shines has none
    DARK = {"CY_Neon": None, "CY_Azur": None, "CY_Cervena": None, "CY_Podsivka": (.66, .42, .50), "PR_Vlasy": (.50, .42, .54), "CY_": (.36, .34, .46), **DARK}
REACH = {"Bob": .035, "Culik_L": .035, "Culik_R": .035, "Hair_Cap": .035, "Hair": .035, "Face": .04, "Hair_Long": .035}
RAYS = 18
verts, faces = [], []
for o in meshes:
    n = len(verts)
    verts += [v.co.copy() for v in o.data.vertices]
    faces += [[n + i for i in p.vertices] for p in o.data.polygons]
tree = BVHTree.FromPolygons(verts, faces)
golden = np.pi * (3 - 5 ** .5)
sphere = [Vector((np.cos(i * golden) * (1 - z * z) ** .5, np.sin(i * golden) * (1 - z * z) ** .5, z)) for i in range(RAYS) for z in [1 - 2 * (i + .5) / RAYS]]
for o in meshes:
    dark = [next((d for k, d in DARK.items() if k in s.name), (.22, .20, .26)) for s in o.data.materials]
    reach = REACH.get(o.name.split(".")[0].split(" ")[0], .07)
    kind = np.zeros(len(o.data.vertices), int)
    for p in o.data.polygons:
        kind[list(p.vertices)] = p.material_index
    light = np.ones(len(kind))
    for v in o.data.vertices:
        if dark[kind[v.index]] is None:
            continue
        seen = total = 0
        for ray in sphere:
            up = ray.dot(v.normal)
            if up < .1:
                continue
            hit = tree.ray_cast(v.co + v.normal * .002 + ray * .002, ray, reach)[3]
            seen += up * (1 if hit is None else hit / reach)
            total += up
        light[v.index] = seen / total if total else 1
    print("GOT shade", o.name, np.percentile(light, [10, 50, 90]).round(2))
    light = np.clip((light - .2) / .65, 0, 1)
    light = (light * light * (3 - 2 * light))[:, None]
    tint = np.array([d or (1, 1, 1) for d in dark])[kind]
    col = o.data.color_attributes.new("Stin", "FLOAT_COLOR", "POINT")
    o.data.color_attributes.active_color = col
    col.data.foreach_set("color", np.hstack([tint + (1 - tint) * light, np.ones((len(kind), 1))]).ravel())
for o in [arm, *meshes]:
    o.select_set(True)
bpy.ops.export_scene.gltf(export_vertex_color="ACTIVE", filepath=OUT, export_format="GLB", use_selection=True, export_yup=True, export_skins=True, export_morph=True,
                          export_animations=False, export_morph_normal=False, export_all_influences=False)
