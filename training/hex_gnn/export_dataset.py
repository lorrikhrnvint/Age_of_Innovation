#!/usr/bin/env python3
"""Step 2A-1：多线程全图 81 格动态图多样化离线数据集生成器（阿里云 192 核 c8a.48xlarge / 本地通用）。

将 V1/V2.1 冠军作为老师，多线程生成：
  - (1 - mixed_table_ratio) 比例的强强深搜自对弈
  - mixed_table_ratio 比例的混桌探索局（主力老师 + NN-Base + 高温探索 AI 同桌，防真人怪招价值幻觉）
并以紧凑 float16 分片 (.npz) 落盘，直接供 Step 2A-2 GPU 离线蒸馏训练。
"""
from __future__ import annotations

import argparse
import os
import sys
import time

import numpy as np

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TRAINING_DIR = os.path.dirname(THIS_DIR)
REPO_ROOT = os.path.dirname(TRAINING_DIR)
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.cpp_lib import get_static_hex_topo_cpp, run_hex_dataset_cpp  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Export diverse 81-hex graph dataset shards for AOIW-v2 Hex-GNN")
    parser.add_argument(
        "--teacher-ckpt",
        type=str,
        default=os.path.join(REPO_ROOT, "packages/bot/src/weights/aoiExpChampion.bin"),
    )
    parser.add_argument(
        "--base-ckpt",
        type=str,
        default=os.path.join(REPO_ROOT, "training/data/nn_base_init.bin"),
    )
    parser.add_argument("--out-dir", type=str, default=os.path.join(REPO_ROOT, "training/data/hex_ds_v2"))
    parser.add_argument("--num-games", type=int, default=15000)
    parser.add_argument("--shard-games", type=int, default=1000)
    parser.add_argument("--teacher-mode", type=str, default="gumbel128", choices=["gumbel32", "gumbel64", "gumbel128", "gumbel256"])
    parser.add_argument("--expansion-ratio", type=float, default=0.55)
    parser.add_argument("--mixed-ratio", type=float, default=0.30)
    parser.add_argument("--seed-offset", type=int, default=2000000)
    parser.add_argument("--threads", type=int, default=0)
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    threads = args.threads if args.threads > 0 else (os.cpu_count() or 8)

    # 保存静态 81 格拓扑 (A_land, A_bridge_pot) 供 GPU 训练直接加载（零重复建图）
    land_bits, bpot_bits = get_static_hex_topo_cpp()
    topo_path = os.path.join(args.out_dir, "static_topo.npz")
    np.savez(topo_path, land_bits=land_bits, bridge_pot_bits=bpot_bits)
    print(f"[hex_export] Saved static topology -> {topo_path}", flush=True)

    n_shards = (args.num_games + args.shard_games - 1) // args.shard_games
    t_all = time.time()
    total_boards = 0
    total_pris = 0

    for si in range(n_shards):
        g_start = si * args.shard_games
        g_cnt = min(args.shard_games, args.num_games - g_start)
        shard_path = os.path.join(args.out_dir, f"shard_{si:04d}.npz")
        if os.path.exists(shard_path):
            print(f"[hex_export] Shard {si + 1}/{n_shards} already exists -> skipping ({shard_path})", flush=True)
            continue

        t0 = time.time()
        batch = run_hex_dataset_cpp(
            teacher_model_path=args.teacher_ckpt,
            base_model_path=args.base_ckpt,
            num_games=g_cnt,
            teacher_mode=args.teacher_mode,
            seed_offset=args.seed_offset + g_start,
            expansion_ratio=args.expansion_ratio,
            mixed_table_ratio=args.mixed_ratio,
            num_threads=threads,
        )
        nb = int(batch["hex_feat"].shape[0])
        np_cnt = int(batch["pri_board_idx"].shape[0])
        total_boards += nb
        total_pris += np_cnt

        # 以 float16 紧凑落盘（每万局约 2.5~3.5 GB，完全装进 Colab A100 / 阿里云内存）
        np.savez_compressed(
            shard_path,
            hex_feat=batch["hex_feat"].astype(np.float16),
            dyn_bits=batch["dyn_bits"],
            player_feat=batch["player_feat"].astype(np.float16),
            global_feat=batch["global_feat"].astype(np.float16),
            td_base_v=batch["td_base_v"].astype(np.float32),
            td_base_h=batch["td_base_h"].astype(np.float16),
            seat_meta=batch["seat_meta"].astype(np.float32),
            seat_bd=batch["seat_bd"].astype(np.float32),
            seat_ms=batch["seat_ms"].astype(np.float32),
            pri_board_idx=batch["pri_board_idx"].astype(np.int32),
            pri_seat=batch["pri_seat"].astype(np.uint8),
            pri_feat96=batch["pri_feat96"].astype(np.float16),
            pri_target_hex=batch["pri_target_hex"].astype(np.int8),
            pri_probs=batch["pri_probs"].astype(np.float32),
            pri_valid=batch["pri_valid"].astype(np.int32),
        )
        dt = time.time() - t0
        mb = os.path.getsize(shard_path) / (1024 * 1024)
        print(
            f"[hex_export] Shard {si + 1:02d}/{n_shards:02d} ({g_cnt}g, {dt:.1f}s, {g_cnt / max(0.1, dt):.2f} g/s) | "
            f"boards={nb} pris={np_cnt} size={mb:.1f}MB -> {shard_path}",
            flush=True,
        )

    print(
        f"[hex_export] DONE! total_boards={total_boards} total_pris={total_pris} elapsed={(time.time() - t_all) / 60:.1f} min",
        flush=True,
    )


if __name__ == "__main__":
    main()
