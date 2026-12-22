#!/usr/bin/env python3
"""Age of Innovation — AI Pro 一期 + 二期 (PolicyNet) 神经网络训练与离线验收脚本 (Colab T4 GPU / 本地通用)

支持导出四合一单文件权重包 `bgaNeural_v2.json`（与 `packages/bot/src/model/nnMath.ts` 100% 数值对齐）：
  1. DraftNet        (180 -> 128 -> 64 -> 1)         ：开局轮抽 / 固定选组 / 选宫殿板块
  2. PlacementNet    (68  -> 128 -> 64 -> 1)         ：初始工坊 / 奥马尔塔 / 僧侣大学 / 免费放建筑
  3. TurnResidualNet (267 -> 256 -> 2xRes(256)->64->2)：第 4~6 轮收官盘面残差价值头 + 4 座吃鸡辅助头
  4. PolicyNet [二期] (148 -> 192 -> 96 -> 1)        ：锚定一期评分之上的第 1~6 轮 State-Action 策略先验头
                                                       （主行动战术排序 + 付费吸能博弈 + 能力板/城市板精挑）

默认当数据包内含一期已验收 `bgaNeuralV1.json` 时，自动复用一期基础三网络，专注在 T4 GPU 上极速精训二期 `PolicyNet`（约 25 秒），
确保与导出时 `phase1Anchor` 100% 严格零偏移对齐；也可传 `--retrain-all` 从头重训全部四个网络。
"""
from __future__ import annotations

import argparse
import base64
import copy
import json
import math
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

POLICY_CLAMP = 18.0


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

        adv_w = np.exp(np.clip(rel_adv / 22.0, -0.9, 1.35)) * (1.0 + 0.20 * won)
        tier_w = np.where(tiers == 0, 1.0, np.where(tiers == 1, 0.95, 0.85))
        w = (adv_w * tier_w).astype(np.float32)
        w = w / max(float(w.mean()), 1e-6)

        self.x = torch.from_numpy(x_pad).to(device)
        self.mask = torch.from_numpy(mask).to(device)
        self.chosen = torch.from_numpy(chosen).to(device)
        self.weights = torch.from_numpy(w).to(device)
        self.cand_counts = counts


class PaddedPolicySplit:
    """二期 PolicyNet 变长候选组张量：同时携带每个候选的一期锚点相对分差 rel_anchor"""

    def __init__(
        self,
        pol_x: np.ndarray,
        pol_cand_f32: np.ndarray,
        pol_gi: np.ndarray,
        pol_gf: np.ndarray,
        indices: np.ndarray,
        device: torch.device,
    ):
        self.count = int(indices.size)
        feat_dim = pol_x.shape[1]
        if self.count == 0:
            self.x = torch.zeros((0, 1, feat_dim), dtype=torch.float32, device=device)
            self.rel_anchor = torch.zeros((0, 1), dtype=torch.float32, device=device)
            self.mask = torch.zeros((0, 1), dtype=torch.bool, device=device)
            self.chosen = torch.zeros((0,), dtype=torch.long, device=device)
            self.weights = torch.zeros((0,), dtype=torch.float32, device=device)
            self.kinds = np.zeros((0,), dtype=np.int32)
            return

        sel_i32 = pol_gi[indices]
        sel_f32 = pol_gf[indices]
        counts = sel_i32[:, 1]
        max_c = int(counts.max())

        x_pad = np.zeros((self.count, max_c, feat_dim), dtype=np.float32)
        anc_pad = np.full((self.count, max_c), -1e9, dtype=np.float32)
        mask = np.zeros((self.count, max_c), dtype=bool)
        chosen = sel_i32[:, 2].astype(np.int64)
        tiers = sel_i32[:, 4]
        kinds = sel_i32[:, 5]
        rel_adv = sel_f32[:, 0].astype(np.float32)
        won = sel_f32[:, 1].astype(np.float32)

        for g in range(self.count):
            st = int(sel_i32[g, 0])
            cnt = int(sel_i32[g, 1])
            x_pad[g, :cnt, :] = pol_x[st : st + cnt]
            anc = pol_cand_f32[st : st + cnt, 1]
            anc_rel = np.clip(anc - anc.max(), -32.0, 0.0)
            anc_pad[g, :cnt] = anc_rel
            mask[g, :cnt] = True

        adv_w = np.exp(np.clip(rel_adv / 20.0, -0.8, 1.4)) * (1.0 + 0.25 * won)
        tier_w = np.where(tiers == 0, 1.0, np.where(tiers == 1, 0.95, 0.85))
        kind_w = np.where(kinds == 1, 1.25, np.where(kinds >= 2, 1.15, 1.0))
        w = (adv_w * tier_w * kind_w).astype(np.float32)
        w = w / max(float(w.mean()), 1e-6)

        self.x = torch.from_numpy(x_pad).to(device)
        self.rel_anchor = torch.from_numpy(anc_pad).to(device)
        self.mask = torch.from_numpy(mask).to(device)
        self.chosen = torch.from_numpy(chosen).to(device)
        self.weights = torch.from_numpy(w).to(device)
        self.kinds = kinds


def compute_train_norm(x_all: np.ndarray, train_mask_rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    sub = x_all[train_mask_rows] if train_mask_rows.any() else x_all
    mean = sub.mean(axis=0, dtype=np.float64).astype(np.float32)
    std = sub.std(axis=0, dtype=np.float64).astype(np.float32)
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
        return self.drop(F.silu(self.norm(self.linear(x))))


class MlpNet(nn.Module):
    def __init__(
        self,
        in_dim: int,
        hidden_dims: tuple[int, ...] = (128, 64),
        out_dim: int = 1,
        dropout: float = 0.10,
        input_mean: np.ndarray | None = None,
        input_std: np.ndarray | None = None,
        zero_init_head: bool = False,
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
        if zero_init_head:
            nn.init.zeros_(self.head.weight)
            nn.init.zeros_(self.head.bias)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        safe_std = torch.where(self.input_std > 1e-6, self.input_std, torch.ones_like(self.input_std))
        cur = (x - self.input_mean) / safe_std
        for blk in self.blocks:
            cur = blk(cur)
        return self.head(cur)


class ResBlock(nn.Module):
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
# 3. 训练子模块：一期基础三网络 + 二期 PolicyNet 残差锚定策略头
# ============================================================================

@torch.no_grad()
def evaluate_listwise_model(model: MlpNet, split_data: PaddedGroupSplit) -> dict[str, float]:
    if split_data.count == 0:
        return {"loss": 0.0, "top1": 0.0, "top3": 0.0, "groups": 0}
    model.eval()
    logits = model(split_data.x).squeeze(-1)
    masked_logits = logits.masked_fill(~split_data.mask, -1e9)
    log_probs = F.log_softmax(masked_logits, dim=-1)
    nll = -log_probs.gather(1, split_data.chosen.unsqueeze(1)).squeeze(1)
    loss = float((nll * split_data.weights).mean().item())
    top1 = float((masked_logits.argmax(dim=-1) == split_data.chosen).float().mean().item())
    k = min(3, masked_logits.shape[1])
    top3 = float((masked_logits.topk(k=k, dim=-1).indices == split_data.chosen.unsqueeze(1)).any(dim=-1).float().mean().item())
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
    val_idx = np.where(splits == 1)[0]
    test_idx = np.where(splits == 2)[0]
    test_exact_idx = np.where((splits == 2) & (tiers == 0))[0]

    train_row_mask = np.zeros((cand_x.shape[0],), dtype=bool)
    for g in train_idx:
        st, cnt = int(group_i32[g, 0]), int(group_i32[g, 1])
        train_row_mask[st : st + cnt] = True
    mean, std = compute_train_norm(cand_x, train_row_mask)

    train_split = PaddedGroupSplit(cand_x, group_i32, group_f32, train_idx, device)
    val_split = PaddedGroupSplit(cand_x, group_i32, group_f32, val_idx, device)
    test_split = PaddedGroupSplit(cand_x, group_i32, group_f32, test_idx, device)
    test_exact_split = PaddedGroupSplit(cand_x, group_i32, group_f32, test_exact_idx, device)

    model = MlpNet(in_dim=in_dim, hidden_dims=(128, 64), out_dim=1, dropout=dropout, input_mean=mean, input_std=std).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs), eta_min=lr * 0.05)

    best_val_loss = float("inf")
    best_state = copy.deepcopy(model.state_dict())
    history: list[dict[str, float]] = []

    print(f"\n🚀 开始训练 {name} (in={in_dim}, train={train_split.count} 组, val={val_split.count} 组, test={test_split.count} 组)")
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(train_split.count, device=device)
        ep_loss_sum, ep_batches = 0.0, 0
        for start in range(0, train_split.count, batch_size):
            b_idx = perm[start : start + batch_size]
            bx, bmask, bchosen, bw = train_split.x[b_idx], train_split.mask[b_idx], train_split.chosen[b_idx], train_split.weights[b_idx]
            logits = model(bx).squeeze(-1)
            masked_logits = logits.masked_fill(~bmask, -1e9)
            nll = -F.log_softmax(masked_logits, dim=-1).gather(1, bchosen.unsqueeze(1)).squeeze(1)
            valid_logits = logits[bmask]
            loss = (nll * bw).mean() + 1e-3 * (valid_logits * valid_logits).mean()

            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()
            ep_loss_sum += float(loss.item())
            ep_batches += 1

        scheduler.step()
        val_m = evaluate_listwise_model(model, val_split)
        train_loss = ep_loss_sum / max(1, ep_batches)
        history.append({"epoch": ep, "train_loss": train_loss, "val_loss": val_m["loss"], "val_top1": val_m["top1"], "val_top3": val_m["top3"]})
        if val_m["loss"] < best_val_loss:
            best_val_loss = val_m["loss"]
            best_state = copy.deepcopy(model.state_dict())
        if ep == 1 or ep % 15 == 0 or ep == epochs:
            print(f"   [{name} ep {ep:02d}/{epochs}] train_loss={train_loss:.4f} | val_loss={val_m['loss']:.4f} val_top1={val_m['top1']*100:.1f}%")

    model.load_state_dict(best_state)
    model.eval()
    final_val = evaluate_listwise_model(model, val_split)
    final_test = evaluate_listwise_model(model, test_split)
    final_test_exact = evaluate_listwise_model(model, test_exact_split)
    return model, {"val": final_val, "test": final_test, "test_exact": final_test_exact, "history": history}


def pearson_corr(a: np.ndarray, b: np.ndarray) -> float:
    if a.size < 3 or float(a.std()) < 1e-8 or float(b.std()) < 1e-8:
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
    model.eval()
    out = model(x_eval)
    pred_res = torch.clamp(out[:, 0], -residual_clamp, residual_clamp)
    final_rel, base_rel, target_res = meta_eval[:, 0], meta_eval[:, 1], meta_eval[:, 2]
    hybrid_pred = base_rel + pred_res

    huber = float(F.huber_loss(pred_res, target_res, delta=12.0).item())
    mae_hybrid = float((final_rel - hybrid_pred).abs().mean().item())
    mae_base = float((final_rel - base_rel).abs().mean().item())

    final_np, base_np, hybrid_np = final_rel.cpu().numpy(), base_rel.cpu().numpy(), hybrid_pred.cpu().numpy()
    rounds_np = info_eval[:, 2].cpu().numpy()
    by_round: dict[str, dict[str, float]] = {}
    for r in range(1, 7):
        rmask = rounds_np == r
        if rmask.any():
            fr, br, hr = final_np[rmask], base_np[rmask], hybrid_np[rmask]
            by_round[str(r)] = {
                "count": int(rmask.sum()),
                "base_corr": pearson_corr(fr, br),
                "hybrid_corr": pearson_corr(fr, hr),
                "base_mae": float(np.abs(fr - br).mean()),
                "hybrid_mae": float(np.abs(fr - hr).mean()),
            }

    premature_pass_misrate = 0.0
    premature_pass_count = 0
    if neg_pos_eval.shape[0] > 0:
        pos_res = torch.clamp(model(neg_pos_eval)[:, 0], -residual_clamp, residual_clamp)
        bad_res = torch.clamp(model(neg_bad_eval)[:, 0], -residual_clamp, residual_clamp)
        v_pos = neg_meta_eval[:, 0] + pos_res
        v_bad = neg_meta_eval[:, 1] + bad_res
        pass_mask = neg_info_eval[:, 3] == 0
        premature_pass_count = int(pass_mask.sum().item())
        if premature_pass_count > 0:
            premature_pass_misrate = float((v_bad[pass_mask] >= v_pos[pass_mask]).float().mean().item())

    return {
        "huber": huber,
        "base_mae": mae_base,
        "hybrid_mae": mae_hybrid,
        "overall_base_corr": pearson_corr(final_np, base_np),
        "overall_hybrid_corr": pearson_corr(final_np, hybrid_np),
        "premature_pass_misrate": premature_pass_misrate,
        "premature_pass_pairs": premature_pass_count,
        "by_round": by_round,
    }


def train_turn_residual_model(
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
) -> tuple[ResidualMlp, dict[str, Any]]:
    total_rows = (turn_x.shape[0] // 4) * 4
    cp_count = total_rows // 4
    tx4 = turn_x[:total_rows].reshape(cp_count, 4, in_dim)
    tm4 = turn_meta[:total_rows].reshape(cp_count, 4, 3)
    ti4 = turn_info[:total_rows].reshape(cp_count, 4, 5)

    cp_split, cp_tier, cp_round = ti4[:, 0, 0], ti4[:, 0, 1], ti4[:, 0, 2]
    norm_cp_mask = (cp_split == 0) & (cp_tier <= 1)
    if not norm_cp_mask.any():
        norm_cp_mask = cp_split == 0
    mean, std = compute_train_norm(tx4[norm_cp_mask].reshape(-1, in_dim), np.ones((int(norm_cp_mask.sum()) * 4,), dtype=bool))

    val_row_mask = (turn_info[:total_rows, 0] == 1) & (turn_info[:total_rows, 1] == 0)
    test_row_mask = (turn_info[:total_rows, 0] == 2) & (turn_info[:total_rows, 1] == 0)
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
    neg_pos_tr = torch.from_numpy(neg_pos_x[neg_tr_mask]).to(device)
    neg_bad_tr = torch.from_numpy(neg_bad_x[neg_tr_mask]).to(device)
    neg_meta_tr = torch.from_numpy(neg_meta[neg_tr_mask]).to(device)
    neg_info_tr = torch.from_numpy(neg_info[neg_tr_mask]).to(device)

    mask = cp_split == 0
    cp_x = torch.from_numpy(tx4[mask]).to(device)
    cp_meta = torch.from_numpy(tm4[mask]).to(device)
    cp_won = torch.from_numpy(ti4[mask, :, 4].astype(np.float32)).to(device)
    w = ((0.85 + 0.05 * cp_round[mask]) * np.where(cp_tier[mask] == 0, 1.0, np.where(cp_tier[mask] == 1, 0.88, prefix_weight))).astype(np.float32)
    cp_weights = torch.from_numpy(w / max(float(w.mean()), 1e-6)).to(device)

    model = ResidualMlp(in_dim=in_dim, hidden_dim=256, num_blocks=2, head_dim=64, out_dim=2, dropout=0.15, input_mean=mean, input_std=std).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1.5e-3)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs), eta_min=5e-5)

    n_cp, n_neg = cp_x.shape[0], neg_pos_tr.shape[0]
    best_score = float("inf")
    best_state = copy.deepcopy(model.state_dict())
    history: list[dict[str, float]] = []

    print(f"\n🚀 开始训练 TurnResidualNet (检查点={n_cp}×4座, 负例对={n_neg})")
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(n_cp, device=device)
        ep_loss, steps = 0.0, 0
        for start in range(0, n_cp, 256):
            idx = perm[start : start + 256]
            B = idx.shape[0]
            out = model(cp_x[idx].view(B * 4, in_dim))
            bw = cp_weights[idx]
            bw4 = bw.unsqueeze(1).expand(B, 4).reshape(B * 4)
            loss_huber = (F.huber_loss(out[:, 0], cp_meta[idx, :, 2].view(B * 4), reduction="none", delta=12.0) * bw4).mean()
            target_probs = cp_won[idx] / cp_won[idx].sum(dim=1, keepdim=True).clamp(min=1.0)
            loss_win = (-(target_probs * F.log_softmax(out[:, 1].view(B, 4), dim=1)).sum(dim=1) * bw).mean()
            loss_contrast = torch.tensor(0.0, device=device)
            if n_neg > 0:
                n_idx = torch.randint(0, n_neg, (min(256, n_neg),), device=device)
                v_pos = neg_meta_tr[n_idx, 0] + model(neg_pos_tr[n_idx])[:, 0]
                v_bad = neg_meta_tr[n_idx, 1] + model(neg_bad_tr[n_idx])[:, 0]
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
        history.append({"epoch": ep, "train_loss": ep_loss / max(1, steps), "val_huber": val_m["huber"], "val_pass_misrate": val_m["premature_pass_misrate"]})
        sc = val_m["huber"] + 5.0 * max(0.0, val_m["premature_pass_misrate"] - 0.005)
        if sc < best_score:
            best_score = sc
            best_state = copy.deepcopy(model.state_dict())
        if ep == 1 or ep % 15 == 0 or ep == epochs:
            print(f"   [TurnResidualNet ep {ep:02d}/{epochs}] exact_val huber={val_m['huber']:.3f} 早pass误判={val_m['premature_pass_misrate']*100:.2f}%")

    model.load_state_dict(best_state)
    model.eval()
    return model, {"selected_variant": f"exact+near+prefix({prefix_weight})", "val": evaluate_turn_model(model, *val_tensors), "test": evaluate_turn_model(model, *test_tensors), "history": history}


# ---------------- 二期 PolicyNet (State-Action 残差锚定策略头) ----------------

@torch.no_grad()
def evaluate_policy_model(
    model: MlpNet,
    split_data: PaddedPolicySplit,
    tau: float = 2.0,
    scale: float = 1.0,
) -> dict[str, Any]:
    if split_data.count == 0:
        return {"loss": 0.0, "phase1_top1": 0.0, "phase2_top1": 0.0, "phase2_top3": 0.0, "by_kind": {}}
    model.eval()
    raw_pol = model(split_data.x).squeeze(-1) * scale
    clamped_pol = torch.clamp(raw_pol, -POLICY_CLAMP, POLICY_CLAMP)

    # 一期基线预测 (pol === 0) vs 二期叠加 PolicyNet 预测
    phase1_scores = split_data.rel_anchor.masked_fill(~split_data.mask, -1e9)
    phase2_scores = (split_data.rel_anchor + clamped_pol).masked_fill(~split_data.mask, -1e9)

    logits = (split_data.rel_anchor + raw_pol) / tau
    masked_logits = logits.masked_fill(~split_data.mask, -1e9)
    nll = -F.log_softmax(masked_logits, dim=-1).gather(1, split_data.chosen.unsqueeze(1)).squeeze(1)
    loss = float((nll * split_data.weights).mean().item())

    p1_hit = (phase1_scores.argmax(dim=-1) == split_data.chosen).float().cpu().numpy()
    p2_hit = (phase2_scores.argmax(dim=-1) == split_data.chosen).float().cpu().numpy()
    k = min(3, phase2_scores.shape[1])
    p2_top3_hit = (phase2_scores.topk(k=k, dim=-1).indices == split_data.chosen.unsqueeze(1)).any(dim=-1).float().cpu().numpy()

    kind_names = {0: "mainTurn", 1: "leech", 2: "competency", 3: "cityTile"}
    by_kind: dict[str, dict[str, Any]] = {}
    for k_id, k_name in kind_names.items():
        kmask = split_data.kinds == k_id
        if kmask.any():
            by_kind[k_name] = {
                "count": int(kmask.sum()),
                "phase1_top1": float(p1_hit[kmask].mean()),
                "phase2_top1": float(p2_hit[kmask].mean()),
                "phase2_top3": float(p2_top3_hit[kmask].mean()),
            }

    return {
        "loss": loss,
        "groups": split_data.count,
        "phase1_top1": float(p1_hit.mean()),
        "phase2_top1": float(p2_hit.mean()),
        "phase2_top3": float(p2_top3_hit.mean()),
        "by_kind": by_kind,
    }


def train_policy_model(
    in_dim: int,
    pol_x: np.ndarray,
    pol_cand_f32: np.ndarray,
    pol_gi: np.ndarray,
    pol_gf: np.ndarray,
    device: torch.device,
    epochs: int = 40,
    batch_size: int = 512,
    lr: float = 1.5e-3,
    tau: float = 2.0,
) -> tuple[MlpNet, dict[str, Any]]:
    splits = pol_gi[:, 3]
    train_idx = np.where(splits == 0)[0]
    val_idx = np.where(splits == 1)[0]
    test_idx = np.where(splits == 2)[0]

    train_row_mask = np.zeros((pol_x.shape[0],), dtype=bool)
    for g in train_idx:
        st, cnt = int(pol_gi[g, 0]), int(pol_gi[g, 1])
        train_row_mask[st : st + cnt] = True
    mean, std = compute_train_norm(pol_x, train_row_mask)

    train_split = PaddedPolicySplit(pol_x, pol_cand_f32, pol_gi, pol_gf, train_idx, device)
    val_split = PaddedPolicySplit(pol_x, pol_cand_f32, pol_gi, pol_gf, val_idx, device)
    test_split = PaddedPolicySplit(pol_x, pol_cand_f32, pol_gi, pol_gf, test_idx, device)

    # 输出层零初始化：Epoch 0 精确等价于一期 AI Pro v1！
    model = MlpNet(
        in_dim=in_dim,
        hidden_dims=(192, 96),
        out_dim=1,
        dropout=0.14,
        input_mean=mean,
        input_std=std,
        zero_init_head=True,
    ).to(device)

    ep0_val = evaluate_policy_model(model, val_split, tau=tau)
    print(
        f"\n🚀 开始训练二期 PolicyNet (in={in_dim}, train={train_split.count} 组, val={val_split.count} 组, test={test_split.count} 组)\n"
        f"   [Epoch 0 一期基线] Val Top-1 = {ep0_val['phase1_top1']*100:.2f}% | "
        + " | ".join(f"{k}: {v['phase1_top1']*100:.1f}%" for k, v in ep0_val["by_kind"].items())
    )

    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=2e-3)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs), eta_min=lr * 0.05)

    best_val_loss = float("inf")
    best_state = copy.deepcopy(model.state_dict())
    history: list[dict[str, float]] = []

    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(train_split.count, device=device)
        ep_loss_sum, ep_batches = 0.0, 0

        for start in range(0, train_split.count, batch_size):
            b_idx = perm[start : start + batch_size]
            bx = train_split.x[b_idx]
            banc = train_split.rel_anchor[b_idx]
            bmask = train_split.mask[b_idx]
            bchosen = train_split.chosen[b_idx]
            bw = train_split.weights[b_idx]

            raw_pol = model(bx).squeeze(-1)
            combined_logits = ((banc + raw_pol) / tau).masked_fill(~bmask, -1e9)
            nll = -F.log_softmax(combined_logits, dim=-1).gather(1, bchosen.unsqueeze(1)).squeeze(1)

            # L2 输出幅度先验正则：确保仅在人类高手一致性显著时修正 AI+，不推翻 AI+ 大分差战术判断
            valid_pol = raw_pol[bmask]
            reg_pol = 3.5e-3 * (valid_pol * valid_pol).mean()
            loss = (nll * bw).mean() + reg_pol

            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()

            ep_loss_sum += float(loss.item())
            ep_batches += 1

        scheduler.step()
        val_m = evaluate_policy_model(model, val_split, tau=tau)
        tr_loss = ep_loss_sum / max(1, ep_batches)
        history.append({
            "epoch": ep,
            "train_loss": tr_loss,
            "val_loss": val_m["loss"],
            "val_top1": val_m["phase2_top1"],
            "val_top3": val_m["phase2_top3"],
        })
        if val_m["loss"] < best_val_loss:
            best_val_loss = val_m["loss"]
            best_state = copy.deepcopy(model.state_dict())

        if ep == 1 or ep % 10 == 0 or ep == epochs:
            main_acc = val_m["by_kind"].get("mainTurn", {}).get("phase2_top1", 0.0) * 100
            leech_acc = val_m["by_kind"].get("leech", {}).get("phase2_top1", 0.0) * 100
            print(
                f"   [PolicyNet ep {ep:02d}/{epochs}] train_loss={tr_loss:.4f} | val_loss={val_m['loss']:.4f} "
                f"Val Top-1={val_m['phase2_top1']*100:.2f}% (mainTurn={main_acc:.1f}%, leech={leech_acc:.1f}%)"
            )

    model.load_state_dict(best_state)
    model.eval()

    # 在验证集上做保守度缩放系数校准（兼顾实战搜索稳定性，默认优先 <= 1.0 的保守高置信度区间）
    best_scale = 0.85
    best_val_top1 = -1.0
    for sc in [0.55, 0.70, 0.85, 1.00]:
        m_sc = evaluate_policy_model(model, val_split, tau=tau, scale=sc)
        # 优先选择主行动 Top-1 最高且不过度激进的缩放系数
        main_t1 = m_sc["by_kind"].get("mainTurn", {}).get("phase2_top1", m_sc["phase2_top1"])
        score_sc = 0.7 * main_t1 + 0.3 * m_sc["phase2_top1"]
        if score_sc > best_val_top1 + 1e-4:
            best_val_top1 = score_sc
            best_scale = sc

    with torch.no_grad():
        model.head.weight.mul_(best_scale)
        model.head.bias.mul_(best_scale)

    final_val = evaluate_policy_model(model, val_split, tau=tau, scale=1.0)
    final_test = evaluate_policy_model(model, test_split, tau=tau, scale=1.0)

    print(f"\n✅ 二期 PolicyNet 最优模型验收 (输出校准系数={best_scale}):")
    print(f"   Test 总体真人吻合率: 一期 {final_test['phase1_top1']*100:.2f}%  -->  二期 {final_test['phase2_top1']*100:.2f}% (Top-3: {final_test['phase2_top3']*100:.2f}%)")
    for k_name, km in final_test["by_kind"].items():
        print(f"     - {k_name:<11s} (n={km['count']:4d}): 一期 {km['phase1_top1']*100:5.1f}%  -->  二期 {km['phase2_top1']*100:5.1f}%")

    return model, {
        "calibrated_scale": best_scale,
        "val": final_val,
        "test": final_test,
        "history": history,
    }


# ============================================================================
# 4. 序列化导出与 TS 算子级数值对齐自检
# ============================================================================

def encode_tensor(arr: np.ndarray, dtype: str = "f32") -> dict[str, Any]:
    shape = list(arr.shape)
    flat = np.ascontiguousarray(arr.reshape(-1))
    if dtype == "f16":
        return {"dtype": "f16", "shape": shape, "b64": base64.b64encode(flat.astype("<f2").tobytes()).decode("ascii")}
    return {"dtype": "f32", "shape": shape, "b64": base64.b64encode(flat.astype("<f4").tobytes()).decode("ascii")}


def export_linear(lin: nn.Linear, weight_dtype: str) -> dict[str, Any]:
    return {
        "inDim": int(lin.in_features),
        "outDim": int(lin.out_features),
        "weight": encode_tensor(lin.weight.detach().cpu().numpy(), dtype=weight_dtype),
        "bias": encode_tensor(lin.bias.detach().cpu().numpy(), dtype="f32"),
    }


def export_layernorm(ln: nn.LayerNorm) -> dict[str, Any]:
    return {
        "dim": int(ln.normalized_shape[0]),
        "eps": float(ln.eps),
        "weight": encode_tensor(ln.weight.detach().cpu().numpy(), dtype="f32"),
        "bias": encode_tensor(ln.bias.detach().cpu().numpy(), dtype="f32"),
    }


def export_mlp_spec(model: MlpNet, weight_dtype: str) -> dict[str, Any]:
    return {
        "kind": "mlp",
        "inDim": model.in_dim,
        "outDim": model.out_dim,
        "inputMean": encode_tensor(model.input_mean.detach().cpu().numpy(), dtype="f32"),
        "inputStd": encode_tensor(model.input_std.detach().cpu().numpy(), dtype="f32"),
        "blocks": [
            {"linear": export_linear(blk.linear, weight_dtype), "norm": export_layernorm(blk.norm), "activation": "silu"}
            for blk in model.blocks
        ],
        "head": export_linear(model.head, weight_dtype),
    }


def export_residual_spec(model: ResidualMlp, weight_dtype: str) -> dict[str, Any]:
    return {
        "kind": "residual_mlp",
        "inDim": model.in_dim,
        "hiddenDim": model.hidden_dim,
        "headDim": model.head_dim,
        "outDim": model.out_dim,
        "inputMean": encode_tensor(model.input_mean.detach().cpu().numpy(), dtype="f32"),
        "inputStd": encode_tensor(model.input_std.detach().cpu().numpy(), dtype="f32"),
        "stem": {"linear": export_linear(model.stem_lin, weight_dtype), "norm": export_layernorm(model.stem_ln)},
        "blocks": [
            {
                "dim": model.hidden_dim,
                "fc1": export_linear(blk.fc1, weight_dtype),
                "ln1": export_layernorm(blk.ln1),
                "fc2": export_linear(blk.fc2, weight_dtype),
                "ln2": export_layernorm(blk.ln2),
            }
            for blk in model.blocks
        ],
        "headHidden": {"linear": export_linear(model.head_lin, weight_dtype), "norm": export_layernorm(model.head_ln)},
        "headOut": export_linear(model.head_out, weight_dtype),
    }


def decode_tensor_np(enc: dict[str, Any] | list[float]) -> np.ndarray:
    if isinstance(enc, list):
        return np.array(enc, dtype=np.float32)
    raw = base64.b64decode(enc["b64"])
    return np.frombuffer(raw, dtype="<f2" if enc["dtype"] == "f16" else "<f4").astype(np.float32)


def simulate_ts_mlp_forward(spec: dict[str, Any], x: np.ndarray) -> np.ndarray:
    mean = decode_tensor_np(spec["inputMean"])
    std = decode_tensor_np(spec["inputStd"])
    inv_std = np.where(std > 1e-6, 1.0 / std, 1.0).astype(np.float32)
    cur = (x.astype(np.float32) - mean) * inv_std
    for blk in spec["blocks"]:
        ls = blk["linear"]
        w = decode_tensor_np(ls["weight"]).reshape(ls["outDim"], ls["inDim"])
        b = decode_tensor_np(ls["bias"])
        cur = cur @ w.T + b
        if "norm" in blk and blk["norm"] is not None:
            ns = blk["norm"]
            nw = decode_tensor_np(ns["weight"])
            nb = decode_tensor_np(ns["bias"])
            eps = float(ns.get("eps", 1e-5))
            m = cur.mean(axis=-1, keepdims=True)
            var = ((cur - m) ** 2).mean(axis=-1, keepdims=True)
            cur = (cur - m) / np.sqrt(var + eps) * nw + nb
        cur = cur / (1.0 + np.exp(-cur))
    hs = spec["head"]
    hw = decode_tensor_np(hs["weight"]).reshape(hs["outDim"], hs["inDim"])
    hb = decode_tensor_np(hs["bias"])
    return cur @ hw.T + hb


# ============================================================================
# 5. CLI 入口
# ============================================================================

def main() -> None:
    parser = argparse.ArgumentParser(description="Train AI Pro Phase 2 Neural Bundle (DraftNet + PlacementNet + TurnResidualNet + PolicyNet)")
    parser.add_argument("--data", type=str, default="packages/bot/runs/bga-dataset/bga-dataset.tar.gz", help="导出目录或 bga-dataset.tar.gz")
    parser.add_argument("--out", type=str, default="bgaNeural_v2.json", help="输出二期权重 JSON 路径")
    parser.add_argument("--extract-arena", type=str, default="arena_colab.mjs", help="若数据包内含 arena_colab.mjs，自动写出供 Colab 对打使用")
    parser.add_argument("--report", type=str, default="training_report_v2.json", help="离线指标诊断报告路径")
    parser.add_argument("--dtype", type=str, choices=["f16", "f32"], default="f16", help="线性层权重导出精度")
    parser.add_argument("--epochs-policy", type=int, default=40, help="二期 PolicyNet 训练轮数")
    parser.add_argument("--retrain-all", action="store_true", help="即使存在一期 bgaNeuralV1.json 也从头重训全部 4 个网络")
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
            f"📊 数据集加载成功 (formatVersion={manifest.get('formatVersion', 1)}): "
            f"setupComplete={stats['setupCompleteGames']} 局 (exact={stats['exactGames']}, near={stats['nearGames']}, prefix={stats['prefixGames']})"
        )

        # 若归档中包含 arena_colab.mjs，自动拷贝至当前工作目录方便下一步直接运行同种子对打验收
        arena_in_tar = ds_dir / "arena_colab.mjs"
        if arena_in_tar.exists() and args.extract_arena:
            dst_arena = Path(args.extract_arena)
            if arena_in_tar.resolve() != dst_arena.resolve():
                dst_arena.write_bytes(arena_in_tar.read_bytes())
                print(f"🏟️  已提取自包含同种子验收器 -> {dst_arena} ({dst_arena.stat().st_size / 1024 / 1024:.2f} MB)")

        v1_in_tar = ds_dir / "bgaNeuralV1.json"
        v1_spec: dict[str, Any] | None = None
        if v1_in_tar.exists() and not args.retrain_all:
            v1_spec = json.loads(v1_in_tar.read_text("utf-8"))
            print("🔒 检测到一期已验收权重 bgaNeuralV1.json：锁定一期基础三网络，确保与 phase1Anchor 100% 精确对齐！")

        if v1_spec is None:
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

        pol_x = read_bin(ds_dir, files["policyX"])
        pol_cand = read_bin(ds_dir, files["policyCandF32"])
        pol_gi = read_bin(ds_dir, files["policyGroupI32"])
        pol_gf = read_bin(ds_dir, files["policyGroupF32"])

    if not np.isfinite(pol_x).all() or not np.isfinite(pol_cand).all():
        raise ValueError("二期 PolicyNet 输入张量存在 NaN 或 Inf！")

    draft_rep: dict[str, Any] = {"reused_v1": True}
    place_rep: dict[str, Any] = {"reused_v1": True}
    turn_rep: dict[str, Any] = {"reused_v1": True}

    if v1_spec is not None:
        draft_spec = v1_spec["draftNet"]
        place_spec = v1_spec["placementNet"]
        turn_spec = v1_spec["turnNet"]
    else:
        draft_model, draft_rep = train_listwise_model("DraftNet", int(dims["draft"]), draft_x, draft_gi, draft_gf, device)
        place_model, place_rep = train_listwise_model("PlacementNet", int(dims["place"]), place_x, place_gi, place_gf, device)
        turn_model, turn_rep = train_turn_residual_model(int(dims["common"]), turn_x, turn_meta, turn_info, neg_pos_x, neg_bad_x, neg_meta, neg_info, device)
        draft_spec = export_mlp_spec(draft_model, args.dtype)
        place_spec = export_mlp_spec(place_model, args.dtype)
        turn_spec = export_residual_spec(turn_model, args.dtype)

    # 训练二期 PolicyNet
    pol_model, pol_rep = train_policy_model(
        in_dim=int(dims["policy"]),
        pol_x=pol_x,
        pol_cand_f32=pol_cand,
        pol_gi=pol_gi,
        pol_gf=pol_gf,
        device=device,
        epochs=args.epochs_policy,
    )
    pol_spec = export_mlp_spec(pol_model, args.dtype)

    # PolicyNet PyTorch ↔ TS 解码前向数值对齐校验
    sample_n = min(64, pol_x.shape[0])
    if sample_n > 0:
        sample_np = pol_x[:sample_n]
        with torch.no_grad():
            pt_out = pol_model(torch.from_numpy(sample_np).to(device)).cpu().numpy()
        ts_out = simulate_ts_mlp_forward(pol_spec, sample_np)
        max_diff = float(np.abs(pt_out - ts_out).max())
        mean_diff = float(np.abs(pt_out - ts_out).mean())
        tol = 1e-4 if args.dtype == "f32" else 8e-2
        print(f"\n🔍 PolicyNet PyTorch ↔ TS 解码对齐校验 ({args.dtype}): max_diff={max_diff:.6f}, mean_diff={mean_diff:.6f}")
        if max_diff > tol:
            raise RuntimeError(f"PolicyNet 数值对齐偏差超限: {max_diff} > {tol}")

    bundle_v2 = {
        "formatVersion": 1,
        "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "contractVersion": int(manifest["contractVersion"]),
        "gamesCount": int(stats["setupCompleteGames"]),
        "notes": (
            f"Phase2: DraftNet({dims['draft']}d) + PlacementNet({dims['place']}d) + "
            f"TurnResidualNet({dims['common']}d) + PolicyNet({dims['policy']}d, scale={pol_rep['calibrated_scale']}, dtype={args.dtype})"
        ),
        "draftNet": draft_spec,
        "placementNet": place_spec,
        "turnNet": turn_spec,
        "policyNet": pol_spec,
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(bundle_v2, separators=(",", ":")), encoding="utf-8")
    size_mb = out_path.stat().st_size / (1024 * 1024)

    elapsed = time.time() - t0
    full_report = {
        "trainedAt": bundle_v2["trainedAt"],
        "elapsedSec": round(elapsed, 2),
        "device": str(device),
        "dtype": args.dtype,
        "weightsFile": str(out_path),
        "weightsSizeMB": round(size_mb, 3),
        "datasetStats": stats,
        "datasetCounts": manifest["counts"],
        "policyNet": {k: v for k, v in pol_rep.items() if k != "history"},
        "histories": {"policyNet": pol_rep["history"]},
        "reusedPhase1Base": v1_spec is not None,
    }
    Path(args.report).write_text(json.dumps(full_report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"\n🎉 二期训练完成！耗时 {elapsed:.1f}s -> {out_path} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
