"""Reader for binary FBX 7.x (node tree + properties), enough to pull out geometry and blend shapes.

Format: 27-byte header, then node records
  endOffset, numProperties, propertyListLen (uint32; uint64 from version 7500), nameLen (uint8), name,
  properties, nested records, terminated by a null record.
Array properties may be zlib-compressed (encoding 1).
"""
import struct
import zlib

import numpy as np

_ARRAY = {b"f": np.float32, b"d": np.float64, b"l": np.int64, b"i": np.int32, b"b": np.bool_}


class Node:
    __slots__ = ("name", "props", "children")

    def __init__(self, name, props, children):
        self.name, self.props, self.children = name, props, children

    def find(self, name):
        return next((c for c in self.children if c.name == name), None)

    def find_all(self, name):
        return [c for c in self.children if c.name == name]

    def __repr__(self):
        return f"Node({self.name}, {[p if not isinstance(p, np.ndarray) else p.shape for p in self.props][:4]})"


def _read_prop(data, o):
    t = data[o:o + 1]
    o += 1
    if t == b"Y":
        return struct.unpack_from("<h", data, o)[0], o + 2
    if t == b"C":
        return data[o] != 0, o + 1
    if t == b"I":
        return struct.unpack_from("<i", data, o)[0], o + 4
    if t == b"F":
        return struct.unpack_from("<f", data, o)[0], o + 4
    if t == b"D":
        return struct.unpack_from("<d", data, o)[0], o + 8
    if t == b"L":
        return struct.unpack_from("<q", data, o)[0], o + 8
    if t in _ARRAY:
        length, encoding, clen = struct.unpack_from("<III", data, o)
        o += 12
        raw = data[o:o + clen]
        if encoding == 1:
            raw = zlib.decompress(raw)
        return np.frombuffer(raw, dtype=_ARRAY[t], count=length).copy(), o + clen
    if t in (b"S", b"R"):
        length = struct.unpack_from("<I", data, o)[0]
        o += 4
        raw = data[o:o + length]
        return (raw.decode("utf-8", errors="replace") if t == b"S" else raw), o + length
    raise ValueError(f"unknown FBX property type {t!r} at {o - 1}")


def _read_node(data, o, wide):
    if wide:
        end, nprops, _plen = struct.unpack_from("<QQQ", data, o)
        o += 24
    else:
        end, nprops, _plen = struct.unpack_from("<III", data, o)
        o += 12
    name_len = data[o]
    o += 1
    if end == 0:
        return None, o + name_len
    name = data[o:o + name_len].decode("ascii", errors="replace")
    o += name_len
    props = []
    for _ in range(nprops):
        p, o = _read_prop(data, o)
        props.append(p)
    children = []
    null_len = 25 if wide else 13
    while o < end:
        if end - o == null_len and not any(data[o:end]):
            o = end
            break
        child, o = _read_node(data, o, wide)
        if child is None:
            break
        children.append(child)
    return Node(name, props, children), end


def read_fbx(path):
    data = open(path, "rb").read()
    if not data.startswith(b"Kaydara FBX Binary"):
        raise ValueError("not a binary FBX")
    version = struct.unpack_from("<I", data, 23)[0]
    wide = version >= 7500
    o, top = 27, []
    while o < len(data):
        node, o = _read_node(data, o, wide)
        if node is None:
            break
        top.append(node)
    return Node("root", [], top), version


def object_name(prop):
    """FBX object names look like 'name\\x00\\x01Class'."""
    return prop.split("\x00\x01")[0] if isinstance(prop, str) else prop
