#!/usr/bin/env python3
"""《大创造时代：过去与未来》多维双盲评测台 CLI 入口。

示例：
  python3 training/arena/run_arena.py \
      --candidate training/checkpoints/ckpt_stage0.bin \
      --baseline training/data/nn_base_init.bin \
      --suite both --seeds 25 --mode gumbel64 \
      --out training/arena/latest_report
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from typing import Any, Dict, List

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TRAINING_DIR = os.path.join(REPO_ROOT, "training")
if TRAINING_DIR not in sys.path:
    sys.path.insert(0, TRAINING_DIR)

from arena.report import aggregate_arena_records, write_arena_artifacts  # noqa: E402
from jax_rl.cpp_lib import run_arena_cpp  # noqa: E402


def run_benchmark_suites(
    candidate_ckpt: str,
    baseline_ckpt: str,
    suite: str = "both",
    num_seeds: int = 25,
    candidate_mode: str = "gumbel64",
    candidate_name: str = "NN-Exp",
    baseline_mode: str = "one_turn",
    baseline_legacy: bool = True,
    baseline_name: str = "NN-Base",
    seed_offset: int = 10000,
    num_threads: int = 0,
    out_dir: str = "",
) -> Dict[str, Any]:
    suite_list = ["expansion", "base"] if suite == "both" else [suite]
    summaries: List[Dict[str, Any]] = []
    records_by_suite: Dict[str, np.ndarray] = {}

    t0 = time.time()
    for idx, s_name in enumerate(suite_list):
        is_exp = s_name == "expansion"
        ts = time.time()
        recs = run_arena_cpp(
            candidate_model_path=candidate_ckpt,
            baseline_model_path=baseline_ckpt,
            num_seeds=num_seeds,
            expansion=is_exp,
            candidate_mode=candidate_mode,
            candidate_legacy=False,
            candidate_opp_weight=0.28,
            baseline_mode=baseline_mode,
            baseline_legacy=baseline_legacy,
            baseline_opp_weight=0.0 if baseline_legacy else 0.28,
            seed_offset=seed_offset + idx * 50000,
            num_threads=num_threads,
        )
        dt = time.time() - ts
        records_by_suite[s_name] = recs
        summ = aggregate_arena_records(
            recs,
            candidate_name=candidate_name,
            baseline_name=baseline_name,
            suite_label=s_name,
        )
        summaries.append(summ)
        print(
            f"[Arena:{s_name}] {summ['num_games']} games in {dt:.2f}s ({summ['num_games'] / max(1e-6, dt):.1f} g/s) | "
            f"{candidate_name} vs {baseline_name}: {summ['paired_margin_vp']:+.2f} ± {summ['paired_margin_ci95']:.2f} VP "
            f"(WinShare {summ['candidate']['win_share_pct']:.1f}% vs {summ['baseline']['win_share_pct']:.1f}%, "
            f"MeanVP {summ['candidate']['mean_total_vp']:.2f} vs {summ['baseline']['mean_total_vp']:.2f})"
        )

    elapsed = time.time() - t0
    paths: Dict[str, str] = {}
    if out_dir:
        paths = write_arena_artifacts(out_dir, summaries, records_by_suite, elapsed)
        print(f"[Arena] Report written -> {paths['markdown']}")
    return {"summaries": summaries, "paths": paths, "elapsed_sec": elapsed}


def main() -> None:
    parser = argparse.ArgumentParser(description="Multi-dimensional 4p reverseSnake Draft Arena Benchmark")
    parser.add_argument(
        "--candidate",
        type=str,
        default=os.path.join(REPO_ROOT, "training/data/nn_base_init.bin"),
        help="Candidate AOIW .bin checkpoint",
    )
    parser.add_argument(
        "--baseline",
        type=str,
        default=os.path.join(REPO_ROOT, "training/data/nn_base_init.bin"),
        help="Baseline AOIW .bin checkpoint (default: frozen NN-Base)",
    )
    parser.add_argument("--suite", type=str, choices=["expansion", "base", "both"], default="both")
    parser.add_argument("--seeds", type=int, default=25, help="Number of paired seeds (8 games per seed)")
    parser.add_argument(
        "--mode",
        type=str,
        choices=["one_turn", "gumbel16", "gumbel32", "gumbel64", "gumbel128", "gumbel256"],
        default="gumbel64",
        help="Candidate search mode",
    )
    parser.add_argument("--candidate-name", type=str, default="NN-Exp")
    parser.add_argument("--baseline-name", type=str, default="NN-Base")
    parser.add_argument("--baseline-mode", type=str, default="one_turn")
    parser.add_argument("--baseline-non-legacy", action="store_true")
    parser.add_argument("--seed-offset", type=int, default=10000)
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument(
        "--out",
        type=str,
        default=os.path.join(REPO_ROOT, "training/arena/latest_report"),
        help="Output directory for report.md, summary.json, records.jsonl",
    )
    args = parser.parse_args()

    run_benchmark_suites(
        candidate_ckpt=args.candidate,
        baseline_ckpt=args.baseline,
        suite=args.suite,
        num_seeds=args.seeds,
        candidate_mode=args.mode,
        candidate_name=args.candidate_name,
        baseline_mode=args.baseline_mode,
        baseline_legacy=not args.baseline_non_legacy,
        baseline_name=args.baseline_name,
        seed_offset=args.seed_offset,
        num_threads=args.threads,
        out_dir=args.out,
    )


if __name__ == "__main__":
    main()
