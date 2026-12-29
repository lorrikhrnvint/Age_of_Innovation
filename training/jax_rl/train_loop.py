#!/usr/bin/env python3
"""《过去与未来》扩展 AI 三阶段训练主循环（自动适配 Colab TPU/A100 JAX 极速后端与本地 CPU NumPy 后端）。

支持三阶段无缝衔接：
  - Stage 0 (`--stage 0`)：使用 backups/aoi.sqlite 提纯的 cold_start.bin 进行监督冷启动预热
    （冻结 td50+td52 基座，训练 ResTower + AuxHead 跨轮里程碑 + ActionPriorMLP + DraftNetExp/PlacementNetExp）。
  - Stage 1 (`--stage 1`)：C++20 多线程 Gumbel64 跨轮次 MCTS 自对弈（70% 扩展局 + 30% 基础防遗忘局）+ 经验池迭代。
  - Stage 2 (`--stage 2`)：C++20 Gumbel128/256 深展望自对弈 + 双门禁评测台晋升机制：
      Gate 1 (基础防遗忘红线)：基础 4p 轮抽局 vs 冻结 NN-Base margin >= -0.50 VP；
      Gate 2 (扩展主战场晋升线)：扩展 4p 轮抽局 vs 当前 Champion margin >= +1.00 VP。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.aoiw_io import read_aoiw_bundle  # noqa: E402
from jax_rl.cpp_lib import run_arena_cpp, run_selfplay_cpp  # noqa: E402
from jax_rl.models import (  # noqa: E402
    HAS_JAX,
    JaxFusedTrainer,
    NumpyAdamW,
    get_trainable_keys,
    jax,
    load_checkpoint_aoiw,
    np_forward_td_frozen,
    np_prior_gumbel_kl_loss_and_grads,
    np_prior_pairwise_loss_and_grads,
    np_std_mlp_pairwise_loss_and_grads,
    np_std_mlp_regression_loss_and_grads,
    np_value_loss_and_grads,
    save_checkpoint_aoiw,
)


class ReplayBuffer:
    """固定容量环形经验回放池（在主机内存维护紧凑切片，训练前一次性投送 TPU HBM / GPU VRAM）。"""

    def __init__(
        self,
        max_val: int = 262144,
        max_pri: int = 131072,
        max_draft: int = 65536,
        max_place: int = 65536,
    ):
        self.caps = {
            "val": max_val,
            "pri": max_pri,
            "draft": max_draft,
            "place": max_place,
        }
        self.store: Dict[str, np.ndarray] = {}
        self.anchor: Dict[str, np.ndarray] = {}

    def _append_capped(self, key: str, arr: np.ndarray, cap: int) -> None:
        if arr.shape[0] == 0:
            return
        if key not in self.store:
            self.store[key] = arr[-cap:].copy()
            return
        merged = np.concatenate([self.store[key], arr], axis=0)
        if merged.shape[0] > cap:
            merged = merged[-cap:]
        self.store[key] = np.ascontiguousarray(merged)

    def add_selfplay_batch(self, batch: Dict[str, np.ndarray]) -> None:
        self._append_capped("val_feat", batch["val_feat"], self.caps["val"])
        self._append_capped("val_meta", batch["val_meta"], self.caps["val"])
        self._append_capped("val_bd", batch["val_bd"], self.caps["val"])
        self._append_capped("val_ms", batch["val_ms"], self.caps["val"])

        self._append_capped("pri_feat", batch["pri_feat"], self.caps["pri"])
        self._append_capped("pri_probs", batch["pri_probs"], self.caps["pri"])
        self._append_capped("pri_valid", batch["pri_valid"], self.caps["pri"])

        self._append_capped("draft_feat", batch["draft_feat"], self.caps["draft"])
        self._append_capped("draft_target", batch["draft_target"], self.caps["draft"])

        self._append_capped("place_feat", batch["place_feat"], self.caps["place"])
        self._append_capped("place_target", batch["place_target"], self.caps["place"])

    def pin_high_vp_cold_start(
        self,
        cold: Dict[str, np.ndarray],
        min_vp: float = 200.0,
        max_rows: int = 32768,
    ) -> int:
        """将终局 >= min_vp 的高手样本放入独立常驻锚点池 self.anchor（永不被自对弈 FIFO 环形池挤出）。"""
        n = cold["value.features"].shape[0]
        if n == 0:
            return 0
        final_scores = cold["value.meta"][:, 5]
        cand_idx = np.flatnonzero(final_scores >= float(min_vp))
        if cand_idx.size == 0:
            # 兜底：若极小合成测试集无 >= min_vp 样本，取最高分前 25%
            k = max(1, n // 4)
            cand_idx = np.argsort(final_scores)[-k:]
        if cand_idx.size > max_rows:
            rng = np.random.RandomState(2026)
            cand_idx = rng.choice(cand_idx, size=max_rows, replace=False)
        self.anchor["val_feat"] = np.ascontiguousarray(cold["value.features"][cand_idx])
        self.anchor["val_meta"] = np.ascontiguousarray(cold["value.meta"][cand_idx])
        self.anchor["val_bd"] = np.ascontiguousarray(cold["value.breakdown"][cand_idx])
        self.anchor["val_ms"] = np.ascontiguousarray(cold["value.milestones"][cand_idx])
        return int(cand_idx.size)

    def seed_value_from_cold_start(self, cold: Dict[str, np.ndarray], max_rows: int = 32768) -> None:
        """兼容旧接口：默认转入独立常驻高分锚点池（>= 200 VP）。"""
        self.pin_high_vp_cold_start(cold, min_vp=200.0, max_rows=max_rows)

    def sample_value_batch(
        self,
        rng: np.random.RandomState,
        batch_size: int = 512,
        anchor_ratio: float = 0.15,
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """按 (1 - anchor_ratio) 实时自对弈 + anchor_ratio 常驻高分真人锚点混合采样价值 batch。"""
        n_sp = int(self.store.get("val_feat", np.empty((0,))).shape[0])
        n_anc = int(self.anchor.get("val_feat", np.empty((0,))).shape[0])
        if n_anc == 0 or anchor_ratio <= 0.0:
            iv = rng.randint(0, n_sp, size=min(batch_size, n_sp))
            return (
                self.store["val_feat"][iv],
                self.store["val_meta"][iv],
                self.store["val_bd"][iv],
                self.store["val_ms"][iv],
            )
        k_anc = max(1, int(round(batch_size * float(anchor_ratio))))
        k_sp = max(1, batch_size - k_anc)
        isp = rng.randint(0, n_sp, size=min(k_sp, n_sp))
        ianc = rng.randint(0, n_anc, size=min(k_anc, n_anc))
        return (
            np.concatenate([self.store["val_feat"][isp], self.anchor["val_feat"][ianc]], axis=0),
            np.concatenate([self.store["val_meta"][isp], self.anchor["val_meta"][ianc]], axis=0),
            np.concatenate([self.store["val_bd"][isp], self.anchor["val_bd"][ianc]], axis=0),
            np.concatenate([self.store["val_ms"][isp], self.anchor["val_ms"][ianc]], axis=0),
        )

    def sizes(self) -> Dict[str, int]:
        return {
            "val": int(self.store.get("val_feat", np.empty((0,))).shape[0]),
            "anchor_val": int(self.anchor.get("val_feat", np.empty((0,))).shape[0]),
            "pri": int(self.store.get("pri_feat", np.empty((0,))).shape[0]),
            "draft": int(self.store.get("draft_feat", np.empty((0,))).shape[0]),
            "place": int(self.store.get("place_feat", np.empty((0,))).shape[0]),
        }


def compute_quick_arena_margin(records: np.ndarray) -> Tuple[float, float, float]:
    """从 SeatRecord 结构化数组快速计算 (candidate_margin_vp, candidate_win_share_pct, candidate_mean_vp)。"""
    n_games = len(records) // 4
    if n_games == 0:
        return 0.0, 0.0, 0.0
    reshaped = records.reshape(n_games, 4)
    margins: List[float] = []
    cand_vps: List[float] = []
    cand_wins: List[float] = []
    for g in range(n_games):
        row = reshaped[g]
        c_mask = row["is_candidate"] == 1
        b_mask = ~c_mask
        if not np.any(c_mask) or not np.any(b_mask):
            continue
        c_mean = float(np.mean(row["total_vp"][c_mask]))
        b_mean = float(np.mean(row["total_vp"][b_mask]))
        margins.append(c_mean - b_mean)
        cand_vps.extend(float(v) for v in row["total_vp"][c_mask])
        cand_wins.extend(float(w) / 12.0 for w in row["rank_share_x12"][c_mask])
    return (
        float(np.mean(margins)) if margins else 0.0,
        100.0 * float(np.mean(cand_wins)) if cand_wins else 0.0,
        float(np.mean(cand_vps)) if cand_vps else 0.0,
    )


def calibrate_cold_start_value_meta(
    params: Dict[str, np.ndarray],
    cold_tensors: Dict[str, np.ndarray],
) -> np.ndarray:
    """分轮次水平域偏移校准 (Skill-Gap Domain Calibration)：
    对齐历史真人/启发式 AI 对局均分与 AoI-Value 顶分玩家基线，使各轮次 E[calibrated_td_target - V_base] = 0，
    并对低分崩盘局降权，防止 ResTower 吸收全局负偏置。
    """
    val_feat_all = cold_tensors["value.features"]
    val_meta_cal = np.array(cold_tensors["value.meta"], dtype=np.float32, copy=True)
    v_base_all, _, _ = np_forward_td_frozen(params, val_feat_all, val_meta_cal[:, 0], val_meta_cal[:, 1])
    final_scores = val_meta_cal[:, 5]
    quality_mult = np.where(final_scores >= 135.0, 1.25, np.where(final_scores >= 115.0, 0.70, 0.15)).astype(np.float32)
    val_meta_cal[:, 3] = val_meta_cal[:, 3] * quality_mult

    raw_err = val_meta_cal[:, 4] - v_base_all
    for r_i in range(1, 7):
        rmask = (np.round(val_meta_cal[:, 0]) == r_i) & (final_scores >= 120.0)
        if np.any(rmask):
            w_r = val_meta_cal[rmask, 3]
            mean_shift = float(np.sum(raw_err[rmask] * w_r) / np.maximum(1e-8, np.sum(w_r)))
            all_r = np.round(val_meta_cal[:, 0]) == r_i
            val_meta_cal[all_r, 4] = val_meta_cal[all_r, 4] - mean_shift
    val_meta_cal[:, 4] = v_base_all + np.clip(val_meta_cal[:, 4] - v_base_all, -35.0, 35.0)
    return val_meta_cal


def calibrate_high_vp_anchor_value_meta(
    params: Dict[str, np.ndarray],
    cold_tensors: Dict[str, np.ndarray],
    min_vp: float = 200.0,
) -> np.ndarray:
    """高分常驻锚点池 (>= min_vp) 去幸存者偏差校准：
    1. 先做全量分轮次水平校准；
    2. 在 >= min_vp 子集上，按各轮纯基础局 (is_exp==0) 的平均正偏移减去选择导致的截距抬升，
       使得纯基础高分轨迹满足 E[td_target - V_base | Base, round r, >=min_vp] = 0（零乐观偏置），
       同时 100% 保留同轮次内部好坏局面结构分差、扩展机制净增益以及高手 5d 拆解/10d 里程碑！
    """
    val_meta_cal = calibrate_cold_start_value_meta(params, cold_tensors)
    val_feat_all = cold_tensors["value.features"]
    v_base_all, _, _ = np_forward_td_frozen(params, val_feat_all, val_meta_cal[:, 0], val_meta_cal[:, 1])
    hi_mask = val_meta_cal[:, 5] >= float(min_vp)
    if not np.any(hi_mask):
        return val_meta_cal

    is_base = val_meta_cal[:, 2] <= 0.5
    err = val_meta_cal[:, 4] - v_base_all
    for r_i in range(1, 7):
        r_hi = hi_mask & (np.round(val_meta_cal[:, 0]) == r_i)
        r_hi_base = r_hi & is_base
        ref_mask = r_hi_base if np.any(r_hi_base) else r_hi
        if np.any(ref_mask):
            w_r = val_meta_cal[ref_mask, 3]
            surv_shift = float(np.sum(err[ref_mask] * w_r) / np.maximum(1e-8, np.sum(w_r)))
            val_meta_cal[r_hi, 4] = val_meta_cal[r_hi, 4] - surv_shift
    val_meta_cal[hi_mask, 4] = v_base_all[hi_mask] + np.clip(
        val_meta_cal[hi_mask, 4] - v_base_all[hi_mask], -35.0, 35.0
    )
    return val_meta_cal


def run_stage0_cold_start(
    init_ckpt_path: str,
    cold_start_path: str,
    out_ckpt_path: str,
    steps: int = 600,
    batch_val: int = 512,
    batch_pri: int = 512,
    batch_setup: int = 256,
    lr: float = 1e-3,
    force_numpy: bool = False,
    seed: int = 20261228,
) -> Dict[str, Any]:
    """执行 Stage 0 真人/AI 历史高质量对局冷启动预热（含分轮次水平差距去偏校准与开局基础列严格冻结）。"""
    t0 = time.time()
    params, base_meta = load_checkpoint_aoiw(init_ckpt_path)
    init_anchor = {k: v.copy() for k, v in params.items()}
    raw_cold, cold_meta = read_aoiw_bundle(cold_start_path, copy=False)
    cold_tensors = dict(raw_cold)
    cold_tensors["value.meta"] = calibrate_cold_start_value_meta(params, cold_tensors)

    stage0_res_scale_exp = 0.35  # 冷启动保守门控，进入 Stage 1/2 自对弈后放开至 1.0
    use_jax = HAS_JAX and not force_numpy
    backend_name = f"jax ({jax.devices()[0].platform})" if use_jax else "numpy-cpu"
    print(
        f"[Stage 0] Backend={backend_name} | value={cold_tensors['value.features'].shape[0]} (domain-calibrated), "
        f"prior={cold_tensors['prior.pos'].shape[0]}, draft={cold_tensors['draft.pos'].shape[0]}, "
        f"place={cold_tensors['place.pos'].shape[0]} | steps={steps}"
    )

    history: List[Dict[str, float]] = []

    if use_jax:
        trainer = JaxFusedTrainer(
            params,
            lr=lr,
            weight_decay=1e-4,
            use_bfloat16=True,
            res_gate_base=0.0,
            res_scale_exp=1.0,
        )
        cold_dev = {k: jax.device_put(v) for k, v in cold_tensors.items()}
        chunk = max(1, min(100, steps))
        done = 0
        while done < steps:
            cur_k = min(chunk, steps - done)
            mean_l = trainer.run_stage0_scan(
                cold_dev,
                num_steps=cur_k,
                batch_val=batch_val,
                batch_pri=batch_pri,
                batch_setup=batch_setup,
                seed=seed + done,
            )
            done += cur_k
            history.append({"step": float(done), "loss": mean_l})
            print(f"  [Stage 0 JAX] step {done}/{steps} | fused_loss={mean_l:.4f} ({time.time() - t0:.1f}s)")
        params = trainer.export_numpy_params()
    else:
        opt = NumpyAdamW(get_trainable_keys(params, train_setup_nets=True), lr=lr, weight_decay=1e-4)
        rng = np.random.RandomState(seed)
        n_v = cold_tensors["value.features"].shape[0]
        n_p = cold_tensors["prior.pos"].shape[0]
        n_d = cold_tensors["draft.pos"].shape[0]
        n_pl = cold_tensors["place.pos"].shape[0]

        log_every = max(1, steps // 6)
        for st in range(1, steps + 1):
            cos_decay = 0.5 * (1.0 + np.cos(np.pi * (st - 1) / max(1, steps)))
            cur_lr = lr * (0.15 + 0.85 * float(cos_decay))

            iv = rng.randint(0, n_v, size=min(batch_val, n_v))
            ip = rng.randint(0, n_p, size=min(batch_pri, n_p))
            idrf = rng.randint(0, n_d, size=min(batch_setup, n_d))
            ipl = rng.randint(0, n_pl, size=min(batch_setup, n_pl))

            v_metrics, g_val = np_value_loss_and_grads(
                params,
                cold_tensors["value.features"][iv],
                cold_tensors["value.meta"][iv],
                cold_tensors["value.breakdown"][iv],
                cold_tensors["value.milestones"][iv],
                res_gate_base=0.0,
                res_scale_exp=1.0,
            )
            (l_pri, acc_pri), g_pri = np_prior_pairwise_loss_and_grads(
                params,
                cold_tensors["prior.pos"][ip],
                cold_tensors["prior.neg"][ip],
                cold_tensors["prior.weight"][ip],
            )
            (l_drf, acc_drf), g_drf = np_std_mlp_pairwise_loss_and_grads(
                params,
                init_anchor,
                "draft",
                cold_tensors["draft.pos"][idrf],
                cold_tensors["draft.neg"][idrf],
                cold_tensors["draft.weight"][idrf],
                base_in_dim=180,
                anchor_l2=0.25,
                exp_cols_only=True,
            )
            (l_plc, acc_plc), g_plc = np_std_mlp_pairwise_loss_and_grads(
                params,
                init_anchor,
                "place",
                cold_tensors["place.pos"][ipl],
                cold_tensors["place.neg"][ipl],
                cold_tensors["place.weight"][ipl],
                base_in_dim=68,
                anchor_l2=0.25,
                exp_cols_only=True,
            )

            all_grads: Dict[str, np.ndarray] = {}
            all_grads.update(g_val)
            all_grads.update(g_pri)
            for k, v in g_drf.items():
                all_grads[k] = 0.4 * v
            for k, v in g_plc.items():
                all_grads[k] = 0.4 * v

            opt.step(params, all_grads, lr_override=cur_lr)

            if st == 1 or st % log_every == 0 or st == steps:
                rec = {
                    "step": float(st),
                    "val_td": v_metrics["val_td"],
                    "val_bd": v_metrics["val_bd"],
                    "val_ms": v_metrics["val_ms"],
                    "val_anchor": v_metrics["val_anchor"],
                    "prior_loss": l_pri,
                    "prior_acc": acc_pri,
                    "draft_acc": acc_drf,
                    "place_acc": acc_plc,
                }
                history.append(rec)
                print(
                    f"  [Stage 0 NumPy] step {st:4d}/{steps} | td={v_metrics['val_td']:.3f} "
                    f"bd={v_metrics['val_bd']:.4f} ms={v_metrics['val_ms']:.4f} "
                    f"pri_acc={acc_pri * 100:.1f}% drf_acc={acc_drf * 100:.1f}% plc_acc={acc_plc * 100:.1f}% "
                    f"({time.time() - t0:.1f}s)"
                )

    elapsed = time.time() - t0
    save_checkpoint_aoiw(
        out_ckpt_path,
        params,
        base_meta,
        generation=1,
        res_gate_base=0.0,
        res_scale_exp=stage0_res_scale_exp,
        extra_meta={"stage": "stage0_cold_start", "steps": steps, "backend": backend_name},
    )
    print(f"[Stage 0] Saved checkpoint -> {out_ckpt_path} ({elapsed:.1f}s)")
    return {"checkpoint": out_ckpt_path, "backend": backend_name, "elapsed_sec": elapsed, "history": history}


def run_selfplay_rl_loop(
    init_ckpt_path: str,
    base_nn_path: str,
    out_dir: str,
    stage: int = 1,
    iterations: int = 20,
    games_per_iter: int = 128,
    train_steps_per_iter: int = 300,
    eval_every: int = 5,
    eval_seeds: int = 16,
    expansion_ratio: float = 0.70,
    lr: float = 5e-4,
    num_threads: int = 0,
    cold_start_path: Optional[str] = None,
    force_numpy: bool = False,
    resume: bool = False,
    res_gate_base_override: float = -1.0,
    res_scale_exp_override: float = -1.0,
    base_anchor_weight_override: float = -1.0,
    search_mode_override: str = "",
    anchor_min_vp: float = 200.0,
    anchor_mix_ratio: float = 0.15,
) -> Dict[str, Any]:
    """执行 Stage 1 (Gumbel64) 或 Stage 2 (Gumbel128/256 + 双门禁晋升) 自对弈强化学习主循环。

    resume=True 时：若 out_dir 已有 train_log_stage{n}.json / latest.bin / champion.bin，
    则从 latest.bin 与日志最后一轮的下一轮继续，保留已有 champion.bin（经验池重新积累）。
    """
    os.makedirs(out_dir, exist_ok=True)
    search_mode = search_mode_override if search_mode_override else ("gumbel64" if stage == 1 else "gumbel128")
    res_gate_base = (
        float(res_gate_base_override)
        if res_gate_base_override >= 0.0
        else (0.0 if stage == 1 else 0.05)
    )
    base_anchor_weight = (
        float(base_anchor_weight_override)
        if base_anchor_weight_override >= 0.0
        else (0.50 if res_gate_base <= 0.05 else 0.20)
    )

    params, base_meta = load_checkpoint_aoiw(init_ckpt_path)
    init_anchor = {k: v.copy() for k, v in params.items()}
    base_gen = int(base_meta.get("generation", 1))
    res_scale_exp = (
        float(res_scale_exp_override)
        if res_scale_exp_override >= 0.0
        else float(base_meta.get("resScaleExp", 0.35 if stage == 1 else 0.55))
    )
    print(
        f"[Stage {stage}] mode={search_mode} resGateBase={res_gate_base:.2f} "
        f"resScaleExp={res_scale_exp:.2f} baseAnchorW={base_anchor_weight:.2f} expRatio={expansion_ratio:.2f}",
        flush=True,
    )

    champion_path = os.path.join(out_dir, "champion.bin")
    latest_path = os.path.join(out_dir, "latest.bin")
    log_path = os.path.join(out_dir, f"train_log_stage{stage}.json")

    log_rows: List[Dict[str, Any]] = []
    start_it = 1
    can_resume = resume and all(os.path.exists(p) for p in (log_path, latest_path, champion_path))
    if can_resume:
        with open(log_path, "r", encoding="utf-8") as lf:
            log_rows = json.load(lf)
        start_it = (int(log_rows[-1]["iter"]) + 1) if log_rows else 1
        params, latest_meta = load_checkpoint_aoiw(latest_path)
        base_gen = int(latest_meta.get("generation", base_gen + start_it - 1)) - (start_it - 1)
        if res_scale_exp_override < 0.0:
            res_scale_exp = float(latest_meta.get("resScaleExp", res_scale_exp))
        print(f"[Stage {stage}] Resuming from iter {start_it} (latest={latest_path}, champion kept)", flush=True)
        if start_it > iterations:
            print(f"[Stage {stage}] Already completed {start_it - 1}/{iterations} iterations, nothing to do.", flush=True)
            return {"champion": champion_path, "latest": latest_path, "logs": log_rows}
    else:
        save_checkpoint_aoiw(
            champion_path, params, base_meta, generation=base_gen, res_gate_base=res_gate_base, res_scale_exp=res_scale_exp
        )
        save_checkpoint_aoiw(
            latest_path, params, base_meta, generation=base_gen, res_gate_base=res_gate_base, res_scale_exp=res_scale_exp
        )

    replay = ReplayBuffer()
    if cold_start_path and os.path.exists(cold_start_path) and anchor_mix_ratio > 0.0:
        raw_cold, _ = read_aoiw_bundle(cold_start_path, copy=False)
        cal_cold = dict(raw_cold)
        cal_cold["value.meta"] = calibrate_high_vp_anchor_value_meta(params, cal_cold, min_vp=anchor_min_vp)
        n_pinned = replay.pin_high_vp_cold_start(cal_cold, min_vp=anchor_min_vp, max_rows=32768)
        print(
            f"[Stage {stage}] Pinned {n_pinned} non-evictable grandmaster rows (final_vp >= {anchor_min_vp:.0f}, mix={anchor_mix_ratio:.2f})",
            flush=True,
        )

    use_jax = HAS_JAX and not force_numpy
    trainer = (
        JaxFusedTrainer(
            params,
            lr=lr,
            weight_decay=1e-4,
            use_bfloat16=True,
            res_gate_base=res_gate_base,
            res_scale_exp=res_scale_exp,
            base_anchor_weight=base_anchor_weight,
        )
        if use_jax
        else None
    )
    opt_np = (
        None
        if use_jax
        else NumpyAdamW(get_trainable_keys(params, train_setup_nets=True), lr=lr, weight_decay=1e-4)
    )

    rng = np.random.RandomState(202600 + stage + 7919 * start_it)

    for it in range(start_it, iterations + 1):
        t_it = time.time()
        seed_off = stage * 1_000_000 + it * 10_000
        sp_batch, sp_records = run_selfplay_cpp(
            champion_path,
            num_games=games_per_iter,
            search_mode=search_mode,
            opp_weight=0.28,
            gumbel_scale=0.35,
            seed_offset=seed_off,
            expansion_ratio=expansion_ratio,
            num_threads=num_threads,
        )
        t_sp = time.time() - t_it
        replay.add_selfplay_batch(sp_batch)
        sz = replay.sizes()

        t_tr0 = time.time()
        if use_jax and trainer is not None:
            replay_dev = {k: jax.device_put(v) for k, v in replay.store.items()}
            anchor_dev = {k: jax.device_put(v) for k, v in replay.anchor.items()} if replay.anchor else None
            train_loss = trainer.run_rl_scan(
                replay_dev,
                num_steps=train_steps_per_iter,
                seed=seed_off + 7,
                anchor_dev=anchor_dev,
                anchor_ratio=anchor_mix_ratio,
            )
            params = trainer.export_numpy_params()
        else:
            assert opt_np is not None
            losses_acc: List[float] = []
            for _ in range(train_steps_per_iter):
                vf_b, vm_b, vbd_b, vms_b = replay.sample_value_batch(
                    rng, batch_size=512, anchor_ratio=anchor_mix_ratio
                )
                v_m, grads = np_value_loss_and_grads(
                    params,
                    vf_b,
                    vm_b,
                    vbd_b,
                    vms_b,
                    res_gate_base=res_gate_base,
                    res_scale_exp=res_scale_exp,
                    base_anchor_weight=base_anchor_weight,
                )
                step_l = v_m["val_total"]
                if sz["pri"] > 0:
                    ip = rng.randint(0, sz["pri"], size=min(256, sz["pri"]))
                    lp, gp = np_prior_gumbel_kl_loss_and_grads(
                        params,
                        replay.store["pri_feat"][ip],
                        replay.store["pri_probs"][ip],
                        replay.store["pri_valid"][ip],
                    )
                    grads.update(gp)
                    step_l += lp
                if sz["draft"] > 0:
                    idrf = rng.randint(0, sz["draft"], size=min(128, sz["draft"]))
                    ld, gd = np_std_mlp_regression_loss_and_grads(
                        params, init_anchor, "draft", replay.store["draft_feat"][idrf], replay.store["draft_target"][idrf], 180
                    )
                    for k, v in gd.items():
                        grads[k] = 0.4 * v
                    step_l += 0.4 * ld
                if sz["place"] > 0:
                    ipl = rng.randint(0, sz["place"], size=min(128, sz["place"]))
                    lpl, gpl = np_std_mlp_regression_loss_and_grads(
                        params, init_anchor, "place", replay.store["place_feat"][ipl], replay.store["place_target"][ipl], 68
                    )
                    for k, v in gpl.items():
                        grads[k] = 0.4 * v
                    step_l += 0.4 * lpl
                opt_np.step(params, grads)
                losses_acc.append(step_l)
            train_loss = float(np.mean(losses_acc))
        t_tr = time.time() - t_tr0

        gen_now = base_gen + it
        iter_ckpt = os.path.join(out_dir, f"ckpt_s{stage}_it{it:03d}.bin")
        save_checkpoint_aoiw(
            iter_ckpt, params, base_meta, generation=gen_now, res_gate_base=res_gate_base, res_scale_exp=res_scale_exp
        )
        save_checkpoint_aoiw(
            latest_path, params, base_meta, generation=gen_now, res_gate_base=res_gate_base, res_scale_exp=res_scale_exp
        )

        exp_recs = sp_records[sp_records["is_expansion"] == 1]
        mean_sp_vp = float(np.mean(sp_records["total_vp"])) if len(sp_records) > 0 else 0.0
        unlocks_per_seat = float(np.mean(exp_recs["unlocks_used"])) if len(exp_recs) > 0 else 0.0
        max_span = int(np.max(sp_records["max_search_round_span"])) if len(sp_records) > 0 else 0

        row_info: Dict[str, Any] = {
            "stage": stage,
            "iter": it,
            "generation": gen_now,
            "selfplay_sec": round(t_sp, 2),
            "train_sec": round(t_tr, 2),
            "train_loss": round(train_loss, 4),
            "sp_mean_vp": round(mean_sp_vp, 2),
            "exp_unlocks_used": round(unlocks_per_seat, 2),
            "max_round_span": max_span,
            "replay_sizes": sz,
        }
        print(
            f"[Stage {stage} Iter {it:03d}/{iterations}] sp={games_per_iter}g/{t_sp:.1f}s "
            f"train={train_steps_per_iter}st/{t_tr:.1f}s loss={train_loss:.4f} | "
            f"mean_vp={mean_sp_vp:.1f} unlocks={unlocks_per_seat:.2f} span={max_span}",
            flush=True,
        )

        # 三门禁固定种子评测（Gate 1A 基础防遗忘 + Gate 1B 扩展裸价值防退化 + Gate 2 扩展搜索主战场晋升）
        if it % eval_every == 0 or it == iterations:
            t_ev = time.time()
            # 固定验证种子集（消除 it * 100 种子漂移带来的伪晋升）
            base_eval_mode = "one_turn" if (stage == 1 or res_gate_base > 0.05) else search_mode
            base_recs = run_arena_cpp(
                iter_ckpt,
                base_nn_path,
                num_seeds=eval_seeds,
                expansion=False,
                candidate_mode=base_eval_mode,
                candidate_legacy=False,
                baseline_mode="one_turn",
                baseline_legacy=True,
                seed_offset=900_000,
                num_threads=num_threads,
            )
            base_margin, base_win, _ = compute_quick_arena_margin(base_recs)

            # Gate 1B (Stage 2)：扩展局纯 one_turn 对比起点模型 init_ckpt_path，严防裸价值网络暗中退化
            exp_1t_margin, exp_1t_win = 0.0, 25.0
            if stage == 2:
                exp_1t_recs = run_arena_cpp(
                    iter_ckpt,
                    init_ckpt_path,
                    num_seeds=eval_seeds,
                    expansion=True,
                    candidate_mode="one_turn",
                    candidate_legacy=False,
                    baseline_mode="one_turn",
                    baseline_legacy=False,
                    baseline_opp_weight=0.28,
                    seed_offset=850_000,
                    num_threads=num_threads,
                )
                exp_1t_margin, exp_1t_win, _ = compute_quick_arena_margin(exp_1t_recs)

            opp_for_exp = champion_path if stage == 2 else base_nn_path
            opp_legacy = False if stage == 2 else True
            opp_mode = search_mode if stage == 2 else "one_turn"
            opp_w = 0.28 if stage == 2 else 0.0
            exp_arena_recs = run_arena_cpp(
                iter_ckpt,
                opp_for_exp,
                num_seeds=eval_seeds,
                expansion=True,
                candidate_mode=search_mode,
                candidate_legacy=False,
                baseline_mode=opp_mode,
                baseline_legacy=opp_legacy,
                baseline_opp_weight=opp_w,
                seed_offset=800_000,
                num_threads=num_threads,
            )
            exp_margin, exp_win, exp_vp = compute_quick_arena_margin(exp_arena_recs)

            gate1a_ok = base_margin >= -0.50
            gate1b_ok = (exp_1t_margin >= -0.50) if stage == 2 else True
            gate2_ok = exp_margin >= (1.00 if stage == 2 else 0.0)
            promoted = gate1a_ok and gate1b_ok and gate2_ok
            if promoted:
                save_checkpoint_aoiw(
                    champion_path,
                    params,
                    base_meta,
                    generation=gen_now,
                    res_gate_base=res_gate_base,
                    res_scale_exp=res_scale_exp,
                    extra_meta={"baseAnchorWeight": base_anchor_weight},
                )

            row_info.update(
                {
                    "base_margin_vs_nnbase": round(base_margin, 2),
                    "base_win_pct": round(base_win, 1),
                    "exp_1turn_margin_vs_init": round(exp_1t_margin, 2),
                    "exp_1turn_win_pct": round(exp_1t_win, 1),
                    "exp_margin": round(exp_margin, 2),
                    "exp_win_pct": round(exp_win, 1),
                    "exp_mean_vp": round(exp_vp, 2),
                    "promoted": promoted,
                }
            )
            g1b_str = f" | Exp1T vs Init: {exp_1t_margin:+.2f} VP ({exp_1t_win:.1f}%)" if stage == 2 else ""
            print(
                f"  [Triple Gate Arena ({eval_seeds * 8}g, {time.time() - t_ev:.1f}s)] "
                f"Base1T vs NN-Base: {base_margin:+.2f} VP ({base_win:.1f}%){g1b_str} | "
                f"Exp({search_mode}) vs {'Champion' if stage == 2 else 'NN-Base'}: {exp_margin:+.2f} VP ({exp_win:.1f}%, {exp_vp:.1f} VP) "
                f"-> {'PROMOTED' if promoted else 'HELD'}",
                flush=True,
            )

        log_rows.append(row_info)
        with open(log_path, "w", encoding="utf-8") as lf:
            json.dump(log_rows, lf, indent=2, ensure_ascii=False)

    return {"champion": champion_path, "latest": latest_path, "logs": log_rows}


def main() -> None:
    parser = argparse.ArgumentParser(description="Age of Innovation (Future & Past) JAX/C++20 Training Pipeline")
    parser.add_argument("--stage", type=int, choices=[0, 1, 2], required=True, help="0=ColdStart, 1=Gumbel64 RL, 2=Gumbel128/256 RL")
    parser.add_argument("--init-ckpt", type=str, default=os.path.join(REPO_ROOT, "training/data/nn_base_init.bin"))
    parser.add_argument("--base-ckpt", type=str, default=os.path.join(REPO_ROOT, "training/data/nn_base_init.bin"))
    parser.add_argument("--cold-start", type=str, default=os.path.join(REPO_ROOT, "training/data/cold_start.bin"))
    parser.add_argument("--out", type=str, default=os.path.join(REPO_ROOT, "training/checkpoints"))
    parser.add_argument("--steps", type=int, default=600, help="Stage 0 gradient steps or RL train steps/iter")
    parser.add_argument("--iters", type=int, default=20, help="Stage 1/2 RL outer iterations")
    parser.add_argument("--games-per-iter", type=int, default=128)
    parser.add_argument("--eval-every", type=int, default=5)
    parser.add_argument("--eval-seeds", type=int, default=16)
    parser.add_argument("--expansion-ratio", type=float, default=0.70)
    parser.add_argument("--lr", type=float, default=0.0)
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument("--force-numpy", action="store_true")
    parser.add_argument("--resume", action="store_true", help="Stage 1/2: continue from out_dir/latest.bin + train log")
    parser.add_argument("--res-gate-base", type=float, default=-1.0, help="Override base residual gate (e.g. 0.30 for V2 base+exp Q_root distillation)")
    parser.add_argument("--res-scale-exp", type=float, default=-1.0, help="Override expansion residual scale (default: inherit from init ckpt)")
    parser.add_argument("--base-anchor-weight", type=float, default=-1.0, help="Override L_BaseAnchor weight (auto 0.05 when res-gate-base > 0.05)")
    parser.add_argument("--search-mode", type=str, default="", choices=["", "gumbel32", "gumbel64", "gumbel128", "gumbel256"], help="Override self-play search mode")
    parser.add_argument("--anchor-min-vp", type=float, default=200.0, help="Minimum final VP for permanent non-evictable human anchor rows")
    parser.add_argument("--anchor-mix-ratio", type=float, default=0.15, help="Fraction of each value batch drawn from pinned >=anchor-min-vp pool")
    args = parser.parse_args()

    if args.stage == 0:
        out_file = args.out if args.out.endswith(".bin") else os.path.join(args.out, "ckpt_stage0.bin")
        lr = args.lr if args.lr > 0 else 1e-3
        run_stage0_cold_start(
            init_ckpt_path=args.init_ckpt,
            cold_start_path=args.cold_start,
            out_ckpt_path=out_file,
            steps=args.steps,
            lr=lr,
            force_numpy=args.force_numpy,
        )
    else:
        lr = args.lr if args.lr > 0 else (5e-4 if args.stage == 1 else 2.5e-4)
        run_selfplay_rl_loop(
            init_ckpt_path=args.init_ckpt,
            base_nn_path=args.base_ckpt,
            out_dir=args.out,
            stage=args.stage,
            iterations=args.iters,
            games_per_iter=args.games_per_iter,
            train_steps_per_iter=args.steps,
            eval_every=args.eval_every,
            eval_seeds=args.eval_seeds,
            expansion_ratio=args.expansion_ratio,
            lr=lr,
            num_threads=args.threads,
            cold_start_path=args.cold_start if args.cold_start else None,
            force_numpy=args.force_numpy,
            resume=args.resume,
            res_gate_base_override=args.res_gate_base,
            res_scale_exp_override=args.res_scale_exp,
            base_anchor_weight_override=args.base_anchor_weight,
            search_mode_override=args.search_mode,
            anchor_min_vp=args.anchor_min_vp,
            anchor_mix_ratio=args.anchor_mix_ratio,
        )


if __name__ == "__main__":
    main()
