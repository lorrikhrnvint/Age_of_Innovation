// 给局面打分（评估函数，evaluation function）：对 seat 来说这个局面值几分。
// 三段加起来，再减去别人的：
//  1. 已经到手的（短期）：现在结束能拿几分（引擎的 finalScores）
//  2. 每轮都会再来的（长期）：longTerm.ts
//  3. 潜力：potential.ts
//  4. 和别人比：减去"别人现在结束能拿的分"的平均数 × relative
import { finalScores, type GameState, type Seat } from "@aoi/engine/aoi";
import { longTermParts, type LongTermParts } from "./longTerm.js";
import { potentialParts, type PotentialParts } from "./potential.js";
import { phaseWeights, type Weights } from "./weights.js";

export interface Evaluation {
    total: number;
    now: number;
    longTerm: LongTermParts;
    potential: PotentialParts;
    /** 别人现在结束能拿的分的平均数 × relative（已经从 total 里减掉了） */
    relative: number;
}

const sum = (o: object) => Object.values(o).reduce((a: number, b: number) => a + b, 0);

const scoresNowCache = new WeakMap<GameState, number[]>();

/** 现在结束的话每人几分。打完了用终局分（按不可变 GameState 引用缓存，避免同一回合终点在估值/特征/策略头中重复算 3 次 finalScores） */
export function scoresNow(state: GameState): number[] {
    const hit = scoresNowCache.get(state);
    if (hit !== undefined) return hit;
    const scores = state.phase === "ended" && state.finalScores !== null ? state.finalScores : finalScores(state);
    const out = state.players.map((p) => scores.find((s) => s.seat === p.seat)?.total ?? p.vp);
    scoresNowCache.set(state, out);
    return out;
}

export function evaluate(state: GameState, seat: Seat, weights: Weights): Evaluation {
    const w = phaseWeights(weights, state.round);
    const scores = scoresNow(state);
    const now = scores[seat];
    const others = scores.filter((_, s) => s !== seat);
    const relative = others.length === 0 ? 0 : (others.reduce((a, b) => a + b, 0) / others.length) * w.relative;
    if (state.phase === "ended") {
        const zero = { income: 0, special: 0, passVp: 0, scienceBonus: 0, incomeLevel: 0 };
        return { total: now - relative, now, longTerm: zero, potential: { holdings: 0, buildings: 0, tracks: 0, science: 0, keys: 0, city: 0, rounds: 0, thisRound: 0, area: 0, expansion: 0 }, relative };
    }
    const longTerm = longTermParts(state, seat, w);
    const potential = potentialParts(state, seat, w);
    return { total: now + sum(longTerm) + sum(potential) - relative, now, longTerm, potential, relative };
}
