// 看完整个回合的 AI 电脑（M9-6）：
//  - 每个候选（能直接做的主行动，和配上转换才能做的主行动）都往下走到这个回合结束，再打分（turn.ts）
//  - 资源差一点的主行动，配一套最省的转换补上（convertPlan.ts）；挑中了就先走第一步转换，下一次再接着想
//  - 不再用 onePly 那条"不轻易 pass"的规则：看完整个回合以后，加不加它打出来一样（加回去对不加，2 人局 40 个种子 +0.5，没定论）
//  - 最后一轮要 pass 之前，能让剩余资源多算分的转换都做掉（比如把碗 II 的能量爆进碗 III）
// 每一次 pick 都从头想（不记上一次的计划）：房间里每次给的都是新复制的公开局面，记下的计划对不上；
// 而且接着想时，已经做掉的转换在两边都扣了，同一个计划的分不变，会接着走下去
import { LAST_ROUND, pickRandomMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { evaluate } from "../evaluate/evaluate.js";
import type { Weights } from "../evaluate/weights.js";
import type { Player } from "../player.js";
import type { SetupPicker } from "../setup/bpPick.js";
import { convertPlans } from "./convertPlan.js";
import { pickBest, type Scored } from "./onePly.js";
import { FREE, tryApply, turnValue } from "./turn.js";

/** 一个候选：先走 first（可能是转换的第一步），整个计划走完的分是 value */
export interface TurnScored extends Scored {
    /** 主行动（转换计划的话，move 是第一步转换，action 是后面的主行动） */
    action: Move;
    /** 要先转换 */
    converts: boolean;
}

/** 每个候选走到回合结束的分 */
export function scoreTurn(state: GameState, seat: Seat, moves: readonly Move[], weights: Weights): TurnScored[] {
    const out: TurnScored[] = [];
    const candidates = moves.filter((m) => !FREE.includes(m.t));
    for (const move of candidates.length > 0 ? candidates : moves) {
        const value = turnValue(state, seat, move, weights);
        if (value !== null) out.push({ move, value, action: move, converts: false });
    }
    // 自己做主行动之前（不是回应决定的时候）才看"配上转换才能做"的
    if (state.pending.length === 0 && state.turn?.seat === seat && !state.turn.mainActionDone) {
        for (const { plan, ready } of convertPlans(state, seat, moves)) {
            const value = turnValue(ready, seat, plan.action, weights);
            if (value !== null) out.push({ move: plan.steps[0], value, action: plan.action, converts: true });
        }
    }
    return out;
}

/** 在打完分的候选里挑：最高分 TIE 以内的随机挑一条 */
export function pickBestTurn(scored: readonly TurnScored[], random: () => number): TurnScored {
    const move = pickBest(scored, random);
    return scored.find((s) => s.move === move)!;
}

/**
 * 最后一轮要 pass 了：剩下的资源终局按 5 换 1 分。还有哪一步转换、爆能能让分变高，就先做那一步（每次一步，做完再想）。
 * 返回要做的那一步；没有就返回 null
 */
export function lastRoundCleanup(state: GameState, seat: Seat, moves: readonly Move[], weights: Weights): Move | null {
    if (state.round !== LAST_ROUND) return null;
    const now = evaluate(state, seat, weights).total;
    let best: { move: Move; value: number } | null = null;
    for (const m of moves) {
        if (m.t !== "convert" && m.t !== "sacrificePower") continue;
        const next = tryApply(state, seat, m);
        if (next === null) continue;
        const value = evaluate(next, seat, weights).total;
        if (value > now + 1e-9 && (best === null || value > best.value)) best = { move: m, value };
    }
    return best?.move ?? null;
}

export function turnAheadPlayer(
    name: string,
    description: string,
    weights: Weights,
    setup?: SetupPicker,
    placesOwnSetup = false,
): Player {
    return {
        name,
        description,
        ...(placesOwnSetup ? { placesOwnSetup: true } : {}),
        pick(state, seat, moves, random) {
            const chosen = setup?.(state, seat, moves, random);
            if (chosen !== null && chosen !== undefined) return chosen;
            if (state.phase === "setup") return pickRandomMove(state, moves, random);
            const scored = scoreTurn(state, seat, moves, weights);
            if (scored.length === 0) return moves[Math.floor(random() * moves.length)];
            const picked = pickBestTurn(scored, random);
            if (picked.action.t === "pass") return lastRoundCleanup(state, seat, moves, weights) ?? picked.move;
            return picked.move;
        },
    };
}
