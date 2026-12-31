// 评估的第二段：每轮都会再来的（长期）。每一样都是"每轮的量 × 还剩几次 × 权重"。
import {
    LAST_ROUND, bonusTileDef, bonusTilesOf, competencyDef, competencyHasSpecial, competencyPassVp, factionOf,
    incomeOf, innovationDef, innovationPassVp, palaceIncomeLevels, palacePassVp, palaceTileDef, palaceTilesOf, scienceBonusOf,
    type GameState, type Seat,
} from "@aoi/engine/aoi";
import { valueOf } from "./values.js";
import type { PhaseWeights } from "./weights.js";

/** 科学奖励只到第 5 轮：第 6 轮结束就是终局 */
const LAST_SCIENCE_BONUS_ROUND = LAST_ROUND - 1;

export interface LongTermParts {
    income: number;
    special: number;
    passVp: number;
    scienceBonus: number;
    incomeLevel: number;
}

/** 还有几次收入：开局时 6 次（第 1～6 轮），第 r 轮里还有 6 − r 次 */
export function incomesLeft(state: GameState): number {
    return state.round === 0 ? LAST_ROUND : Math.max(0, LAST_ROUND - state.round);
}

/** seat 每轮能用一次的特殊行动有哪些（来源的写法和 specialsUsed 一样）。回合奖励板块上的不算：下一轮要换板块 */
export function roundSpecialSources(state: GameState, seat: Seat): string[] {
    const p = state.players[seat];
    const out: string[] = [];
    if (factionOf(state, seat).special !== undefined) out.push("faction");
    for (const palace of palaceTilesOf(p)) {
        if (palaceTileDef(palace, state.options).special !== undefined) out.push(`palace:${palace}`);
    }
    for (const c of p.competencies) if (competencyHasSpecial(c)) out.push(`competency:${c}`);
    for (const i of p.innovations) if (innovationDef(i, state.options).special !== undefined) out.push(`innovation:${i}`);
    return out;
}

export function longTermParts(state: GameState, seat: Seat, w: PhaseWeights): LongTermParts {
    const p = state.players[seat];
    const v = w.values;
    const round = Math.max(1, state.round);
    const incomes = incomesLeft(state);
    // 这一轮还没过、没 pass 的话，这一轮的特殊行动、pass 分还能拿一次
    const thisRound = state.round >= 1 && !p.passed ? 1 : 0;
    const future = LAST_ROUND - round;

    // 收入：回合奖励板块那一份只算下一轮一次（下一轮要换板块；博物学家两块板都算）
    const all = incomeOf(p, state.options, state.bridges, state.hexes);
    const bonus = bonusTilesOf(p).reduce((sum, t) => sum + valueOf(bonusTileDef(t, state.options).income, v), 0);
    const income = (valueOf(all, v) - bonus) * incomes + (incomes > 0 ? bonus : 0);

    const used = new Set(p.specialsUsed);
    const special = roundSpecialSources(state, seat)
        .reduce((sum, s) => sum + (thisRound === 1 && !used.has(s) ? 1 : 0) + future, 0);

    const passPerRound = competencyPassVp(state, seat) + palacePassVp(state, seat) + innovationPassVp(state, seat);
    const passVp = passPerRound * (thisRound + future);

    // 科学奖励：这一轮的还没发（行动阶段、收入阶段）就从这一轮算起
    const from = state.round === 0 ? 1 : state.phase === "actions" || state.phase === "income" ? state.round : state.round + 1;
    let scienceBonus = 0;
    for (let r = from; r <= LAST_SCIENCE_BONUS_ROUND; r++) {
        if (state.board.roundScores[r - 1] === undefined) continue;
        const { gain, spades } = scienceBonusOf(state, seat, r);
        scienceBonus += valueOf(gain, v) + spades * v.spades;
    }

    const levelsPerRound = p.competencies.reduce((sum, c) => sum + (competencyDef(c)?.incomeLevels ?? 0), 0)
        + palaceIncomeLevels(p, state.options);
    const incomeLevel = levelsPerRound * incomes;

    return {
        income: income * w.income,
        special: special * w.special,
        passVp: passVp * w.passVp,
        scienceBonus: scienceBonus * w.scienceBonus,
        incomeLevel: incomeLevel * w.incomeLevel,
    };
}
