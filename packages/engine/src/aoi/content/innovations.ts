// 18 种创新板块（过去与未来扩展再加 3 种）。开局按人数摆在创新展示区的上半部分（layInnovations），研发时付书（没建宫殿再加 5 金币）拿走。
// 两套数值：INNOVATIONS 是 DIY 平衡版（你给的新版板块截图，开了"DIY 平衡"开关才用）；
// Images 里 85~102 号扫描图是基础版（规则书附录里的数值，不开 DIY 开关时用），有 11 块和 DIY 不一样，写在 INNOVATIONS_BASE 里。
// innovationDef(id, options) 按开关挑哪一套。
import { DISCIPLINES } from "../constants.js";
import type { BookColor, InnovationId, InnovationSpace, ResourceBundle, SetupOptions, StructureType } from "../types.js";

/** 顺序和图片编号 85~102 一样 */
export const INNOVATION_IDS: readonly InnovationId[] = [
    "palace", "colleges", "workshop", "libraries", "steel", "school",
    "university", "monument", "guild", "deusExMachina", "tradingRoutes", "professors",
    "communications", "architecture", "steamPower", "leagueOfCities", "sewerage", "census",
];

/** 过去与未来扩展的 3 块创新板块（只有一个版本，开不开"DIY 平衡"都一样）。开了扩展才和基础的一起洗 */
export const EXPANSION_INNOVATION_IDS: readonly InnovationId[] = ["ponteVecchio", "metropolis", "constitution"];

/**
 * 船扩 DIY 新增的创新板块（编号从 22 起，官方 1~21 已占）。80 版起是这 5 块：
 * 22 船坞、23 地标、24 贸易联盟、25 贸易船队、26 小额豁免。
 * 规则照基础创新板块：开局洗进展示区、研发付书、每人最多 3 块、没建宫殿多付 5 金币
 */
export const SHIP_INNOVATION_IDS: readonly InnovationId[] = [
    "dockyard", "landmark", "tradeLeague", "tradeFleet", "smallExemption",
];

/** 80 版起从船扩里删掉的 5 块（原来的 26~30：前哨、水路运输、科学交流、灯塔、迁都）：只给老存档重放用。
 *  26 号已经改给小额豁免了，这几块只按 id 认得，不再占号；82 版起挪进了"拆城与重建"扩展（编号 27~31） */
export const SHIP_INNOVATION_IDS_OLD: readonly InnovationId[] = [
    "outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
];

/**
 * 拆城与重建扩展（自制，纸质板件）的 9 块创新板块，编号 27 ~ 35：
 * 27 前哨、28 水路运输、29 科学交流、30 灯塔、31 迁都（这 5 块原来在船扩里，80 版起挪到这里）、
 * 32 经贸合作、33 三线建设、34 城市建设、35 时间旅行。
 * 开了 options.rebuild 才和基础、扩展的板块一起洗
 */
export const REBUILD_INNOVATION_IDS: readonly InnovationId[] = [
    "outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
    "tradeCooperation", "threeLine", "cityBuild", "timeTravel",
];

/** 79 版及更早的局里船扩洗的那 9 块（22~30） */
export const SHIP_INNOVATION_IDS_LEGACY: readonly InnovationId[] = [
    "dockyard", "landmark", "tradeLeague", "tradeFleet",
    ...SHIP_INNOVATION_IDS_OLD,
];

/** 所有创新板块（基础 + 船扩新增 + 拆城新增 + 扩展） */
export const ALL_INNOVATION_IDS: readonly InnovationId[] = [
    ...INNOVATION_IDS, ...SHIP_INNOVATION_IDS,
    ...REBUILD_INNOVATION_IDS.filter((id) => !SHIP_INNOVATION_IDS_OLD.includes(id)),
    ...SHIP_INNOVATION_IDS_OLD, ...EXPANSION_INNOVATION_IDS,
];

// ---------- 展示区 ----------

/** 每门学科一列放几格：2 / 3 / 4 / 5 人 1 / 2 / 2 / 3 格 */
const ROWS_PER_COLUMN: Record<number, number> = { 2: 1, 3: 2, 4: 2, 5: 3 };

/**
 * 按人数排出展示区每一格的书费，从上到下：
 *  1. 2、4 人局最上面两格，各跨两列：银行 2 + 法律 2 + 任选 1、工程 2 + 医学 2 + 任选 1
 *  2. 然后一门学科一列（银行那一列从上到下，然后法律……），每格：这门学科 2 本 + 任选 3 本。
 *     每列几格看人数：2 / 3 / 4 / 5 人 1 / 2 / 2 / 3 格
 * 2 / 3 / 4 / 5 人一共 6 / 8 / 10 / 12 格
 */
export function innovationCosts(playerCount: number): Partial<Record<BookColor, number>>[] {
    const costs: Partial<Record<BookColor, number>>[] = [];
    if (playerCount === 2 || playerCount === 4) {
        costs.push({ banking: 2, law: 2, gray: 1 }, { engineering: 2, medicine: 2, gray: 1 });
    }
    const rows = ROWS_PER_COLUMN[playerCount] ?? 2;
    for (const d of DISCIPLINES) {
        for (let i = 0; i < rows; i++) costs.push({ [d]: 2, gray: 3 });
    }
    return costs;
}

/** 开局摆放：把洗好的 18 块按顺序放进每一格，多出来的收回盒子 */
export function layInnovations(order: readonly InnovationId[], playerCount: number): InnovationSpace[] {
    return innovationCosts(playerCount).map((books, i) => ({ tile: order[i], books, takenBy: null }));
}

// ---------- 效果 ----------

/**
 * 拿到时按自己地图上（或者手上）的东西数一个数：
 *  - school / workshop：几座学校 / 工坊（中立的也算）
 *  - cityTile：几个城市板块
 *  - topTwoLevels：等级最高的两门学科加起来几级
 *  - bridge：几座桥连着自己的建筑（一头连着就算）
 *  - group：建筑分成几组（直接相邻、过桥连在一起的算一组）
 *  - building：一共几座建筑
 *  - largestGroup：最大一组有几座建筑（分组和上面一样）（过去与未来扩展"大都会"）
 *  - power：自己所有建筑的能量值加起来（附楼 +1）（过去与未来扩展"宪法"）
 *  - landmark（船扩 23 地标）：大学 / 要塞（palace）/ 船厂 / 纪念碑 一共几座（中立的也算）
 *  - marks（船扩 24 贸易联盟）：自己放在版图上的贸易标记一共几个
 *  - edge（船扩 26 前哨）：建在版图边缘（邻居不足 6 格）的格子上的建筑几座（一格两座都算）
 *  - span（船扩 27 水路运输）：自己最远的两座建筑之间要走几格（相邻算 1 格，不管地形）
 *  - inland（拆城扩 33 三线建设）：建在内陆（不沿海，格子 6 个邻居都在版图内）上的建筑几座（一格两座都算）
 */
export type InnovationCount =
    | "school" | "workshop" | "cityTile" | "topTwoLevels" | "bridge" | "group" | "building" | "largestGroup" | "power"
    | "landmark" | "marks" | "edge" | "span" | "exemptMarks" | "inland";

/** 一种创新板块的效果。没有的项不写 */
export interface InnovationDef {
    id: InnovationId;
    /** 收入阶段获得 */
    income?: ResourceBundle;
    /** 拿到时立刻获得（灰色的书要选颜色） */
    bonus?: ResourceBundle;
    /** 拿到时放一座中立建筑 */
    neutral?: StructureType;
    /**
     * 拿到时的其他效果：
     *  - competency：拿一块能力板块（照常按位置拿学科奖励）
     *  - levelsEach：每门学科前进 levels 级
     *  - levelsPerShape：地图上有几种不同形状的建筑，就任选学科前进几次，每次 1 级
     *  - tracks：航行轨、改造轨各免费前进 1 格，照常拿奖励
     *  - powerTokens：碗 III 里加 tokens 个能量指示物
     *  - whiteBridge：免费建一座白桥（不占自己 3 座桥的名额）（过去与未来扩展"老桥"）
     *  - scienceSwap：任选两门没到 12 级的学科对调数值（船扩 28 科学交流）
     *  - fleet：航行轨 +1 级、多 2 艘帆船（船位上限也 +2）、再挑一格放一个码头（船扩 25 贸易船队）
     *  - relocateCapital：拿到后自己的要塞所在的城市只要 3 格，拿城市板块再 +2 分（船扩 30 迁都）
     */
    bonusExtra?: "competency" | "levelsEach" | "levelsPerShape" | "tracks" | "powerTokens" | "whiteBridge"
        | "scienceSwap" | "fleet" | "relocateCapital";
    /** 拿到时给几个中立附楼（船扩 29 灯塔在 80 版以前：2 个；拆城扩 34 城市建设：1 个） */
    annexes?: number;
    /**
     * 拿到时立刻做一次"改造并建造"，带这么多把免费铲子（可以分开用，盖工坊只能在第一铲那格选）。
     * 拆城扩 30 灯塔：3 把。0 或不写就是不排这个决策
     */
    buildSpades?: number;
    /** 拿到时免费建几座桥（91 版起用自己的桥，占自己 3 座桥的名额）：拆城扩 34 城市建设 2 座 */
    bridges?: number;
    /** 拿到时挑一张自己已有的城市板块，领它的分数和资源（不拿钥匙、不触发建城计分）：拆城扩 34 城市建设 */
    chooseCityTile?: true;
    /**
     * 拿到时免费放一座建筑到"任意一格自家家园地形"上（不用可达范围、不用改造）：
     * 船扩 29 灯塔的白色灯塔（neutral：中立建筑，不从规划板上拿）
     */
    place?: { structure: StructureType; neutral?: boolean };
    /** powerTokens 加几个能量指示物（宫殿：DIY 版 3 个，基础版 2 个） */
    tokens?: number;
    /** levelsEach 每门学科前进几级（机械神：DIY 版 2 级，基础版扭转乾坤 1 级） */
    levels?: number;
    /**
     * 拿到时按数出来的数得分：each 是每个几分；
     * tiers 是分档，从高到低写 [至少几个, 得几分]，够哪一档拿哪一档，一档都不够不得分
     */
    points?: { count: InnovationCount; each?: number; tiers?: [number, number][] };
    /**
     * 拿到时按"每种建筑各几座"得分（拆城扩 32 经贸合作：宫殿、大学每座 6 分，行会每座 3 分）。
     * 数是自己版图上的建筑，中立的也算，拆过的格子两座都算
     */
    pointsByStructure?: Partial<Record<StructureType, number>>;
    /** pass 时：数自己地图上有几座 building，每座 each 分，或者按分档得分（写法和 points 一样） */
    pass?: { building: StructureType; each?: number; tiers?: [number, number][] };
    /** pass 时：自己在学科版图上的常驻学者每名几分（船扩 28 科学交流：每名 1 分） */
    passScholars?: number;
    /** 特殊行动（每轮一次，不用付东西）：获得这些 / 一次带这么多把免费铲子的改造并建造 / 拿几艘帆船 */
    special?: {
        gain?: ResourceBundle; spades?: number; ships?: number;
        /** 船扩 25 贸易船队：特殊行动是"船只移动"（每轮一次） */
        shipMove?: boolean;
        /** 船扩 30 迁都：特殊行动是"把自己的要塞和工坊换个位置"（每轮一次） */
        swapBuilding?: boolean;
        /** 拆城扩 35 时间旅行：特殊行动是"拿 1 个时间旅行标记放到一格地形上"（每轮一次） */
        travelMark?: boolean;
    };
    /**
     * 老桥（过去与未来扩展）：组城时自己的每座桥算能量值 1（不算座数）；
     * 每组成一座城市，城里的每座桥（至少一头是这座城市的建筑，另一头是空地也算）：coins 金币、任选一门学科前进 levels 级
     */
    bridgeCity?: { coins: number; levels: number };
}

export const INNOVATIONS: Record<InnovationId, InnovationDef> = {
    palace: { id: "palace", neutral: "palace", bonusExtra: "powerTokens", tokens: 3, income: { power: 6 } },
    colleges: { id: "colleges", points: { count: "school", each: 6 } },
    workshop: { id: "workshop", neutral: "workshop", bonus: { tools: 1 }, income: { tools: 3 } },
    libraries: { id: "libraries", points: { count: "topTwoLevels", each: 1 } },
    steel: { id: "steel", points: { count: "bridge", each: 6 } },
    school: { id: "school", neutral: "school", bonusExtra: "competency" },
    university: { id: "university", neutral: "university", income: { vp: 1, scholars: 1 } },
    monument: { id: "monument", neutral: "monument", bonus: { vp: 7 } },
    guild: { id: "guild", neutral: "guild", bonus: { coins: 3 }, income: { coins: 6 } },
    deusExMachina: { id: "deusExMachina", bonusExtra: "levelsEach", levels: 2, special: { spades: 1 } },
    tradingRoutes: { id: "tradingRoutes", pass: { building: "guild", tiers: [[4, 10], [3, 7], [2, 5], [1, 3]] } },
    professors: { id: "professors", special: { gain: { scholars: 1, vp: 3 } } },
    communications: { id: "communications", points: { count: "group", each: 3 } },
    architecture: { id: "architecture", bonus: { vp: 10 }, bonusExtra: "levelsPerShape" },
    steamPower: { id: "steamPower", bonus: { scholars: 1 }, bonusExtra: "tracks" },
    leagueOfCities: { id: "leagueOfCities", points: { count: "cityTile", each: 6 } },
    sewerage: { id: "sewerage", points: { count: "workshop", each: 2 } },
    census: { id: "census", points: { count: "building", tiers: [[13, 24], [11, 18], [9, 12]] } },
    // 过去与未来扩展
    ponteVecchio: { id: "ponteVecchio", bonusExtra: "whiteBridge", bridgeCity: { coins: 2, levels: 2 } },
    metropolis: { id: "metropolis", points: { count: "largestGroup", tiers: [[8, 24], [7, 18], [6, 12]] } },
    constitution: { id: "constitution", points: { count: "power", each: 1 } },
    // 船扩 DIY 新增（编号 22 ~ 26，官方 1~21 已占；原来的 26~30 已删，见下面那段）
    dockyard: { id: "dockyard", neutral: "shipyard", special: { ships: 1 } },
    landmark: { id: "landmark", points: { count: "landmark", each: 6 } },
    tradeLeague: { id: "tradeLeague", points: { count: "marks", tiers: [[12, 24], [9, 18], [6, 12]] } },
    smallExemption: { id: "smallExemption", points: { count: "exemptMarks", each: 3 } },
    // 80 版起从船扩里删掉的 5 块：新局不再洗进船扩，只留给 79 版及更早的存档重放；82 版起归"拆城与重建"扩展
    outpost: { id: "outpost", points: { count: "edge", tiers: [[7, 24], [5, 18], [3, 12]] } },
    waterTransport: { id: "waterTransport", points: { count: "span", tiers: [[12, 24], [10, 18], [8, 12]] } },
    scienceExchange: { id: "scienceExchange", bonusExtra: "scienceSwap", passScholars: 1 },
    // 拆城扩 30 灯塔：白色灯塔 + 一次带 3 把免费铲子的改造并建造（原来给 2 个附楼，玩家 12-27 改掉）
    lighthouse: { id: "lighthouse", place: { structure: "tower", neutral: true }, buildSpades: 3, income: { power: 2, coins: 2 } },
    tradeFleet: { id: "tradeFleet", bonusExtra: "fleet", special: { shipMove: true } },
    relocation: { id: "relocation", bonusExtra: "relocateCapital", special: { swapBuilding: true } },
    // 拆城与重建扩展新增的 4 块（编号 32 ~ 35）
    tradeCooperation: { id: "tradeCooperation", pointsByStructure: { palace: 6, university: 6, guild: 3 } },
    threeLine: { id: "threeLine", points: { count: "inland", tiers: [[6, 24], [5, 18], [4, 12]] } },
    cityBuild: { id: "cityBuild", annexes: 1, bridges: 2, chooseCityTile: true },
    timeTravel: { id: "timeTravel", special: { travelMark: true } },
};

/**
 * 基础版和 DIY 版数值不一样的创新板块（照 Images 里 85~102 号扫描图，和规则书的创新板块附录一样）。
 * 没列出来的两版完全一样。不开"DIY 平衡"开关时，这些块盖掉上面 INNOVATIONS 里的同名项。
 */
export const INNOVATIONS_BASE: Partial<Record<InnovationId, InnovationDef>> = {
    colleges: { id: "colleges", points: { count: "school", each: 5 } },
    palace: { id: "palace", neutral: "palace", bonusExtra: "powerTokens", tokens: 2, income: { power: 4 } },
    workshop: { id: "workshop", neutral: "workshop", income: { tools: 3 } },
    steel: { id: "steel", points: { count: "bridge", tiers: [[3, 18], [2, 12], [1, 8]] } },
    university: { id: "university", neutral: "university", income: { vp: 2 } },
    guild: { id: "guild", neutral: "guild", income: { coins: 5 } },
    deusExMachina: { id: "deusExMachina", bonus: { books: { gray: 1 } }, bonusExtra: "levelsEach", levels: 1, special: { spades: 1 } },
    tradingRoutes: { id: "tradingRoutes", pass: { building: "guild", each: 2 } },
    communications: { id: "communications", points: { count: "group", tiers: [[6, 18], [5, 12], [4, 8]] } },
    leagueOfCities: { id: "leagueOfCities", points: { count: "cityTile", each: 5 } },
    census: { id: "census", points: { count: "building", tiers: [[11, 18], [9, 12], [7, 8]] } },
};

/** 这一局碰过任何一个 DIY 包：DIY@洛瑞（diyBalance）或者 DIY@pyc（diyFactions 只有开了 pyc 才写） */
export function anyDiy(options: Pick<SetupOptions, "diyBalance" | "diyFactions">): boolean {
    return options.diyBalance === true || options.diyFactions !== undefined;
}

/**
 * 这一局 tile 这块创新板块实际用的那一份：开了"DIY 平衡"用 DIY 版，否则用基础版。
 * 例外：高等学院（学院）只要碰过任何一个 DIY 包，就按 DIY 版的每座学校 6 分算（玩家判定）；
 * 只开 DIY@pyc 时板块图还是基础版的「学院」，所以名字仍是基础版那个，只有分数跟 DIY 版走。
 */
export function innovationDef(tile: InnovationId, options: Pick<SetupOptions, "diyBalance" | "diyFactions">): InnovationDef {
    if (options.diyBalance === true) return INNOVATIONS[tile];
    if (tile === "colleges" && anyDiy(options)) return INNOVATIONS[tile];
    return INNOVATIONS_BASE[tile] ?? INNOVATIONS[tile];
}