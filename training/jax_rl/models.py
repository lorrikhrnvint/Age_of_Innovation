"""双后端（JAX TPU/A100 bfloat16 + lax.scan 极速后端 & 纯 NumPy 精确解析梯度后端）模型与损失定义。

架构严格对齐 C++20 simd_nn.cpp 与 TS exportBaseWeights.ts：
  1. 冻结基座：td50 (392->192->112->1) + td52 (392->256->112->1)
  2. 扩展残差价值塔 ResTower：736 (= 512 + 112 + 112) -> 256 (LN+SiLU) -> 128 (LN+SiLU) -> 1
     + 跨轮多步辅助头 AuxHead：128 -> 15 (5d 终局五项分拆解 + 10d R+1/R+2 跨轮次里程碑)
  3. 宏动作增量先验网络 ActionPriorMLP：96 -> 64 (LN+SiLU) -> 1
  4. 扩宽开局网络：DraftNetExp (232d) 与 PlacementNetExp (80d)，带基础列 L2 防遗忘锚点
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .aoiw_io import read_aoiw_bundle, write_aoiw_bundle

try:
    import jax
    import jax.numpy as jnp

    HAS_JAX = True
except Exception:  # pragma: no cover - local macOS without jax falls back to vectorized NumPy
    jax = None  # type: ignore
    jnp = None  # type: ignore
    HAS_JAX = False

try:
    import optax  # type: ignore

    HAS_OPTAX = True
except Exception:  # pragma: no cover
    optax = None  # type: ignore
    HAS_OPTAX = False


AUX_DIM = 15  # 5d final breakdown + 10d R+1/R+2 milestones


def ensure_aux_head_tensors(
    tensors: Dict[str, np.ndarray],
    seed: int = 20261229,
) -> Dict[str, np.ndarray]:
    """确保参数字典包含跨轮多步辅助头 aux.head.{weight,bias} [15, 128]（训练期专用，C++ 推理自动忽略）。"""
    out = {k: np.array(v, dtype=np.float32, copy=True) for k, v in tensors.items()}
    if "aux.head.weight" not in out or "aux.head.bias" not in out:
        rng = np.random.RandomState(seed)
        scale = float(np.sqrt(2.0 / 128.0)) * 0.25
        out["aux.head.weight"] = (rng.randn(AUX_DIM, 128) * scale).astype(np.float32)
        out["aux.head.bias"] = np.zeros((AUX_DIM,), dtype=np.float32)
    return out


# ============================================================================
# 纯 NumPy 精确前向 + 解析反向传播 + AdamW（支持本地 CPU 零依赖冷启动训练与差分单测）
# ============================================================================


def _np_relu(x: np.ndarray) -> np.ndarray:
    return np.maximum(x, 0.0)


def _np_sigmoid(x: np.ndarray) -> np.ndarray:
    xc = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-xc))


def np_forward_td_frozen(
    params: Dict[str, np.ndarray],
    x512: np.ndarray,
    rounds: np.ndarray,
    cur_vp: np.ndarray,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """冻结基座 td50 + td52 批量前向，返回 (base_pred [B], h50 [B,112], h52 [B,112])。"""
    x392 = x512[:, :392]
    r_idx = np.clip(rounds.astype(np.int32) - 1, 0, 5)

    h50_0 = _np_relu(x392 @ params["td50.fc0.weight"].T + params["td50.fc0.bias"])
    h50_1 = _np_relu(h50_0 @ params["td50.fc1.weight"].T + params["td50.fc1.bias"])
    raw50 = (h50_1 @ params["td50.fc2.weight"].T + params["td50.fc2.bias"]).squeeze(-1)
    pred50 = 20.0 * raw50 + params["td50.offset"][r_idx]

    h52_0 = _np_relu(x392 @ params["td52.fc0.weight"].T + params["td52.fc0.bias"])
    h52_1 = _np_relu(h52_0 @ params["td52.fc1.weight"].T + params["td52.fc1.bias"])
    raw52 = (h52_1 @ params["td52.fc2.weight"].T + params["td52.fc2.bias"]).squeeze(-1)
    pred52 = 20.0 * raw52 + params["td52.offset"][r_idx]

    base_pred = cur_vp + 0.5 * (pred50 + pred52)
    return base_pred.astype(np.float32), h50_1.astype(np.float32), h52_1.astype(np.float32)


def _np_linear_fwd(x: np.ndarray, w: np.ndarray, b: np.ndarray) -> Tuple[np.ndarray, Tuple[np.ndarray, np.ndarray]]:
    return x @ w.T + b, (x, w)


def _np_linear_bwd(dy: np.ndarray, cache: Tuple[np.ndarray, np.ndarray]) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    x, w = cache
    dw = dy.T @ x
    db = dy.sum(axis=0)
    dx = dy @ w
    return dx, dw, db


def _np_ln_silu_fwd(
    z: np.ndarray,
    gamma: np.ndarray,
    beta: np.ndarray,
    eps: float = 1e-5,
) -> Tuple[np.ndarray, Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    mu = z.mean(axis=-1, keepdims=True)
    diff = z - mu
    var = (diff * diff).mean(axis=-1, keepdims=True)
    inv_std = 1.0 / np.sqrt(var + eps)
    z_hat = diff * inv_std
    u = z_hat * gamma + beta
    sig = _np_sigmoid(u)
    a = u * sig
    return a, (z_hat, inv_std, gamma, u, sig)


def _np_ln_silu_bwd(
    da: np.ndarray,
    cache: Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray],
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    z_hat, inv_std, gamma, u, sig = cache
    du = da * (sig * (1.0 + u * (1.0 - sig)))
    dgamma = (du * z_hat).sum(axis=0)
    dbeta = du.sum(axis=0)
    dz_hat = du * gamma
    dim = float(z_hat.shape[-1])
    dz = (inv_std / dim) * (
        dim * dz_hat
        - dz_hat.sum(axis=-1, keepdims=True)
        - z_hat * (dz_hat * z_hat).sum(axis=-1, keepdims=True)
    )
    return dz, dgamma, dbeta


def _np_huber_loss_and_grad(
    pred: np.ndarray,
    target: np.ndarray,
    delta: float,
    weights: Optional[np.ndarray] = None,
) -> Tuple[float, np.ndarray]:
    diff = pred - target
    abs_d = np.abs(diff)
    quad = np.minimum(abs_d, delta)
    lin = abs_d - quad
    elem = 0.5 * quad * quad + delta * lin
    d_elem = np.where(abs_d <= delta, diff, delta * np.sign(diff))

    if weights is not None:
        w = weights
        if w.ndim < elem.ndim:
            w = w[:, None]
        denom = float(np.maximum(1e-8, np.sum(w) * (elem.shape[1] if elem.ndim == 2 and weights.ndim == 1 else 1.0)))
        loss = float(np.sum(elem * w) / denom)
        grad = (d_elem * w) / denom
    else:
        denom = float(max(1, elem.size))
        loss = float(np.sum(elem) / denom)
        grad = d_elem / denom
    return loss, grad.astype(np.float32)


def np_predict_value_batch(
    params: Dict[str, np.ndarray],
    x512: np.ndarray,
    rounds: np.ndarray,
    cur_vp: np.ndarray,
    is_exp: np.ndarray,
    res_gate_base: float = 0.0,
    res_scale_exp: float = 1.0,
) -> np.ndarray:
    """批量前向预测终局总分（与 C++ NeuralModel::predict_seat_total_vp 严格对齐）。"""
    base_pred, h50, h52 = np_forward_td_frozen(params, x512, rounds, cur_vp)
    gate = np.where(is_exp > 0.5, res_scale_exp, res_gate_base).astype(np.float32)
    if np.all(np.abs(gate) < 1e-8):
        return base_pred
    res_in = np.concatenate([x512, h50, h52], axis=-1)
    z0, _ = _np_linear_fwd(res_in, params["res.fc0.weight"], params["res.fc0.bias"])
    h0, _ = _np_ln_silu_fwd(z0, params["res.ln0.weight"], params["res.ln0.bias"])
    z1, _ = _np_linear_fwd(h0, params["res.fc1.weight"], params["res.fc1.bias"])
    h1, _ = _np_ln_silu_fwd(z1, params["res.ln1.weight"], params["res.ln1.bias"])
    raw, _ = _np_linear_fwd(h1, params["res.head.weight"], params["res.head.bias"])
    delta_vp = np.clip(20.0 * raw.squeeze(-1), -65.0, 65.0)
    return (base_pred + gate * delta_vp).astype(np.float32)


def np_value_loss_and_grads(
    params: Dict[str, np.ndarray],
    val_feat: np.ndarray,
    val_meta: np.ndarray,
    val_bd: np.ndarray,
    val_ms: np.ndarray,
    res_gate_base: float = 0.0,
    res_scale_exp: float = 1.0,
    base_anchor_weight: float = 0.50,
    aux_bd_weight: float = 0.20,
    aux_ms_weight: float = 0.20,
) -> Tuple[Dict[str, float], Dict[str, np.ndarray]]:
    """计算 ResTower + AuxHead 的联合损失与精确解析梯度（td50/td52 严格冻结）。"""
    rounds = val_meta[:, 0]
    cur_vp = val_meta[:, 1]
    is_exp = val_meta[:, 2]
    sample_w = val_meta[:, 3]
    td_target = val_meta[:, 4]

    base_pred, h50, h52 = np_forward_td_frozen(params, val_feat, rounds, cur_vp)
    res_in = np.concatenate([val_feat, h50, h52], axis=-1)

    z0, c_fc0 = _np_linear_fwd(res_in, params["res.fc0.weight"], params["res.fc0.bias"])
    h0, c_ln0 = _np_ln_silu_fwd(z0, params["res.ln0.weight"], params["res.ln0.bias"])
    z1, c_fc1 = _np_linear_fwd(h0, params["res.fc1.weight"], params["res.fc1.bias"])
    h1, c_ln1 = _np_ln_silu_fwd(z1, params["res.ln1.weight"], params["res.ln1.bias"])

    raw_res, c_head = _np_linear_fwd(h1, params["res.head.weight"], params["res.head.bias"])
    raw_1d = raw_res.squeeze(-1)
    unclipped_delta = 20.0 * raw_1d
    delta_vp = np.clip(unclipped_delta, -65.0, 65.0)
    clip_mask = ((unclipped_delta >= -65.0) & (unclipped_delta <= 65.0)).astype(np.float32)

    gate = np.where(is_exp > 0.5, res_scale_exp, res_gate_base).astype(np.float32)
    v_pred = base_pred + gate * delta_vp

    # 1. TD(λ=0.85) 主价值 Huber Loss (delta = 8.0 VP)
    l_td, dv_pred = _np_huber_loss_and_grad(v_pred, td_target, delta=8.0, weights=sample_w)
    d_raw_1d = dv_pred * gate * clip_mask * 20.0

    # 2. 防遗忘基础局零偏移蒸馏锚点 L_BaseAnchor：约束纯基础局上 ResTower 输出恒近 0 (< 0.5 VP)
    base_mask = (1.0 - is_exp) * sample_w
    if float(np.sum(base_mask)) > 1e-6 and base_anchor_weight > 0.0:
        l_anchor, d_anchor_delta = _np_huber_loss_and_grad(
            delta_vp, np.zeros_like(delta_vp), delta=2.0, weights=base_mask
        )
        d_raw_1d = d_raw_1d + base_anchor_weight * d_anchor_delta * clip_mask * 20.0
    else:
        l_anchor = 0.0

    # 3. 5d 终局分源拆解 + 10d R+1/R+2 跨轮里程碑辅助监督（让隐层学透长期产能/建宫殿/消标记规划）
    aux_out, c_aux = _np_linear_fwd(h1, params["aux.head.weight"], params["aux.head.bias"])
    l_bd, d_aux_bd = _np_huber_loss_and_grad(aux_out[:, :5], val_bd, delta=0.5, weights=sample_w)
    l_ms, d_aux_ms = _np_huber_loss_and_grad(aux_out[:, 5:], val_ms, delta=0.5, weights=sample_w)
    d_aux = np.concatenate([aux_bd_weight * d_aux_bd, aux_ms_weight * d_aux_ms], axis=-1)

    dh1_from_res, dw_head, db_head = _np_linear_bwd(d_raw_1d[:, None], c_head)
    dh1_from_aux, dw_aux, db_aux = _np_linear_bwd(d_aux, c_aux)
    dh1 = dh1_from_res + dh1_from_aux

    dz1, dg_ln1, db_ln1 = _np_ln_silu_bwd(dh1, c_ln1)
    dh0, dw_fc1, db_fc1 = _np_linear_bwd(dz1, c_fc1)
    dz0, dg_ln0, db_ln0 = _np_ln_silu_bwd(dh0, c_ln0)
    _, dw_fc0, db_fc0 = _np_linear_bwd(dz0, c_fc0)

    grads = {
        "res.fc0.weight": dw_fc0,
        "res.fc0.bias": db_fc0,
        "res.ln0.weight": dg_ln0,
        "res.ln0.bias": db_ln0,
        "res.fc1.weight": dw_fc1,
        "res.fc1.bias": db_fc1,
        "res.ln1.weight": dg_ln1,
        "res.ln1.bias": db_ln1,
        "res.head.weight": dw_head,
        "res.head.bias": db_head,
        "aux.head.weight": dw_aux,
        "aux.head.bias": db_aux,
    }
    metrics = {
        "val_total": float(l_td + base_anchor_weight * l_anchor + aux_bd_weight * l_bd + aux_ms_weight * l_ms),
        "val_td": float(l_td),
        "val_anchor": float(l_anchor),
        "val_bd": float(l_bd),
        "val_ms": float(l_ms),
    }
    return metrics, grads


def np_prior_pairwise_loss_and_grads(
    params: Dict[str, np.ndarray],
    pos_96: np.ndarray,
    neg_96: np.ndarray,
    weights: np.ndarray,
    margin: float = 0.25,
) -> Tuple[Tuple[float, float], Dict[str, np.ndarray]]:
    """Stage 0 真人宏回合对比对 (pos_96, neg_96) 排序损失与解析梯度。"""
    bsz = pos_96.shape[0]
    both = np.concatenate([pos_96, neg_96], axis=0)
    z0, c_fc0 = _np_linear_fwd(both, params["prior.fc0.weight"], params["prior.fc0.bias"])
    h0, c_ln0 = _np_ln_silu_fwd(z0, params["prior.ln0.weight"], params["prior.ln0.bias"])
    logits, c_head = _np_linear_fwd(h0, params["prior.head.weight"], params["prior.head.bias"])
    l_pos = logits[:bsz, 0]
    l_neg = logits[bsz:, 0]

    diff = l_pos - l_neg - margin
    # softplus(-diff) = log(1 + exp(-diff))
    prob_wrong = _np_sigmoid(-diff)
    elem_loss = np.log1p(np.exp(-np.abs(diff))) + np.maximum(-diff, 0.0)
    w_norm = weights / np.maximum(1e-8, float(np.sum(weights)))
    loss = float(np.sum(elem_loss * w_norm))
    acc = float(np.mean((l_pos > l_neg).astype(np.float32)))

    d_diff = -prob_wrong * w_norm
    d_logits = np.concatenate([d_diff, -d_diff], axis=0)[:, None].astype(np.float32)

    dh0, dw_head, db_head = _np_linear_bwd(d_logits, c_head)
    dz0, dg_ln0, db_ln0 = _np_ln_silu_bwd(dh0, c_ln0)
    _, dw_fc0, db_fc0 = _np_linear_bwd(dz0, c_fc0)
    grads = {
        "prior.fc0.weight": dw_fc0,
        "prior.fc0.bias": db_fc0,
        "prior.ln0.weight": dg_ln0,
        "prior.ln0.bias": db_ln0,
        "prior.head.weight": dw_head,
        "prior.head.bias": db_head,
    }
    return (loss, acc), grads


def np_prior_gumbel_kl_loss_and_grads(
    params: Dict[str, np.ndarray],
    pri_feat: np.ndarray,  # [B, 8, 96]
    pri_probs: np.ndarray,  # [B, 8]
    pri_valid: np.ndarray,  # [B]
) -> Tuple[float, Dict[str, np.ndarray]]:
    """Stage 1/2 Gumbel MCTS Completed-Q 改进策略分布交叉熵蒸馏损失与梯度。"""
    bsz, k_max, dim = pri_feat.shape
    flat = pri_feat.reshape(bsz * k_max, dim)
    z0, c_fc0 = _np_linear_fwd(flat, params["prior.fc0.weight"], params["prior.fc0.bias"])
    h0, c_ln0 = _np_ln_silu_fwd(z0, params["prior.ln0.weight"], params["prior.ln0.bias"])
    logits_flat, c_head = _np_linear_fwd(h0, params["prior.head.weight"], params["prior.head.bias"])
    logits = logits_flat.reshape(bsz, k_max)

    ar = np.arange(k_max)[None, :]
    valid_mask = (ar < pri_valid[:, None]).astype(np.float32)
    masked_logits = np.where(valid_mask > 0.5, logits, -1e9)
    max_l = np.max(masked_logits, axis=-1, keepdims=True)
    exp_l = np.exp(np.clip(masked_logits - max_l, -25.0, 0.0)) * valid_mask
    pred_probs = exp_l / np.maximum(1e-8, np.sum(exp_l, axis=-1, keepdims=True))

    target_p = pri_probs * valid_mask
    target_p = target_p / np.maximum(1e-8, np.sum(target_p, axis=-1, keepdims=True))

    log_pred = np.log(np.maximum(1e-8, pred_probs))
    ce = -np.sum(target_p * log_pred, axis=-1)
    loss = float(np.mean(ce))

    d_logits = ((pred_probs - target_p) * valid_mask / float(max(1, bsz))).reshape(bsz * k_max, 1).astype(np.float32)
    dh0, dw_head, db_head = _np_linear_bwd(d_logits, c_head)
    dz0, dg_ln0, db_ln0 = _np_ln_silu_bwd(dh0, c_ln0)
    _, dw_fc0, db_fc0 = _np_linear_bwd(dz0, c_fc0)
    grads = {
        "prior.fc0.weight": dw_fc0,
        "prior.fc0.bias": db_fc0,
        "prior.ln0.weight": dg_ln0,
        "prior.ln0.bias": db_ln0,
        "prior.head.weight": dw_head,
        "prior.head.bias": db_head,
    }
    return loss, grads


def _std_mlp_block_count(params: Dict[str, np.ndarray], prefix: str) -> int:
    cnt = 0
    while f"{prefix}.b{cnt}.fc.weight" in params:
        cnt += 1
    return cnt


def _np_std_mlp_fwd_bwd(
    params: Dict[str, np.ndarray],
    prefix: str,
    x: np.ndarray,
) -> Tuple[np.ndarray, Any]:
    mean = params[f"{prefix}.input_mean"]
    std = np.where(params[f"{prefix}.input_std"] > 1e-6, params[f"{prefix}.input_std"], 1.0)
    cur = ((x - mean) / std).astype(np.float32)
    n_blk = _std_mlp_block_count(params, prefix)
    blk_caches = []
    for bi in range(n_blk):
        bp = f"{prefix}.b{bi}"
        z, c_fc = _np_linear_fwd(cur, params[f"{bp}.fc.weight"], params[f"{bp}.fc.bias"])
        has_ln = f"{bp}.ln.weight" in params
        if has_ln:
            cur, c_act = _np_ln_silu_fwd(z, params[f"{bp}.ln.weight"], params[f"{bp}.ln.bias"])
        else:
            sig = _np_sigmoid(z)
            cur = z * sig
            c_act = (z, sig)
        blk_caches.append((bp, has_ln, c_fc, c_act))
    out, c_head = _np_linear_fwd(cur, params[f"{prefix}.head.weight"], params[f"{prefix}.head.bias"])

    def backward(dout_1d: np.ndarray) -> Dict[str, np.ndarray]:
        grads: Dict[str, np.ndarray] = {}
        dcur, dw_h, db_h = _np_linear_bwd(dout_1d[:, None].astype(np.float32), c_head)
        grads[f"{prefix}.head.weight"] = dw_h
        grads[f"{prefix}.head.bias"] = db_h
        for bp, has_ln, c_fc, c_act in reversed(blk_caches):
            if has_ln:
                dz, dgw, dgb = _np_ln_silu_bwd(dcur, c_act)
                grads[f"{bp}.ln.weight"] = dgw
                grads[f"{bp}.ln.bias"] = dgb
            else:
                z, sig = c_act
                dz = dcur * (sig * (1.0 + z * (1.0 - sig)))
            dcur, dw, db = _np_linear_bwd(dz, c_fc)
            grads[f"{bp}.fc.weight"] = dw
            grads[f"{bp}.fc.bias"] = db
        return grads

    return out[:, 0], backward


def np_std_mlp_pairwise_loss_and_grads(
    params: Dict[str, np.ndarray],
    init_params: Dict[str, np.ndarray],
    prefix: str,
    pos_x: np.ndarray,
    neg_x: np.ndarray,
    weights: np.ndarray,
    base_in_dim: int,
    anchor_l2: float = 0.05,
    margin: float = 0.20,
    exp_cols_only: bool = False,
) -> Tuple[Tuple[float, float], Dict[str, np.ndarray]]:
    """DraftNetExp / PlacementNetExp Stage 0 成对排序损失 + 原基础列防遗忘保护。

    当 exp_cols_only=True（Stage 0 冷启动默认开启）时，严格冻结原版基础列 [:, :base_in_dim] 与全部上层权重，
    仅微调新增扩展输入列 [:, base_in_dim:] 并施加 L2 校准正则，确保原版强派系（如鼹鼠人/发明家）估值 0 遗忘且不被人类尝鲜偏好覆盖！
    """
    bsz = pos_x.shape[0]
    both = np.concatenate([pos_x, neg_x], axis=0)
    scores, bwd_fn = _np_std_mlp_fwd_bwd(params, prefix, both)
    s_pos = scores[:bsz]
    s_neg = scores[bsz:]

    diff = s_pos - s_neg - margin
    prob_wrong = _np_sigmoid(-diff)
    elem_loss = np.log1p(np.exp(-np.abs(diff))) + np.maximum(-diff, 0.0)
    w_norm = weights / np.maximum(1e-8, float(np.sum(weights)))
    loss = float(np.sum(elem_loss * w_norm))
    acc = float(np.mean((s_pos > s_neg).astype(np.float32)))

    d_diff = -prob_wrong * w_norm
    d_scores = np.concatenate([d_diff, -d_diff], axis=0)
    raw_grads = bwd_fn(d_scores)

    if exp_cols_only:
        w0_key = f"{prefix}.b0.fc.weight"
        g_w0 = np.zeros_like(raw_grads[w0_key], dtype=np.float32)
        exp_w = params[w0_key][:, base_in_dim:]
        g_w0[:, base_in_dim:] = raw_grads[w0_key][:, base_in_dim:] + anchor_l2 * exp_w
        loss += 0.5 * anchor_l2 * float(np.mean(exp_w * exp_w))
        return (loss, acc), {w0_key: g_w0}

    grads = raw_grads
    if anchor_l2 > 0.0:
        for k in list(grads.keys()):
            if k == f"{prefix}.b0.fc.weight":
                diff_w = params[k][:, :base_in_dim] - init_params[k][:, :base_in_dim]
                loss += 0.5 * anchor_l2 * float(np.mean(diff_w * diff_w))
                grads[k][:, :base_in_dim] += (anchor_l2 / float(diff_w.size)) * diff_w
            elif k in init_params:
                diff_p = params[k] - init_params[k]
                loss += 0.5 * anchor_l2 * float(np.mean(diff_p * diff_p))
                grads[k] = grads[k] + (anchor_l2 / float(diff_p.size)) * diff_p
    return (loss, acc), grads


def np_std_mlp_regression_loss_and_grads(
    params: Dict[str, np.ndarray],
    init_params: Dict[str, np.ndarray],
    prefix: str,
    x: np.ndarray,
    target: np.ndarray,
    base_in_dim: int,
    anchor_l2: float = 0.15,
) -> Tuple[float, Dict[str, np.ndarray]]:
    """Stage 1/2 自对弈同桌零和相对分中心化回归损失（严格冻结原版基础列与上层权重，仅微调扩展列，绝不破坏原网 logit 量纲）。"""
    scores, bwd_fn = _np_std_mlp_fwd_bwd(params, prefix, x)
    centered_scores = scores - float(np.mean(scores))
    centered_target = target - float(np.mean(target))
    loss, d_centered = _np_huber_loss_and_grad(centered_scores, centered_target, delta=0.5)
    d_scores = d_centered - float(np.mean(d_centered))
    raw_grads = bwd_fn(d_scores)

    w0_key = f"{prefix}.b0.fc.weight"
    g_w0 = np.zeros_like(raw_grads[w0_key], dtype=np.float32)
    exp_w = params[w0_key][:, base_in_dim:]
    diff_exp = exp_w - init_params[w0_key][:, base_in_dim:]
    g_w0[:, base_in_dim:] = raw_grads[w0_key][:, base_in_dim:] + anchor_l2 * diff_exp
    loss += 0.5 * anchor_l2 * float(np.mean(diff_exp * diff_exp))
    return loss, {w0_key: g_w0}


class NumpyAdamW:
    """轻量零依赖 AdamW 优化器（带全局梯度范数裁剪，确保冻结的 td50/td52 永不被触碰）。"""

    def __init__(
        self,
        trainable_keys: List[str],
        lr: float = 8e-4,
        weight_decay: float = 1e-4,
        beta1: float = 0.9,
        beta2: float = 0.999,
        eps: float = 1e-8,
        max_grad_norm: float = 2.0,
    ):
        self.trainable_keys = list(trainable_keys)
        self.lr = lr
        self.weight_decay = weight_decay
        self.beta1 = beta1
        self.beta2 = beta2
        self.eps = eps
        self.max_grad_norm = max_grad_norm
        self.step_num = 0
        self.m: Dict[str, np.ndarray] = {}
        self.v: Dict[str, np.ndarray] = {}

    def step(self, params: Dict[str, np.ndarray], grads: Dict[str, np.ndarray], lr_override: Optional[float] = None) -> None:
        active_keys = [k for k in self.trainable_keys if k in grads]
        if not active_keys:
            return
        self.step_num += 1
        lr = float(lr_override if lr_override is not None else self.lr)

        sq_norm = sum(float(np.sum(grads[k] * grads[k])) for k in active_keys)
        gnorm = float(np.sqrt(max(0.0, sq_norm)))
        clip_coef = min(1.0, self.max_grad_norm / max(1e-8, gnorm))

        bc1 = 1.0 - (self.beta1 ** self.step_num)
        bc2 = 1.0 - (self.beta2 ** self.step_num)

        for k in active_keys:
            if k.startswith("td50.") or k.startswith("td52."):
                raise RuntimeError(f"Attempted to update frozen base tensor: {k}")
            g = grads[k].astype(np.float32) * clip_coef
            p = params[k]
            if k not in self.m:
                self.m[k] = np.zeros_like(p, dtype=np.float32)
                self.v[k] = np.zeros_like(p, dtype=np.float32)
            self.m[k] = self.beta1 * self.m[k] + (1.0 - self.beta1) * g
            self.v[k] = self.beta2 * self.v[k] + (1.0 - self.beta2) * (g * g)
            m_hat = self.m[k] / bc1
            v_hat = self.v[k] / bc2
            # LayerNorm 与 bias 不施加 decoupled weight decay
            wd = 0.0 if (k.endswith(".bias") or ".ln" in k) else self.weight_decay
            params[k] = (p * (1.0 - lr * wd) - lr * (m_hat / (np.sqrt(v_hat) + self.eps))).astype(np.float32)


# ============================================================================
# Colab TPU / A100 GPU 极速后端：jax.jit + bfloat16 + jax.lax.scan 驻显存融合内循环
# ============================================================================


def get_trainable_keys(params: Dict[str, np.ndarray], train_setup_nets: bool = True) -> List[str]:
    """返回所有可训练权重键名（严格排除 td50.*、td52.* 以及 input_mean/input_std）。"""
    keys: List[str] = []
    for k in sorted(params.keys()):
        if k.startswith("td50.") or k.startswith("td52."):
            continue
        if k.endswith(".input_mean") or k.endswith(".input_std"):
            continue
        if not train_setup_nets and (k.startswith("draft.") or k.startswith("place.")):
            continue
        keys.append(k)
    return keys


class JaxFusedTrainer:
    """Colab TPU v5e/v6e / A100 GPU 专用：全数据集驻留 HBM/VRAM，单次 jax.lax.scan 融合执行 K 步梯度更新。"""

    def __init__(
        self,
        init_params: Dict[str, np.ndarray],
        lr: float = 8e-4,
        weight_decay: float = 1e-4,
        use_bfloat16: bool = True,
        res_gate_base: float = 0.0,
        res_scale_exp: float = 1.0,
        base_anchor_weight: float = 0.50,
    ):
        if not HAS_JAX:
            raise RuntimeError("JAX is not installed in this Python environment")
        self.compute_dtype = jnp.bfloat16 if use_bfloat16 else jnp.float32
        self.res_gate_base = float(res_gate_base)
        self.res_scale_exp = float(res_scale_exp)
        self.base_anchor_weight = float(base_anchor_weight)
        self.lr = float(lr)
        self.weight_decay = float(weight_decay)

        self.trainable_keys = get_trainable_keys(init_params, train_setup_nets=True)
        self.frozen_keys = [k for k in sorted(init_params.keys()) if k not in self.trainable_keys]

        self.train_params = {k: jax.device_put(jnp.asarray(init_params[k], dtype=jnp.float32)) for k in self.trainable_keys}
        self.frozen_params = {k: jax.device_put(jnp.asarray(init_params[k], dtype=jnp.float32)) for k in self.frozen_keys}
        self.anchor_init = {
            k: jax.device_put(jnp.asarray(init_params[k], dtype=jnp.float32))
            for k in self.trainable_keys
            if k.startswith("draft.") or k.startswith("place.")
        }

        if HAS_OPTAX:
            # 轮抽/落位网络的原版权重不参与 decoupled weight decay（否则会在零梯度下被慢慢缩小，破坏"冻结"语义）
            mask = {
                k: (not k.endswith(".bias") and ".ln" not in k and not k.startswith("draft.") and not k.startswith("place."))
                for k in self.trainable_keys
            }
            self.tx = optax.chain(
                optax.clip_by_global_norm(2.0),
                optax.adamw(learning_rate=self.lr, weight_decay=self.weight_decay, mask=mask),
            )
            self.opt_state = self.tx.init(self.train_params)
        else:
            self.tx = None
            self.opt_state = {
                "step": jnp.asarray(0, dtype=jnp.int32),
                "m": {k: jnp.zeros_like(v) for k, v in self.train_params.items()},
                "v": {k: jnp.zeros_like(v) for k, v in self.train_params.items()},
            }

        self._compiled_stage0_scan: Any = None
        self._compiled_rl_scan: Any = None

    def export_numpy_params(self) -> Dict[str, np.ndarray]:
        out: Dict[str, np.ndarray] = {}
        for k, v in self.frozen_params.items():
            out[k] = np.asarray(jax.device_get(v), dtype=np.float32)
        for k, v in self.train_params.items():
            out[k] = np.asarray(jax.device_get(v), dtype=np.float32)
        return out

    def _apply_grads_jax(self, params: Any, opt_state: Any, grads: Any) -> Tuple[Any, Any]:
        if self.tx is not None:
            updates, new_state = self.tx.update(grads, opt_state, params)
            new_params = optax.apply_updates(params, updates)
            return new_params, new_state

        step = opt_state["step"] + 1
        sq = sum(jnp.sum(g * g) for g in grads.values())
        clip = jnp.minimum(1.0, 2.0 / jnp.maximum(1e-8, jnp.sqrt(sq)))
        bc1 = 1.0 - (0.9 ** step)
        bc2 = 1.0 - (0.999 ** step)
        new_m, new_v, new_p = {}, {}, {}
        for k, p in params.items():
            g = grads[k] * clip
            m = 0.9 * opt_state["m"][k] + 0.1 * g
            v = 0.999 * opt_state["v"][k] + 0.001 * (g * g)
            no_decay = k.endswith(".bias") or ".ln" in k or k.startswith("draft.") or k.startswith("place.")
            wd = 0.0 if no_decay else self.weight_decay
            new_p[k] = p * (1.0 - self.lr * wd) - self.lr * ((m / bc1) / (jnp.sqrt(v / bc2) + 1e-8))
            new_m[k] = m
            new_v[k] = v
        return new_p, {"step": step, "m": new_m, "v": new_v}

    def _ln_silu_jax(self, z: Any, gamma: Any, beta: Any) -> Any:
        zf = z.astype(jnp.float32)
        mu = jnp.mean(zf, axis=-1, keepdims=True)
        var = jnp.mean((zf - mu) ** 2, axis=-1, keepdims=True)
        u = ((zf - mu) * jax.lax.rsqrt(var + 1e-5)) * gamma + beta
        return jax.nn.silu(u).astype(self.compute_dtype)

    def _huber_jax(self, pred: Any, target: Any, delta: float, weights: Any = None) -> Any:
        diff = pred.astype(jnp.float32) - target.astype(jnp.float32)
        abs_d = jnp.abs(diff)
        quad = jnp.minimum(abs_d, delta)
        elem = 0.5 * quad * quad + delta * (abs_d - quad)
        if weights is not None:
            w = weights.astype(jnp.float32)
            if w.ndim < elem.ndim:
                w = w[:, None]
            return jnp.sum(elem * w) / jnp.maximum(1e-8, jnp.sum(w) * (elem.shape[-1] if elem.ndim == 2 and weights.ndim == 1 else 1.0))
        return jnp.mean(elem)

    def _std_mlp_jax(self, tp: Any, fp: Any, prefix: str, x: Any) -> Any:
        mean = fp[f"{prefix}.input_mean"]
        std = jnp.where(fp[f"{prefix}.input_std"] > 1e-6, fp[f"{prefix}.input_std"], 1.0)
        cur = ((x.astype(jnp.float32) - mean) / std).astype(self.compute_dtype)
        bi = 0
        while f"{prefix}.b{bi}.fc.weight" in tp:
            bp = f"{prefix}.b{bi}"
            w = tp[f"{bp}.fc.weight"].astype(self.compute_dtype)
            b = tp[f"{bp}.fc.bias"].astype(self.compute_dtype)
            z = cur @ w.T + b
            if f"{bp}.ln.weight" in tp:
                cur = self._ln_silu_jax(z, tp[f"{bp}.ln.weight"], tp[f"{bp}.ln.bias"])
            else:
                cur = jax.nn.silu(z.astype(jnp.float32)).astype(self.compute_dtype)
            bi += 1
        hw = tp[f"{prefix}.head.weight"].astype(jnp.float32)
        hb = tp[f"{prefix}.head.bias"].astype(jnp.float32)
        return (cur.astype(jnp.float32) @ hw.T + hb)[:, 0]

    def _value_and_aux_loss_jax(self, tp: Any, fp: Any, vf: Any, vm: Any, vbd: Any, vms: Any) -> Any:
        dt = self.compute_dtype
        x392 = vf[:, :392].astype(dt)
        r_idx = jnp.clip(vm[:, 0].astype(jnp.int32) - 1, 0, 5)
        cur_vp = vm[:, 1].astype(jnp.float32)
        is_exp = vm[:, 2].astype(jnp.float32)
        sw = vm[:, 3].astype(jnp.float32)
        td_tgt = vm[:, 4].astype(jnp.float32)

        h50_0 = jax.nn.relu(x392 @ fp["td50.fc0.weight"].astype(dt).T + fp["td50.fc0.bias"].astype(dt))
        h50_1 = jax.nn.relu(h50_0 @ fp["td50.fc1.weight"].astype(dt).T + fp["td50.fc1.bias"].astype(dt))
        raw50 = (h50_1.astype(jnp.float32) @ fp["td50.fc2.weight"].T + fp["td50.fc2.bias"])[:, 0]

        h52_0 = jax.nn.relu(x392 @ fp["td52.fc0.weight"].astype(dt).T + fp["td52.fc0.bias"].astype(dt))
        h52_1 = jax.nn.relu(h52_0 @ fp["td52.fc1.weight"].astype(dt).T + fp["td52.fc1.bias"].astype(dt))
        raw52 = (h52_1.astype(jnp.float32) @ fp["td52.fc2.weight"].T + fp["td52.fc2.bias"])[:, 0]

        base_pred = jax.lax.stop_gradient(
            cur_vp + 0.5 * ((20.0 * raw50 + fp["td50.offset"][r_idx]) + (20.0 * raw52 + fp["td52.offset"][r_idx]))
        )
        res_in = jax.lax.stop_gradient(jnp.concatenate([vf.astype(dt), h50_1, h52_1], axis=-1))

        z0 = res_in @ tp["res.fc0.weight"].astype(dt).T + tp["res.fc0.bias"].astype(dt)
        h0 = self._ln_silu_jax(z0, tp["res.ln0.weight"], tp["res.ln0.bias"])
        z1 = h0 @ tp["res.fc1.weight"].astype(dt).T + tp["res.fc1.bias"].astype(dt)
        h1 = self._ln_silu_jax(z1, tp["res.ln1.weight"], tp["res.ln1.bias"])

        h1_f32 = h1.astype(jnp.float32)
        raw_res = (h1_f32 @ tp["res.head.weight"].T + tp["res.head.bias"])[:, 0]
        delta_vp = jnp.clip(20.0 * raw_res, -65.0, 65.0)
        gate = jnp.where(is_exp > 0.5, self.res_scale_exp, self.res_gate_base)
        v_pred = base_pred + gate * delta_vp

        l_td = self._huber_jax(v_pred, td_tgt, 8.0, sw)
        l_anchor = self._huber_jax(delta_vp, jnp.zeros_like(delta_vp), 2.0, (1.0 - is_exp) * sw)

        aux_out = h1_f32 @ tp["aux.head.weight"].T + tp["aux.head.bias"]
        l_bd = self._huber_jax(aux_out[:, :5], vbd, 0.5, sw)
        l_ms = self._huber_jax(aux_out[:, 5:], vms, 0.5, sw)
        return l_td + self.base_anchor_weight * l_anchor + 0.20 * l_bd + 0.20 * l_ms

    def _setup_anchor_l2_jax(self, tp: Any) -> Any:
        pen = jnp.asarray(0.0, dtype=jnp.float32)
        for k, init_v in self.anchor_init.items():
            if k == "draft.b0.fc.weight":
                d = tp[k][:, :180] - init_v[:, :180]
            elif k == "place.b0.fc.weight":
                d = tp[k][:, :68] - init_v[:, :68]
            else:
                d = tp[k] - init_v
            pen = pen + 0.5 * 0.05 * jnp.mean(d * d)
        return pen

    def run_stage0_scan(
        self,
        cold_data_dev: Dict[str, Any],
        num_steps: int,
        batch_val: int = 1024,
        batch_pri: int = 1024,
        batch_setup: int = 256,
        seed: int = 42,
    ) -> float:
        """单次 jax.lax.scan 在 HBM/VRAM 内融合跑完 num_steps 步冷启动联合训练。"""
        fp = self.frozen_params

        def loss_fn(tp: Any, batch: Dict[str, Any]) -> Any:
            l_val = self._value_and_aux_loss_jax(
                tp, fp, batch["vf"], batch["vm"], batch["vbd"], batch["vms"]
            )
            dt = self.compute_dtype
            p_both = jnp.concatenate([batch["p_pos"], batch["p_neg"]], axis=0).astype(dt)
            pz = p_both @ tp["prior.fc0.weight"].astype(dt).T + tp["prior.fc0.bias"].astype(dt)
            ph = self._ln_silu_jax(pz, tp["prior.ln0.weight"], tp["prior.ln0.bias"])
            pl = (ph.astype(jnp.float32) @ tp["prior.head.weight"].T + tp["prior.head.bias"])[:, 0]
            bsz_p = batch["p_pos"].shape[0]
            p_diff = pl[:bsz_p] - pl[bsz_p:] - 0.25
            pw = batch["p_w"].astype(jnp.float32)
            l_pri = jnp.sum(jax.nn.softplus(-p_diff) * pw) / jnp.maximum(1e-8, jnp.sum(pw))

            # Stage 0 严格冻结原版基础列 [:, :180] / [:, :68] 与上层权重，仅训练新增扩展列（0 遗忘保护）
            tp_setup = {}
            for k, v in tp.items():
                if k == "draft.b0.fc.weight":
                    tp_setup[k] = jnp.concatenate([jax.lax.stop_gradient(v[:, :180]), v[:, 180:]], axis=1)
                elif k == "place.b0.fc.weight":
                    tp_setup[k] = jnp.concatenate([jax.lax.stop_gradient(v[:, :68]), v[:, 68:]], axis=1)
                elif k.startswith("draft.") or k.startswith("place."):
                    tp_setup[k] = jax.lax.stop_gradient(v)
                else:
                    tp_setup[k] = v

            d_both = jnp.concatenate([batch["d_pos"], batch["d_neg"]], axis=0)
            ds = self._std_mlp_jax(tp_setup, fp, "draft", d_both)
            bsz_d = batch["d_pos"].shape[0]
            dw = batch["d_w"].astype(jnp.float32)
            l_drf = jnp.sum(jax.nn.softplus(-(ds[:bsz_d] - ds[bsz_d:] - 0.20)) * dw) / jnp.maximum(1e-8, jnp.sum(dw))

            pl_both = jnp.concatenate([batch["pl_pos"], batch["pl_neg"]], axis=0)
            pls = self._std_mlp_jax(tp_setup, fp, "place", pl_both)
            bsz_pl = batch["pl_pos"].shape[0]
            plw = batch["pl_w"].astype(jnp.float32)
            l_plc = jnp.sum(jax.nn.softplus(-(pls[:bsz_pl] - pls[bsz_pl:] - 0.20)) * plw) / jnp.maximum(1e-8, jnp.sum(plw))

            exp_reg = 0.5 * 0.25 * (
                jnp.mean(tp["draft.b0.fc.weight"][:, 180:] ** 2) + jnp.mean(tp["place.b0.fc.weight"][:, 68:] ** 2)
            )
            return l_val + l_pri + 0.5 * (l_drf + l_plc) + exp_reg

        grad_fn = jax.value_and_grad(loss_fn)

        # 数据作为 jit 参数传入（不能闭包捕获，否则 ~350MB 数组会被当成常量嵌进 XLA 程序）
        @jax.jit
        def fused_epoch(tp: Any, opt_st: Any, rng_key: Any, cold_data_dev: Any) -> Tuple[Any, Any, Any]:
            n_v = cold_data_dev["value.features"].shape[0]
            n_p = cold_data_dev["prior.pos"].shape[0]
            n_d = cold_data_dev["draft.pos"].shape[0]
            n_pl = cold_data_dev["place.pos"].shape[0]

            def body_fn(carry: Any, _: Any) -> Tuple[Any, Any]:
                c_tp, c_opt, c_key = carry
                c_key, kv, kp, kd, kpl = jax.random.split(c_key, 5)
                iv = jax.random.randint(kv, (batch_val,), 0, n_v)
                ip = jax.random.randint(kp, (batch_pri,), 0, n_p)
                idrf = jax.random.randint(kd, (batch_setup,), 0, n_d)
                ipl = jax.random.randint(kpl, (batch_setup,), 0, n_pl)
                batch = {
                    "vf": cold_data_dev["value.features"][iv],
                    "vm": cold_data_dev["value.meta"][iv],
                    "vbd": cold_data_dev["value.breakdown"][iv],
                    "vms": cold_data_dev["value.milestones"][iv],
                    "p_pos": cold_data_dev["prior.pos"][ip],
                    "p_neg": cold_data_dev["prior.neg"][ip],
                    "p_w": cold_data_dev["prior.weight"][ip],
                    "d_pos": cold_data_dev["draft.pos"][idrf],
                    "d_neg": cold_data_dev["draft.neg"][idrf],
                    "d_w": cold_data_dev["draft.weight"][idrf],
                    "pl_pos": cold_data_dev["place.pos"][ipl],
                    "pl_neg": cold_data_dev["place.neg"][ipl],
                    "pl_w": cold_data_dev["place.weight"][ipl],
                }
                loss_val, grads = grad_fn(c_tp, batch)
                new_tp, new_opt = self._apply_grads_jax(c_tp, c_opt, grads)
                return (new_tp, new_opt, c_key), loss_val

            (fin_tp, fin_opt, _), losses = jax.lax.scan(
                body_fn, (tp, opt_st, rng_key), None, length=int(num_steps)
            )
            return fin_tp, fin_opt, jnp.mean(losses)

        key = jax.random.PRNGKey(seed)
        self.train_params, self.opt_state, mean_loss = fused_epoch(
            self.train_params, self.opt_state, key, cold_data_dev
        )
        return float(jax.device_get(mean_loss))

    def run_rl_scan(
        self,
        replay_dev: Dict[str, Any],
        num_steps: int,
        batch_val: int = 1024,
        batch_pri: int = 512,
        batch_setup: int = 256,
        seed: int = 100,
        anchor_dev: Optional[Dict[str, Any]] = None,
        anchor_ratio: float = 0.15,
    ) -> float:
        """单次 jax.lax.scan 在 HBM/VRAM 内融合执行 num_steps 步 Gumbel MCTS 自对弈强化学习更新（支持常驻高分真人锚点池混合采样）。"""
        fp = self.frozen_params
        has_anc = (
            anchor_dev is not None
            and "val_feat" in anchor_dev
            and int(anchor_dev["val_feat"].shape[0]) > 0
            and anchor_ratio > 0.0
        )
        n_anc_batch = int(round(batch_val * float(anchor_ratio))) if has_anc else 0
        n_sp_batch = max(1, int(batch_val) - n_anc_batch)

        def loss_fn(tp: Any, batch: Dict[str, Any]) -> Any:
            l_val = self._value_and_aux_loss_jax(
                tp, fp, batch["vf"], batch["vm"], batch["vbd"], batch["vms"]
            )
            dt = self.compute_dtype
            pf = batch["pf"]  # [B, 8, 96]
            bsz, k_max, dim = pf.shape
            flat = pf.reshape(bsz * k_max, dim).astype(dt)
            pz = flat @ tp["prior.fc0.weight"].astype(dt).T + tp["prior.fc0.bias"].astype(dt)
            ph = self._ln_silu_jax(pz, tp["prior.ln0.weight"], tp["prior.ln0.bias"])
            logits = (ph.astype(jnp.float32) @ tp["prior.head.weight"].T + tp["prior.head.bias"]).reshape(bsz, k_max)

            valid_mask = (jnp.arange(k_max)[None, :] < batch["pv"][:, None]).astype(jnp.float32)
            masked_logits = jnp.where(valid_mask > 0.5, logits, -1e9)
            log_probs = jax.nn.log_softmax(masked_logits, axis=-1)
            tgt_p = batch["pp"].astype(jnp.float32) * valid_mask
            tgt_p = tgt_p / jnp.maximum(1e-8, jnp.sum(tgt_p, axis=-1, keepdims=True))
            l_pri = -jnp.mean(jnp.sum(tgt_p * log_probs * valid_mask, axis=-1))

            tp_setup = {}
            for k, v in tp.items():
                if k == "draft.b0.fc.weight":
                    tp_setup[k] = jnp.concatenate([jax.lax.stop_gradient(v[:, :180]), v[:, 180:]], axis=1)
                elif k == "place.b0.fc.weight":
                    tp_setup[k] = jnp.concatenate([jax.lax.stop_gradient(v[:, :68]), v[:, 68:]], axis=1)
                elif k.startswith("draft.") or k.startswith("place."):
                    tp_setup[k] = jax.lax.stop_gradient(v)
                else:
                    tp_setup[k] = v

            ds = self._std_mlp_jax(tp_setup, fp, "draft", batch["df"])
            l_drf = self._huber_jax(ds - jnp.mean(ds), batch["dt"] - jnp.mean(batch["dt"]), 0.5)
            pls = self._std_mlp_jax(tp_setup, fp, "place", batch["plf"])
            l_plc = self._huber_jax(pls - jnp.mean(pls), batch["plt"] - jnp.mean(batch["plt"]), 0.5)

            d_exp = tp["draft.b0.fc.weight"][:, 180:] - self.anchor_init["draft.b0.fc.weight"][:, 180:]
            p_exp = tp["place.b0.fc.weight"][:, 68:] - self.anchor_init["place.b0.fc.weight"][:, 68:]
            exp_reg = 0.5 * 0.15 * (jnp.mean(d_exp * d_exp) + jnp.mean(p_exp * p_exp))

            return l_val + l_pri + 0.3 * (l_drf + l_plc) + exp_reg

        grad_fn = jax.value_and_grad(loss_fn)

        @jax.jit
        def fused_rl(tp: Any, opt_st: Any, rng_key: Any, replay_dev: Any, anc_dev: Any) -> Tuple[Any, Any, Any]:
            n_v = replay_dev["val_feat"].shape[0]
            n_p = replay_dev["pri_feat"].shape[0]
            n_d = replay_dev["draft_feat"].shape[0]
            n_pl = replay_dev["place_feat"].shape[0]

            def body_fn(carry: Any, _: Any) -> Tuple[Any, Any]:
                c_tp, c_opt, c_key = carry
                c_key, kv, kanc, kp, kd, kpl = jax.random.split(c_key, 6)
                iv = jax.random.randint(kv, (min(n_sp_batch, n_v),), 0, n_v)
                ip = jax.random.randint(kp, (min(batch_pri, n_p),), 0, n_p)
                idrf = jax.random.randint(kd, (min(batch_setup, n_d),), 0, n_d)
                ipl = jax.random.randint(kpl, (min(batch_setup, n_pl),), 0, n_pl)
                if has_anc:
                    n_av = anc_dev["val_feat"].shape[0]
                    iav = jax.random.randint(kanc, (min(n_anc_batch, n_av),), 0, n_av)
                    vf_b = jnp.concatenate([replay_dev["val_feat"][iv], anc_dev["val_feat"][iav]], axis=0)
                    vm_b = jnp.concatenate([replay_dev["val_meta"][iv], anc_dev["val_meta"][iav]], axis=0)
                    vbd_b = jnp.concatenate([replay_dev["val_bd"][iv], anc_dev["val_bd"][iav]], axis=0)
                    vms_b = jnp.concatenate([replay_dev["val_ms"][iv], anc_dev["val_ms"][iav]], axis=0)
                else:
                    vf_b = replay_dev["val_feat"][iv]
                    vm_b = replay_dev["val_meta"][iv]
                    vbd_b = replay_dev["val_bd"][iv]
                    vms_b = replay_dev["val_ms"][iv]
                batch = {
                    "vf": vf_b,
                    "vm": vm_b,
                    "vbd": vbd_b,
                    "vms": vms_b,
                    "pf": replay_dev["pri_feat"][ip],
                    "pp": replay_dev["pri_probs"][ip],
                    "pv": replay_dev["pri_valid"][ip],
                    "df": replay_dev["draft_feat"][idrf],
                    "dt": replay_dev["draft_target"][idrf],
                    "plf": replay_dev["place_feat"][ipl],
                    "plt": replay_dev["place_target"][ipl],
                }
                loss_val, grads = grad_fn(c_tp, batch)
                new_tp, new_opt = self._apply_grads_jax(c_tp, c_opt, grads)
                return (new_tp, new_opt, c_key), loss_val

            (fin_tp, fin_opt, _), losses = jax.lax.scan(
                body_fn, (tp, opt_st, rng_key), None, length=int(num_steps)
            )
            return fin_tp, fin_opt, jnp.mean(losses)

        key = jax.random.PRNGKey(seed)
        self.train_params, self.opt_state, mean_loss = fused_rl(
            self.train_params, self.opt_state, key, replay_dev, anchor_dev if has_anc else {}
        )
        return float(jax.device_get(mean_loss))


def save_checkpoint_aoiw(
    path: str,
    params: Dict[str, np.ndarray],
    base_meta: Dict[str, Any],
    generation: int,
    res_gate_base: float = 0.0,
    res_scale_exp: float = 1.0,
    extra_meta: Optional[Dict[str, Any]] = None,
) -> None:
    """将更新后的模型参数保存为 C++20 NeuralModel 与 JAX 共用的 AOIW v1 二进制权重包。"""
    meta = dict(base_meta)
    meta["format"] = "AOIW-v1"
    meta["generation"] = int(generation)
    meta["resGateBase"] = float(res_gate_base)
    meta["resScaleExp"] = float(res_scale_exp)
    if extra_meta:
        meta.update(extra_meta)
    write_aoiw_bundle(path, params, meta)


def load_checkpoint_aoiw(path: str) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    tensors, meta = read_aoiw_bundle(path, copy=True)
    tensors = ensure_aux_head_tensors(tensors)
    return tensors, meta
