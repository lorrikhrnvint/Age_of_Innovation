// 12 个派系（过去与未来扩展再加几个）：开局资源、开局学科等级、派系能力。
// FACTIONS 是官方规则书的版本。开局有三个开关（都默认关）：
//  - "派系强化包"（SetupOptions.enhanced）：ENHANCED_FACTIONS 里写了的项盖掉 FACTIONS 里的（魔术师、航海家、鼹鼠）；
//  - "DIY@洛瑞"（以前叫"DIY 平衡"，SetupOptions.diyBalance）：DIY_FACTIONS 里写了的项再盖一层（照开局工具里的派系板）；
//    过去与未来扩展的机械人、城市规划师另看 SetupOptions.diyTiles（DIY_EXPANSION_FACTIONS，"DIY 平衡"补全第 3 步）；
//  - "DIY@pyc"（《DIY官方种族修改202612》）：PYC_FACTIONS，每个派系是完整的一份。开了它的局在 SetupOptions.diyFactions 里
//    写明每个派系用哪一套（两个 DIY 开关可以同时开，同一个派系一局只用一套），见 diyFactionsOf。
// 引擎里用 factionOf（faction.ts）拿到这局实际用的那一份。
import { factionModule } from "../extension.js";
import type {
    Discipline, DiySet, FactionId, FuturistIncomeId, FuturistProfit30, FuturistProfit40, LibellasTileId, OfficialFactionId, ResourceBundle, SetupOptions, StructureType,
} from "../types.js";

/** 按人数给的数值：下标是人数 2~5 */
export type ByPlayerCount = Record<number, number>;

/** 人数是 2~5 时，每种人数都是 f(人数) */
function byCount(f: (n: number) => number): ByPlayerCount {
    return { 2: f(2), 3: f(3), 4: f(4), 5: f(5) };
}

export interface FactionDef {
    id: FactionId;
    /** 开局资源 */
    start: ResourceBundle;
    /** 开局学科等级 */
    startScience: Partial<Record<Discipline, number>>;
    /** 开局要自己选的学科等级：每次 1 级，共几次 */
    scienceChoices: number;
    /** 开局手上有几个附楼 */
    startAnnexes: number;
    /** 开局特殊摆放：tower 多放一座中立塔（奥马尔）；university 不放工坊，只放大学（僧侣）；competency 选一块能力板块（发明家） */
    setup?: "tower" | "university" | "competency";
    /** 每轮收入阶段另外得到 */
    income?: ResourceBundle;
    /** 轮末科学奖励时，学科等级当作高几级（圣者） */
    scienceBonusLevels?: number;
    /** 每用一把铲子改造，得到这些（哥布林） */
    perSpade?: ResourceBundle;
    /** 每用一把铲子改造，再任选学科前进这么多次（每次 1 级）（哥布林 pyc） */
    perSpadeLevels?: number;
    /** 做能量行动：少花 discount 能量，得 vp[人数] 分；anyOccupied 为真时有特殊行动"做一个已经有人做过的能量行动"（魔术师） */
    powerAction?: { discount: number; vp: ByPlayerCount; anyOccupied?: boolean };
    /** 在河边建工坊，得到这些（航海家） */
    riverWorkshop?: ResourceBundle;
    /** 在河边建工坊，再任选学科前进这么多次（每次 1 级）（航海家 pyc） */
    riverWorkshopLevels?: number;
    /** 做能量行动可以改用金币付：付的金币数和要花的能量数一样，不能一半能量一半金币（通灵者 pyc） */
    powerActionCoins?: boolean;
    /** 航行值一直 +N（可达范围、终局区域计分都算），航行轨上的标记不动（僧侣 pyc） */
    sailingBonus?: number;
    /**
     * 组成城市时：任选学科前进 levels 次（每次 1 级）、books 本任选颜色的书（猫人族）；
     * 获得 power 能量，再来一次带 1 把免费铲子的改造和一座免费工坊（蜥蜴）；
     * freeGuild：可以免费把自己的一座工坊升成行会（城市规划师，过去与未来扩展）；
     * schoolGuildVp：也可以改成把自己的一座学校降成行会，得这么多分（城市规划师，DIY）
     */
    city?: { levels?: number; books?: number; power?: number; spadeAndWorkshop?: boolean; freeGuild?: boolean; schoolGuildVp?: number; reach?: number };
    /**
     * 组成城市时：可以把一座工坊放到任意一个空的家园地形格上（不用在可达范围内，不能改造，不花钱；和宫殿板块 16 放行会一样，可以不放）。
     * city 里也有 spadeAndWorkshop 时是二选一：要么用那 1 把免费铲子改造并免费建工坊，要么不用铲子这样放一座（蜥蜴，DIY@洛瑞）
     */
    cityHomeWorkshop?: boolean;
    /**
     * 版图上自己的建筑（中立的也算）能量值合计（附楼 +1）第一次到达或越过 every 的每个倍数时，拿 reward
     * （和"组成城市时"同一组奖励；reach：铲子和免费工坊的可达范围再 +N）。每个倍数一局一次（猫人族、蜥蜴、城市规划师 pyc）
     */
    milestone?: { every: number; reward: NonNullable<FactionDef["city"]> };
    /**
     * 派系的特殊行动（主行动，每轮一次）：立刻拿这一轮回合计分板块上的学科奖励，学科等级当作高 levels 级；
     * 第 6 轮从第 1~5 轮里任选一份。轮末不再发学科奖励（圣者 pyc）
     */
    scienceBonusAction?: { levels: number };
    /** pass 时，自己的每座中立建筑从两样里挑一样（可以一部分拿这样、一部分拿那样）（奥马尔 pyc） */
    passPerNeutral?: [ResourceBundle, ResourceBundle];
    /**
     * 收入：自己的每座桥（白桥也算）两头格子上的建筑，不管是谁的，每一种建筑只算一次，按种类拿 gain、任选学科前进 levels 次（河流守卫 pyc）
     */
    bridgeEndIncome?: Partial<Record<StructureType, { gain?: ResourceBundle; levels?: number }>>;
    /** 拿到能力板块时，另外拿 1 本这块板块所在学科的书（哲学家） */
    competencyBook?: boolean;
    /** 派系的特殊行动（每轮一次）：得到 gain；freeAction 为真时不算主行动，做完还能做主行动（通灵者） */
    special?: { gain: ResourceBundle; freeAction?: boolean };
    /** 挖隧道：改造并建造时付 tools 工具，越过一格；得 vp[人数] 分，再任选学科前进 levels 次（鼹鼠） */
    tunnel?: { tools: number; vp: ByPlayerCount; levels: number };
    /** 主行动"付 1 工具建一座桥"，桥可以跨过陆地格（鼹鼠） */
    toolBridge?: boolean;
    /** 版图上第一次有 9 座工坊时（中立工坊也算），拿一块能力板块（僧侣，DIY） */
    allWorkshopsCompetency?: boolean;
    /** 升级出大学时，可以把自己的一座行会和一座塔对调位置（奥马尔，DIY） */
    swapTowerOnUniversity?: boolean;
    // ---- 过去与未来扩展 ----
    /** 每建成一座宫殿或大学（升级出来的，或者创新板块给的中立宫殿、中立大学）：得到 gain，再来一次带 spades[人数] 把免费铲子的改造并建造（贵族） */
    bigBuilding?: { gain: ResourceBundle; spades: ByPlayerCount };
    /**
     * 每做一次书本行动：得 vp 分，任选学科前进 levels 次（每次 1 级）（机械人）。
     * perBook 为真时（机械人，DIY）按付的书数 X 算：得 vp × X 分，选一门学科前进 levels × X 级
     */
    bookAction?: { vp: number; levels: number; perBook?: boolean };
    /** 派系的特殊行动（每轮一次）：做一个这轮已经有人做过的书本行动或能量行动（机械人，DIY） */
    occupiedActions?: boolean;
    /** 开局所有人放完工坊以后，免费建一座桥（用自己的桥，可以不建）（河流守卫） */
    setupBridge?: boolean;
    /** 收入阶段：版图上自己的每座桥（白桥也算）得到这些（河流守卫） */
    incomePerBridge?: ResourceBundle;
    /** 开局身边放 4 块专属能力板块，前 4 次拿普通能力板块时各再拿 1 块（蜻蜓人，见 LIBELLAS_TILES） */
    libellas?: boolean;
    /** 收入板块、利润板块、开局的时间旅行板块（未来人，见 futurist.ts） */
    futurist?: boolean;
}

function faction(id: FactionId, def: Partial<FactionDef> = {}): FactionDef {
    return { id, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, ...def };
}

/** 官方规则书 */
export const FACTIONS: Record<OfficialFactionId, FactionDef> = {
    blessed: faction("blessed", {
        startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 },
        scienceBonusLevels: 3,
    }),
    felines: faction("felines", {
        startScience: { banking: 1, medicine: 1 },
        city: { levels: 3, books: 1 },
    }),
    goblins: faction("goblins", {
        start: { tools: 1 },
        startScience: { banking: 1, engineering: 1 },
        perSpade: { coins: 2 },
    }),
    illusionists: faction("illusionists", {
        startScience: { medicine: 2 },
        powerAction: { discount: 1, vp: byCount((n) => (n <= 4 ? 3 : 4)) },
    }),
    inventors: faction("inventors", { setup: "competency" }),
    lizards: faction("lizards", {
        scienceChoices: 2,
        city: { spadeAndWorkshop: true },
    }),
    moles: faction("moles", {
        startScience: { engineering: 2 },
        tunnel: { tools: 1, vp: byCount(() => 4), levels: 0 },
        toolBridge: true,
    }),
    monks: faction("monks", { startScience: { law: 1 }, setup: "university" }),
    navigators: faction("navigators", {
        startScience: { law: 3 },
        riverWorkshop: { vp: 2 },
    }),
    omar: faction("omar", {
        startScience: { banking: 1, engineering: 1 },
        setup: "tower",
        income: { power: 2, coins: 2 },
    }),
    philosophers: faction("philosophers", {
        startScience: { banking: 2 },
        competencyBook: true,
        special: { gain: { books: { gray: 1 } } },
    }),
    psychics: faction("psychics", {
        start: { tools: 1 },
        startScience: { banking: 1, medicine: 1 },
        special: { gain: { power: 5 }, freeAction: true },
    }),
    // ---- 过去与未来扩展（官方版；强化包不改，DIY 平衡只改机械人、城市规划师，见 DIY_EXPANSION_FACTIONS） ----
    aristocrats: faction("aristocrats", {
        start: { power: 4 },
        startScience: { law: 1, engineering: 1 },
        // 大建筑 = 宫殿、大学、船厂（船扩：船厂也算，白色的也算）
        bigBuilding: { gain: { tools: 1 }, spades: byCount((n) => (n <= 2 ? 2 : 3)) },
    }),
    mechas: faction("mechas", {
        start: { unlocks: 1 },
        startScience: { engineering: 2 },
        bookAction: { vp: 3, levels: 1 },
    }),
    urbaneers: faction("urbaneers", {
        startScience: { law: 1, banking: 1 },
        city: { power: 3, freeGuild: true },
    }),
    riverguards: faction("riverguards", {
        startScience: { law: 1, medicine: 1 },
        setupBridge: true,
        incomePerBridge: { tools: 1 },
    }),
    libellas: faction("libellas", { libellas: true }),
    futurists: faction("futurists", { startScience: { law: 1, medicine: 1 }, futurist: true }),
};

/** 蜻蜓人的 4 块专属能力板块：拿到时立刻得到 gain；bridge 为真时再免费建一座桥（和能量行动的建桥一样，用自己的桥） */
export const LIBELLAS_TILES: Record<LibellasTileId, { gain: ResourceBundle; bridge?: boolean }> = {
    toolUnlock: { gain: { tools: 1, unlocks: 1 } },
    toolCoins: { gain: { tools: 1, coins: 3 } },
    scholar: { gain: { scholars: 1 } },
    powerBridge: { gain: { power: 4 }, bridge: true },
};
export const LIBELLAS_TILE_IDS = Object.keys(LIBELLAS_TILES) as LibellasTileId[];

/** 未来人的 3 块收入板块：放在哪一轮旁边，那一轮收入时多拿这些 */
export const FUTURIST_INCOME: Record<FuturistIncomeId, ResourceBundle> = {
    tools: { tools: 2 },
    books: { books: { gray: 2 } },
    unlock: { unlocks: 1 },
};
export const FUTURIST_INCOME_IDS = Object.keys(FUTURIST_INCOME) as FuturistIncomeId[];
/** 收入板块放在这几轮旁边 */
export const FUTURIST_INCOME_ROUNDS: readonly number[] = [2, 4, 6];
/** 两块利润板块能选的面 */
export const FUTURIST_PROFIT30: readonly FuturistProfit30[] = ["coins", "chrono"];
export const FUTURIST_PROFIT40: readonly FuturistProfit40[] = ["tools", "levels"];
/** 利润板块给资源的那两面给多少；另外两面：30 分是 1 个时间旅行板块，40 分是任选学科一共前进 FUTURIST_PROFIT_LEVELS 级 */
export const FUTURIST_PROFIT_GAIN = { coins: { coins: 4 }, tools: { tools: 3 } } as const;
export const FUTURIST_PROFIT_LEVELS = 4;

/** 派系强化包改过的地方 */
export const ENHANCED_FACTIONS: Partial<Record<FactionId, Partial<FactionDef>>> = {
    illusionists: { powerAction: { discount: 1, vp: byCount((n) => (n <= 3 ? 1 : 2)) } },
    moles: { tunnel: { tools: 1, vp: byCount((n) => 2 + n), levels: 0 } },
    navigators: { riverWorkshop: { vp: 2, coins: 1 } },
};

/** DIY 平衡版和官方版不一样的地方（发明家、哲学家没改） */
export const DIY_FACTIONS: Partial<Record<FactionId, Partial<FactionDef>>> = {
    blessed: { startScience: { banking: 2, law: 2, engineering: 2, medicine: 2 }, scienceBonusLevels: 4 },
    felines: { startAnnexes: 1 },
    goblins: { perSpade: { coins: 2, power: 1 } },
    illusionists: { powerAction: { discount: 1, vp: byCount(() => 2) }, occupiedActions: true },
    lizards: { start: { tools: 1 }, city: { power: 3, spadeAndWorkshop: true }, cityHomeWorkshop: true },
    moles: { tunnel: { tools: 1, vp: byCount(() => 4), levels: 1 } },
    monks: { startScience: {}, scienceChoices: 1, allWorkshopsCompetency: true },
    navigators: { start: { scholars: 1 }, startScience: { law: 2 }, riverWorkshop: { vp: 2, coins: 1 } },
    omar: { swapTowerOnUniversity: true },
    psychics: { special: { gain: { power: 6 }, freeAction: true } },
};

/**
 * 过去与未来扩展里 DIY 平衡改过的 2 个派系（开局工具的派系板）。和基础派系分开，看 diyTiles：
 * 以前开着 DIY 平衡的对局没有 diyTiles，重放时这两个还是官方的
 */
export const DIY_EXPANSION_FACTIONS: Partial<Record<FactionId, Partial<FactionDef>>> = {
    mechas: { bookAction: { vp: 1, levels: 1, perBook: true }, occupiedActions: true },
    urbaneers: { start: { books: { gray: 1 } }, city: { power: 3, freeGuild: true, schoolGuildVp: 1 } },
};

/**
 * "DIY@pyc"（《DIY官方种族修改202612》）改过的派系。和上面几张表不一样：这里每个派系是完整的一份，
 * 不是盖在官方版上面的几项（好几个派系是把官方的能力拿掉的），所以用 pyc 版的派系不看强化包。
 * PDF 里一共 12 个，分几步做；还没做到的不在这张表里，先按官方算。做完一个往这里加一个，界面上的名单看的就是这张表
 */
export const PYC_FACTIONS: Partial<Record<OfficialFactionId, FactionDef>> = {
    // 通灵者：每轮收入 3 金币；做能量行动可以改用金币付；没有特殊行动了
    psychics: faction("psychics", {
        start: { tools: 1 },
        startScience: { banking: 1, medicine: 1 },
        income: { coins: 3 },
        powerActionCoins: true,
    }),
    // 僧侣：开局同官方（法律 1，不放工坊放大学）；航行值 +1；第一次有 9 座工坊时拿一块能力板块（和 DIY@洛瑞 的是同一项）
    monks: faction("monks", {
        startScience: { law: 1 },
        setup: "university",
        sailingBonus: 1,
        allWorkshopsCompetency: true,
    }),
    // 航海家：开局同官方（法律 3）；在河边建工坊 1 分、1 金币、任选学科 1 级
    navigators: faction("navigators", {
        startScience: { law: 3 },
        riverWorkshop: { vp: 1, coins: 1 },
        riverWorkshopLevels: 1,
    }),
    // 哥布林：开局同官方；每用一把铲子 1 能量、1 金币、任选学科 1 级
    goblins: faction("goblins", {
        start: { tools: 1 },
        startScience: { banking: 1, engineering: 1 },
        perSpade: { power: 1, coins: 1 },
        perSpadeLevels: 1,
    }),
    // 猫人族：开局 2 个附楼；建筑能量值合计每到 7 的倍数，任选学科前进 3 次（每次 1 级）、1 本任选颜色的书；组城没有奖励了
    felines: faction("felines", {
        startScience: { banking: 1, medicine: 1 },
        startAnnexes: 2,
        milestone: { every: 7, reward: { levels: 3, books: 1 } },
    }),
    // 蜥蜴：开局自选学科 2 次、2 个附楼；每到 7 的倍数，1 把免费铲子和一座免费工坊（可以不在同一格），可达范围 +1；组城没有奖励了
    lizards: faction("lizards", {
        scienceChoices: 2,
        startAnnexes: 2,
        milestone: { every: 7, reward: { spadeAndWorkshop: true, reach: 1 } },
    }),
    // 城市规划师：开局 2 个附楼；每到 7 的倍数，3 能量，再免费把一座工坊升成行会或者把一座学校降成行会（不得分）；组城没有奖励了
    urbaneers: faction("urbaneers", {
        startScience: { law: 1, banking: 1 },
        startAnnexes: 2,
        milestone: { every: 7, reward: { power: 3, freeGuild: true, schoolGuildVp: 0 } },
    }),
    // 圣者：开局四门学科各 1 级；派系特殊行动立刻拿这一轮的学科奖励（当作高 4 级），第 6 轮任选第 1~5 轮的一份；轮末不再拿
    blessed: faction("blessed", {
        startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 },
        scienceBonusAction: { levels: 4 },
    }),
    // 奥马尔：开局同官方（银行 1、工程 1，多放一座中立塔，收入 2 能量 2 金币）；pass 时每座自己的中立建筑 1 分或 1 金币
    omar: faction("omar", {
        startScience: { banking: 1, engineering: 1 },
        setup: "tower",
        income: { power: 2, coins: 2 },
        passPerNeutral: [{ vp: 1 }, { coins: 1 }],
    }),
    // 河流守卫：开局同官方（法律 1、医学 1，免费建一座桥）；收入看自己的桥两头的建筑，每种一次（代替"每座桥 1 工具"）
    riverguards: faction("riverguards", {
        startScience: { law: 1, medicine: 1 },
        setupBridge: true,
        bridgeEndIncome: {
            tower: { gain: { books: { gray: 1 } } },
            workshop: { gain: { tools: 1 } },
            guild: { gain: { coins: 3 } },
            school: { levels: 1 },
            palace: { gain: { power: 4 } },
            university: { gain: { scholars: 1 } },
            monument: { gain: { vp: 3 } },
        },
    }),
    // 魔术师：能量行动少花 1 能量、得 2 分；派系特殊行动能做有人做过的能量行动，也能做书本行动
    illusionists: faction("illusionists", {
        startScience: { medicine: 2 },
        powerAction: { discount: 1, vp: byCount(() => 2) },
        occupiedActions: true,
    }),
    // 机械人：能力和"DIY@洛瑞"的一样（含开局 1 解锁）
    mechas: faction("mechas", {
        start: { unlocks: 1 },
        startScience: { engineering: 2 },
        bookAction: { vp: 1, levels: 1, perBook: true },
        occupiedActions: true,
    }),
};

/** 开局的开关：派系强化包、DIY@洛瑞（diyBalance；diyTiles 管机械人、城市规划师）、每个派系用哪一套 DIY 版（diyFactions，开了 DIY@pyc 才有） */
export type FactionRules = Pick<SetupOptions, "enhanced" | "diyBalance" | "diyTiles" | "diyFactions">;

/**
 * 这个派系在这局实际用的那一份：官方版 → 开了强化包盖一层 → 开了 DIY 再盖一层。
 * 写了 diyFactions（开了"DIY@pyc"的局）时照它逐个派系取：pyc 版是完整的一份；洛瑞版盖在官方版（和强化包）上面；没写到的派系不盖 DIY。
 * 登记进来的派系（extension.ts）直接用它自己的那一份，不看这几个开关
 */
export function factionDef(id: FactionId, rules: FactionRules = {}): FactionDef {
    const registered = factionModule(id)?.def;
    if (registered !== undefined) return registered;
    let def: FactionDef | undefined = FACTIONS[id as OfficialFactionId];
    if (def === undefined) throw new Error(`没有登记这个派系：${id}`);
    if (rules.diyFactions !== undefined) {
        const set = rules.diyFactions[id as OfficialFactionId];
        const pyc = set === "pyc" ? PYC_FACTIONS[id as OfficialFactionId] : undefined;
        if (pyc !== undefined) return pyc;
        if (rules.enhanced === true) def = { ...def, ...ENHANCED_FACTIONS[id] };
        if (set === "luorui") def = { ...def, ...DIY_FACTIONS[id], ...DIY_EXPANSION_FACTIONS[id] };
        return def;
    }
    if (rules.enhanced === true) def = { ...def, ...ENHANCED_FACTIONS[id] };
    if (rules.diyBalance === true) def = { ...def, ...DIY_FACTIONS[id] };
    if (rules.diyTiles === true) def = { ...def, ...DIY_EXPANSION_FACTIONS[id] };
    return def;
}

/** 基础游戏的 12 个派系（顺序不能变：同一个种子开出来的局要和以前一样） */
export const FACTION_IDS: readonly OfficialFactionId[] = [
    "blessed", "felines", "goblins", "illusionists", "inventors", "lizards",
    "moles", "monks", "navigators", "omar", "philosophers", "psychics",
];

/**
 * 过去与未来扩展的派系。开了扩展才和基础的一起洗。
 * 6 个都做好了（M6-5 四个，M6-6 蜻蜓人、未来人）
 */
export const EXPANSION_FACTION_IDS: readonly OfficialFactionId[] = ["aristocrats", "mechas", "urbaneers", "riverguards", "libellas", "futurists"];

/** 所有派系（基础 + 扩展），给格式检查用 */
export const ALL_FACTION_IDS: readonly OfficialFactionId[] = [...FACTION_IDS, ...EXPANSION_FACTION_IDS];

// ---------- 两套 DIY 派系："DIY@洛瑞"和"DIY@pyc" ----------

/** "DIY@洛瑞"改了这个派系吗（基础的在 DIY_FACTIONS，过去与未来的在 DIY_EXPANSION_FACTIONS） */
function inLuorui(id: OfficialFactionId): boolean {
    return DIY_FACTIONS[id] !== undefined || DIY_EXPANSION_FACTIONS[id] !== undefined;
}

/** 这一套 DIY 改过的派系，按官方的顺序 */
export function diyFactionIds(set: DiySet): OfficialFactionId[] {
    return ALL_FACTION_IDS.filter((id) => (set === "pyc" ? PYC_FACTIONS[id] !== undefined : inLuorui(id)));
}

/** 两套都改了的派系：两个开关都开时，由房主逐个选这局用哪一套 */
export function diyBothFactionIds(): OfficialFactionId[] {
    return ALL_FACTION_IDS.filter((id) => PYC_FACTIONS[id] !== undefined && inLuorui(id));
}

/**
 * 开了哪几套 DIY 派系、两套都改了的派系房主各选了哪一套 → 开局设置里的 diyFactions。规矩只写在这一处，服务器、本地试玩、测试都用它：
 *  - 没开"DIY@pyc"：不写（返回 undefined）。只开"DIY@洛瑞"的局和以前的写法一样，引擎走老规矩
 *  - 只开"DIY@pyc"：pyc 改过的派系用 pyc 版，别的用官方版
 *  - 两个都开：只有一套改了的派系用那一套；两套都改了的看 picks，没选的用 pyc 版
 */
export function diyFactionsOf(on: { luorui: boolean; pyc: boolean; picks?: Partial<Record<string, DiySet>> }): SetupOptions["diyFactions"] {
    if (!on.pyc) return undefined;
    const out: Partial<Record<OfficialFactionId, DiySet>> = {};
    for (const id of ALL_FACTION_IDS) {
        const pyc = PYC_FACTIONS[id] !== undefined;
        const luorui = on.luorui && inLuorui(id);
        if (pyc && luorui) out[id] = on.picks?.[id] === "luorui" ? "luorui" : "pyc";
        else if (pyc) out[id] = "pyc";
        else if (luorui) out[id] = "luorui";
    }
    return out;
}

/**
 * 开局设置里的 diyFactions 写得对不对：派系要是官方的；写 "pyc" 的要是 pyc 改过的，写 "luorui" 的要是洛瑞改过的。
 * 对（或者没写）返回 null，不对返回一句话（createGame 照着抛错）
 */
export function diyFactionsError(map: SetupOptions["diyFactions"]): string | null {
    if (map === undefined) return null;
    for (const [id, set] of Object.entries(map)) {
        if (!ALL_FACTION_IDS.includes(id as OfficialFactionId)) return `diyFactions 里的 ${id} 不是官方派系`;
        if (set !== "pyc" && set !== "luorui") return `diyFactions 里 ${id} 写的 ${String(set)} 不是一套 DIY 派系`;
        if (!diyFactionIds(set).includes(id as OfficialFactionId)) return `diyFactions 里 ${id} 写了 ${set}，但这一套没有改这个派系`;
    }
    return null;
}

/** 一个派系在这局用的是哪一版：民间派系 / DIY@pyc / DIY@洛瑞 / 派系强化包（只有强化包改了它时）/ 官方 */
export type FactionVersion = "community" | DiySet | "enhanced" | "official";

/** 这个派系在这局用的是哪一版（给界面写"哪一版"、挑派系板的图用；数值本身用 factionDef 取） */
export function factionVersion(id: FactionId, rules: FactionRules = {}): FactionVersion {
    if (factionModule(id) !== undefined) return "community";
    const official = id as OfficialFactionId;
    const enhanced: FactionVersion = rules.enhanced === true && ENHANCED_FACTIONS[id] !== undefined ? "enhanced" : "official";
    if (rules.diyFactions !== undefined) {
        const set = rules.diyFactions[official];
        if (set === "pyc" && PYC_FACTIONS[official] !== undefined) return "pyc";
        if (set === "luorui" && inLuorui(official)) return "luorui";
        return enhanced;
    }
    if (rules.diyBalance === true && DIY_FACTIONS[id] !== undefined) return "luorui";
    if (rules.diyTiles === true && DIY_EXPANSION_FACTIONS[id] !== undefined) return "luorui";
    return enhanced;
}
