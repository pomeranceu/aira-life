"""Minimal GLB reader/writer shared by the P1 analysis and conversion scripts (no third-party glTF library)."""
import json
import struct

import numpy as np

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942

COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
COUNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != 2:
        raise ValueError(f"{path} is not a glTF 2.0 binary")
    offset, gltf, binary = 12, None, b""
    while offset < length:
        chunk_len, chunk_type = struct.unpack_from("<II", data, offset)
        chunk = data[offset + 8: offset + 8 + chunk_len]
        if chunk_type == CHUNK_JSON:
            gltf = json.loads(chunk.decode("utf-8"))
        elif chunk_type == CHUNK_BIN:
            binary = chunk
        offset += 8 + chunk_len
    return gltf, binary


def write_glb(path, gltf, binary):
    js = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    binary += b"\0" * ((4 - len(binary) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", GLB_MAGIC, 2, total))
        f.write(struct.pack("<II", len(js), CHUNK_JSON) + js)
        f.write(struct.pack("<II", len(binary), CHUNK_BIN) + binary)


def accessor(gltf, binary, index):
    acc = gltf["accessors"][index]
    dtype = COMPONENT[acc["componentType"]]
    n = COUNT[acc["type"]]
    out = np.zeros((acc["count"], n), dtype=dtype)
    if "bufferView" in acc:
        view = gltf["bufferViews"][acc["bufferView"]]
        start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        item = np.dtype(dtype).itemsize * n
        stride = view.get("byteStride", item)
        if stride == item:
            out = np.frombuffer(binary, dtype=dtype, count=acc["count"] * n, offset=start).reshape(-1, n).copy()
        else:
            raw = np.frombuffer(binary, dtype=np.uint8, count=stride * (acc["count"] - 1) + item, offset=start)
            for i in range(acc["count"]):
                out[i] = np.frombuffer(raw[i * stride: i * stride + item].tobytes(), dtype=dtype)
    sparse = acc.get("sparse")
    if sparse:
        iv = gltf["bufferViews"][sparse["indices"]["bufferView"]]
        idx = np.frombuffer(binary, dtype=COMPONENT[sparse["indices"]["componentType"]], count=sparse["count"],
                            offset=iv.get("byteOffset", 0) + sparse["indices"].get("byteOffset", 0))
        vv = gltf["bufferViews"][sparse["values"]["bufferView"]]
        vals = np.frombuffer(binary, dtype=dtype, count=sparse["count"] * n,
                             offset=vv.get("byteOffset", 0) + sparse["values"].get("byteOffset", 0)).reshape(-1, n)
        out[idx] = vals
    if acc.get("normalized") and dtype != np.float32:
        out = out.astype(np.float32) / np.iinfo(dtype).max
    return out


def quat_to_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def local_matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    s = np.array(node.get("scale", [1, 1, 1]), dtype=np.float64)
    m[:3, :3] = quat_to_mat(node.get("rotation", [0, 0, 0, 1])) * s
    m[:3, 3] = node.get("translation", [0, 0, 0])
    return m


def world_matrices(gltf):
    nodes = gltf["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", []):
            parent[c] = i
    cache = {}

    def world(i):
        if i not in cache:
            local = local_matrix(nodes[i])
            cache[i] = world(parent[i]) @ local if i in parent else local
        return cache[i]

    return [world(i) for i in range(len(nodes))], parent
