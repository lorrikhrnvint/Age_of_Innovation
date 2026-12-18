// 评估的三项新特征（M9-7 第二次调权重前加的）：
//  1. 这一轮还剩的回合计分：这一轮还没 pass，剩下几个回合还能做几次被计分的行动 × 每次的分
//  2. 最大一片有几座：终局区域计分按名次给分，名次没变时多连一座看不出好处；这一项让它每多连一座都有分
//  3. 接下来建工坊要花多少改造：够得着的空格里离家园地形最近的几格，改造要几个工具。
//     推改造轨（每铲的工具变少）、推航行轨（够得着更多、更近的格子）都会让它变小，所以它们的好处按实际省下的算，不再只是一级几分
import {
    FINAL_ROUND_SCORES, LAST_ROUND, ROUND_SCORE_TILES, largestArea, reachSet, terrainDistance, toolsPerSpade,
    type GameState, type Seat,
} from "@aoi/engine/aoi";
import { chances, roundNotStarted } from "./roundAhead.js";

/** 看接下来几座工坊 */
export const EXPAND_K = 3;
/** 够得着的空格不够时，缺的每一座按这么多铲算（相当于没地方建，得先推航行轨、建桥才行） */
export const MISSING_SPADES = 4;

/**
 * 这一轮还剩的回合计分（左半边）。这一轮还没 pass，剩下的回合还能做几次被计分的行动 × 每次的分；第 6 轮加上终局回合计分板块。
 * 一轮刚开始时这一轮已经算在"以后几轮"里（futureRoundVp），这里不再算。
 * 这一步做了被计分的行动，分马上到手（在"已经到手的"里），这里的机会少一次，两边不会算重：权重小于 1 时，做了还是比留着好
 */
export function thisRoundVp(state: GameState, seat: Seat): number {
    if (state.phase !== "actions" || roundNotStarted(state)) return 0;
    if (state.players[seat].passed) return 0;
    const id = state.board.roundScores[state.round - 1];
    if (id === undefined) return 0;
    const tile = ROUND_SCORE_TILES[id];
    let vp = tile.vp * chances(state, seat, tile.action);
    if (state.round === LAST_ROUND) {
        const final = FINAL_ROUND_SCORES[state.board.finalRoundScore];
        if (final !== undefined) vp += final.vp * chances(state, seat, final.action);
    }
    return vp;
}

/** 最大一片有几座（和终局区域计分一样算：航行范围内够得着的也算连着，飞行、隧道也算） */
export function areaSize(state: GameState, seat: Seat): number {
    return largestArea(state, seat);
}

/**
 * 接下来建 EXPAND_K 座工坊（规划板上剩的不够就按剩的），改造一共要几个工具：
 * 够得着的空陆地格里，离家园地形最近的那几格，铲数加起来 × 每铲几个工具。格子不够的，每座按 MISSING_SPADES 铲算
 */
export function expansionCost(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    const k = Math.min(EXPAND_K, p.buildingsLeft.workshop);
    if (k <= 0) return 0;
    const spades: number[] = [];
    for (const hex of reachSet(state, seat)) {
        const h = state.hexes[hex];
        if (h === undefined || h.structure !== null) continue;
        if (h.chrono !== undefined && h.chrono !== seat) continue; // 别人的时间旅行板块：建不了
        spades.push(terrainDistance(h.terrain, p.homeTerrain));
    }
    spades.sort((a, b) => a - b);
    let total = 0;
    for (let i = 0; i < k; i++) total += spades[i] ?? MISSING_SPADES;
    return total * toolsPerSpade(p);
}
