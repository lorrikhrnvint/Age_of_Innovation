#!/usr/bin/env python3
"""调权重（M9-7）：用 CMA-ES 在一份权重上调 33 个系数（默认从手写的调起），再在没用过的种子上和对手比。

先装一次（在仓库根目录）：

    python3 -m venv packages/bot/train/.venv
    packages/bot/train/.venv/bin/pip install cma numpy

跑（在仓库根目录；Mac 插着电，可以合盖以外随便用）：

    packages/bot/train/.venv/bin/python packages/bot/train/tune.py --name t1

从上一次调出来的接着调（第二次，12-19）：从 AI+ 的权重加三项新特征调起，对手换成 AI+，范围小一点、代数少一点：

    packages/bot/train/.venv/bin/python packages/bot/train/tune.py --name t2 \\
        --base src/weights/tuneStartV2.json --opponent turnAheadPlus --sigma 0.15 --gens 20

做了什么：
  1. 每一代 CMA-ES 给出十几组系数（θ），每组和对手打 --seeds 个种子（2 人局，换座位各 1 局）。
     对手：大部分是 --opponent（默认手写权重的 AI 电脑 turnAhead），每 4 个种子有 1 个是随机电脑（--random-share）。
     每一代都换新种子；同一代里每组打的种子一样，比的是同一批局面。
  2. 一组的分 = 平均比对手多几分。CMA-ES 留下分高的，在它们附近出下一代。
  3. 跑满 --gens 代以后，取 CMA-ES 最后的中心点写成权重文件，
     在没用过的种子（900001 起）上和 --opponent 比：2 人局 --check-2p 个种子、4 人局 --check-4p 个种子。
  4. 写一份报告 report.md：每样东西乘了几倍、两次对比的结论、换不换。

中途停了（Ctrl+C、断电、合盖）：再跑同一条命令，从停下的那一代接着跑，那一代打过的局不重打。
--gens 可以改大了接着跑；别的参数和上次不一样会拒绝（换个 --name 重新开始）。

结果都在 packages/bot/runs/tune/<名字>/（不进 git）：
  config.json        这次的参数
  es.pkl             CMA-ES 的状态（接着跑用）
  gen-0007.json      第 7 代的候选；gen-0007-games.jsonl 每一局；gen-0007-fitness.json 每组的分
  log.csv            每一代：最好的、中位数、平均分，步长
  mean-theta.json    现在的中心点；weights.json、factors.md 由它生成
  report.md          最后的报告
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import pickle
import subprocess
import sys
import time
from pathlib import Path

try:
    import cma
    import numpy as np
except ImportError:
    sys.exit("缺 cma 或 numpy。先装：python3 -m venv packages/bot/train/.venv && packages/bot/train/.venv/bin/pip install cma numpy")

sys.stdout.reconfigure(line_buffering=True)          # 和 node 的输出按顺序打出来
BOT = Path(__file__).resolve().parent.parent          # packages/bot
THETA_LIMIT = 1.6                                    # 和 params.ts 的 THETA_LIMIT 一样
CHECK_FROM = 900001                                  # 最后对比用的种子从这里开始（调的时候用的是 100001 起）

# 这些参数定了这次调的是什么，接着跑时必须一样
FIXED = ["seeds", "random_share", "sigma", "popsize", "base", "opponent"]   # --gens 可以改大接着跑
# 以前的 config.json 里没有的几项，按当时的默认值比
DEFAULTS = {"base": "src/weights/officialEnhanced.json", "opponent": "turnAhead"}
# 拍脑袋定初值的系数（新加的特征），一开始试的范围放宽到几倍
WIDE = 3


def run(cmd: list[str], env: dict | None = None) -> None:
    """在 packages/bot 里跑一条命令，输出直接打出来；失败就停"""
    result = subprocess.run(cmd, cwd=BOT, env={**os.environ, **(env or {})})
    if result.returncode != 0:
        sys.exit(f"这一步没跑完：{' '.join(cmd)}\n再跑一次同样的命令会接着跑")


def tsx(*args: str, env: dict | None = None) -> None:
    run(["npx", "tsx", *args], env)


def load_config(out: Path, args: argparse.Namespace) -> dict:
    want = {k: getattr(args, k) for k in FIXED}
    path = out / "config.json"
    if path.exists():
        have = json.loads(path.read_text())
        diff = {k: (have.get(k, DEFAULTS.get(k)), want[k]) for k in FIXED if have.get(k, DEFAULTS.get(k)) != want[k]}
        if diff:
            sys.exit(f"{out} 里已经有一次参数不一样的了：{diff}\n要接着跑就用原来的参数；要重新开始就换个 --name")
        return have
    out.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({**want, "randomShare": args.random_share, "started": time.strftime("%Y-%m-%d %H:%M")}, ensure_ascii=False, indent=1))
    return json.loads(path.read_text())


def tune_info() -> dict:
    """问 TS 那边：要调几个系数（src/tune/params.ts 的 TUNE_PARAMS），哪几个的初值是拍脑袋定的"""
    out = subprocess.run(["npx", "tsx", "scripts/tuneInfo.ts"], cwd=BOT, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(f"读不到要调的系数：{out.stderr}")
    return json.loads(out.stdout.strip().splitlines()[-1])


def new_es(args: argparse.Namespace) -> cma.CMAEvolutionStrategy:
    info = tune_info()
    opts = {"bounds": [-THETA_LIMIT, THETA_LIMIT], "seed": 20261218, "verbose": -9,
            "CMA_stds": [WIDE if w else 1 for w in info["wide"]]}
    if args.popsize:
        opts["popsize"] = args.popsize
    return cma.CMAEvolutionStrategy(np.zeros(len(info["names"])), args.sigma, opts)


def save_mean(out: Path, es: cma.CMAEvolutionStrategy, gen: int, note: str) -> None:
    theta = [float(x) for x in es.mean]
    (out / "mean-theta.json").write_text(json.dumps({"generation": gen, "theta": theta, "note": note}, ensure_ascii=False, indent=1))


def tune(out: Path, args: argparse.Namespace) -> cma.CMAEvolutionStrategy:
    es_file = out / "es.pkl"
    es = pickle.loads(es_file.read_bytes()) if es_file.exists() else new_es(args)
    while es.countiter < args.gens:
        g = es.countiter
        tag = f"{g:04d}"
        # 每一代出候选之前把随机数定下来：中途停了再跑，这一代出的候选和上次一样，打过的局能接着用
        np.random.seed(1_000_000 + g)
        candidates = [[float(v) for v in x] for x in es.ask()]
        gen_file = out / f"gen-{tag}.json"
        if gen_file.exists() and json.loads(gen_file.read_text())["candidates"] != candidates:
            # 和上次出的不一样（不该发生）：上次打的这一代作废
            for f in (out / f"gen-{tag}-games.jsonl", out / f"gen-{tag}-fitness.json"):
                f.unlink(missing_ok=True)
        gen_file.write_text(json.dumps({"generation": g, "candidates": candidates}))

        t0 = time.time()
        print(f"第 {g + 1}/{args.gens} 代：{len(candidates)} 组，每组 {args.seeds} 个种子")
        fitness_file = out / f"gen-{tag}-fitness.json"
        if not fitness_file.exists():
            jobs = ["--jobs", str(args.jobs)] if args.jobs else []
            tsx("scripts/tuneEval.ts", str(out), str(g), *jobs)
        result = json.loads(fitness_file.read_text())
        fitness = result["fitness"]
        es.tell([np.array(x) for x in candidates], [-f for f in fitness])   # CMA-ES 找最小的，分取负
        es_file.write_bytes(pickle.dumps(es))

        f = np.array(fitness)
        with (out / "log.csv").open("a", newline="") as fh:
            w = csv.writer(fh)
            if fh.tell() == 0:
                w.writerow(["代", "最好", "中位数", "平均", "出错的局", "步长", "这一代几分钟"])
            w.writerow([g + 1, f"{f.max():.2f}", f"{np.median(f):.2f}", f"{f.mean():.2f}", result["errors"], f"{es.sigma:.3f}", f"{(time.time() - t0) / 60:.1f}"])
        save_mean(out, es, g + 1, f"调出来的（M9-7，{out.name}，第 {g + 1} 代的中心点）。主配置：强化包开、扩展关")
        per = (time.time() - t0) / 60
        print(f"  最好 {f.max():+.1f}，中位数 {np.median(f):+.1f}，平均 {f.mean():+.1f}（比对手平均多几分：对手是 --opponent 和随机电脑）；"
              f"这一代 {per:.1f} 分钟，还剩 {args.gens - es.countiter} 代，大约 {per * (args.gens - es.countiter) / 60:.1f} 小时")
    return es


def check(out: Path, args: argparse.Namespace) -> dict:
    """在没用过的种子上，调出来的（中心点）和对手（--opponent）比"""
    tsx("scripts/tuneWeights.ts", str(out))
    env = {"AOI_TUNED_WEIGHTS": str(out / "weights.json")}
    verdicts = {}
    for players, seeds in ((2, args.check_2p), (4, args.check_4p)):
        # 名字带上代数：多跑了几代、中心点变了，就是另一次对比，不会接着用上一次的结果
        name = f"tune-{out.name}-g{args.gens}-check-{players}p"
        jobs = ["--jobs", str(args.jobs)] if args.jobs else []
        tsx("scripts/match.ts", "--a", "turnAheadTuned", "--b", args.opponent, "--players", str(players),
            "--seeds", str(seeds), "--from", str(CHECK_FROM), "--name", name, *jobs, env=env)
        summary = json.loads((BOT / "runs" / name / "summary.json").read_text())
        verdicts[players] = summary
    return verdicts


def report(out: Path, args: argparse.Namespace, verdicts: dict) -> None:
    def line(players: int) -> str:
        m = verdicts[players]["margin"]
        return f"| {players} 人局 | {verdicts[players]['seeds']} | **{m['verdict']}**，平均 {m['mean']:+.1f} 分（{m['low']:+.1f} ～ {m['high']:+.1f}） |"

    v2 = verdicts[2]["margin"]["verdict"]
    v4 = verdicts[4]["margin"]["verdict"]
    switch = v2 == "更强" and v4 != "更弱"
    rows = list(csv.reader((out / "log.csv").open()))
    text = f"""# 调权重的结果：{out.name}

- 跑了 {args.gens} 代，每代 {len(json.loads((out / 'gen-0000.json').read_text())['candidates'])} 组，每组 {args.seeds} 个种子（2 人局）；从 `{args.base}` 调起；对手是 `{args.opponent}`，每 {round(1 / args.random_share) if args.random_share else '—'} 个种子有 1 个是随机电脑
- 最后取 CMA-ES 的中心点，写在 `weights.json`

## 在没用过的种子上和 {args.opponent} 比（种子 {CHECK_FROM} 起）

| 人数 | 种子 | 结论 |
|---|---|---|
{line(2)}
{line(4)}

**{'换' if switch else '不换'}**（规则：2 人局"更强"，并且 4 人局不是"更弱"，才换）。

## 每样东西乘了几倍

{(out / 'factors.md').read_text()}
## 每一代

| {' | '.join(rows[0])} |
|{'---|' * len(rows[0])}
""" + "\n".join(f"| {' | '.join(r)} |" for r in rows[1:]) + "\n"
    (out / "report.md").write_text(text)
    print(f"\n报告：{out / 'report.md'}")
    print(f"结论：2 人局{v2}，4 人局{v4} → {'换' if switch else '不换'}")


def main() -> None:
    p = argparse.ArgumentParser(description="调权重（M9-7）")
    p.add_argument("--name", required=True, help="这次叫什么，结果放在 runs/tune/<名字>/")
    p.add_argument("--gens", type=int, default=50, help="跑几代，默认 50")
    p.add_argument("--seeds", type=int, default=16, help="每组每代打几个种子，默认 16（2 人局，每个种子 2 局）")
    p.add_argument("--random-share", type=float, default=0.25, help="对手里随机电脑占多少，默认 0.25")
    p.add_argument("--sigma", type=float, default=0.3, help="一开始在起点附近多大范围里试（θ 的步长），默认 0.3，大约 ±35%%；新加特征的系数放宽到 3 倍")
    p.add_argument("--popsize", type=int, default=0, help="每代几组，默认让 CMA-ES 自己定（33 个数是 14 组）")
    p.add_argument("--base", default=DEFAULTS["base"], help="从哪份权重调起（相对 packages/bot），默认手写的")
    p.add_argument("--opponent", default=DEFAULTS["opponent"], help="对手（登记过的电脑的名字），默认 turnAhead（手写权重的 AI）；最后也和它比")
    p.add_argument("--jobs", type=int, default=0, help="同时开几个进程，默认 CPU 核数 − 2（最多 6）")
    p.add_argument("--check-2p", type=int, default=200, help="最后对比 2 人局打几个种子，默认 200")
    p.add_argument("--check-4p", type=int, default=60, help="最后对比 4 人局打几个种子，默认 60")
    args = p.parse_args()

    out = BOT / "runs" / "tune" / args.name
    load_config(out, args)
    if sys.platform == "darwin":
        # Mac 上跑的时候不让电脑睡着（跑完自己失效）
        subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
    tune(out, args)
    report(out, args, check(out, args))


if __name__ == "__main__":
    main()
