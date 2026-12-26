// 建桥：桥跨过一条河，把两个陆地格连起来。连起来的两格算相邻（可达范围、吸能、组成城市都算）。
// 能量行动"建桥"和回合奖励板块"免费建桥"都先排一个"建桥"决策，玩家在这里选桥架在哪，也可以放弃。
// 没有地方能架、桥都建完了，也能做这两个行动（能量照样花掉），只是只能放弃建桥。
// 鼹鼠另外有主行动"付 1 工具建桥"（toolBridge），这种桥可以跨过陆地格（M3-5）。
import { factionOf } from "./faction.js";
import { bridgeSpots } from "./map.js";
import { geometryOf, reachOrigins } from "./reach.js";
import { payResources } from "./resources.js";
import { checkMainAction, type Applied } from "./turn.js";
import type { GameState, HexId, RuleError, Seat } from "./types.js";

/** 两格之间已经有桥了吗（不管是谁的桥） */
function hasBridge(state: GameState, a: HexId, b: HexId): boolean {
    return state.bridges.some((br) => (br.a === a && br.b === b) || (br.a === b && br.b === a));
}

/**
 * 这位玩家现在能建的所有桥：至少一头是自己的建筑（或者自己的时间旅行板块），地形上能架桥，那里还没有桥。
 * overLand 为真时（鼹鼠付工具建的桥、船扩的"4 能量建桥"公共行动）可以跨过陆地格
 */
export function bridgeOptions(state: GameState, seat: Seat, overLand = false): { a: HexId; b: HexId }[] {
    const geo = geometryOf(state);
    const own = reachOrigins(state, seat); // 自己的建筑和时间旅行板块
    const result: { a: HexId; b: HexId }[] = [];
    for (const a of own) {
        for (const b of bridgeSpots(geo, a, overLand)) {
            if (own.includes(b) && b < a) continue; // 两头都是自己的建筑，同一座桥只算一次
            if (!hasBridge(state, a, b)) result.push({ a, b });
        }
    }
    return result;
}

// ---------- 决策：把桥架在 a 和 b 之间 ----------

export function validateBridge(state: GameState, seat: Seat, a: HexId, b: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "bridge") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const geo = geometryOf(state);
    if (geo.byId[a] === undefined || geo.byId[b] === undefined) return "bad-move";
    if (geo.byId[a].river || geo.byId[b].river) return "bad-move"; // 桥的两头都要是陆地
    if (!bridgeSpots(geo, a, d.overLand === true).includes(b)) return "invalid-choice";
    if (hasBridge(state, a, b)) return "invalid-choice";
    const own = reachOrigins(state, seat); // 自己的建筑和时间旅行板块
    if (!own.includes(a) && !own.includes(b)) return "no-own-building";
    if (d.neutral !== true && state.players[seat].bridges === 0) return "limit-reached"; // 白桥不占名额
    return null;
}

/** 建桥，决策移出队列。调用前先用 validateBridge 检查 */
export function applyBridge(state: GameState, seat: Seat, a: HexId, b: HexId): Applied {
    const d = state.pending[0];
    if (d.kind === "bridge" && d.neutral === true) {
        // 白桥（创新板块"老桥"）：不从手上的 3 座桥里拿
        return {
            state: { ...state, bridges: [...state.bridges, { owner: seat, a, b, neutral: true }], pending: state.pending.slice(1) },
            events: [{ type: "bridgeBuilt", seat, a, b }],
        };
    }
    return {
        state: {
            ...state,
            bridges: [...state.bridges, { owner: seat, a, b }],
            players: state.players.map((p) => (p.seat === seat ? { ...p, bridges: p.bridges - 1 } : p)),
            pending: state.pending.slice(1),
        },
        events: [{ type: "bridgeBuilt", seat, a, b }],
    };
}
// ---------- 主行动：鼹鼠付 1 工具建桥 ----------

/** 鼹鼠付工具建桥：主行动；桥可以跨过陆地格，别的条件和普通的桥一样 */
export function validateToolBridge(state: GameState, seat: Seat, a: HexId, b: HexId): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (factionOf(state, seat).toolBridge !== true) return "bad-move";
    const geo = geometryOf(state);
    if (geo.byId[a] === undefined || geo.byId[b] === undefined) return "bad-move";
    if (geo.byId[a].river || geo.byId[b].river) return "bad-move";
    if (!bridgeSpots(geo, a, true).includes(b)) return "invalid-choice";
    if (hasBridge(state, a, b)) return "invalid-choice";
    const own = reachOrigins(state, seat); // 自己的建筑和时间旅行板块
    if (!own.includes(a) && !own.includes(b)) return "no-own-building";
    const p = state.players[seat];
    if (p.bridges === 0) return "limit-reached";
    if (payResources(p, { tools: 1 }) === null) return "insufficient-resources";
    return null;
}

/** 付 1 工具建桥。调用前先用 validateToolBridge 检查 */
export function applyToolBridge(state: GameState, seat: Seat, a: HexId, b: HexId): Applied {
    return {
        state: {
            ...state,
            bridges: [...state.bridges, { owner: seat, a, b }],
            players: state.players.map((p) => (p.seat === seat ? { ...payResources(p, { tools: 1 })!, bridges: p.bridges - 1 } : p)),
            turn: { ...state.turn!, mainActionDone: true },
        },
        events: [
            { type: "bridgeBuilt", seat, a, b },
            { type: "resources", seat, delta: { tools: -1 }, reason: "toolBridge" },
        ],
    };
}
