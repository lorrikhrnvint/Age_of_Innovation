#!/usr/bin/env python3
"""纯 Python 零 Node.js 依赖生成 bit-exact 的原版 NN-Base 初始权重包 (nn_base_init.bin)。

直接读取仓库内已提交的：
  - packages/bot/src/weights/aoiValue.json (td50 + td52)
  - packages/bot/src/weights/bgaNeural.json (draftNet 180d->232d + placementNet 68d->80d)
并以零初始化末层的 ResTower (736->256->128->1) 与 ActionPriorMLP (96->64->1) 封装为 AOIW-v1。
适用于 Colab / Kaggle TPU VM 等不含 Node.js 24 的云端训练环境。
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import sys
from typing import Any, Dict

import numpy as np

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TRAINING_DIR = os.path.dirname(THIS_DIR)
REPO_ROOT = os.path.dirname(TRAINING_DIR)
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.aoiw_io import write_aoiw_bundle  # noqa: E402


def _decode_encoded_tensor(spec: Any, expected_len: int) -> np.ndarray:
    if isinstance(spec, list):
        arr = np.asarray(spec, dtype=np.float32)
    elif isinstance(spec, dict) and "b64" in spec:
        raw = base64.b64decode(spec["b64"])
        dtype = spec.get("dtype", "f32")
        if dtype == "f16":
            arr = np.frombuffer(raw, dtype="<f2").astype(np.float32)
        elif dtype == "f32":
            arr = np.frombuffer(raw, dtype="<f4").astype(np.float32)
        else:
            raise ValueError(f"Unsupported tensor dtype: {dtype}")
    else:
        raise ValueError(f"Unsupported EncodedTensor format: {type(spec)}")
    if arr.size != expected_len:
        raise ValueError(f"Decoded length {arr.size} != expected {expected_len}")
    return arr.copy()


def _extract_aoi_value(aoi_value_json: str) -> Dict[str, np.ndarray]:
    with open(aoi_value_json, "r", encoding="utf-8") as f:
        raw_models = json.load(f)
    if len(raw_models) < 2:
        raise ValueError(f"Expected 2 models in {aoi_value_json}, got {len(raw_models)}")

    out: Dict[str, np.ndarray] = {}
    for m_idx, prefix in enumerate(("td50", "td52")):
        m = raw_models[m_idx]
        out[f"{prefix}.offset"] = np.asarray(m["offset"][:6], dtype=np.float32)
        for l_idx, layer in enumerate(m["layers"]):
            rows, cols, b64 = int(layer[0]), int(layer[1]), layer[2]
            raw = base64.b64decode(b64)
            mat = np.frombuffer(raw, dtype="<f4").reshape(rows, cols + 1)
            out[f"{prefix}.fc{l_idx}.weight"] = mat[:, :cols].copy()
            out[f"{prefix}.fc{l_idx}.bias"] = mat[:, cols].copy()
    return out


def _extract_widened_mlp(prefix: str, spec: Dict[str, Any], new_in_dim: int) -> Dict[str, np.ndarray]:
    old_in = int(spec["inDim"])
    if new_in_dim < old_in:
        raise ValueError(f"{prefix}: new_in_dim {new_in_dim} < old_in {old_in}")
    out: Dict[str, np.ndarray] = {}

    mean = np.zeros((new_in_dim,), dtype=np.float32)
    std = np.ones((new_in_dim,), dtype=np.float32)
    if spec.get("inputMean") is not None:
        mean[:old_in] = _decode_encoded_tensor(spec["inputMean"], old_in)
    if spec.get("inputStd") is not None:
        s0 = _decode_encoded_tensor(spec["inputStd"], old_in)
        std[:old_in] = np.where(s0 > 1e-6, s0, 1.0)
    out[f"{prefix}.input_mean"] = mean
    out[f"{prefix}.input_std"] = std

    for b_idx, blk in enumerate(spec["blocks"]):
        lin = blk["linear"]
        rows = int(lin["outDim"])
        old_cols = int(lin["inDim"])
        new_cols = new_in_dim if b_idx == 0 else old_cols
        w_old = _decode_encoded_tensor(lin["weight"], rows * old_cols).reshape(rows, old_cols)
        w_new = np.zeros((rows, new_cols), dtype=np.float32)
        w_new[:, :old_cols] = w_old
        out[f"{prefix}.b{b_idx}.fc.weight"] = w_new
        out[f"{prefix}.b{b_idx}.fc.bias"] = _decode_encoded_tensor(lin["bias"], rows)
        if blk.get("norm") is not None:
            dim = int(blk["norm"]["dim"])
            out[f"{prefix}.b{b_idx}.ln.weight"] = _decode_encoded_tensor(blk["norm"]["weight"], dim)
            out[f"{prefix}.b{b_idx}.ln.bias"] = _decode_encoded_tensor(blk["norm"]["bias"], dim)

    head = spec["head"]
    out[f"{prefix}.head.weight"] = _decode_encoded_tensor(
        head["weight"], int(head["outDim"]) * int(head["inDim"])
    ).reshape(int(head["outDim"]), int(head["inDim"]))
    out[f"{prefix}.head.bias"] = _decode_encoded_tensor(head["bias"], int(head["outDim"]))
    return out


def _kaiming_linear(name: str, out_dim: int, in_dim: int, rng: np.random.RandomState, zero_init: bool = False) -> Dict[str, np.ndarray]:
    if zero_init:
        w = np.zeros((out_dim, in_dim), dtype=np.float32)
    else:
        scale = float(np.sqrt(2.0 / in_dim)) * 0.5
        w = (rng.randn(out_dim, in_dim) * scale).astype(np.float32)
    b = np.zeros((out_dim,), dtype=np.float32)
    return {f"{name}.weight": w, f"{name}.bias": b}


def make_nn_base_init(
    out_path: str,
    weights_dir: str = os.path.join(REPO_ROOT, "packages", "bot", "src", "weights"),
) -> str:
    aoi_val_path = os.path.join(weights_dir, "aoiValue.json")
    bga_path = os.path.join(weights_dir, "bgaNeural.json")
    with open(bga_path, "r", encoding="utf-8") as f:
        bga = json.load(f)

    rng = np.random.RandomState(20261228)
    tensors: Dict[str, np.ndarray] = {}
    tensors.update(_extract_aoi_value(aoi_val_path))

    tensors.update(_kaiming_linear("res.fc0", 256, 736, rng, zero_init=False))
    tensors["res.ln0.weight"] = np.ones((256,), dtype=np.float32)
    tensors["res.ln0.bias"] = np.zeros((256,), dtype=np.float32)
    tensors.update(_kaiming_linear("res.fc1", 128, 256, rng, zero_init=False))
    tensors["res.ln1.weight"] = np.ones((128,), dtype=np.float32)
    tensors["res.ln1.bias"] = np.zeros((128,), dtype=np.float32)
    tensors.update(_kaiming_linear("res.head", 1, 128, rng, zero_init=True))

    tensors.update(_kaiming_linear("prior.fc0", 64, 96, rng, zero_init=False))
    tensors["prior.ln0.weight"] = np.ones((64,), dtype=np.float32)
    tensors["prior.ln0.bias"] = np.zeros((64,), dtype=np.float32)
    tensors.update(_kaiming_linear("prior.head", 1, 64, rng, zero_init=True))

    tensors.update(_extract_widened_mlp("draft", bga["draftNet"], 232))
    tensors.update(_extract_widened_mlp("place", bga["placementNet"], 80))

    meta = {
        "format": "AOIW-v1",
        "generation": 0,
        "valueDim": 512,
        "resInDim": 736,
        "actionPriorDim": 96,
        "draftDim": 232,
        "placeDim": 80,
        "resGateBase": 0,
        "resScaleExp": 1,
    }
    write_aoiw_bundle(out_path, tensors, meta)
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="纯 Python 生成原版 NN-Base AOIW-v1 权重包")
    parser.add_argument("--out", default=os.path.join(TRAINING_DIR, "data", "nn_base_init.bin"))
    args = parser.parse_args()
    out = make_nn_base_init(args.out)
    print(f"[make_base_init] Wrote {out} ({os.path.getsize(out) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
