#!/usr/bin/env python3
"""验证 C++20 SIMD 推理、Python/JAX 模型与原版 TS @aoi/bot NN-Base (AoI-Value + DraftNet + PlacementNet) 的数值恒等性及零遗忘门控。"""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import tempfile
import unittest

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from jax_rl.cpp_lib import CppNeuralModel, get_aoi_lib  # noqa: E402
from jax_rl.models import (  # noqa: E402
    load_checkpoint_aoiw,
    np_predict_value_batch,
    save_checkpoint_aoiw,
)


class TestNnBaseEquivalence(unittest.TestCase):
    def setUp(self) -> None:
        self.init_bin = os.path.join(REPO_ROOT, "training", "data", "nn_base_init.bin")
        self.assertTrue(os.path.exists(self.init_bin), f"Missing {self.init_bin}")

    def test_cpp_vs_python_value_and_zero_forgetting_gate(self) -> None:
        """验证步数 0 时扩展/基础均与 NN-Base 0 误差，且训练修改 ResTower 后纯基础局 (resGateBase=0) 仍严格 0 漂移。"""
        params, meta = load_checkpoint_aoiw(self.init_bin)
        rng = np.random.RandomState(42)
        x512 = rng.uniform(0.0, 1.0, size=(16, 512)).astype(np.float32)
        rounds = np.array([(i % 6) + 1 for i in range(16)], dtype=np.float32)
        vps = np.array([20.0 + i * 5.0 for i in range(16)], dtype=np.float32)

        py_base = np_predict_value_batch(params, x512, rounds, vps, np.zeros(16, dtype=np.float32))
        py_exp0 = np_predict_value_batch(params, x512, rounds, vps, np.ones(16, dtype=np.float32))
        np.testing.assert_allclose(py_base, py_exp0, atol=1e-5)

        cpp_base_before = []
        with CppNeuralModel(self.init_bin) as cpp_m:
            for i in range(16):
                c_b = cpp_m.predict_value(x512[i], int(rounds[i]), float(vps[i]), is_expansion=False)
                c_e = cpp_m.predict_value(x512[i], int(rounds[i]), float(vps[i]), is_expansion=True)
                self.assertAlmostEqual(c_b, float(py_base[i]), places=4)
                self.assertAlmostEqual(c_e, float(py_exp0[i]), places=4)
                cpp_base_before.append(c_b)

        # 注入非零 ResTower 末层权重：验证扩展局产生残差修正，而纯基础局 (resGateBase=0) 输出与冻结基座逐位 0 漂移
        modified = {k: v.copy() for k, v in params.items()}
        modified["res.head.weight"] = rng.normal(0.0, 0.25, size=modified["res.head.weight"].shape).astype(np.float32)
        modified["res.head.bias"] = np.array([0.15], dtype=np.float32)

        with tempfile.TemporaryDirectory() as tmpdir:
            mod_path = os.path.join(tmpdir, "mod.bin")
            save_checkpoint_aoiw(mod_path, modified, meta, generation=2, res_gate_base=0.0, res_scale_exp=1.0)
            with CppNeuralModel(mod_path) as mod_m:
                exp_diffs = []
                for i in range(16):
                    c_base_after = mod_m.predict_value(x512[i], int(rounds[i]), float(vps[i]), is_expansion=False)
                    c_exp_after = mod_m.predict_value(x512[i], int(rounds[i]), float(vps[i]), is_expansion=True)
                    # 纯基础局在 C++ 端必须逐位恒等 (0.0 误差)，且与 Python 端在 float32 精度内一致
                    self.assertEqual(c_base_after, cpp_base_before[i])
                    self.assertAlmostEqual(c_base_after, float(py_base[i]), places=4)
                    exp_diffs.append(abs(c_exp_after - cpp_base_before[i]))
                self.assertGreater(max(exp_diffs), 0.5, "Modified ResTower must alter expansion value predictions")

    def test_cpp_vs_typescript_nn_base_end_to_end(self) -> None:
        """调用 Node 24 原生 TS 加载器比对真实基础 4p 轮抽对局上的 DraftNet、PlacementNet 与 AoI-Value 前向输出。"""
        proc = subprocess.run(
            ["node", "--import", "./training/ts_bridge/tsLoader.mjs", "./training/ts_bridge/checkEquivalenceRef.ts"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        ref = json.loads(proc.stdout.strip().splitlines()[-1])

        lib = get_aoi_lib()
        st = ctypes.create_string_buffer(lib.aoi_state_size())
        lib.aoi_create_game(st, 4, 2, 0, 1, 0, b"eq-seed-42")

        with CppNeuralModel(self.init_bin, lib) as mdl:
            f232 = (ctypes.c_float * 232)()
            rc = lib.aoi_encode_draft_232_by_sig(st, int(ref["draftSeat"]), ref["draftSig"].encode("utf-8"), f232)
            self.assertEqual(rc, 0)
            cpp_draft = mdl.predict_draft(np.ctypeslib.as_array(f232))
            self.assertAlmostEqual(cpp_draft, float(ref["draftScore"]), places=4)

            # 推进到 placeSig 所在步（前 16 手轮抽）
            for h in ref["hist"][:16]:
                self.assertEqual(lib.aoi_apply_move_by_sig(st, int(h["seat"]), h["sig"].encode("utf-8")), 0)

            f80 = (ctypes.c_float * 80)()
            rc_p = lib.aoi_encode_place_80_by_sig(st, int(ref["placeSeat"]), ref["placeSig"].encode("utf-8"), f80)
            self.assertEqual(rc_p, 0)
            cpp_place = mdl.predict_place(np.ctypeslib.as_array(f80))
            self.assertAlmostEqual(cpp_place, float(ref["placeScore"]), places=4)

            for h in ref["hist"][16:]:
                self.assertEqual(lib.aoi_apply_move_by_sig(st, int(h["seat"]), h["sig"].encode("utf-8")), 0)

            f512 = (ctypes.c_float * 512)()
            c_r = ctypes.c_int(0)
            c_vp = ctypes.c_float(0.0)
            self.assertEqual(lib.aoi_encode_value_512(st, 0, f512, ctypes.byref(c_r), ctypes.byref(c_vp)), 1)
            cpp_val = mdl.predict_value(np.ctypeslib.as_array(f512), c_r.value, c_vp.value, is_expansion=False)
            self.assertAlmostEqual(cpp_val, float(ref["valPred"]), places=4)


if __name__ == "__main__":
    unittest.main()
