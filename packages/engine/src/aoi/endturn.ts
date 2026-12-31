// 结束回合：本回合每一次建造、升级向邻居发起一次吸能，然后轮到下一个人。
import { leechDecisions } from "./leech.js";
import { settleShips } from "./ships.js";
import { checkFreeAction, type Applied } from "./turn.js";
import type { GameEvent, GameState, HexId, RuleError, Seat } from "./types.js";

/** 行动顺序里，seat 之后下一个还没 pass 的人；所有人都 pass 了返回 null */
export function nextSeat(state: GameState, seat: Seat): Seat | null {
    const order = state.turnOrder;
    const start = order.indexOf(seat);
    for (let i = 1; i <= order.length; i++) {
        const s = order[(start + i) % order.length];
        if (!state.players[s].passed) return s;
    }
    return null;
}

export function validateEndTurn(state: GameState, seat: Seat): RuleError | null {
    const error = checkFreeAction(state, seat);
    if (error !== null) return error;
    if (!state.turn!.mainActionDone) return "main-action-missing";
    return null;
}

/** 结束回合。调用前先用 validateEndTurn 检查 */
export function applyEndTurn(state: GameState, seat: Seat): Applied {
    // 船扩：还有人没点"结束船只移动"就把回合结束掉的话，先替他把停在别人建筑上的船换成贸易标记
    const settled = settleShips(state, seat);
    const events: GameEvent[] = [...settled.events];
    let next = settled.state;
    // builtHexes 里一格出现几次，就是这一回合在这一格建造 / 升级了几次（比如先建工坊、组城后免费升成行会）：每次各发起一次吸能
    // 谁和这一格相邻，按那一次建造 / 升级时的桥算（turn.builtBridges 记着当时有几座）：同一回合后来才建的桥不算
    const { builtHexes, builtBridges, builtBridgeSnapshots } = state.turn!;
    const times = new Map<HexId, number>();
    for (const [i, hex] of builtHexes.entries()) {
        const nth = times.get(hex) ?? 0;
        times.set(hex, nth + 1);
        const snap = builtBridgeSnapshots?.[i];
        const then = builtBridges?.[i];
        const bridges = snap ?? (then === undefined ? next.bridges : next.bridges.slice(0, then));
        const result = leechDecisions(next, seat, hex, nth, bridges);
        next = result.state;
        events.push(...result.events);
    }
    const after = nextSeat(next, seat);
    if (after === null) return { state: { ...next, turn: null }, events }; // 所有人都 pass 了
    events.push({ type: "turn", seat: after });
    return { state: { ...next, turn: { seat: after, mainActionDone: false, builtHexes: [] } }, events };
}