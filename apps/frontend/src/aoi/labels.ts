// 界面上的中文文案。引擎只用英文 id，翻译统一放在这里。
// 派系、地形的中文名照中文版配件；学科的中文名还是暂定译名。
import type {
    BonusTileId, BookActionId, BookColor, BuildingType, CityTileId, CompetencyId, ConversionId, Discipline, DraftCategory,
    FactionId, FinalRoundScoreId, FuturistIncomeId, FuturistProfit30, FuturistProfit40, InnovationId, LibellasTileId, OfficialFactionId, PalaceTileId, Phase, PowerActionId, RewardPackage, RuleError, SecondFinalScoreId, SetupOptions,
    StructureType, Terrain,
} from "@aoi/engine/aoi";
import { factionModule, palaceModule } from "@aoi/engine/aoi";

export const TERRAIN_NAME: Record<Terrain, string> = {
    desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊",
    forest: "森林", mountain: "山脉", wasteland: "荒地",
};

export const DISCIPLINE_NAME: Record<Discipline, string> = {
    banking: "银行", law: "法律", engineering: "工程", medicine: "医学",
};

/** gray 表示"任选颜色"，只出现在收益和费用里 */
export const BOOK_NAME: Record<BookColor, string> = {
    ...DISCIPLINE_NAME,
    gray: "任选颜色",
};

export const STRUCTURE_NAME: Record<StructureType, string> = {
    workshop: "工坊", guild: "行会", school: "学校", university: "大学",
    palace: "宫殿", tower: "塔楼", monument: "纪念碑", shipyard: "船厂",
};

/** 每种建筑一开始在规划板上有几座 */
export const BUILDING_TOTAL: Record<BuildingType, number> = {
    workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1,
};

export const POWER_ACTION_LABEL: Record<PowerActionId, string> = {
    bridge: "建一座桥",
    scholar: "获得 1 学者",
    tools2: "获得 2 工具",
    coins7: "获得 7 金币",
    spade1: "免费 1 铲，改造并建造",
    spade2: "免费 2 铲，改造并建造",
    // 船扩：主版图下面的 3 个公共行动
    bridge4: "建一座桥（可以架在陆地上）",
    ship4: "获得 1 艘帆船",
    shipMove4: "船只移动",
    // 拆城与重建扩展第二批
    rebuildBridge4: "建一座桥（可以架在陆地上）",
    rebuildSailing6: "航行轨前进 1 级（照常拿这一格的奖励）",
    rebuildCompetency6: "退还 1 学者，免费拿 1 块能力板块（不领左边的学科和书）",
};

export const BOOK_ACTION_LABEL: Record<BookActionId, string> = {
    power5: "获得 5 能量",
    levels2: "一门学科前进 2 级",
    coins6: "获得 6 金币",
    freeGuild: "免费把工坊升级为行会",
    guildVp: "每个行会得 2 分",
    spade3: "免费 3 铲，改造并建造",
    // 过去与未来扩展
    scholar1: "获得 1 学者",
    workshopVp: "每座工坊得 1 分",
    freeWorkshop: "免费建一座工坊（任意一个空的家园地形格，不用在范围内）",
    // 船扩
    shipMove2: "版图上自己的每艘帆船各走最多 2 步（不看航行等级，不能付能量多走）",
    tradeMarkVp: "版图上自己的每个贸易标记 1 分",
    shipPlusAnnex: "获得 1 艘帆船和 1 个附楼",
    // 拆城与重建扩展第二批
    rebuildScholarVp: "科学版图上每名常驻学者 1 分",
    rebuildFreeWorkshop: "免费建 1 座工坊，缺的铲子按改造等级付工具补",
    rebuildTrackVp: "每 1 级航海等级、每 1 级改造等级各 1 分、1 金币",
    rebuildBridgeSpade: "1 座桥和 1 把免费铲子，先做哪件自己定",
    rebuildTravelPower: "1 个时间旅行板块（需放 1 名学者）、4 能量",
    rebuildCoinAnnex: "1 金币和 1 个侧楼",
    rebuildCityCopy: "选 1 张自己的城市板块，领上面的分数减 2 和它的资源（不拿钥匙）",
    rebuildToolThree: "1 工具，3 门各不相同的学科各前进 1 级",
    rebuildSailingSpade: "航行轨前进 1 级（照常拿奖励）和 1 把免费铲子，先做哪件自己定",
};

/**
 * 书本行动开了"DIY 平衡"（diyTiles）以后不一样的（照开局工具）。
 * 只写引擎里已经按 DIY 版算的（引擎的 DIY_BOOK_ACTIONS），说明和引擎一致
 */
export const BOOK_ACTION_LABEL_DIY: Partial<Record<BookActionId, string>> = {
    coins6: "获得 7 金币",
    guildVp: "得 1 分，每个行会再得 2 分",
};

/** 书本行动的说明：开了"DIY 平衡"或船扩时用新版说明，没开用官方基础版 */
export function bookActionLabel(id: BookActionId, options: Pick<SetupOptions, "diyTiles" | "ships"> = {}): string {
    return (options.diyTiles === true || options.ships === true ? BOOK_ACTION_LABEL_DIY[id] : undefined) ?? BOOK_ACTION_LABEL[id];
}

export const PHASE_NAME: Record<Phase, string> = {
    setup: "开局设置", income: "收入阶段", actions: "行动阶段",
    scienceBonus: "科学奖励", ended: "游戏结束",
};

/** 官方派系的中文名：照中文版派系板块上印的名字 */
const FACTION_NAME: Record<OfficialFactionId, string> = {
    blessed: "圣者", felines: "猫人族", goblins: "哥布林", illusionists: "魔术师",
    inventors: "发明家", lizards: "蜥蜴", moles: "鼹鼠", monks: "僧侣",
    navigators: "航海家", omar: "奥马尔", philosophers: "哲学家", psychics: "通灵者",
    // 过去与未来扩展
    aristocrats: "贵族", mechas: "机械人", urbaneers: "城市规划师", riverguards: "河流守卫",
    libellas: "蜻蜓人", futurists: "未来人",
};

/** 蜻蜓人的 4 块专属能力板块：短名字、图片编号（token/…） */
export const LIBELLAS_TILE_LABEL: Record<LibellasTileId, { short: string; art: string }> = {
    toolUnlock: { short: "1 工具、1 解锁", art: "libellasToolUnlock" },
    toolCoins: { short: "1 工具、3 金币", art: "libellasToolCoins" },
    scholar: { short: "1 学者", art: "libellasScholar" },
    powerBridge: { short: "4 能量、免费建一座桥", art: "libellasPowerBridge" },
};

/** 未来人的 3 块收入板块 */
export const FUTURIST_INCOME_LABEL: Record<FuturistIncomeId, { short: string; art: string }> = {
    tools: { short: "2 工具", art: "futuristIncomeTools" },
    books: { short: "2 本任选颜色的书", art: "futuristIncomeBooks" },
    unlock: { short: "1 解锁", art: "futuristIncomeUnlock" },
};

/** 未来人两块利润板块的每一面 */
export const FUTURIST_PROFIT_LABEL: Record<FuturistProfit30 | FuturistProfit40, { short: string; art: string }> = {
    coins: { short: "4 金币", art: "futuristProfit30coins" },
    chrono: { short: "拿 1 个时间旅行板块并放下", art: "futuristProfit30chrono" },
    tools: { short: "3 工具", art: "futuristProfit40tools" },
    levels: { short: "任选学科一共前进 4 级", art: "futuristProfit40levels" },
};

/**
 * 服务器在列表里顺带发来的自制派系的名字（编号 u-… → 名字）。对局列表、统计页、首页只拿到编号，
 * 这个浏览器又没登记过那些派系（登记要整份记录），就靠这里认名字。编号由记录的内容算出来，同一个编号就是同一个名字
 */
const KNOWN_NAMES = new Map<string, string>();

/** 记下服务器发来的自制派系名字（在把列表交给页面显示之前调） */
export function learnFactionName(id: FactionId | null | undefined, name: string | null | undefined): void {
    if (id != null && name != null && name !== "") KNOWN_NAMES.set(id, name);
}

/** 派系的名字：官方的查上面的表；登记的派系（民间派系）用它自己写的名字；都没有的用服务器发来过的名字；再没有就是编号 */
export function factionName(id: FactionId): string {
    return FACTION_NAME[id as OfficialFactionId] ?? factionModule(id)?.text.name ?? KNOWN_NAMES.get(id) ?? id;
}

/** 违规原因 → 中文提示（对应接口约定第 8 节） */
export const RULE_ERROR_TEXT: Record<RuleError, string> = {
    "game-over": "游戏已经结束",
    "wrong-phase": "现在不能做这个",
    "not-your-turn": "还没轮到你",
    "not-your-decision": "这不是你的决定",
    "decision-pending": "还有待处理的选择",
    "main-action-done": "本回合已经做过主行动了",
    "main-action-missing": "还没做主行动，不能结束回合",
    "insufficient-resources": "资源不够",
    "insufficient-power": "能量不够",
    "not-in-reach": "这个格子不在你的范围内",
    "not-home-terrain": "只能在家园地形上建造",
    "hex-occupied": "这里已经有建筑（或者别人的时间旅行板块）了",
    "no-own-building": "这里没有你的建筑",
    "cannot-upgrade": "这个建筑不能这样升级",
    "limit-reached": "已经达到上限",
    "action-taken": "这个行动本轮已经被用过了",
    "tile-unavailable": "这个板块已经没有了",
    "space-occupied": "这个学者格已经有人了",
    "nothing-to-undo": "没有能撤销的：只能撤销自己这一回合里走的，结束回合以后就不能撤了",
    "must-terraform": "这回合兑换了“5 箱换 1 铲 + 1 书”：主行动只能做“改造并建造”",
    "not-implemented": "这一项还没做进引擎（船扩里先占位）",
    "no-shipyard": "还没有船厂：先把沿河的行会升级成船厂（4 工具 6 金币）",
    "no-ship-skill": "还没挑船厂技能板块",
    "invalid-choice": "选择无效",
    "bad-move": "操作格式不对",
};

/**
 * 按钮不能点的原因。界面上的按钮发出的指令格式一定是对的，
 * 所以引擎返回 bad-move 只有一种可能：这种指令引擎还没实现（比如 M1-5 时的能量行动）
 */
export function reasonText(e: RuleError): string {
    return e === "bad-move" ? "引擎还没实现" : RULE_ERROR_TEXT[e];
}

/**
 * 12 种能力板块：short 是放在小格子里的短名字（自己起的，不是官方译名），text 是效果。
 * 效果在 M3 实现，现在只是给人看的说明
 */
export const COMPETENCY_LABEL: Record<CompetencyId, { short: string; text: string }> = {
    incomeBookPower: { short: "书和能量", text: "收入：1 本任选颜色的书、1 能量" },
    bonusToolVpCoins: { short: "工具、分、金币", text: "立即：1 工具、5 分、2 金币" },
    passLowestScience: { short: "最低学科", text: "pass 时：最低的那门学科有几级就得几分" },
    incomeToolLevel: { short: "工具和学科", text: "收入：1 工具，任选学科前进 1 级" },
    bonusSpades: { short: "两把铲子", text: "立即：一次改造并建造，带 2 把免费铲子" },
    tower: { short: "塔楼", text: "立即：建一座中立塔楼（能量值 2，可以不放）；收入 2 能量、2 金币" },
    incomeVpCoins: { short: "分和金币", text: "收入：3 分、2 金币" },
    passCityVp: { short: "城市得分", text: "pass 时：每个城市板块 2 分" },
    borderWorkshopVp: { short: "边缘工坊", text: "在版图边缘的格子上建工坊得 3 分" },
    actionPower4: { short: "4 能量", text: "特殊行动：获得 4 能量" },
    scholarVp: { short: "学者得分", text: "派学者（含退回学者）得 2 分" },
    annexes: { short: "附楼", text: "立即：2 个中立附楼。每放一个用一次主行动：放在自己没有附楼的建筑上，能量值 +1，组城时算 2 座" },
    // 过去与未来扩展
    bookUnlock: { short: "书和解锁", text: "立即：1 本任选颜色的书、1 解锁" },
    timeTravelPowerTool: { short: "时间旅行", text: "立即：拿 1 个时间旅行板块并放下（放 1 个学者上去）；6 能量、1 工具" },
    cityVpBook: { short: "组城得分", text: "每组成一座城市：4 分、1 本任选颜色的书" },
    sailingTool: { short: "航行 +1", text: "立即：1 工具；航行范围与移动帆船步数一直 +1（不动航行轨，终局区域计分也算）" },
    actionGuildVpCoins: { short: "行会得分", text: "特殊行动：自己的每座行会 1 分、1 金币" },
    // 船扩
    shipColonise: { short: "殖民得分", text: "每用 1 艘帆船代替支付 1 个工坊的建造费用，得 3 分" },
    shipPassBig: { short: "大建得分", text: "pass 时：沿河地形格上的宫殿 / 大学 / 船厂 / 纪念碑（含白色的）每座 2 分" },
    shipSpecial: { short: "帆船", text: "特殊行动：免费获得 1 艘帆船（照常摆在码头相邻的河流格上）" },
    shipGoodsPort: { short: "箱子码头船", text: "拿牌时：3 箱、1 艘帆船、1 个码头标记（码头标记压在自己的临河建筑下；还没有临河建筑时，建出第一座立刻压上）" },
    shipPublicCoins: { short: "公共行动金币", text: "每做一次公共行动（书本行动、能量行动、船扩的 3 个 4 能量行动），得 2 金币" },
    shipTradeScore: { short: "贸易得分", text: "在别人的大学 / 宫殿 / 船厂 / 纪念碑上放贸易标记得 2 分，在工坊 / 行会 / 学院 / 塔上放得 1 分" },
    shipPassTrade: { short: "贸易跳过分", text: "pass 时：1 分，再按版图上自己的贸易标记每 3 个得 2 分" },
    // 拆城与重建扩展第二批
    rebuildButtonSpade: { short: "按钮铲", text: "特殊行动：获得 1 把铲子（改造并建造）" },
    rebuildFaith4: { short: "+4 信仰", text: "每大轮的科学奖励阶段，你的学科等级视为多 4 级（照此拿学科奖励）" },
    rebuildBonusSwap: {
        short: "换板块",
        text: "拿到时一次性：把手上这块回合奖励板块与公共区的 1 块交换。旧板块的跳过奖励照整份结算；新板块的立即收入当场领、"
            + "“持有期间”的能力立刻生效，本大轮的跳过阶段也按新板块算",
    },
    rebuildExtraRoundScore: {
        short: "额外得分",
        text: "每次按回合计分板块得分时，再额外得“该分数减 1”分（第 6 轮的计分板也算）；"
            + "计分板是“每推进 1 级学科得 1 分”那种时不给额外分",
    },
    rebuildNearbyScore: { short: "附近得分", text: "在与其他玩家直接相邻的地形格上建造或升级建筑时，相邻几名不同玩家就得几分" },
    rebuildSpadeSkip: {
        short: "铲跳过得分",
        text: "pass 时逐条检查，每条满足得 2 分：大建筑（要塞 / 大学 / 船厂，含白色的）2 座以上、行会（含白色的）3 座以上、"
            + "常驻学者 4 名以上、创新板块 2 块以上、改造等级 2 级以上",
    },
    rebuildSailingSkip: {
        short: "航跳过得分",
        text: "pass 时逐条检查，每条满足得 2 分：学院（学校 / 大学，含白色的）3 座以上、工坊（含白色的）7 座以上、"
            + "某门学科到 12 级、桥（含白色的）3 座以上、航行等级 3 级以上",
    },
};

/** 能力板块开了"DIY 平衡"（diyTiles）以后不一样的（引擎的 DIY_COMPETENCIES） */
export const COMPETENCY_LABEL_DIY: Partial<Record<CompetencyId, { short: string; text: string }>> = {
    actionPower4: { short: "6 能量", text: "特殊行动：获得 6 能量，不算主行动（做完还能做主行动）" },
};

/** 能力板块的短名字和说明：开了"DIY 平衡"用 DIY 版，没开用官方的 */
export function competencyLabel(id: CompetencyId, options: Pick<SetupOptions, "diyTiles"> = {}): { short: string; text: string } {
    return (options.diyTiles === true ? COMPETENCY_LABEL_DIY[id] : undefined) ?? COMPETENCY_LABEL[id];
}

/** 17 个宫殿板块的效果（收入另外从引擎的 PALACE_TILE_INCOME 算）。宫殿建好以后才生效 */
export const PALACE_TILE_EFFECT: Record<PalaceTileId, string> = {
    1: "特殊行动：2 工具",
    2: "特殊行动：一次改造并建造，带 2 把免费铲子",
    3: "特殊行动：把一座学校变回行会，得 3 分、1 工具（算建了一座行会）",
    4: "特殊行动：把一座工坊免费升成行会",
    5: "建宫殿时：免费拿一块能力板块",
    6: "特殊行动：一门学科前进 2 级",
    7: "pass 时：每座学校 3 分",
    8: "组成城市只要 6 能量值",
    9: "改造并建造时可以飞过 1~2 格（陆地、河流都行），每次飞行付 1 学者、得 5 分；终局区域计分时飞得到的也算连着",
    10: "建宫殿时：12 能量、2 本任选颜色的书",
    11: "建宫殿时：免费拿一个城市板块（算组成了一座城市）",
    12: "每建一座工坊 2 分",
    13: "特殊行动：3 金币、1 本任选颜色的书；每建一座行会 3 分",
    14: "组成城市时可以无视一格河（城市板块放在这格河上）；建宫殿时航行轨免费前进 2 格",
    15: "建宫殿时：一次带 2 把免费铲子的改造并建造、免费建 2 座桥、2 本任选颜色的书（可以同一学科）；顺序自己定，一份做完才能开始下一份",
    16: "建宫殿时：一座行会放到任意一个空的家园地形格上（不用在范围内，不能改造）",
    17: "建宫殿时：10 分",
    // 过去与未来扩展
    18: "每在学科上前进 1 级得 1 分",
    19: "pass 时：每个城市板块 3 分",
    20: "建宫殿时：1 学者，任选学科一共前进 4 级（一次 1 级，分开选）",
};

/**
 * 宫殿板块开了"DIY 平衡"（diyTiles）以后效果不一样的（收入另外从引擎的 palaceTileIncome 算）。
 * 说明和引擎的 DIY_PALACE_TILES 一致；1 号只改了收入，效果不变
 */
export const PALACE_TILE_EFFECT_DIY: Partial<Record<PalaceTileId, string>> = {
    2: "特殊行动：二选一，一次改造并建造带 2 把免费铲子，或者航行轨免费前进 1 格（照常拿奖励）",
    3: "特殊行动：把一座学校变回行会（算建了一座行会）",
    4: "特殊行动：把一座工坊免费升成行会；建宫殿时：1 工具，一次改造并建造带 1 把免费铲子",
    5: "建宫殿时：免费拿一块能力板块，那一格的学科多前进 1 级、那种颜色的书多拿 1 本",
    6: "特殊行动：任选学科一共前进 3 级（一次 1 级，分开选）",
    7: "pass 时：每座学校 2 分",
    8: "组成城市只要 3 座建筑、6 能量值",
    9: "改造并建造时可以飞过 1~2 格（陆地、河流都行），每次飞行付 1 学者、得 3 分，再任选一门学科前进 1 级；终局区域计分时飞得到的也算连着",
    11: "建宫殿时：免费拿一个城市板块（算组成了一座城市）；收入：一门学科前进 2 级",
    12: "特殊行动：8 能量，不算主行动（做完还能做主行动）；每建一座工坊 2 分",
    // 15 号只把 2 把铲子改成 3 把，其余跟官方说明走（官方说明以后改了也不用动这里）
    15: PALACE_TILE_EFFECT[15].replace("2 把免费铲子", "3 把免费铲子"),
};

/** 宫殿板块的名字：登记的 DIY 宫殿用它自己的中文名，其余写"宫殿板块 #N" */
export function palaceName(id: PalaceTileId): string {
    return palaceModule(id)?.text.name ?? `宫殿板块 #${id}`;
}

/** 宫殿板块的简短中文名（带编号），用于终局卡片等紧凑空间展示 */
const PALACE_TILE_SHORT: Partial<Record<PalaceTileId, string>> = {
    1: "2工具",
    2: "2铲建房",
    3: "学校变行会",
    4: "工坊升行会",
    5: "免费能力",
    6: "学科+2",
    7: "pass学校分",
    8: "6能组城",
    9: "飞行",
    10: "12能2书",
    11: "免费城市",
    12: "工坊+2分",
    13: "行会+3分",
    14: "跨河组城",
    15: "2铲2桥2书",
    16: "任意放行会",
    17: "10分",
    18: "学科每级1分",
    19: "pass城市分",
    20: "1学者学科+4",
};

const PALACE_TILE_SHORT_DIY: Partial<Record<PalaceTileId, string>> = {
    2: "2铲/航行+1",
    6: "学科+3",
    15: "3铲2桥2书",
};

/** 宫殿板块短名：登记的 DIY 宫殿用中文名，其余例如 "#9 飞行" */
export function palaceShortName(id: PalaceTileId, options: Pick<SetupOptions, "diyTiles"> = {}): string {
    const custom = palaceModule(id)?.text.name;
    if (custom !== undefined) return custom;
    const short = (options.diyTiles === true ? PALACE_TILE_SHORT_DIY[id] : undefined) ?? PALACE_TILE_SHORT[id];
    return short ? `#${id} ${short}` : `#${id}`;
}

/** 宫殿板块的效果：登记的 DIY 宫殿用它自己的说明；开了"DIY 平衡"用 DIY 版，没开用官方的 */
export function palaceEffect(id: PalaceTileId, options: Pick<SetupOptions, "diyTiles"> = {}): string {
    const custom = palaceModule(id)?.text.effect;
    if (custom !== undefined) return custom;
    return (options.diyTiles === true ? PALACE_TILE_EFFECT_DIY[id] : undefined) ?? PALACE_TILE_EFFECT[id];
}

/**
 * 18 种创新板块（DIY 版，开了"DIY 平衡"时用）：name 照 DIY 版板块的中文名，text 是效果。
 * 基础版和它不一样的写在 INNOVATION_LABEL_BASE 里；要按开关取用 innovationLabel
 */
export const INNOVATION_LABEL: Record<InnovationId, { name: string; text: string }> = {
    palace: { name: "宫殿", text: "立即：放一座中立宫殿（不拿宫殿板块），碗 III 里加 3 个能量指示物；收入 6 能量" },
    colleges: { name: "高等学院", text: "立即：每座学校 6 分" },
    workshop: { name: "工坊", text: "立即：放一座中立工坊，1 工具；收入 3 工具" },
    libraries: { name: "图书馆", text: "立即：等级最高的两门学科加起来有几级就得几分" },
    steel: { name: "炼钢厂", text: "立即：连着自己建筑的桥每座 6 分" },
    school: { name: "学校", text: "立即：放一座中立学校，拿一块能力板块（照常拿学科奖励）" },
    university: { name: "大学", text: "立即：放一座中立大学（不拿能力板块；有它的城市只要 3 座建筑）；收入 1 分、1 学者" },
    monument: { name: "纪念碑", text: "立即：放一座中立纪念碑（能量值 4；有它的城市只要 2 座建筑），7 分" },
    guild: { name: "公会", text: "立即：放一座中立行会，3 金币；收入 6 金币" },
    deusExMachina: { name: "机械神", text: "立即：每门学科前进 2 级；特殊行动：一次带 1 把免费铲子的改造并建造" },
    tradingRoutes: { name: "商贸之路", text: "pass 时：行会 1 / 2 / 3 / 4 座以上，得 3 / 5 / 7 / 10 分" },
    professors: { name: "教授", text: "特殊行动：1 学者、3 分" },
    communications: { name: "通讯", text: "立即：建筑分成几组（相邻、过桥连着的算一组），每组 3 分" },
    architecture: { name: "建筑学", text: "立即：地图上有几种不同形状的建筑，就任选学科前进几级；另得 10 分" },
    steamPower: { name: "蒸汽动力", text: "立即：1 学者，航行轨、改造轨各免费前进 1 格（照常拿奖励）" },
    leagueOfCities: { name: "城市联盟", text: "立即：每个城市板块 6 分" },
    sewerage: { name: "排水系统", text: "立即：每座工坊 2 分" },
    census: { name: "人口普查", text: "立即：建筑一共 9~10 / 11~12 / 13 座以上，得 12 / 18 / 24 分" },
    // 过去与未来扩展（只有一个版本）
    ponteVecchio: { name: "老桥", text: "立即：免费建一座白桥（不占自己 3 座桥的名额，别的和木桥一样）；组城时自己的每座桥算 1 点能量值（不算座数）；以后每组成一座城市，城里每座桥：2 金币，任选一门学科前进 2 级" },
    metropolis: { name: "大都会", text: "立即：最大的一组建筑（相邻、过桥连着的算一组）有 6 / 7 / 8 座以上，得 12 / 18 / 24 分" },
    constitution: { name: "宪法", text: "立即：自己所有建筑的能量值加起来（附楼 +1），有多少得多少分" },
    // 船扩 DIY 新增（编号 22 ~ 26，官方 1~21 已占；原来的 26~30 已从船扩删掉，只给老存档重放）
    dockyard: { name: "船坞", text: "立即：放一座白色船厂（同其他白色建筑规则）；特殊行动：获得 1 艘帆船" },
    landmark: { name: "地标", text: "立即：自己的大学 / 要塞 / 船厂 / 纪念碑（白色的也算）每座 6 分" },
    tradeLeague: { name: "贸易联盟", text: "立即：自己的贸易标记 6~8 / 9~11 / 12~15 个，得 12 / 18 / 24 分" },
    smallExemption: { name: "小额豁免", text: "立即：自己在其他玩家的工坊 / 行会 / 塔楼 / 学校上的贸易标记，每个 3 分" },
    tradeFleet: { name: "贸易船队", text: "立即：航行轨 +1 级，多 2 艘自己的帆船（帆船上限也 +2，一共最多 5 艘），这 2 艘可以立刻下水；再挑一格自己的临河建筑放一个码头，两艘船也可以跟着那个码头下水（允许拥有多个码头；换成贸易标记或退回时船回到供应堆）；特殊行动：船只移动" },
    outpost: { name: "前哨", text: "立即：建在版图边缘的建筑 3~4 / 5~6 / 7 座以上，得 12 / 18 / 24 分" },
    waterTransport: { name: "水路运输", text: "立即：自己最远的两座建筑之间要走 8~9 / 10~11 / 12 格以上，得 12 / 18 / 24 分（相邻一格算 1 步，河流格也照常算 1 步，走最省的那条）" },
    scienceExchange: { name: "科学交流", text: "立即：把两门不到 12 级的学科等级对调；pass 时：学科板上的常驻学者每名 1 分" },
    lighthouse: { name: "灯塔", text: "立即：在任意一格自己的家园地形上免费放一座白色灯塔，再做一次改造并建造（带 3 把免费铲子，可以分到几格用，盖工坊只能在第一铲那格选）；收入 2 能量、2 金币" },
    relocation: { name: "迁都", text: "持有者：自己要塞（含白色要塞）所在的城市只要 3 个地形格（魔力还是 7），拿城市板块时额外 +2 分；特殊行动：把自己的一座要塞和一座工坊换个位置（不触发别人蹭魔力）" },
    // 拆城与重建扩展（自制，编号 27 ~ 35）新增的 4 块
    tradeCooperation: { name: "经贸合作", text: "立即：自己的宫殿、大学每座 6 分，行会每座 3 分" },
    threeLine: { name: "三线建设", text: "立即：自己的不临河建筑 4 / 5 / 6 座以上，得 12 / 18 / 24 分" },
    cityBuild: { name: "城市建设", text: "立即：1 个附楼、免费建 2 座桥（用自己的桥）；再挑一张自己已经拿到的城市板块，领它的分数和资源（不拿钥匙，也不触发任何关于建立城市的计分）" },
    timeTravel: { name: "时间旅行", text: "特殊行动：拿 1 个时间旅行板块并放下（放 1 个学者上去）；以后在自己的任意时间旅行板块上建工坊（含白色工坊）时，额外得 1 分和 1 本任选颜色的书" },
};

/** 基础版（没开"DIY 平衡"时用）和 DIY 版不一样的：名字照基础版扫描图上印的，效果照引擎的 INNOVATIONS_BASE */
export const INNOVATION_LABEL_BASE: Partial<Record<InnovationId, { name: string; text: string }>> = {
    palace: { name: "宫殿", text: "立即：放一座中立宫殿（不拿宫殿板块），碗 III 里加 2 个能量指示物；收入 4 能量" },
    colleges: { name: "学院", text: "立即：每座学校 5 分" },
    workshop: { name: "车间", text: "立即：放一座中立工坊；收入 3 工具" },
    steel: { name: "钢架桥", text: "立即：连着自己建筑的桥 1 / 2 / 3 座以上，得 8 / 12 / 18 分" },
    university: { name: "大学", text: "立即：放一座中立大学（不拿能力板块；有它的城市只要 3 座建筑）；收入 2 分" },
    guild: { name: "公会", text: "立即：放一座中立行会；收入 5 金币" },
    deusExMachina: { name: "扭转乾坤", text: "立即：1 本任选颜色的书，每门学科前进 1 级；特殊行动：一次带 1 把免费铲子的改造并建造" },
    tradingRoutes: { name: "贸易之路", text: "pass 时：每座行会 2 分" },
    communications: { name: "通讯系统", text: "立即：建筑分成几组（相邻、过桥连着的算一组），4 / 5 / 6 组以上得 8 / 12 / 18 分" },
    leagueOfCities: { name: "城市联盟", text: "立即：每个城市板块 5 分" },
    census: { name: "人口普查", text: "立即：建筑一共 7~8 / 9~10 / 11 座以上，得 8 / 12 / 18 分" },
};

/** 创新板块的名字和效果：开了"DIY 平衡"用 DIY 版，没开用基础版 */
export function innovationLabel(id: InnovationId, options: Pick<SetupOptions, "diyBalance" | "diyFactions">): { name: string; text: string } {
    if (options.diyBalance === true) return INNOVATION_LABEL[id];
    const base = INNOVATION_LABEL_BASE[id] ?? INNOVATION_LABEL[id];
    // 学院：只要碰过任何一个 DIY 包（含只开 DIY@pyc）就是每座学校 6 分；名字照基础版那块（图没换）
    if (id === "colleges" && options.diyFactions !== undefined) return { name: base.name, text: INNOVATION_LABEL[id].text };
    return base;
}

/** 宫殿板块 15 的三份奖励（顺序自己定，但一份做完才能开始下一份） */
export const REWARD_PACKAGE_LABEL: Record<RewardPackage, string> = {
    spades: "2 把免费铲子改造并建造",
    bridges: "免费建 2 座桥",
    books: "2 本任选颜色的书",
};

/** 10 个回合奖励板块：short 是短名字（自己起的），text 是板块上印的内容 */
export const BONUS_TILE_LABEL: Record<BonusTileId, { short: string; text: string }> = {
    riverWorkshop: { short: "河边工坊", text: "在河边建工坊得 2 分；航行范围与移动帆船步数 +1" },
    scholarSend: { short: "派学者", text: "派学者得 2 分；收入 1 学者" },
    guildBuild: { short: "建行会", text: "建行会得 3 分；收入 3 能量" },
    bigBuildingsPass: { short: "大建筑", text: "pass 时每座大学、宫殿得 4 分；收入 1 工具" },
    spadeAction: { short: "铲子", text: "特殊行动：1 铲改造并建造；收入 1 本任选颜色的书" },
    bridgeAction: { short: "建桥", text: "特殊行动：免费建桥；收入 1 本任选颜色的书" },
    levelAction: { short: "学科", text: "特殊行动：任选学科前进 1 级；收入 2 工具" },
    schoolsPass: { short: "学校", text: "pass 时每座学校任选学科前进 1 级；收入 4 金币" },
    power4coins2: { short: "能量和金币", text: "收入 4 能量、2 金币" },
    coins6: { short: "6 金币", text: "收入 6 金币" },
    // 过去与未来扩展
    timeTravelAction: { short: "时间旅行", text: "特殊行动：拿 1 个时间旅行板块并放下（放 1 个学者上去）；收入 4 能量" },
    bridgePass: { short: "桥", text: "pass 时每座桥 3 分；收入 3 金币" },
    workshopPass: { short: "工坊", text: "pass 时每座工坊 1 分；收入任选学科前进 1 级" },
    // 船扩（短名字照玩家自己起的名）
    tradeMarkScholar: { short: "跳过信仰+船", text: "pass 时版图上你每有 3 个贸易标记，任选学科前进 1 级；收入 1 艘帆船" },
    competencyBook: { short: "能力板块得书", text: "拿到能力板块时（专属的也算）额外得 1 本任选颜色的书；收入 3 金币" },
    guildTools: { short: "行会得工人", text: "特殊行动：版图上你每有 1 座行会得 1 工具；收入 3 能量" },
    tradeMarkScore: { short: "贸易标记得分", text: "放置贸易标记时额外得 1 分；特殊行动：得 1 艘帆船" },
    coloniseScore: { short: "殖民得分", text: "用帆船代替支付工坊的建造费用时额外得 3 分；收入 4 能量" },
    cityShip: { short: "城市得船", text: "组成城市时得 2 分和 1 艘帆船；收入 2 金币" },
    shipMoveBonus: { short: "船只+移动", text: "特殊行动：船只移动一次（单独一个叉）；收入 1 艘帆船" },
    // 拆城与重建扩展第二批
    rebuildGuildScore: { short: "行会得分", text: "特殊行动：版图上每座自己的行会 1 分、1 金币；收入 1 工具" },
    rebuildBigBooks: { short: "大建得书", text: "特殊行动：版图上每座自己的宫殿、大学各 1 本任选颜色的书；收入 3 金币" },
    rebuildSailingPass: { short: "航行等级分", text: "pass 时每 1 级航行等级 3 分；收入 2 金币" },
    rebuildCityScore: { short: "建城得分", text: "组成城市时 4 分，再选 1 门学科前进 2 级；收入 3 能量" },
    rebuildSettlementPass: { short: "聚落得分", text: "pass 时每个聚落 1 分；特殊行动：1 把能多伸 1 格的铲子（改造并建造）" },
    rebuildPublicBean: { short: "公共行动得豆", text: "每做一次公共行动（书本行动、能量行动）1 金币、1 颗能量豆（直接进碗 III）；收入 1 工具" },
    rebuildInnovationDiscount: { short: "创新少书", text: "研发创新板块时少付 1 本任选颜色的书；收入 1 本任选颜色的书" },
};

/** 回合奖励板块开了"DIY 平衡"（diyTiles）以后不一样的（引擎的 DIY_BONUS_TILES） */
export const BONUS_TILE_LABEL_DIY: Partial<Record<BonusTileId, { short: string; text: string }>> = {
    power4coins2: { short: "能量和金币", text: "收入 4 能量、3 金币" },
};

/** 回合奖励板块开了船扩（ships）以后替换牌面的说明（大建筑含船厂） */
export const BONUS_TILE_LABEL_SHIP: Partial<Record<BonusTileId, { short: string; text: string }>> = {
    bigBuildingsPass: { short: "大建筑", text: "pass 时每座大学、宫殿、船厂（含白色船厂）得 4 分；收入 1 工具" },
};

/** 回合奖励板块的名字和说明：开了船扩时大建筑用船扩替换版，开了"DIY 平衡"用 DIY 版，没开用官方的 */
export function bonusTileLabel(id: BonusTileId, options: Pick<SetupOptions, "diyTiles" | "ships"> = {}): { short: string; text: string } {
    if (options.ships === true && BONUS_TILE_LABEL_SHIP[id] !== undefined) return BONUS_TILE_LABEL_SHIP[id]!;
    return (options.diyTiles === true ? BONUS_TILE_LABEL_DIY[id] : undefined) ?? BONUS_TILE_LABEL[id];
}

/**
 * 船扩 81 版起 4 箱可以拿掉的那几处"船只移动"，在界面上怎么叫（决策按钮、日志都用这一套）：
 * "shipyard" 是船厂面板最下面那块八边形、"bonus:…" 是回合奖励板块上的、"innovation:…" 是创新板块上的
 */
export function shipMoveXLabel(source: string, options: Pick<SetupOptions, "diyBalance" | "diyTiles"> = {}): string {
    if (source === "shipyard") return "船厂面板下方的船只移动";
    if (source.startsWith("bonus:")) {
        const id = source.slice("bonus:".length) as BonusTileId;
        return `回合奖励「${bonusTileLabel(id, options).short}」上的船只移动`;
    }
    if (source.startsWith("innovation:")) {
        const id = source.slice("innovation:".length) as InnovationId;
        return `创新板块「${innovationLabel(id, options).name}」上的船只移动`;
    }
    return source;
}

/** 回合奖励板块上的特殊行动（橙色八边形）做什么 */export const SPECIAL_ACTION_LABEL: Record<
    "spade" | "bridge" | "level" | "chrono" | "guildTools" | "ship1" | "shipMove" | "guildScore" | "bigBooks" | "settlementSpade",
    string
> = {
    spade: "免费 1 铲改造并建造",
    bridge: "免费建一座桥",
    level: "任选学科前进 1 级",
    chrono: "拿 1 个时间旅行板块并放下",
    guildTools: "每座行会得 1 工具",
    ship1: "得 1 艘帆船",
    shipMove: "船只移动",
    guildScore: "每座行会 1 分、1 金币",
    bigBooks: "每座宫殿、大学 1 本任选颜色的书",
    settlementSpade: "1 把多伸 1 格的铲子，改造并建造",
};

/** 7 种资源转换 */
export const CONVERSION_LABEL: Record<ConversionId, string> = {
    power5ToScholar: "5 能量 → 1 学者",
    power5ToBook: "5 能量 → 1 本书",
    power3ToTool: "3 能量 → 1 工具",
    power1ToCoin: "1 能量 → 1 金币",
    scholarToTool: "1 学者 → 1 工具",
    toolToCoin: "1 工具 → 1 金币",
    bookToCoin: "1 本书 → 1 金币",
};

/** 轮抽的 4 类东西 */
export const DRAFT_CATEGORY_NAME: Record<DraftCategory, string> = {
    planning: "规划板", faction: "派系", bonusTile: "回合奖励板块", palaceTile: "宫殿板块", shipSkill: "船厂技能板块",
};

/**
 * 回合计分板块（M1-7 起引擎里才有这些编号；之前的编号是 rs-1 这样的临时编号，查不到就显示背面）。
 * 左半边：这一轮每做一次某种行动得几分；右半边：轮末某门学科每几级拿什么
 */
export const ROUND_SCORE_LABEL: Record<string, { action: string; science: string }> = {
    workshopLaw: { action: "每建 1 个工坊 +2 分", science: "法律每 3 级：1 个学者" },
    workshopBanking: { action: "每建 1 个工坊 +2 分", science: "银行每 3 级：4 能量" },
    guildLaw: { action: "每建 1 个行会 +3 分", science: "法律每 3 级：1 本任选颜色的书" },
    guildMedicine: { action: "每建 1 个行会 +3 分", science: "医学每 4 级：1 把免费铲子" },
    schoolBanking: { action: "每建 1 个学校 +4 分", science: "银行每 1 级：1 金币" },
    bigMedicine: { action: "每建 1 个宫殿或大学 +5 分", science: "医学每 2 级：1 个工具" },
    bigBanking: { action: "每建 1 个宫殿或大学 +5 分", science: "银行每 2 级：1 个工具" },
    spadeEngineering: { action: "每用 1 把铲子 +2 分", science: "工程每 1 级：1 金币" },
    levelMedicine: { action: "学科每前进 1 级 +1 分", science: "医学每 3 级：1 本任选颜色的书" },
    cityEngineering: { action: "每拿 1 个城市板块 +5 分", science: "工程每 4 级：1 把免费铲子" },
    trackEngineering: { action: "每推进 1 次航行轨或改造轨 +3 分", science: "工程每 3 级：1 个学者" },
    innovationLaw: { action: "每拿 1 个创新板块 +5 分", science: "法律每 2 级：3 能量" },
    // 船扩加的 5 块（同时保留 6 经济学 1 解锁与 6 经济学 1 航行）
    coloniseMedicine: { action: "每殖民 1 次（退 1 艘紧邻的船抵掉工坊的 1 工具 2 金币）+3 分", science: "医学每 4 级：1 艘帆船（照通常规则下水）" },
    tradeMarkEngineering: { action: "每放置 1 个贸易标记 +2 分", science: "工程每 6 级：免费 1 级航行（照常拿新格子的奖励）" },
    cityLaw: { action: "每拿 1 个城市板块 +5 分", science: "法律每 4 级：1 艘帆船（照通常规则下水）" },
    tradeMarkBanking: { action: "每放置 1 个贸易标记 +2 分", science: "银行每 6 级：1 个解锁标记" },
    tradeMarkBankingSailing: { action: "每放置 1 个贸易标记 +2 分", science: "银行每 6 级：免费 1 级航行（照常拿新格子的奖励）" },
};

/** 回合计分板块开了船扩（ships）以后替换牌面的说明（大建含船厂） */
export const ROUND_SCORE_LABEL_SHIP: Record<string, { action: string; science: string }> = {
    bigMedicine: { action: "每建 1 个宫殿、大学或船厂（含白色船厂）+5 分", science: "医学每 2 级：1 个工具" },
    bigBanking: { action: "每建 1 个宫殿、大学或船厂（含白色船厂）+5 分", science: "银行每 2 级：1 个工具" },
};

/** 回合计分板块说明：开了船扩时 2 块大建板用船扩替换版，否则用官方基础版 */
export function roundScoreLabel(id: string, options: Pick<SetupOptions, "ships"> = {}): { action: string; science: string } | undefined {
    if (options.ships === true && ROUND_SCORE_LABEL_SHIP[id] !== undefined) return ROUND_SCORE_LABEL_SHIP[id];
    return ROUND_SCORE_LABEL[id];
}

/** 船扩可选的第 2 终局计分板（第二大链，6 选 1，第 1/2/3 名 18/12/6 分） */
export const SECOND_FINAL_LABEL: Record<SecondFinalScoreId, { name: string; unit: string; short: string; text: string }> = {
    edge: {
        name: "边地建筑数",
        unit: "座",
        short: "相连建筑群内位于版图边缘格的建筑数",
        text: "计算位于游戏版图边缘格的建筑数量（遵循区域计分规则：只计单个直接或间接相连建筑群内的最大值）；第 1/2/3 名得 18/12/6 分",
    },
    clusters: {
        name: "建筑聚落数",
        unit: "块",
        short: "相连建筑群内直接相连聚落的数量",
        text: "计算游戏版图上建筑聚落（直接相邻或过桥连成的一块聚落）的数量（遵循区域计分规则：只计单个直接或间接相连建筑群内的最大值）；第 1/2/3 名得 18/12/6 分",
    },
    largestCluster: {
        name: "最大聚落建筑数",
        unit: "座",
        short: "最大一块直接相连聚落内的建筑数",
        text: "计算游戏版图上最大一块聚落（仅直接相邻或过桥相连）内的建筑数量；第 1/2/3 名得 18/12/6 分",
    },
    maxDistance: {
        name: "最大距离",
        unit: "格",
        short: "相连建筑群中最远两座建筑之间的格数",
        text: "计算同一直接或间接相连建筑群中，2 座彼此分开最长距离的建筑之间的最短路径格数；第 1/2/3 名得 18/12/6 分",
    },
    bigBuildingDistance: {
        name: "大型建筑最大距离",
        unit: "格",
        short: "相连的宫殿、大学、船厂间最长距离",
        text: "计算同一直接或间接相连建筑群中，宫殿、大学、船厂之间任意 2 座的最长最短路径格数（3 座都建取最大值）；第 1/2/3 名得 18/12/6 分",
    },
    tradeMarks: {
        name: "最多贸易标记数",
        unit: "个",
        short: "版图上自己贸易标记的总数（无需相连）",
        text: "计算游戏版图上自己贸易标记的数量（无需任何方式相连）；第 1/2/3 名得 18/12/6 分",
    },
};

/** 终局回合计分板块：盖在第 6 轮板块的右半边，第 6 轮时和那一轮的回合计分板块一起算分 */
export const FINAL_ROUND_LABEL: Record<FinalRoundScoreId, string> = {
    guild: "最后一轮：每建 1 个行会 +3 分",
    borderWorkshop: "最后一轮：在版图边缘每建 1 个工坊 +3 分",
    school: "最后一轮：每建 1 个学校 +4 分",
    workshop: "最后一轮：每建 1 个工坊 +2 分",
    tradeMark: "最后一轮：每放置 1 个贸易标记 +2 分",
    bigBuilding: "最后一轮：每建 1 个宫殿、大学或船厂（含白色船厂）+5 分",
};

/** 城市板块（M1-7 起引擎里才有这些编号）。组成城市时拿一张，另外都给 1 把钥匙 */
export const CITY_TILE_LABEL: Record<string, string> = {
    tools: "4 分 + 3 个工具",
    spades: "5 分 + 2 把免费铲子",
    books: "5 分 + 2 本任选颜色的书",
    coins: "6 分 + 6 金币",
    levels: "7 分 + 每门学科前进 1 级",
    power: "8 分 + 8 能量",
    scholar: "8 分 + 1 个学者",
    ships: "3 分 + 2 艘帆船",
    sailing: "5 分 + 航行轨前进 1 格",
    unlock: "6 分 + 1 解锁",
};

/** 9 种城市板块（含船扩的 2 种），按分数从低到高摆 */
export const CITY_TILES_IN_ORDER: CityTileId[] = ["ships", "tools", "spades", "books", "sailing", "coins", "levels", "power", "scholar"];
