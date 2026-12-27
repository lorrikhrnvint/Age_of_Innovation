// 拆城与重建扩展（自制，编号 27~35）里需要玩家自己挑的两个决策：
//  - 时间旅行标记（35 时间旅行）：特殊行动拿 1 个标记，放到一格空的陆地格上；
//    以后在这格建工坊（含白色工坊）时得 1 金币 + 1 本任选颜色的书，标记拿走。建别的建筑不给
//  - 领一张城市板块的分数和资源（34 城市建设）：挑自己已经拿到的一张，只领分数和资源
//    （不拿钥匙，也不触发任何关于建立城市的计分项）
// 别的 7 块（前哨、水路运输、科学交流、灯塔、迁都、经贸合作、三线建设）只用 innovation.ts 里既有的机制
import { CITY_TILES } from "./content/cityTiles.js";
import { gainResources } from "./resources.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import type { CityTileId, Decision, GameState, HexId, RuleError, Seat } from "./types.js";

// ---------- 时间旅行标记 ----------

/** 这格能不能放标记：是陆地格、没有建筑、没有时间旅行板块、没有别人的标记（自己的标记也不叠） */
function markError(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move"; // 不存在，或者是河流
    if (h.structure !== null) return "hex-occupied";
    if (h.chrono !== undefined) return "hex-occupied";
    if (h.travel !== undefined) return "hex-occupied";
    return null;
}

/** seat 现在能放时间旅行标记的所有格子（不要求在可达范围内，规则上就是"放到一格地形上"） */
export function travelMarkOptions(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((hex) => markError(state, seat, hex) === null).sort();
}

/** 拿到一个时间旅行标记：排一个放标记的决策 */
export function travelMarkDecision(id: string, seat: Seat): Decision {
    return { id, seat, kind: "travelMark" };
}

export function validateTravelMark(state: GameState, seat: Seat, hex: HexId | null): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "travelMark") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (hex === null) return travelMarkOptions(state, seat).length === 0 ? null : "invalid-choice"; // 有能放的格子就不能跳过
    return markError(state, seat, hex);
}

/** 放下时间旅行标记（hex 为 null：跳过）。调用前先用 validateTravelMark 检查 */
export function applyTravelMark(state: GameState, seat: Seat, hex: HexId | null): Applied {
    const pending = state.pending.slice(1);
    if (hex === null) return { state: { ...state, pending }, events: [] };
    return {
        state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], travel: seat } }, pending },
        events: [{ type: "travelMarkPlaced", seat, hex }],
    };
}

/**
 * 一步指令执行完以后：放着时间旅行标记、现在建了工坊（含白色工坊）的格子——标记拿走，得 1 金币、1 本任选颜色的书。
 * 和 resolveChronos 一样统一在 applyMove 里做，这样不管用哪种方式建的都不会漏。
 * 建别的建筑不给奖励（标记留在原地，以后在这格再建工坊也轮不到，因为一格只有一座建筑）
 */
export function resolveTravelMarks(before: GameState, after: GameState): Applied {
    let hexes = after.hexes;
    let players = after.players;
    const pending: Decision[] = [];
    const events: Applied["events"] = [];
    for (const [hex, h] of Object.entries(before.hexes)) {
        if (h.travel === undefined) continue;
        const now = hexes[hex];
        const structures = structuresOn(now);
        const workshop = structures.find((s) => s.type === "workshop" && s.owner === h.travel);
        if (workshop === undefined) continue;
        const { travel: _mark, ...rest } = now;
        hexes = { ...hexes, [hex]: rest };
        const seat = h.travel;
        const gained = gainResources(players[seat], { coins: 1, books: { gray: 1 } });
        players = players.map((p) => (p.seat === seat ? gained.player : p));
        if (gained.bookChoices > 0) {
            pending.push({ id: `travel-${hex}-${after.version}`, seat, kind: "bookColor", count: gained.bookChoices });
        }
        events.push({ type: "travelMarkResolved", seat, hex });
        events.push({ type: "resources", seat, delta: { coins: 1, books: { gray: 1 } }, reason: "timeTravel" });
    }
    if (events.length === 0) return { state: after, events };
    return { state: { ...after, hexes, players, pending: [...pending, ...after.pending] }, events };
}

// ---------- 领一张城市板块的分数和资源（34 城市建设） ----------

export function validateCityTileCopy(state: GameState, seat: Seat, tile: CityTileId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "cityTileCopy") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile)) return "invalid-choice";
    return null;
}

/**
 * 领一张自己城市板块上的分数和资源：只给 CITY_TILES 里写的 gain（分数 + 资源 + 书），
 * 不拿钥匙、不加迁都的 2 分、也不触发任何建城相关的计分和组城（同一张片可以反复领，片本身不动）
 */
export function applyCityTileCopy(state: GameState, seat: Seat, tile: CityTileId): Applied {
    const def = CITY_TILES[tile];
    const d = state.pending[0];
    // 拆城扩 19（书行动）：领「牌面分数 -2」以后的分数（不能成负数），资源照牌面给；
    // 34 城市建设（创新板块）没有这一项，照原分数给
    const minus = d?.kind === "cityTileCopy" ? d.minus ?? 0 : 0;
    const gain = minus > 0 ? { ...def.gain, vp: Math.max(0, (def.gain.vp ?? 0) - minus) } : def.gain;
    const { player, bookChoices } = gainResources(state.players[seat], gain);
    const pending: Decision[] = state.pending.slice(1);
    if (bookChoices > 0) pending.unshift({ id: `${state.pending[0].id}-books`, seat, kind: "bookColor", count: bookChoices });
    return {
        state: { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)), pending },
        events: [{ type: "resources", seat, delta: gain, reason: "cityBuild" }],
    };
}
