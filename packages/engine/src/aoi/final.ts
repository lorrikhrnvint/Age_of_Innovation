// 终局计分：第 6 轮所有人 pass 以后算，算完游戏结束。
//  - 区域：自己的建筑里，互相"够得着"的（相邻、过桥、航行范围内隔河；宫殿板块 9 飞得到的也算）连成一片，最大那片有几座。
//    过去与未来扩展：自己的时间旅行板块可以当中间的连接点，但不算座数
//    按座数排名，第 1、2、3 名 18、12、6 分，并列的平分（向下取整）
//  - 第 2 终局计分（船扩可选，第二大链）：从 6 张板块里随机抽 1 张，按 18、12、6 分再计一次（0 不参与排名）
//  - 学科：每门学科按等级排名，8、4、2 分，并列的平分；0 级不参加
//  - 资源：金币、工具、书、学者、碗 III 里的能量各算 1 金币，每 5 金币 1 分
// 双人局：中立派系也一起排名（区域按区域计分板块上的数字，学科按它的学科标记），但它自己不得分（twoPlayer.ts）
import { AREA_SCORE_POINTS, COINS_PER_VP, DISCIPLINES, SCIENCE_SCORE_POINTS } from "./constants.js";
import { bridgesFor } from "./bridge.js";
import { canFly } from "./flight.js";
import { factionOf } from "./faction.js";
import { flightFrom, groupHexes, hexDistance, isAdjacent, isEdgeHex, reachFrom, tunnelFrom } from "./map.js";
import { sacrificePower } from "./power.js";
import { chronoPenalty } from "./chrono.js";
import { chronoHexesOf, geometryOf, sailingValue, structuresOf } from "./reach.js";
import { expansionOf } from "./rules.js";
import { rankPoints } from "./scoring.js";
import { ownBuildingCount, ownStructuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import type { FinalScore, GameEvent, GameState, HexId, PlayerState, Seat, SecondFinalScoreId, StructureType } from "./types.js";

/** 大型建筑（大型建筑最大距离：宫殿、大学、船厂，含中立/白色同类型建筑） */
const BIG_DISTANCE_TYPES: readonly StructureType[] = ["palace", "university", "shipyard"];

/**
 * 玩家按区域计分规则（直接相邻、过桥、航行跨河、飞行、挖隧道；时间旅行板块可作连接点）分出的所有连通建筑群。
 * 每个连通分量只保留含自己建筑的格子（去掉纯连接用的时间旅行板块格）。
 */
export function areaComponents(state: GameState, seat: Seat): HexId[][] {
    const geo = geometryOf(state);
    // 外派工坊不作可达起点也不计入终局连片（即使主建筑被收走顶位到 h.structure）
    const buildings = structuresOf(state, seat).filter((id) => state.hexes[id].structure?.outpost !== true);
    if (buildings.length === 0) return [];
    const buildingSet = new Set(buildings);
    // 自己的时间旅行板块可以把两片建筑连起来，但它自己不算一座（过去与未来扩展）
    const own = [...buildings, ...chronoHexesOf(state, seat)];
    const bridges = bridgesFor(state, seat, geo);
    const sailing = sailingValue(state.players[seat]); // 能力板块"航运"的 +1 也算
    const fly = canFly(state.players[seat]);
    const tunnel = factionOf(state, seat).tunnel !== undefined;
    // 每座建筑够得着的格子：可达范围；有飞行能力的，再加上飞得到的；鼹鼠再加上隔一格的
    const reach = new Map(own.map((h) => {
        const near = reachFrom(geo, h, sailing, bridges);
        return [h, new Set([...near, ...(fly ? flightFrom(geo, h) : []), ...(tunnel ? tunnelFrom(geo, h) : [])])];
    }));
    const linked = (a: HexId, b: HexId) => reach.get(a)!.has(b);
    return groupHexes(own, linked)
        .map((group) => group.filter((h) => buildingSet.has(h)))
        .filter((group) => group.length > 0);
}

/**
 * 最大一片建筑有几座。两座建筑"够得着"：一座在另一座的可达范围里（航行等级按玩家现在的航行轨算），
 * 或者有飞行能力（宫殿板块 9）、飞得到（不用付学者），或者是鼹鼠、挖隧道挖得到（隔一格）。一座建筑都没有时是 0
 */
export function largestArea(state: GameState, seat: Seat): number {
    return Math.max(
        0,
        ...areaComponents(state, seat).map((group) => group.reduce((sum, h) => sum + ownBuildingCount(state.hexes[h], seat), 0)),
    );
}

/**
 * 船扩第 2 终局计分板（第二大链）：算出 seat 在这块计分板上的数值。
 * 除「最大聚落建筑数」「最多贸易标记数」外，其余 4 块遵循区域计分规则：仅计算单个直接或间接相连建筑群内的最大值。
 */
export function secondFinalValue(state: GameState, seat: Seat, tile: SecondFinalScoreId): number {
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    switch (tile) {
        case "edge": {
            // 边地建筑数：单个相连建筑群内，位于版图边缘格的建筑总数（一格两座算两座）
            return Math.max(
                0,
                ...areaComponents(state, seat).map((comp) =>
                    comp.reduce((sum, h) => sum + (isEdgeHex(geo, h) ? ownBuildingCount(state.hexes[h], seat) : 0), 0),
                ),
            );
        }
        case "clusters": {
            // 建筑聚落数：单个相连建筑群内，包含多少块直接相连（相邻或过桥）的建筑聚落
            return Math.max(
                0,
                ...areaComponents(state, seat).map((comp) =>
                    groupHexes(comp, (a, b) => isAdjacent(geo, bridges, a, b)).length,
                ),
            );
        }
        case "largestCluster": {
            // 最大聚落建筑数：版图上最大一块直接相连聚落（仅相邻或过桥）内的建筑数量
            const buildings = structuresOf(state, seat);
            if (buildings.length === 0) return 0;
            return Math.max(
                0,
                ...groupHexes(buildings, (a, b) => isAdjacent(geo, bridges, a, b)).map((cluster) =>
                    cluster.reduce((sum, h) => sum + ownBuildingCount(state.hexes[h], seat), 0),
                ),
            );
        }
        case "maxDistance": {
            // 最大距离：同一相连建筑群中，两座建筑之间最短路径格数的最大值
            let best = 0;
            for (const comp of areaComponents(state, seat)) {
                for (let i = 0; i < comp.length; i++) {
                    for (let j = i + 1; j < comp.length; j++) {
                        best = Math.max(best, hexDistance(geo, comp[i], comp[j]));
                    }
                }
            }
            return best;
        }
        case "bigBuildingDistance": {
            // 大型建筑最大距离：同一相连建筑群中，宫殿、大学、船厂之间任意两座的最长最短路径格数
            let best = 0;
            for (const comp of areaComponents(state, seat)) {
                const bigs = comp.filter((h) =>
                    ownStructuresOn(state.hexes[h], seat).some((s) => BIG_DISTANCE_TYPES.includes(s.type)),
                );
                for (let i = 0; i < bigs.length; i++) {
                    for (let j = i + 1; j < bigs.length; j++) {
                        best = Math.max(best, hexDistance(geo, bigs[i], bigs[j]));
                    }
                }
            }
            return best;
        }
        case "tradeMarks": {
            // 最多贸易标记数：版图上自己贸易标记的总数量（无需相连）
            return Object.values(state.hexes).reduce(
                (sum, h) => sum + (h.marks ?? []).filter((m) => m === seat).length,
                0,
            );
        }
    }
}

/** 剩下的资源值多少金币 */
export function resourceValue(p: PlayerState): number {
    const books = DISCIPLINES.reduce((sum, d) => sum + p.books[d], 0);
    return p.coins + p.tools + books + p.scholars + p.power[2];
}

/** 算出每个人的终局分：breakdown 里 game 是游戏中拿到的分，另外几项是终局加的分 */
export function finalScores(state: GameState): FinalScore[] {
    // 双人局把中立派系排在最后面一起比；排完它那一份不要（下面只按玩家的下标取）
    const neutral = state.board.neutral;
    const withNeutral = (values: number[], value: number) => (neutral === null ? values : [...values, value]);
    const area = rankPoints(
        withNeutral(state.players.map((p) => largestArea(state, p.seat)), neutral?.area ?? 0),
        AREA_SCORE_POINTS,
    );
    const secondTile = state.board.secondFinalScore ?? null;
    const secondArea = secondTile === null
        ? null
        : rankPoints(state.players.map((p) => secondFinalValue(state, p.seat, secondTile)), AREA_SCORE_POINTS);
    const science = state.players.map(() => 0);
    for (const d of DISCIPLINES) {
        const points = rankPoints(withNeutral(state.players.map((p) => p.science[d]), neutral?.science[d] ?? 0), SCIENCE_SCORE_POINTS);
        state.players.forEach((_, i) => (science[i] += points[i]));
    }
    return state.players.map((p, i) => {
        const breakdown = {
            game: p.vp,
            area: area[i],
            ...(secondArea !== null ? { secondArea: secondArea[i] } : {}),
            science: science[i],
            // 开了"无视资源"的电脑从来不花钱，剩下的资源不算分
            resources: p.free?.resources === true ? 0 : Math.floor(resourceValue(p) / COINS_PER_VP),
            // 开了过去与未来扩展（或开船扩自动带上扩展）才有这一项：版图上每个还放着自己学者的时间旅行板块扣 5 分
            ...(expansionOf(state) ? { chrono: -chronoPenalty(state, p.seat) } : {}),
        };
        const total = Object.values(breakdown).reduce((sum, v) => sum + v, 0);
        return { seat: p.seat, total, breakdown };
    });
}

/** 终局计分的各项，以及它们在 resources 事件里的 reason */
const FINAL_PARTS = [
    { key: "area", reason: "finalArea" },
    { key: "secondArea", reason: "finalSecondArea" }, // 船扩可选：第 2 终局计分板（第二大链）
    { key: "science", reason: "finalScience" },
    { key: "resources", reason: "finalResources" },
    { key: "chrono", reason: "finalChrono" }, // 过去与未来扩展：时间旅行板块扣分（负数）
] as const;

/** 游戏结束：先把第 6 轮 pass 后通过吸能等进入碗 II 的能量牺牲到碗 III，再加上终局分，阶段变成 ended，记下每个人的终局分 */
export function endGame(state: GameState): Applied {
    const players = state.players.map((p) => {
        const sacrifices = Math.floor(p.power[1] / 2);
        return sacrifices > 0 ? { ...p, power: sacrificePower(p.power, sacrifices)! } : p;
    });
    const scores = finalScores({ ...state, players });
    const events: GameEvent[] = [];
    for (const s of scores) {
        for (const part of FINAL_PARTS) {
            const vp = s.breakdown[part.key] ?? 0;
            if (vp !== 0) events.push({ type: "resources", seat: s.seat, delta: { vp }, reason: part.reason });
        }
    }
    events.push({ type: "phase", round: state.round, phase: "ended" }, { type: "gameEnded", scores });
    return {
        state: {
            ...state,
            phase: "ended",
            players: players.map((p) => ({ ...p, vp: scores[p.seat].total })),
            finalScores: scores,
        },
        events,
    };
}