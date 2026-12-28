"""多维评测台统计聚合与 Markdown / JSON / JSONL 报告生成器。

覆盖维度：
  1. 全局与分桌型 (1A+3B / 3A+1B) 胜率、均分、同桌零和净胜分 (Paired Seed 95% CI) 及终局五项分源拆解；
  2. 全 18 派系维度（12 基础 + 6《过去与未来》扩展）：登场数、选取率、平均轮抽顺位、双方均分、同桌零和净胜分与胜率；
  3. 全 20 宫殿维度（1~17 基础 + 18~20 扩展）：登场数、宫殿建成率 %、平均建成轮次 (R1~R6)、建成/未建均分对比与同桌净胜分；
  4. 初始行动顺位 (1st~4th)、7 种家园地形维度，以及《过去与未来》解锁标记/时间旅行标记/抢先 Pass/跨轮次 MCTS 深度遥测。
"""
from __future__ import annotations

import json
import math
import os
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


FACTION_META: List[Tuple[int, str, str, bool]] = [
    (0, "blessed", "受祝者 (Blessed)", False),
    (1, "felines", "猫人 (Felines)", False),
    (2, "goblins", "哥布林 (Goblins)", False),
    (3, "illusionists", "幻术师 (Illusionists)", False),
    (4, "inventors", "发明家 (Inventors)", False),
    (5, "lizards", "蜥蜴人 (Lizards)", False),
    (6, "moles", "鼹鼠人 (Moles)", False),
    (7, "monks", "僧侣 (Monks)", False),
    (8, "navigators", "航海家 (Navigators)", False),
    (9, "omar", "奥马尔 (Omar)", False),
    (10, "philosophers", "哲学家 (Philosophers)", False),
    (11, "psychics", "灵能者 (Psychics)", False),
    (12, "aristocrats", "贵族 (Aristocrats)", True),
    (13, "mechas", "机甲人 (Mechas)", True),
    (14, "urbaneers", "都市规划师 (Urbaneers)", True),
    (15, "riverguards", "护河者 (Riverguards)", True),
    (16, "libellas", "蜻蜓人 (Libellas)", True),
    (17, "futurists", "未来人 (Futurists)", True),
]

PALACE_META: List[Tuple[int, str, bool]] = [
    (1, "#01 (+5魔/特动+2工具)", False),
    (2, "#02 (特动2免费铲)", False),
    (3, "#03 (+2魔/特动降学校+3分1工)", False),
    (4, "#04 (+2魔/特动免费升行会)", False),
    (5, "#05 (+4魔/建成送能力板)", False),
    (6, "#06 (+2魔1书/特动升2级)", False),
    (7, "#07 (+4魔/Pass每学校+3分)", False),
    (8, "#08 (+2金2魔1工/6能量组城)", False),
    (9, "#09 (+1学者/飞行跨格+5分)", False),
    (10, "#10 (+6金/建成+12魔2书)", False),
    (11, "#11 (+1工/建成送城市板块)", False),
    (12, "#12 (+8魔/建工坊+2分)", False),
    (13, "#13 (特动+3金1书/建行会+3分)", False),
    (14, "#14 (+6魔/建成2航行+隔河组城)", False),
    (15, "#15 (+6魔/建成2铲+2桥+2书)", False),
    (16, "#16 (+2魔1书/建成任意放行会)", False),
    (17, "#17 (+2魔/建成+10分[常驻])", False),
    (18, "#18 (+4魔1学者/每升1级+1分)", True),
    (19, "#19 (+2魔1书/Pass每城板+3分)", True),
    (20, "#20 (+4魔4金/建成+1学者4级)", True),
]

TERRAIN_META: List[Tuple[int, str]] = [
    (0, "沙漠 (Desert)"),
    (1, "平原 (Plains)"),
    (2, "沼泽 (Swamp)"),
    (3, "湖泊 (Lake)"),
    (4, "森林 (Forest)"),
    (5, "山脉 (Mountain)"),
    (6, "荒原 (Wasteland)"),
]


def _mean_ci95(vals: np.ndarray) -> Tuple[float, float]:
    n = int(vals.size)
    if n == 0:
        return 0.0, 0.0
    m = float(np.mean(vals))
    if n <= 1:
        return m, 0.0
    sd = float(np.std(vals, ddof=1))
    return m, 1.96 * sd / math.sqrt(float(n))


def _safe_mean(arr: np.ndarray) -> float:
    return float(np.mean(arr)) if arr.size > 0 else 0.0


def aggregate_arena_records(
    records: np.ndarray,
    candidate_name: str = "NN-Exp",
    baseline_name: str = "NN-Base",
    suite_label: str = "expansion",
) -> Dict[str, Any]:
    """将 C++ SeatRecord 数组聚合为完整多维结构化指标字典。"""
    if len(records) == 0 or len(records) % 4 != 0:
        raise ValueError(f"Expected non-empty multiple of 4 SeatRecords, got {len(records)}")

    n_seats = len(records)
    n_games = n_seats // 4
    games_2d = records.reshape(n_games, 4)

    # 计算每局 4 人桌均分与每个座位的同桌零和相对净分 (VP_seat - TableMean)
    table_means = np.mean(games_2d["total_vp"].astype(np.float64), axis=1, keepdims=True)
    seat_rel_margin = (games_2d["total_vp"].astype(np.float64) - table_means).reshape(-1)

    # 每局 Candidate 对 Baseline 的直接差值 (mean(VP_A) - mean(VP_B))
    game_margins = np.zeros(n_games, dtype=np.float64)
    game_seeds = games_2d[:, 0]["seed_idx"]
    game_types = games_2d[:, 0]["table_type"]
    for g in range(n_games):
        row = games_2d[g]
        c_m = row["is_candidate"] == 1
        b_m = ~c_m
        if np.any(c_m) and np.any(b_m):
            game_margins[g] = float(np.mean(row["total_vp"][c_m])) - float(np.mean(row["total_vp"][b_m]))

    # 按 seed 聚合配对均值（每 seed 8 局换座严格对称消除地图/发牌方差）
    unique_seeds = np.unique(game_seeds)
    seed_margins = np.array([np.mean(game_margins[game_seeds == s]) for s in unique_seeds], dtype=np.float64)
    paired_margin, paired_ci95 = _mean_ci95(seed_margins if len(unique_seeds) > 1 else game_margins)

    m_1a3b, ci_1a3b = _mean_ci95(game_margins[game_types == 1])
    m_3a1b, ci_3a1b = _mean_ci95(game_margins[game_types == 3])

    cand_mask = records["is_candidate"] == 1
    base_mask = ~cand_mask
    cand_recs = records[cand_mask]
    base_recs = records[base_mask]

    def side_overview(sub: np.ndarray, rel_sub: np.ndarray) -> Dict[str, Any]:
        pal_built = sub[sub["palace_built"] == 1]
        return {
            "seats": int(len(sub)),
            "win_share_pct": 100.0 * _safe_mean(sub["rank_share_x12"].astype(np.float64) / 12.0),
            "sole_or_tied_1st_pct": 100.0 * _safe_mean((sub["rank_share_x12"] > 0).astype(np.float64)),
            "mean_total_vp": _safe_mean(sub["total_vp"].astype(np.float64)),
            "table_rel_margin": _safe_mean(rel_sub),
            "breakdown": {
                "game_vp": _safe_mean(sub["game_vp"].astype(np.float64)),
                "area_vp": _safe_mean(sub["area_vp"].astype(np.float64)),
                "science_vp": _safe_mean(sub["science_vp"].astype(np.float64)),
                "resource_vp": _safe_mean(sub["resource_vp"].astype(np.float64)),
                "chrono_vp": _safe_mean(sub["chrono_vp"].astype(np.float64)),
            },
            "economy": {
                "largest_area_size": _safe_mean(sub["largest_area_size"].astype(np.float64)),
                "science_sum": _safe_mean(sub["science_sum"].astype(np.float64)),
                "cities": _safe_mean(sub["num_cities"].astype(np.float64)),
                "innovations": _safe_mean(sub["num_innovations"].astype(np.float64)),
                "competencies": _safe_mean(sub["num_competencies"].astype(np.float64)),
                "bridges": _safe_mean(sub["num_bridges"].astype(np.float64)),
                "palace_build_rate_pct": 100.0 * _safe_mean(sub["palace_built"].astype(np.float64)),
                "palace_avg_build_round": _safe_mean(pal_built["palace_build_round"].astype(np.float64)),
            },
            "expansion_telemetry": {
                "unlocks_gained": _safe_mean(sub["unlocks_gained"].astype(np.float64)),
                "unlocks_used": _safe_mean(sub["unlocks_used"].astype(np.float64)),
                "chronos_placed": _safe_mean(sub["chronos_placed"].astype(np.float64)),
                "chronos_unresolved": _safe_mean(sub["chronos_unresolved"].astype(np.float64)),
                "chrono_penalty_rate_pct": 100.0 * _safe_mean((sub["chronos_unresolved"] > 0).astype(np.float64)),
                "first_pass_rounds": _safe_mean(sub["first_pass_rounds"].astype(np.float64)),
                "mean_max_round_span": _safe_mean(sub["max_search_round_span"].astype(np.float64)),
                "max_round_span": int(np.max(sub["max_search_round_span"])) if len(sub) > 0 else 0,
            },
        }

    # ---------------- 维度 2：全 18 派系表 ----------------
    factions_table: List[Dict[str, Any]] = []
    for fid, f_code, f_label, is_exp_fac in FACTION_META:
        f_mask = records["faction"] == fid
        f_cand = f_mask & cand_mask
        f_base = f_mask & base_mask
        n_tot = int(np.sum(f_mask))
        n_ca = int(np.sum(f_cand))
        n_ba = int(np.sum(f_base))

        ca_vp = _safe_mean(records["total_vp"][f_cand].astype(np.float64))
        ba_vp = _safe_mean(records["total_vp"][f_base].astype(np.float64))
        ca_rel, ca_rel_ci = _mean_ci95(seat_rel_margin[f_cand])
        ba_rel, _ = _mean_ci95(seat_rel_margin[f_base])

        factions_table.append(
            {
                "faction_id": fid,
                "code": f_code,
                "label": f_label,
                "is_expansion": is_exp_fac,
                "total_picks": n_tot,
                "cand_picks": n_ca,
                "base_picks": n_ba,
                "cand_pick_rate_pct": 100.0 * n_ca / max(1, len(cand_recs)),
                "avg_draft_turn": _safe_mean(records["draft_pick_fac"][f_mask].astype(np.float64)),
                "cand_mean_vp": ca_vp,
                "base_mean_vp": ba_vp,
                "cross_side_vp_diff": (ca_vp - ba_vp) if (n_ca > 0 and n_ba > 0) else 0.0,
                "cand_table_margin": ca_rel,
                "cand_table_margin_ci95": ca_rel_ci,
                "base_table_margin": ba_rel,
                "net_zero_sum_edge": (ca_rel - ba_rel) if (n_ca > 0 and n_ba > 0) else ca_rel,
                "cand_win_share_pct": 100.0 * _safe_mean(records["rank_share_x12"][f_cand].astype(np.float64) / 12.0),
                "base_win_share_pct": 100.0 * _safe_mean(records["rank_share_x12"][f_base].astype(np.float64) / 12.0),
            }
        )

    # ---------------- 维度 3：全 20 宫殿表 ----------------
    palaces_table: List[Dict[str, Any]] = []
    for pid, p_label, is_exp_pal in PALACE_META:
        p_mask = records["palace_tile"] == pid
        p_cand = p_mask & cand_mask
        p_base = p_mask & base_mask
        n_tot = int(np.sum(p_mask))
        n_ca = int(np.sum(p_cand))
        n_ba = int(np.sum(p_base))

        ca_sub = records[p_cand]
        ba_sub = records[p_base]
        ca_built = ca_sub[ca_sub["palace_built"] == 1]
        ca_unbuilt = ca_sub[ca_sub["palace_built"] == 0]
        ba_built = ba_sub[ba_sub["palace_built"] == 1]

        ca_vp = _safe_mean(ca_sub["total_vp"].astype(np.float64))
        ba_vp = _safe_mean(ba_sub["total_vp"].astype(np.float64))
        ca_rel, _ = _mean_ci95(seat_rel_margin[p_cand])
        ba_rel, _ = _mean_ci95(seat_rel_margin[p_base])

        palaces_table.append(
            {
                "palace_id": pid,
                "label": p_label,
                "is_expansion": is_exp_pal,
                "total_picks": n_tot,
                "cand_picks": n_ca,
                "base_picks": n_ba,
                "avg_draft_turn": _safe_mean(records["draft_pick_pal"][p_mask].astype(np.float64)),
                "cand_build_rate_pct": 100.0 * len(ca_built) / max(1, n_ca) if n_ca > 0 else 0.0,
                "base_build_rate_pct": 100.0 * len(ba_built) / max(1, n_ba) if n_ba > 0 else 0.0,
                "cand_avg_build_round": _safe_mean(ca_built["palace_build_round"].astype(np.float64)),
                "base_avg_build_round": _safe_mean(ba_built["palace_build_round"].astype(np.float64)),
                "cand_built_vp": _safe_mean(ca_built["total_vp"].astype(np.float64)),
                "cand_unbuilt_vp": _safe_mean(ca_unbuilt["total_vp"].astype(np.float64)),
                "cand_mean_vp": ca_vp,
                "base_mean_vp": ba_vp,
                "cand_table_margin": ca_rel,
                "base_table_margin": ba_rel,
                "net_zero_sum_edge": (ca_rel - ba_rel) if (n_ca > 0 and n_ba > 0) else ca_rel,
                "cand_win_share_pct": 100.0 * _safe_mean(ca_sub["rank_share_x12"].astype(np.float64) / 12.0),
            }
        )

    # ---------------- 维度 4：初始顺位 (1st..4th) 与 7 种家园地形 ----------------
    turn_order_table: List[Dict[str, Any]] = []
    for ord_i in range(1, 5):
        o_cand = (records["start_order"] == ord_i) & cand_mask
        o_base = (records["start_order"] == ord_i) & base_mask
        ca_vp = _safe_mean(records["total_vp"][o_cand].astype(np.float64))
        ba_vp = _safe_mean(records["total_vp"][o_base].astype(np.float64))
        turn_order_table.append(
            {
                "start_order": ord_i,
                "cand_seats": int(np.sum(o_cand)),
                "cand_mean_vp": ca_vp,
                "base_mean_vp": ba_vp,
                "vp_diff": ca_vp - ba_vp,
                "cand_table_margin": _safe_mean(seat_rel_margin[o_cand]),
                "cand_win_share_pct": 100.0 * _safe_mean(records["rank_share_x12"][o_cand].astype(np.float64) / 12.0),
                "base_win_share_pct": 100.0 * _safe_mean(records["rank_share_x12"][o_base].astype(np.float64) / 12.0),
            }
        )

    terrain_table: List[Dict[str, Any]] = []
    for tid, t_label in TERRAIN_META:
        t_cand = (records["home_terrain"] == tid) & cand_mask
        t_base = (records["home_terrain"] == tid) & base_mask
        n_ca = int(np.sum(t_cand))
        n_ba = int(np.sum(t_base))
        ca_vp = _safe_mean(records["total_vp"][t_cand].astype(np.float64))
        ba_vp = _safe_mean(records["total_vp"][t_base].astype(np.float64))
        terrain_table.append(
            {
                "terrain_id": tid,
                "label": t_label,
                "cand_picks": n_ca,
                "base_picks": n_ba,
                "cand_mean_vp": ca_vp,
                "base_mean_vp": ba_vp,
                "vp_diff": (ca_vp - ba_vp) if (n_ca > 0 and n_ba > 0) else 0.0,
                "cand_table_margin": _safe_mean(seat_rel_margin[t_cand]),
                "cand_win_share_pct": 100.0 * _safe_mean(records["rank_share_x12"][t_cand].astype(np.float64) / 12.0),
            }
        )

    return {
        "suite": suite_label,
        "candidate_name": candidate_name,
        "baseline_name": baseline_name,
        "num_seeds": int(len(unique_seeds)),
        "num_games": int(n_games),
        "paired_margin_vp": paired_margin,
        "paired_margin_ci95": paired_ci95,
        "margin_1a_vs_3b": m_1a3b,
        "margin_1a_vs_3b_ci95": ci_1a3b,
        "margin_3a_vs_1b": m_3a1b,
        "margin_3a_vs_1b_ci95": ci_3a1b,
        "candidate": side_overview(cand_recs, seat_rel_margin[cand_mask]),
        "baseline": side_overview(base_recs, seat_rel_margin[base_mask]),
        "factions": factions_table,
        "palaces": palaces_table,
        "turn_orders": turn_order_table,
        "terrains": terrain_table,
    }


def _fmt_num(v: float, digits: int = 2, signed: bool = False) -> str:
    fmt = f"{{:{'+' if signed else ''}.{digits}f}}"
    return fmt.format(v)


def render_suite_markdown(summary: Dict[str, Any]) -> str:
    """将单套评测聚合结果渲染为详尽的多维 Markdown 报告。"""
    cand_name = summary["candidate_name"]
    base_name = summary["baseline_name"]
    ca = summary["candidate"]
    ba = summary["baseline"]
    ca_bd = ca["breakdown"]
    ba_bd = ba["breakdown"]
    ca_ec = ca["economy"]
    ba_ec = ba["economy"]
    ca_ex = ca["expansion_telemetry"]
    ba_ex = ba["expansion_telemetry"]

    suite_cn = "《过去与未来》扩展 4 人标准轮抽局" if summary["suite"] == "expansion" else "纯基础防遗忘 4 人标准轮抽局"
    lines: List[str] = []
    lines.append(f"## {suite_cn}（`{cand_name}` vs `{base_name}`）")
    lines.append("")
    lines.append(
        f"- **对局规模**：`{summary['num_seeds']}` 组对称种子 × 8 局换座（4 局 `1A+3B` + 4 局 `3A+1B`）= **`{summary['num_games']}` 局**（共 `{summary['num_games'] * 4}` 座位样本）"
    )
    lines.append(
        f"- **同桌配对零和净胜分 (`{cand_name} - {base_name}`)**：**`{summary['paired_margin_vp']:+.2f} ± {summary['paired_margin_ci95']:.2f} VP`** (95% CI)"
    )
    lines.append(
        f"  - `1 {cand_name} + 3 {base_name}` 桌型净胜分：`{summary['margin_1a_vs_3b']:+.2f} ± {summary['margin_1a_vs_3b_ci95']:.2f} VP`"
    )
    lines.append(
        f"  - `3 {cand_name} + 1 {base_name}` 桌型净胜分：`{summary['margin_3a_vs_1b']:+.2f} ± {summary['margin_3a_vs_1b_ci95']:.2f} VP`"
    )
    lines.append("")

    # 1. 全局均分与五项分源拆解
    lines.append("### 1. 全局胜率、均分与终局五项分源拆解")
    lines.append("")
    lines.append(f"| 指标维度 | `{cand_name}` | `{base_name}` | 差值 (`Δ`) |")
    lines.append("| :--- | :---: | :---: | :---: |")
    lines.append(
        f"| **胜率份额 (Win Share %, 4p 基准 25.0%)** | **{ca['win_share_pct']:.2f}%** | {ba['win_share_pct']:.2f}% | `{ca['win_share_pct'] - ba['win_share_pct']:+.2f}%` |"
    )
    lines.append(
        f"| **终局总均分 (Total Mean VP)** | **{ca['mean_total_vp']:.2f}** | {ba['mean_total_vp']:.2f} | **`{ca['mean_total_vp'] - ba['mean_total_vp']:+.2f}`** |"
    )
    lines.append(
        f"| 局中即时分 (In-Game VP) | {ca_bd['game_vp']:.2f} | {ba_bd['game_vp']:.2f} | `{ca_bd['game_vp'] - ba_bd['game_vp']:+.2f}` |"
    )
    lines.append(
        f"| 版图区域分 (Area VP / 最大连通建筑数) | {ca_bd['area_vp']:.2f} ({ca_ec['largest_area_size']:.2f}栋) | {ba_bd['area_vp']:.2f} ({ba_ec['largest_area_size']:.2f}栋) | `{ca_bd['area_vp'] - ba_bd['area_vp']:+.2f}` |"
    )
    lines.append(
        f"| 学科排行分 (Science VP / 四轨总等级) | {ca_bd['science_vp']:.2f} ({ca_ec['science_sum']:.1f}级) | {ba_bd['science_vp']:.2f} ({ba_ec['science_sum']:.1f}级) | `{ca_bd['science_vp'] - ba_bd['science_vp']:+.2f}` |"
    )
    lines.append(
        f"| 终局余钱折算分 (Resources VP) | {ca_bd['resource_vp']:.2f} | {ba_bd['resource_vp']:.2f} | `{ca_bd['resource_vp'] - ba_bd['resource_vp']:+.2f}` |"
    )
    lines.append(
        f"| 时间旅行未消罚分 (Chrono Penalty VP) | {ca_bd['chrono_vp']:.2f} | {ba_bd['chrono_vp']:.2f} | `{ca_bd['chrono_vp'] - ba_bd['chrono_vp']:+.2f}` |"
    )
    lines.append(
        f"| 宫殿建成率 % / 平均建成轮次 | {ca_ec['palace_build_rate_pct']:.1f}% (R{ca_ec['palace_avg_build_round']:.2f}) | {ba_ec['palace_build_rate_pct']:.1f}% (R{ba_ec['palace_avg_build_round']:.2f}) | `{ca_ec['palace_build_rate_pct'] - ba_ec['palace_build_rate_pct']:+.1f}%` |"
    )
    lines.append(
        f"| 城市数 / 创新板数 / 能力板数 / 桥梁数 | {ca_ec['cities']:.2f} / {ca_ec['innovations']:.2f} / {ca_ec['competencies']:.2f} / {ca_ec['bridges']:.2f} | {ba_ec['cities']:.2f} / {ba_ec['innovations']:.2f} / {ba_ec['competencies']:.2f} / {ba_ec['bridges']:.2f} | `{ca_ec['cities'] - ba_ec['cities']:+.2f} 城` |"
    )
    lines.append("")

    # 2. 全 18 派系维度
    lines.append("### 2. 全 18 派系维度表现（基础 12 + 过去与未来扩展 6）")
    lines.append("")
    lines.append(
        f"| 派系 | 归属 | `{cand_name}` 场次 | `{base_name}` 场次 | 平均轮抽手数 | `{cand_name}` 均分 | `{base_name}` 均分 | 同派系分差 | 同桌零和优势 (`ΔRel`) | `{cand_name}` 胜率 |"
    )
    lines.append("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |")
    for f in summary["factions"]:
        if summary["suite"] == "base" and f["is_expansion"] and f["total_picks"] == 0:
            continue
        tag = "扩展" if f["is_expansion"] else "基础"
        ca_v = f"{f['cand_mean_vp']:.1f}" if f["cand_picks"] > 0 else "-"
        ba_v = f"{f['base_mean_vp']:.1f}" if f["base_picks"] > 0 else "-"
        diff_s = f"`{f['cross_side_vp_diff']:+.1f}`" if (f["cand_picks"] > 0 and f["base_picks"] > 0) else "-"
        edge_s = (
            f"`{f['net_zero_sum_edge']:+.2f}`"
            if (f["cand_picks"] > 0 or f["base_picks"] > 0)
            else "-"
        )
        win_s = f"{f['cand_win_share_pct']:.1f}%" if f["cand_picks"] > 0 else "-"
        drf_s = f"{f['avg_draft_turn']:.1f}" if f["total_picks"] > 0 else "-"
        lines.append(
            f"| {f['label']} | {tag} | {f['cand_picks']} | {f['base_picks']} | {drf_s} | {ca_v} | {ba_v} | {diff_s} | {edge_s} | {win_s} |"
        )
    lines.append("")

    # 3. 全 20 宫殿维度
    lines.append("### 3. 全 20 宫殿维度表现（建成率 %、平均建成轮次、建成/未建均分与净胜分）")
    lines.append("")
    lines.append(
        f"| 宫殿板块 | 归属 | `{cand_name}` 场次 | 轮抽手数 | `{cand_name}` 建成率 (轮次) | `{base_name}` 建成率 (轮次) | `{cand_name}` 建成/未建均分 | `{cand_name}` 总均分 | `{base_name}` 总均分 | 同桌零和优势 |"
    )
    lines.append("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |")
    for p in summary["palaces"]:
        if summary["suite"] == "base" and p["is_expansion"] and p["total_picks"] == 0:
            continue
        tag = "扩展" if p["is_expansion"] else "基础"
        drf_s = f"{p['avg_draft_turn']:.1f}" if p["total_picks"] > 0 else "-"
        ca_b_str = (
            f"{p['cand_build_rate_pct']:.0f}% (R{p['cand_avg_build_round']:.1f})"
            if p["cand_picks"] > 0 and p["cand_build_rate_pct"] > 0
            else (f"0% (-)" if p["cand_picks"] > 0 else "-")
        )
        ba_b_str = (
            f"{p['base_build_rate_pct']:.0f}% (R{p['base_avg_build_round']:.1f})"
            if p["base_picks"] > 0 and p["base_build_rate_pct"] > 0
            else (f"0% (-)" if p["base_picks"] > 0 else "-")
        )
        bu_str = "-"
        if p["cand_picks"] > 0:
            b_vp = f"{p['cand_built_vp']:.1f}" if p["cand_build_rate_pct"] > 0 else "-"
            u_vp = f"{p['cand_unbuilt_vp']:.1f}" if p["cand_build_rate_pct"] < 100.0 else "-"
            bu_str = f"{b_vp} / {u_vp}"
        ca_v = f"{p['cand_mean_vp']:.1f}" if p["cand_picks"] > 0 else "-"
        ba_v = f"{p['base_mean_vp']:.1f}" if p["base_picks"] > 0 else "-"
        edge_s = f"`{p['net_zero_sum_edge']:+.2f}`" if (p["cand_picks"] > 0 or p["base_picks"] > 0) else "-"
        lines.append(
            f"| {p['label']} | {tag} | {p['cand_picks']} | {drf_s} | {ca_b_str} | {ba_b_str} | {bu_str} | {ca_v} | {ba_v} | {edge_s} |"
        )
    lines.append("")

    # 4. 顺位、地形与扩展机制遥测
    lines.append("### 4. 初始顺位、家园地形与《过去与未来》长程规划遥测")
    lines.append("")
    lines.append(f"| 初始顺位 | `{cand_name}` 场次 | `{cand_name}` 均分 | `{base_name}` 均分 | 分差 (`Δ`) | `{cand_name}` 胜率 | `{base_name}` 胜率 |")
    lines.append("| :---: | :---: | :---: | :---: | :---: | :---: | :---: |")
    for o in summary["turn_orders"]:
        lines.append(
            f"| 第 {o['start_order']} 顺位 | {o['cand_seats']} | {o['cand_mean_vp']:.2f} | {o['base_mean_vp']:.2f} | `{o['vp_diff']:+.2f}` | {o['cand_win_share_pct']:.1f}% | {o['base_win_share_pct']:.1f}% |"
        )
    lines.append("")

    lines.append(f"| 家园地形 | `{cand_name}` 场次 | `{base_name}` 场次 | `{cand_name}` 均分 | `{base_name}` 均分 | 分差 (`Δ`) | `{cand_name}` 胜率 |")
    lines.append("| :--- | :---: | :---: | :---: | :---: | :---: | :---: |")
    for t in summary["terrains"]:
        lines.append(
            f"| {t['label']} | {t['cand_picks']} | {t['base_picks']} | {t['cand_mean_vp']:.1f} | {t['base_mean_vp']:.1f} | `{t['vp_diff']:+.1f}` | {t['cand_win_share_pct']:.1f}% |"
        )
    lines.append("")

    lines.append(f"| 扩展专属机制与跨轮次规划指标 | `{cand_name}` | `{base_name}` |")
    lines.append("| :--- | :---: | :---: |")
    lines.append(f"| 局均获得解锁标记 (Unlocks Gained) | {ca_ex['unlocks_gained']:.2f} | {ba_ex['unlocks_gained']:.2f} |")
    lines.append(f"| **局均使用解锁标记 (Unlocks Used via `unlockPlans`)** | **{ca_ex['unlocks_used']:.2f}** | {ba_ex['unlocks_used']:.2f} |")
    lines.append(f"| 局均放置时间旅行标记 (Chronos Placed) | {ca_ex['chronos_placed']:.2f} | {ba_ex['chronos_placed']:.2f} |")
    lines.append(
        f"| 终局未消除标记数 / 触发 -5VP 罚分率 | {ca_ex['chronos_unresolved']:.2f} ({ca_ex['chrono_penalty_rate_pct']:.1f}%) | {ba_ex['chronos_unresolved']:.2f} ({ba_ex['chrono_penalty_rate_pct']:.1f}%) |"
    )
    lines.append(f"| R1~R5 抢到下轮一顺位次数 (First-Pass Tempo) | {ca_ex['first_pass_rounds']:.2f} | {ba_ex['first_pass_rounds']:.2f} |")
    lines.append(
        f"| 跨轮次搜索展望跨度 (Mean / Max Round Span) | {ca_ex['mean_max_round_span']:.2f} / +{ca_ex['max_round_span']} 轮 | {ba_ex['mean_max_round_span']:.2f} / +{ba_ex['max_round_span']} 轮 |"
    )
    lines.append("")
    return "\n".join(lines)


def write_arena_artifacts(
    out_dir: str,
    summaries: List[Dict[str, Any]],
    records_by_suite: Dict[str, np.ndarray],
    elapsed_sec: float,
) -> Dict[str, str]:
    """将评测报告落盘为 report.md、summary.json 与 records.jsonl。"""
    os.makedirs(out_dir, exist_ok=True)
    md_path = os.path.join(out_dir, "report.md")
    json_path = os.path.join(out_dir, "summary.json")
    jsonl_path = os.path.join(out_dir, "records.jsonl")

    total_games = sum(int(s["num_games"]) for s in summaries)
    gps = total_games / max(1e-6, elapsed_sec)

    header = [
        "# 《大创造时代：过去与未来》多维双盲评测台报告",
        "",
        "- **锁定 Benchmark 规则**：4 人局 / 基础主地图 (`aoi-base`) / 逆序蛇形标准轮抽 (`reverseSnake`, `all=false`) / 官方强化包常开 (`enhanced=true`) / 船扩关闭 (`ships=false`) / 民间派系与 DIY 平衡关闭 (`diy=false`)",
        f"- **总对局数与吞吐率**：共 **`{total_games}` 局**，耗时 `{elapsed_sec:.2f}s`（**`{gps:.1f} 局/秒`**）",
        "",
    ]

    # 双门禁综合判定表
    by_suite = {s["suite"]: s for s in summaries}
    if "base" in by_suite or "expansion" in by_suite:
        header.append("## 双门禁综合判定 (Dual-Gate Verdict)")
        header.append("")
        header.append("| 门禁项 | 评测量 | 实测净胜分 (95% CI) | 胜率份额 | 门禁阈值 | 结果 |")
        header.append("| :--- | :---: | :---: | :---: | :---: | :---: |")
        if "base" in by_suite:
            sb = by_suite["base"]
            ok_b = sb["paired_margin_vp"] >= -0.50
            header.append(
                f"| **Gate 1：纯基础防遗忘红线** | {sb['num_games']} 局 | **`{sb['paired_margin_vp']:+.2f} ± {sb['paired_margin_ci95']:.2f} VP`** | {sb['candidate']['win_share_pct']:.1f}% | `>= -0.50 VP` | {'PASS' if ok_b else 'FAIL'} |"
            )
        if "expansion" in by_suite:
            se = by_suite["expansion"]
            ok_e = se["paired_margin_vp"] > 0.0
            header.append(
                f"| **Gate 2：《过去与未来》扩展主战场** | {se['num_games']} 局 | **`{se['paired_margin_vp']:+.2f} ± {se['paired_margin_ci95']:.2f} VP`** | {se['candidate']['win_share_pct']:.1f}% | `> +0.00 VP` | {'PASS' if ok_e else 'HOLD'} |"
            )
        header.append("")

    body = "\n---\n\n".join(render_suite_markdown(s) for s in summaries)
    with open(md_path, "w", encoding="utf-8") as mf:
        mf.write("\n".join(header) + body)

    payload = {
        "total_games": total_games,
        "elapsed_sec": round(elapsed_sec, 3),
        "games_per_sec": round(gps, 2),
        "suites": summaries,
    }
    with open(json_path, "w", encoding="utf-8") as jf:
        json.dump(payload, jf, indent=2, ensure_ascii=False)

    with open(jsonl_path, "w", encoding="utf-8") as rf:
        for suite_name, arr in records_by_suite.items():
            names = arr.dtype.names or ()
            for rec in arr:
                obj = {"suite": suite_name}
                for field in names:
                    if field == "pad_":
                        continue
                    obj[field] = int(rec[field])
                rf.write(json.dumps(obj, ensure_ascii=False) + "\n")

    return {"markdown": md_path, "json": json_path, "jsonl": jsonl_path}
