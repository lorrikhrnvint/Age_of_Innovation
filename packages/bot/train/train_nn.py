#!/usr/bin/env python3
"""Age of Innovation — AI Pro 神经网络训练与离线验收脚本 (Colab T4 GPU / 本地 PyTorch 通用)

训练并导出单文件权重包 `bgaNeural.json`（与 `packages/bot/src/model/nnMath.ts` 严格数值对齐）：
  1. DraftNet        (180 -> 128 -> 64 -> 1)        ：接管开局轮抽 / 固定选组 / 选宫殿板块
  2. PlacementNet    (68  -> 128 -> 64 -> 1)        ：接管初始工坊 / 奥马尔塔 / 僧侣大学 / 免费放建筑
  3. TurnResidualNet (267 -> 256 -> 2xRes(256)->64->2)：锚定 AI+ 零和相对估值的残差价值头 + 4 座吃鸡辅助头 + 同回合防早 pass 对比排序

用法（Google Colab 或本地）：
  python train_nn.py --data bga-dataset.tar.gz --out bgaNeural.json --report training_report.json
"""
from __future__ import annotations

import argparse
import base64
import copy
import json
import math
import os
import random
import tarfile
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


# ============================================================================
# 1. 数据集加载与预处理
# ============================================================================

def resolve_dataset_dir(data_path: Path, scratch_root: Path) -> Path:
    """支持直接传入导出目录，或传入单文件 bga-dataset.tar.gz 自动解压"""
    if data_path.is_dir():
        if not (data_path / "manifest.json").exists():
            raise FileNotFoundError(f"目录 {data_path} 中未找到 manifest.json")
        return data_path
    if not data_path.exists():
        raise FileNotFoundError(f"找不到数据集路径: {data_path}")
    extract_dir = scratch_root / "extracted_bga_dataset"
    extract_dir.mkdir(parents=True, exist_ok=True)
    print(f"📦 正在解压 {data_path} -> {extract_dir} ...")
    with tarfile.open(data_path, "r:gz") as tar:
        tar.extractall(path=extract_dir)
    if not (extract_dir / "manifest.json").exists():
        raise FileNotFoundError(f"解压后未找到 manifest.json: {extract_dir}")
    return extract_dir


def read_bin(folder: Path, meta_entry: dict[str, Any]) -> np.ndarray:
    fpath = folder / meta_entry["name"]
    dtype = np.float32 if meta_entry["dtype"] == "float32" else np.int32
    shape = tuple(meta_entry["shape"])
    total = math.prod(shape)
    if total == 0:
        return np.zeros(shape, dtype=dtype)
    arr = np.fromfile(fpath, dtype=dtype)
    if arr.size != total:
        raise ValueError(f"{fpath.name} 大小不匹配: 期望 {total} 元素 {shape}, 实际 {arr.size}")
    return arr.reshape(shape)


class PaddedGroupSplit:
    """将变长候选组打包为 [G, maxCands, D] 张量，单次矩阵前向完成 Listwise Softmax 交叉熵训练"""

    def __init__(
        self,
        cand_x: np.ndarray,
        group_i32: np.ndarray,
        group_f32: np.ndarray,
        indices: np.ndarray,
        device: torch.device,
    ):
        self.count = int(indices.size)
        feat_dim = cand_x.shape[1]
        if self.count == 0:
            self.x = torch.zeros((0, 1, feat_dim), dtype=torch.float32, device=device)
            self.mask = torch.zeros((0, 1), dtype=torch.bool, device=device)
            self.chosen = torch.zeros((0,), dtype=torch.long, device=device)
            self.weights = torch.zeros((0,), dtype=torch.float32, device=device)
            self.rel_adv = torch.zeros((0,), dtype=torch.float32, device=device)
            self.cand_counts = np.zeros((0,), dtype=np.int32)
            return

        sel_i32 = group_i32[indices]
        sel_f32 = group_f32[indices]
        counts = sel_i32[:, 1]
        max_c = int(counts.max())

        x_pad = np.zeros((self.count, max_c, feat_dim), dtype=np.float32)
        mask = np.zeros((self.count, max_c), dtype=bool)
        chosen = sel_i32[:, 2].astype(np.int64)
        tiers = sel_i32[:, 4]
        rel_adv = sel_f32[:, 0].astype(np.float32)
        won = sel_f32[:, 1].astype(np.float32)

        for g in range(self.count):
            st = int(sel_i32[g, 0])
            cnt = int(sel_i32[g, 1])
            x_pad[g, :cnt, :] = cand_x[st : st + cnt]
            mask[g, :cnt] = True

        # 高分与吃鸡玩家的开局决策赋予更高模仿权重（裁剪至合理区间防止个别极端局主导梯度）
        adv_w = np.exp(np.clip(rel_adv / 22.0, -0.9, 1.35)) * (1.0 + 0.20 * won)
        tier_w = np.where(tiers == 0, 1.0, np.where(tiers == 1, 0.95, 0.85))
        w = (adv_w * tier_w).astype(np.float32)
        w = w / max(float(w.mean()), 1e-6)

        self.x = torch.from_numpy(x_pad).to(device)
        self.mask = torch.from_numpy(mask).to(device)
        self.chosen = torch.from_numpy(chosen).to(device)
        self.weights = torch.from_numpy(w).to(device)
        self.rel_adv = torch.from_numpy(rel_adv).to(device)
        self.cand_counts = counts


def compute_train_norm(x_all: np.ndarray, train_mask_rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    sub = x_all[train_mask_rows] if train_mask_rows.any() else x_all
    mean = sub.mean(axis=0, dtype=np.float64).astype(np.float32)
    std = sub.std(axis=0, dtype=np.float64).astype(np.float32)
    # 与 nnMath.ts 完全一致：std <= 1e-6 时置为 1.0（即不缩放常量列）
    std = np.where(std > 1e-6, std, np.ones_like(std, dtype=np.float32))
    return mean, std


# ============================================================================
# 2. 模型定义（严格 1:1 对齐 packages/bot/src/model/nnMath.ts）
# ============================================================================

class MlpBlock(nn.Module):
    def __init__(self, in_dim: int, out_dim: int, dropout: float = 0.10):
        super().__init__()
        self.linear = nn.Linear(in_dim, out_dim)
        self.norm = nn.LayerNorm(out_dim, eps=1e-5)
        self.drop = nn.Dropout(dropout) if dropout > 0 else nn.Identity()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.linear(x)
        h = self.norm(h)
        h = F.silu(h)
        return self.drop(h)


class MlpNet(nn.Module):
    """对应 TS 侧 CompiledMlp (DraftNet: 180->128->64->1, PlacementNet: 68->128->64->1)"""

    def __init__(
        self,
        in_dim: int,
        hidden_dims: tuple[int, ...] = (128, 64),
        out_dim: int = 1,
        dropout: float = 0.10,
        input_mean: np.ndarray | None = None,
        input_std: np.ndarray | None = None,
    ):
        super().__init__()
        self.in_dim = in_dim
        self.out_dim = out_dim
        mean_t = torch.from_numpy(input_mean) if input_mean is not None else torch.zeros(in_dim)
        std_t = torch.from_numpy(input_std) if input_std is not None else torch.ones(in_dim)
        self.register_buffer("input_mean", mean_t.float())
        self.register_buffer("input_std", std_t.float())

        blocks: list[MlpBlock] = []
        prev = in_dim
        for h_dim in hidden_dims:
            blocks.append(MlpBlock(prev, h_dim, dropout=dropout))
            prev = h_dim
        self.blocks = nn.ModuleList(blocks)
        self.head = nn.Linear(prev, out_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        safe_std = torch.where(self.input_std > 1e-6, self.input_std, torch.ones_like(self.input_std))
        cur = (x - self.input_mean) / safe_std
        for blk in self.blocks:
            cur = blk(cur)
        return self.head(cur)


class ResBlock(nn.Module):
    """严格对齐 CompiledResidualMlp 中的残差块：state = SiLU(state + LN2(FC2(Drop(SiLU(LN1(FC1(state)))))))"""

    def __init__(self, dim: int, dropout: float = 0.15):
        super().__init__()
        self.fc1 = nn.Linear(dim, dim)
        self.ln1 = nn.LayerNorm(dim, eps=1e-5)
        self.drop = nn.Dropout(dropout) if dropout > 0 else nn.Identity()
        self.fc2 = nn.Linear(dim, dim)
        self.ln2 = nn.LayerNorm(dim, eps=1e-5)

    def forward(self, state: torch.Tensor) -> torch.Tensor:
        h = F.silu(self.ln1(self.fc1(state)))
        h = self.drop(h)
        h = self.ln2(self.fc2(h))
        return F.silu(state + h)


class ResidualMlp(nn.Module):
    """对应 TS 侧 CompiledResidualMlp (TurnResidualNet: 267 -> 256 -> 2xResBlock(256) -> 64 -> 2)"""

    def __init__(
        self,
        in_dim: int,
        hidden_dim: int = 256,
        num_blocks: int = 2,
        head_dim: int = 64,
        out_dim: int = 2,
        dropout: float = 0.15,
        input_mean: np.ndarray | None = None,
        input_std: np.ndarray | None = None,
    ):
        super().__init__()
        self.in_dim = in_dim
        self.hidden_dim = hidden_dim
        self.head_dim = head_dim
        self.out_dim = out_dim

        mean_t = torch.from_numpy(input_mean) if input_mean is not None else torch.zeros(in_dim)
        std_t = torch.from_numpy(input_std) if input_std is not None else torch.ones(in_dim)
        self.register_buffer("input_mean", mean_t.float())
        self.register_buffer("input_std", std_t.float())

        self.stem_lin = nn.Linear(in_dim, hidden_dim)
        self.stem_ln = nn.LayerNorm(hidden_dim, eps=1e-5)
        self.blocks = nn.ModuleList([ResBlock(hidden_dim, dropout=dropout) for _ in range(num_blocks)])
        self.head_lin = nn.Linear(hidden_dim, head_dim)
        self.head_ln = nn.LayerNorm(head_dim, eps=1e-5)
        self.head_out = nn.Linear(head_dim, out_dim)
        # 零初始化残差输出层，使网络在 epoch 0 精确从 AI+ 基线残差 0 起步，训练更平稳
        nn.init.zeros_(self.head_out.weight)
        nn.init.zeros_(self.head_out.bias)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        safe_std = torch.where(self.input_std > 1e-6, self.input_std, torch.ones_like(self.input_std))
        inp = (x - self.input_mean) / safe_std
        state = F.silu(self.stem_ln(self.stem_lin(inp)))
        for blk in self.blocks:
            state = blk(state)
        head = F.silu(self.head_ln(self.head_lin(state)))
        return self.head_out(head)


# ============================================================================
# 3. 训练与离线指标评估
# ============================================================================

@torch.no_grad()
def evaluate_listwise_model(model: MlpNet, split_data: PaddedGroupSplit) -> dict[str, float]:
    if split_data.count == 0:
        return {"loss": 0.0, "top1": 0.0, "top3": 0.0, "groups": 0}
    model.eval()
    logits = model(split_data.x).squeeze(-1)  # [G, maxC]
    masked_logits = logits.masked_fill(~split_data.mask, -1e9)
    log_probs = F.log_softmax(masked_logits, dim=-1)
    nll = -log_probs.gather(1, split_data.chosen.unsqueeze(1)).squeeze(1)
    loss = float((nll * split_data.weights).mean().item())

    top1_preds = masked_logits.argmax(dim=-1)
    top1 = float((top1_preds == split_data.chosen).float().mean().item())

    k = min(3, masked_logits.shape[1])
    topk_idx = masked_logits.topk(k=k, dim=-1).indices
    top3 = float((topk_idx == split_data.chosen.unsqueeze(1)).any(dim=-1).float().mean().item())
    return {"loss": loss, "top1": top1, "top3": top3, "groups": split_data.count}


def train_listwise_model(
    name: str,
    in_dim: int,
    cand_x: np.ndarray,
    group_i32: np.ndarray,
    group_f32: np.ndarray,
    device: torch.device,
    epochs: int = 45,
    batch_size: int = 256,
    lr: float = 1.5e-3,
    weight_decay: float = 1e-3,
    dropout: float = 0.12,
) -> tuple[MlpNet, dict[str, Any]]:
    splits = group_i32[:, 3]
    tiers = group_i32[:, 4]

    train_idx = np.where(splits == 0)[0]
    # 验证与测试集同时统计全量 setup 局及纯 exact 完赛局
    val_idx = np.where(splits == 1)[0]
    test_idx = np.where(splits == 2)[0]
    test_exact_idx = np.where((splits == 2) & (tiers == 0))[0]

    # 仅在 train 候选行上统计输入均值与标准差，严格杜绝数据泄漏
    train_row_mask = np.zeros((cand_x.shape[0],), dtype=bool)
    for g in train_idx:
        st, cnt = int(group_i32[g, 0]), int(group_i32[g, 1])
        train_row_mask[st : st + cnt] = True
    mean, std = compute_train_norm(cand_x, train_row_mask)

    train_split = PaddedGroupSplit(cand_x, group_i32, group_f32, train_idx, device)
    val_split = PaddedGroupSplit(cand_x, group_i32, group_f32, val_idx, device)
    test_split = PaddedGroupSplit(cand_x, group_i32, group_f32, test_idx, device)
    test_exact_split = PaddedGroupSplit(cand_x, group_i32, group_f32, test_exact_idx, device)

    model = MlpNet(
        in_dim=in_dim,
        hidden_dims=(128, 64),
        out_dim=1,
        dropout=dropout,
        input_mean=mean,
        input_std=std,
    ).to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs), eta_min=lr * 0.05)

    best_val_loss = float("inf")
    best_state = copy.deepcopy(model.state_dict())
    history: list[dict[str, float]] = []

    print(f"\n🚀 开始训练 {name} (in={in_dim}, train={train_split.count} 组, val={val_split.count} 组, test={test_split.count} 组)")
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(train_split.count, device=device)
        ep_loss_sum = 0.0
        ep_batches = 0

        for start in range(0, train_split.count, batch_size):
            b_idx = perm[start : start + batch_size]
            bx = train_split.x[b_idx]
            bmask = train_split.mask[b_idx]
            bchosen = train_split.chosen[b_idx]
            bw = train_split.weights[b_idx]

            logits = model(bx).squeeze(-1)
            masked_logits = logits.masked_fill(~bmask, -1e9)
            log_probs = F.log_softmax(masked_logits, dim=-1)
            nll = -log_probs.gather(1, bchosen.unsqueeze(1)).squeeze(1)
            # 轻微的 logit L2 中心化正则，确保导出分值稳定在 O(1) 区间便于与启发式平滑融合
            valid_logits = logits[bmask]
            l2_logit = 1e-3 * (valid_logits * valid_logits).mean()
            loss = (nll * bw).mean() + l2_logit

            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()

            ep_loss_sum += float(loss.item())
            ep_batches += 1

        scheduler.step()
        val_metrics = evaluate_listwise_model(model, val_split)
        train_loss = ep_loss_sum / max(1, ep_batches)
        history.append({"epoch": ep, "train_loss": train_loss, "val_loss": val_metrics["loss"], "val_top1": val_metrics["top1"], "val_top3": val_metrics["top3"]})

        if val_metrics["loss"] < best_val_loss:
            best_val_loss = val_metrics["loss"]
            best_state = copy.deepcopy(model.state_dict())

        if ep == 1 or ep % 10 == 0 or ep == epochs:
            print(
                f"   [{name} ep {ep:02d}/{epochs}] train_loss={train_loss:.4f} | "
                f"val_loss={val_metrics['loss']:.4f} val_top1={val_metrics['top1']*100:.1f}% val_top3={val_metrics['top3']*100:.1f}%"
            )

    model.load_state_dict(best_state)
    model.eval()
    final_val = evaluate_listwise_model(model, val_split)
    final_test = evaluate_listwise_model(model, test_split)
    final_test_exact = evaluate_listwise_model(model, test_exact_split)
    random_top1 = float((1.0 / np.maximum(1, test_split.cand_counts)).mean()) if test_split.count > 0 else 0.0
    print(
        f"✅ {name} 最优模型验收: Test Top-1 = {final_test['top1']*100:.2f}% (随机基线 {random_top1*100:.1f}%), "
        f"Test Top-3 = {final_test['top3']*100:.2f}% | Exact Test Top-1 = {final_test_exact['top1']*100:.2f}%"
    )
    return model, {
        "val": final_val,
        "test": final_test,
        "test_exact": final_test_exact,
        "random_top1_baseline": random_top1,
        "history": history,
    }


def pearson_corr(a: np.ndarray, b: np.ndarray) -> float:
    if a.size < 3:
        return 0.0
    sa = float(a.std())
    sb = float(b.std())
    if sa < 1e-8 or sb < 1e-8:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


@torch.no_grad()
def evaluate_turn_model(
    model: ResidualMlp,
    x_eval: torch.Tensor,
    meta_eval: torch.Tensor,
    info_eval: torch.Tensor,
    neg_pos_eval: torch.Tensor,
    neg_bad_eval: torch.Tensor,
    neg_meta_eval: torch.Tensor,
    neg_info_eval: torch.Tensor,
    residual_clamp: float = 45.0,
) -> dict[str, Any]:
    """在纯净 exact 集上评估：① 残差 Huber Loss & MAE；② 分轮次与真实终局分差相关性对比 AI+；③ 提前 pass 误判率"""
    model.eval()
    out = model(x_eval)
    pred_res = torch.clamp(out[:, 0], -residual_clamp, residual_clamp)
    win_logits = out[:, 1]

    final_rel = meta_eval[:, 0]
    base_rel = meta_eval[:, 1]
    target_res = meta_eval[:, 2]
    hybrid_pred = base_rel + pred_res

    huber = float(F.huber_loss(pred_res, target_res, delta=12.0).item())
    mae_hybrid = float((final_rel - hybrid_pred).abs().mean().item())
    mae_base = float((final_rel - base_rel).abs().mean().item())

    # 4 人分组吃鸡预测准确率
    n4 = (x_eval.shape[0] // 4) * 4
    win_acc = 0.0
    if n4 >= 4:
        wl4 = win_logits[:n4].view(-1, 4)
        won4 = info_eval[:n4, 4].view(-1, 4)
        top_seat = wl4.argmax(dim=1)
        picked_won = won4.gather(1, top_seat.unsqueeze(1)).squeeze(1)
        win_acc = float((picked_won > 0).float().mean().item())

    # 分轮次 (Round 1~6) 统计相关性与 MAE（离线校验 ①）
    final_np = final_rel.cpu().numpy()
    base_np = base_rel.cpu().numpy()
    hybrid_np = hybrid_pred.cpu().numpy()
    rounds_np = info_eval[:, 2].cpu().numpy()

    by_round: dict[str, dict[str, float]] = {}
    for r in range(1, 7):
        rmask = rounds_np == r
        if not rmask.any():
            continue
        fr = final_np[rmask]
        br = base_np[rmask]
        hr = hybrid_np[rmask]
        by_round[str(r)] = {
            "count": int(rmask.sum()),
            "base_corr": pearson_corr(fr, br),
            "hybrid_corr": pearson_corr(fr, hr),
            "base_mae": float(np.abs(fr - br).mean()),
            "hybrid_mae": float(np.abs(fr - hr).mean()),
        }

    # 离线校验 ③：高分玩家非 pass 回合 vs 提前直接 pass 的误判率 (kind == 0)
    premature_pass_misrate = 0.0
    premature_pass_count = 0
    alt_win_rate = 0.0
    if neg_pos_eval.shape[0] > 0:
        pos_res = torch.clamp(model(neg_pos_eval)[:, 0], -residual_clamp, residual_clamp)
        bad_res = torch.clamp(model(neg_bad_eval)[:, 0], -residual_clamp, residual_clamp)
        v_pos = neg_meta_eval[:, 0] + pos_res
        v_bad = neg_meta_eval[:, 1] + bad_res
        kinds = neg_info_eval[:, 3]

        pass_mask = kinds == 0
        premature_pass_count = int(pass_mask.sum().item())
        if premature_pass_count > 0:
            # 若混合评估认为"揣满手资源直接 pass >= 真人正常行动回合终点"，即记为误判
            mis = (v_bad[pass_mask] >= v_pos[pass_mask]).float().mean().item()
            premature_pass_misrate = float(mis)

        alt_mask = kinds == 1
        if int(alt_mask.sum().item()) > 0:
            alt_win_rate = float((v_pos[alt_mask] > v_bad[alt_mask]).float().mean().item())

    return {
        "huber": huber,
        "base_mae": mae_base,
        "hybrid_mae": mae_hybrid,
        "overall_base_corr": pearson_corr(final_np, base_np),
        "overall_hybrid_corr": pearson_corr(final_np, hybrid_np),
        "win_acc_4p": win_acc,
        "premature_pass_misrate": premature_pass_misrate,
        "premature_pass_pairs": premature_pass_count,
        "random_alt_rank_acc": alt_win_rate,
        "by_round": by_round,
    }


def train_single_turn_variant(
    tag: str,
    in_dim: int,
    mean: np.ndarray,
    std: np.ndarray,
    cp_x: torch.Tensor,
    cp_meta: torch.Tensor,
    cp_won: torch.Tensor,
    cp_weights: torch.Tensor,
    val_tensors: tuple[torch.Tensor, ...],
    neg_train: tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor],
    device: torch.device,
    epochs: int = 45,
    batch_checkpoints: int = 256,
    lr: float = 1.0e-3,
    weight_decay: float = 1.5e-3,
    dropout: float = 0.15,
) -> tuple[ResidualMlp, dict[str, Any], list[dict[str, float]]]:
    model = ResidualMlp(
        in_dim=in_dim,
        hidden_dim=256,
        num_blocks=2,
        head_dim=64,
        out_dim=2,
        dropout=dropout,
        input_mean=mean,
        input_std=std,
    ).to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs), eta_min=lr * 0.05)

    neg_pos_tr, neg_bad_tr, neg_meta_tr, neg_info_tr = neg_train
    n_cp = cp_x.shape[0]
    n_neg = neg_pos_tr.shape[0]

    best_val_huber = float("inf")
    best_state = copy.deepcopy(model.state_dict())
    best_val_metrics: dict[str, Any] = {}
    history: list[dict[str, float]] = []

    print(f"\n🚀 开始训练 TurnResidualNet [{tag}] (训练检查点={n_cp}×4座={n_cp*4}条, 对比负例对={n_neg})")
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(n_cp, device=device)
        ep_loss = 0.0
        steps = 0

        for start in range(0, n_cp, batch_checkpoints):
            idx = perm[start : start + batch_checkpoints]
            B = idx.shape[0]
            bx = cp_x[idx].view(B * 4, in_dim)          # [B*4, D]
            b_target_res = cp_meta[idx, :, 2].view(B * 4)
            b_won = cp_won[idx]                         # [B, 4]
            bw = cp_weights[idx]                        # [B]
            bw4 = bw.unsqueeze(1).expand(B, 4).reshape(B * 4)

            out = model(bx)
            pred_res = out[:, 0]
            win_logits = out[:, 1].view(B, 4)

            # 1. Huber 残差回归损失 (delta=12.0)
            huber_elem = F.huber_loss(pred_res, b_target_res, reduction="none", delta=12.0)
            loss_huber = (huber_elem * bw4).mean()

            # 2. 4 人同桌吃鸡 Softmax 交叉熵损失（平局冠亚共享概率质量）
            won_sum = b_won.sum(dim=1, keepdim=True).clamp(min=1.0)
            target_probs = b_won / won_sum
            log_p = F.log_softmax(win_logits, dim=1)
            ce_4p = -(target_probs * log_p).sum(dim=1)
            loss_win = (ce_4p * bw).mean()

            # 3. 防离线盲区同回合对比排序损失 (Premature Pass margin=4.5, Random Alt margin=1.5)
            loss_contrast = torch.tensor(0.0, device=device)
            if n_neg > 0:
                neg_bs = min(256, n_neg)
                n_idx = torch.randint(0, n_neg, (neg_bs,), device=device)
                p_out = model(neg_pos_tr[n_idx])[:, 0]
                q_out = model(neg_bad_tr[n_idx])[:, 0]
                v_pos = neg_meta_tr[n_idx, 0] + p_out
                v_bad = neg_meta_tr[n_idx, 1] + q_out
                kinds = neg_info_tr[n_idx, 3]
                margins = torch.where(kinds == 0, torch.full_like(v_pos, 4.5), torch.full_like(v_pos, 1.5))
                pair_w = torch.where(kinds == 0, torch.full_like(v_pos, 2.0), torch.full_like(v_pos, 0.6))
                viol = F.relu(margins - (v_pos - v_bad))
                loss_contrast = (pair_w * (viol + 0.15 * viol * viol)).mean()

            loss = loss_huber + 0.30 * loss_win + 0.45 * loss_contrast

            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()

            ep_loss += float(loss.item())
            steps += 1

        scheduler.step()
        val_m = evaluate_turn_model(model, *val_tensors)
        tr_loss = ep_loss / max(1, steps)
        history.append({
            "epoch": ep,
            "train_loss": tr_loss,
            "val_huber": val_m["huber"],
            "val_hybrid_mae": val_m["hybrid_mae"],
            "val_pass_misrate": val_m["premature_pass_misrate"],
        })

        # 严格以纯 exact 验证集的残差 Huber Loss（兼顾早 pass 误判率惩罚）挑选最优 checkpoint
        selection_score = val_m["huber"] + 5.0 * max(0.0, val_m["premature_pass_misrate"] - 0.005)
        if selection_score < best_val_huber:
            best_val_huber = selection_score
            best_state = copy.deepcopy(model.state_dict())
            best_val_metrics = val_m

        if ep == 1 or ep % 10 == 0 or ep == epochs:
            print(
                f"   [{tag} ep {ep:02d}/{epochs}] loss={tr_loss:.3f} | "
                f"exact_val huber={val_m['huber']:.3f} MAE={val_m['hybrid_mae']:.2f}(AI+ {val_m['base_mae']:.2f}) "
                f"corr={val_m['overall_hybrid_corr']:.3f}(AI+ {val_m['overall_base_corr']:.3f}) "
                f"早pass误判={val_m['premature_pass_misrate']*100:.2f}%"
            )

    model.load_state_dict(best_state)
    model.eval()
    return model, best_val_metrics, history


def train_turn_residual_with_ablation(
    in_dim: int,
    turn_x: np.ndarray,
    turn_meta: np.ndarray,
    turn_info: np.ndarray,
    neg_pos_x: np.ndarray,
    neg_bad_x: np.ndarray,
    neg_meta: np.ndarray,
    neg_info: np.ndarray,
    device: torch.device,
    epochs: int = 45,
    prefix_weight: float = 0.45,
    run_ablation: bool = True,
) -> tuple[ResidualMlp, dict[str, Any]]:
    # exportLogs.ts 按每个回合检查点连续写入 4 个座位 (seat 0,1,2,3)
    total_rows = (turn_x.shape[0] // 4) * 4
    cp_count = total_rows // 4
    tx4 = turn_x[:total_rows].reshape(cp_count, 4, in_dim)
    tm4 = turn_meta[:total_rows].reshape(cp_count, 4, 3)
    ti4 = turn_info[:total_rows].reshape(cp_count, 4, 5)

    cp_split = ti4[:, 0, 0]
    cp_tier = ti4[:, 0, 1]
    cp_round = ti4[:, 0, 2]

    # 输入标准化严格仅用 train split (split == 0) 且 complete (tier in {0, 1}) 的样本计算
    norm_cp_mask = (cp_split == 0) & (cp_tier <= 1)
    if not norm_cp_mask.any():
        norm_cp_mask = cp_split == 0
    mean, std = compute_train_norm(tx4[norm_cp_mask].reshape(-1, in_dim), np.ones(( int(norm_cp_mask.sum()) * 4,), dtype=bool))

    # 验证集与测试集严格锁定为 tier == 0 (100% 终局零误差 exact 完赛局)！
    val_row_mask = (turn_info[:total_rows, 0] == 1) & (turn_info[:total_rows, 1] == 0)
    test_row_mask = (turn_info[:total_rows, 0] == 2) & (turn_info[:total_rows, 1] == 0)
    if not val_row_mask.any():
        val_row_mask = turn_info[:total_rows, 0] == 1
    if not test_row_mask.any():
        test_row_mask = turn_info[:total_rows, 0] == 2

    neg_val_mask = (neg_info[:, 0] == 1) & (neg_info[:, 1] == 0)
    neg_test_mask = (neg_info[:, 0] == 2) & (neg_info[:, 1] == 0)
    neg_tr_mask = neg_info[:, 0] == 0

    val_tensors = (
        torch.from_numpy(turn_x[:total_rows][val_row_mask]).to(device),
        torch.from_numpy(turn_meta[:total_rows][val_row_mask]).to(device),
        torch.from_numpy(turn_info[:total_rows][val_row_mask]).to(device),
        torch.from_numpy(neg_pos_x[neg_val_mask]).to(device),
        torch.from_numpy(neg_bad_x[neg_val_mask]).to(device),
        torch.from_numpy(neg_meta[neg_val_mask]).to(device),
        torch.from_numpy(neg_info[neg_val_mask]).to(device),
    )
    test_tensors = (
        torch.from_numpy(turn_x[:total_rows][test_row_mask]).to(device),
        torch.from_numpy(turn_meta[:total_rows][test_row_mask]).to(device),
        torch.from_numpy(turn_info[:total_rows][test_row_mask]).to(device),
        torch.from_numpy(neg_pos_x[neg_test_mask]).to(device),
        torch.from_numpy(neg_bad_x[neg_test_mask]).to(device),
        torch.from_numpy(neg_meta[neg_test_mask]).to(device),
        torch.from_numpy(neg_info[neg_test_mask]).to(device),
    )
    neg_train_tensors = (
        torch.from_numpy(neg_pos_x[neg_tr_mask]).to(device),
        torch.from_numpy(neg_bad_x[neg_tr_mask]).to(device),
        torch.from_numpy(neg_meta[neg_tr_mask]).to(device),
        torch.from_numpy(neg_info[neg_tr_mask]).to(device),
    )

    def make_cp_tensors(include_prefix: bool) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        mask = (cp_split == 0) & ((cp_tier <= 2) if include_prefix else (cp_tier <= 1))
        sub_x = torch.from_numpy(tx4[mask]).to(device)
        sub_m = torch.from_numpy(tm4[mask]).to(device)
        sub_won = torch.from_numpy(ti4[mask, :, 4].astype(np.float32)).to(device)
        tiers_m = cp_tier[mask]
        rounds_m = cp_round[mask]
        # 中后期轮次信噪比更高，赋予温和递增权重；安全前缀局降权为 prefix_weight (0.45)
        round_w = 0.85 + 0.05 * rounds_m
        tier_w = np.where(tiers_m == 0, 1.0, np.where(tiers_m == 1, 0.88, prefix_weight))
        w = (round_w * tier_w).astype(np.float32)
        w = w / max(float(w.mean()), 1e-6)
        return sub_x, sub_m, sub_won, torch.from_numpy(w).to(device)

    # 变体 A：仅完整完赛局 (exact + near)
    cp_clean = make_cp_tensors(include_prefix=False)
    model_clean, val_clean, hist_clean = train_single_turn_variant(
        tag="exact+near",
        in_dim=in_dim,
        mean=mean,
        std=std,
        cp_x=cp_clean[0],
        cp_meta=cp_clean[1],
        cp_won=cp_clean[2],
        cp_weights=cp_clean[3],
        val_tensors=val_tensors,
        neg_train=neg_train_tensors,
        device=device,
        epochs=epochs,
    )

    chosen_tag = "exact+near"
    chosen_model = model_clean
    chosen_val = val_clean
    chosen_hist = hist_clean
    ablation_summary: dict[str, Any] = {"exact_near_val": val_clean}

    has_prefix = bool(((cp_split == 0) & (cp_tier == 2)).any())
    if run_ablation and has_prefix:
        # 变体 B：完整局 + 降权安全前缀局 (exact + near + 0.45 * prefix)，完全由纯净 exact 验证集裁决优劣
        cp_all = make_cp_tensors(include_prefix=True)
        model_all, val_all, hist_all = train_single_turn_variant(
            tag=f"exact+near+prefix({prefix_weight})",
            in_dim=in_dim,
            mean=mean,
            std=std,
            cp_x=cp_all[0],
            cp_meta=cp_all[1],
            cp_won=cp_all[2],
            cp_weights=cp_all[3],
            val_tensors=val_tensors,
            neg_train=neg_train_tensors,
            device=device,
            epochs=epochs,
        )
        ablation_summary["with_prefix_val"] = val_all
        if val_all["huber"] < val_clean["huber"] and val_all["premature_pass_misrate"] <= max(0.005, val_clean["premature_pass_misrate"]):
            chosen_tag = f"exact+near+prefix({prefix_weight})"
            chosen_model = model_all
            chosen_val = val_all
            chosen_hist = hist_all

    final_test = evaluate_turn_model(chosen_model, *test_tensors)
    print(f"\n🏆 TurnResidualNet 胜出方案: [{chosen_tag}]")
    print(
        f"   Exact Test MAE : {final_test['hybrid_mae']:.2f} VP (纯 AI+ 基线 {final_test['base_mae']:.2f} VP)\n"
        f"   Exact Test Corr: {final_test['overall_hybrid_corr']:.4f} (纯 AI+ 基线 {final_test['overall_base_corr']:.4f})\n"
        f"   4人吃鸡预测率  : {final_test['win_acc_4p']*100:.1f}% (随机 25.0%)\n"
        f"   早Pass误判率   : {final_test['premature_pass_misrate']*100:.2f}% ({final_test['premature_pass_pairs']} 对测试反例)"
    )
    print("   分轮次相关性 (Test Exact):")
    for r_key, rm in final_test["by_round"].items():
        print(
            f"     Round {r_key}: corr {rm['base_corr']:.3f} -> {rm['hybrid_corr']:.3f} | "
            f"MAE {rm['base_mae']:.2f} -> {rm['hybrid_mae']:.2f} (n={rm['count']})"
        )

    return chosen_model, {
        "selected_variant": chosen_tag,
        "ablation": ablation_summary,
        "val": chosen_val,
        "test": final_test,
        "history": chosen_hist,
    }


# ============================================================================
# 4. 序列化导出 bgaNeural.json 与 TS 算子级对齐自检
# ============================================================================

def encode_tensor(arr: np.ndarray, dtype: str = "f32") -> dict[str, Any]:
    shape = list(arr.shape)
    flat = np.ascontiguousarray(arr.reshape(-1))
    if dtype == "f16":
        raw = flat.astype("<f2").tobytes()
        return {"dtype": "f16", "shape": shape, "b64": base64.b64encode(raw).decode("ascii")}
    raw = flat.astype("<f4").tobytes()
    return {"dtype": "f32", "shape": shape, "b64": base64.b64encode(raw).decode("ascii")}


def export_linear(lin: nn.Linear, weight_dtype: str) -> dict[str, Any]:
    w = lin.weight.detach().cpu().numpy()
    b = lin.bias.detach().cpu().numpy()
    # 偏置维度极小，固定保留 f32 精度；大矩阵权重按 weight_dtype (f16 / f32) 压缩
    return {
        "inDim": int(lin.in_features),
        "outDim": int(lin.out_features),
        "weight": encode_tensor(w, dtype=weight_dtype),
        "bias": encode_tensor(b, dtype="f32"),
    }


def export_layernorm(ln: nn.LayerNorm) -> dict[str, Any]:
    dim = int(ln.normalized_shape[0])
    return {
        "dim": dim,
        "eps": float(ln.eps),
        "weight": encode_tensor(ln.weight.detach().cpu().numpy(), dtype="f32"),
        "bias": encode_tensor(ln.bias.detach().cpu().numpy(), dtype="f32"),
    }


def export_mlp_spec(model: MlpNet, weight_dtype: str) -> dict[str, Any]:
    blocks_spec = []
    for blk in model.blocks:
        blocks_spec.append({
            "linear": export_linear(blk.linear, weight_dtype),
            "norm": export_layernorm(blk.norm),
            "activation": "silu",
        })
    return {
        "kind": "mlp",
        "inDim": model.in_dim,
        "outDim": model.out_dim,
        "inputMean": encode_tensor(model.input_mean.detach().cpu().numpy(), dtype="f32"),
        "inputStd": encode_tensor(model.input_std.detach().cpu().numpy(), dtype="f32"),
        "blocks": blocks_spec,
        "head": export_linear(model.head, weight_dtype),
    }


def export_residual_spec(model: ResidualMlp, weight_dtype: str) -> dict[str, Any]:
    blocks_spec = []
    for blk in model.blocks:
        blocks_spec.append({
            "dim": model.hidden_dim,
            "fc1": export_linear(blk.fc1, weight_dtype),
            "ln1": export_layernorm(blk.ln1),
            "fc2": export_linear(blk.fc2, weight_dtype),
            "ln2": export_layernorm(blk.ln2),
        })
    return {
        "kind": "residual_mlp",
        "inDim": model.in_dim,
        "hiddenDim": model.hidden_dim,
        "headDim": model.head_dim,
        "outDim": model.out_dim,
        "inputMean": encode_tensor(model.input_mean.detach().cpu().numpy(), dtype="f32"),
        "inputStd": encode_tensor(model.input_std.detach().cpu().numpy(), dtype="f32"),
        "stem": {
            "linear": export_linear(model.stem_lin, weight_dtype),
            "norm": export_layernorm(model.stem_ln),
        },
        "blocks": blocks_spec,
        "headHidden": {
            "linear": export_linear(model.head_lin, weight_dtype),
            "norm": export_layernorm(model.head_ln),
        },
        "headOut": export_linear(model.head_out, weight_dtype),
    }


def decode_tensor_np(enc: dict[str, Any] | list[float]) -> np.ndarray:
    if isinstance(enc, list):
        return np.array(enc, dtype=np.float32)
    raw = base64.b64decode(enc["b64"])
    if enc["dtype"] == "f16":
        return np.frombuffer(raw, dtype="<f2").astype(np.float32)
    return np.frombuffer(raw, dtype="<f4").astype(np.float32)


def simulate_ts_residual_forward(spec: dict[str, Any], x: np.ndarray) -> np.ndarray:
    """完全复刻 nnMath.ts Float32 解码后的前向推理，用于验证 f16/f32 导出前后零数值漂移"""
    mean = decode_tensor_np(spec["inputMean"])
    std = decode_tensor_np(spec["inputStd"])
    inv_std = np.where(std > 1e-6, 1.0 / std, 1.0).astype(np.float32)
    cur = (x.astype(np.float32) - mean) * inv_std

    def lin(v: np.ndarray, lspec: dict[str, Any]) -> np.ndarray:
        w = decode_tensor_np(lspec["weight"]).reshape(lspec["outDim"], lspec["inDim"])
        b = decode_tensor_np(lspec["bias"])
        return v @ w.T + b

    def ln(v: np.ndarray, nspec: dict[str, Any]) -> np.ndarray:
        w = decode_tensor_np(nspec["weight"])
        b = decode_tensor_np(nspec["bias"])
        eps = float(nspec.get("eps", 1e-5))
        m = v.mean(axis=-1, keepdims=True)
        var = ((v - m) ** 2).mean(axis=-1, keepdims=True)
        return (v - m) / np.sqrt(var + eps) * w + b

    def silu(v: np.ndarray) -> np.ndarray:
        return v / (1.0 + np.exp(-v))

    state = silu(ln(lin(cur, spec["stem"]["linear"]), spec["stem"]["norm"]))
    for blk in spec["blocks"]:
        h = silu(ln(lin(state, blk["fc1"]), blk["ln1"]))
        h = ln(lin(h, blk["fc2"]), blk["ln2"])
        state = silu(state + h)
    head = silu(ln(lin(state, spec["headHidden"]["linear"]), spec["headHidden"]["norm"]))
    return lin(head, spec["headOut"])


# ============================================================================
# 5. CLI 入口
# ============================================================================

def main() -> None:
    parser = argparse.ArgumentParser(description="Train AI Pro Neural Bundle (DraftNet + PlacementNet + TurnResidualNet)")
    parser.add_argument("--data", type=str, default="packages/bot/runs/bga-dataset/bga-dataset.tar.gz", help="导出目录或 bga-dataset.tar.gz 路径")
    parser.add_argument("--out", type=str, default="bgaNeural.json", help="输出权重 JSON 路径")
    parser.add_argument("--report", type=str, default="training_report.json", help="离线指标诊断报告路径")
    parser.add_argument("--dtype", type=str, choices=["f16", "f32"], default="f16", help="线性层矩阵权重导出精度 (默认 f16 ~1.1MB)")
    parser.add_argument("--epochs-setup", type=int, default=45, help="DraftNet / PlacementNet 训练轮数")
    parser.add_argument("--epochs-turn", type=int, default=45, help="TurnResidualNet 训练轮数")
    parser.add_argument("--prefix-weight", type=float, default=0.45, help="安全前缀局样本权重")
    parser.add_argument("--no-ablation", action="store_true", help="跳过前缀局消融对比，仅训 exact+near")
    parser.add_argument("--seed", type=int, default=202604, help="随机种子")
    args = parser.parse_args()

    t0 = time.time()
    set_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"🖥️  运行设备: {device}" + (f" ({torch.cuda.get_device_name(0)})" if device.type == "cuda" else ""))

    with tempfile.TemporaryDirectory() as tmp_str:
        ds_dir = resolve_dataset_dir(Path(args.data), Path(tmp_str))
        manifest = json.loads((ds_dir / "manifest.json").read_text("utf-8"))
        dims = manifest["dims"]
        files = manifest["files"]
        stats = manifest["stats"]
        print(
            f"📊 数据集加载成功: contractVersion={manifest['contractVersion']}, "
            f"setupComplete={stats['setupCompleteGames']} 局 (exact={stats['exactGames']}, near={stats['nearGames']}, prefix={stats['prefixGames']})"
        )

        draft_x = read_bin(ds_dir, files["draftX"])
        draft_gi = read_bin(ds_dir, files["draftGroupI32"])
        draft_gf = read_bin(ds_dir, files["draftGroupF32"])

        place_x = read_bin(ds_dir, files["placeX"])
        place_gi = read_bin(ds_dir, files["placeGroupI32"])
        place_gf = read_bin(ds_dir, files["placeGroupF32"])

        turn_x = read_bin(ds_dir, files["turnX"])
        turn_meta = read_bin(ds_dir, files["turnF32"])
        turn_info = read_bin(ds_dir, files["turnI32"])

        neg_pos_x = read_bin(ds_dir, files["negPosX"])
        neg_bad_x = read_bin(ds_dir, files["negBadX"])
        neg_meta = read_bin(ds_dir, files["negF32"])
        neg_info = read_bin(ds_dir, files["negI32"])

    # 检查无 NaN / Inf
    for label, arr in [("draft_x", draft_x), ("place_x", place_x), ("turn_x", turn_x), ("turn_meta", turn_meta)]:
        if not np.isfinite(arr).all():
            raise ValueError(f"输入张量 {label} 存在 NaN 或 Inf！")

    # 1. 训练 DraftNet
    draft_model, draft_report = train_listwise_model(
        name="DraftNet",
        in_dim=int(dims["draft"]),
        cand_x=draft_x,
        group_i32=draft_gi,
        group_f32=draft_gf,
        device=device,
        epochs=args.epochs_setup,
    )

    # 2. 训练 PlacementNet
    place_model, place_report = train_listwise_model(
        name="PlacementNet",
        in_dim=int(dims["place"]),
        cand_x=place_x,
        group_i32=place_gi,
        group_f32=place_gf,
        device=device,
        epochs=args.epochs_setup,
    )

    # 3. 训练 TurnResidualNet（内置安全前缀局消融对比）
    turn_model, turn_report = train_turn_residual_with_ablation(
        in_dim=int(dims["common"]),
        turn_x=turn_x,
        turn_meta=turn_meta,
        turn_info=turn_info,
        neg_pos_x=neg_pos_x,
        neg_bad_x=neg_bad_x,
        neg_meta=neg_meta,
        neg_info=neg_info,
        device=device,
        epochs=args.epochs_turn,
        prefix_weight=args.prefix_weight,
        run_ablation=not args.no_ablation,
    )

    # 4. 导出 bgaNeural.json 并做量化后对齐校验
    bundle_spec = {
        "formatVersion": 1,
        "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "contractVersion": int(manifest["contractVersion"]),
        "gamesCount": int(stats["setupCompleteGames"]),
        "notes": (
            f"DraftNet({dims['draft']}d) + PlacementNet({dims['place']}d) + "
            f"TurnResidualNet({dims['common']}d, {turn_report['selected_variant']}, dtype={args.dtype})"
        ),
        "draftNet": export_mlp_spec(draft_model, args.dtype),
        "placementNet": export_mlp_spec(place_model, args.dtype),
        "turnNet": export_residual_spec(turn_model, args.dtype),
    }

    # 抽取 64 条样本验证序列化后的解码推理与 PyTorch .eval() 误差
    sample_n = min(64, turn_x.shape[0])
    if sample_n > 0:
        sample_np = turn_x[:sample_n]
        with torch.no_grad():
            pt_out = turn_model(torch.from_numpy(sample_np).to(device)).cpu().numpy()
        ts_sim_out = simulate_ts_residual_forward(bundle_spec["turnNet"], sample_np)
        max_diff = float(np.abs(pt_out - ts_sim_out).max())
        mean_diff = float(np.abs(pt_out - ts_sim_out).mean())
        tol = 1e-4 if args.dtype == "f32" else 8e-2
        print(f"\n🔍 PyTorch ↔ TS 导出解码数值对齐校验 ({args.dtype}): max_diff={max_diff:.6f}, mean_diff={mean_diff:.6f}")
        if max_diff > tol:
            raise RuntimeError(f"导出数值对齐偏差超限: max_diff={max_diff} > {tol}")

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_json = json.dumps(bundle_spec, separators=(",", ":"))
    out_path.write_text(out_json, encoding="utf-8")
    size_mb = out_path.stat().st_size / (1024 * 1024)

    elapsed = time.time() - t0
    full_report = {
        "trainedAt": bundle_spec["trainedAt"],
        "elapsedSec": round(elapsed, 2),
        "device": str(device),
        "dtype": args.dtype,
        "weightsFile": str(out_path),
        "weightsSizeMB": round(size_mb, 3),
        "datasetStats": stats,
        "draftNet": {k: v for k, v in draft_report.items() if k != "history"},
        "placementNet": {k: v for k, v in place_report.items() if k != "history"},
        "turnNet": {k: v for k, v in turn_report.items() if k != "history"},
        "histories": {
            "draftNet": draft_report["history"],
            "placementNet": place_report["history"],
            "turnNet": turn_report["history"],
        },
    }
    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(full_report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"\n🎉 全部训练与校验完成！总耗时 {elapsed:.1f}s")
    print(f"   权重文件: {out_path} ({size_mb:.2f} MB)  --> 请放入仓库 packages/bot/src/weights/bgaNeural.json")
    print(f"   诊断报告: {report_path}")


if __name__ == "__main__":
    main()
