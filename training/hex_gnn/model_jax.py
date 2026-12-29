"""AOIW-v2 全图 81 格多关系 Hex-GNN + 4 人 Cross-Attention 的 JAX GPU/TPU 实现。

数值公式与 C++20 SIMD 推理引擎 (training/cpp_engine/src/hex_gnn_nn.cpp) 逐层逐位对齐 (< 1e-5)：
  - 81 格节点 Stem: 40 -> 80 (LN + SiLU)
  - 5 层多关系残差 Hex-GNN: 4 类行归一化邻接通道 [A_land, A_bridge_pot, A_built_bridge, A_sail_dyn]
      cat [81, 400] -> msg_fc(400->80) -> LN+SiLU + skip -> FFN(80->160->80) + skip -> LN
  - 4 座空间池化: [own_mean(80), reach_max(80), global_mean(80), player(160), global(128), td_h(224)] = 752
  - 3 层 Pre-LN 4 人 Multi-Head Cross-Attention (d=192, 4 heads x 48, FFN=384) + final_ln
  - 共享 4 座联合价值残差头: 192 -> 64 (LN+SiLU) -> 1, 65 * tanh(20 * raw / 65) 叠加冻结 td50+td52
  - 15 维训练专用辅助头 (5d 终局拆解 + 10d R+1/R+2 里程碑)
  - 父节点嵌入复用空间先验头: p_proj(192->32), [feat96, H[target_hex], p_proj] (208 -> 128 LN+SiLU -> 1)
"""
from __future__ import annotations

import os
import sys
from typing import Any, Dict, Optional, Tuple

import numpy as np

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TRAINING_DIR = os.path.dirname(THIS_DIR)
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.aoiw_io import read_aoiw_bundle, write_aoiw_bundle  # noqa: E402

try:
    import jax
    import jax.numpy as jnp

    HAS_JAX = True
except Exception:  # pragma: no cover
    jax = None  # type: ignore
    jnp = None  # type: ignore
    HAS_JAX = False

NUM_LAND = 81
HEX_NODE_DIM = 40
HEX_PLAYER_DIM = 160
HEX_GLOBAL_DIM = 128
HEX_TD_HID_DIM = 224
HEX_GNN_DIM = 80
HEX_GNN_LAYERS = 5
HEX_GNN_FFN_DIM = 160
HEX_TOKEN_IN_DIM = 3 * HEX_GNN_DIM + HEX_PLAYER_DIM + HEX_GLOBAL_DIM + HEX_TD_HID_DIM  # 752
HEX_ATTN_DIM = 192
HEX_ATTN_HEADS = 4
HEX_ATTN_LAYERS = 3
HEX_ATTN_FFN_DIM = 384
HEX_VAL_HEAD_HID = 64
HEX_PRIOR_PPROJ_DIM = 32
HEX_PRIOR_IN_DIM = 96 + HEX_GNN_DIM + HEX_PRIOR_PPROJ_DIM  # 208
HEX_PRIOR_HID_DIM = 128
HEX_AUX_DIM = 15

_BIT_SHIFTS_LO = np.arange(64, dtype=np.uint64)
_BIT_SHIFTS_HI = np.arange(17, dtype=np.uint64)


def unpack_bits_to_norm_adj(bits_u64: np.ndarray) -> np.ndarray:
    """将 Bit81 uint64 数组 [..., 81, 2] (lo, hi) 解包为行归一化邻接矩阵 [..., 81, 81] float32。"""
    lo = bits_u64[..., 0:1]  # [..., 81, 1]
    hi = bits_u64[..., 1:2]  # [..., 81, 1]
    m_lo = ((lo >> _BIT_SHIFTS_LO) & np.uint64(1)).astype(np.float32)  # [..., 81, 64]
    m_hi = ((hi >> _BIT_SHIFTS_HI) & np.uint64(1)).astype(np.float32)  # [..., 81, 17]
    adj = np.concatenate([m_lo, m_hi], axis=-1)  # [..., 81, 81]
    deg = np.sum(adj, axis=-1, keepdims=True)
    return adj / np.maximum(1.0, deg)


def init_hex_gnn_params(seed: int = 20261229) -> Dict[str, np.ndarray]:
    """初始化全部 AOIW-v2 Hex-GNN + 4 人 Cross-Attention + 空间先验参数（残差输出末层零初始化，保证起步零退化）。"""
    rng = np.random.RandomState(seed)
    p: Dict[str, np.ndarray] = {}

    def add_lin(name: str, out_d: int, in_d: int, scale_mult: float = 1.0, zero: bool = False) -> None:
        if zero:
            p[f"{name}.weight"] = np.zeros((out_d, in_d), dtype=np.float32)
        else:
            std = float(np.sqrt(2.0 / in_d)) * 0.5 * scale_mult
            p[f"{name}.weight"] = (rng.randn(out_d, in_d) * std).astype(np.float32)
        p[f"{name}.bias"] = np.zeros((out_d,), dtype=np.float32)

    def add_ln(name: str, dim: int) -> None:
        p[f"{name}.weight"] = np.ones((dim,), dtype=np.float32)
        p[f"{name}.bias"] = np.zeros((dim,), dtype=np.float32)

    # 1. Hex Stem + 5 层多关系残差 Hex-GNN
    add_lin("hex.stem.fc", HEX_GNN_DIM, HEX_NODE_DIM)
    add_ln("hex.stem.ln", HEX_GNN_DIM)
    for l in range(HEX_GNN_LAYERS):
        pfx = f"hex.b{l}"
        add_lin(f"{pfx}.msg_fc", HEX_GNN_DIM, 5 * HEX_GNN_DIM)
        add_ln(f"{pfx}.msg_ln", HEX_GNN_DIM)
        add_lin(f"{pfx}.ffn_fc1", HEX_GNN_FFN_DIM, HEX_GNN_DIM)
        add_lin(f"{pfx}.ffn_fc2", HEX_GNN_DIM, HEX_GNN_FFN_DIM, scale_mult=0.5)
        add_ln(f"{pfx}.ffn_ln", HEX_GNN_DIM)

    # 2. 4 人 Token Stem + 3 层 Pre-LN Cross-Attention
    add_lin("tok.stem.fc", HEX_ATTN_DIM, HEX_TOKEN_IN_DIM)
    add_ln("tok.stem.ln", HEX_ATTN_DIM)
    for l in range(HEX_ATTN_LAYERS):
        pfx = f"tok.b{l}"
        add_ln(f"{pfx}.ln1", HEX_ATTN_DIM)
        add_lin(f"{pfx}.qkv_fc", 3 * HEX_ATTN_DIM, HEX_ATTN_DIM)
        add_lin(f"{pfx}.out_fc", HEX_ATTN_DIM, HEX_ATTN_DIM, scale_mult=0.5)
        add_ln(f"{pfx}.ln2", HEX_ATTN_DIM)
        add_lin(f"{pfx}.ffn_fc1", HEX_ATTN_FFN_DIM, HEX_ATTN_DIM)
        add_lin(f"{pfx}.ffn_fc2", HEX_ATTN_DIM, HEX_ATTN_FFN_DIM, scale_mult=0.5)
    add_ln("tok.final_ln", HEX_ATTN_DIM)

    # 3. 共享 4 座联合价值残差头 + 15d 辅助头
    add_lin("hval.fc0", HEX_VAL_HEAD_HID, HEX_ATTN_DIM)
    add_ln("hval.ln0", HEX_VAL_HEAD_HID)
    add_lin("hval.head", 1, HEX_VAL_HEAD_HID, zero=True)
    add_lin("haux.head", HEX_AUX_DIM, HEX_ATTN_DIM, scale_mult=0.5)

    # 4. 父节点嵌入复用空间先验头
    add_lin("spri.pproj", HEX_PRIOR_PPROJ_DIM, HEX_ATTN_DIM)
    add_lin("spri.fc0", HEX_PRIOR_HID_DIM, HEX_PRIOR_IN_DIM)
    add_ln("spri.ln0", HEX_PRIOR_HID_DIM)
    add_lin("spri.head", 1, HEX_PRIOR_HID_DIM, zero=True)
    return p


def count_hex_gnn_params(params: Dict[str, np.ndarray]) -> int:
    return int(sum(v.size for v in params.values()))


def save_hex_gnn_aoiw_v2(
    out_path: str,
    hex_params: Dict[str, np.ndarray],
    base_ckpt_path: str,
    generation: int = 1,
    res_gate_base: float = 0.50,
    res_scale_exp: float = 1.00,
    extra_meta: Optional[Dict[str, Any]] = None,
) -> None:
    """将训练好的 Hex-GNN 权重与基座 td50/td52/draft/place 打包为 AOIW-v2 二进制文件（C++ NeuralModel 直接加载）。"""
    base_tensors, base_meta = read_aoiw_bundle(base_ckpt_path, copy=True)
    merged: Dict[str, np.ndarray] = {}
    for k, v in base_tensors.items():
        if k.startswith(("td50.", "td52.", "draft.", "place.", "res.", "prior.")):
            merged[k] = np.array(v, dtype=np.float32, copy=True)
    for k, v in hex_params.items():
        merged[k] = np.array(v, dtype=np.float32, copy=True)

    meta = dict(base_meta)
    if "resGateBase" in base_meta and "v1ResGateBase" not in base_meta:
        meta["v1ResGateBase"] = float(base_meta["resGateBase"])
    if "resScaleExp" in base_meta and "v1ResScaleExp" not in base_meta:
        meta["v1ResScaleExp"] = float(base_meta["resScaleExp"])
    meta["format"] = "AOIW-v2"
    meta["generation"] = int(generation)
    meta["resGateBase"] = float(res_gate_base)
    meta["resScaleExp"] = float(res_scale_exp)
    meta["hexGnnDim"] = HEX_GNN_DIM
    meta["hexGnnLayers"] = HEX_GNN_LAYERS
    meta["hexAttnDim"] = HEX_ATTN_DIM
    meta["hexAttnLayers"] = HEX_ATTN_LAYERS
    if extra_meta:
        meta.update(extra_meta)
    write_aoiw_bundle(out_path, merged, meta)


def permute_board_batch_np(
    batch: Dict[str, np.ndarray],
    rng: np.random.RandomState,
) -> Dict[str, np.ndarray]:
    """24x 精确 4 人座位对称置换增强（不改变物理盘面，严格保持置换等变性！）。"""
    perm = rng.permutation(4)
    inv_perm = np.argsort(perm)

    hf = batch["hex_feat"].copy()
    # 座位相关列：[15..18] struct_owner, [22..25] chrono_owner, [30..33] spade_dist, [34..37] reach_empty
    for col0 in (15, 22, 30, 34):
        hf[:, :, col0 : col0 + 4] = hf[:, :, col0 : col0 + 4][:, :, perm]

    out = dict(batch)
    out["hex_feat"] = hf
    out["player_feat"] = batch["player_feat"][:, perm, :]
    out["td_base_v"] = batch["td_base_v"][:, perm]
    out["td_base_h"] = batch["td_base_h"][:, perm, :]
    out["seat_meta"] = batch["seat_meta"][:, perm, :]
    out["seat_bd"] = batch["seat_bd"][:, perm, :]
    out["seat_ms"] = batch["seat_ms"][:, perm, :]
    if "pri_seat" in batch and batch["pri_seat"] is not None:
        out["pri_seat"] = inv_perm[batch["pri_seat"]].astype(np.int32)
    return out


# ============================================================================
# JAX 前向传播（支持 float32 精确验证 与 bfloat16 Tensor Core 极速训练）
# ============================================================================


def _jax_ln(x: Any, w: Any, b: Any, eps: float = 1e-5) -> Any:
    x32 = x.astype(jnp.float32)
    mu = jnp.mean(x32, axis=-1, keepdims=True)
    var = jnp.mean((x32 - mu) ** 2, axis=-1, keepdims=True)
    return (x32 - mu) * jax.lax.rsqrt(var + eps) * w.astype(jnp.float32) + b.astype(jnp.float32)


def _jax_lin(x: Any, w: Any, b: Any, dt: Any) -> Any:
    return jnp.einsum("...k,nk->...n", x.astype(dt), w.astype(dt)) + b.astype(dt)


def hex_gnn_forward_jax(
    params: Dict[str, Any],
    hex_feat: Any,         # [B, 81, 40]
    adj4_norm: Any,        # [B, 4, 81, 81]
    player_feat: Any,      # [B, 4, 160]
    global_feat: Any,      # [B, 128]
    td_base_v: Any,        # [B, 4]
    td_base_h: Any,        # [B, 4, 224]
    is_exp: Any,           # [B] float32 (0.0 or 1.0)
    res_gate_base: float = 0.50,
    res_scale_exp: float = 1.00,
    use_bfloat16: bool = False,
) -> Tuple[Any, Any, Any, Any]:
    """返回 (pred_scores_4 [B, 4], aux_pred [B, 4, 15], hex_emb [B, 81, 80], player_tok [B, 4, 192])。"""
    dt = jnp.bfloat16 if use_bfloat16 else jnp.float32

    # 1. Hex Stem: [B, 81, 40] -> [B, 81, 80]
    h = _jax_lin(hex_feat, params["hex.stem.fc.weight"], params["hex.stem.fc.bias"], dt)
    h = jax.nn.silu(_jax_ln(h, params["hex.stem.ln.weight"], params["hex.stem.ln.bias"]))

    # 2. 5 层多关系残差 Hex-GNN
    adj4_dt = adj4_norm.astype(dt)
    for l in range(HEX_GNN_LAYERS):
        pfx = f"hex.b{l}"
        h_dt = h.astype(dt)
        # 一次性批量聚合 4 类边通道: [B, 4, 81, 81] x [B, 81, 80] -> [B, 4, 81, 80] -> [B, 81, 320]
        msgs = jnp.einsum("bcij,bjd->bcid", adj4_dt, h_dt)
        msgs_cat = jnp.transpose(msgs, (0, 2, 1, 3)).reshape(h.shape[0], NUM_LAND, 4 * HEX_GNN_DIM)
        cat = jnp.concatenate([h_dt, msgs_cat], axis=-1)  # [B, 81, 400]

        u_msg = _jax_lin(cat, params[f"{pfx}.msg_fc.weight"], params[f"{pfx}.msg_fc.bias"], dt)
        u_msg = jax.nn.silu(_jax_ln(u_msg, params[f"{pfx}.msg_ln.weight"], params[f"{pfx}.msg_ln.bias"]))
        h = h + u_msg

        u_ffn = jax.nn.silu(_jax_lin(h, params[f"{pfx}.ffn_fc1.weight"], params[f"{pfx}.ffn_fc1.bias"], dt).astype(jnp.float32))
        u_ffn = _jax_lin(u_ffn, params[f"{pfx}.ffn_fc2.weight"], params[f"{pfx}.ffn_fc2.bias"], dt).astype(jnp.float32)
        h = _jax_ln(h + u_ffn, params[f"{pfx}.ffn_ln.weight"], params[f"{pfx}.ffn_ln.bias"])

    # 3. 4 座空间池化: own_mean [B, 4, 80], reach_max [B, 4, 80], global_mean [B, 4, 80]
    own_m = (hex_feat[:, :, 15:19] > 0.5).astype(jnp.float32)        # [B, 81, 4]
    own_cnt = jnp.sum(own_m, axis=1, keepdims=False)                 # [B, 4]
    own_sum = jnp.einsum("bis,bid->bsd", own_m, h)                   # [B, 4, 80]
    own_mean = jnp.where(own_cnt[:, :, None] > 0.5, own_sum / jnp.maximum(1.0, own_cnt[:, :, None]), 0.0)

    reach_m = (hex_feat[:, :, 34:38] > 0.5)                          # [B, 81, 4]
    reach_any = jnp.any(reach_m, axis=1)                             # [B, 4]
    h_masked = jnp.where(reach_m[:, :, :, None], h[:, :, None, :], -1e9)  # [B, 81, 4, 80]
    reach_max = jnp.where(reach_any[:, :, None], jnp.max(h_masked, axis=1), 0.0)  # [B, 4, 80]

    glb_mean = jnp.broadcast_to(jnp.mean(h, axis=1, keepdims=True), (h.shape[0], 4, HEX_GNN_DIM))
    glb_feat_4 = jnp.broadcast_to(global_feat[:, None, :], (h.shape[0], 4, HEX_GLOBAL_DIM))

    tok_in = jnp.concatenate([own_mean, reach_max, glb_mean, player_feat, glb_feat_4, td_base_h], axis=-1)  # [B, 4, 672]

    # 4. 4 人 Token Stem + 3 层 Pre-LN Multi-Head Cross-Attention
    x = _jax_lin(tok_in, params["tok.stem.fc.weight"], params["tok.stem.fc.bias"], dt)
    x = jax.nn.silu(_jax_ln(x, params["tok.stem.ln.weight"], params["tok.stem.ln.bias"]))

    head_dim = HEX_ATTN_DIM // HEX_ATTN_HEADS
    scale = 1.0 / float(np.sqrt(head_dim))
    for l in range(HEX_ATTN_LAYERS):
        pfx = f"tok.b{l}"
        xn = _jax_ln(x, params[f"{pfx}.ln1.weight"], params[f"{pfx}.ln1.bias"])
        qkv = _jax_lin(xn, params[f"{pfx}.qkv_fc.weight"], params[f"{pfx}.qkv_fc.bias"], dt).astype(jnp.float32)
        q, k, v = jnp.split(qkv, 3, axis=-1)
        q = q.reshape(h.shape[0], 4, HEX_ATTN_HEADS, head_dim)
        k = k.reshape(h.shape[0], 4, HEX_ATTN_HEADS, head_dim)
        v = v.reshape(h.shape[0], 4, HEX_ATTN_HEADS, head_dim)
        att_logits = jnp.einsum("bihd,bjhd->bhij", q, k) * scale
        att_w = jax.nn.softmax(att_logits, axis=-1)
        ctx = jnp.einsum("bhij,bjhd->bihd", att_w, v).reshape(h.shape[0], 4, HEX_ATTN_DIM)
        x = x + _jax_lin(ctx, params[f"{pfx}.out_fc.weight"], params[f"{pfx}.out_fc.bias"], dt).astype(jnp.float32)

        xn2 = _jax_ln(x, params[f"{pfx}.ln2.weight"], params[f"{pfx}.ln2.bias"])
        ff1 = jax.nn.silu(_jax_lin(xn2, params[f"{pfx}.ffn_fc1.weight"], params[f"{pfx}.ffn_fc1.bias"], dt).astype(jnp.float32))
        x = x + _jax_lin(ff1, params[f"{pfx}.ffn_fc2.weight"], params[f"{pfx}.ffn_fc2.bias"], dt).astype(jnp.float32)

    p_tok = _jax_ln(x, params["tok.final_ln.weight"], params["tok.final_ln.bias"])  # [B, 4, 192]

    # 5. 共享 4 座联合价值残差头 + 辅助头
    vh = _jax_lin(p_tok, params["hval.fc0.weight"], params["hval.fc0.bias"], dt)
    vh = jax.nn.silu(_jax_ln(vh, params["hval.ln0.weight"], params["hval.ln0.bias"]))
    vraw = _jax_lin(vh, params["hval.head.weight"], params["hval.head.bias"], jnp.float32).squeeze(-1)  # [B, 4]
    r6_passed = (global_feat[:, 5:6] > 0.5) & (player_feat[:, :, 28] > 0.5)  # [B, 4]
    delta_vp = jnp.where(r6_passed, 0.0, 65.0 * jnp.tanh((20.0 * vraw) / 65.0))
    gate = jnp.where(is_exp[:, None] > 0.5, float(res_scale_exp), float(res_gate_base))
    pred_scores = td_base_v.astype(jnp.float32) + gate * delta_vp

    aux_pred = _jax_lin(p_tok, params["haux.head.weight"], params["haux.head.bias"], jnp.float32)  # [B, 4, 15]
    return pred_scores, aux_pred, h, p_tok


def spatial_prior_logits_jax(
    params: Dict[str, Any],
    hex_emb: Any,       # [P, 81, 80] (对应每个先验样本的父盘面节点嵌入)
    player_tok: Any,    # [P, 192] (对应行动座位的玩家 token)
    feat96: Any,        # [P, K, 96]
    target_hex: Any,    # [P, K] int32 (-1 或 0..80)
    use_bfloat16: bool = False,
) -> Any:
    """复用父盘面嵌入计算空间先验 logits [P, K]（与 C++ predict_spatial_prior 逐位一致）。"""
    dt = jnp.bfloat16 if use_bfloat16 else jnp.float32
    bsz, k_max, _ = feat96.shape

    p_proj = _jax_lin(player_tok, params["spri.pproj.weight"], params["spri.pproj.bias"], dt).astype(jnp.float32)  # [P, 32]
    p_proj_k = jnp.broadcast_to(p_proj[:, None, :], (bsz, k_max, HEX_PRIOR_PPROJ_DIM))

    valid_h = (target_hex >= 0) & (target_hex < NUM_LAND)
    safe_h = jnp.clip(target_hex, 0, NUM_LAND - 1)
    # gather hex_emb[b, safe_h[b, k], :] -> [P, K, 80]
    b_idx = jnp.arange(bsz)[:, None]
    gathered = hex_emb[b_idx, safe_h]
    hex_vec = jnp.where(valid_h[:, :, None], gathered, 0.0)

    in208 = jnp.concatenate([feat96.astype(jnp.float32), hex_vec, p_proj_k], axis=-1)  # [P, K, 208]
    h0 = _jax_lin(in208, params["spri.fc0.weight"], params["spri.fc0.bias"], dt)
    h0 = jax.nn.silu(_jax_ln(h0, params["spri.ln0.weight"], params["spri.ln0.bias"]))
    logits = _jax_lin(h0, params["spri.head.weight"], params["spri.head.bias"], jnp.float32).squeeze(-1)
    return logits
