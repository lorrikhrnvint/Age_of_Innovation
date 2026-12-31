// 主行动"放附楼"：能力板块"附楼"给 2 个中立附楼，每次用一个主行动放一个。
//  - 放在自己的一座建筑上（中立建筑也行），一座建筑最多一个附楼；升级以后附楼还在
//  - 附楼让这座建筑的能量值 +1，组成城市时这座建筑算 2 座（M1-2 的 structurePower / structureCount）
//  - 放附楼不算建造：邻居不吸能，回合计分板块不加分；终局区域计分也不算附楼
import { isHexLocked } from "./extension.js";
import { checkMainAction, type Applied } from "./turn.js";
import type { GameState, HexId, RuleError, Seat } from "./types.js";

export function validatePlaceAnnex(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (state.players[seat].annexes === 0) return "insufficient-resources"; // 手上没有附楼
    const s = state.hexes[hex]?.structure;
    if (s === undefined || s === null || s.owner !== seat || s.outpost === true) return "no-own-building";
    if (s.annex) return "limit-reached"; // 已经有附楼了
    if (isHexLocked(state, hex)) return "hex-occupied"; // 领域封锁（如无量空处）禁止放附楼
    return null;
}

/** 放附楼。调用前先用 validatePlaceAnnex 检查 */
export function applyPlaceAnnex(state: GameState, seat: Seat, hex: HexId): Applied {
    const h = state.hexes[hex];
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure!, annex: true } } },
            players: state.players.map((p) => (p.seat === seat ? { ...p, annexes: p.annexes - 1 } : p)),
            turn: { ...state.turn!, mainActionDone: true },
        },
        events: [{ type: "annexPlaced", seat, hex }],
    };
}