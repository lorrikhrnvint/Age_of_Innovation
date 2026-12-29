// 书本行动：编号，和每个行动直接拿到什么。要玩家选的、要放的（学科前进、铲子、放工坊、升行会）在 bookActions.ts 里排成决策。
import type { BookActionId, ResourceBundle, SetupOptions } from "../types.js";

/**
 * 开局的"DIY 平衡"开关里管板块的那一项（SetupOptions.diyTiles）。
 * 能力板块、回合奖励板块、宫殿板块、书本行动都照派系的做法：官方的表不动，
 * 另写一张"DIY 版改了哪些项"的表，用一个函数按这一项取这局实际用的那一份
 */
export type TileRules = Pick<SetupOptions, "diyTiles">;

export const BOOK_ACTION_IDS: readonly BookActionId[] = [
    "power5", "levels2", "coins6", "freeGuild", "guildVp", "spade3",
];

/** 过去与未来扩展的书本行动。开了扩展才和基础的一起洗，翻开 3 个 */
export const EXPANSION_BOOK_ACTION_IDS: readonly BookActionId[] = ["scholar1", "workshopVp", "freeWorkshop"];

/** 船扩的书本行动（69 版起）：和别的书本行动一起洗，照常翻开 3 个 */
export const SHIP_BOOK_ACTION_IDS: readonly BookActionId[] = ["shipMove2", "tradeMarkVp", "shipPlusAnnex"];

/** 拆城与重建扩展的书本行动（DIY，编号 13 ~ 21）：只有开了这一项才进池子，翻开 3 个 */
export const REBUILD_BOOK_ACTION_IDS: readonly BookActionId[] = [
    "rebuildScholarVp", "rebuildFreeWorkshop", "rebuildTrackVp", "rebuildBridgeSpade", "rebuildTravelPower",
    "rebuildCoinAnnex", "rebuildCityCopy", "rebuildToolThree", "rebuildSailingSpade",
];

/**
 * 洗书本行动时的互斥：tradeMarkVp（2 书：每个贸易标记 1 分）不能和"按建筑得分"的两块
 * （guildVp 每个行会 2 分、workshopVp 每座工坊 1 分）同时出现在这一局——按玩家口述写进代码里
 */
export const BOOK_ACTION_CONFLICTS: Partial<Record<BookActionId, readonly BookActionId[]>> = {
    tradeMarkVp: ["guildVp", "workshopVp"],
    guildVp: ["tradeMarkVp"],
    workshopVp: ["tradeMarkVp"],
};

/** 所有书本行动（基础 + 扩展 + 船扩 + 拆城扩），给格式检查用 */
export const ALL_BOOK_ACTION_IDS: readonly BookActionId[] = [
    ...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS, ...SHIP_BOOK_ACTION_IDS, ...REBUILD_BOOK_ACTION_IDS,
];

/** 一个书本行动直接拿到的东西。没有的项不写 */
export interface BookActionDef {
    /** 做了就拿 */
    gain?: ResourceBundle;
    /** 自己地图上每座行会另拿这些 */
    perGuild?: ResourceBundle;
    /** 自己地图上每座工坊另拿这些 */
    perWorkshop?: ResourceBundle;
    /** 版图上自己每放一个贸易标记另拿这些（船扩 tradeMarkVp） */
    perMark?: ResourceBundle;
    /** 拿几艘帆船（船扩 shipPlusAnnex）：有码头就紧接着放下水 */
    ships?: number;
    /** 拿几个附楼（船扩 shipPlusAnnex） */
    annexes?: number;
    /** 版图上自己的每艘帆船各能走几格（船扩 shipMove2）：固定这么多步，不看航行等级、不能付能量多走 */
    shipsMove?: number;
    /** 自己每名常驻学者（学科版图上压着自己的人）另拿这些（拆城与重建 13） */
    perResidentScholar?: ResourceBundle;
    /** 做了立刻免费建 1 座工坊，缺的铲子按改造等级用工具补（拆城与重建 14） */
    freeWorkshopNow?: true;
    /** 航行轨每 1 级、改造轨（terraforming）每 1 级各拿这些（拆城与重建 15；只算轨本身，能力板块 / 派系 / 板块给的 +1 都不算） */
    perTrackLevel?: { sailing?: ResourceBundle; terraforming?: ResourceBundle };
    /** 1 座桥 + 这么多把免费铲，顺序自选（拆城与重建 16） */
    bridgeAndSpades?: number;
    /** 1 个时间旅行标记（拆城与重建 17：另配 gain 里的 4 能量） */
    travelMark?: true;
    /** 挑一张自己已有的城市板块，领「牌面分数 -minus」和它的资源（拆城与重建 19） */
    cityTileCopy?: { minus: number };
    /** 选这么多门各不相同的学科各前进 1 级（拆城与重建 20） */
    scienceThree?: number;
    /** 航行轨前进这么多级（照常拿这一格的奖励）+ 这么多把免费铲，顺序自选（拆城与重建 21） */
    sailingAndSpades?: { levels: number; spades: number };
}

/** 官方规则书。编号里的数字是官方的数值（coins6 在 DIY 版是 7 金币，编号不变） */
export const BOOK_ACTIONS: Record<BookActionId, BookActionDef> = {
    power5: { gain: { power: 5 } },
    levels2: {},
    coins6: { gain: { coins: 6 } },
    freeGuild: {},
    guildVp: { perGuild: { vp: 2 } },
    spade3: {},
    // 过去与未来扩展
    scholar1: { gain: { scholars: 1 } },
    workshopVp: { perWorkshop: { vp: 1 } },
    freeWorkshop: {},
    // 船扩
    shipMove2: { shipsMove: 2 },       // 1 书：每艘帆船固定走最多 2 步
    tradeMarkVp: { perMark: { vp: 1 } }, // 2 书：每个贸易标记 1 分
    shipPlusAnnex: { ships: 1, annexes: 1 }, // 3 书：1 艘帆船 + 1 个附楼
    // ---- 拆城与重建扩展（DIY，13 ~ 21）----
    rebuildScholarVp: { perResidentScholar: { vp: 1 } },        // 13：常驻学者每名 1 分
    rebuildFreeWorkshop: { freeWorkshopNow: true },              // 14：免费建 1 座工坊，缺的铲子用工具补
    rebuildTrackVp: {                                            // 15：航海等级、改造等级每级 1 分 1 金币
        perTrackLevel: { sailing: { vp: 1, coins: 1 }, terraforming: { vp: 1, coins: 1 } },
    },
    rebuildBridgeSpade: { bridgeAndSpades: 1 },                  // 16：1 座桥 + 1 把免费铲，顺序自选
    rebuildTravelPower: { gain: { power: 4 }, travelMark: true }, // 17：1 个时间旅行标记 + 4 能量
    rebuildCoinAnnex: { gain: { coins: 1 }, annexes: 1 },        // 18：1 金币 + 1 个附楼
    rebuildCityCopy: { cityTileCopy: { minus: 2 } },             // 19：城市板块分数 -2 + 它的资源
    rebuildToolThree: { gain: { tools: 1 }, scienceThree: 3 },   // 20：1 工具 + 3 门不同学科各 1 级
    rebuildSailingSpade: { sailingAndSpades: { levels: 1, spades: 1 } }, // 21：航行 +1 + 1 把免费铲，顺序自选
};

/** DIY 平衡版和官方不一样的书本行动（照开局工具）：2 本书换 7 金币；行会得分先得 1 分 */
export const DIY_BOOK_ACTIONS: Partial<Record<BookActionId, BookActionDef>> = {
    coins6: { gain: { coins: 7 } },
    guildVp: { gain: { vp: 1 }, perGuild: { vp: 2 } },
};

/** 这一局 id 这个书本行动实际用的那一份：开了"DIY 平衡"（diyTiles）或船扩（ships，规则书带锚修改 2书7钱、2书1+2分/公会）时用新版数值 */
export function bookActionDef(id: BookActionId, rules: TileRules & Pick<SetupOptions, "ships"> = {}): BookActionDef {
    return (rules.diyTiles === true || rules.ships === true ? DIY_BOOK_ACTIONS[id] : undefined) ?? BOOK_ACTIONS[id];
}
