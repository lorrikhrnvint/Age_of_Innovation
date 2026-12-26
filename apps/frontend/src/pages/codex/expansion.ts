// 过去与未来扩展的组件。引擎还没有扩展，名字和效果先写在这里（照官方规则书，见项目文档"规则-过去与未来扩展"）；
// 以后引擎加了扩展，改成和 data.ts 里一样从引擎的内容表算。
// 图片由 tools/assets/make_game_assets.py 的 make_expansion 生成
import { assetUrl, type AssetKind } from "../../aoi/assets.ts";
import type { CodexItem } from "./data.ts";

/** text 用"；"分成大图下面的几行；卡片上那一句默认是第一行 */
function tile(kind: AssetKind, id: string, name: string, text: string, note?: string): CodexItem {
    const lines = text.split("；");
    return { id, name, note: note ?? lines[0], lines, img: assetUrl(kind, id) };
}

export const EXPANSION_FACTIONS: CodexItem[] = [
    tile("faction", "aristocrats", "贵族",
        "开局：法律、工程各前进 1 级，获得 4 能量；每建成一座宫殿、大学或船厂（含白色的）：1 工具，再立即一次改造并建造，带 2 把免费铲子（3~5 人局 3 把）",
        "建宫殿、大学、船厂时得工具和免费铲子"),
    tile("faction", "libellas", "蜻蜓人",
        "开局：4 块蜻蜓人专属能力板块放在身边；前 4 次拿普通能力板块时：再拿 1 块专属能力板块，并在那块普通能力板块的学科前进 1 级、拿 1 本同色的书；专属能力板块：1 工具 + 3 金币 / 1 工具 + 1 解锁 / 1 学者 / 4 能量 + 免费建 1 座桥",
        "前 4 次拿能力板块时多拿一块专属的"),
    tile("faction", "riverguards", "河流守卫",
        "开局：法律、医学各前进 1 级；放完第一批工坊、选好回合奖励以后：免费建 1 座桥；收入：版图上自己的每座桥 1 工具",
        "开局送 1 座桥；每座桥收入 1 工具"),
    tile("faction", "mechas", "机械人",
        "开局：工程前进 2 级，1 解锁；每做一次书本行动：3 分，任选学科前进 1 级",
        "每次书本行动得 3 分、学科 1 级"),
    tile("faction", "futurists", "未来人",
        "开局：法律、医学各前进 1 级；3 块收入板块自己分配，放在第 2、4、6 轮的回合计分板块旁边；两块利润板块放在计分轨 30、40 格上，自己选哪面朝上；放完第一批工坊以后、其他开局能力之前：放 1 个时间旅行板块；第 2、4、6 轮收入时：多拿旁边那块收入板块（2 本书 / 1 解锁 / 2 工具）；第一次到达或越过 30、40 分：拿那块利润板块上的东西（30：4 金币或 1 个时间旅行板块；40：3 工具或学科共前进 4 级）",
        "第 2、4、6 轮多一份收入；30、40 分时拿奖励"),
    tile("faction", "urbaneers", "城市规划师",
        "开局：法律、银行各前进 1 级；每组成一座城市：获得 3 能量，并可以免费把一座工坊升成行会",
        "组城时得 3 能量、免费升一座行会"),
];

export const EXPANSION_PALACES: CodexItem[] = [
    { id: "18", name: "宫殿板块 #18", note: "每在学科上前进 1 级得 1 分", img: assetUrl("palace", 18), lines: ["每在学科上前进 1 级得 1 分", "收入：4 能量、1 学者", "宫殿建好以后才生效"] },
    { id: "19", name: "宫殿板块 #19", note: "pass 时：每个城市板块 3 分", img: assetUrl("palace", 19), lines: ["pass 时：每个城市板块 3 分", "收入：2 能量、1 本任选颜色的书", "宫殿建好以后才生效"] },
    { id: "20", name: "宫殿板块 #20", note: "建宫殿时：1 学者，学科共前进 4 级", img: assetUrl("palace", 20), lines: ["建宫殿时：1 学者，学科共前进 4 级（随意分配）", "收入：4 能量、4 金币", "宫殿建好以后才生效"] },
];

export const EXPANSION_INNOVATIONS: CodexItem[] = [
    tile("innovation", "ponteVecchio", "老桥",
        "立即：免费建 1 座中立桥（白桥）；组城时自己的桥各算能量值 1，但不算建筑；以后每组成一座城市：城里每座桥 2 金币，任选一门学科前进 2 级"),
    tile("innovation", "metropolis", "大都会", "立即：最大的建筑群有 6 / 7 / 8 座以上，得 12 / 18 / 24 分；不到 6 座不得分"),
    tile("innovation", "constitution", "宪法", "立即：版图上自己所有建筑的能量值加起来，有多少得多少分"),
];

export const EXPANSION_COMPETENCIES: CodexItem[] = [
    tile("competency", "bookUnlock", "书和解锁", "立即：1 本任选颜色的书、1 解锁"),
    tile("competency", "cityVpBook", "组城得分", "每组成一座城市：4 分、1 本任选颜色的书"),
    tile("competency", "timeTravelPowerTool", "时间旅行", "立即：拿 1 个时间旅行板块并放下；6 能量、1 工具"),
    tile("competency", "sailingTool", "航行 +1", "立即：1 工具；本局航行范围一直 +1（不移动航行标记）"),
    tile("competency", "actionGuildVpCoins", "行会得分", "特殊行动：版图上自己的每个行会 1 分、1 金币"),
];

export const EXPANSION_BONUSES: CodexItem[] = [
    tile("bonus", "bridgePass", "桥", "pass 时每座桥 3 分；收入 3 金币"),
    tile("bonus", "workshopPass", "工坊", "pass 时每座工坊 1 分；收入：任选学科前进 1 级"),
    tile("bonus", "timeTravelAction", "时间旅行", "特殊行动：拿 1 个时间旅行板块并放下；收入 4 能量"),
];

export const EXPANSION_BOOK_ACTIONS: CodexItem[] = [
    tile("bookAction", "scholar1", "获得 1 学者", "付 1 本任意颜色的书：获得 1 学者；每局摆出 3 个，每轮每个只能用一次", "付 1 本书"),
    tile("bookAction", "workshopVp", "每座工坊 1 分", "付 2 本任意颜色的书：每座工坊得 1 分；每局摆出 3 个，每轮每个只能用一次", "付 2 本书"),
    tile("bookAction", "freeWorkshop", "免费建工坊", "付 2 本任意颜色的书：在一个家园地形的空格上免费建 1 座工坊，不用在航行范围内；每局摆出 3 个，每轮每个只能用一次", "付 2 本书"),
];

export const EXPANSION_CITIES: CodexItem[] = [
    tile("cityTile", "unlock", "6 分 + 1 解锁", "6 分 + 1 解锁；组成城市时拿一张，另外都拿 1 把钥匙", "另外都拿 1 把钥匙"),
];

export const EXPANSION_TOKENS: CodexItem[] = [
    tile("token", "timeTravel", "时间旅行板块",
        "拿到就立即放下：放在自己建筑或时间旅行板块航行范围内的一个空地形格上，再从自己的储备里放 1 个学者上去（没有学者就不能放）；这一格算有人占了：别人不能改造、建造，也不能再放时间旅行板块；以后可以照常改造这一格、建工坊或放中立建筑：学者拿回来，板块拿走；它不算建筑：旁边建造不得能量，也不能让行会便宜；它能当航行范围的起点、终局区域计分时把两边的建筑连起来，也能建一座连到这一格的桥；终局时版图上每个还放着你学者的时间旅行板块扣 5 分",
        "提前占一块地，以后回来建；终局还在扣 5 分"),
    tile("token", "unlock", "解锁",
        "每次行动开始、做行动之前：可以花 1 个解锁，拿掉任意一个行动格上的叉；公共行动格（能量、书本行动）和特殊行动格（派系、能力、回合奖励、宫殿、创新板块上的）都行；拿掉以后，这次行动就可以（再）用这一格",
        "拿掉一个行动格上的叉，这次就能再用"),
    tile("token", "whiteBridge", "白桥", "老桥创新板块放的那座中立桥（纸板做的）；作用和木桥一样", "老桥放的中立桥"),
];

export const LIBELLAS_TILES: CodexItem[] = [
    tile("token", "libellasToolCoins", "1 工具 + 3 金币", "蜻蜓人专属能力板块：立即 1 工具、3 金币", "蜻蜓人专属"),
    tile("token", "libellasToolUnlock", "1 工具 + 1 解锁", "蜻蜓人专属能力板块：立即 1 工具、1 解锁", "蜻蜓人专属"),
    tile("token", "libellasScholar", "1 学者", "蜻蜓人专属能力板块：立即 1 学者", "蜻蜓人专属"),
    tile("token", "libellasPowerBridge", "4 能量 + 1 座桥", "蜻蜓人专属能力板块：立即 4 能量，免费建 1 座桥（和能量行动建桥一样）", "蜻蜓人专属"),
];

export const FUTURIST_TILES: CodexItem[] = [
    tile("token", "futuristIncomeBooks", "收入：2 本书", "未来人专属收入板块：放在第 2、4 或 6 轮旁边，那一轮收入时多拿 2 本任选颜色的书，拿完弃掉", "未来人专属"),
    tile("token", "futuristIncomeUnlock", "收入：1 解锁", "未来人专属收入板块：放在第 2、4 或 6 轮旁边，那一轮收入时多拿 1 解锁，拿完弃掉", "未来人专属"),
    tile("token", "futuristIncomeTools", "收入：2 工具", "未来人专属收入板块：放在第 2、4 或 6 轮旁边，那一轮收入时多拿 2 工具，拿完弃掉", "未来人专属"),
    tile("token", "futuristProfit", "利润板块", "未来人专属利润板块（图上两块，上半是正面、下半是反面）；30 分那块：4 金币或 1 个时间旅行板块；40 分那块：3 工具或学科共前进 4 级；开局自己选哪面朝上，第一次到达或越过这一格时拿，拿完弃掉", "30、40 分时的奖励"),
];
