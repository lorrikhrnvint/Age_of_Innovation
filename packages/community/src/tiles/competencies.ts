// 拆城与重建扩展（DIY）：能力板块（编号 25 ~ 31，共 7 块）。
// 顺序必须保持固定：同种子洗牌决定性依赖登记顺序。
import {
    BRIDGES_TOTAL, DISCIPLINES, SCIENCE_MAX, bonusSwapDecision, geometryOf, neighbors, residentScholars,
    sailingLevel, structuresOn,
    type CompetencyModule, type GameState, type HexId, type Seat, type StructureType,
} from "@aoi/engine/aoi";

/** 版图上自己某种建筑有几座（白色的也算，拆过的格子两座都算） */
function countStructures(state: GameState, seat: Seat, types: StructureType[]): number {
    return Object.values(state.hexes).flatMap((h) => structuresOn(h))
        .filter((s) => s.owner === seat && types.includes(s.type)).length;
}

const SCHOOLS: StructureType[] = ["school", "university"];

/**
 * 能力板块 30「铲跳过得分」的 5 个条件：每满足 1 个 2 分
 *  - 大建筑（要塞 / 大学 / 船厂，含白色的）≥ 2
 *  - 行会（含白色的）≥ 3
 *  - 学科版图上的常驻学者 ≥ 4
 *  - 创新板块 ≥ 2
 *  - 改造等级 ≥ 2
 */
export function spadeSkipConditions(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    let met = 0;
    if (countStructures(state, seat, ["palace", "university", "shipyard"]) >= 2) met++;
    if (countStructures(state, seat, ["guild"]) >= 3) met++;
    if (residentScholars(state, seat) >= 4) met++;
    if (p.innovations.length >= 2) met++;
    if (p.terraforming >= 2) met++;
    return met;
}

/**
 * 能力板块 31「航跳过得分」的 5 个条件：每满足 1 个 2 分
 *  - 学院（学校 / 大学，含白色的）≥ 3
 *  - 工坊（含白色的）≥ 7
 *  - 有一门学科到 12 级
 *  - 桥（含白色的）≥ 3
 *  - 航行等级 ≥ 3（只算航行轨本身）
 */
export function sailingSkipConditions(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    let met = 0;
    if (countStructures(state, seat, SCHOOLS) >= 3) met++;
    if (countStructures(state, seat, ["workshop"]) >= 7) met++;
    if (DISCIPLINES.some((d) => p.science[d] >= SCIENCE_MAX)) met++;
    if (state.bridges.filter((b) => b.owner === seat).length >= BRIDGES_TOTAL) met++;
    if (sailingLevel(p) >= 3) met++;
    return met;
}

/**
 * 能力板块 29「附近得分」：在这格建 / 升级建筑时，直接相邻（含桥连接）或同格客居的不同其他玩家数
 * （按玩家数算，不按建筑数；自己的不算；白色的中立建筑属于它压着的那位玩家）
 */
export function nearbyPlayerCount(state: GameState, seat: Seat, hex: HexId): number {
    const geo = geometryOf(state);
    if (!(hex in geo.byId)) return 0;
    const others = new Set<Seat>();
    const nearHexes = new Set<HexId>([hex, ...neighbors(geo, hex)]);
    for (const br of state.bridges) {
        if (br.a === hex) nearHexes.add(br.b);
        else if (br.b === hex) nearHexes.add(br.a);
    }
    for (const next of nearHexes) {
        const h = state.hexes[next];
        if (h === undefined) continue;
        for (const s of structuresOn(h)) {
            if (s.owner !== seat) others.add(s.owner);
        }
    }
    return others.size;
}

export const REBUILD_COMPETENCIES: readonly CompetencyModule[] = [
    {
        id: "rebuildButtonSpade",
        pool: "rebuild",
        def: { id: "rebuildButtonSpade", specialSpades: 1 },
        text: {
            short: "按钮铲",
            text: "特殊行动：获得 1 把铲子（改造并建造）",
            spot: { x: 0.501, y: 0.499, d: 0.726, aspect: 1 },
        },
    },
    {
        id: "rebuildFaith4",
        pool: "rebuild",
        def: { id: "rebuildFaith4", scienceBonusLevels: 4 },
        text: {
            short: "+4 信仰",
            text: "每大轮的科学奖励阶段，你的学科等级视为多 4 级（照此拿学科奖励）",
        },
    },
    {
        id: "rebuildBonusSwap",
        pool: "rebuild",
        def: { id: "rebuildBonusSwap" },
        text: {
            short: "换板块",
            text: "拿到时一次性：把手上这块回合奖励板块与公共区的 1 块交换。旧板块的跳过奖励照整份结算；新板块的立即收入当场领、"
                + "“持有期间”的能力立刻生效，本大轮的跳过阶段也按新板块算",
        },
        onTaken(state, seat, idPrefix) {
            const decision = bonusSwapDecision(state, seat, `${idPrefix}-swap`);
            return decision === null
                ? { state, events: [] }
                : { state: { ...state, pending: [decision, ...state.pending] }, events: [] };
        },
    },
    {
        id: "rebuildExtraRoundScore",
        pool: "rebuild",
        def: { id: "rebuildExtraRoundScore", extraRoundScore: true },
        text: {
            short: "额外得分",
            text: "每次按回合计分板块得分时，再额外得“该分数减 1”分（第 6 轮的计分板也算）；"
                + "计分板是“每推进 1 级学科得 1 分”那种时不给额外分",
        },
    },
    {
        id: "rebuildNearbyScore",
        pool: "rebuild",
        def: { id: "rebuildNearbyScore" },
        text: {
            short: "附近得分",
            text: "在与其他玩家直接相邻的地形格上建造或升级建筑时，相邻几名不同玩家就得几分",
        },
        actionVp(state, seat, e) {
            if (e.type === "built" || e.type === "upgraded" || (e.type === "downgraded" && e.to === "guild")) {
                return nearbyPlayerCount(state, seat, e.hex);
            }
            return 0;
        },
    },
    {
        id: "rebuildSpadeSkip",
        pool: "rebuild",
        def: { id: "rebuildSpadeSkip" },
        text: {
            short: "铲跳过得分",
            text: "pass 时逐条检查，每条满足得 2 分：大建筑（要塞 / 大学 / 船厂，含白色的）2 座以上、行会（含白色的）3 座以上、"
                + "常驻学者 4 名以上、创新板块 2 块以上、改造等级 2 级以上",
        },
        passVp(state, seat) {
            return 2 * spadeSkipConditions(state, seat);
        },
    },
    {
        id: "rebuildSailingSkip",
        pool: "rebuild",
        def: { id: "rebuildSailingSkip" },
        text: {
            short: "航跳过得分",
            text: "pass 时逐条检查，每条满足得 2 分：学院（学校 / 大学，含白色的）3 座以上、工坊（含白色的）7 座以上、"
                + "某门学科到 12 级、桥（含白色的）3 座以上、航行等级 3 级以上",
        },
        passVp(state, seat) {
            return 2 * sailingSkipConditions(state, seat);
        },
    },
];

export const REBUILD_COMPETENCY_IDS = REBUILD_COMPETENCIES.map((m) => m.id);
