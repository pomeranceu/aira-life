"""Esper Zero (glTF from Sketchfab, 3ds Max Biped rig) -> VRM 1.0 for the AIRA Next P1 prototype.

What it does
  1. Rebuilds a clean joint hierarchy from the skin's bind pose (inverse bind matrices), in metres,
     without the Sketchfab helper nodes, flips and x100 scales.
  2. Re-poses the arms from the model's A-pose (37 deg below horizontal) into the T-pose VRM expects,
     re-skinning the vertices (linear blend skinning), like "apply pose as rest pose" in Blender.
  3. Bakes facial expressions (face_poses.py) from the face bones into named morph targets.
  4. Writes VRMC_vrm 1.0 (meta, humanoid, expressions, lookAt via eye bones, first person) and
     VRMC_springBone (hair, skirt, ties) and embeds the textures.
  5. Re-targets the 25 clips of the source file onto the new rest pose by baking world transforms.

Usage: python convert_to_vrm.py <source.glb> <textures dir> <out.vrm> [--no-anim]
"""
import argparse
import collections
import json
import os
import re
import time

import numpy as np

import face_poses
from glb_io import accessor, local_matrix, read_glb, world_matrices, write_glb

# ---------------------------------------------------------------- math helpers


def orthonormal(m):
    """Rigid part of a 4x4 (removes scale/shear, keeps translation)."""
    out = np.eye(4)
    u, _, vt = np.linalg.svd(m[:3, :3])
    r = u @ vt
    if np.linalg.det(r) < 0:
        u[:, -1] *= -1
        r = u @ vt
    out[:3, :3] = r
    out[:3, 3] = m[:3, 3]
    return out


def rot_axis(axis, deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    x, y, z = axis / np.linalg.norm(axis)
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def about(pivot, r3):
    m = np.eye(4)
    m[:3, :3] = r3
    m[:3, 3] = pivot - r3 @ pivot
    return m


def rotation_between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v = np.cross(a, b)
    c = float(a @ b)
    if np.linalg.norm(v) < 1e-9:
        return np.eye(3)
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx * (1 / (1 + c))


def mat_to_quat(m):
    """Batched 3x3 -> quaternion (x, y, z, w)."""
    m = np.asarray(m)
    single = m.ndim == 2
    m = m.reshape(-1, 3, 3)
    q = np.empty((len(m), 4))
    tr = m[:, 0, 0] + m[:, 1, 1] + m[:, 2, 2]
    for i, r in enumerate(m):
        if tr[i] > 0:
            s = np.sqrt(tr[i] + 1.0) * 2
            q[i] = [(r[2, 1] - r[1, 2]) / s, (r[0, 2] - r[2, 0]) / s, (r[1, 0] - r[0, 1]) / s, 0.25 * s]
        elif r[0, 0] > r[1, 1] and r[0, 0] > r[2, 2]:
            s = np.sqrt(1.0 + r[0, 0] - r[1, 1] - r[2, 2]) * 2
            q[i] = [0.25 * s, (r[0, 1] + r[1, 0]) / s, (r[0, 2] + r[2, 0]) / s, (r[2, 1] - r[1, 2]) / s]
        elif r[1, 1] > r[2, 2]:
            s = np.sqrt(1.0 + r[1, 1] - r[0, 0] - r[2, 2]) * 2
            q[i] = [(r[0, 1] + r[1, 0]) / s, 0.25 * s, (r[1, 2] + r[2, 1]) / s, (r[0, 2] - r[2, 0]) / s]
        else:
            s = np.sqrt(1.0 + r[2, 2] - r[0, 0] - r[1, 1]) * 2
            q[i] = [(r[0, 2] + r[2, 0]) / s, (r[1, 2] + r[2, 1]) / s, 0.25 * s, (r[1, 0] - r[0, 1]) / s]
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    return q[0] if single else q


def quat_to_mats(q):
    x, y, z, w = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    m = np.empty((len(q), 3, 3))
    m[:, 0, 0] = 1 - 2 * (y * y + z * z)
    m[:, 0, 1] = 2 * (x * y - z * w)
    m[:, 0, 2] = 2 * (x * z + y * w)
    m[:, 1, 0] = 2 * (x * y + z * w)
    m[:, 1, 1] = 1 - 2 * (x * x + z * z)
    m[:, 1, 2] = 2 * (y * z - x * w)
    m[:, 2, 0] = 2 * (x * z - y * w)
    m[:, 2, 1] = 2 * (y * z + x * w)
    m[:, 2, 2] = 1 - 2 * (x * x + y * y)
    return m


def continuous(q):
    q = q.copy()
    for i in range(1, len(q)):
        if q[i] @ q[i - 1] < 0:
            q[i] = -q[i]
    return q


# ---------------------------------------------------------------- source model

HUMANOID = {
    "hips": "Bip001-Pelvis", "spine": "Bip001-Spine", "chest": "Bip001-Spine1", "upperChest": "Bip001-Spine2",
    "neck": "Bip001-Neck", "head": "Bip001-Head",
    "leftEye": "Bon_eyeball_L", "rightEye": "Bon_eyeball_R",
}
for side, s in (("left", "L"), ("right", "R")):
    HUMANOID.update({
        f"{side}Shoulder": f"Bip001-{s}-Clavicle", f"{side}UpperArm": f"Bip001-{s}-UpperArm",
        f"{side}LowerArm": f"Bip001-{s}-Forearm", f"{side}Hand": f"Bip001-{s}-Hand",
        f"{side}UpperLeg": f"Bip001-{s}-Thigh", f"{side}LowerLeg": f"Bip001-{s}-Calf",
        f"{side}Foot": f"Bip001-{s}-Foot", f"{side}Toes": f"Bip001-{s}-Toe0",
        f"{side}ThumbMetacarpal": f"Bip001-{s}-Finger0", f"{side}ThumbProximal": f"Bip001-{s}-Finger01",
        f"{side}ThumbDistal": f"Bip001-{s}-Finger02",
    })
    for finger, n in (("Index", 1), ("Middle", 2), ("Ring", 3), ("Little", 4)):
        HUMANOID.update({f"{side}{finger}Proximal": f"Bip001-{s}-Finger{n}",
                         f"{side}{finger}Intermediate": f"Bip001-{s}-Finger{n}1",
                         f"{side}{finger}Distal": f"Bip001-{s}-Finger{n}2"})

# VRM humanoid parent of each bone (where the raw hierarchy differs, the joint is re-parented).
HUMAN_PARENT = {"spine": "hips", "chest": "spine", "upperChest": "chest", "neck": "upperChest", "head": "neck",
                "leftEye": "head", "rightEye": "head"}
for side in ("left", "right"):
    HUMAN_PARENT.update({f"{side}Shoulder": "upperChest", f"{side}UpperArm": f"{side}Shoulder",
                         f"{side}LowerArm": f"{side}UpperArm", f"{side}Hand": f"{side}LowerArm",
                         f"{side}UpperLeg": "hips", f"{side}LowerLeg": f"{side}UpperLeg",
                         f"{side}Foot": f"{side}LowerLeg", f"{side}Toes": f"{side}Foot"})

SPRING_PATTERN = re.compile(r"^Bn_[lmr]_(hair|qun|tie|clothF|clothTie|peplum)")
FRONT_PANELS = re.compile(r"^Bn_(m_qunF|[lr]_qunA|m_peplumA)")


def skirt_hit_radius(name):
    return 0.03 if FRONT_PANELS.match(name) else 0.015


def base_name(name):
    """'Bon_colip_L_0196' -> 'Bon_colip_L' (strip the exporter's numeric suffix)."""
    return re.sub(r"_\d+$", "", name)


class Source:
    def __init__(self, path):
        self.gltf, self.bin = read_glb(path)
        self.nodes = self.gltf["nodes"]
        self.skin = self.gltf["skins"][0]
        self.joints = self.skin["joints"]
        ibm = accessor(self.gltf, self.bin, self.skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        self.ibm = {j: m.astype(np.float64) for j, m in zip(self.joints, ibm)}
        self.bind_cm = {j: np.linalg.inv(m) for j, m in self.ibm.items()}
        self.parent = {c: i for i, n in enumerate(self.nodes) for c in n.get("children", [])}
        self.by_base = {}
        for j in self.joints:
            self.by_base.setdefault(base_name(self.nodes[j]["name"]), j)
        self.weighted = set()
        for mesh in self.gltf["meshes"]:
            for prim in mesh["primitives"]:
                jj = accessor(self.gltf, self.bin, prim["attributes"]["JOINTS_0"])
                ww = accessor(self.gltf, self.bin, prim["attributes"]["WEIGHTS_0"])
                self.weighted.update(self.joints[i] for i in np.unique(jj[ww > 0]))

    def joint(self, base):
        return self.by_base[base]


# ---------------------------------------------------------------- conversion

S_M = np.diag([0.01, 0.01, 0.01, 1.0])   # cm -> m
S_CM = np.diag([100.0, 100.0, 100.0, 1.0])


def topo_order(joints, parent):
    order, seen = [], set()

    def visit(j):
        if j in seen:
            return
        if parent[j] is not None:
            visit(parent[j])
        seen.add(j)
        order.append(j)

    for j in joints:
        visit(j)
    return order


def build_rest(src):
    """A-pose rest (metres, rigid) and T-pose rest per joint; new parent per joint."""
    # bind_cm maps joint space (as authored, may be scaled) to skin space in cm; the rigid part with
    # translation in metres is what the new skeleton uses.
    a_rest = {}
    for j in src.joints:
        a_rest[j] = orthonormal(src.bind_cm[j])
        a_rest[j][:3, 3] *= 0.01

    joint_set = set(src.joints)
    new_parent = {}
    for j in src.joints:
        p = src.parent.get(j)
        while p is not None and p not in joint_set:
            p = src.parent.get(p)
        new_parent[j] = p  # None -> child of the VRM root

    # Joints that skin no vertex (end bones, helper nodes like Bone_head/mouth) carry meaningless inverse
    # bind matrices in this export; place them from the node hierarchy instead, relative to their parent.
    src.k_frame = animation_frame(src, a_rest)
    old_world = world_matrices(src.gltf)[0]
    src.old_rel = {}
    for j in topo_order(src.joints, new_parent):
        if j in src.weighted:
            continue
        p = new_parent[j]
        mine = orthonormal(src.k_frame @ old_world[j])
        if p is None:
            src.old_rel[j] = mine
            a_rest[j] = mine
        else:
            rel = np.linalg.inv(orthonormal(src.k_frame @ old_world[p])) @ mine
            src.old_rel[j] = rel
            a_rest[j] = a_rest[p] @ rel
    name_to_joint = {human: src.joint(raw) for human, raw in HUMANOID.items()}
    for human, parent_human in HUMAN_PARENT.items():
        new_parent[name_to_joint[human]] = name_to_joint[parent_human]

    # T-pose: rotate each upper arm (and everything below it) so shoulder->hand is horizontal.
    t_rest = dict(a_rest)
    children = {}
    for j, p in new_parent.items():
        children.setdefault(p, []).append(j)

    def subtree(j):
        out, stack = [], [j]
        while stack:
            k = stack.pop()
            out.append(k)
            stack.extend(children.get(k, []))
        return out

    arm_fix = {}
    for side, sign in (("L", 1.0), ("R", -1.0)):
        ua = src.joint(f"Bip001-{side}-UpperArm")
        hand = src.joint(f"Bip001-{side}-Hand")
        direction = a_rest[hand][:3, 3] - a_rest[ua][:3, 3]
        r3 = rotation_between(direction, np.array([sign, 0.0, 0.0]))
        fix = about(a_rest[ua][:3, 3], r3)
        for k in subtree(ua):
            t_rest[k] = fix @ a_rest[k]
        arm_fix[side] = (ua, np.degrees(np.arccos(np.clip((direction / np.linalg.norm(direction)) @ [sign, 0, 0], -1, 1))))
    return a_rest, t_rest, new_parent, name_to_joint, arm_fix


def skin_vertices(src, prim, a_rest, t_rest):
    """Re-skin one primitive from A-pose to T-pose. Returns positions, normals (metres)."""
    g, b = src.gltf, src.bin
    pos = accessor(g, b, prim["attributes"]["POSITION"]).astype(np.float64) * 0.01
    nrm = accessor(g, b, prim["attributes"]["NORMAL"]).astype(np.float64) if "NORMAL" in prim["attributes"] else None
    jidx = accessor(g, b, prim["attributes"]["JOINTS_0"]).astype(np.int64)
    w = accessor(g, b, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-12)
    deform = np.stack([t_rest[j] @ np.linalg.inv(a_rest[j]) for j in src.joints])  # (J,4,4)
    blended = np.einsum("vk,vkij->vij", w, deform[jidx])
    hp = np.c_[pos, np.ones(len(pos))]
    new_pos = np.einsum("vij,vj->vi", blended, hp)[:, :3]
    new_nrm = None
    if nrm is not None:
        new_nrm = np.einsum("vij,vj->vi", blended[:, :3, :3], nrm)
        new_nrm /= np.maximum(np.linalg.norm(new_nrm, axis=1, keepdims=True), 1e-12)
    return new_pos, new_nrm, jidx, w


def expression_deltas(src, prim, a_rest_cm_head):
    """Morph target deltas (metres) for each face pose, for one primitive (bind pose, cm space)."""
    g, b = src.gltf, src.bin
    pos = accessor(g, b, prim["attributes"]["POSITION"]).astype(np.float64)
    jidx = accessor(g, b, prim["attributes"]["JOINTS_0"]).astype(np.int64)
    w = accessor(g, b, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-12)
    head = a_rest_cm_head
    out = {}
    for expr, ops in face_poses.EXPRESSIONS.items():
        mats = np.tile(np.eye(4), (len(src.joints), 1, 1))
        touched = False
        for ji, j in enumerate(src.joints):
            bn = base_name(src.nodes[j]["name"])
            if "_end" in bn:
                continue
            m = np.eye(4)
            for key, oplist in ops.items():
                side = None
                if bn == key:
                    side = "X"
                elif bn in (key + "_L", key + "_R"):
                    side = bn[-1]
                if side is None:
                    continue
                mirror = -1.0 if (side == "R" and not key.endswith(("_L", "_R"))) else 1.0
                for op in oplist:
                    if op[0] == "move":
                        d = np.array(op[1], dtype=np.float64) * [mirror, 1, 1]
                        t = np.eye(4)
                        t[:3, 3] = d
                        m = t @ m
                    else:
                        _, axis, deg, pivot = op
                        ax = {"x": [1, 0, 0], "y": [0, 1, 0], "z": [0, 0, 1]}[axis]
                        pv = np.array(pivot, dtype=np.float64) * [mirror, 1, 1] + head
                        r3 = rot_axis(np.array(ax, dtype=np.float64), deg)
                        if mirror < 0 and axis in ("y", "z"):
                            r3 = rot_axis(np.array(ax, dtype=np.float64), -deg)
                        m = about(pv, r3) @ m
            if not np.allclose(m, np.eye(4)):
                mats[ji] = m
                touched = True
        if not touched:
            continue
        blended = np.einsum("vk,vkij->vij", w, mats[jidx])
        moved = np.einsum("vij,vj->vi", blended, np.c_[pos, np.ones(len(pos))])[:, :3]
        delta = (moved - pos) * 0.01
        if np.abs(delta).max() > 1e-6:
            out[expr] = delta
    return out


# ---------------------------------------------------------------- animation baking


def sample_channel(src, sampler, times, path):
    inp = accessor(src.gltf, src.bin, sampler["input"]).ravel().astype(np.float64)
    out = accessor(src.gltf, src.bin, sampler["output"]).astype(np.float64)
    interp = sampler.get("interpolation", "LINEAR")
    if interp == "CUBICSPLINE":
        out = out.reshape(len(inp), 3, -1)[:, 1, :]
    if len(inp) == 1:
        return np.repeat(out[:1], len(times), axis=0)
    idx = np.clip(np.searchsorted(inp, times, side="right") - 1, 0, len(inp) - 2)
    t0, t1 = inp[idx], inp[idx + 1]
    a = np.clip((times - t0) / np.maximum(t1 - t0, 1e-9), 0, 1)
    if interp == "STEP":
        a = np.where(times >= t1, 1.0, 0.0)
    v0, v1 = out[idx], out[idx + 1]
    if path == "rotation":
        dot = np.sum(v0 * v1, axis=1, keepdims=True)
        v1 = np.where(dot < 0, -v1, v1)
        q = v0 * (1 - a[:, None]) + v1 * a[:, None]
        return q / np.linalg.norm(q, axis=1, keepdims=True)
    return v0 * (1 - a[:, None]) + v1 * a[:, None]


def bake_clip(src, anim, a_rest, t_rest, new_parent, order, hips, hips_ancestors, k_frame):
    channels = {}
    for ch in anim["channels"]:
        path = ch["target"]["path"]
        if path in ("translation", "rotation", "scale"):
            channels.setdefault(ch["target"]["node"], {})[path] = anim["samplers"][ch["sampler"]]
    all_t = np.unique(np.concatenate([accessor(src.gltf, src.bin, s["input"]).ravel()
                                      for c in channels.values() for s in c.values()]))
    times = [all_t[0]]
    for t in all_t[1:]:
        if t - times[-1] >= 1 / 60 - 1e-6:
            times.append(t)
    if all_t[-1] - times[-1] > 1e-6:
        times.append(all_t[-1])
    times = np.array(times, dtype=np.float64)
    f = len(times)

    # Old world matrices for every source node over all frames (batched).
    old_world = {}

    def world_of(n):
        if n in old_world:
            return old_world[n]
        node = src.nodes[n]
        rest = local_matrix(node)
        ch = channels.get(n, {})
        if not ch:
            local = np.broadcast_to(rest, (f, 4, 4))
        else:
            t = sample_channel(src, ch["translation"], times, "translation") if "translation" in ch else \
                np.broadcast_to(rest[:3, 3], (f, 3))
            if "rotation" in ch:
                r = quat_to_mats(sample_channel(src, ch["rotation"], times, "rotation"))
            else:
                r = np.broadcast_to(np.array(node.get("rotation", [0, 0, 0, 1])), (f, 4))
                r = quat_to_mats(np.asarray(r))
            s = sample_channel(src, ch["scale"], times, "scale") if "scale" in ch else \
                np.broadcast_to(np.array(node.get("scale", [1, 1, 1]), dtype=np.float64), (f, 3))
            if "matrix" in node and "rotation" not in ch:
                r = np.broadcast_to(orthonormal(rest)[:3, :3], (f, 3, 3))
            local = np.zeros((f, 4, 4))
            local[:, :3, :3] = r * s[:, None, :]
            local[:, :3, 3] = t
            local[:, 3, 3] = 1
        p = src.parent.get(n)
        old_world[n] = local if p is None else np.einsum("fij,fjk->fik", world_of(p), local)
        return old_world[n]

    # End bones are never animated: they only mark segment tips (placed from geometry, see fix_end_bones).
    animated = {j for j in src.joints if j in channels and "_end" not in src.nodes[j]["name"]} | {hips}
    tracks = {}
    new_world = {}
    for j in order:
        p = new_parent[j]
        parent_world = np.broadcast_to(np.eye(4), (f, 4, 4)) if p is None else new_world[p]
        rest_local = (np.linalg.inv(t_rest[p]) if p is not None else np.eye(4)) @ t_rest[j]
        if j in animated and j not in hips_ancestors:
            if j in src.weighted:
                # New world of joint j: N_j = K · W_old(j) · IBM_j · S_cm · A_j  (A_j = A-pose rest, metres).
                # At bind pose this reduces to A_j; it maps joint-local metres to the new world in metres.
                target = np.einsum("ij,fjk->fik", k_frame, world_of(j)) @ (src.ibm[j] @ S_CM @ a_rest[j])
                target = np.stack([orthonormal(m) for m in target])
            else:
                # Unweighted joint: keep its animated relation to its parent as stored in the source.
                mine = np.stack([orthonormal(m) for m in np.einsum("ij,fjk->fik", k_frame, world_of(j))])
                if p is None:
                    target = mine
                else:
                    theirs = np.stack([orthonormal(m) for m in np.einsum("ij,fjk->fik", k_frame, world_of(p))])
                    target = np.einsum("fij,fjk->fik", parent_world,
                                       np.einsum("fij,fjk->fik", np.linalg.inv(theirs), mine))
            local = np.einsum("fij,fjk->fik", np.linalg.inv(parent_world), target)
            new_world[j] = np.einsum("fij,fjk->fik", parent_world, local)
            q = continuous(mat_to_quat(local[:, :3, :3]))
            rest_q = mat_to_quat(rest_local[:3, :3])
            entry = {}
            if not (np.abs(q - rest_q).max() < 1e-4 or np.abs(q + rest_q).max() < 1e-4):
                entry["rotation"] = q
            has_t = "translation" in channels.get(j, {}) or j == hips
            if has_t and np.abs(local[:, :3, 3] - rest_local[:3, 3]).max() > 1e-5:
                entry["translation"] = local[:, :3, 3]
            if entry:
                tracks[j] = entry
        else:
            new_world[j] = np.einsum("fij,jk->fik", parent_world, rest_local)
    return times, tracks


def animation_frame(src, a_rest, reference="Original_Idle"):
    """K: animated world space of the source -> new rest space (metres, Y up).

    The root joint gives scale and placement but its frame is Z-up (the Sketchfab wrapper's rotation is
    not part of the skin). The missing axis swap is measured by aligning the pelvis in the first frame
    of Original_Idle and snapped to the nearest exact 90-degree rotation, so no pose leaks into K.
    """
    world, _ = world_matrices(src.gltf)
    root = src.joints[0]
    k_root = S_M @ np.linalg.inv(world[root] @ src.ibm[root])
    anim = next(a for a in src.gltf["animations"] if a["name"].endswith(reference))
    pelvis = src.joint("Bip001-Pelvis")
    order = []
    n = pelvis
    while n is not None:
        order.append(n)
        n = src.parent.get(n)
    chans = {}
    for ch in anim["channels"]:
        chans.setdefault(ch["target"]["node"], {})[ch["target"]["path"]] = anim["samplers"][ch["sampler"]]
    w = np.eye(4)
    t0 = np.array([0.0])
    for node_index in reversed(order):
        node = src.nodes[node_index]
        rest = local_matrix(node)
        c = chans.get(node_index, {})
        m = rest.copy()
        if c:
            tr = sample_channel(src, c["translation"], t0, "translation")[0] if "translation" in c else rest[:3, 3]
            rot = quat_to_mats(sample_channel(src, c["rotation"], t0, "rotation"))[0] if "rotation" in c else orthonormal(rest)[:3, :3]
            sc = sample_channel(src, c["scale"], t0, "scale")[0] if "scale" in c else np.linalg.norm(rest[:3, :3], axis=0)
            m = np.eye(4)
            m[:3, :3] = rot * sc
            m[:3, 3] = tr
        w = w @ m
    x_pelvis = w @ src.ibm[pelvis] @ S_CM @ a_rest[pelvis]
    k_pelvis = a_rest[pelvis] @ np.linalg.inv(x_pelvis)
    ratio = np.linalg.norm(k_pelvis[:3, :3], axis=0).mean() / np.linalg.norm(k_root[:3, :3], axis=0).mean()
    print(f"animation frame from {reference}: scale ratio to root frame {ratio:.4f}")
    r = orthonormal(k_pelvis @ np.linalg.inv(k_root))[:3, :3]
    snap = np.round(r)
    if not np.allclose(np.abs(snap).sum(0), 1) or np.abs(r - snap).max() > 0.2:
        raise ValueError(f"source frame is not an axis rotation away from the root frame:\n{r.round(3)}")
    fix = np.eye(4)
    fix[:3, :3] = snap
    print("animation frame axis fix:\n", snap.astype(int))
    return fix @ k_root


# ---------------------------------------------------------------- spring bones


def spring_chains(src, new_parent):
    children = {}
    for j, p in new_parent.items():
        children.setdefault(p, []).append(j)
    match = {j for j in src.joints if SPRING_PATTERN.match(src.nodes[j]["name"])}
    roots = [j for j in match if new_parent[j] not in match]
    chains = []

    def walk(j, path):
        path = path + [j]
        kids = [k for k in children.get(j, []) if k in match or src.nodes[k]["name"].startswith(src.nodes[j]["name"].rsplit("_", 1)[0])]
        kids = [k for k in kids if "_end_end" not in src.nodes[k]["name"]]
        if not kids:
            chains.append(path)
            return
        # A joint may belong to one spring only: the first child continues this chain, every other
        # branch becomes its own chain starting at its first joint. (Sharing the branch joint, as before,
        # made two springs overwrite the same rotation each frame: Bn_r_qunD fought itself.)
        kids = sorted(kids, key=lambda k: src.nodes[k]["name"])
        walk(kids[0], path)
        for k in kids[1:]:
            walk(k, [])

    for r in sorted(roots):
        walk(r, [])
    return chains


# ---------------------------------------------------------------- writer


class Builder:
    def __init__(self):
        self.gltf = {"asset": {"version": "2.0", "generator": "AIRA Next P1 convert_to_vrm.py"},
                     "buffers": [{"byteLength": 0}], "bufferViews": [], "accessors": []}
        self.blob = bytearray()

    def view(self, data, target=None):
        while len(self.blob) % 4:
            self.blob.append(0)
        offset = len(self.blob)
        self.blob += data
        v = {"buffer": 0, "byteOffset": offset, "byteLength": len(data)}
        if target:
            v["target"] = target
        self.gltf["bufferViews"].append(v)
        return len(self.gltf["bufferViews"]) - 1

    def accessor(self, arr, kind, target=None, minmax=False, normalized=False):
        arr = np.ascontiguousarray(arr)
        ctype = {np.dtype(np.float32): 5126, np.dtype(np.uint32): 5125, np.dtype(np.uint16): 5123,
                 np.dtype(np.uint8): 5121}[arr.dtype]
        acc = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype, "count": len(arr), "type": kind}
        if normalized:
            acc["normalized"] = True
        if minmax:
            flat = arr.reshape(len(arr), -1)
            acc["min"] = flat.min(0).tolist()
            acc["max"] = flat.max(0).tolist()
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1


def fix_end_bones(src, t_rest, new_parent, skinned, min_weight=0.5):
    """Places each "<bone>_end" joint at the far end of the geometry its parent bone carries.

    End bones skin nothing, and in this export their positions are leftovers (Bn_r_tie_005_end pointed
    straight back into the chest while the tie hangs down from that bone). Spring bones use the vector
    joint -> child as the segment's rest direction, so a wrong end bone turns the last segment by up to
    90 degrees under gravity: the end of the tie stuck out forwards. Rotation stays the parent's.
    """
    children = collections.defaultdict(list)
    for j, p in new_parent.items():
        children[p].append(j)
    col = {j: i for i, j in enumerate(src.joints)}
    fixed = 0
    for j in src.joints:
        name = src.nodes[j]["name"]
        p = new_parent[j]
        if p is None or "_end" not in name or "_end" in src.nodes[p]["name"] or p not in src.weighted:
            continue
        if not SPRING_PATTERN.match(src.nodes[p]["name"]):
            continue  # only spring chains use the end bone as a segment tip
        origin = t_rest[p][:3, 3]
        pts = []
        for pos, _normals, jidx, w in skinned:
            mask = ((jidx == col[p]) & (w >= min_weight)).any(1)
            pts.append(pos[mask])
        pts = np.concatenate(pts) if pts else np.zeros((0, 3))
        if len(pts) < 3:
            continue
        rel = pts - origin
        # Direction: from the joint towards the far part of its geometry (mean of the outer half).
        dist = np.linalg.norm(rel, axis=1)
        outer = rel[dist >= np.median(dist)]
        d = outer.mean(0)
        if np.linalg.norm(d) < 1e-6:
            continue
        d /= np.linalg.norm(d)
        length = max(float((rel @ d).max()), 0.01)
        tail = origin + d * length
        t = t_rest[p].copy()
        t[:3, 3] = tail
        t_rest[j] = t
        fixed += 1
        if "tie" in name:
            print(f"  end bone {base_name(name)}: direction {np.round(d, 2)}, length {length * 100:.1f} cm")
    print(f"  end bones placed from geometry: {fixed}")


def mesh_pieces(indices, n):
    """Connected vertex groups of a triangle list."""
    parent = np.arange(n)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b, c in indices.reshape(-1, 3):
        for x, y in ((a, b), (b, c)):
            rx, ry = find(x), find(y)
            if rx != ry:
                parent[rx] = ry
    groups = collections.defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return [np.array(v) for v in groups.values()]


def tuck_buttons_under_tie(src, skinned, gap=0.001):
    """Moves the shirt buttons that lie under the tie just behind the tie's back surface.

    The buttons are small separate discs (~8 mm) on the shirt; under the tie their front stood up to ~1 cm in
    front of the tie's back face, so they showed through the tie. Only buttons covered by the tie move, each
    vertex by just enough (along -Z); the tie and its physics are untouched.
    """
    mesh_i = next(i for i, m in enumerate(src.gltf["meshes"])
                  if src.gltf["materials"][m["primitives"][0].get("material", 0)]["name"].endswith("mint_4"))
    prim = src.gltf["meshes"][mesh_i]["primitives"][0]
    pos, _n, jidx, w = skinned[mesh_i]
    idx = accessor(src.gltf, src.bin, prim["indices"]).ravel()
    tie_cols = [i for i, j in enumerate(src.joints) if src.nodes[j]["name"].startswith("Bn_r_tie")]
    pieces = mesh_pieces(idx, len(pos))
    tie = np.concatenate([p for p in pieces if (np.isin(jidx[p], tie_cols) & (w[p] > 0)).any()])
    tie_p = pos[tie]
    moved = 0
    for p in pieces:
        pts = pos[p]
        size = pts.max(0) - pts.min(0)
        c = pts.mean(0)
        if size.max() > 0.012 or abs(c[0]) > 0.012 or c[2] < 0 or np.isin(p, tie).any():
            continue
        shifts = []
        for v in pts:
            near = tie_p[(np.abs(tie_p[:, 0] - v[0]) < 0.006) & (np.abs(tie_p[:, 1] - v[1]) < 0.006)]
            if len(near) == 0:
                shifts = []
                break  # not (fully) under the tie: leave it
            shifts.append(max(0.0, v[2] - (near[:, 2].min() - gap)))
        if not shifts or max(shifts) <= 0:
            continue
        pos[p, 2] -= max(shifts)
        moved += 1
        print(f"  button at y {c[1]:.3f}: moved back {max(shifts) * 1000:.1f} mm (under the tie)")
    print(f"  buttons tucked under the tie: {moved}")


def convert(src_path, tex_dir, out_path, with_anim=True):
    t0 = time.time()
    src = Source(src_path)
    a_rest, t_rest, new_parent, human_joint, arm_fix = build_rest(src)
    print(f"arms re-posed by L {arm_fix['L'][1]:.1f} deg, R {arm_fix['R'][1]:.1f} deg")

    # Order joints parents-first in the new hierarchy.
    order, seen = [], set()

    def visit(j):
        if j in seen:
            return
        p = new_parent[j]
        if p is not None:
            visit(p)
        seen.add(j)
        order.append(j)

    for j in src.joints:
        visit(j)

    # Skin every mesh first: the end bones are placed from the geometry their parent bone carries.
    skinned = [skin_vertices(src, m["primitives"][0], a_rest, t_rest) for m in src.gltf["meshes"]]
    fix_end_bones(src, t_rest, new_parent, skinned)
    tuck_buttons_under_tie(src, skinned)

    bld = Builder()
    g = bld.gltf
    g["extensionsUsed"] = ["VRMC_vrm", "VRMC_springBone"]
    nodes = [{"name": "Root", "children": []}]
    node_of = {}
    for j in order:
        node_of[j] = len(nodes)
        nodes.append({"name": base_name(src.nodes[j]["name"])})
    for j in order:
        p = new_parent[j]
        local = (np.linalg.inv(t_rest[p]) if p is not None else np.eye(4)) @ t_rest[j]
        n = nodes[node_of[j]]
        n["translation"] = [round(float(x), 7) for x in local[:3, 3]]
        n["rotation"] = [round(float(x), 7) for x in mat_to_quat(local[:3, :3])]
        parent_node = 0 if p is None else node_of[p]
        nodes[parent_node].setdefault("children", []).append(node_of[j])

    # Skin
    ibm = np.stack([np.linalg.inv(t_rest[j]) for j in src.joints]).transpose(0, 2, 1).astype(np.float32)
    g["skins"] = [{"joints": [node_of[j] for j in src.joints], "skeleton": 0,
                   "inverseBindMatrices": bld.accessor(ibm.reshape(-1, 16), "MAT4")}]

    # Images / textures / samplers / materials
    g["images"], g["textures"], g["samplers"] = [], [], [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    for img in src.gltf["images"]:
        path = os.path.join(tex_dir, os.path.basename(img["uri"]))
        data = open(path, "rb").read()
        g["images"].append({"name": os.path.splitext(os.path.basename(path))[0], "mimeType": "image/png",
                            "bufferView": bld.view(data)})
    for tex in src.gltf["textures"]:
        g["textures"].append({"source": tex["source"], "sampler": 0})
    g["materials"] = json.loads(json.dumps(src.gltf["materials"]))

    # Meshes
    g["meshes"] = []
    mesh_nodes = []
    head_cm = src.bind_cm[src.joint("Bip001-Head")][:3, 3]
    expr_binds = {}
    mesh_data = {}
    for mi, mesh in enumerate(src.gltf["meshes"]):
        prim = mesh["primitives"][0]
        pos, nrm, jidx, w = skinned[mi]
        mesh_data[src.gltf["materials"][prim.get("material", 0)]["name"]] = (pos, jidx, w)
        attrs = {"POSITION": bld.accessor(pos.astype(np.float32), "VEC3", 34962, minmax=True)}
        if nrm is not None:
            attrs["NORMAL"] = bld.accessor(nrm.astype(np.float32), "VEC3", 34962)
        for key in ("TEXCOORD_0", "TEXCOORD_1"):
            if key in prim["attributes"]:
                attrs[key] = bld.accessor(accessor(src.gltf, src.bin, prim["attributes"][key]).astype(np.float32), "VEC2", 34962)
        jtype = np.uint16 if jidx.max() > 255 else np.uint8
        attrs["JOINTS_0"] = bld.accessor(jidx.astype(jtype), "VEC4", 34962)
        attrs["WEIGHTS_0"] = bld.accessor(w.astype(np.float32), "VEC4", 34962)
        idx = accessor(src.gltf, src.bin, prim["indices"]).ravel()
        new_prim = {"attributes": attrs, "indices": bld.accessor(idx.astype(np.uint32), "SCALAR", 34963),
                    "material": prim.get("material", 0), "mode": prim.get("mode", 4)}
        deltas = expression_deltas(src, prim, head_cm)
        names = list(deltas)
        if names:
            new_prim["targets"] = [{"POSITION": bld.accessor(deltas[n].astype(np.float32), "VEC3", 34962, minmax=True)}
                                   for n in names]
        new_mesh = {"name": src.gltf["materials"][prim.get("material", 0)]["name"], "primitives": [new_prim]}
        if names:
            new_mesh["weights"] = [0.0] * len(names)
            new_mesh["extras"] = {"targetNames": names}
        g["meshes"].append(new_mesh)
        node_index = len(nodes)
        nodes.append({"name": f"Mesh_{new_mesh['name']}", "mesh": mi, "skin": 0})
        nodes[0]["children"].append(node_index)
        mesh_nodes.append(node_index)
        for ti, n in enumerate(names):
            expr_binds.setdefault(n, []).append({"node": node_index, "index": ti, "weight": 1.0})
        print(f"mesh {mi} {new_mesh['name']}: {len(pos)} verts, morphs {names}")

    g["nodes"] = nodes
    g["scenes"] = [{"name": "Scene", "nodes": [0]}]
    g["scene"] = 0

    # VRMC_vrm
    head_t = t_rest[src.joint("Bip001-Head")][:3, 3]
    eye_mid = (t_rest[src.joint("Bon_eyeball_L")][:3, 3] + t_rest[src.joint("Bon_eyeball_R")][:3, 3]) / 2
    preset_names = {"happy", "angry", "sad", "relaxed", "surprised", "aa", "ih", "ou", "ee", "oh",
                    "blink", "blinkLeft", "blinkRight"}
    preset, custom = {}, {}
    for name, binds in expr_binds.items():
        e = {"morphTargetBinds": binds, "isBinary": False, "overrideBlink": "none", "overrideLookAt": "none",
             "overrideMouth": "none"}
        e.update(face_poses.OVERRIDES.get(name, {}))
        (preset if name in preset_names else custom)[name] = e
    vrm = {
        "specVersion": "1.0",
        "meta": {
            "name": "Esper Zero (AIRA Next P1)",
            "version": "p1",
            "authors": ["Original character: Neverness to Everness (Hotta Studio)",
                        "Sketchfab upload: Jun Hungry", "VRM conversion: AIRA Next P1 tools"],
            "copyrightInformation": "Character and model belong to their rights holders. Personal, non-distributed use only.",
            "references": ["https://sketchfab.com/3d-models/esper-zero-neverness-to-everness-1ada850ff2de4d3d8a317052c2144a88"],
            "licenseUrl": "https://vrm.dev/licenses/1.0/",
            "avatarPermission": "onlyAuthor",
            "allowExcessivelyViolentUsage": False,
            "allowExcessivelySexualUsage": False,
            "commercialUsage": "personalNonProfit",
            "allowPoliticalOrReligiousUsage": False,
            "allowAntisocialOrHateUsage": False,
            "creditNotation": "required",
            "allowRedistribution": False,
            "modification": "prohibited",
        },
        "humanoid": {"humanBones": {h: {"node": node_of[j]} for h, j in human_joint.items()}},
        "firstPerson": {"meshAnnotations": [{"node": n, "type": "auto"} for n in mesh_nodes]},
        "lookAt": {
            "offsetFromHeadBone": [round(float(x), 4) for x in eye_mid - head_t],
            "type": "bone",
            "rangeMapHorizontalInner": {"inputMaxValue": 90.0, "outputScale": 8.0},
            "rangeMapHorizontalOuter": {"inputMaxValue": 90.0, "outputScale": 12.0},
            "rangeMapVerticalDown": {"inputMaxValue": 90.0, "outputScale": 8.0},
            "rangeMapVerticalUp": {"inputMaxValue": 90.0, "outputScale": 8.0},
        },
        "expressions": {"preset": preset, "custom": custom},
    }

    # VRMC_springBone
    colliders, groups = [], []

    def sphere(base, offset, radius):
        colliders.append({"node": node_of[src.joint(base)], "shape": {"sphere": {"offset": offset, "radius": radius}}})
        return len(colliders) - 1

    def capsule(base, tail_base, radius):
        a, b = t_rest[src.joint(base)], t_rest[src.joint(tail_base)]
        tail = (np.linalg.inv(a) @ np.r_[b[:3, 3], 1])[:3]
        colliders.append({"node": node_of[src.joint(base)],
                          "shape": {"capsule": {"offset": [0, 0, 0], "radius": radius, "tail": [round(float(x), 4) for x in tail]}}})
        return len(colliders) - 1

    def surface_spheres(material, bone, heights, radius, tie_joints, skip=0.003):
        """Spheres whose front touches the clothing surface at x≈0 (measured from the T-pose mesh)."""
        pos, jidx, w = mesh_data[material]
        tie_cols = [src.joints.index(j) for j in tie_joints]
        tie_mask = np.isin(jidx, tie_cols) & (w > 0.05)
        body_v = pos[~tie_mask.any(1)]
        inv = np.linalg.inv(t_rest[src.joint(bone)])
        out = []
        for y in heights:
            sel = (np.abs(body_v[:, 0]) < 0.03) & (np.abs(body_v[:, 1] - y) < 0.015)
            if not sel.any():
                continue
            front = float(body_v[sel, 2].max())
            centre = np.array([0.0, y, front - radius - skip])
            local = (inv @ np.r_[centre, 1])[:3]
            out.append(sphere(bone, [round(float(x), 4) for x in local], radius))
            print(f"  chest collider y={y:.2f}: surface z={front:.3f} -> sphere r={radius} on {bone}")
        return out

    tie_joints = [j for j in src.joints if "tie" in src.nodes[j]["name"].lower()]
    head_local = (np.linalg.inv(t_rest[src.joint("Bip001-Head")]) @ np.r_[head_t + [0, 0.07, 0.01], 1])[:3]
    # The chest used to be one capsule (Spine2->Neck, r 9 cm). Near the neck it stuck out in front of the
    # shirt (surface only 4-8 cm ahead of the spine there) and held the tie in the air. Now spheres follow
    # the measured front of the shirt.
    def behind_tie(radius=0.05, hit=0.008, margin=0.002):
        """Spheres right behind the tie bones' rest positions (fixed to the chest).

        The tie bones run 1.5-2 cm inside the cloth surface, so spheres fitted to the shirt surface pushed
        them about 2 cm forward at rest and the tie stood off the chest. Placed from the bones themselves,
        the colliders touch nothing at rest and only stop the tie from moving into the body.
        """
        names = ["Bn_r_tie_001", "Bn_r_tie_002", "Bn_r_tie_003", "Bn_r_tie_004", "Bn_r_tie_005", "Bn_r_tie_005_end"]
        pts = [t_rest[src.joint(n)][:3, 3] for n in names]
        inv = np.linalg.inv(t_rest[src.joint("Bip001-Spine2")])
        out = []
        for i in range(1, len(pts)):
            a, b = pts[i - 1], pts[i]
            d = (b - a) / np.linalg.norm(b - a)
            normal = np.array([0.0, -d[2], d[1]]) if d[1] < 0 else np.array([0.0, d[2], -d[1]])
            if normal[2] < 0:
                normal = -normal
            for p in (a, (a + b) / 2):
                centre = p - normal * (radius + hit + margin)
                local = (inv @ np.r_[centre, 1])[:3]
                out.append(sphere("Bip001-Spine2", [round(float(x), 4) for x in local], radius))
        print(f"  tie colliders: {len(out)} spheres behind the tie bones")
        return out

    def chest_grid(radius=0.04, hit=0.008, margin=0.002):
        """Spheres following the whole front of the chest (also beside the tie line).

        The centre-line spheres only guard the tie at rest; walking swings the tie sideways onto the bust,
        which stands further forward than the centre, and the tie sank into it (front view, live test).
        The tie bones run ~1.5-2 cm under the cloth surface, so each sphere's surface is placed that same
        depth under the shirt surface measured at its x/y - consistent with the rest pose, nothing is pushed.
        """
        pos, jidx, w = mesh_data["MI_player_051_mint_4"]
        tie_cols = [src.joints.index(j) for j in tie_joints]
        body_v = pos[~(np.isin(jidx, tie_cols) & (w > 0.05)).any(1)]
        bones = np.array([t_rest[src.joint(n)][:3, 3] for n in
                          ("Bn_r_tie_001", "Bn_r_tie_002", "Bn_r_tie_003", "Bn_r_tie_004", "Bn_r_tie_005")])

        def front(x, y):
            sel = (np.abs(body_v[:, 0] - x) < 0.012) & (np.abs(body_v[:, 1] - y) < 0.012)
            return float(body_v[sel, 2].max()) if sel.any() else None

        def depth(y):
            # how far the tie bones sit under the shirt surface at this height (centre line)
            by = np.clip(y, bones[:, 1].min(), bones[:, 1].max())
            bz = float(np.interp(by, bones[::-1, 1], bones[::-1, 2]))
            f = front(0.0, by)
            return max(0.0, (f - bz)) if f is not None else 0.015

        out = []
        for y in np.arange(1.17, 1.34, 0.03):
            d = depth(y)
            for x in (-0.06, -0.03, 0.03, 0.06):
                f = front(x, y)
                if f is None:
                    continue
                bone = "Bip001-Spine2" if y >= 1.18 else "Bip001-Spine1"
                centre = np.array([x, y, f - d - hit - margin - radius])
                local = (np.linalg.inv(t_rest[src.joint(bone)]) @ np.r_[centre, 1])[:3]
                out.append(sphere(bone, [round(float(v), 4) for v in local], radius))
        print(f"  chest grid colliders: {len(out)} spheres (x -6..+6 cm, y 1.17-1.33)")
        return out

    chest = behind_tie() + chest_grid() + surface_spheres("MI_player_051_mint_4", "Bip001-Spine1", np.arange(1.08, 1.17, 0.04), 0.06,
                                           tie_joints)
    body = [sphere("Bip001-Head", [round(float(x), 4) for x in head_local], 0.085),
            sphere("Bip001-Neck", [0, 0, 0], 0.045),
            capsule("Bip001-L-UpperArm", "Bip001-L-Forearm", 0.04),
            capsule("Bip001-R-UpperArm", "Bip001-R-Forearm", 0.04)] + chest
    def thigh_spheres(side, hit=0.015, margin=0.003):
        """Spheres along the thigh, sized from the measured leg mesh (radius 72-78 mm at the hip tapering to
        ~47 mm at the knee). A single 55 mm capsule let the legs sink 2-3 cm into the skirt before anything
        collided. Each sphere is also kept clear of every skirt joint at rest, so the skirt is not pushed
        out while standing (the skirt hugs the hips)."""
        thigh, calf = src.joint(f"Bip001-{side}-Thigh"), src.joint(f"Bip001-{side}-Calf")
        a, c = t_rest[thigh][:3, 3], t_rest[calf][:3, 3]
        leg_cols = [i for i, j in enumerate(src.joints)
                    if re.search(r"Thigh|Calf|legMuscle|LegMuscle|legRing|knee", src.nodes[j]["name"])
                    and f"-{side}-" in src.nodes[j]["name"] or f"_{side.lower()}_" in src.nodes[j]["name"]
                    and re.search(r"leg|Leg|knee", src.nodes[j]["name"])]
        pos, jidx, w = mesh_data["MI_player_051_mint_4"]
        leg_v = pos[(np.isin(jidx, leg_cols) & (w > 0.5)).any(1)]
        skirt = [j for j in src.joints if SPRING_PATTERN.match(src.nodes[j]["name"])
                 and re.search(r"qun|peplum", src.nodes[j]["name"])]
        skirt_joints = np.array([t_rest[j][:3, 3] for j in skirt])
        # Each skirt joint keeps its own hit radius clear at rest (front panels are "thicker", see below).
        skirt_hit = np.array([skirt_hit_radius(src.nodes[j]["name"]) for j in skirt])
        ab = c - a
        t_all = np.clip(((leg_v - a) @ ab) / (ab @ ab), 0, 1)
        d_all = np.linalg.norm(leg_v - (a + np.outer(t_all, ab)), axis=1)
        inv = np.linalg.inv(t_rest[thigh])
        out = []
        for t in (0.08, 0.22, 0.36, 0.5, 0.64, 0.78):
            centre = a + ab * t
            sel = np.abs(t_all - t) < 0.07
            measured = float(np.median(d_all[sel])) if sel.any() else 0.06
            clear = float(np.min(np.linalg.norm(skirt_joints - centre, axis=1) - skirt_hit)) - margin
            radius = max(0.02, min(measured * 0.95, clear))
            local = (inv @ np.r_[centre, 1])[:3]
            out.append(sphere(f"Bip001-{side}-Thigh", [round(float(x), 4) for x in local], round(radius, 4)))
            print(f"  {side} thigh collider t={t:.2f}: measured r {measured * 1000:.0f} mm, clear {clear * 1000:.0f} mm"
                  f" -> {radius * 1000:.0f} mm")
        return out

    legs = thigh_spheres("L") + thigh_spheres("R")
    groups.append({"name": "body", "colliders": body})
    groups.append({"name": "legs", "colliders": legs})
    springs = []
    for chain in spring_chains(src, new_parent):
        if len(chain) < 2:
            continue
        name = base_name(src.nodes[chain[0]]["name"])
        is_skirt = any(k in name for k in ("qun", "peplum")) and "Tie" not in name
        is_tie = "tie" in name.lower()
        if is_tie and "qun" in name:
            # Decorative tie on the skirt: hangs and swings a little, kept off the thighs.
            params = {"hitRadius": 0.012, "stiffness": 0.8, "gravityPower": 0.3, "dragForce": 0.7}
        elif is_tie:
            # Cloth: soft, clearly weighted and well damped, so it lies on the chest, hangs below the bust
            # and trails the body slightly without fluttering.
            params = {"hitRadius": 0.008, "stiffness": 0.35, "gravityPower": 0.55, "dragForce": 0.75}
        elif is_skirt and FRONT_PANELS.match(name):
            # Front panels: ~5 cm wide but collided only at their centre joints, so their edges cut into the
            # thighs (vertex-level test: qunF, qunA, peplumA). A larger hit radius covers the width, and a
            # softer spring lets them fold over a raised thigh instead of being pulled back into it.
            params = {"hitRadius": skirt_hit_radius(name), "stiffness": 0.65, "gravityPower": 0.15, "dragForce": 0.6}
        elif is_skirt:
            # Pleated skirt: holds its shape but yields to the legs and swings a little with the hips.
            params = {"hitRadius": skirt_hit_radius(name), "stiffness": 1.0, "gravityPower": 0.12, "dragForce": 0.6}
        else:
            params = {"hitRadius": 0.012, "stiffness": 1.0, "gravityPower": 0.05, "dragForce": 0.45}
        joints = [{"node": node_of[k], "gravityDir": [0, -1, 0], **params} for k in chain]
        groups_for = [0] if not is_skirt else [1]
        if is_tie and "qun" in name:
            groups_for = [1]
        springs.append({"name": name, "joints": joints, "colliderGroups": groups_for})
    spring_ext = {"specVersion": "1.0", "colliders": colliders, "colliderGroups": groups, "springs": springs}
    g["extensions"] = {"VRMC_vrm": vrm, "VRMC_springBone": spring_ext}
    print(f"springs: {len(springs)} chains, colliders {len(colliders)}")

    # Animations
    if with_anim:
        hips = human_joint["hips"]
        hips_ancestors = set()
        p = new_parent[hips]
        while p is not None:
            hips_ancestors.add(p)
            p = new_parent[p]
        g["animations"] = []
        for anim in src.gltf["animations"]:
            # The "AIRA_Ext_*" clips of the old app were retargeted from Mixamo by a Blender script and are
            # broken in the source file (pelvis turns 110-146 deg mid-clip). They are skipped; P1 retargets
            # the original Mixamo FBX files at runtime instead.
            if "Original" not in anim["name"]:
                continue
            times, tracks = bake_clip(src, anim, a_rest, t_rest, new_parent, order, hips, hips_ancestors, src.k_frame)
            samplers, channels = [], []
            tin = bld.accessor(times.astype(np.float32).reshape(-1, 1), "SCALAR", minmax=True)
            for j, tr in tracks.items():
                for path, data in tr.items():
                    if path == "translation" and np.ptp(data, axis=0).max() < 1e-5:
                        data = data[[0, -1]] if len(data) > 1 else data
                        tin_used = bld.accessor(times[[0, -1]].astype(np.float32).reshape(-1, 1), "SCALAR", minmax=True)
                    else:
                        tin_used = tin
                    kind = "VEC4" if path == "rotation" else "VEC3"
                    samplers.append({"input": tin_used, "output": bld.accessor(data.astype(np.float32), kind),
                                     "interpolation": "LINEAR"})
                    channels.append({"sampler": len(samplers) - 1, "target": {"node": node_of[j], "path": path}})
            g["animations"].append({"name": anim["name"].replace("AIRA_", ""), "samplers": samplers, "channels": channels})
            print(f"  clip {anim['name']}: {len(times)} frames, {len(tracks)} joints")

    g["buffers"][0]["byteLength"] = len(bld.blob)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    write_glb(out_path, g, bytes(bld.blob))
    print(f"wrote {out_path}: {os.path.getsize(out_path) / 1e6:.1f} MB in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("textures")
    ap.add_argument("out")
    ap.add_argument("--no-anim", action="store_true")
    a = ap.parse_args()
    convert(a.source, a.textures, a.out, with_anim=not a.no_anim)
