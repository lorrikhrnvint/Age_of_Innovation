// 调权重（M9-7）时给一组权重打分：拿它和对手打一个种子（2 人局，换座位 2 局），看平均多几分
import { DEFAULT_CONFIG, playSeed } from "../arena/match.js";
import { lineupsFor, seedOutcome } from "../arena/pairing.js";
import { registerPlayer } from "../players.js";
import { turnAheadPlayer } from "../search/turnAhead.js";
import type { Weights } from "../evaluate/weights.js";
import { OFFICIAL_ENHANCED } from "../weights/index.js";
import { weightsFrom } from "./params.js";

/** 调的时候用的对手：登记过的电脑的名字。默认是手写权重的 AI 电脑（turnAhead），每 4 个种子有 1 个是随机电脑（random） */
export type TuneOpponent = string;

/** 一组权重打一个种子的结果 */
export interface TuneGame {
    /** 第几组（这一代里的编号） */
    c: number;
    seed: number;
    opponent: TuneOpponent;
    /** 这组权重比对手平均多几分（换座位的 2 局平均）。出错时是 null */
    margin: number | null;
    ms: number;
}

/** 出错的局按这么多分算（不该出错；真出了就当这组权重很差，CMA-ES 自然会躲开它） */
export const ERROR_MARGIN = -30;

/** 第 g 代用哪些种子、各对谁。每一代都是新种子；对随机电脑的占 randomShare（按 4 个一组均匀插进去），其余对 ai */
export function generationSeeds(g: number, count: number, randomShare: number, ai: string = "turnAhead"): { seed: number; opponent: TuneOpponent }[] {
    const every = randomShare > 0 ? Math.max(1, Math.round(1 / randomShare)) : 0;
    return Array.from({ length: count }, (_, i) => ({
        seed: 100000 + g * 1000 + i + 1,
        opponent: every > 0 && i % every === every - 1 ? "random" : ai,
    }));
}

/** 用 θ 这组权重（乘在 base 上，默认是手写的）打一个种子 */
export function evalSeed(c: number, theta: readonly number[], seed: number, opponent: TuneOpponent, base: Weights = OFFICIAL_ENHANCED): TuneGame {
    const start = Date.now();
    registerPlayer(turnAheadPlayer("tuneCandidate", "调权重时的候选", weightsFrom(theta, base, "候选")));
    const record = playSeed({ ...DEFAULT_CONFIG, a: "tuneCandidate", b: opponent, players: 2, seeds: 1 }, seed);
    const outcome = seedOutcome(seed, lineupsFor(2), record.results);
    return { c, seed, opponent, margin: outcome === null ? null : outcome.margin, ms: Date.now() - start };
}

/** 一组权重这一代的分：各种子的平均差分（出错的按 ERROR_MARGIN 算） */
export function fitnessOf(games: readonly TuneGame[]): number {
    if (games.length === 0) return ERROR_MARGIN;
    return games.reduce((sum, g) => sum + (g.margin ?? ERROR_MARGIN), 0) / games.length;
}
