#!/usr/bin/env python3
"""手动离线权重导出工具（仅在用户最终选定最优扩展 AI checkpoint 后显式执行，默认绝不触碰线上 packages/bot）。

将 AOIW v1 训练检查点导出为 TypeScript @aoi/bot 兼容的 FP16 Base64 JSON bundle (aoiExpBundle.json)，
供未来上线扩展 AI 时按需加载。
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime, timezone
import json
import os
import sys
from typing import Any, Dict

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.aoiw_io import read_aoiw_bundle  # noqa: E402


def encode_f16_tensor(arr: np.ndarray) -> Dict[str, Any]:
    f16 = np.ascontiguousarray(arr, dtype="<f2")
    return {
        "dtype": "f16",
        "shape": [int(d) for d in arr.shape],
        "b64": base64.b64encode(f16.tobytes(order="C")).decode("ascii"),
    }


def export_std_mlp_spec(tensors: Dict[str, np.ndarray], prefix: str) -> Dict[str, Any]:
    in_dim = int(tensors[f"{prefix}.input_mean"].shape[0])
    blocks = []
    bi = 0
    while f"{prefix}.b{bi}.fc.weight" in tensors:
        bp = f"{prefix}.b{bi}"
        w = tensors[f"{bp}.fc.weight"]
        b = tensors[f"{bp}.fc.bias"]
        blk: Dict[str, Any] = {
            "linear": {
                "inDim": int(w.shape[1]),
                "outDim": int(w.shape[0]),
                "weight": encode_f16_tensor(w),
                "bias": encode_f16_tensor(b),
            },
            "activation": "silu",
        }
        if f"{bp}.ln.weight" in tensors:
            ln_w = tensors[f"{bp}.ln.weight"]
            blk["norm"] = {
                "dim": int(ln_w.shape[0]),
                "eps": 1e-5,
                "weight": encode_f16_tensor(ln_w),
                "bias": encode_f16_tensor(tensors[f"{bp}.ln.bias"]),
            }
        blocks.append(blk)
        bi += 1

    hw = tensors[f"{prefix}.head.weight"]
    hb = tensors[f"{prefix}.head.bias"]
    return {
        "kind": "mlp",
        "inDim": in_dim,
        "outDim": int(hw.shape[0]),
        "inputMean": encode_f16_tensor(tensors[f"{prefix}.input_mean"]),
        "inputStd": encode_f16_tensor(tensors[f"{prefix}.input_std"]),
        "blocks": blocks,
        "head": {
            "inDim": int(hw.shape[1]),
            "outDim": int(hw.shape[0]),
            "weight": encode_f16_tensor(hw),
            "bias": encode_f16_tensor(hb),
        },
    }


def export_checkpoint_to_json(checkpoint_path: str, out_json_path: str) -> Dict[str, Any]:
    tensors, meta = read_aoiw_bundle(checkpoint_path, copy=False)
    bundle = {
        "formatVersion": 1,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "generation": int(meta.get("generation", 1)),
        "resGateBase": float(meta.get("resGateBase", 0.0)),
        "resScaleExp": float(meta.get("resScaleExp", 1.0)),
        "resTower": {
            "kind": "mlp",
            "inDim": int(tensors["res.fc0.weight"].shape[1]),
            "outDim": 1,
            "blocks": [
                {
                    "linear": {
                        "inDim": int(tensors["res.fc0.weight"].shape[1]),
                        "outDim": int(tensors["res.fc0.weight"].shape[0]),
                        "weight": encode_f16_tensor(tensors["res.fc0.weight"]),
                        "bias": encode_f16_tensor(tensors["res.fc0.bias"]),
                    },
                    "norm": {
                        "dim": int(tensors["res.ln0.weight"].shape[0]),
                        "eps": 1e-5,
                        "weight": encode_f16_tensor(tensors["res.ln0.weight"]),
                        "bias": encode_f16_tensor(tensors["res.ln0.bias"]),
                    },
                    "activation": "silu",
                },
                {
                    "linear": {
                        "inDim": int(tensors["res.fc1.weight"].shape[1]),
                        "outDim": int(tensors["res.fc1.weight"].shape[0]),
                        "weight": encode_f16_tensor(tensors["res.fc1.weight"]),
                        "bias": encode_f16_tensor(tensors["res.fc1.bias"]),
                    },
                    "norm": {
                        "dim": int(tensors["res.ln1.weight"].shape[0]),
                        "eps": 1e-5,
                        "weight": encode_f16_tensor(tensors["res.ln1.weight"]),
                        "bias": encode_f16_tensor(tensors["res.ln1.bias"]),
                    },
                    "activation": "silu",
                },
            ],
            "head": {
                "inDim": int(tensors["res.head.weight"].shape[1]),
                "outDim": 1,
                "weight": encode_f16_tensor(tensors["res.head.weight"]),
                "bias": encode_f16_tensor(tensors["res.head.bias"]),
            },
        },
        "actionPriorNet": {
            "kind": "mlp",
            "inDim": int(tensors["prior.fc0.weight"].shape[1]),
            "outDim": 1,
            "blocks": [
                {
                    "linear": {
                        "inDim": int(tensors["prior.fc0.weight"].shape[1]),
                        "outDim": int(tensors["prior.fc0.weight"].shape[0]),
                        "weight": encode_f16_tensor(tensors["prior.fc0.weight"]),
                        "bias": encode_f16_tensor(tensors["prior.fc0.bias"]),
                    },
                    "norm": {
                        "dim": int(tensors["prior.ln0.weight"].shape[0]),
                        "eps": 1e-5,
                        "weight": encode_f16_tensor(tensors["prior.ln0.weight"]),
                        "bias": encode_f16_tensor(tensors["prior.ln0.bias"]),
                    },
                    "activation": "silu",
                }
            ],
            "head": {
                "inDim": int(tensors["prior.head.weight"].shape[1]),
                "outDim": 1,
                "weight": encode_f16_tensor(tensors["prior.head.weight"]),
                "bias": encode_f16_tensor(tensors["prior.head.bias"]),
            },
        },
        "draftNetExp": export_std_mlp_spec(tensors, "draft"),
        "placementNetExp": export_std_mlp_spec(tensors, "place"),
    }

    parent = os.path.dirname(os.path.abspath(out_json_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(out_json_path, "w", encoding="utf-8") as f:
        json.dump(bundle, f, indent=2)
    return bundle


def main() -> None:
    parser = argparse.ArgumentParser(description="Export trained AOIW checkpoint to @aoi/bot FP16 JSON bundle")
    parser.add_argument("--checkpoint", type=str, required=True, help="Input AOIW .bin checkpoint path")
    parser.add_argument(
        "--out",
        type=str,
        required=True,
        help="Output JSON path (must NOT overwrite packages/bot/src/weights/* unless --allow-bot-dir is explicitly passed)",
    )
    parser.add_argument("--allow-bot-dir", action="store_true")
    args = parser.parse_args()

    abs_out = os.path.abspath(args.out)
    bot_weights_dir = os.path.abspath(os.path.join(REPO_ROOT, "packages", "bot"))
    if abs_out.startswith(bot_weights_dir) and not args.allow_bot_dir:
        raise SystemExit(
            "Refusing to write into packages/bot without --allow-bot-dir (keep production weights isolated until final approval)."
        )

    export_checkpoint_to_json(args.checkpoint, abs_out)
    size_kb = os.path.getsize(abs_out) / 1024.0
    print(f"[export_to_bot] Exported FP16 bundle ({size_kb:.1f} KB) -> {abs_out}")


if __name__ == "__main__":
    main()
