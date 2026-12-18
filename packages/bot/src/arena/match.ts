// 两种电脑对打：配置、打一个种子、写报告。只有计算，不碰文件和进程（那些在 scripts/match.ts），所以能写普通测试。
import type { SetupMode, SetupOptions } from "@aoi/engine/aoi";
import { playerByName } from "../players.js";
import { lineupsFor, seedOutcome, type SeedOutcome } from "./pairing.js";
import { playGame, type GameResult } from "./playGame.js";
import { seedsNeeded, summarize, type Summary } from "./verdict.js";

export type SetupKind = "sets" | "draft" | "draftAll";

export interface MatchConfig {
    /** 两种电脑的名字（players.ts 里登记的） */
    a: string;
    b: string;
    players: number;
    setup: SetupKind;
    enhanced: boolean;
    expansion: boolean;
    mapId: string;
    /** 种子从几号开始、一共几个 */
    from: number;
    seeds: number;
    /**
     * false（默认）：开局阶段只看种子，两边一样，比的是"怎么走"。
     * true（M9-4）：选组合、轮抽由各自的电脑选（初始工坊还是随机放），比的是"开局怎么选"
     */
    ownSetup: boolean;
}

/** 主配置：强化包开、扩展关、固定组合开局 */
export const DEFAULT_CONFIG: Omit<MatchConfig, "a" | "b" | "players"> = {
    setup: "sets", enhanced: true, expansion: false, mapId: "aoi-base", from: 1, seeds: 100, ownSetup: false,
};

export const SETUP_NAMES: Record<SetupKind, string> = { sets: "固定组合", draft: "轮抽", draftAll: "全摆轮抽" };

export function setupModeOf(kind: SetupKind): SetupMode {
    if (kind === "sets") return { kind: "sets" };
    return kind === "draft" ? { kind: "draft", order: "snake" } : { kind: "draft", order: "snake", all: true };
}

export function optionsOf(config: MatchConfig): SetupOptions {
    return {
        playerCount: config.players, mapId: config.mapId, setupMode: setupModeOf(config.setup),
        ...(config.enhanced ? { enhanced: true } : {}),
        ...(config.expansion ? { expansion: true } : {}),
    };
}

/** 一个种子打完的几局 */
export interface SeedRecord {
    seed: number;
    results: GameResult[];
    /** 这个种子的几局一共用了几毫秒 */
    ms: number;
}

/** 打一个种子：按配对把几局都打完 */
export function playSeed(config: MatchConfig, seed: number): SeedRecord {
    const start = Date.now();
    const a = playerByName(config.a);
    const b = playerByName(config.b);
    const options = optionsOf(config);
    const results = lineupsFor(config.players).map((sides, game) =>
        playGame({ options, seed, game, lineup: sides.map((s) => (s === "A" ? a : b)), sharedSetup: !config.ownSetup }));
    return { seed, results, ms: Date.now() - start };
}

export interface MatchSummary {
    seeds: number;
    games: number;
    errors: number;
    margin: Summary;
    winShare: Summary;
    soloWin: Summary;
    scoreA: number;
    scoreB: number;
    stepsPerGame: number;
    msPerGame: number;
}

const mean = (xs: readonly number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

export function summarizeMatch(config: MatchConfig, records: readonly SeedRecord[]): { summary: MatchSummary; outcomes: SeedOutcome[]; errors: string[] } {
    const lineups = lineupsFor(config.players);
    const sorted = [...records].sort((x, y) => x.seed - y.seed);
    const outcomes = sorted.map((r) => seedOutcome(r.seed, lineups, r.results)).filter((o): o is SeedOutcome => o !== null);
    const all = sorted.flatMap((r) => r.results);
    const errors = sorted.flatMap((r) => r.results.flatMap((g, i) => (g.error !== undefined ? [`种子 ${r.seed} 第 ${i} 局：${g.error}`] : [])));
    const summary: MatchSummary = {
        seeds: sorted.length,
        games: all.length,
        errors: errors.length,
        margin: summarize(outcomes.map((o) => o.margin), 0),
        winShare: summarize(outcomes.map((o) => o.winShareA), 0.5),
        soloWin: summarize(outcomes.map((o) => o.soloWinA), 1 / config.players),
        scoreA: mean(outcomes.map((o) => o.scoreA)),
        scoreB: mean(outcomes.map((o) => o.scoreB)),
        stepsPerGame: mean(all.map((g) => g.steps)),
        msPerGame: all.length === 0 ? 0 : sorted.reduce((s, r) => s + r.ms, 0) / all.length,
    };
    return { summary, outcomes, errors };
}

const f1 = (x: number) => x.toFixed(1);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => (x >= 0 ? `+${f1(x)}` : f1(x));

/** 写成给人看的报告（Markdown） */
export function reportOf(config: MatchConfig, records: readonly SeedRecord[]): string {
    const { summary: s, errors } = summarizeMatch(config, records);
    const per = lineupsFor(config.players).length;
    const lines: string[] = [];
    lines.push(`# 对打报告：${config.a}（A）对 ${config.b}（B）`, "");
    lines.push("| 项 | 值 |", "|---|---|");
    lines.push(`| 人数 | ${config.players} |`);
    lines.push(`| 开局方式 | ${SETUP_NAMES[config.setup]} |`);
    lines.push(`| 强化包 / 扩展 | ${config.enhanced ? "开" : "关"} / ${config.expansion ? "开" : "关"} |`);
    lines.push(`| 开局阶段 | ${config.ownSetup ? "选组合、轮抽各自选（初始工坊随机放）" : "只看种子，两边一样"} |`);
    lines.push(`| 种子 | ${config.from} ～ ${config.from + config.seeds - 1}，跑完 ${s.seeds} 个 |`);
    lines.push(`| 局数 | ${s.games}（每个种子 ${per} 局，换座位） |`);
    lines.push(`| 出错的局 | ${s.errors} |`, "");

    lines.push("## 结论（按分差）", "");
    const m = s.margin;
    lines.push(`**${m.verdict}**：A 比 B 平均 ${signed(m.mean)} 分，95% 的区间是 ${signed(m.low)} ～ ${signed(m.high)}。`);
    if (m.n < 30) lines.push("", `种子只有 ${m.n} 个，少于 30 个不下结论。`);
    lines.push("");

    lines.push("## 明细", "");
    lines.push("| 指标 | 结果 | 一样强时 | 看出差别了吗 |", "|---|---|---|---|");
    lines.push(`| A 的平均分 / B 的平均分 | ${f1(s.scoreA)} / ${f1(s.scoreB)} | 一样 | |`);
    lines.push(`| A 比 B 多几分 | ${signed(m.mean)}（${signed(m.low)} ～ ${signed(m.high)}） | 0 | ${m.verdict} |`);
    const w = s.winShare;
    lines.push(`| A 占第一名的份额 | ${pct(w.mean)}（${pct(w.low)} ～ ${pct(w.high)}） | 50% | ${w.verdict} |`);
    if (config.players > 2) {
        const o = s.soloWin;
        lines.push(`| A 一个对 ${config.players - 1} 个 B 时拿第一 | ${pct(o.mean)}（${pct(o.low)} ～ ${pct(o.high)}） | ${pct(1 / config.players)} | ${o.verdict} |`);
    }
    lines.push(`| 每局步数 | ${Math.round(s.stepsPerGame)} | | |`);
    lines.push(`| 每局用时（单核） | ${(s.msPerGame / 1000).toFixed(2)} 秒 | | |`, "");

    lines.push("## 局数够不够", "");
    lines.push(`每个种子的分差，标准差是 ${f1(m.sd)} 分。想有 80% 的把握分辨出下面这么大的差别，要这么多种子：`, "");
    lines.push("| 差别 | 种子 | 局数 |", "|---|---|---|");
    for (const d of [2, 3, 5, 10]) {
        const n = m.sd > 0 ? seedsNeeded(m.sd, d) : 0;
        lines.push(`| ${d} 分 | ${n} | ${n * per} |`);
    }
    lines.push("");

    if (errors.length > 0) {
        lines.push("## 出错的局", "");
        for (const e of errors.slice(0, 20)) lines.push(`- ${e}`);
        if (errors.length > 20) lines.push(`- ……一共 ${errors.length} 局`);
        lines.push("");
    }
    return lines.join("\n");
}
