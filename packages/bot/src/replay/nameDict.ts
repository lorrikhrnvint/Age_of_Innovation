// BGA 中文日志里的派系 / 地形 / 宫殿 / 书行动 / 回合计分 / 创新 / 能力 / 奖励板 / 学科 字典。
import type {
    BonusTileId, BookActionId, BuildingType, CompetencyId, Discipline, FactionId, FinalRoundScoreId,
    InnovationId, PalaceTileId, PlanningId, RoundScoreId, Terrain,
} from "@aoi/engine/aoi";

export const FACTION_BY_NAME: Record<string, FactionId> = {
    "天佑者": "blessed",
    "Blessed": "blessed",
    "猫人": "felines",
    "Felines": "felines",
    "哥布林": "goblins",
    "Goblins": "goblins",
    "幻术师": "illusionists",
    "Illusionists": "illusionists",
    "发明家": "inventors",
    "Inventors": "inventors",
    "蜥蜴人": "lizards",
    "蜥蜴": "lizards",
    "Lizards": "lizards",
    "鼹鼠": "moles",
    "Moles": "moles",
    "僧侣": "monks",
    "Monks": "monks",
    "航海家": "navigators",
    "Navigators": "navigators",
    "奥尔马": "omar",
    "奥马尔": "omar",
    "Omar": "omar",
    "哲学家": "philosophers",
    "Philosophers": "philosophers",
    "通灵者": "psychics",
    "Psychics": "psychics",
};

export const TERRAIN_BY_NAME: Record<string, Terrain> = {
    "沙漠": "desert",
    "Desert": "desert",
    "平原": "plains",
    "Plains": "plains",
    "沼泽": "swamp",
    "Swamp": "swamp",
    "湖泊": "lake",
    "Lake": "lake",
    "森林": "forest",
    "Forest": "forest",
    "山地": "mountain",
    "山脉": "mountain",
    "Mountains": "mountain",
    "Mountain": "mountain",
    "荒原": "wasteland",
    "荒地": "wasteland",
    "Wasteland": "wasteland",
};

export const DISCIPLINE_BY_NAME: Record<string, Discipline> = {
    "Banking": "banking",
    "银行": "banking",
    "银行学科": "banking",
    "火": "banking",
    "火教轨": "banking",
    "火书": "banking",
    "Law": "law",
    "法律": "law",
    "法律学科": "law",
    "水": "law",
    "水教轨": "law",
    "水书": "law",
    "Engineering": "engineering",
    "工程": "engineering",
    "工程学科": "engineering",
    "土": "engineering",
    "土教轨": "engineering",
    "土书": "engineering",
    "Medicine": "medicine",
    "医学": "medicine",
    "医学学科": "medicine",
    "气": "medicine",
    "气教轨": "medicine",
    "气书": "medicine",
};

export const BONUS_BY_CLASS: Record<number, BonusTileId> = {
    1: "riverWorkshop",
    2: "scholarSend",
    3: "guildBuild",
    4: "bigBuildingsPass",
    5: "spadeAction",
    6: "bridgeAction",
    7: "levelAction",
    8: "schoolsPass",
    9: "power4coins2",
    10: "coins6",
};

export const BOOK_ACTION_BY_TEXT: Record<string, BookActionId> = {
    "花费1书移动5点魔力": "power5",
    "花费1书获得2个学科等级": "levels2",
    "花费2书获得6个金币": "coins6",
    "支付2书将1个工坊升级为1个公会": "freeGuild",
    "花费2书每有1个公会得2分": "guildVp",
    "花费3书获得3铲并执行转换建造行动": "spade3",
};

export const ROUND_SCORE_BY_TEXT: Record<string, RoundScoreId> = {
    "建造工坊时+2分 / 轮末: 法律学科每3级得1学者": "workshopLaw",
    "建造工坊时+2分 / 轮末: 银行学科每3级得4魔力": "workshopBanking",
    "建造公会时+3分 / 轮末: 法律学科每3级得1书": "guildLaw",
    "建造公会时+3分 / 轮末: 医学学科每4级得1铲": "guildMedicine",
    "建造学校时+4分 / 轮末: 银行学科每1级得1金币": "schoolBanking",
    "建造宫殿或大学时+5分 / 轮末: 医学学科每2级得1工具": "bigMedicine",
    "建造宫殿或大学时+5分 / 轮末: 银行学科每2级得1工具": "bigBanking",
    "每使用1铲+2分 / 轮末: 工程学科每1级得1金币": "spadeEngineering",
    "任意学科每前进1步+1分 / 轮末: 医学学科每3级得1书": "levelMedicine",
    "建立城市时+5分 / 轮末: 工程学科每4级得1铲": "cityEngineering",
    "航行/铲子轨道每前进1步+3分 / 轮末: 工程学科每3级得1学者": "trackEngineering",
    "每获得1个创新板块+5分 / 轮末: 法律学科每2级得3魔力": "innovationLaw",
};

// 第 6 轮的右半边在日志里是"无（最后一轮）"，需结合左半边动作和前 5 轮未使用的板块推断
export const ROUND6_ACTION_BY_LEFT_TEXT: Record<string, RoundScoreId[]> = {
    "建造工坊时+2分": ["workshopLaw", "workshopBanking"],
    "建造公会时+3分": ["guildLaw", "guildMedicine"],
    "建造学校时+4分": ["schoolBanking"],
    "建造宫殿或大学时+5分": ["bigMedicine", "bigBanking"],
    "每使用1铲+2分": ["spadeEngineering"],
    "任意学科每前进1步+1分": ["levelMedicine"],
    "建立城市时+5分": ["cityEngineering"],
    "航行/铲子轨道每前进1步+3分": ["trackEngineering"],
    "每获得1个创新板块+5分": ["innovationLaw"],
};

export const FINAL_ROUND_SCORE_BY_TEXT: Record<string, FinalRoundScoreId> = {
    "建造公会时+3分": "guild",
    "在地图边缘建造工坊时+3分": "borderWorkshop",
    "建造学校时+4分": "school",
    "建造工坊时+2分": "workshop",
};

export const INNOVATION_BY_PREFIX: Array<[string, InnovationId]> = [
    ["Palace", "palace"],
    ["Colleges", "colleges"],
    ["Workshop", "workshop"],
    ["Libraries", "libraries"],
    ["Steelworks", "steel"],
    ["Schools", "school"],
    ["University", "university"],
    ["Monument", "monument"],
    ["Guilds", "guild"],
    ["Deus Ex Machina", "deusExMachina"],
    ["Trading Routes", "tradingRoutes"],
    ["Professors", "professors"],
    ["Communications", "communications"],
    ["Architecture", "architecture"],
    ["Steam Power", "steamPower"],
    ["League of Cities", "leagueOfCities"],
    ["Sewerage", "sewerage"],
    ["Census", "census"],
];

export const COMPETENCY_BY_TEXT: Record<string, CompetencyId> = {
    "收入：1魔力和1本任意书": "incomeBookPower",
    "立即+5分、+2金币、+1工具": "bonusToolVpCoins",
    "跳过时：按4条学科中最低的等级获得分数": "passLowestScience",
    "收入：1工具和1个学科等级": "incomeToolLevel",
    "立即再执行一次带2铲的回合": "bonusSpades",
    "建造1个中立灯塔(能量2)，收入2金币2魔力": "tower",
    "收入：2金币和3分": "incomeVpCoins",
    "跳过时：每个城镇板块+2分": "passCityVp",
    "在地图边缘建造工坊时+3分": "borderWorkshopVp",
    "行动：获得4魔力": "actionPower4",
    "派遣1个学者时+2分": "scholarVp",
    "获得2个中立附楼；行动：放1个附楼(建筑能量+1且建城时算2个建筑)": "annexes",
};

export const BUILDING_BY_NAME: Record<string, BuildingType> = {
    "工坊": "workshop",
    "公会": "guild",
    "行会": "guild",
    "学校": "school",
    "大学": "university",
    "宫殿": "palace",
};

export function lookupFaction(raw: string): FactionId {
    const cleaned = raw.trim();
    if (cleaned in FACTION_BY_NAME) return FACTION_BY_NAME[cleaned];
    for (const [k, v] of Object.entries(FACTION_BY_NAME)) {
        if (cleaned.startsWith(k) || cleaned.endsWith(k)) return v;
    }
    throw new Error(`未知派系：${raw}`);
}

export function lookupTerrain(raw: string): Terrain {
    const cleaned = raw.replace(/\(.*?\)/g, "").trim();
    if (cleaned in TERRAIN_BY_NAME) return TERRAIN_BY_NAME[cleaned];
    throw new Error(`未知地形：${raw}`);
}

export function lookupInnovation(raw: string): InnovationId {
    const cleaned = raw.trim();
    for (const [prefix, id] of INNOVATION_BY_PREFIX) {
        if (cleaned.startsWith(prefix)) return id;
    }
    throw new Error(`未知创新板块：${raw}`);
}

export function parsePalaceId(raw: string): PalaceTileId {
    const m = /#?(\d+)/.exec(raw);
    if (!m) throw new Error(`未知宫殿编号：${raw}`);
    const id = Number(m[1]);
    if (id < 1 || id > 16) throw new Error(`宫殿编号超出基础范围：${raw}`);
    return id;
}

export function parseBonusClass(raw: string): BonusTileId {
    const m = /\[类(\d+)\]/.exec(raw);
    if (!m) throw new Error(`未知奖励板类别：${raw}`);
    const cls = Number(m[1]);
    const id = BONUS_BY_CLASS[cls];
    if (id === undefined) throw new Error(`未知奖励板类别号：${cls}`);
    return id;
}
