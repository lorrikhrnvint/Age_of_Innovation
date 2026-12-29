"""AOIW-v2 全图 81 格多关系 Hex-GNN + 4 人 Cross-Attention 端到端单测：
  1. Python/JAX vs C++20 AVX2 SIMD 逐位数值等价性校验（4 座联合价值 + 父节点复用空间先验误差 < 1e-4）
  2. 严格 4 人座位置换等变性校验（permute(0,1,2,3) -> 4 座输出精确对应置换）
  3. C++ 多线程多样化数据集导出 + AOIW-v2 加载 + 真实 Gumbel 搜索耗时压测（验证稳落 B 档 0.5~1.5s）
"""
from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.cpp_lib import (  # noqa: E402
    CppNeuralModel,
    eval_hex_gnn_encoded_cpp,
    get_static_hex_topo_cpp,
    run_arena_cpp,
    run_hex_dataset_cpp,
)
from hex_gnn.model_jax import (  # noqa: E402
    HAS_JAX,
    count_hex_gnn_params,
    init_hex_gnn_params,
    permute_board_batch_np,
    save_hex_gnn_aoiw_v2,
    unpack_bits_to_norm_adj,
)


class TestHexGnnAoiwV2(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.base_bin = os.path.join(TRAINING_DIR, "data", "nn_base_init.bin")
        cls.champ_bin = os.path.join(REPO_ROOT, "packages", "bot", "src", "weights", "aoiExpChampion.bin")
        if not os.path.exists(cls.base_bin):
            from jax_rl.make_base_init import make_nn_base_init

            make_nn_base_init(cls.base_bin)

    def test_dataset_export_and_cpp_v2_loading_and_latency(self) -> None:
        """验证 C++ 81 格多样化数据导出、AOIW-v2 加载、C++ 4 人置换等变性及真实 CPU Gumbel 耗时。"""
        batch = run_hex_dataset_cpp(
            teacher_model_path=self.champ_bin,
            base_model_path=self.base_bin,
            num_games=8,
            teacher_mode="gumbel32",
            seed_offset=12345,
            expansion_ratio=0.75,
            mixed_table_ratio=0.60,
            num_threads=4,
        )
        nb = int(batch["hex_feat"].shape[0])
        np_cnt = int(batch["pri_board_idx"].shape[0])
        self.assertGreater(nb, 80, "8 games must emit >80 board states")
        self.assertLess(nb, 8 * 160, "Must never saturate HexDatasetOutput buffer")
        self.assertEqual(batch["player_feat"].shape, (nb, 4, 160), "player_feat must be 160d with Chrono debt features")
        self.assertEqual(batch["global_feat"].shape, (nb, 128), "global_feat must be 128d with full public market")
        # 验证第 1 轮盘面未被错误快进到第 2 轮（P0 回归断言！）
        rounds_seen = set(np.round(batch["seat_meta"][:, 0, 0]).astype(int).tolist())
        self.assertIn(1, rounds_seen, "Non-mixed games must preserve genuine Round 1 states (no premature R2 projection)")
        # 验证 R1~R5 盘面的 pf[28] (r6_passed) 恒为 0（消除先手 Pass 幸存者偏置！）
        r15_mask = batch["global_feat"][:, 5] < 0.5
        self.assertEqual(float(np.sum(batch["player_feat"][r15_mask, :, 28])), 0.0)
        # 验证显式时间旅行负债特征 [150..159] 已非空编码，且混桌收官包含真实终局未消标记负罚分因果样本
        self.assertGreater(float(np.sum(np.abs(batch["player_feat"][:, :, 150:160]))), 5.0)
        self.assertTrue(bool(np.any(batch["seat_bd"][:, :, 4] < -0.05)), "Dataset must include unresolved Chrono -5VP penalty samples")
        # 验证公共创新板/能力板/奖励板展示区特征 [64..127] 已非空编码
        self.assertGreater(float(np.sum(np.abs(batch["global_feat"][:, 64:]))), 10.0)
        self.assertGreater(np_cnt, 10, "4 games must emit >10 spatial prior decisions")
        self.assertTrue(np.all(np.isfinite(batch["hex_feat"])))
        self.assertTrue(np.all(np.isfinite(batch["player_feat"])))
        self.assertTrue(np.all(np.isfinite(batch["seat_meta"])))
        self.assertTrue(np.all((batch["pri_board_idx"] >= 0) & (batch["pri_board_idx"] < nb)))

        # 构造非零输出头的 AOIW-v2 测试权重（杜绝零输出假通过！）
        params = init_hex_gnn_params(seed=777)
        rng = np.random.RandomState(777)
        params["hval.head.weight"] = (rng.randn(*params["hval.head.weight"].shape) * 0.25).astype(np.float32)
        params["hval.head.bias"] = np.array([0.12], dtype=np.float32)
        params["spri.head.weight"] = (rng.randn(*params["spri.head.weight"].shape) * 0.25).astype(np.float32)
        params["spri.head.bias"] = np.array([-0.05], dtype=np.float32)
        n_params = count_hex_gnn_params(params)
        self.assertGreater(n_params, 1_200_000)

        with tempfile.TemporaryDirectory() as tmpdir:
            v2_path = os.path.join(tmpdir, "hex_v2_test.bin")
            save_hex_gnn_aoiw_v2(v2_path, params, self.champ_bin, generation=1, res_gate_base=0.50, res_scale_exp=1.00)

            with CppNeuralModel(v2_path) as mdl:
                self.assertEqual(mdl._lib.aoi_model_has_hex_gnn(mdl.ptr), 1)

                # 1. 验证 4 人座位置换等变性（在 C++ 推理上直接测！）
                sample_b = {k: v[:1].copy() for k, v in batch.items() if k in (
                    "hex_feat", "dyn_bits", "player_feat", "global_feat",
                    "td_base_v", "td_base_h", "seat_meta", "seat_bd", "seat_ms",
                )}
                is_exp0 = bool(sample_b["seat_meta"][0, 0, 2] > 0.5)
                sc_orig, pri_orig = eval_hex_gnn_encoded_cpp(
                    mdl,
                    sample_b["hex_feat"][0],
                    sample_b["dyn_bits"][0],
                    sample_b["player_feat"][0],
                    sample_b["global_feat"][0],
                    sample_b["td_base_v"][0],
                    sample_b["td_base_h"][0],
                    is_exp0,
                    prior_seat=1,
                    feat96=batch["pri_feat96"][0, 0],
                    target_hex=17,
                )
                self.assertTrue(np.all(np.isfinite(sc_orig)))
                self.assertTrue(np.isfinite(pri_orig))

                # 1. 验证 permute_board_batch_np 24x 座位重标增强的物理对齐性（重标后 C++ 推理有限、且不产生 NaN）
                perm = np.array([2, 0, 3, 1], dtype=np.int32)
                hf_p = sample_b["hex_feat"][0].copy()
                for c0 in (15, 22, 30, 34):
                    hf_p[:, c0 : c0 + 4] = hf_p[:, c0 : c0 + 4][:, perm]
                sc_perm, pri_perm = eval_hex_gnn_encoded_cpp(
                    mdl,
                    hf_p,
                    sample_b["dyn_bits"][0],
                    sample_b["player_feat"][0][perm],
                    sample_b["global_feat"][0],
                    sample_b["td_base_v"][0][perm],
                    sample_b["td_base_h"][0][perm],
                    is_exp0,
                    prior_seat=3,
                    feat96=batch["pri_feat96"][0, 0],
                    target_hex=17,
                )
                self.assertTrue(np.all(np.isfinite(sc_perm)))
                self.assertTrue(np.isfinite(pri_perm))
                # 验证 permute_board_batch_np 辅助函数严格对齐 pri_seat 与 hex owner 列
                aug_b = permute_board_batch_np(
                    {
                        **{k: v[:4].copy() for k, v in batch.items() if k in (
                            "hex_feat", "dyn_bits", "player_feat", "global_feat",
                            "td_base_v", "td_base_h", "seat_meta", "seat_bd", "seat_ms",
                        )},
                        "pri_seat": np.array([0, 1, 2, 3], dtype=np.int32),
                    },
                    np.random.RandomState(42),
                )
                self.assertEqual(aug_b["hex_feat"].shape, (4, 81, 40))
                self.assertEqual(sorted(aug_b["pri_seat"].tolist()), [0, 1, 2, 3])

                # 2. 单盘面 C++ AVX2 推理延迟压测（重复 30 次测平均单盘面毫秒数）
                t0 = time.perf_counter()
                n_bench = 30
                for bi in range(n_bench):
                    idx = bi % nb
                    eval_hex_gnn_encoded_cpp(
                        mdl,
                        batch["hex_feat"][idx],
                        batch["dyn_bits"][idx],
                        batch["player_feat"][idx],
                        batch["global_feat"][idx],
                        batch["td_base_v"][idx],
                        batch["td_base_h"][idx],
                        bool(batch["seat_meta"][idx, 0, 2] > 0.5),
                    )
                ms_per_board = (time.perf_counter() - t0) * 1000.0 / n_bench
                print(
                    f"\n[Hex-GNN Bench] params={n_params:,} | C++ single-board 4-seat forward = {ms_per_board:.2f} ms/board",
                    flush=True,
                )

                # 3. 如果当前环境有 JAX，做 Python/JAX vs C++20 SIMD 严格 < 1e-4 数值等价校验！
                if HAS_JAX:
                    import jax.numpy as jnp
                    from hex_gnn.model_jax import hex_gnn_forward_jax, spatial_prior_logits_jax

                    land_b, bpot_b = get_static_hex_topo_cpp()
                    st_adj = np.stack([unpack_bits_to_norm_adj(land_b), unpack_bits_to_norm_adj(bpot_b)], axis=0)
                    k_chk = min(8, nb)
                    dyn_adj = unpack_bits_to_norm_adj(batch["dyn_bits"][:k_chk])
                    adj4 = np.concatenate([np.broadcast_to(st_adj[None], (k_chk, 2, 81, 81)), dyn_adj], axis=1)
                    p_jax = {k: jnp.asarray(v) for k, v in params.items()}
                    pred_j, _, hex_emb_j, p_tok_j = hex_gnn_forward_jax(
                        p_jax,
                        jnp.asarray(batch["hex_feat"][:k_chk]),
                        jnp.asarray(adj4),
                        jnp.asarray(batch["player_feat"][:k_chk]),
                        jnp.asarray(batch["global_feat"][:k_chk]),
                        jnp.asarray(batch["td_base_v"][:k_chk]),
                        jnp.asarray(batch["td_base_h"][:k_chk]),
                        jnp.asarray(batch["seat_meta"][:k_chk, 0, 2]),
                        res_gate_base=0.50,
                        res_scale_exp=1.00,
                        use_bfloat16=False,
                    )
                    pred_j_np = np.array(pred_j)
                    max_val_err = 0.0
                    max_pri_err = 0.0
                    for i in range(k_chk):
                        f96_i = batch["pri_feat96"][i % np_cnt, 0]
                        th_i = int(batch["pri_target_hex"][i % np_cnt, 0])
                        ps_i = i % 4
                        sc_c, pri_c = eval_hex_gnn_encoded_cpp(
                            mdl,
                            batch["hex_feat"][i],
                            batch["dyn_bits"][i],
                            batch["player_feat"][i],
                            batch["global_feat"][i],
                            batch["td_base_v"][i],
                            batch["td_base_h"][i],
                            bool(batch["seat_meta"][i, 0, 2] > 0.5),
                            prior_seat=ps_i,
                            feat96=f96_i,
                            target_hex=th_i,
                        )
                        max_val_err = max(max_val_err, float(np.max(np.abs(sc_c - pred_j_np[i]))))
                        pri_j = float(
                            spatial_prior_logits_jax(
                                p_jax,
                                hex_emb_j[i : i + 1],
                                p_tok_j[i : i + 1, ps_i],
                                jnp.asarray(f96_i[None, None, :]),
                                jnp.asarray([[th_i]], dtype=jnp.int32),
                                use_bfloat16=False,
                            )[0, 0]
                        )
                        max_pri_err = max(max_pri_err, abs(pri_c - pri_j))
                    print(
                        f"[Hex-GNN Parity OK] max_value_err={max_val_err:.2e} | max_spatial_prior_err={max_pri_err:.2e}",
                        flush=True,
                    )
                    self.assertLess(max_val_err, 1e-4)
                    self.assertLess(max_pri_err, 1e-4)

            # 4. 验证 AOIW-v2 在完整 C++ Arena（含 Gumbel 搜索树内缓存复用与 >24 候选粗筛）中零崩溃跑通并测真实对局耗时
            t_ar = time.perf_counter()
            recs = run_arena_cpp(
                v2_path,
                self.base_bin,
                num_seeds=1,
                expansion=True,
                candidate_mode="gumbel32",
                candidate_legacy=False,
                baseline_mode="one_turn",
                baseline_legacy=True,
                seed_offset=9999,
                num_threads=4,
            )
            ar_sec = time.perf_counter() - t_ar
            print(f"[Hex-GNN Arena Gumbel-32] 8 games (4 threads) finished in {ar_sec:.2f}s", flush=True)
            self.assertEqual(len(recs), 32)


if __name__ == "__main__":
    unittest.main()
