#!/usr/bin/env python3
"""在本机（macOS / Linux）一键串联运行扩展 AI 全流程训练：Stage 0 → Stage 1 → Stage 2 → 最终双基准评测。

特点：
  - 自动检测 CPU 物理核数作为自对弈线程数（实测 i9-9980HK 上超线程 16 线程相比 8 线程无收益）；
  - macOS 下自动挂 caffeinate 防止系统休眠；
  - 每个阶段都可断点续跑：中断后重新执行同一条命令，已完成阶段跳过，Stage 1/2 从 latest.bin 接着训；
  - 所有 checkpoint、训练日志、评测报告写入 --out（默认 training/runs/local/）。

用法：
  python3 -u training/run_local.py                      # 标准档（i9-9980HK 8 线程持续降频下约 3~4 小时）
  python3 -u training/run_local.py --profile smoke      # 冒烟档（约 12 分钟，验证流程）
  python3 -u training/run_local.py --profile full       # 与 Colab 笔记本相同的完整规模（本机需 2 天以上）
  python3 -u training/run_local.py --threads 6          # 手动指定线程数（给自己留点 CPU 用电脑）
"""
from __future__ import annotations

import argparse
import os
import platform
import subprocess
import sys
import time
from typing import Dict, List

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

PROFILES: Dict[str, Dict[str, int]] = {
    # 每档：stage0 步数 / stage1 轮数、每轮局数、每轮训练步、评测间隔、评测种子 / stage2 同上 / 最终评测种子
    "smoke": dict(s0_steps=200, s1_iters=2, s1_games=16, s1_steps=60, s1_eval_every=2, s1_eval_seeds=2,
                  s2_iters=1, s2_games=8, s2_steps=40, s2_eval_every=1, s2_eval_seeds=1, final_seeds=2),
    "standard": dict(s0_steps=1500, s1_iters=10, s1_games=64, s1_steps=300, s1_eval_every=5, s1_eval_seeds=8,
                     s2_iters=6, s2_games=48, s2_steps=300, s2_eval_every=3, s2_eval_seeds=6, final_seeds=20),
    "full": dict(s0_steps=1500, s1_iters=30, s1_games=256, s1_steps=400, s1_eval_every=5, s1_eval_seeds=25,
                 s2_iters=25, s2_games=256, s2_steps=400, s2_eval_every=5, s2_eval_seeds=32, final_seeds=50),
}


def physical_cores() -> int:
    if platform.system() == "Darwin":
        try:
            out = subprocess.run(["sysctl", "-n", "hw.physicalcpu"], capture_output=True, text=True, check=True)
            return max(1, int(out.stdout.strip()))
        except Exception:
            pass
    else:
        try:
            # Linux：统计 (physical id, core id) 唯一组合
            seen = set()
            phys = core = None
            with open("/proc/cpuinfo", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("physical id"):
                        phys = line.split(":")[1].strip()
                    elif line.startswith("core id"):
                        core = line.split(":")[1].strip()
                    elif not line.strip():
                        if phys is not None and core is not None:
                            seen.add((phys, core))
                        phys = core = None
            if seen:
                return len(seen)
        except Exception:
            pass
    return max(1, (os.cpu_count() or 2) // 2)


def run_logged(cmd: List[str], log_path: str) -> None:
    """运行子命令，输出同时打印到终端并追加写入日志文件；失败则抛异常终止流水线。"""
    print(f"\n$ {' '.join(cmd)}\n  (log -> {log_path})", flush=True)
    with open(log_path, "a", encoding="utf-8") as lf:
        lf.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} $ {' '.join(cmd)}\n")
        lf.flush()
        proc = subprocess.Popen(cmd, cwd=REPO_ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        assert proc.stdout is not None
        for line in proc.stdout:
            sys.stdout.write(line)
            sys.stdout.flush()
            lf.write(line)
            lf.flush()
        rc = proc.wait()
    if rc != 0:
        raise SystemExit(f"命令失败 (exit {rc})：{' '.join(cmd)}，详见 {log_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the full expansion-AI training pipeline locally")
    parser.add_argument("--profile", choices=sorted(PROFILES.keys()), default="standard")
    parser.add_argument("--threads", type=int, default=0, help="自对弈/评测线程数（默认=物理核数）")
    parser.add_argument("--out", type=str, default=os.path.join(REPO_ROOT, "training", "runs", "local"))
    parser.add_argument("--python", type=str, default=sys.executable, help="运行训练的 Python（可指向装了 jax 的环境）")
    parser.add_argument("--no-caffeinate", action="store_true")
    args = parser.parse_args()

    cfg = PROFILES[args.profile]
    threads = args.threads if args.threads > 0 else physical_cores()
    out_dir = os.path.abspath(args.out if args.profile != "smoke" else os.path.join(args.out, "smoke"))
    os.makedirs(out_dir, exist_ok=True)
    log_path = os.path.join(out_dir, "pipeline.log")
    py = [args.python, "-u"]

    init_bin = os.path.join(REPO_ROOT, "training", "data", "nn_base_init.bin")
    cold_bin = os.path.join(REPO_ROOT, "training", "data", "cold_start.bin")
    for p in (init_bin, cold_bin):
        if not os.path.exists(p):
            raise SystemExit(f"缺少数据文件 {p}")

    print(
        f"[run_local] profile={args.profile} threads={threads} (logical={os.cpu_count()}) out={out_dir}\n"
        f"[run_local] python={args.python}",
        flush=True,
    )

    caf = None
    if platform.system() == "Darwin" and not args.no_caffeinate:
        try:
            caf = subprocess.Popen(["caffeinate", "-ims", "-w", str(os.getpid())])
            print("[run_local] caffeinate 已启用：训练期间 Mac 不会自动休眠（合盖仍会休眠，建议插电开盖）", flush=True)
        except Exception as exc:  # pragma: no cover
            print(f"[run_local] caffeinate 启动失败（忽略）：{exc}", flush=True)

    t_all = time.time()
    try:
        # 0. 编译 C++ 引擎（源码未变则跳过）
        run_logged(py + ["training/cpp_engine/build.py"], log_path)

        # 1. Stage 0 冷启动
        s0_ckpt = os.path.join(out_dir, "ckpt_stage0.bin")
        if os.path.exists(s0_ckpt):
            print(f"[run_local] Stage 0 已完成，跳过：{s0_ckpt}", flush=True)
        else:
            run_logged(py + ["training/jax_rl/train_loop.py", "--stage", "0", "--init-ckpt", init_bin,
                             "--cold-start", cold_bin, "--out", s0_ckpt, "--steps", str(cfg["s0_steps"])], log_path)

        # 2. Stage 1 Gumbel-64
        s1_dir = os.path.join(out_dir, "stage1_gumbel64")
        run_logged(py + ["training/jax_rl/train_loop.py", "--stage", "1", "--resume",
                         "--init-ckpt", s0_ckpt, "--base-ckpt", init_bin, "--cold-start", cold_bin,
                         "--out", s1_dir, "--iters", str(cfg["s1_iters"]), "--games-per-iter", str(cfg["s1_games"]),
                         "--steps", str(cfg["s1_steps"]), "--eval-every", str(cfg["s1_eval_every"]),
                         "--eval-seeds", str(cfg["s1_eval_seeds"]), "--expansion-ratio", "0.70",
                         "--threads", str(threads)], log_path)

        # 3. Stage 2 Gumbel-128
        s2_dir = os.path.join(out_dir, "stage2_gumbel128")
        run_logged(py + ["training/jax_rl/train_loop.py", "--stage", "2", "--resume",
                         "--init-ckpt", os.path.join(s1_dir, "champion.bin"), "--base-ckpt", init_bin,
                         "--cold-start", cold_bin, "--out", s2_dir, "--iters", str(cfg["s2_iters"]),
                         "--games-per-iter", str(cfg["s2_games"]), "--steps", str(cfg["s2_steps"]),
                         "--eval-every", str(cfg["s2_eval_every"]), "--eval-seeds", str(cfg["s2_eval_seeds"]),
                         "--expansion-ratio", "0.75", "--threads", str(threads)], log_path)

        # 4. 最终双基准评测
        final_dir = os.path.join(out_dir, "final_arena")
        if os.path.exists(os.path.join(final_dir, "report.md")):
            print(f"[run_local] 最终评测已完成，跳过：{final_dir}/report.md", flush=True)
        else:
            run_logged(py + ["training/arena/run_arena.py", "--candidate", os.path.join(s2_dir, "champion.bin"),
                             "--baseline", init_bin, "--suite", "both", "--seeds", str(cfg["final_seeds"]),
                             "--mode", "gumbel128", "--candidate-name", "NN-Exp-Champion",
                             "--baseline-name", "NN-Base", "--threads", str(threads), "--out", final_dir], log_path)
    finally:
        if caf is not None:
            caf.terminate()

    hrs = (time.time() - t_all) / 3600.0
    print(f"\n[run_local] 全流程完成，用时 {hrs:.2f} 小时。最终报告：{os.path.join(out_dir, 'final_arena', 'report.md')}", flush=True)


if __name__ == "__main__":
    main()
