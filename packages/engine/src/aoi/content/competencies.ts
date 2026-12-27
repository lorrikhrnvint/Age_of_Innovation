// 12 种能力板块。每种 4 张，开局随机摆进创新展示板下方的 12 个格子。
// 拿板块时的学科奖励由"从展示区哪一格拿"决定（M1-5）；板块本身的效果写在 COMPETENCIES 里（M3-1）。
// 来源：规则书附录 VIII，和 Images 里的 14~25 号图核对过。
// COMPETENCIES 是官方规则书的版本；开了"DIY 平衡"（SetupOptions.diyTiles）时 DIY_COMPETENCIES 里写了的项盖掉官方的。
// 用 competencyDef 拿这局实际用的那一份。
import type { CompetencyId, Discipline, ExtraCompetencySlot, PlayerState, ResourceBundle, StructureType } from "../types.js";
import { COMPETENCY_SLOTS, DISCIPLINES } from "../constants.js";
import type { ScoreAction } from "./roundScores.js";
import type { TileRules } from "./tiles.js";

/** 顺序和图片编号 #1~#12 一样（Images 里的 14~25 号图） */
export const COMPETENCY_IDS: readonly CompetencyId[] = [
    "incomeBookPower", "bonusToolVpCoins", "passLowestScience", "incomeToolLevel",
    "bonusSpades", "tower", "incomeVpCoins", "passCityVp",
    "borderWorkshopVp", "actionPower4", "scholarVp", "annexes",
];

/**
 * 过去与未来扩展的能力板块。开了扩展时和上面 12 种混在一起洗，取前 12 种摆上展示区，剩下的这局不用。
 * 5 种全都做好了（M6-1"书和解锁"，M6-2"时间旅行、能量、工具"，M6-3 另外 3 种）：开了扩展是 17 种里拿掉 5 种
 */
export const EXPANSION_COMPETENCY_IDS: readonly CompetencyId[] = [
    "bookUnlock", "timeTravelPowerTool", "cityVpBook", "sailingTool", "actionGuildVpCoins",
];

/** 所有能力板块（基础 + 扩展），给格式检查、找板块效果用 */
export const ALL_COMPETENCY_IDS: readonly CompetencyId[] = [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS];

/**
 * 船扩的 7 种能力板块。和别的板块一起洗进展示区（12 个格子），洗不上的这局不用。
 * 张数和别的板块一样随人数（setup.ts 的 competencyCopies）
 */
export const SHIP_COMPETENCY_IDS: readonly CompetencyId[] = [
    "shipColonise", "shipPassBig", "shipSpecial", "shipGoodsPort",
    "shipPublicCoins", "shipTradeScore", "shipPassTrade",
];

/** 拆城与重建扩展的能力板块（DIY，编号 25 ~ 31）：只有开了这一项才进池子 */
export const REBUILD_COMPETENCY_IDS: readonly CompetencyId[] = [
    "rebuildButtonSpade", "rebuildFaith4", "rebuildBonusSwap", "rebuildExtraRoundScore",
    "rebuildNearbyScore", "rebuildSpadeSkip", "rebuildSailingSkip",
];

/** 引擎认识的每一种能力板块（基础 + 过去与未来 + 船扩 + 拆城扩）。格式检查、存档校验用，不代表这局桌上一定有 */
export const EVERY_COMPETENCY_IDS: readonly CompetencyId[] = [
    ...ALL_COMPETENCY_IDS, ...SHIP_COMPETENCY_IDS, ...REBUILD_COMPETENCY_IDS,
];

/** 开局摆放：把打乱后的板块按顺序放进 4 列，每列从上到下 3 格（多出来的不摆） */
export function layCompetencies(order: readonly CompetencyId[]): Record<Discipline, CompetencyId[]> {
    return {
        banking: order.slice(0, 3),
        law: order.slice(3, 6),
        engineering: order.slice(6, 9),
        medicine: order.slice(9, 12),
    };
}

/**
 * 船扩：展示板下面那块额外底版的 4 格。接着展示区没摆下的板块往后取 4 张，
 * 从左到右各放一格（第 1 格是银行、第 2 格法律、第 3 格工程、第 4 格医学，顺序同 DISCIPLINES）。
 * 池子里剩下的（24 种里第 17 种往后）这局不用
 */
export function layExtraCompetencies(order: readonly CompetencyId[]): ExtraCompetencySlot[] {
    return DISCIPLINES.flatMap((discipline, i): ExtraCompetencySlot[] => {
        const tile = order[COMPETENCY_SLOTS + i];
        return tile === undefined ? [] : [{ discipline, tile }];
    });
}

/** 一种能力板块的效果。没有的项不写 */
export interface CompetencyDef {
    id: CompetencyId;
    /** 收入阶段获得。灰色的书是任选颜色 */
    income?: ResourceBundle;
    /** 收入阶段任选学科前进几次（每次 1 级） */
    incomeLevels?: number;
    /** 拿到时立刻获得。spades 是一次带这么多把免费铲子的"改造并建造" */
    bonus?: ResourceBundle;
    /** 拿到时放一座中立建筑 */
    neutral?: StructureType;
    /** 拿到时得到几个中立附楼 */
    annexes?: number;
    /** 拿着这块板块时，每做一次 action 得 vp 分（和回合计分板块一样，只在行动阶段算） */
    action?: { action: ScoreAction; vp: number };
    /** pass 时得分：lowestScience 是最低那门学科的等级，cityTiles 是每个城市板块 2 分，
     *  bigBuildings 是沿河的宫殿 / 大学 / 船厂 / 纪念碑（含白色的）每座 2 分，
     *  tradeMarks 是 1 分再加上版图上自己每 3 个贸易标记 2 分（船扩） */
    pass?: "lowestScience" | "cityTiles" | "bigBuildings" | "tradeMarks";
    /** 特殊行动（每轮一次，不用付东西）：获得这些 */
    special?: ResourceBundle;
    /** 特殊行动：免费获得几艘帆船（照常放到码头旁边的河流格上）（船扩） */
    specialShips?: number;
    /** 特殊行动：免费获得几把铲子（改造并建造，缺的能付工具补）（拆城与重建 25 按钮铲） */
    specialSpades?: number;
    /** 特殊行动不算主行动：做完这回合还能做主行动（DIY 版「4 能量」改成的「6 能量」） */
    specialFree?: boolean;
    /** 拿到时拿 1 个时间旅行板块并放下（过去与未来扩展） */
    chrono?: true;
    /** 每组成一座城市获得这些（灰色的书要选颜色）（过去与未来扩展"建城"） */
    city?: ResourceBundle;
    /** 航行范围一直加这么多，不动航行轨（过去与未来扩展"航运"） */
    sailingBonus?: number;
    /** 特殊行动：自己每座行会获得这些（过去与未来扩展"行会收入"） */
    specialPerGuild?: ResourceBundle;
    /** 用 1 艘帆船抵掉工坊的建造费用时得几分（船扩"殖民得分"） */
    shipPayVp?: number;
    /** 每做一次公共行动（书本行动、能量行动，含船扩的 3 个 4 能量行动）得几金币（船扩） */
    publicActionCoins?: number;
    /** 在别人的建筑上放贸易标记时另外得几分：大建筑（大学 / 宫殿 / 船厂 / 纪念碑）和小建筑各几分（船扩） */
    tradeMarkVp?: { big: number; small: number };
    /** 拿到时给几个码头标记：有临河建筑就立刻压上去，没有就先记着、等建出临河建筑时补（船扩"箱子码头船"） */
    dockMarks?: number;
    /** 拿到时给几艘帆船（照常放到码头旁边的河流格上）（船扩"箱子码头船"） */
    ships?: number;
    /** 学科奖励阶段学科等级一直视为多几级（拆城与重建 26「+4 信仰奖励」），和派系数值表的 scienceBonusLevels 一样用 */
    scienceBonusLevels?: number;
    /** 拿到时立刻把自己手上的回合奖励板块与公共区 1 块交换（拆城与重建 27） */
    bonusSwap?: true;
    /** 按回合计分板得分时再得「该分数 -1」（拆城与重建 28；"每推进 1 级学科 1 分"那种不给） */
    extraRoundScore?: true;
    /** 紧邻其他玩家的格子上建 / 升级建筑时，按相邻的不同玩家数得分（拆城与重建 29） */
    nearbyPlayerVp?: true;
    /** pass 时按 5 个条件各 2 分：spade 是改造轨那 5 条、sailing 是航行轨那 5 条（拆城与重建 30、31） */
    passConditions?: "spade" | "sailing";
}

export const COMPETENCIES: Record<CompetencyId, CompetencyDef> = {
    incomeBookPower: { id: "incomeBookPower", income: { books: { gray: 1 }, power: 1 } },
    bonusToolVpCoins: { id: "bonusToolVpCoins", bonus: { tools: 1, vp: 5, coins: 2 } },
    passLowestScience: { id: "passLowestScience", pass: "lowestScience" },
    incomeToolLevel: { id: "incomeToolLevel", income: { tools: 1 }, incomeLevels: 1 },
    bonusSpades: { id: "bonusSpades", bonus: { spades: 2 } },
    tower: { id: "tower", neutral: "tower", income: { power: 2, coins: 2 } },
    incomeVpCoins: { id: "incomeVpCoins", income: { vp: 3, coins: 2 } },
    passCityVp: { id: "passCityVp", pass: "cityTiles" },
    borderWorkshopVp: { id: "borderWorkshopVp", action: { action: "borderWorkshop", vp: 3 } },
    actionPower4: { id: "actionPower4", special: { power: 4 } },
    scholarVp: { id: "scholarVp", action: { action: "scholar", vp: 2 } },
    annexes: { id: "annexes", annexes: 2 },
    bookUnlock: { id: "bookUnlock", bonus: { books: { gray: 1 }, unlocks: 1 } },
    timeTravelPowerTool: { id: "timeTravelPowerTool", bonus: { power: 6, tools: 1 }, chrono: true },
    cityVpBook: { id: "cityVpBook", city: { vp: 4, books: { gray: 1 } } },
    sailingTool: { id: "sailingTool", bonus: { tools: 1 }, sailingBonus: 1 },
    actionGuildVpCoins: { id: "actionGuildVpCoins", specialPerGuild: { vp: 1, coins: 1 } },
    // ---- 船扩 ----
    shipColonise: { id: "shipColonise", shipPayVp: 3 },
    shipPassBig: { id: "shipPassBig", pass: "bigBuildings" },
    shipSpecial: { id: "shipSpecial", specialShips: 1 },
    shipGoodsPort: { id: "shipGoodsPort", bonus: { boxes: 3 }, ships: 1, dockMarks: 1 },
    shipPublicCoins: { id: "shipPublicCoins", publicActionCoins: 2 },
    shipTradeScore: { id: "shipTradeScore", tradeMarkVp: { big: 2, small: 1 } },
    shipPassTrade: { id: "shipPassTrade", pass: "tradeMarks" },
    // ---- 拆城与重建扩展（DIY，编号 25 ~ 31）----
    // 25 按钮铲：特殊行动得 1 把铲子
    rebuildButtonSpade: { id: "rebuildButtonSpade", specialSpades: 1 },
    // 26 +4 信仰奖励：每大轮学科奖励阶段学科等级视为 +4
    rebuildFaith4: { id: "rebuildFaith4", scienceBonusLevels: 4 },
    // 27 回合奖励板块：拿到时立刻与公共区的一块交换（见 rebuild.ts 的 bonusSwapDecisions）
    rebuildBonusSwap: { id: "rebuildBonusSwap", bonusSwap: true },
    // 28 额外得分：按回合计分板得分时再得「该分数 -1」（第 6 轮那块也算）
    rebuildExtraRoundScore: { id: "rebuildExtraRoundScore", extraRoundScore: true },
    // 29 附近得分：紧邻其他玩家的格子上建 / 升级建筑，按相邻的不同玩家数得分
    rebuildNearbyScore: { id: "rebuildNearbyScore", nearbyPlayerVp: true },
    // 30 铲跳过得分：大建筑 2、行会 3、常驻学者 4、创新板块 2、改造等级 2，各 2 分
    rebuildSpadeSkip: { id: "rebuildSpadeSkip", passConditions: "spade" },
    // 31 航跳过得分：学院 3、工坊 7、某学科 12 级、桥 3、航行等级 3，各 2 分
    rebuildSailingSkip: { id: "rebuildSailingSkip", passConditions: "sailing" },
};

/** DIY 平衡版和官方不一样的地方（照开局工具）：「4 能量」改成 6 能量，用完立即再做 1 个行动（编号 actionPower4 不变） */
export const DIY_COMPETENCIES: Partial<Record<CompetencyId, Partial<CompetencyDef>>> = {
    actionPower4: { special: { power: 6 }, specialFree: true },
};

/** 这一局 id 这种能力板块实际用的那一份：开了"DIY 平衡"（diyTiles）时盖上 DIY 版改过的项 */
export function competencyDef(id: CompetencyId, rules: TileRules = {}): CompetencyDef {
    const diy = rules.diyTiles === true ? DIY_COMPETENCIES[id] : undefined;
    return diy === undefined ? COMPETENCIES[id] : { ...COMPETENCIES[id], ...diy };
}

/**
 * 每做一次公共行动（书本行动、能量行动，含船扩的 3 个 4 能量行动）手上各块能力板块一共给几金币。
 * 船扩「公共行动金币」
 */
export function publicActionCoins(p: PlayerState): number {
    return p.competencies.reduce((sum, id) => sum + (COMPETENCIES[id].publicActionCoins ?? 0), 0);
}

/** 手上各块能力板块一共让学科奖励阶段的学科等级多几级（拆城与重建 26「+4 信仰奖励」） */
export function competencyScienceBonusLevels(p: PlayerState): number {
    return p.competencies.reduce((sum, id) => sum + (COMPETENCIES[id].scienceBonusLevels ?? 0), 0);
}

/** 手里有没有「额外得分」（拆城与重建 28）：按回合计分板得分时再得「该分数 -1」 */
export function hasExtraRoundScore(p: PlayerState): boolean {
    return p.competencies.some((id) => COMPETENCIES[id].extraRoundScore === true);
}

/** 手里有没有「附近得分」（拆城与重建 29）：紧邻其他玩家的格子上建 / 升级建筑时按不同玩家数得分 */
export function hasNearbyScore(p: PlayerState): boolean {
    return p.competencies.some((id) => COMPETENCIES[id].nearbyPlayerVp === true);
}

/** 手里所有「跳过得分」条件板块的种类（拆城与重建 30 铲、31 航） */
export function competencyPassConditions(p: PlayerState): ("spade" | "sailing")[] {
    const out: ("spade" | "sailing")[] = [];
    for (const id of p.competencies) {
        const kind = COMPETENCIES[id].passConditions;
        if (kind !== undefined && !out.includes(kind)) out.push(kind);
    }
    return out;
}
