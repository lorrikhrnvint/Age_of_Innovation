// 规则常量。每个数字后面注明来源，方便以后核对规则书。

import { bookActionModule, powerActionModule, registeredPowerActions } from "./tileExtension.js";
import type {
    BookActionId, BuildingType, Discipline, DraftCategory, OfficialBookActionId, OfficialPowerActionId,
    PowerActionId, PowerBowls, ResourceBundle, StructureType, Terrain, TerrainCode,
} from "./types.js";

/** 地形轮（terraforming circle）顺序，首尾相连。来源：规则书"改造"一节 */
export const TERRAIN_WHEEL: readonly Terrain[] = [
    "desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland",
];

/** 地图文件里的地形代码 */
export const TERRAIN_BY_CODE: Record<TerrainCode, Terrain> = {
    D: "desert", P: "plains", S: "swamp", L: "lake", F: "forest", M: "mountain", W: "wasteland",
};

export const DISCIPLINES: readonly Discipline[] = ["banking", "law", "engineering", "medicine"];

/** 建筑的能量值：用于组成城市和吸能。来源：规则书"能量值"；船厂（船扩）按船厂面板写的是 3 */
export const STRUCTURE_POWER: Record<StructureType, number> = {
    workshop: 1, guild: 2, school: 2, university: 3, palace: 3, tower: 2, monument: 4, shipyard: 3,
};

/** 建造与升级费用。来源：规则书 Phase II；船厂：船扩说明"4 工具 6 金币把行会升成船厂" */
export const BUILD_WORKSHOP_COST: ResourceBundle = { tools: 1, coins: 2 };
export const UPGRADE_COST: Record<"guild" | "guildWithNeighbor" | "palace" | "school" | "university" | "shipyard", ResourceBundle> = {
    guild: { tools: 2, coins: 6 },
    guildWithNeighbor: { tools: 2, coins: 3 }, // 工坊旁边有别家建筑时
    palace: { tools: 4, coins: 6 },
    school: { tools: 3, coins: 5 },
    university: { tools: 5, coins: 8 },
    shipyard: { tools: 4, coins: 6 },
};

/** 官方与船扩的能量行动花费。扩展能量行动通过 tileExtension.ts 登记，查费用统一用 powerActionBaseCost */
export const POWER_ACTION_COST: Record<OfficialPowerActionId, number> = {
    bridge: 3, scholar: 3, tools2: 4, coins7: 4, spade1: 4, spade2: 6,
    bridge4: 4, ship4: 4, shipMove4: 4,
};

/** 船扩加在主版图下面的 3 个公共行动：没开船扩（options.ships 写了 false）的局这三格不存在 */
export const SHIP_POWER_ACTIONS: readonly OfficialPowerActionId[] = ["bridge4", "ship4", "shipMove4"];

/** 查一个能量行动（官方 / 船扩 / 已登记扩展）的基础能量花费；不认识返回 undefined */
export function powerActionBaseCost(id: PowerActionId): number | undefined {
    const mod = powerActionModule(id);
    if (mod !== undefined) return mod.cost;
    return Object.hasOwn(POWER_ACTION_COST, id) ? POWER_ACTION_COST[id as OfficialPowerActionId] : undefined;
}

/** 全部能量行动编号（官方 + 船扩 + 已登记扩展） */
export function allPowerActionIds(): PowerActionId[] {
    const base = Object.keys(POWER_ACTION_COST) as PowerActionId[];
    return [...base, ...registeredPowerActions().filter((id) => !Object.hasOwn(POWER_ACTION_COST, id))];
}

/** 官方与船扩的书本行动花费。扩展书本行动通过 tileExtension.ts 登记，查费用统一用 bookActionCost */
export const BOOK_ACTION_COST: Record<OfficialBookActionId, number> = {
    power5: 1, levels2: 1, coins6: 2, freeGuild: 2, guildVp: 2, spade3: 3,
    scholar1: 1, workshopVp: 2, freeWorkshop: 2, // 过去与未来扩展
    shipMove2: 1, tradeMarkVp: 2, shipPlusAnnex: 3, // 船扩
};

/** 查一个书本行动（官方 / 船扩 / 已登记扩展）的付书数量；不认识返回 undefined */
export function bookActionCost(id: BookActionId): number | undefined {
    const mod = bookActionModule(id);
    if (mod !== undefined) return mod.cost;
    return Object.hasOwn(BOOK_ACTION_COST, id) ? BOOK_ACTION_COST[id as OfficialBookActionId] : undefined;
}

/** 开局能量分布：默认 5/7/0，沼泽 3/9/0，森林 4/8/0。来源：规则书"玩家设置" */
export const STARTING_POWER: Record<Terrain, PowerBowls> = {
    desert: [5, 7, 0], plains: [5, 7, 0], swamp: [3, 9, 0], lake: [5, 7, 0],
    forest: [4, 8, 0], mountain: [5, 7, 0], wasteland: [5, 7, 0],
};

export const STARTING_VP = 20;
export const SCHOLARS_TOTAL = 7;
export const BRIDGES_TOTAL = 3;
/** 过去与未来扩展：解锁的公共储备一共几个 */
export const UNLOCKS_TOTAL = 9;
/** 过去与未来扩展：时间旅行板块的公共储备一共几个 */
export const CHRONO_TOTAL = 9;
/** 船扩：每人手上的箱子上限（船厂面板左边那列从 0 到 15） */
export const BOX_MAX = 15;
/** 船扩：每人几艘帆船（供应堆里的上限，也是地图上最多几艘） */
export const SHIPS_TOTAL = 3;
/** 船扩：每人几个贸易标记（放到别人建筑上面的那个小剪影，最多 15 个） */
export const MARKS_TOTAL = 15;
/** 过去与未来扩展：终局时版图上每个还放着自己学者的时间旅行板块扣几分 */
export const CHRONO_PENALTY = 5;
/** 过去与未来扩展：能力板块展示区摆几种（17 种里随机拿掉 5 种） */
export const COMPETENCY_SLOTS = 12;
/** 每人最多研发 3 块创新板块（规划板右边只有 3 格）；还没建宫殿的人研发时另付 5 金币。来源：规则书"研发创新" */
export const MAX_INNOVATIONS = 3;
export const INNOVATION_COINS_WITHOUT_PALACE = 5;

/** 学科：最高 12 级；超过 7 级需要钥匙；12 级每门学科只能一人 */
export const SCIENCE_MAX = 12;
export const SCIENCE_KEY_THRESHOLD = 7;

/** 组成城市：至少 4 座相连建筑、能量值合计至少 7 */
export const CITY_MIN_BUILDINGS = 4;
export const CITY_MIN_POWER = 7;

/** 终局计分。来源：规则书"终局计分" */
export const AREA_SCORE_POINTS: readonly number[] = [18, 12, 6];    // 区域分数
export const SCIENCE_SCORE_POINTS: readonly number[] = [8, 4, 2];   // 学科分数
export const COINS_PER_VP = 5;  // 1vp/5c

/** 双人局的 4 块区域计分板块上印的数字。来源：规则书"双人游戏"（板块背面一样，抽一块背面朝上放着） */
export const AREA_SCORE_TILES: readonly number[] = [12, 13, 14, 15];
/** 双人局中立派系的学科标记开局放在几级 */
export const NEUTRAL_START_LEVEL = 2;
/** 双人局中立派系的学者放在每门学科的第几个学者格（下标，0 是升 3 级的那格）：放在第一个升 2 级的格子 */
export const NEUTRAL_SCHOLAR_SPACE = 1;

/** 每种建筑的总数，也就是规划板上这一行的格子数。来源：规划板；船厂（船扩）每人只有 1 座 */
export const BUILDINGS_TOTAL: Record<BuildingType, number> = {
    workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1,
};

/** 学科到 9 级及以上，每轮收入阶段额外获得。来源：学科展示板第 9 格旁边印的收入 */
export const SCIENCE_INCOME_LEVEL = 9;
export const SCIENCE_INCOME: Record<Discipline, ResourceBundle> = {
    banking: { coins: 3 },
    law: { power: 6 },
    engineering: { tools: 1 },
    medicine: { vp: 3 },
};

/**
 * 轮抽开局时派系、回合奖励板块、宫殿板块每一类摆出"人数 + 几"个。
 * 回合奖励板块多摆 3 个，选完剩下的 3 个放到场上，和固定组合开局一样。
 * 船厂技能板块不按人数加：这局就是翻开的那 5 块（2~5 人局都够每人 1 块，全摆轮抽也不多摆）
 */
export const DRAFT_EXTRA: Record<Exclude<DraftCategory, "planning" | "shipSkill">, number> = {
    faction: 1, bonusTile: 3, palaceTile: 1,
};

/** 轮抽开局时规划板摆几块：7 块洗好摆 6 块，也就是随机拿掉 1 种地形（规则书的轮抽变体）。全摆轮抽不看这个，7 块都摆 */
export const DRAFT_PLANNING = 6;

/** 改造轨每一级：每把铲子要付几个工具。来源：规划板改造轨 */
export const TOOLS_PER_SPADE: readonly number[] = [3, 2, 1];

/**
 * 开了"无视航行轨 / 改造轨"的电脑（PlayerState.free.tracks）：两条轨都按推到头算。
 * 航行 3 级；改造轨第 3 格，每把铲子 1 个工具（TOOLS_PER_SPADE 的最后一项）。它自己轨道上的标记不动，也拿不到推轨道的奖励
 */
export const FREE_TRACKS_SAILING = 3;
export const FREE_TRACKS_TERRAFORMING = TOOLS_PER_SPADE.length - 1;

/** 升级路线：升级成某种建筑，原来必须是哪种建筑。来源：规则书"升级建筑"；船厂：船扩（行会升船厂，每人 1 座） */
export const UPGRADE_FROM: Record<"guild" | "school" | "palace" | "university" | "shipyard", BuildingType> = {
    guild: "workshop",
    school: "guild",
    palace: "guild",
    university: "school",
    shipyard: "guild",
};

/** 学科升到这些等级时获得能量。来源：学科展示板上的紫色圆圈 */
export const SCIENCE_POWER: Readonly<Record<number, number>> = { 3: 1, 5: 2, 7: 2, 12: 3 };

/** 每门学科下面 4 个学者格：第 1 格升 3 级，另外 3 格升 2 级。来源：学科展示板底部 */
export const SCHOLAR_SPACE_LEVELS: readonly number[] = [3, 2, 2, 2];

/** 能力板块展示区从上到下 3 行，拿到时的奖励（都是这一列的学科）。来源：创新展示板 */
export const COMPETENCY_ROW_REWARD: readonly { levels: number; books: number }[] = [
    { levels: 3, books: 0 },
    { levels: 2, books: 1 },
    { levels: 1, books: 2 },
];

/**
 * 船扩：创新展示板下面那块额外底版有几格。每格左边印着一门学科（顺序和 DISCIPLINES 一样）和这一门的 2 本书，
 * 开局从这局没摆上展示区的种类里取 4 张摆上去（73 版起：24 种里这局用 16 种，剩下 8 种不用）
 */
export const EXTRA_COMPETENCY_SLOTS = 4;

/** 从额外底版上拿能力板块的奖励：这一格印着的那门学科的 1 级 + 2 本书（和展示区最下面那行一样） */
export const EXTRA_COMPETENCY_REWARD: { levels: number; books: number } = { levels: 1, books: 2 };

/** 每种能力板块的张数（4~5 人局） */
export const COMPETENCY_COPIES = 4;

/**
 * 船扩能力板块每叠张数（85 版起全部 16 种：2~3 人局 2 张、4 人局 3 张、5 人局 4 张）。
 * 没开船扩时仍按基础规则每叠 4 张（COMPETENCY_COPIES）。
 */
export function competencyCopies(players: number): number {
    return Math.min(COMPETENCY_COPIES, Math.max(2, players - 1));
}

/** 一共 6 轮。第 6 轮 pass 时不再拿新的回合奖励板块。来源：规则书"游戏流程" */
export const LAST_ROUND = 6;