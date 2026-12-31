// 拆城与重建扩展（DIY）：回合奖励板块（编号 21 ~ 27，共 7 块）。
// 顺序必须保持固定：同种子洗牌决定性依赖登记顺序。
import {
    bridgesFor, gainResources, geometryOf, groupHexes, isAdjacent, sailingLevel, structuresOn,
    type BonusTileModule, type GameState, type Seat, type StructureType,
} from "@aoi/engine/aoi";

/**
 * 版图上自己的建筑分成几个聚落：直接相邻或由自己的桥（含虚拟桥）相连的格子连成一堆，每堆算 1 个聚落。
 * 中立建筑（白色的）与探险家外派工坊均属于该玩家，照常计入
 */
export function settlementsOf(state: GameState, seat: Seat): number {
    const geo = geometryOf(state);
    const own = Object.entries(state.hexes)
        .filter(([, h]) => structuresOn(h).some((s) => s.owner === seat))
        .map(([hex]) => hex);
    if (own.length === 0) return 0;
    const bridges = bridgesFor(state, seat, geo);
    return groupHexes(own, (a, b) => isAdjacent(geo, bridges, a, b)).length;
}

/** 版图上自己的建筑：中立的也算，拆过的格子两座都算 */
function countOwnStructures(state: GameState, seat: Seat, types: StructureType[]): number {
    return Object.values(state.hexes).flatMap((h) => structuresOn(h))
        .filter((s) => s.owner === seat && types.includes(s.type)).length;
}

export const REBUILD_BONUS_TILES: readonly BonusTileModule[] = [
    {
        id: "rebuildGuildScore",
        pool: "rebuild",
        def: { id: "rebuildGuildScore", income: { tools: 1 } },
        text: {
            short: "行会得分",
            text: "特殊行动：版图上每座自己的行会 1 分、1 金币；收入 1 工具",
            specialLabel: "每座行会 1 分、1 金币",
            spot: { x: 0.532, y: 0.254, d: 0.707, aspect: 331 / 1039 },
        },
        onSpecial(state, seat) {
            const guilds = countOwnStructures(state, seat, ["guild"]);
            if (guilds <= 0) return { state, events: [] };
            const bundle = { vp: guilds, coins: guilds };
            const gained = gainResources(state.players[seat], bundle);
            return {
                state: { ...state, players: state.players.map((p) => (p.seat === seat ? gained.player : p)) },
                events: [{ type: "resources", seat, delta: bundle, reason: "specialAction" }],
            };
        },
    },
    {
        id: "rebuildBigBooks",
        pool: "rebuild",
        def: { id: "rebuildBigBooks", income: { coins: 3 } },
        text: {
            short: "大建得书",
            text: "特殊行动：版图上每座自己的宫殿、大学各 1 本任选颜色的书；收入 3 金币",
            specialLabel: "每座宫殿、大学 1 本任选颜色的书",
            spot: { x: 0.535, y: 0.254, d: 0.701, aspect: 331 / 1039 },
        },
        onSpecial(state, seat, idPrefix) {
            const big = countOwnStructures(state, seat, ["palace", "university"]);
            if (big <= 0) return { state, events: [] };
            return {
                state: { ...state, pending: [...state.pending, { id: `${idPrefix}-books`, seat, kind: "bookColor", count: big }] },
                events: [],
            };
        },
    },
    {
        id: "rebuildSailingPass",
        pool: "rebuild",
        def: { id: "rebuildSailingPass", income: { coins: 2 } },
        text: {
            short: "航行等级分",
            text: "pass 时每 1 级航行等级 3 分；收入 2 金币",
        },
        onPass(state, seat) {
            const p = state.players[seat];
            const vp = 3 * sailingLevel(p);
            if (vp <= 0) return { player: p, events: [], decisions: [] };
            return {
                player: { ...p, vp: p.vp + vp },
                events: [{ type: "resources", seat, delta: { vp }, reason: "pass" }],
                decisions: [],
            };
        },
    },
    {
        id: "rebuildCityScore",
        pool: "rebuild",
        def: {
            id: "rebuildCityScore",
            income: { power: 3 },
            cityFound: { vp: 4, ships: 0 },
            cityFoundLevels: 2,
        },
        text: {
            short: "建城得分",
            text: "组成城市时 4 分，再选 1 门学科前进 2 级；收入 3 能量",
        },
    },
    {
        id: "rebuildSettlementPass",
        pool: "rebuild",
        def: { id: "rebuildSettlementPass", income: {} },
        text: {
            short: "聚落得分",
            text: "pass 时每个聚落 1 分；特殊行动：1 把能多伸 1 格的铲子（改造并建造）",
            specialLabel: "1 把多伸 1 格的铲子，改造并建造",
            spot: { x: 0.5, y: 0.746, d: 0.698, aspect: 331 / 1039 },
        },
        onPass(state, seat) {
            const p = state.players[seat];
            const vp = settlementsOf(state, seat);
            if (vp <= 0) return { player: p, events: [], decisions: [] };
            return {
                player: { ...p, vp: p.vp + vp },
                events: [{ type: "resources", seat, delta: { vp }, reason: "pass" }],
                decisions: [],
            };
        },
        onSpecial(state, seat, idPrefix) {
            return {
                state: { ...state, pending: [...state.pending, { id: idPrefix, seat, kind: "spades", spades: 1, canBuild: true, reach: 1 }] },
                events: [],
            };
        },
    },
    {
        id: "rebuildPublicBean",
        pool: "rebuild",
        def: {
            id: "rebuildPublicBean",
            income: { tools: 1 },
            publicActionBonus: { coins: 1, beans: 1 },
        },
        text: {
            short: "公共行动得豆",
            text: "每做一次公共行动（书本行动、能量行动）1 金币、1 颗能量豆（直接进碗 III）；收入 1 工具",
        },
    },
    {
        id: "rebuildInnovationDiscount",
        pool: "rebuild",
        def: {
            id: "rebuildInnovationDiscount",
            income: { books: { gray: 1 } },
            innovationBookDiscount: 1,
        },
        text: {
            short: "创新少书",
            text: "研发创新板块时少付 1 本任选颜色的书；收入 1 本任选颜色的书",
        },
    },
];

export const REBUILD_BONUS_TILE_IDS = REBUILD_BONUS_TILES.map((m) => m.id);
