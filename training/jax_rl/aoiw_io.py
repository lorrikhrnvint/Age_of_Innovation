"""AOIW v1 二进制张量包读写工具（与 TS exportBaseWeights.ts / exportColdStart.ts 及 C++20 simd_nn.cpp 100% 兼容）。

二进制格式（小端序）：
  - Magic: 4 bytes b"AOIW"
  - Version: uint32 = 1
  - HeaderLen: uint32 (UTF-8 JSON header 字节数，空格填充对齐至 4 字节边界)
  - HeaderJSON: {"tensors": [{"name", "shape", "offsetBytes", "lengthFloats"}], "meta": {...}}
  - Payload: 连续排布的 IEEE754 float32 张量数据
"""
from __future__ import annotations

import json
import os
import struct
from typing import Any, Dict, List, Tuple

import numpy as np


def read_aoiw_bundle(path: str, copy: bool = True) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    """读取 AOIW v1 文件，返回 (tensors_dict, meta_dict)。"""
    with open(path, "rb") as f:
        raw = f.read()
    if len(raw) < 12 or raw[:4] != b"AOIW":
        raise ValueError(f"Invalid AOIW file magic in {path}")
    version, header_len = struct.unpack_from("<II", raw, 4)
    if version != 1 or 12 + header_len > len(raw):
        raise ValueError(f"Unsupported AOIW version={version} or corrupt header_len={header_len}")

    header_str = raw[12 : 12 + header_len].decode("utf-8")
    header = json.loads(header_str)
    payload_base = 12 + header_len

    tensors: Dict[str, np.ndarray] = {}
    for ent in header.get("tensors", []):
        name = str(ent["name"])
        shape = tuple(int(d) for d in ent["shape"])
        offset_bytes = int(ent["offsetBytes"])
        length_floats = int(ent["lengthFloats"])
        byte_start = payload_base + offset_bytes
        byte_end = byte_start + length_floats * 4
        if byte_end > len(raw):
            raise ValueError(f"Tensor {name} exceeds payload size in {path}")
        arr = np.frombuffer(raw, dtype="<f4", count=length_floats, offset=byte_start).reshape(shape)
        tensors[name] = np.array(arr, dtype=np.float32, copy=True) if copy else arr

    meta = dict(header.get("meta", {}))
    return tensors, meta


def write_aoiw_bundle(
    path: str,
    tensors: Dict[str, np.ndarray],
    meta: Dict[str, Any],
    tensor_order: List[str] | None = None,
) -> None:
    """将 (tensors_dict, meta_dict) 写为 AOIW v1 二进制文件。"""
    names = tensor_order if tensor_order is not None else list(tensors.keys())
    prepared: List[Tuple[str, Tuple[int, ...], np.ndarray]] = []
    entries: List[Dict[str, Any]] = []
    byte_cursor = 0

    for name in names:
        arr = np.ascontiguousarray(tensors[name], dtype="<f4")
        shape = tuple(int(d) for d in arr.shape)
        n_floats = int(arr.size)
        entries.append(
            {
                "name": name,
                "shape": list(shape),
                "offsetBytes": byte_cursor,
                "lengthFloats": n_floats,
            }
        )
        prepared.append((name, shape, arr))
        byte_cursor += n_floats * 4

    header_obj = {"tensors": entries, "meta": meta}
    header_bytes = json.dumps(header_obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    rem = len(header_bytes) % 4
    if rem != 0:
        header_bytes = header_bytes + (b" " * (4 - rem))

    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)

    tmp_path = path + ".tmp"
    with open(tmp_path, "wb") as f:
        f.write(b"AOIW")
        f.write(struct.pack("<II", 1, len(header_bytes)))
        f.write(header_bytes)
        for _, _, arr in prepared:
            f.write(arr.tobytes(order="C"))
    os.replace(tmp_path, path)
