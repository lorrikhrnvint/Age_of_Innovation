import { CITY_MIN_BUILDINGS, CITY_MIN_POWER, DISCIPLINES, STRUCTURE_POWER } from "./constants.js";
import { ALL_CITY_TILE_IDS, CITY_TILES } from "./content/cityTiles.js";
import { innovationDef } from "./content/innovations.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { modified } from "./extension.js";
import { palaceTilesOf } from "./palace.js";
import { bridgesFor } from "./bridge.js";
import { groupHexes, isAdjacent, neighbors } from "./map.js";
import { geometryOf, isRiverHex } from "./reach.js";
import { gainResources } from "./resources.js";
import { advanceScience } from "./science.js";
import { shipDecisions, shipyardCity } from "./shipSkills.js";
import { isOutpost, structuresOn } from "./stack.js";
import { advanceTrackFree } from "./tracks.js";
import { checkFreeAction, type Applied } from "./turn.js";
import type {
    Bridge, City, CityTileId, Decision, GameEvent, GameState, HexId, HexState, MapGeometry, PlayerState, RuleError, Seat, Structure,
} from "./types.js";

/**
 * 算城市用的临时 hexes 视图：通过派系 virtualCityHexes 钩子补入虚拟建筑格（如机械师河流塔），不写回 state.hexes。
 * 同时兼容老存档（<= 105）的 state.towers 字段
 */
export function virtualCityView(
    state: GameState, seat: Seat, hexes: Record<HexId, HexState> = state.hexes, cities: readonly City[] = state.cities,
): Record<HexId, HexState> {
    let view = hexes;
    const legacyHex = (state.towers ?? []).find((t) => t.seat === seat)?.hex;
    if (legacyHex !== undefined && view[legacyHex] === undefined && isRiverHex(state, legacyHex)) {
        const city = cities.find((c) => c.owner === seat && c.hexes.includes(legacyHex));
        const structure: Structure = {
            owner: seat, type: "tower", neutral: false, annex: false, city: city === undefined ? null : city.id,
        };
        view = { ...view, [legacyHex]: { terrain: state.players[seat].homeTerrain, structure } };
    }
    return modified("virtualCityHexes", state.players[seat], view, { state, seat, cities });
}

/** 一座建筑的能量值：附楼 +1。传了 state 时，登记的派系（M7-1）可以改这个数 */
export function structurePower(s: Structure, state?: GameState): number {
    const base = STRUCTURE_POWER[s.type] + (s.annex ? 1 : 0);
    if (state === undefined) return base;
    const player = state.players[s.owner]; // 双人局的中立派系不在 players 里：不改
    return modified("structurePower", player, base, { state, player, structure: s });
}

/** 一座建筑算几座：带附楼的算 2 座 */
export function structureCount(s: Structure): number {
    return s.annex ? 2 : 1;
}

/** seat 还没归入城市的建筑所在的格子（外派工坊永远不进城市） */
function freeStructures(hexes: Record<HexId, HexState>, seat: Seat): HexId[] {
    return Object.keys(hexes)
        .filter((id) => {
            const s = hexes[id].structure;
            return s !== null && s.owner === seat && s.city === null && !isOutpost(s);
        })
        .sort();
}

/** 连着这组格子的桥：至少一头在这组里（另一头是空地也算） */
export function bridgesWithin(bridges: Bridge[], group: HexId[]): Bridge[] {
    // 虚拟桥不算：它只用来算"视为直接相邻"，不是真的桥（不算能量值、不算座数）
    return bridges.filter((b) => b.virtual !== true && b.bean !== true && (group.includes(b.a) || group.includes(b.b)));
}

/** 组城时自己的每座桥算几点能量值：有创新板块"老桥"（过去与未来扩展）1，没有 0 */
export function cityBridgePower(state: GameState, seat: Seat): number {
    const player = state.players[seat];
    const base = player.innovations.some((i) => innovationDef(i, state.options).bridgeCity !== undefined) ? 1 : 0;
    return modified("cityBridgePower", player, base, { state, player });
}

/** 组城时自己的每座桥算几座建筑：平常 0；登记的派系（M7-1）可以改 */
function cityBridgeCount(state: GameState, seat: Seat): number {
    const player = state.players[seat];
    return modified("cityBridgeCount", player, 0, { state, player });
}

/**
 * 组城判定里给登记的派系（M7-1）、船厂技能板块（船扩）用的：
 * state 用来问建筑的能量值，bridgeCount 是每座桥算几座建筑，
 * shipyardCity 是这块牌的 04 号（船厂能和 2 座建筑组成城市，船厂算 4 点能量值）
 */
export interface CityExt {
    state: GameState; bridgeCount: number; shipyardCity?: boolean;
    /** 船扩创新板块 30 迁都：组里有要塞（含白色要塞）时只要 3 座建筑 */
    capital?: boolean;
}

/**
 * 这一组建筑满不满足组城条件：能量值合计 ≥ minPower，且座数 ≥ 要求：
 * 一般 minBuildings 座（平常 4；宫殿板块 8 的 DIY 版 3）；组里有大学最多要 3 座；组里有纪念碑最多要 2 座。
 * 船厂技能板块 04（ext.shipyardCity）：组里有船厂时只要 2 座，船厂按 4 点能量值算。
 * bridgePower：连着这组的每座桥（至少一头在组里）另算几点能量值（老桥），桥不算座数（ext.bridgeCount 不是 0 时才算）
 */
function isCityGroup(
    hexes: Record<HexId, HexState>, group: HexId[], minPower: number, bridges: Bridge[] = [], bridgePower = 0,
    minBuildings = CITY_MIN_BUILDINGS, ext?: CityExt,
): boolean {
    const structures = group.flatMap((id) => structuresOn(hexes[id]).filter((s) => !isOutpost(s)));
    const within = bridgesWithin(bridges, group).length;
    const shipyardCity = ext?.shipyardCity === true && structures.some((s) => s.type === "shipyard");
    const power = structures.reduce((sum, s) => sum + (shipyardCity && s.type === "shipyard"
        ? structurePower(s, ext?.state) + (SHIPYARD_CITY_POWER - STRUCTURE_POWER.shipyard)
        : structurePower(s, ext?.state)), 0) + bridgePower * within;
    const count = structures.reduce((sum, s) => sum + structureCount(s), 0) + (ext?.bridgeCount ?? 0) * within;
    let required = minBuildings;
    if (structures.some((s) => s.type === "university")) required = Math.min(required, 3);
    if (structures.some((s) => s.type === "monument")) required = Math.min(required, 2);
    if (shipyardCity) required = Math.min(required, 2);
    // 船扩创新板块 30 迁都：要塞所在的城市只要 3 个地形格（能量值还是 7）
    if (ext?.capital === true && structures.some((s) => s.type === "palace")) required = Math.min(required, 3);
    return power >= minPower && count >= required;
}

/** 船厂技能板块 04：组城时船厂算几点能量值（平常船厂是 3） */
const SHIPYARD_CITY_POWER = 4;

/**
 * 找出 seat 还没归入城市的建筑里，第一组满足组城条件的；没有则返回 null。
 * 一组：直接相邻（含桥）连在一起的建筑
 */
export function findCityCandidate(
    geo: MapGeometry,
    hexes: Record<HexId, HexState>,
    bridges: Bridge[],
    seat: Seat,
    minPower = CITY_MIN_POWER,
    bridgePower = 0,
    minBuildings = CITY_MIN_BUILDINGS,
    ext?: CityExt,
): HexId[] | null {
    const groups = groupHexes(freeStructures(hexes, seat), (a, b) => isAdjacent(geo, bridges, a, b));
    return groups.find((group) => isCityGroup(hexes, group, minPower, bridges, bridgePower, minBuildings, ext)) ?? null;
}

/** 组成城市要多少能量值：平常 7，宫殿板块 8 只要 6（M3-2）。女帝两块宫殿板块时取要求最低的那一块 */
function cityMinPower(state: GameState, p: PlayerState): number {
    let min = CITY_MIN_POWER;
    for (const tile of palaceTilesOf(p)) {
        const power = palaceTileDef(tile, state.options).cityPower;
        if (power !== undefined && power < min) min = power;
    }
    return min;
}

/** 组成城市要多少座建筑：平常 4，宫殿板块 8 的 DIY 版只要 3；登记的派系（M7-1）可以改。女帝两块宫殿板块时取要求最低的那一块 */
function cityMinBuildings(state: GameState, p: PlayerState): number {
    let base = CITY_MIN_BUILDINGS;
    for (const tile of palaceTilesOf(p)) {
        const buildings = palaceTileDef(tile, state.options).cityBuildings;
        if (buildings !== undefined && buildings < base) base = buildings;
    }
    return modified("cityMinBuildings", p, base, { state, player: p });
}

// ---------- 宫殿板块 14：隔一格河组成城市（M3-3） ----------

/**
 * 无视河流格 river 时连成的一组：seat 还没归入城市的建筑里，和 river 相邻的那几组合在一起（不含 river 本身）。
 * 和 river 相邻的不到两组时，无视它也连不起什么，返回 null
 */
export function riverGroup(
    geo: MapGeometry, hexes: Record<HexId, HexState>, bridges: Bridge[], seat: Seat, river: HexId,
): HexId[] | null {
    const around = neighbors(geo, river);
    const groups = groupHexes(freeStructures(hexes, seat), (a, b) => isAdjacent(geo, bridges, a, b))
        .filter((group) => group.some((id) => around.includes(id)));
    return groups.length < 2 ? null : groups.flat().sort();
}

/** 持有带迁都效果（bonusExtra === "relocateCapital"）的创新板块 */
function hasRelocateCapital(p: PlayerState, options: GameState["options"]): boolean {
    return p.innovations.some((i) => innovationDef(i, options)?.bonusExtra === "relocateCapital");
}

/**
 * seat 现在可以无视哪些河流格组成城市：无视这一格以后连成的一组满足组城条件。
 * 要有这个能力（宫殿板块 14）、在行动阶段；已经被一座城市用过的河流格不能再用
 */
export function riverCityOptions(state: GameState, seat: Seat): HexId[] {
    const p = state.players[seat];
    // 宫殿板块 14：两块宫殿板块（女帝）有一块能隔河组城就行
    const river = palaceTilesOf(p).some((tile) => palaceTileDef(tile, state.options).riverCity === true);
    if (!river || state.phase !== "actions") return [];
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    const view = virtualCityView(state, seat);
    const used = state.cities.map((c) => c.river);
    return geo.hexes
        .filter((h) => h.river && view[h.id] === undefined && !used.includes(h.id))
        .map((h) => h.id)
        .filter((river) => {
            const group = riverGroup(geo, view, bridges, seat, river);
            return group !== null
                && isCityGroup(
                    view, group, cityMinPower(state, p), bridges, cityBridgePower(state, seat), cityMinBuildings(state, p),
                    {
                        state, bridgeCount: cityBridgeCount(state, seat), shipyardCity: shipyardCity(p),
                        capital: hasRelocateCapital(p, state.options),
                    },
                );
        });
}

/** 指令 riverCity：自由行动的通用检查（轮到自己、行动阶段、没有人在等决定），再看这格河能不能用 */
export function validateRiverCity(state: GameState, seat: Seat, river: HexId): RuleError | null {
    const error = checkFreeAction(state, seat);
    if (error !== null) return error;
    if (!riverCityOptions(state, seat).includes(river)) return "invalid-choice";
    return null;
}

/**
 * 隔着河流格 river 组成城市：城市板块放在这格河上，接着选城市板块（插在队列最前面）。
 * 剩下的建筑还能隔河组城的话，玩家自己再点一次。调用前先用 validateRiverCity 检查
 */
export function applyRiverCity(state: GameState, seat: Seat, river: HexId): Applied {
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    const view = virtualCityView(state, seat);
    const group = riverGroup(geo, view, bridges, seat, river)!;
    const id = state.cities.reduce((max, c) => Math.max(max, c.id), -1) + 1;
    const after: GameState = {
        ...state,
        hexes: joinCity(state.hexes, group, id),
        cities: [...state.cities, { id, owner: seat, hexes: group, tile: null, river }],
    };
    const tile = cityTileDecision(after, seat, id);
    return {
        state: { ...after, pending: tile === null ? state.pending : [tile, ...state.pending] },
        events: [{ type: "cityFounded", seat, cityId: id, hexes: group, river }],
    };
}

// ---------- 组成城市、选城市板块 ----------

/** 把这些格子上的建筑都标成属于第 cityId 座城市（拆过的格子两座都标；探险家的外派工坊不算，它永远不进城市）。
 * 河流格（机械师的塔）不在 hexes 里：跳过它，城市的成员靠 cities[].hexes 记 */
function joinCity(hexes: Record<HexId, HexState>, ids: HexId[], cityId: number): Record<HexId, HexState> {
    const result = { ...hexes };
    for (const id of ids) {
        const h = hexes[id];
        if (h === undefined || h.structure === null || isOutpost(h.structure)) {
            if (h !== undefined) result[id] = h;
            continue;
        }
        const structure = { ...h.structure, city: cityId };
        if (h.second === undefined) result[id] = { ...h, structure };
        else if (h.second.outpost === true) result[id] = { ...h, structure };
        else result[id] = { ...h, structure, second: { ...h.second, city: cityId } };
    }
    return result;
}

/** 这一格属于哪座城市：看主建筑；拆过的格子两座一定同属一座城市 */
function cityOf(h: HexState): number | null {
    if (h.structure !== null) return h.structure.city;
    return h.second === undefined ? null : h.second.city;
}

/** 新城市选城市板块的决策。城市板块被拿光的那种不能选；全部拿光了返回 null（21 张，实际上拿不完）。
 * 登记的派系也可以让它不给（人鱼族：不按城拿，按建筑能量之和拿） */
function cityTileDecision(state: GameState, seat: Seat, cityId: number): Decision | null {
    const p = state.players[seat];
    if (!modified("cityTileOnCity", p, true, { state, player: p, cityId })) return null;
    const options = ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
    return options.length === 0 ? null : { id: `city-${cityId}`, seat, kind: "cityTile", cityId, options };
}

/**
 * seat 的建筑或桥变了以后，整理 seat 的城市：
 *  1. 和城市连着（直接相邻或者有桥）的建筑，归入那座城市
 *  2. 剩下的建筑里，满足组城条件的组成新城市，选城市板块的决策插到队列最前面，马上选
 * 隔一格河组城（宫殿板块 14）不在这里：要玩家自己点（指令 riverCity）
 */
export function updateCities(state: GameState, seat: Seat): Applied {
    const geo = geometryOf(state);
    const minPower = cityMinPower(state, state.players[seat]);
    const minBuildings = cityMinBuildings(state, state.players[seat]);
    const bridges = bridgesFor(state, seat, geo);
    const linked = (a: HexId, b: HexId) => isAdjacent(geo, bridges, a, b);
    let hexes = state.hexes;
    let cities = state.cities;
    // 算城市用的那份 hexes：通过 virtualCityView 临时补入虚拟建筑格（如机械师河流塔），不写回局面
    let view = virtualCityView({ ...state, hexes, cities }, seat);
    /** view 里自己的建筑（含河流塔，不含外派工坊）所在的格子 */
    const own = (hexesNow: Record<HexId, HexState>) =>
        Object.keys(hexesNow).filter((id) => {
            const s = hexesNow[id].structure;
            return s !== null && s.owner === seat && !isOutpost(s);
        }).sort();

    // 1. 归入已有的城市
    for (const group of groupHexes(own(view), linked)) {
        const cityId = group.map((id) => cityOf(view[id])).find((c) => c !== null);
        const joining = group.filter((id) => cityOf(view[id]) === null);
        if (cityId === undefined || cityId === null || joining.length === 0) continue;
        hexes = joinCity(hexes, joining, cityId);
        cities = cities.map((c) => (c.id === cityId ? { ...c, hexes: [...new Set([...c.hexes, ...joining])].sort() } : c));
        view = virtualCityView({ ...state, hexes, cities }, seat);
    }

    // 2. 组成新的城市
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    const bridgePower = cityBridgePower(state, seat);
    const ext: CityExt = {
        state, bridgeCount: cityBridgeCount(state, seat), shipyardCity: shipyardCity(state.players[seat]),
        capital: hasRelocateCapital(state.players[seat], state.options),
    };
    let group = findCityCandidate(geo, view, bridges, seat, minPower, bridgePower, minBuildings, ext);
    while (group !== null) {
        const id = cities.reduce((max, c) => Math.max(max, c.id), -1) + 1;
        hexes = joinCity(hexes, group, id);
        cities = [...cities, { id, owner: seat, hexes: [...group].sort(), tile: null }];
        events.push({ type: "cityFounded", seat, cityId: id, hexes: group });
        const tile = cityTileDecision(state, seat, id);
        if (tile !== null) decisions.push(tile);
        view = virtualCityView({ ...state, hexes, cities }, seat);
        group = findCityCandidate(geo, view, bridges, seat, minPower, bridgePower, minBuildings, ext);
    }

    if (hexes === state.hexes && cities === state.cities) return { state, events: [] };
    return { state: { ...state, hexes, cities, pending: [...decisions, ...state.pending] }, events };
}

export function validateCityTile(state: GameState, seat: Seat, tile: CityTileId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "cityTile") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile)) return "invalid-choice";
    if ((state.board.cityTilesLeft[tile] ?? 0) <= 0) return "tile-unavailable";
    return null;
}

/**
 * 发放一张城市板块的牌面奖励（资源、选色书、免费铲子、下水帆船、四门学科各前进、航行轨前进）。
 * 拿城市板块（applyCityTile）与复制领城市板块奖励（拆城扩 34 城市建设 / 19 书行动）共用同一套标准管道。
 * vpMinus：拆城扩 19 书行动扣减牌面分数（不会扣成负数）
 */
export function grantCityTileRewards(
    state: GameState, seat: Seat, tile: CityTileId, idPrefix: string, vpMinus = 0,
    reason: Extract<GameEvent, { type: "resources" }>["reason"] = "cityTile",
): Applied {
    const def = CITY_TILES[tile];
    const gain = vpMinus > 0 ? { ...def.gain, vp: Math.max(0, (def.gain.vp ?? 0) - vpMinus) } : def.gain;
    const { player, bookChoices } = gainResources(state.players[seat], gain);
    const players = state.players.map((q) => (q.seat === seat ? player : q));
    const extra: Decision[] = [];
    if (def.spades !== undefined) extra.push({ id: `${idPrefix}-spades`, seat, kind: "spades", spades: def.spades, canBuild: true });
    if (bookChoices > 0) extra.push({ id: `${idPrefix}-books`, seat, kind: "bookColor", count: bookChoices });
    // 帆船：一艘一艘下水，每艘都要挑一个码头旁边的河格。供应堆里不够、没有码头、码头旁边没有河格，就不排决策
    if (def.ships !== undefined) {
        extra.push(...shipDecisions({ ...state, players }, seat, def.ships, `${idPrefix}-ship`));
    }
    let next: GameState = { ...state, players, pending: [...extra, ...state.pending] };
    const events: GameEvent[] = [{ type: "resources", seat, delta: gain, reason }];
    // 每门学科前进
    if (def.levels !== undefined) {
        for (const discipline of DISCIPLINES) {
            const result = advanceScience(next, seat, discipline, def.levels);
            next = result.state;
            events.push(...result.events);
        }
    }
    // 航行轨前进：照常拿这一格的奖励；已经到顶就不动
    if (def.sailing !== undefined) {
        const sailed = advanceTrackFree(next, seat, "sailing", def.sailing, `${idPrefix}-sailing`);
        next = sailed.state;
        events.push(...sailed.events);
    }
    return { state: next, events };
}

/**
 * 拿城市板块：得分和资源、1 把钥匙；带铲子的排一个"免费铲子"决策（可以建工坊），
 * 任选颜色的书排一个选颜色的决策；船扩那两种发帆船 / 推进航行轨。都插在队列最前面。调用前先用 validateCityTile 检查
 */
export function applyCityTile(state: GameState, seat: Seat, tile: CityTileId): Applied {
    const d = state.pending[0];
    if (d.kind !== "cityTile") throw new Error("队列第一个不是选城市板块");
    // 船扩创新板块 30 迁都：拿城市板块时额外 +2 分
    const capitalVp = hasRelocateCapital(state.players[seat], state.options) ? 2 : 0;
    const p = state.players[seat];
    // 先加钥匙和 cityTiles，这样随后四门学科前进（def.levels）就能立刻用上这把新钥匙
    const updatedPlayer: PlayerState = {
        ...p, keys: p.keys + 1, cityTiles: [...p.cityTiles, tile], vp: p.vp + capitalVp,
    };
    const left = state.board.cityTilesLeft;
    const base: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? updatedPlayer : q)),
        cities: state.cities.map((c) => (c.id === d.cityId ? { ...c, tile } : c)),
        board: { ...state.board, cityTilesLeft: { ...left, [tile]: (left[tile] ?? 0) - 1 } },
        pending: state.pending.slice(1),
    };
    const granted = grantCityTileRewards(base, seat, tile, d.id, 0, "cityTile");
    const events: GameEvent[] = [
        { type: "tileTaken", seat, tile, kind: "city" },
        ...granted.events.slice(0, 1),
        ...(capitalVp > 0 ? [{ type: "resources" as const, seat, delta: { vp: capitalVp }, reason: "innovation" as const }] : []),
        ...granted.events.slice(1),
    ];
    return { state: granted.state, events };
}
