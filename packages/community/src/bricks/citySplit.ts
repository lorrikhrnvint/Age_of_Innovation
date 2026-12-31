// 公共辅助函数：城市拆簇与重整（工具箱第 3 版 kit.city）。
// 机械师移河流塔、水行族拆木桥、时空行者搬建筑、幽灵族收回边缘工坊，都需要处理：
//  1. 把城市剩下的格子按当前连通性（含木桥、白桥、虚拟桥、宫殿 14 隔河格）拆成连通簇；
//  2. 未拿城市奖励片时直接收缩城市；已拿片且分成 2 簇以上时排一条专属决策让玩家挑一簇留在这座城里；
//  3. 玩家挑完后清掉其余簇的城市标记（跳过探险家外派工坊 outpost），全部同 key 决策回应完后调用 updateCities 并对齐一格两座的城市编号。
import {
    bridgesFor, geometryOf, groupHexes, isAdjacent, neighbors, updateCities,
    type Applied, type City, type FactionDecision, type GameEvent, type GameState, type HexId, type HexState, type Json, type Seat,
} from "@aoi/engine/aoi";
import type { PartDecision } from "./part.js";

/** 把 hexes 按当前地图连通性（自己的桥 + 虚拟桥 + 可选宫殿 14 隔河格）拆成若干连通簇 */
export function clustersOf(state: GameState, seat: Seat, hexes: readonly HexId[], river?: HexId): HexId[][] {
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    const around = river === undefined ? null : new Set(neighbors(geo, river));
    return groupHexes([...hexes], (a, b) => isAdjacent(geo, bridges, a, b)
        || (around !== null && around.has(a) && around.has(b)));
}

/** 把指定格子上的城市标记清掉（建筑留着；一格两座时跳过探险家外派工坊 outpost） */
export function unmarkHexes(state: GameState, ids: readonly HexId[]): Record<HexId, HexState> {
    const hexes = { ...state.hexes };
    for (const id of ids) {
        const h = hexes[id];
        if (h === undefined) continue;
        hexes[id] = {
            ...h,
            structure: h.structure === null ? null : { ...h.structure, city: null },
            ...(h.second === undefined || h.second.outpost === true ? {} : { second: { ...h.second, city: null } }),
        };
    }
    return hexes;
}

/** 一格两座（排除外派工坊 outpost）时对齐两座建筑的城市编号 */
export function syncStackedCities(state: GameState, seat: Seat): GameState {
    let hexes: Record<HexId, HexState> | null = null;
    for (const [id, h] of Object.entries(state.hexes)) {
        if (h.second === undefined || h.structure === null || h.structure === undefined) continue;
        if (h.second.outpost === true || h.structure.owner !== seat || h.second.owner !== seat) continue;
        if (h.second.city === h.structure.city) continue;
        const city = h.structure.city ?? h.second.city;
        if (hexes === null) hexes = { ...state.hexes };
        hexes[id] = { ...h, structure: { ...h.structure, city }, second: { ...h.second, city } };
    }
    return hexes === null ? state : { ...state, hexes };
}

export interface DetachOptions {
    /** 排出的专属决策 key（和 settleDecision 的 key 一致） */
    decisionKey: string;
    /** 排出的专属决策 id */
    decisionId: string;
    /** 日志前缀（比如 "机械师："），可省略 */
    prefix?: string;
}

export interface DetachResult {
    state: GameState;
    events: GameEvent[];
    /** 分成 2 簇以上时返回待排入 pending 的决策，否则为 null */
    ask: FactionDecision | null;
}

/**
 * 从已有的城市里去掉部分格子后（调用方已经先把建筑/桥/塔改好放进 state），按 rest 更新 cities：
 *  - rest 为空：移除这座城
 *  - 没拿过城市奖励片（tile === null）：直接更新 city.hexes
 *  - 拿过片且剩下 2 簇以上：返回 ask 决策（不立刻 updateCities，留给挑完簇以后统一重整）
 *  - 拿过片但仍连成一簇：留一条说明日志，ask 为 null
 */
export function detachFromCity(
    state: GameState, seat: Seat, city: City, rest: readonly HexId[], opts: DetachOptions,
): DetachResult {
    const head = opts.prefix ?? "";
    if (rest.length === 0) {
        return { state: { ...state, cities: state.cities.filter((c) => c.id !== city.id) }, events: [], ask: null };
    }
    const cities = state.cities.map((c) => (c.id === city.id ? { ...c, hexes: [...rest] } : c));
    const next: GameState = { ...state, cities };
    if (city.tile === null) return { state: next, events: [], ask: null };
    const clusters = clustersOf(next, seat, rest, city.river);
    if (clusters.length > 1) {
        const ask: FactionDecision = {
            id: opts.decisionId, seat, kind: "faction", key: opts.decisionKey,
            data: { cityId: city.id, clusters },
        };
        return { state: next, events: [], ask };
    }
    return {
        state: next,
        events: [{ type: "faction", seat, text: `${head}${rest.join("、")} 还是连在一起的一簇，${city.id} 号城照旧` }],
        ask: null,
    };
}

/** 生成一套标准的"挑一簇算在这座城的范围里，其余脱开城市"专属决策处理器 */
export function settleDecision(key: string, prefix = ""): PartDecision {
    return {
        title: `${prefix}挑一簇算在这座城的范围里（其余脱开城市，以后可以重新建城）`,
        choices(_state, _seat, decision) {
            if (decision.key !== key) return [];
            const data = (decision.data ?? {}) as { cityId?: number; clusters?: HexId[][] };
            const clusters = data.clusters ?? [];
            if (clusters.length < 2) return [];
            return clusters.map((c, i) => ({
                value: { cluster: i },
                label: `${c.join("、")}：算作 ${data.cityId} 号城的范围（其余移出，可以重新建城）`,
            }));
        },
        apply(state, seat, decision, value: Json): Applied {
            if (decision.key !== key) return { state, events: [] };
            const data = (decision.data ?? {}) as { cityId?: number; clusters?: HexId[][] };
            const clusters = data.clusters ?? [];
            const pick = (value !== null && typeof value === "object" && !Array.isArray(value))
                ? (value as { cluster?: unknown }).cluster : undefined;
            const keep = typeof pick === "number" ? clusters[pick] : undefined;
            if (keep === undefined) return { state, events: [] };
            const out = clusters.filter((_, i) => i !== pick).flat();
            const hexes = unmarkHexes(state, out);
            const cities = state.cities.map((c) => (c.id === data.cityId ? { ...c, hexes: [...keep] } : c));
            // 如果本座位还有同类拆簇决策等着选，等全部选完再统一重整城市
            const more = state.pending.some((d) => d.kind === "faction" && d.key === key && d.seat === seat);
            const base: GameState = { ...state, hexes, cities };
            const settled = more ? { state: base, events: [] } : updateCities(base, seat);
            return {
                state: syncStackedCities(settled.state, seat),
                events: [
                    { type: "faction", seat, text: `${prefix}${keep.join("、")} 算作 ${data.cityId} 号城的范围，${out.join("、")} 脱开城市` },
                    ...settled.events,
                ],
            };
        },
    };
}
