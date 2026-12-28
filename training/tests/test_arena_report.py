#!/usr/bin/env python3
"""验证多维双盲评测台（换座对称平衡性、五项分源总和恒等、18 派系、20 宫殿建成率/轮次聚合与报告落盘）。"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from arena.report import aggregate_arena_records, write_arena_artifacts  # noqa: E402
from jax_rl.cpp_lib import run_arena_cpp  # noqa: E402


class TestArenaReport(unittest.TestCase):
    def setUp(self) -> None:
        self.init_bin = os.path.join(REPO_ROOT, "training", "data", "nn_base_init.bin")

    def test_seat_swap_symmetry_and_multidim_report(self) -> None:
        recs = run_arena_cpp(
            self.init_bin,
            self.init_bin,
            num_seeds=2,
            expansion=True,
            candidate_mode="one_turn",
            candidate_legacy=False,
            baseline_mode="one_turn",
            baseline_legacy=True,
            seed_offset=2000,
            num_threads=4,
        )
        # 2 seeds * 8 games * 4 seats = 64 seat records
        self.assertEqual(len(recs), 64)

        # 验证换座严格对称：每个座位 (0..3) 上 Candidate 与 Baseline 登场次数严格相等 (各 8 次)
        for seat_i in range(4):
            sub_s = recs[recs["seat"] == seat_i]
            self.assertEqual(int(np.sum(sub_s["is_candidate"] == 1)), 8)
            self.assertEqual(int(np.sum(sub_s["is_candidate"] == 0)), 8)

        # 验证每一条记录的终局五项分精确相加恒等于 total_vp
        parts_sum = (
            recs["game_vp"].astype(np.int32)
            + recs["area_vp"].astype(np.int32)
            + recs["science_vp"].astype(np.int32)
            + recs["resource_vp"].astype(np.int32)
            + recs["chrono_vp"].astype(np.int32)
        )
        np.testing.assert_array_equal(parts_sum, recs["total_vp"].astype(np.int32))

        # 验证每局 4 人胜率份额之和恒等于 12 (即 100.0%)
        games_2d = recs.reshape(16, 4)
        for g in range(16):
            self.assertEqual(int(np.sum(games_2d[g]["rank_share_x12"])), 12)

        # 验证建成宫殿记录的 palace_build_round 均在 [1, 6]，未建均在 0
        built = recs[recs["palace_built"] == 1]
        unbuilt = recs[recs["palace_built"] == 0]
        if len(built) > 0:
            self.assertTrue(np.all((built["palace_build_round"] >= 1) & (built["palace_build_round"] <= 6)))
        if len(unbuilt) > 0:
            self.assertTrue(np.all(unbuilt["palace_build_round"] == 0))

        summary = aggregate_arena_records(recs, candidate_name="NN-Exp-Test", baseline_name="NN-Base", suite_label="expansion")
        self.assertEqual(summary["num_seeds"], 2)
        self.assertEqual(summary["num_games"], 16)
        self.assertEqual(len(summary["factions"]), 18)
        self.assertEqual(len(summary["palaces"]), 20)
        self.assertEqual(len(summary["turn_orders"]), 4)
        self.assertEqual(len(summary["terrains"]), 7)

        # 所有派系与宫殿的登场总和均等于总座位数 64
        self.assertEqual(sum(f["total_picks"] for f in summary["factions"]), 64)
        self.assertEqual(sum(p["total_picks"] for p in summary["palaces"]), 64)

        with tempfile.TemporaryDirectory() as tmpdir:
            paths = write_arena_artifacts(tmpdir, [summary], {"expansion": recs}, elapsed_sec=1.25)
            self.assertTrue(os.path.exists(paths["markdown"]))
            self.assertTrue(os.path.exists(paths["json"]))
            self.assertTrue(os.path.exists(paths["jsonl"]))

            with open(paths["markdown"], "r", encoding="utf-8") as mf:
                md_text = mf.read()
            self.assertIn("全 18 派系维度表现", md_text)
            self.assertIn("全 20 宫殿维度表现", md_text)
            self.assertIn("贵族 (Aristocrats)", md_text)
            self.assertIn("#20 (+4魔4金/建成+1学者4级)", md_text)

            with open(paths["json"], "r", encoding="utf-8") as jf:
                js = json.load(jf)
            self.assertEqual(js["total_games"], 16)


if __name__ == "__main__":
    unittest.main()
