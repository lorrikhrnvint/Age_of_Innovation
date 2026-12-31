#!/usr/bin/env python3
"""验证跨轮次 4 人 Max^n Gumbel MCTS、unlockPlans 原子解锁规划与模型解析梯度/基座冻结不变量。"""
from __future__ import annotations

import os
import sys
import tempfile
import unittest

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.cpp_lib import CppNeuralModel, run_arena_cpp, run_selfplay_cpp  # noqa: E402
from jax_rl.models import (  # noqa: E402
    NumpyAdamW,
    get_trainable_keys,
    load_checkpoint_aoiw,
    np_prior_gumbel_kl_loss_and_grads,
    np_prior_pairwise_loss_and_grads,
    np_std_mlp_pairwise_loss_and_grads,
    np_value_loss_and_grads,
    save_checkpoint_aoiw,
)


class TestGumbelMctsAndTraining(unittest.TestCase):
    def setUp(self) -> None:
        self.init_bin = os.path.join(REPO_ROOT, "training", "data", "nn_base_init.bin")

    def test_analytical_gradients_and_frozen_base_invariance(self) -> None:
        """数值差分校验解析梯度正确性，并验证优化器更新后 td50/td52 冻结权重 0 字节变化。"""
        params, meta = load_checkpoint_aoiw(self.init_bin)
        before_td50_w0 = params["td50.fc0.weight"].copy()
        before_td52_w2 = params["td52.fc2.weight"].copy()

        rng = np.random.RandomState(123)
        params["res.head.weight"] = rng.normal(0.0, 0.1, size=params["res.head.weight"].shape).astype(np.float32)
        params["prior.head.weight"] = rng.normal(0.0, 0.1, size=params["prior.head.weight"].shape).astype(np.float32)

        vf = rng.uniform(0.0, 1.0, size=(6, 512)).astype(np.float32)
        vm = np.array(
            [
                [1, 25.0, 1.0, 1.5, 130.0, 132.0],
                [2, 40.0, 0.0, 1.0, 120.0, 120.0],
                [3, 55.0, 1.0, 2.0, 145.0, 148.0],
                [4, 78.0, 0.0, 1.0, 118.0, 115.0],
                [5, 95.0, 1.0, 1.5, 150.0, 152.0],
                [6, 115.0, 1.0, 1.0, 140.0, 140.0],
            ],
            dtype=np.float32,
        )
        vbd = rng.normal(0.0, 0.5, size=(6, 5)).astype(np.float32)
        vms = rng.uniform(0.0, 1.0, size=(6, 10)).astype(np.float32)

        m0, grads_v = np_value_loss_and_grads(params, vf, vm, vbd, vms)
        # 抽样校验 res.fc1.bias、res.ln1.weight 与 aux.head.bias 的有限差分梯度（float32 损失量级 ~75 下使用 eps=5e-3 抑制单精度尾数舍入）
        eps = 5e-3
        for check_key, idx in [("res.fc1.bias", (3,)), ("res.ln1.weight", (5,)), ("aux.head.bias", (2,))]:
            orig = float(params[check_key][idx])
            params[check_key][idx] = orig + eps
            lp, _ = np_value_loss_and_grads(params, vf, vm, vbd, vms)
            params[check_key][idx] = orig - eps
            lm, _ = np_value_loss_and_grads(params, vf, vm, vbd, vms)
            params[check_key][idx] = orig
            num_g = (lp["val_total"] - lm["val_total"]) / (2.0 * eps)
            ana_g = float(grads_v[check_key][idx])
            self.assertAlmostEqual(num_g, ana_g, delta=5e-3, msg=f"Grad mismatch on {check_key}{idx}")

        # 验证 ActionPrior Pairwise + Gumbel KL + DraftNetExp Pairwise 梯度与一步 AdamW 后损失下降
        p_pos = rng.normal(0.0, 1.0, size=(8, 96)).astype(np.float32)
        p_neg = rng.normal(0.0, 1.0, size=(8, 96)).astype(np.float32)
        p_w = np.ones((8,), dtype=np.float32)
        (l_pri0, _), g_pri = np_prior_pairwise_loss_and_grads(params, p_pos, p_neg, p_w)

        pf = rng.normal(0.0, 1.0, size=(4, 8, 96)).astype(np.float32)
        pp = np.full((4, 8), 0.25, dtype=np.float32)
        pv = np.array([4, 6, 8, 3], dtype=np.int32)
        l_kl0, g_kl = np_prior_gumbel_kl_loss_and_grads(params, pf, pp, pv)
        self.assertGreater(l_kl0, 0.0)
        self.assertIn("prior.fc0.weight", g_kl)

        init_copy = {k: v.copy() for k, v in params.items()}
        d_pos = rng.normal(0.0, 1.0, size=(8, 232)).astype(np.float32)
        d_neg = rng.normal(0.0, 1.0, size=(8, 232)).astype(np.float32)
        (l_drf0, _), g_drf = np_std_mlp_pairwise_loss_and_grads(
            params, init_copy, "draft", d_pos, d_neg, p_w, base_in_dim=180
        )

        opt = NumpyAdamW(get_trainable_keys(params), lr=3e-3)
        merged_g = {}
        merged_g.update(grads_v)
        merged_g.update(g_pri)
        merged_g.update(g_drf)
        opt.step(params, merged_g)

        m1, _ = np_value_loss_and_grads(params, vf, vm, vbd, vms)
        (l_pri1, _), _ = np_prior_pairwise_loss_and_grads(params, p_pos, p_neg, p_w)
        (l_drf1, _), _ = np_std_mlp_pairwise_loss_and_grads(
            params, init_copy, "draft", d_pos, d_neg, p_w, base_in_dim=180
        )
        self.assertLess(m1["val_total"], m0["val_total"])
        self.assertLess(l_pri1, l_pri0)
        self.assertLess(l_drf1, l_drf0)

        # 冻结基座必须逐位 0 变化
        np.testing.assert_array_equal(params["td50.fc0.weight"], before_td50_w0)
        np.testing.assert_array_equal(params["td52.fc2.weight"], before_td52_w2)

        # 验证温和放开 res_gate_base=0.15 + base_anchor_weight=0.20 时，纯基础局样本能为残差塔产生有效梯度并降低 loss
        vm_base = vm.copy()
        vm_base[:, 2] = 0.0  # 全部设为纯基础局 (is_exp == 0)
        m_b0, g_b0 = np_value_loss_and_grads(
            params, vf, vm_base, vbd, vms, res_gate_base=0.15, res_scale_exp=0.35, base_anchor_weight=0.20
        )
        self.assertGreater(float(np.linalg.norm(g_b0["res.fc0.weight"])), 0.0)
        params_b = {k: v.copy() for k, v in params.items()}
        opt_b = NumpyAdamW(get_trainable_keys(params_b), lr=3e-3)
        opt_b.step(params_b, g_b0)
        m_b1, _ = np_value_loss_and_grads(
            params_b, vf, vm_base, vbd, vms, res_gate_base=0.15, res_scale_exp=0.35, base_anchor_weight=0.20
        )
        self.assertLess(m_b1["val_total"], m_b0["val_total"])
        np.testing.assert_array_equal(params_b["td50.fc0.weight"], before_td50_w0)

        # AOIW v1 保存后 C++ NeuralModel 可正常加载推理
        with tempfile.TemporaryDirectory() as tmpdir:
            ckpt = os.path.join(tmpdir, "step1.bin")
            save_checkpoint_aoiw(ckpt, params, meta, generation=3)
            with CppNeuralModel(ckpt) as mdl:
                val = mdl.predict_value(vf[0], 1, 25.0, is_expansion=True)
                self.assertTrue(np.isfinite(val))

    def test_cross_round_gumbel_mcts_and_unlock_plans(self) -> None:
        """验证 Gumbel64 跨轮次穿透 (max_search_round_span >= 1)、Q_root 混合目标、策略分布归一化以及 unlockPlans 解锁消耗对比。"""
        batch, sp_recs = run_selfplay_cpp(
            self.init_bin,
            num_games=6,
            search_mode="gumbel64",
            opp_weight=0.28,
            gumbel_scale=1.0,
            seed_offset=500,
            expansion_ratio=1.0,
            num_threads=4,
        )
        self.assertEqual(len(sp_recs), 24)
        self.assertGreater(batch["val_feat"].shape[0], 100)
        self.assertGreater(batch["pri_feat"].shape[0], 50)

        # 验证 Q_root 价值蒸馏混合目标：val_meta[:, 4] 有限、尺度合理，且在 Gumbel64 下明显区别于纯终局分 val_meta[:, 5]
        val_meta = batch["val_meta"]
        td_qroot = val_meta[:, 4]
        final_tot = val_meta[:, 5]
        self.assertTrue(np.all(np.isfinite(td_qroot)))
        self.assertTrue(np.all((td_qroot > -50.0) & (td_qroot < 400.0)))
        diff_ratio = float(np.mean(np.abs(td_qroot - final_tot) > 1e-2))
        self.assertGreater(diff_ratio, 0.50, "Gumbel64 self-play must blend Q_root into TD value targets")

        # 验证跨轮次 MCTS 穿透了 Pass -> ScienceBonus -> Income -> R+1 行动阶段
        max_span = int(np.max(sp_recs["max_search_round_span"]))
        self.assertGreaterEqual(max_span, 1, "Gumbel64 must penetrate across round boundaries (Round R -> R+1)")

        # 验证 Gumbel 改进策略分布严格归一化且非负
        probs = batch["pri_probs"]
        valid = batch["pri_valid"]
        self.assertTrue(np.all(valid >= 2))
        self.assertTrue(np.all(probs >= -1e-6))
        prob_sums = np.sum(probs, axis=1)
        np.testing.assert_allclose(prob_sums, np.ones_like(prob_sums), atol=1e-4)

        # 验证 unlockPlans：扩展 AI 在获得解锁标记时会通过 unlockPlans 消耗解锁标记，而冻结 legacy NN-Base 恒为 0 消耗
        arena_recs = run_arena_cpp(
            self.init_bin,
            self.init_bin,
            num_seeds=3,
            expansion=True,
            candidate_mode="one_turn",
            candidate_legacy=False,
            baseline_mode="one_turn",
            baseline_legacy=True,
            seed_offset=700,
            num_threads=4,
        )
        cand_r = arena_recs[arena_recs["is_candidate"] == 1]
        base_r = arena_recs[arena_recs["is_candidate"] == 0]
        self.assertEqual(int(np.sum(base_r["unlocks_used"])), 0, "Legacy NN-Base never spends unlock tokens")
        total_cand_used = int(np.sum(cand_r["unlocks_used"])) + int(np.sum(sp_recs["unlocks_used"]))
        self.assertGreater(total_cand_used, 0, "unlockPlans must actively spend unlock tokens when profitable")

    def test_pinned_200vp_anchor_never_evicted_and_debiased(self) -> None:
        """验证 >= 200 VP 高手常驻锚点池在 FIFO 环形池多次溢出后 0 淘汰，且基础局去幸存者偏差零均值对齐。"""
        from jax_rl.train_loop import ReplayBuffer, calibrate_high_vp_anchor_value_meta
        from jax_rl.models import np_forward_td_frozen

        params, _ = load_checkpoint_aoiw(self.init_bin)
        rng = np.random.RandomState(20261229)
        n = 120
        vf = rng.normal(0.0, 0.4, size=(n, 512)).astype(np.float32)
        rounds = rng.randint(1, 7, size=(n,)).astype(np.float32)
        cur_vp = rng.uniform(25.0, 95.0, size=(n,)).astype(np.float32)
        is_exp = (np.arange(n) % 2).astype(np.float32)
        weights = np.ones((n,), dtype=np.float32)
        # 构造 30 条 >= 200 VP 的高分样本（故意带 +30 VP 幸存者偏置）与 90 条普通样本
        v_base, _, _ = np_forward_td_frozen(params, vf, rounds, cur_vp)
        final_vp = np.where(np.arange(n) < 30, rng.uniform(200.0, 235.0, size=(n,)), rng.uniform(110.0, 175.0, size=(n,))).astype(np.float32)
        td_raw = np.where(np.arange(n) < 30, v_base + 30.0 + rng.normal(0.0, 3.0, size=(n,)), v_base + rng.normal(0.0, 5.0, size=(n,))).astype(np.float32)
        vm = np.stack([rounds, cur_vp, is_exp, weights, td_raw, final_vp], axis=1).astype(np.float32)
        cold = {
            "value.features": vf,
            "value.meta": vm,
            "value.breakdown": np.zeros((n, 5), dtype=np.float32),
            "value.milestones": np.zeros((n, 10), dtype=np.float32),
        }
        cal_vm = calibrate_high_vp_anchor_value_meta(params, cold, min_vp=200.0)
        hi_base = (cal_vm[:, 5] >= 200.0) & (cal_vm[:, 2] <= 0.5)
        self.assertGreater(int(np.sum(hi_base)), 5)
        # 验证去幸存者偏置后，纯基础 >=200 VP 子集的平均残差接近 0（不再携带 +30 VP 全局抬升）
        mean_base_res = float(np.mean(cal_vm[hi_base, 4] - v_base[hi_base]))
        self.assertLess(abs(mean_base_res), 1.0)

        cold["value.meta"] = cal_vm
        rb = ReplayBuffer(max_val=64, max_pri=32, max_draft=16, max_place=16)
        n_pinned = rb.pin_high_vp_cold_start(cold, min_vp=200.0)
        self.assertEqual(n_pinned, 30)
        self.assertTrue(np.all(rb.anchor["val_meta"][:, 5] >= 200.0))

        # 连续灌入远超 max_val=64 的 200 条自对弈样本，验证常驻高分锚点池 1 条不少
        for _ in range(4):
            sp_fake = {
                "val_feat": rng.normal(0.0, 0.2, size=(50, 512)).astype(np.float32),
                "val_meta": np.zeros((50, 6), dtype=np.float32),
                "val_bd": np.zeros((50, 5), dtype=np.float32),
                "val_ms": np.zeros((50, 10), dtype=np.float32),
                "pri_feat": np.zeros((10, 8, 96), dtype=np.float32),
                "pri_probs": np.full((10, 8), 0.125, dtype=np.float32),
                "pri_valid": np.full((10,), 8, dtype=np.int32),
                "draft_feat": np.zeros((4, 232), dtype=np.float32),
                "draft_target": np.zeros((4,), dtype=np.float32),
                "place_feat": np.zeros((4, 80), dtype=np.float32),
                "place_target": np.zeros((4,), dtype=np.float32),
            }
            rb.add_selfplay_batch(sp_fake)
        self.assertEqual(rb.sizes()["val"], 64)
        self.assertEqual(rb.sizes()["anchor_val"], 30)
        b_vf, b_vm, _, _ = rb.sample_value_batch(rng, batch_size=40, anchor_ratio=0.25)
        self.assertEqual(b_vf.shape[0], 40)
        self.assertEqual(int(np.sum(b_vm[:, 5] >= 200.0)), 10)


if __name__ == "__main__":
    unittest.main()
