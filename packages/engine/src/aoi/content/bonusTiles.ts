// 10 个回合奖励板块（扩展再加几个）：收入、特殊行动、pass 时的奖励、拿着板块时做某些行动得分。
// 每个板块的完整效果写在 types.ts 的 BonusTileId 注释里。
// BONUS_TILES 是官方规则书的版本；开了"DIY 平衡"（SetupOptions.diyTiles）时 DIY_BONUS_TILES 里写了的项盖掉官方的。
// 引擎里用 bonusTileDef 拿这局实际用的那一份。
import { bonusTilesOf } from "../extension.js";
import type { BonusTileId, BuildingType, PlayerState, ResourceBundle } from "../types.js";
import type { ScoreAction } from "./roundScores.js";
import type { TileRules } from "./tiles.js";

export interface BonusTileDef {
    id: BonusTileId;
    /** 收入阶段获得（板块上手掌图标上面的东西） */
    income: ResourceBundle;
    /** 收入阶段拿几艘帆船（不是资源：一艘一艘摆到码头旁边的河流格上，放不下就不给） */
    incomeShips?: number;
    /** 特殊行动（橙色八边形，每轮一次）：免费 1 铲改造并建造、免费建桥、任选学科前进 1 级等 */
    special?: "spade" | "bridge" | "level" | "chrono" | "guildTools" | "ship1" | "shipMove"
        // 拆城与重建：版图上每座自己的行会 1 分 1 金币 / 自己的宫殿、大学每座 1 本任选颜色的书 /
        // 1 把能多伸 1 格的铲子（改造完可就地建工坊）
        | "guildScore" | "bigBooks" | "settlementSpade";
    /** pass 时的奖励：自己每有一座 buildings 里的建筑，得 vp 分、任选学科前进 levels 级 */
    pass?: { buildings: BuildingType[]; vp: number; levels: number };
    /** pass 时的奖励：版图上自己每 per 个贸易标记，任选学科前进 levels 级（船扩"跳过信仰+船"） */
    passTradeMarks?: { per: number; levels: number };
    /** 拿着这块板块时，每做一次 action 得 vp 分（和回合计分板块一样，只在行动阶段算） */
    action?: { action: ScoreAction; vp: number };
    /** 拿着这块板块时，组成一座城市得 vp 分、几艘帆船（船扩"城市得船"） */
    cityFound?: { vp: number; ships: number };
    /** 拿着这块板块时，每拿到一块能力板块额外给几本任选颜色的书（船扩"能力板块得书"） */
    competencyBook?: number;
    /** 收入阶段任选学科前进几次（每次 1 级）（过去与未来扩展"工坊"） */
    incomeLevels?: number;
    /** pass 时自己每座桥得几分（过去与未来扩展"桥"） */
    passBridgeVp?: number;
    /** pass 时自己每 1 点航行等级得几分（拆城与重建 23；只算航行轨本身，能力板块 / 派系给的 +1、河边工坊的 +1 都不算） */
    passSailingVp?: number;
    /** pass 时自己每个聚落得几分（拆城与重建 25） */
    passSettlementVp?: number;
    /** 拿着这块板块时组成一座城市，再任选学科前进几级（拆城与重建 24） */
    cityFoundLevels?: number;
    /** 拿着这块板块时每做一次公共行动额外给的金币 / 能量豆（拆城与重建 26） */
    publicActionBonus?: { coins?: number; beans?: number };
    /** 拿着这块板块时拿创新板块少付几本任选颜色的书（拆城与重建 27） */
    innovationBookDiscount?: number;
}

export const BONUS_TILES: Record<BonusTileId, BonusTileDef> = {
    riverWorkshop: { id: "riverWorkshop", income: {}, action: { action: "riverWorkshop", vp: 2 } },
    scholarSend: { id: "scholarSend", income: { scholars: 1 }, action: { action: "scholar", vp: 2 } },
    guildBuild: { id: "guildBuild", income: { power: 3 }, action: { action: "guild", vp: 3 } },
    // 船扩新版牌面：大建筑 = 大学、宫殿（要塞形状那座）、船厂，白色的（中立）也算
    bigBuildingsPass: {
        id: "bigBuildingsPass", income: { tools: 1 },
        pass: { buildings: ["university", "palace", "shipyard"], vp: 4, levels: 0 },
    },
    spadeAction: { id: "spadeAction", income: { books: { gray: 1 } }, special: "spade" },
    bridgeAction: { id: "bridgeAction", income: { books: { gray: 1 } }, special: "bridge" },
    levelAction: { id: "levelAction", income: { tools: 2 }, special: "level" },
    schoolsPass: {
        id: "schoolsPass", income: { coins: 4 },
        pass: { buildings: ["school"], vp: 0, levels: 1 },
    },
    power4coins2: { id: "power4coins2", income: { power: 4, coins: 2 } },
    coins6: { id: "coins6", income: { coins: 6 } },
    // ---- 过去与未来扩展 ----
    timeTravelAction: { id: "timeTravelAction", income: { power: 4 }, special: "chrono" },
    bridgePass: { id: "bridgePass", income: { coins: 3 }, passBridgeVp: 3 },
    workshopPass: { id: "workshopPass", income: {}, incomeLevels: 1, pass: { buildings: ["workshop"], vp: 1, levels: 0 } },
    // ---- 船扩 ----
    // "这一大轮（round）内"的效果都照"拿着这块板块的时候"算：跳过时拿到，直到自己下次跳过换掉它，正好一个大轮
    tradeMarkScholar: {
        id: "tradeMarkScholar", income: {}, incomeShips: 1,
        passTradeMarks: { per: 3, levels: 1 },
    },
    competencyBook: { id: "competencyBook", income: { coins: 3 }, competencyBook: 1 },
    guildTools: { id: "guildTools", income: { power: 3 }, special: "guildTools" },
    tradeMarkScore: {
        id: "tradeMarkScore", income: {}, special: "ship1",
        action: { action: "tradeMark", vp: 1 },
    },
    coloniseScore: { id: "coloniseScore", income: { power: 4 }, action: { action: "colonise", vp: 3 } },
    cityShip: { id: "cityShip", income: { coins: 2 }, cityFound: { vp: 2, ships: 1 } },
    shipMoveBonus: { id: "shipMoveBonus", income: {}, incomeShips: 1, special: "shipMove" },
    // ---- 拆城与重建扩展（DIY，编号 21 ~ 27）：只有开了这一项才进池子，没开时和以前一模一样 ----
    // 21 行会得分：特殊行动，版图上每座自己的行会 1 分 + 1 金币
    rebuildGuildScore: { id: "rebuildGuildScore", income: { tools: 1 }, special: "guildScore" },
    // 22 大建得书：特殊行动，自己的宫殿与大学每座 1 本任选颜色的书
    rebuildBigBooks: { id: "rebuildBigBooks", income: { coins: 3 }, special: "bigBooks" },
    // 23 航行等级得分：跳过时每 1 点航行等级 3 分（只算航行轨）
    rebuildSailingPass: { id: "rebuildSailingPass", income: { coins: 2 }, passSailingVp: 3 },
    // 24 起城得分：拿着时每组成一座城市 4 分 + 任选学科前进 2 级
    rebuildCityScore: {
        id: "rebuildCityScore", income: { power: 3 },
        cityFound: { vp: 4, ships: 0 }, cityFoundLevels: 2,
    },
    // 25 聚落得分：跳过时每个聚落 1 分；特殊行动 1 把能多伸 1 格的铲子（改造完可就地建工坊）
    rebuildSettlementPass: { id: "rebuildSettlementPass", income: {}, passSettlementVp: 1, special: "settlementSpade" },
    // 26 公共行动得豆：拿着时每做一次公共行动 1 金币 + 1 颗能量豆（直接进碗 III）
    rebuildPublicBean: {
        id: "rebuildPublicBean", income: { tools: 1 },
        publicActionBonus: { coins: 1, beans: 1 },
    },
    // 27 创新板块少书：拿着时拿创新板块少付 1 本任选颜色的书
    rebuildInnovationDiscount: {
        id: "rebuildInnovationDiscount", income: { books: { gray: 1 } },
        innovationBookDiscount: 1,
    },
};

/** DIY 平衡版和官方不一样的地方（照开局工具）：只有"能量和金币"一块，收入的 2 金币改成 3 金币（编号 power4coins2 不变） */
export const DIY_BONUS_TILES: Partial<Record<BonusTileId, Partial<BonusTileDef>>> = {
    power4coins2: { income: { power: 4, coins: 3 } },
};

/** 这一局 id 这块回合奖励板块实际用的那一份：开了"DIY 平衡"（diyTiles）时盖上 DIY 版改过的项 */
export function bonusTileDef(id: BonusTileId, rules: TileRules = {}): BonusTileDef {
    const diy = rules.diyTiles === true ? DIY_BONUS_TILES[id] : undefined;
    return diy === undefined ? BONUS_TILES[id] : { ...BONUS_TILES[id], ...diy };
}

/** 基础游戏的 10 个回合奖励板块（顺序不能变：同一个种子开出来的局要和以前一样） */
export const BONUS_TILE_IDS: readonly BonusTileId[] = [
    "riverWorkshop", "scholarSend", "guildBuild", "bigBuildingsPass", "spadeAction",
    "bridgeAction", "levelAction", "schoolsPass", "power4coins2", "coins6",
];

/**
 * 过去与未来扩展的回合奖励板块。开了扩展才和基础的一起洗。
 * 一课一课往里加：效果做好了的才放进来（M6-2"时间旅行"，M6-3"桥""工坊"）
 */
export const EXPANSION_BONUS_TILE_IDS: readonly BonusTileId[] = ["timeTravelAction", "bridgePass", "workshopPass"];

/**
 * 船扩的回合奖励板块（7 块）：牌面是船扩的新图，和别的板块一起洗（77 版起；老存档洗牌时没有这 7 块）
 */
export const SHIP_BONUS_TILE_IDS: readonly BonusTileId[] = [
    "tradeMarkScholar", "competencyBook", "guildTools", "tradeMarkScore", "coloniseScore", "cityShip", "shipMoveBonus",
];

/** 拆城与重建扩展的回合奖励板块（DIY，玩家口述里的"跳过板块"，编号 21 ~ 27） */
export const REBUILD_BONUS_TILE_IDS: readonly BonusTileId[] = [
    "rebuildGuildScore", "rebuildBigBooks", "rebuildSailingPass", "rebuildCityScore",
    "rebuildSettlementPass", "rebuildPublicBean", "rebuildInnovationDiscount",
];

/** 所有回合奖励板块（基础 + 扩展 + 船扩 + 拆城扩），给格式检查用 */
export const ALL_BONUS_TILE_IDS: readonly BonusTileId[] = [
    ...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS, ...SHIP_BONUS_TILE_IDS, ...REBUILD_BONUS_TILE_IDS,
];

/**
 * 手上这块回合奖励板块每做一次公共行动额外给什么（拆城扩 26 公共行动得豆）：
 * 金币直接加，能量豆直接进碗 III
 */
export function publicActionBonusOf(p: PlayerState, rules: TileRules = {}): { coins: number; beans: number } {
    let coins = 0;
    let beans = 0;
    for (const tile of bonusTilesOf(p)) {
        const def = bonusTileDef(tile, rules).publicActionBonus;
        if (def === undefined) continue;
        coins += def.coins ?? 0;
        beans += def.beans ?? 0;
    }
    return { coins, beans };
}

/** 手上的回合奖励板块让拿创新板块少付几本任选颜色的书（拆城扩 27；博物学家两块板都算） */
export function innovationBookDiscountOf(p: PlayerState, rules: TileRules = {}): number {
    return bonusTilesOf(p).reduce((sum, tile) => sum + (bonusTileDef(tile, rules).innovationBookDiscount ?? 0), 0);
}