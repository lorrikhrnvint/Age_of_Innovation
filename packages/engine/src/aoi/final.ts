// 终局计分：第 6 轮所有人 pass 以后算，算完游戏结束。
//  - 区域：自己的建筑里，互相"够得着"的（相邻、过桥、航行范围内隔河；宫殿板块 9 飞得到的也算）连成一片，最大那片有几座。
//    过去与未来扩展：自己的时间旅行板块可以当中间的连接点，但不算座数
//    按座数排名，第 1、2、3 名 18、12、6 分，并列的平分（向下取整）
//  - 学科：每门学科按等级排名，8、4、2 分，并列的平分；0 级不参加
//  - 资源：金币、工具、书、学者、碗 III 里的能量各算 1 金币，每 5 金币 1 分
// 双人局：中立派系也一起排名（区域按区域计分板块上的数字，学科按它的学科标记），但它自己不得分（twoPlayer.ts）
import { AREA_SCORE_POINTS, COINS_PER_VP, DISCIPLINES, SCIENCE_SCORE_POINTS } from "./constants.js";
import { canFly } from "./flight.js";
import { factionOf } from "./faction.js";
import { flightFrom, groupHexes, reachFrom, tunnelFrom } from "./map.js";
import { sacrificePower } from "./power.js";
import { chronoPenalty } from "./chrono.js";
import { chronoHexesOf, geometryOf, sailingValue, structuresOf } from "./reach.js";
import { expansionOf } from "./rules.js";
import { rankPoints } from "./scoring.js";
import { buildingsOn } from "./stack.js";
import type { Applied } from "./turn.js";
import type { FinalScore, GameEvent, GameState, HexId, PlayerState, Seat } from "./types.js";

/**
 * 最大一片建筑有几座。两座建筑"够得着"：一座在另一座的可达范围里（航行等级按玩家现在的航行轨算），
 * 或者有飞行能力（宫殿板块 9）、飞得到（不用付学者），或者是鼹鼠、挖隧道挖得到（隔一格）。一座建筑都没有时是 0
 */
export function largestArea(state: GameState, seat: Seat): number {
    const geo = geometryOf(state);
    const buildings = structuresOf(state, seat);
    // 自己的时间旅行板块可以把两片建筑连起来，但它自己不算一座（过去与未来扩展）
    const own = [...buildings, ...chronoHexesOf(state, seat)];
    const bridges = state.bridges.filter((b) => b.owner === seat);
    const sailing = sailingValue(state.players[seat]); // 能力板块"航运"的 +1 也算
    const fly = canFly(state.players[seat]);
    const tunnel = factionOf(state, seat).tunnel !== undefined;
    // 每座建筑够得着的格子：可达范围；有飞行能力的，再加上飞得到的；鼹鼠再加上隔一格的
    const reach = new Map(own.map((h) => {
        const near = reachFrom(geo, h, sailing, bridges);
        return [h, new Set([...near, ...(fly ? flightFrom(geo, h) : []), ...(tunnel ? tunnelFrom(geo, h) : [])])];
    }));
    const linked = (a: HexId, b: HexId) => reach.get(a)!.has(b);
    // 一格有两座建筑（改造家拆出来的）的算两座：连片按座数排名，这一格算两块地
    const count = new Map(buildings.map((h) => [h, buildingsOn(state.hexes[h])]));
    return Math.max(0, ...groupHexes(own, linked).map((group) => group.reduce((sum, h) => sum + (count.get(h) ?? 0), 0)));
}

/** 剩下的资源值多少金币 */
export function resourceValue(p: PlayerState): number {
    const books = DISCIPLINES.reduce((sum, d) => sum + p.books[d], 0);
    return p.coins + p.tools + books + p.scholars + p.power[2];
}

/** 算出每个人的终局分：breakdown 里 game 是游戏中拿到的分，另外三项是终局加的分 */
export function finalScores(state: GameState): FinalScore[] {
    // 双人局把中立派系排在最后面一起比；排完它那一份不要（下面只按玩家的下标取）
    const neutral = state.board.neutral;
    const withNeutral = (values: number[], value: number) => (neutral === null ? values : [...values, value]);
    const area = rankPoints(
        withNeutral(state.players.map((p) => largestArea(state, p.seat)), neutral?.area ?? 0),
        AREA_SCORE_POINTS,
    );
    const science = state.players.map(() => 0);
    for (const d of DISCIPLINES) {
        const points = rankPoints(withNeutral(state.players.map((p) => p.science[d]), neutral?.science[d] ?? 0), SCIENCE_SCORE_POINTS);
        state.players.forEach((_, i) => (science[i] += points[i]));
    }
    return state.players.map((p, i) => {
        const breakdown = {
            game: p.vp,
            area: area[i],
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

/** 终局计分的三项，以及它们在 resources 事件里的 reason */
const FINAL_PARTS = [
    { key: "area", reason: "finalArea" },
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