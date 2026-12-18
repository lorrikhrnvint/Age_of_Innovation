// 和"某位玩家在地图上能够到哪里"有关的小工具。规则本身都在 map.ts 里，这里只是把 GameState 接上去。
import { FREE_TRACKS_SAILING } from "./constants.js";
import { COMPETENCIES } from "./content/competencies.js";
import { MAPS } from "./content/maps.js";
import { modified } from "./extension.js";
import { hexesInReach, parseMap } from "./map.js";
import type { GameState, HexId, MapGeometry, PlayerState, Seat } from "./types.js";

/** 解析好的地图。每张地图只解析一次：getLegalMoves 一次要检查上百条指令，每条都重新解析太慢 */
const geometries = new Map<string, MapGeometry>();

/** 这局用的地图（解析好的） */
export function geometryOf(state: GameState): MapGeometry {
    const id = state.options.mapId;
    if (!geometries.has(id)) geometries.set(id, parseMap(MAPS[id]));
    return geometries.get(id)!;
}

/** 某位玩家所有建筑所在的格子（中立建筑也算，它们也属于这位玩家） */
export function structuresOf(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((id) => state.hexes[id].structure?.owner === seat);
}

/** 某位玩家放在版图上的时间旅行板块所在的格子（过去与未来扩展） */
export function chronoHexesOf(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((id) => state.hexes[id].chrono === seat);
}

/**
 * 可达范围从哪些格子算起：自己的建筑，再加上自己的时间旅行板块（过去与未来扩展）。
 * 改造并建造、免费铲子、中立建筑、飞行、挖隧道、建桥、放时间旅行板块都从这些格子算
 */
export function reachOrigins(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((id) => {
        const h = state.hexes[id];
        return h.structure?.owner === seat || h.chrono === seat;
    });
}

/** 航行轨按几级算：开了"无视航行轨 / 改造轨"的电脑按 3 级，别人就是自己的航行等级 */
export function sailingLevel(p: PlayerState): number {
    return p.free?.tracks === true ? Math.max(p.sailing, FREE_TRACKS_SAILING) : p.sailing;
}

/**
 * 航行值：航行等级（sailingLevel），加上能力板块"航运"（过去与未来扩展）一直有的 +1，
 * 再加上派系一直有的 +N（玩家身上的 sailingBonus，僧侣 pyc；别的派系没有这一项，加的是 0）。终局区域计分也用这个
 */
export function sailingValue(p: PlayerState): number {
    const base = sailingLevel(p) + p.competencies.reduce((sum, c) => sum + (COMPETENCIES[c].sailingBonus ?? 0), 0) + (p.sailingBonus ?? 0);
    return modified("sailingValue", p, base, { player: p }); // 登记的派系（M7-1）可以改
}

/**
 * 航行范围：航行值，加上回合奖励板块"河边工坊"的 +1。
 * 这一轮已经 pass 的人不加：pass 时手上的板块已经换成下一轮的了（原来那块也还回去了），下一轮才生效，
 * 轮末学科奖励的铲子用不上它。passed 在下一轮开始时（nextRound）清掉，从收入阶段起就加上了
 */
export function reachRange(p: PlayerState): number {
    return sailingValue(p) + (p.bonusTile === "riverWorkshop" && !p.passed ? 1 : 0);
}

/** 这一格在不在这位玩家的可达范围内。自己的时间旅行板块所在的格子一定算（在上面建造不用再看够不够得着） */
export function isInReach(state: GameState, seat: Seat, hex: HexId, extra = 0): boolean {
    if (state.hexes[hex]?.chrono === seat) return true;
    const ownBridges = state.bridges.filter((b) => b.owner === seat);
    const reach = hexesInReach(geometryOf(state), reachOrigins(state, seat), reachRange(state.players[seat]) + extra, ownBridges);
    return reach.includes(hex);
}