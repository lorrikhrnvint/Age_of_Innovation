// 看 1 步的 AI 电脑：每一条能走的指令都试走一下，给走完的局面打分，挑分最高的。
// 自由行动（转换、爆能、解锁）不当候选：它们本身不涨分，M9-6 再做"缺什么补什么"。
// 开局选东西（选组合、轮抽、建宫殿时选宫殿板块）交给 setup（M9-4，按 BP 数据选）；没给 setup 的话开局阶段随机挑
import { applyMove, pickRandomMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { evaluate } from "../evaluate/evaluate.js";
import type { Weights } from "../evaluate/weights.js";
import type { Player } from "../player.js";
import type { SetupPicker } from "../setup/bpPick.js";

/** 不当候选的自由行动 */
const FREE: readonly Move["t"][] = ["convert", "sacrificePower", "unlock"];

/** 分差在这么多分以内的几条算一样好，在里面随机挑一条，免得每局都一样 */
export const TIE = 0.05;

export interface Scored {
    move: Move;
    value: number;
}

/** 每一条候选试走一下、打分。走不了的（applyMove 抛错，不应该发生）跳过 */
export function scoreMoves(state: GameState, seat: Seat, moves: readonly Move[], weights: Weights): Scored[] {
    const candidates = moves.filter((m) => !FREE.includes(m.t));
    const pool = candidates.length > 0 ? candidates : moves;
    const out: Scored[] = [];
    for (const move of pool) {
        try {
            const next = applyMove(state, seat, move).state;
            out.push({ move, value: evaluate(next, seat, weights).total });
        } catch {
            // 公开局面上试走出了错（比如要用到随机数状态）：不当候选
        }
    }
    return out;
}

/** 在打完分的候选里挑：最高分 TIE 以内的随机挑一条 */
export function pickBest(scored: readonly Scored[], random: () => number): Move {
    const best = Math.max(...scored.map((s) => s.value));
    const top = scored.filter((s) => s.value >= best - TIE);
    return top[Math.floor(random() * top.length)].move;
}

/**
 * 不轻易 pass：挑出来的是 pass，但还有主行动走完以后局面比现在好，就做那个主行动。
 * 看 1 步的电脑会觉得"这一轮不建、下一轮再建也一样"，pass 还白拿回合奖励板块，于是资源越攒越多、每轮都早早 pass。
 * 这条规则逼它把这一轮能做的好事做完再 pass
 */
export function avoidEarlyPass(state: GameState, seat: Seat, scored: readonly Scored[], picked: Move, weights: Weights, random: () => number): Move {
    if (picked.t !== "pass") return picked;
    const now = evaluate(state, seat, weights).total;
    const better = scored.filter((s) => s.move.t !== "pass" && s.move.t !== "endTurn" && s.value > now);
    return better.length > 0 ? pickBest(better, random) : picked;
}

export function onePlyPlayer(name: string, description: string, weights: Weights, setup?: SetupPicker): Player {
    return {
        name,
        description,
        pick(state, seat, moves, random) {
            const chosen = setup?.(state, seat, moves, random);
            if (chosen !== null && chosen !== undefined) return chosen;
            // 开局阶段别的事（没有 BP 数据时的选组合、轮抽，开局时放的建筑……）：随机挑
            if (state.phase === "setup") return pickRandomMove(state, moves, random);
            const scored = scoreMoves(state, seat, moves, weights);
            if (scored.length === 0) return moves[Math.floor(random() * moves.length)];
            return avoidEarlyPass(state, seat, scored, pickBest(scored, random), weights, random);
        },
    };
}
