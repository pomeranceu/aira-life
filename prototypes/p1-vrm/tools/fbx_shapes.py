"""Blend shapes from the original FBX, mapped onto the vertices of the glTF meshes.

Matching key per glTF vertex: (position, uv). FBX stores UVs per polygon-vertex, so every
(control point, uv) pair seen in the FBX mesh is a candidate. Using the UV keeps the upper and lower
lip apart even where they share a position while the mouth is closed.
"""
import collections

import numpy as np

from fbx_io import object_name, read_fbx


def _layer(geom, layer_name, data_name, index_name):
    el = geom.find(layer_name)
    if el is None:
        return None, None, None
    values = el.find(data_name).props[0]
    idx = el.find(index_name)
    mapping = el.find("MappingInformationType").props[0]
    return values, (idx.props[0] if idx is not None else None), mapping


def load_fbx_shapes(path):
    root, version = read_fbx(path)
    objects = root.find("Objects")
    geoms = {g.props[0]: g for g in objects.find_all("Geometry")}
    mesh = next(g for g in geoms.values() if g.props[2] == "Mesh")
    verts = mesh.find("Vertices").props[0].reshape(-1, 3)
    pvi = mesh.find("PolygonVertexIndex").props[0]
    cp_of_pv = np.where(pvi < 0, -pvi - 1, pvi)
    uv, uv_index, uv_map = _layer(mesh, "LayerElementUV", "UV", "UVIndex")
    uv = uv.reshape(-1, 2)
    if uv_map == "ByPolygonVertex":
        pv_uv = uv[uv_index] if uv_index is not None else uv
    elif uv_map in ("ByControlPoint", "ByVertice", "ByVertex"):
        pv_uv = uv[cp_of_pv] if uv_index is None else uv[uv_index[cp_of_pv]]
    else:
        raise ValueError(f"UV mapping {uv_map}")

    # Shape geometry -> channel name via connections (shape -> BlendShapeChannel).
    deformers = {d.props[0]: d for d in objects.find_all("Deformer")}
    parent_of = {}
    for c in root.find("Connections").children:
        if c.props[0] == "OO":
            parent_of.setdefault(c.props[1], []).append(c.props[2])
    shapes = {}
    for gid, g in geoms.items():
        if g.props[2] != "Shape":
            continue
        channel = next((deformers[p] for p in parent_of.get(gid, []) if p in deformers), None)
        name = object_name(channel.props[1]) if channel is not None else object_name(g.props[1])
        idx = g.find("Indexes").props[0]
        delta = g.find("Vertices").props[0].reshape(-1, 3)
        shapes[name] = (idx, delta)
    # FBX here is Z-up; glTF is Y-up: (x, y, z)_gltf = (x, z, -y)_fbx. Shape deltas are directions, same swap.
    zup = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], axis=1)
    verts = zup(verts)
    shapes = {k: (idx, zup(d)) for k, (idx, d) in shapes.items()}
    return {"version": version, "verts": verts, "cp_of_pv": cp_of_pv, "pv_uv": pv_uv, "shapes": shapes,
            "name": object_name(mesh.props[1])}


def build_index(fbx, decimals=3, uv_decimals=3, flip_v=True):
    """(rounded position, rounded uv) -> control point index."""
    pos = np.round(fbx["verts"][fbx["cp_of_pv"]], decimals)
    uv = fbx["pv_uv"].copy()
    if flip_v:
        uv[:, 1] = 1.0 - uv[:, 1]
    uv = np.round(uv, uv_decimals)
    table = {}
    ambiguous = 0
    for p, u, cp in zip(map(tuple, pos), map(tuple, uv), fbx["cp_of_pv"]):
        key = p + u
        prev = table.get(key)
        if prev is not None and prev != cp:
            ambiguous += 1
        table[key] = int(cp)
    by_pos = collections.defaultdict(set)
    for p, cp in zip(map(tuple, pos), fbx["cp_of_pv"]):
        by_pos[p].add(int(cp))
    return table, by_pos, ambiguous


def map_vertices(positions, uvs, table, by_pos, decimals=3, uv_decimals=3):
    """Control point for each glTF vertex; -1 where nothing matched."""
    out = np.full(len(positions), -1, dtype=np.int64)
    pos = np.round(positions, decimals)
    uv = np.round(uvs, uv_decimals)
    stats = collections.Counter()
    for i, (p, u) in enumerate(zip(map(tuple, pos), map(tuple, uv))):
        cp = table.get(p + u)
        if cp is not None:
            out[i] = cp
            stats["pos+uv"] += 1
            continue
        cands = by_pos.get(p)
        if cands and len(cands) == 1:
            out[i] = next(iter(cands))
            stats["pos only"] += 1
        elif cands:
            stats["ambiguous"] += 1
        else:
            stats["none"] += 1
    return out, stats


def dense_delta(shape, n_cp):
    idx, delta = shape
    d = np.zeros((n_cp, 3), dtype=np.float64)
    d[idx] = delta
    return d
