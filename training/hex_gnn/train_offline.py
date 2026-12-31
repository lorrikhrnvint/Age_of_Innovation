#!/usr/bin/env python3
"""Step 2A-2：GPU/TPU bfloat16 离线蒸馏冷启动训练脚本（AOIW-v2 Hex-GNN + 4 人 Cross-Attention）。

特性：
  - 加载 Step 2A-1 导出的 float16 `.npz` 分片与 `static_topo.npz`
  - 24x 精确 4 人座位对称置换增强（零物理失真，极大提升泛化力）
  - 联合监督：4 座残差价值 Huber 损失（0.75 TD(λ) + 0.25 Q_root）+ 5d 拆解 + 10d 里程碑 + 父节点复用空间 ActionPrior KL 损失
  - Cosine LR 衰减 + AdamW + 验证集分维度 RMSE/MAE 监控 + 自动导出 C++ 可直接加载的 AOIW-v2 `.bin`
"""
from __future__ import annotations

import argparse
import glob
import os
import sys
import time
from typing import Any, Dict, List, Tuple

import numpy as np

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TRAINING_DIR = os.path.dirname(THIS_DIR)
REPO_ROOT = os.path.dirname(TRAINING_DIR)
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

import jax  # noqa: E402
import jax.numpy as jnp  # noqa: E402

from hex_gnn.model_jax import (  # noqa: E402
    count_hex_gnn_params,
    hex_gnn_forward_jax,
    init_hex_gnn_params,
    permute_board_batch_np,
    save_hex_gnn_aoiw_v2,
    spatial_prior_logits_jax,
    unpack_bits_to_norm_adj,
)


def load_hex_shards(data_dir: str) -> Tuple[np.ndarray, Dict[str, np.ndarray]]:
    topo_path = os.path.join(data_dir, "static_topo.npz")
    topo = np.load(topo_path)
    a_land = unpack_bits_to_norm_adj(topo["land_bits"])           # [81, 81]
    a_bpot = unpack_bits_to_norm_adj(topo["bridge_pot_bits"])     # [81, 81]
    static_adj2 = np.stack([a_land, a_bpot], axis=0).astype(np.float32)  # [2, 81, 81]

    shard_paths = sorted(glob.glob(os.path.join(data_dir, "shard_*.npz")))
    if not shard_paths:
        raise FileNotFoundError(f"No shard_*.npz found in {data_dir}")

    b_keys = ["hex_feat", "dyn_bits", "player_feat", "global_feat", "td_base_v", "td_base_h", "seat_meta", "seat_bd", "seat_ms"]
    p_keys = ["pri_board_idx", "pri_seat", "pri_feat96", "pri_target_hex", "pri_probs", "pri_valid"]
    acc: Dict[str, List[np.ndarray]] = {k: [] for k in (b_keys + p_keys)}

    board_offset = 0
    for sp in shard_paths:
        d = np.load(sp)
        nb = int(d["hex_feat"].shape[0])
        for k in b_keys:
            acc[k].append(d[k])
        for k in p_keys:
            arr = d[k]
            if k == "pri_board_idx":
                arr = arr.astype(np.int32) + board_offset
            acc[k].append(arr)
        board_offset += nb

    merged = {k: np.concatenate(v, axis=0) for k, v in acc.items()}
    return static_adj2, merged


def build_adj4_batch(static_adj2: np.ndarray, dyn_bits_batch: np.ndarray) -> np.ndarray:
    """组装 [B, 4, 81, 81] float32 行归一化邻接张量。"""
    bsz = dyn_bits_batch.shape[0]
    dyn_norm = unpack_bits_to_norm_adj(dyn_bits_batch)  # [B, 2, 81, 81]
    st_b = np.broadcast_to(static_adj2[None, :, :, :], (bsz, 2, 81, 81))
    return np.concatenate([st_b, dyn_norm], axis=1).astype(np.float32)


def make_board_prior_index(num_boards: int, pri_board_idx: np.ndarray) -> np.ndarray:
    """为每个盘面索引 b 映射对应的先验样本下标（无先验样本的盘面标 -1），便于联合 batch 采样。"""
    b2p = np.full((num_boards,), -1, dtype=np.int32)
    for pi in range(len(pri_board_idx)):
        bi = int(pri_board_idx[pi])
        if 0 <= bi < num_boards:
            b2p[bi] = pi
    return b2p


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline GPU/TPU training for AOIW-v2 Hex-GNN")
    parser.add_argument("--data-dir", type=str, required=True)
    parser.add_argument(
        "--base-ckpt",
        type=str,
        default=os.path.join(REPO_ROOT, "packages/bot/src/weights/aoiExpChampion.bin"),
        help="提供冻结 td50/td52 与 draft/place 权重打包进 AOIW-v2",
    )
    parser.add_argument("--out-dir", type=str, default=os.path.join(REPO_ROOT, "training/runs/hex_gnn_offline"))
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--lr", type=float, default=6e-4)
    parser.add_argument("--weight-decay", type=float, default=1e-4)
    parser.add_argument("--res-gate-base", type=float, default=0.50)
    parser.add_argument("--res-scale-exp", type=float, default=1.00)
    parser.add_argument("--val-ratio", type=float, default=0.05)
    parser.add_argument("--no-bf16", action="store_true")
    parser.add_argument("--seed", type=int, default=20261229)
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    use_bf16 = (not args.no_bf16) and (jax.default_backend() != "cpu")
    print(f"[hex_train] JAX backend={jax.default_backend()} devices={len(jax.devices())} bf16={use_bf16}", flush=True)

    static_adj2, ds = load_hex_shards(args.data_dir)
    n_boards = int(ds["hex_feat"].shape[0])
    n_pris = int(ds["pri_board_idx"].shape[0])
    b2p = make_board_prior_index(n_boards, ds["pri_board_idx"])
    print(f"[hex_train] Loaded {n_boards} boards ({n_boards * 4} seat labels), {n_pris} spatial prior decisions", flush=True)

    # 按盘面尾部切分验证集（按局顺序连续，不把同一局的相邻步泄露进验证集！）
    n_val = max(32, int(round(n_boards * args.val_ratio)))
    n_train = max(32, n_boards - n_val)
    train_idx = np.arange(0, n_train, dtype=np.int32)
    val_idx = np.arange(n_train, n_boards, dtype=np.int32)

    params_np = init_hex_gnn_params(seed=args.seed)
    print(f"[hex_train] Initialized AOIW-v2 Hex-GNN params: {count_hex_gnn_params(params_np):,}", flush=True)
    params = jax.tree_util.tree_map(lambda a: jax.device_put(a.astype(jnp.float32)), params_np)
    opt_m = jax.tree_util.tree_map(jnp.zeros_like, params)
    opt_v = jax.tree_util.tree_map(jnp.zeros_like, params)
    opt_step = jnp.array(0, dtype=jnp.int32)

    def huber(diff: Any, delta: float) -> Any:
        ad = jnp.abs(diff)
        return jnp.where(ad <= delta, 0.5 * ad * ad, delta * (ad - 0.5 * delta))

    def loss_fn(p: Any, b: Dict[str, Any]) -> Tuple[Any, Dict[str, Any]]:
        b_mask = b["board_mask"]                          # [B] float32 (1.0=真实样本, 0.0=padding)
        s_mask = b_mask[:, None]                          # [B, 1]
        is_exp = b["seat_meta"][:, 0, 2]                  # [B]
        pred_v, aux_pred, hex_emb, p_tok = hex_gnn_forward_jax(
            p,
            b["hex_feat"],
            b["adj4"],
            b["player_feat"],
            b["global_feat"],
            b["td_base_v"],
            b["td_base_h"],
            is_exp,
            res_gate_base=args.res_gate_base,
            res_scale_exp=args.res_scale_exp,
            use_bfloat16=use_bf16,
        )
        # 1. 4 座联合价值 Huber Loss（归一化到 /20 量纲，严格屏蔽 padding 行）
        w_s = b["seat_meta"][:, :, 3] * s_mask            # [B, 4]
        tgt_v = b["seat_meta"][:, :, 4]                   # [B, 4]
        err_vp = (pred_v - tgt_v) * s_mask
        l_val = jnp.sum(w_s * huber(err_vp / 20.0, 1.0)) / jnp.maximum(1e-6, jnp.sum(w_s))

        # 2. 5d 拆解 + 10d R+1/R+2 里程碑辅助头
        n_valid_s = jnp.maximum(1.0, jnp.sum(s_mask) * 4.0)
        l_bd = jnp.sum(huber(aux_pred[:, :, :5] - b["seat_bd"], 0.5) * s_mask[:, :, None]) / (n_valid_s * 5.0)
        l_ms = jnp.sum(huber(aux_pred[:, :, 5:] - b["seat_ms"], 0.5) * s_mask[:, :, None]) / (n_valid_s * 10.0)

        # 3. 空间 ActionPrior KL 蒸馏（仅对有先验标签的非 padding 盘面计算）
        has_pri = b["has_pri"].astype(jnp.float32) * b_mask  # [B]
        p_seat = b["pri_seat"]                               # [B]
        b_arange = jnp.arange(hex_emb.shape[0])
        act_tok = p_tok[b_arange, p_seat]                    # [B, 192]
        logits = spatial_prior_logits_jax(
            p, hex_emb, act_tok, b["pri_feat96"], b["pri_target_hex"], use_bfloat16=use_bf16
        )  # [B, 8]
        valid_k = (jnp.arange(8)[None, :] < b["pri_valid"][:, None]).astype(jnp.float32)
        masked_l = jnp.where(valid_k > 0.5, logits, -1e9)
        log_p = jax.nn.log_softmax(masked_l, axis=-1)
        tgt_p = b["pri_probs"] * valid_k
        tgt_p = tgt_p / jnp.maximum(1e-8, jnp.sum(tgt_p, axis=-1, keepdims=True))
        kl_each = -jnp.sum(tgt_p * log_p * valid_k, axis=-1)
        l_pri = jnp.sum(kl_each * has_pri) / jnp.maximum(1.0, jnp.sum(has_pri))

        # 4. 基础残差轻微正则（防极端过拟合，不锁死提升空间）
        delta_base = (pred_v - b["td_base_v"]) * (1.0 - is_exp[:, None]) * s_mask
        l_reg = 0.02 * jnp.sum((delta_base / 20.0) ** 2) / n_valid_s

        total = l_val + 0.35 * l_bd + 0.35 * l_ms + 0.45 * l_pri + l_reg
        rmse_vp = jnp.sqrt(jnp.sum(err_vp * err_vp) / n_valid_s)
        mae_vp = jnp.sum(jnp.abs(err_vp)) / n_valid_s
        base_err = (b["td_base_v"] - tgt_v) * s_mask
        base_rmse = jnp.sqrt(jnp.sum(base_err * base_err) / n_valid_s)
        metrics = {
            "total": total,
            "l_val": l_val,
            "l_pri": l_pri,
            "rmse_vp": rmse_vp,
            "mae_vp": mae_vp,
            "base_rmse": base_rmse,
        }
        return total, metrics

    grad_fn = jax.value_and_grad(loss_fn, has_aux=True)

    @jax.jit
    def train_step(p: Any, m: Any, v: Any, step: Any, lr_t: Any, batch: Dict[str, Any]) -> Tuple[Any, Any, Any, Any, Dict[str, Any]]:
        (_, metrics), grads = grad_fn(p, batch)
        # Global gradient norm clip = 2.0 (避免长加法链，一次性 stack 归约)
        sq_norms = jnp.stack([jnp.sum(g * g) for g in jax.tree_util.tree_leaves(grads)])
        g_norm = jnp.sqrt(jnp.sum(sq_norms))
        clip_s = jnp.minimum(1.0, 2.0 / jnp.maximum(1e-6, g_norm))
        grads = jax.tree_util.tree_map(lambda g: g * clip_s, grads)

        step1 = step + 1
        b1, b2, eps = 0.9, 0.999, 1e-8
        m1 = jax.tree_util.tree_map(lambda mi, gi: b1 * mi + (1.0 - b1) * gi, m, grads)
        v1 = jax.tree_util.tree_map(lambda vi, gi: b2 * vi + (1.0 - b2) * (gi * gi), v, grads)
        bc1 = 1.0 - (b1 ** step1)
        bc2 = 1.0 - (b2 ** step1)
        wd = float(args.weight_decay)

        def upd(pi: Any, mi: Any, vi: Any) -> Any:
            mh = mi / bc1
            vh = vi / bc2
            dec = wd * pi if pi.ndim >= 2 else 0.0
            return pi - lr_t * (mh / (jnp.sqrt(vh) + eps) + dec)

        p1 = jax.tree_util.tree_map(upd, p, m1, v1)
        return p1, m1, v1, step1, metrics

    @jax.jit
    def eval_step(p: Any, batch: Dict[str, Any]) -> Dict[str, Any]:
        _, metrics = loss_fn(p, batch)
        return metrics

    def fetch_batch(idxs: np.ndarray, augment: bool, rng: np.random.RandomState, pad_to: int = 0) -> Dict[str, np.ndarray]:
        real_len = len(idxs)
        if pad_to > real_len:
            pad_ids = np.repeat(idxs[-1], pad_to - real_len)
            full_idxs = np.concatenate([idxs, pad_ids], axis=0)
            b_mask = np.concatenate([np.ones((real_len,), dtype=np.float32), np.zeros((pad_to - real_len,), dtype=np.float32)], axis=0)
        else:
            full_idxs = idxs
            b_mask = np.ones((real_len,), dtype=np.float32)

        p_ids = b2p[full_idxs]
        has_p = (p_ids >= 0).astype(np.float32) * b_mask
        safe_p = np.maximum(0, p_ids)
        b_np: Dict[str, np.ndarray] = {
            "board_mask": b_mask,
            "hex_feat": ds["hex_feat"][full_idxs].astype(np.float32),
            "adj4": build_adj4_batch(static_adj2, ds["dyn_bits"][full_idxs]),
            "player_feat": ds["player_feat"][full_idxs].astype(np.float32),
            "global_feat": ds["global_feat"][full_idxs].astype(np.float32),
            "td_base_v": ds["td_base_v"][full_idxs].astype(np.float32),
            "td_base_h": ds["td_base_h"][full_idxs].astype(np.float32),
            "seat_meta": ds["seat_meta"][full_idxs].astype(np.float32),
            "seat_bd": ds["seat_bd"][full_idxs].astype(np.float32),
            "seat_ms": ds["seat_ms"][full_idxs].astype(np.float32),
            "has_pri": has_p,
            "pri_seat": ds["pri_seat"][safe_p].astype(np.int32) if n_pris > 0 else np.zeros((len(full_idxs),), dtype=np.int32),
            "pri_feat96": ds["pri_feat96"][safe_p].astype(np.float32) if n_pris > 0 else np.zeros((len(full_idxs), 8, 96), dtype=np.float32),
            "pri_target_hex": ds["pri_target_hex"][safe_p].astype(np.int32) if n_pris > 0 else np.full((len(full_idxs), 8), -1, dtype=np.int32),
            "pri_probs": ds["pri_probs"][safe_p].astype(np.float32) if n_pris > 0 else np.full((len(full_idxs), 8), 0.125, dtype=np.float32),
            "pri_valid": ds["pri_valid"][safe_p].astype(np.int32) if n_pris > 0 else np.full((len(full_idxs),), 2, dtype=np.int32),
        }
        if augment:
            b_np = permute_board_batch_np(b_np, rng)
        return b_np

    rng = np.random.RandomState(args.seed)
    steps_per_epoch = max(1, n_train // args.batch_size)
    total_steps = max(1, args.epochs * steps_per_epoch)
    best_val_rmse = 1e9
    best_ckpt = os.path.join(args.out_dir, "hex_gnn_best.bin")
    latest_ckpt = os.path.join(args.out_dir, "hex_gnn_latest.bin")

    cur_step = 0
    for ep in range(1, args.epochs + 1):
        t0 = time.time()
        perm_idx = rng.permutation(train_idx)
        tr_losses, tr_rmses, tr_pris = [], [], []
        for si in range(steps_per_epoch):
            cur_step += 1
            cos_f = 0.5 * (1.0 + np.cos(np.pi * (cur_step - 1) / max(1, total_steps)))
            lr_now = float(args.lr * (0.05 + 0.95 * cos_f))
            batch_ids = perm_idx[si * args.batch_size : (si + 1) * args.batch_size]
            if len(batch_ids) == 0:
                continue
            b_np = fetch_batch(batch_ids, augment=True, rng=rng, pad_to=args.batch_size)
            params, opt_m, opt_v, opt_step, m = train_step(params, opt_m, opt_v, opt_step, jnp.array(lr_now, dtype=jnp.float32), b_np)
            tr_losses.append(float(m["total"]))
            tr_rmses.append(float(m["rmse_vp"]))
            tr_pris.append(float(m["l_pri"]))

        # 验证集评估（固定补齐到 args.batch_size，杜绝尾块二次 XLA JIT 重编译！）
        val_rmses, val_maes, val_base_rmses, val_pris, val_ws = [], [], [], [], []
        for vi in range(0, len(val_idx), args.batch_size):
            v_ids = val_idx[vi : vi + args.batch_size]
            vb = fetch_batch(v_ids, augment=False, rng=rng, pad_to=args.batch_size)
            vm = eval_step(params, vb)
            w_chunk = float(len(v_ids))
            val_ws.append(w_chunk)
            val_rmses.append(float(vm["rmse_vp"]) ** 2 * w_chunk)
            val_maes.append(float(vm["mae_vp"]) * w_chunk)
            val_base_rmses.append(float(vm["base_rmse"]) ** 2 * w_chunk)
            val_pris.append(float(vm["l_pri"]) * w_chunk)

        tot_vw = max(1.0, float(np.sum(val_ws)))
        v_rmse = float(np.sqrt(np.sum(val_rmses) / tot_vw))
        v_mae = float(np.sum(val_maes) / tot_vw)
        v_base = float(np.sqrt(np.sum(val_base_rmses) / tot_vw))
        v_pri = float(np.sum(val_pris) / tot_vw)
        dt = time.time() - t0
        improved = v_rmse < best_val_rmse

        p_cpu = jax.tree_util.tree_map(lambda a: np.array(jax.device_get(a), dtype=np.float32), params)
        save_hex_gnn_aoiw_v2(
            latest_ckpt,
            p_cpu,
            args.base_ckpt,
            generation=ep,
            res_gate_base=args.res_gate_base,
            res_scale_exp=args.res_scale_exp,
            extra_meta={"valRmseVp": round(v_rmse, 3), "baseRmseVp": round(v_base, 3)},
        )
        if improved:
            best_val_rmse = v_rmse
            save_hex_gnn_aoiw_v2(
                best_ckpt,
                p_cpu,
                args.base_ckpt,
                generation=ep,
                res_gate_base=args.res_gate_base,
                res_scale_exp=args.res_scale_exp,
                extra_meta={"valRmseVp": round(v_rmse, 3), "baseRmseVp": round(v_base, 3)},
            )

        print(
            f"[Epoch {ep:02d}/{args.epochs:02d} ({dt:.1f}s)] "
            f"train_loss={np.mean(tr_losses):.4f} tr_rmse={np.mean(tr_rmses):.2f} VP | "
            f"VAL rmse={v_rmse:.2f} VP (vs AoI-Value base {v_base:.2f} VP, Δ={v_rmse - v_base:+.2f}) "
            f"mae={v_mae:.2f} pri_kl={v_pri:.3f}" + (" *BEST*" if improved else ""),
            flush=True,
        )


if __name__ == "__main__":
    main()
