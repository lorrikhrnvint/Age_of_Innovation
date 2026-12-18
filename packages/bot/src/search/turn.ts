// 回合内前瞻（M9-6）：一个回合常常是好几步连着的（做能量行动 → 选铲哪格 → 建不建 → 结束回合），
// 只看第一步会低估后面的好处。所以每个候选都一直往下走到这个回合结束再打分；途中自己的决定每次挑当场最好的。
// 别人的回合不看（他们的吸能回应也不看：回合结束时局面里排着他们的决定，就在那里打分）
import { applyMove, getLegalMoves, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { evaluate } from "../evaluate/evaluate.js";
import type { Weights } from "../evaluate/weights.js";

/** 不当候选的自由行动：转换、爆能、解锁。它们本身不涨分，只有"缺什么补什么"（convertPlan.ts）会用转换和爆能 */
export const FREE: readonly Move["t"][] = ["convert", "sacrificePower", "unlock"];

/** 一个回合最多往下走几步（防止哪个派系的能力让回合一直走不完） */
export const MAX_TURN_STEPS = 12;

/** 这一步走完，这个回合就结束了。pass 不算：pass 以后还要"结束回合"（一轮最后一个 pass 的人，结束回合时才算这一轮的收尾） */
export function endsTurn(move: Move): boolean {
    return move.t === "endTurn";
}

/** 局面里接下来还轮不轮到 seat 自己决定（排着的决定是自己的，或者没有排着的、轮到自己） */
export function myMove(state: GameState, seat: Seat): boolean {
    if (state.phase !== "actions") return false;
    if (state.pending.length > 0) return state.pending[0].seat === seat;
    return state.turn?.seat === seat;
}

/** 走一步；引擎抛错（公开局面上走不了，不应该发生）返回 null */
export function tryApply(state: GameState, seat: Seat, move: Move): GameState | null {
    try {
        return applyMove(state, seat, move).state;
    } catch {
        return null;
    }
}

/**
 * 从 state 往下走完这个回合：每一步在自己能走的（自由行动除外）里挑走完以后分最高的。
 * last 是刚走的那一步：它已经结束回合了就不往下走。
 * 返回走完的局面（回合结束、轮到别人、或者走够了 MAX_TURN_STEPS 步）
 */
export function finishTurn(state: GameState, seat: Seat, last: Move, weights: Weights): GameState {
    let s = state;
    let move = last;
    for (let step = 0; step < MAX_TURN_STEPS && !endsTurn(move) && myMove(s, seat); step++) {
        let best: { state: GameState; move: Move; value: number } | null = null;
        for (const m of getLegalMoves(s, seat)) {
            if (FREE.includes(m.t)) continue;
            const next = tryApply(s, seat, m);
            if (next === null) continue;
            const value = evaluate(next, seat, weights).total;
            if (best === null || value > best.value) best = { state: next, move: m, value };
        }
        if (best === null) break;
        s = best.state;
        move = best.move;
    }
    return s;
}

/** 走 move 这一步，再走完这个回合，给走完的局面打分。走不了返回 null */
export function turnValue(state: GameState, seat: Seat, move: Move, weights: Weights): number | null {
    const next = tryApply(state, seat, move);
    if (next === null) return null;
    return evaluate(finishTurn(next, seat, move, weights), seat, weights).total;
}
