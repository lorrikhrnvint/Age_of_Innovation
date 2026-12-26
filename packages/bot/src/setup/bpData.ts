// BP 模拟器的数据（M9-4）：tools/assets/make_bp_data.py 从 @月海 的 BP 模拟器里读出来的，写在 game-assets/bp-data.json。
// 这里只管它长什么样、名字怎么对上引擎的编号。读文件的事在用它的地方（服务器、评测脚本）。
import type { BonusTileId, FactionId, PalaceTileId, PlanningId } from "@aoi/engine/aoi";

export interface BpItem {
    /** BP 模拟器里的名字："SH3.章鱼"、"发明家"、"铲行动+1书收入"、"绿" */
    key: string;
    /** 出场几次 */
    count: number;
    /** 拿第 1 名的比例 */
    win: number;
}

export interface BpData {
    source: string;
    generated: string;
    /** 一共几局 */
    games: number;
    cats: { palace: BpItem[]; race: BpItem[]; bon: BpItem[]; color: BpItem[] };
    /** 规划板颜色按"这一局拿掉了哪种颜色"分开统计：colorWithout[拿掉的][颜色] */
    colorWithout: Record<string, Record<string, { count: number; win: number }>>;
}

// ---------- 名字 → 引擎的编号 ----------
// 对照是按 BP 模拟器里每个选项用的图片定的（派系图 Omar.png、地形图 lakes.png、回合奖励板块 BON01～10），
// 不是按外号猜的。回合奖励板块的 1～10 号和引擎 BonusTileId 的顺序一样

/** 派系 */
export const BP_FACTION: Readonly<Record<string, FactionId>> = {
    "发明家": "inventors",      // Inventors.png
    "鼹鼠人": "moles",          // Moles.png
    "哲学家": "philosophers",   // Philosophers.png
    "先知": "omar",             // Omar.png
    "通灵师": "psychics",       // Psychics.png
    "航海家": "navigators",     // Navigators.png
    "哥布林": "goblins",        // Goblins.png
    "幻术师": "illusionists",   // Illusionists.png（引擎里叫魔术师）
    "猫人": "felines",          // Felines.png
    "僧侣": "monks",            // Monks.png
    "蜥蜴人": "lizards",        // Lizards.png
    "天佑者": "blessed",        // Blessed.png（引擎里叫圣者）
};

/** 回合奖励板块 */
export const BP_BONUS_TILE: Readonly<Record<string, BonusTileId>> = {
    "河D分+临时航": "riverWorkshop",      // 1 号：河边建工坊得分，航行 +1
    "插P分+P收入": "scholarSend",         // 2 号：派学者得分，收入 1 学者
    "TP分+3魔收入": "guildBuild",         // 3 号：建行会得分，收入 3 能量
    "大建分+1工收入": "bigBuildingsPass",  // 4 号：pass 时大学、宫殿、船厂得分（船扩新牌面），收入 1 工具
    "铲行动+1书收入": "spadeAction",       // 5 号
    "桥行动+1书收入": "bridgeAction",      // 6 号
    "信仰行动+2工收入": "levelAction",     // 7 号：特殊行动学科前进 1 级，收入 2 工具
    "TE信仰+4元收入": "schoolsPass",       // 8 号：pass 时每座学校学科前进 1 级，收入 4 金币
    "4魔收入+2元收入": "power4coins2",     // 9 号
    "6元收入": "coins6",                   // 10 号
};

/** 规划板颜色 → 地形 */
export const BP_PLANNING: Readonly<Record<string, PlanningId>> = {
    "绿": "forest",
    "黑": "swamp",
    "红": "wasteland",
    "黄": "desert",
    "棕": "plains",
    "灰": "mountain",
    "蓝": "lake",
};

/** 宫殿板块："SH3.章鱼" → 3 */
export function bpPalaceTile(key: string): PalaceTileId | null {
    const m = /^SH(\d+)\./.exec(key);
    return m === null ? null : Number(m[1]);
}
