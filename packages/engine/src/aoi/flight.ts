// 宫殿板块 9 的"飞行"（M3-3）：改造并建造时，可以飞过 1~2 格（陆地、河流都行，上面有别人的建筑也行），
// 付 1 学者（放回供应区），得 5 分（DIY 版：3 分，再任选一门学科前进 1 级）。
//  - 落点不能和自己的建筑相邻（相邻的格子不用飞）
//  - 落点离自己的某座建筑不超过 3 步（飞过 2 格）
//  - 飞不飞自己选：航行够得着的格子也可以飞过去，为了那 5 分
//  - 每次改造并建造最多飞一次；带免费铲子的改造并建造也能飞
//  - 终局区域计分时，飞得到的建筑也算连在一起（final.ts）
import { bridgesFor } from "./bridge.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { flightFrom, isAdjacent } from "./map.js";
import { palaceTilesOf } from "./palace.js";
import { geometryOf, reachOrigins } from "./reach.js";
import { payResources } from "./resources.js";
import type { Decision, GameEvent, GameState, HexId, PlayerState, RuleError, Seat, SetupOptions } from "./types.js";

/** 飞一次得什么：vp 分，再任选一门学科前进 levels 级；没有飞行能力（宫殿还没建好，或者两块宫殿板块都不是 9 号）返回 null */
export function flightReward(p: PlayerState, options: Pick<SetupOptions, "diyTiles"> = {}): { vp: number; levels: number } | null {
    for (const tile of palaceTilesOf(p)) {
        const flight = palaceTileDef(tile, options).flight;
        if (flight !== undefined) return { vp: flight.vp, levels: flight.levels ?? 0 };
    }
    return null;
}

/** 有没有飞行能力（终局区域计分时，飞得到的建筑也算连着） */
export function canFly(p: PlayerState): boolean {
    return flightReward(p) !== null;
}

/** 能不能飞到 hex：有飞行能力、手上有学者、不和自己的建筑相邻、离自己的某座建筑不超过 3 步 */
export function validateFlight(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const p = state.players[seat];
    if (!canFly(p)) return "bad-move";
    if (p.scholars < 1) return "insufficient-resources";
    const geo = geometryOf(state);
    if (state.hexes[hex]?.chrono === seat) return "invalid-choice"; // 自己的时间旅行板块上，不用飞
    const own = reachOrigins(state, seat); // 自己的建筑和时间旅行板块
    const bridges = bridgesFor(state, seat, geo);
    if (own.some((s) => isAdjacent(geo, bridges, s, hex))) return "invalid-choice"; // 相邻的不用飞
    if (!own.some((s) => flightFrom(geo, s).includes(hex))) return "not-in-reach";
    return null;
}

/**
 * 飞一次：付 1 学者（放回供应区），得分；DIY 版再排一个"任选一门学科前进 1 级"的决策（编号 id-flight）。
 * 调用前先用 validateFlight 检查
 */
export function payFlight(
    state: GameState, p: PlayerState, id: string,
): { player: PlayerState; event: GameEvent; decisions: Decision[] } {
    const { vp, levels } = flightReward(p, state.options)!;
    const paid = payResources(p, { scholars: 1 })!;
    const decisions: Decision[] = levels > 0 ? [{ id: `${id}-flight`, seat: p.seat, kind: "scienceLevels", levels }] : [];
    return {
        player: { ...paid, vp: paid.vp + vp },
        event: { type: "resources", seat: p.seat, delta: { scholars: -1, vp }, reason: "flight" },
        decisions,
    };
}