"""Step 1 of 2: blender -b --factory-startup -P body.py -- goticka-model.glb (or princezna-, yandere-model.glb) reference.vrm out.glb
Arms from the A pose to the reference's T pose, about a third of the triangles, feet on the ground, end bones for the springs."""
import json
import struct
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

SRC, REF, OUT = sys.argv[sys.argv.index("--") + 1:]
KEEP = {"Skirt_Tiers": .25, "Under_Tiers": .25, "Bodice": .2, "Boot_L": .2, "Boot_R": .2, "Sleeve_L": .25, "Sleeve_R": .25,
        "Bonnet": .25, "Rose": .25, "Hair_Long": .4, "Bow_Back": .4,
        "Diadem": .3, "Kvetiny": .25, "Ramena": .3, "Copy": .4, "Noha_L": .4, "Noha_R": .4}
if "princezna" in SRC:
    KEEP.update(Skirt_Tiers=.16, Hair_Long=.35)
if "yandere" in SRC:
    KEEP = {"Boot_L": .13, "Boot_R": .13, "Culik_L": .2, "Culik_R": .2, "Hair_Cap": .14, "Ramena": .3, "Retezy": .35, "Spodni_Top": .2,
            "Tilko": .4, "Masle_L": .25, "Masle_R": .25, "Puncocha_L": .4, "Puncocha_R": .3, "Obvaz": .4}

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
REACH = {"Culik_L": .035, "Culik_R": .035, "Hair_Cap": .035, "Hair": .035, "Face": .04, "Hair_Long": .035}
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
