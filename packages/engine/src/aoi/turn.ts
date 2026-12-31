// 回合：行动前的通用检查。一轮的流程（开始一轮、自动推进）在 round.ts。
import { CONTRACT_VERSION, type GameEvent, type GameState, type RuleError, type Seat } from "./types.js";

/** 执行一条指令或一个决策的结果：新状态，加上这一步发生了什么（给前端写日志、做动画） */
export interface Applied {
    state: GameState;
    events: GameEvent[];
}

/** 自由行动（结束回合、解锁、隔河组城、派系自由行动等）之前的检查：行动阶段、轮到你、没有待处理的决策 */
export function checkFreeAction(state: GameState, seat: Seat): RuleError | null {
    if (state.phase === "ended") return "game-over";
    if (state.phase !== "actions" || state.turn === null) return "wrong-phase";
    if (state.turn.seat !== seat) return "not-your-turn";
    if (state.pending.length > 0) return "decision-pending";
    return null;
}

/**
 * 自由资源转换与牺牲魔力之前的检查：
 * 自己回合的行动阶段里，即使正在处理自己的待决策（如拿能力板块/爬轨转魔后需要爆魔换工具金币来用免费铲子建工坊、放中立建筑等），
 * 也可以随时牺牲魔力与转换资源（吸能决策期间除外）。
 */
export function checkFreeConversion(state: GameState, seat: Seat): RuleError | null {
    if (state.phase === "ended") return "game-over";
    if (state.phase !== "actions" || state.turn === null) return "wrong-phase";
    if (state.turn.seat !== seat) return "not-your-turn";
    if (state.pending.length > 0) {
        if ((state.contractVersion ?? CONTRACT_VERSION) < 87) return "decision-pending";
        const first = state.pending[0];
        if (first.seat !== seat || first.kind === "leech") return "decision-pending";
    }
    return null;
}

/** 主行动之前的检查：自由行动的检查，再加上"这回合还没做过主行动" */
export function checkMainAction(state: GameState, seat: Seat): RuleError | null {
    const error = checkFreeAction(state, seat);
    if (error !== null) return error;
    if (state.turn!.mainActionDone || state.turn!.shipMoveActive === true) return "main-action-done";
    return null;
}