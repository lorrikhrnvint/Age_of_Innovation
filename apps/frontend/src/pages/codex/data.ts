// 组件图鉴的内容：每一类有哪些组件、叫什么、效果是什么、用哪张图。
// 名字和效果都从引擎的内容表、labels.ts、describe.ts 来，不另记一份：引擎改了规则，图鉴跟着变。
// 加一类：在 CATEGORIES 里加一项（图要先由 tools/assets/make_game_assets.py 生成到 game-assets/ 下）
// 上面那排"官方基础 / DIY@洛瑞 / DIY@pyc / 官方扩展 / 船扩 / 民间"（edition.ts）决定：每个组件显示哪个版本、扩展的组件出不出来
import {
    BOOK_ACTION_COST, BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCY_IDS, DIY_EXPANSION_FACTIONS, FACTION_IDS, FINAL_ROUND_SCORE_IDS,
    FINAL_ROUND_SCORE_IDS_SHIP, INNOVATION_IDS, PALACE_TILE_IDS, PLANNING_DISPLAYS, PLANNING_IDS, POWER_ACTION_COST, PYC_FACTIONS,
    ROUND_SCORE_IDS, ROUND_SCORE_IDS_SHIP, SECOND_FINAL_SCORE_IDS, SHIP_BONUS_TILE_IDS, SHIP_BOOK_ACTION_IDS, SHIP_CITY_TILE_IDS, SHIP_COMPETENCY_IDS,
    SHIP_INNOVATION_IDS, SHIP_POWER_ACTIONS, SHIP_SKILLS, SHIP_SKILL_IDS, bookActionCost, diyFactionsOf, palaceModule, palaceTileIncome,
    registeredBonusTiles, registeredBookActions, registeredCompetencies, registeredInnovations, registeredPalaces, registeredPowerActions,
    type BookActionId, type FactionId, type FactionRules, type OfficialFactionId, type OfficialPowerActionId, type PalaceTileId, type PlanningId,
} from "@aoi/engine/aoi";
import { assetUrl, bonusArt, bookActionArt, competencyArt, factionArt, palaceArt, roundScoreAssetId } from "../../aoi/assets.ts";
import { TERRAIN_COLOR } from "../../aoi/colors.ts";
import type { FactionEntry } from "../../aoi/customFactions.ts";
import { describeBundle, factionAbilityLines } from "../../aoi/describe.ts";
import {
    BOOK_ACTION_LABEL, BONUS_TILE_LABEL, CITY_TILE_LABEL, CITY_TILES_IN_ORDER, COMPETENCY_LABEL, DISCIPLINE_NAME, FINAL_ROUND_LABEL,
    POWER_ACTION_LABEL, ROUND_SCORE_LABEL, SECOND_FINAL_LABEL, TERRAIN_NAME, bonusTileLabel, bookActionLabel, competencyLabel, factionName, innovationLabel, palaceEffect, roundScoreLabel,
} from "../../aoi/labels.ts";
import { shipSkillUrl } from "../../aoi/shipSkillArt.tsx";
import type { CodexEdition } from "./edition.ts";
import {
    EXPANSION_BONUSES, EXPANSION_BOOK_ACTIONS, EXPANSION_CITIES, EXPANSION_COMPETENCIES, EXPANSION_FACTIONS, EXPANSION_INNOVATIONS,
    EXPANSION_PALACES, EXPANSION_TOKENS, FUTURIST_TILES, LIBELLAS_TILES,
} from "./expansion.ts";

/** 同一个组件在某一套里的样子（派系：DIY@洛瑞 / DIY@pyc；板块：两套 DIY 用同一份）。没写的那几套用组件本身的 */
export interface CodexVersion {
    /** 这个版本的名字跟组件名不一样时填（创新板块两版有几块名字不同） */
    name?: string;
    img: string;
    lines: string[];
}

export interface CodexItem {
    id: string;
    name: string;
    /** 卡片上的一句话（最多显示三行） */
    note: string;
    /** 大图下面的说明，一行一条 */
    lines: string[];
    img: string;
    /** 名字前面的小圆点（规划板：家园地形的颜色） */
    color?: string;
    /** 派系板：人物在图上的位置（占图宽、图高的比例），卡片把这一点放在中间。不写就是官方派系板的位置 */
    focus?: { x: number; y: number };
    /** 和官方基础不一样的版本，按"现在看的是哪一套"挑 */
    versions?: Partial<Record<CodexEdition, CodexVersion>>;
    /** 卡片图片区长宽比：同一类里图片长宽比不一样时单个组件自己写（船扩：竖着的牌和横着的板块在一类里） */
    ratio?: number;
}

/** 组件在这一套里显示成什么样 */
export function viewOf(item: CodexItem, edition: CodexEdition) {
    const v = item.versions?.[edition];
    const lines = v?.lines ?? item.lines;
    return { name: v?.name ?? item.name, img: v?.img ?? item.img, lines, note: v ? lines.join("；") : item.note };
}

/**
 * 卡片怎么摆这张图：
 *  portrait  派系板：只截中间的人物（和开局工具的派系卡片一样）
 *  contain   整张图放进卡片，ratio 是卡片图片区的宽高比
 */
export type CodexShape = { kind: "portrait" } | { kind: "contain"; ratio: number };

export interface CodexCategory {
    id: string;
    name: string;
    /** 标题旁边的一句说明 */
    note: string;
    /** 网格一行几张 */
    cols: number;
    shape: CodexShape;
    groups: CodexGroup[];
    /** 只在这几套里出现（扩展专有的分类）；不写就是每套都有 */
    editions?: CodexEdition[];
}

export interface CodexGroup {
    /** 小类筛选页签用的编号（船扩这种单分类多分组里，按这个切小类） */
    id?: string;
    /** 小类页签上的短名字（不写就用 title） */
    tabLabel?: string;
    /** 卡片网格一行几张（不写用所在分类的 cols） */
    cols?: number;
    title: string | null;
    items: CodexItem[];
    /** 只在这几套里出现（扩展的组件）；不写就是每套都有 */
    editions?: CodexEdition[];
}

/** 扩展的组件：只在"官方扩展"里出现 */
const EXP: CodexEdition[] = ["expansion"];

const line = (s: string) => s;
const one = (items: CodexItem[]) => [{ title: null, items }];
/** 基础的一组 + 扩展的一组（只在"官方扩展"里出现，那时两组都显示标题） */
const withExpansion = (baseTitle: string, base: CodexItem[], expansion: CodexItem[]): CodexGroup[] => [
    { title: baseTitle, items: base },
    { title: "过去与未来", items: expansion, editions: EXP },
];

// ---------- 派系 ----------

/** 派系的说明：照人数 4、指定的派系规则，从引擎的派系表算出来 */
function factionLines(id: FactionId, rules: FactionRules) {
    return factionAbilityLines(id, { playerCount: 4, ...rules });
}

/** 只开"DIY@pyc"时的开局设置（和开局时写的一样）：pyc 改过的派系用 pyc 版，其余含强化包 */
const PYC_RULES: FactionRules = { enhanced: true, diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: false, pyc: true }) };

/** "DIY@pyc"那一套里这个派系的样子；这一套没改（或者还没做到）的派系没有，显示官方的 */
function pycVersion(id: string): { pyc?: CodexVersion } {
    if (PYC_FACTIONS[id as OfficialFactionId] === undefined) return {};
    return { pyc: { img: assetUrl(id === "mechas" ? "factionDiy" : "factionPyc", id), lines: factionLines(id as FactionId, PYC_RULES) } };
}

/** 板块两套 DIY 用的是同一份：同一个版本在"DIY@洛瑞""DIY@pyc"两套里都显示 */
function bothDiy(version: CodexVersion): { diy: CodexVersion; pyc: CodexVersion } {
    return { diy: version, pyc: version };
}

const factions: CodexItem[] = FACTION_IDS.map((id) => {
    const official = factionLines(id, { enhanced: true, diyBalance: false });
    return {
        id, name: factionName(id), note: official.join("；"), lines: official, img: assetUrl(factionArt({ enhanced: true }, id), id),
        versions: {
            diy: { img: assetUrl("factionDiy", id), lines: factionLines(id, { enhanced: true, diyBalance: true }) },
            ...pycVersion(id),
        },
    };
});

/**
 * 过去与未来扩展的派系。DIY@洛瑞 改过的（机械人、城市规划师）、DIY@pyc 改过的带上那一版的图和能力；
 * 扩展的组件平常只在"官方扩展"里出现，改过的另在那一套 DIY 里放一组（同一个条目，点开看的是 DIY 版）
 */
const expansionFactions: CodexItem[] = EXPANSION_FACTIONS.map((item) => {
    const diy = DIY_EXPANSION_FACTIONS[item.id as FactionId] === undefined
        ? {}
        : { diy: { img: assetUrl("factionDiy", item.id), lines: factionAbilityLines(item.id as FactionId, { playerCount: 4, diyBalance: true, diyTiles: true }) } };
    const versions = { ...diy, ...pycVersion(item.id) };
    return Object.keys(versions).length === 0 ? item : { ...item, versions };
});
const diyExpansionFactions = expansionFactions.filter((item) => item.versions?.diy !== undefined);
const pycExpansionFactions = expansionFactions.filter((item) => item.versions?.pyc !== undefined);

/**
 * 民间派系：M7-3 起都来自服务器上派系工坊收录了的（withCustomFactions 往这一组里加）。
 * 写在代码里的野牛族、熔岩族、改造家（c-bison、c-lava、c-reformer）不列了：服务器启动时把它们搬进了派系工坊，列的是搬过去的那几个。
 * 这里是个空的组，名单拿到以后才有东西（没拿到时这一组没有东西，图鉴就不显示它）
 */
const communityFactions: CodexItem[] = [];

// ---------- 规划板 ----------

const STANDARD_GUILD = describeBundle({ power: 1, coins: 2 });

function planningLines(id: PlanningId): string[] {
    const d = PLANNING_DISPLAYS[id];
    const out: string[] = [];
    const science = Object.entries(d.startScience).map(([k, v]) => `${DISCIPLINE_NAME[k as keyof typeof DISCIPLINE_NAME]} ${v}`);
    out.push(`开局：${describeBundle(d.start)}${science.length ? `；学科 ${science.join("、")}` : ""}`);
    if (d.startSailing > 0) out.push(`航行轨从 ${d.startSailing} 级开始`);
    if (d.startSpades > 0) out.push(`所有建筑放完以后，得 ${d.startSpades} 把免费铲子（不能顺带建工坊）`);
    out.push(`基础收入：${describeBundle(d.baseIncome)}`);
    const guild = describeBundle(d.income.guild[0]);
    if (guild !== STANDARD_GUILD) out.push(`第 1 座行会的收入：${guild}`);
    out.push(`推进航行轨：付 ${describeBundle(d.sailingCost)}；奖励 ${d.sailingRewards.slice(1).map((r) => describeBundle(r) || "无").join(" / ")}`);
    out.push(`推进改造轨：付 ${describeBundle(d.terraformingCost)}；奖励 ${d.terraformingRewards.slice(1).map((r) => describeBundle(r) || "无").join(" / ")}`);
    out.push(`研发创新板块另付书：第 1、2、3 块各 ${d.innovationBooks.join("、")} 本`);
    return out;
}

/** 卡片上那一句：这块规划板和别的不一样的地方 */
const PLANNING_NOTE: Record<PlanningId, string> = {
    desert: "建筑放完以后得 1 把免费铲子",
    plains: "推进改造轨更便宜",
    swamp: "开局多 1 个学者",
    lake: "航行轨从 1 级开始",
    forest: "四门学科开局各 1 级",
    mountain: "基础收入多 2 金币；第 1 座行会多 1 金币",
    wasteland: "开局多 1 本书、1 工具；第 2 块创新板块不另付书",
};

const planning: CodexItem[] = PLANNING_IDS.map((id) => ({
    id, name: `${TERRAIN_NAME[id]}规划板`, note: PLANNING_NOTE[id], lines: planningLines(id), img: assetUrl("planning", id), color: TERRAIN_COLOR[id],
}));

// ---------- 板块 ----------

/** 宫殿板块在这一套里的说明（收入照引擎这一套的数值） */
function palaceLines(id: PalaceTileId, diyTiles: boolean): string[] {
    const income = describeBundle(palaceTileIncome(id, { diyTiles }));
    return [palaceEffect(id, { diyTiles }), `收入：${income === "" ? "无" : income}`, line("宫殿建好以后才生效")];
}

/** 两套 DIY（共用同一份板块）：引擎里按 DIY 版算的板块，换成开局工具里的图和 DIY 版的说明；没改的不写，显示官方的 */
const DIY_TILES = { diyTiles: true };

const palaces: CodexItem[] = PALACE_TILE_IDS.map((id) => {
    const lines = palaceLines(id, false);
    const diy = palaceArt(DIY_TILES, id) === "palaceDiy"
        ? bothDiy({ img: assetUrl("palaceDiy", id), lines: palaceLines(id, true) })
        : undefined;
    return { id: String(id), name: `宫殿板块 #${id}`, note: lines[0], img: assetUrl("palace", id), lines, versions: diy };
});

const innovations: CodexItem[] = INNOVATION_IDS.map((id) => {
    const base = innovationLabel(id, { diyBalance: false });
    const diy = innovationLabel(id, { diyBalance: true });
    const lines = (text: string) => text.split("；");
    return {
        id, name: base.name, note: base.text, lines: lines(base.text), img: assetUrl("innovation", id),
        versions: bothDiy({
            name: diy.name === base.name ? undefined : diy.name, img: assetUrl("innovationDiy", id),
            lines: diy.text === base.text ? [...lines(diy.text), "（和基础版一样）"] : lines(diy.text),
        }),
    };
});

const competencies: CodexItem[] = COMPETENCY_IDS.map((id) => ({
    id, name: COMPETENCY_LABEL[id].short, note: COMPETENCY_LABEL[id].text, lines: COMPETENCY_LABEL[id].text.split("；"), img: assetUrl("competency", id),
    versions: competencyArt(DIY_TILES, id) === "competencyDiy"
        ? bothDiy({ name: competencyLabel(id, DIY_TILES).short, img: assetUrl("competencyDiy", id), lines: competencyLabel(id, DIY_TILES).text.split("；") })
        : undefined,
}));

const bonuses: CodexItem[] = BONUS_TILE_IDS.map((id) => ({
    id, name: BONUS_TILE_LABEL[id].short, note: BONUS_TILE_LABEL[id].text, lines: BONUS_TILE_LABEL[id].text.split("；"), img: assetUrl("bonus", id),
    versions: bonusArt(DIY_TILES, id) === "bonusDiy"
        ? bothDiy({ img: assetUrl("bonusDiy", id), lines: bonusTileLabel(id, DIY_TILES).text.split("；") })
        : undefined,
}));

/** 船扩的回合奖励板块（7 块），文案和素材都跟基础的一样按 id 取 */
const shipBonuses: CodexItem[] = SHIP_BONUS_TILE_IDS.map((id) => ({
    id, name: BONUS_TILE_LABEL[id].short, note: BONUS_TILE_LABEL[id].text, lines: BONUS_TILE_LABEL[id].text.split("；"), img: assetUrl("bonus", id),
}));

const roundScores: CodexItem[] = ROUND_SCORE_IDS.map((id) => {
    const label = ROUND_SCORE_LABEL[id];
    return {
        id, name: label.action, note: `轮末：${label.science}`, lines: [label.action, `轮末：${label.science}`],
        img: assetUrl("roundScore", roundScoreAssetId({ ships: false }, id)),
    };
});

const finalRounds: CodexItem[] = FINAL_ROUND_SCORE_IDS.map((id) => ({
    id, name: FINAL_ROUND_LABEL[id].replace("最后一轮：", ""), note: FINAL_ROUND_LABEL[id], lines: [FINAL_ROUND_LABEL[id], "盖在第 6 轮回合计分板块的右半边"], img: assetUrl("finalRound", id),
}));

/** 船扩那两块多一句说明：拿不到的时候板块照样能拿 */
const CITY_TILE_EXTRA: Record<string, string> = {
    ships: "供应堆里的帆船只够几艘就给几艘；版图上还没有码头（或码头旁边没有河格）就一艘也下不了水，板块照样能拿",
    sailing: "照常拿航行轨新格子的奖励；航行轨已经到顶就不再前进，板块照样能拿",
};

const cities: CodexItem[] = CITY_TILES_IN_ORDER.map((id) => ({
    id, name: CITY_TILE_LABEL[id], note: "另外都拿 1 把钥匙",
    lines: [CITY_TILE_LABEL[id], "组成城市时拿一张，另外都拿 1 把钥匙", ...(CITY_TILE_EXTRA[id] === undefined ? [] : [CITY_TILE_EXTRA[id]])],
    img: assetUrl("cityTile", id),
}));

const POWER_ACTION_IDS = Object.keys(POWER_ACTION_LABEL) as OfficialPowerActionId[];

const powerActions: CodexItem[] = POWER_ACTION_IDS.map((id) => ({
    id, name: POWER_ACTION_LABEL[id], note: `花 ${POWER_ACTION_COST[id]} 能量`, img: assetUrl("powerAction", id),
    lines: [`花 ${POWER_ACTION_COST[id]} 能量：${POWER_ACTION_LABEL[id]}`, "每轮每个格子只能用一次（用过盖叉）"],
}));

const bookActionLines = (id: BookActionId, diyTiles: boolean) =>
    [`付 ${bookActionCost(id)} 本任意颜色的书：${bookActionLabel(id, { diyTiles })}`, "每局摆出 3 个，每轮每个只能用一次"];

const bookActions: CodexItem[] = BOOK_ACTION_IDS.map((id) => ({
    id, name: BOOK_ACTION_LABEL[id], note: `付 ${BOOK_ACTION_COST[id]} 本任意颜色的书`, img: assetUrl("bookAction", id),
    lines: bookActionLines(id, false),
    versions: bookActionArt(DIY_TILES, id) === "bookActionDiy"
        ? bothDiy({ name: bookActionLabel(id, DIY_TILES), img: assetUrl("bookActionDiy", id), lines: bookActionLines(id, true) })
        : undefined,
}));

// ---------- 船扩（全部分类都收在这一类里，按组件类型分组） ----------

/** 船厂技能板块：竖着的一张牌（原图 343×709），说明用引擎里那一句 */
const shipSkillItems: CodexItem[] = SHIP_SKILL_IDS.map((id) => {
    const def = SHIP_SKILLS[id];
    return {
        id: `skill-${id}`, name: `${id} ${def.name}`, note: def.text, lines: [def.text],
        img: shipSkillUrl(id), ratio: 343 / 709,
    };
});

/** 创新板块 22~26（船坞、地标、贸易联盟、贸易船队、小额豁免） */
const shipInnovations: CodexItem[] = SHIP_INNOVATION_IDS.map((id) => {
    const label = innovationLabel(id, { diyBalance: false });
    return {
        id: `innovation-${id}`, name: label.name, note: label.text, lines: label.text.split("；"),
        img: assetUrl("innovation", id), ratio: 663 / 404,
    };
});

/** 拆城与重建的 9 块创新板块（编号 27~35）：只有 DIY 版一张图，放 innovationDiy */
const rebuildInnovations: CodexItem[] = registeredInnovations("rebuild").map((id) => {
    const label = innovationLabel(id, { diyBalance: false });
    return {
        id: `innovation-${id}`, name: label.name, note: label.text, lines: label.text.split("；"),
        img: assetUrl("innovationDiy", id), ratio: 663 / 404,
    };
});

/** 拆城与重建第二批：7 块回合奖励板块、7 块能力板块、9 个书本行动、3 个公共行动（各用原图，比例照原图量） */
const rebuildBonusItems: CodexItem[] = registeredBonusTiles("rebuild").map((id) => {
    const label = bonusTileLabel(id);
    return {
        id: `bonus-${id}`, name: label.short, note: label.text,
        lines: label.text.split("；"), img: assetUrl("bonus", id), ratio: 331 / 1039,
    };
});

const rebuildCompetencies: CodexItem[] = registeredCompetencies("rebuild").map((id) => {
    const label = competencyLabel(id);
    return {
        id: `competency-${id}`, name: label.short, note: label.text,
        lines: label.text.split("；"), img: assetUrl("competency", id), ratio: 354 / 354,
    };
});

const rebuildBookActions: CodexItem[] = registeredBookActions("rebuild").map((id) => {
    const label = bookActionLabel(id, { diyTiles: false });
    const cost = bookActionCost(id);
    return {
        id: `book-${id}`, name: label, note: `付 ${cost} 本任意颜色的书`,
        lines: [`付 ${cost} 本任意颜色的书：${label}`, "每局摆出 3 个，每轮每个只能用一次"],
        img: assetUrl("bookAction", id), ratio: 619 / 307,
    };
});

/** 拆城与重建那一条板件（一张图里 3 个公共行动，原图是一整条，不切开），只放一张卡 */
const rebuildPowerStrip: CodexItem[] = [{
    id: "action-strip", name: "公共行动板件（3 个）", note: "4 能量建桥（可以是陆桥）/ 6 能量航海科技 +1 / 6 能量退 1 个学者拿能力板",
    lines: [
        "从左到右：花 4 点能量建一座桥（可以架在陆地上）",
        "花 6 点能量航行轨前进 1 级（照常拿这一格的奖励）",
        "花 6 点能量并退还 1 个学者到供应堆，免费拿 1 块能力板块（不领左边的学科和书）",
    ],
    img: assetUrl("powerAction", "extraPublicRebuild"), ratio: 1957 / 384,
}];

const shipCompetencies: CodexItem[] = SHIP_COMPETENCY_IDS.map((id) => ({
    id: `competency-${id}`, name: COMPETENCY_LABEL[id].short, note: COMPETENCY_LABEL[id].text,
    lines: COMPETENCY_LABEL[id].text.split("；"), img: assetUrl("competency", id), ratio: 260 / 251,
}));

const shipBookActions: CodexItem[] = [
    ...(["coins6", "guildVp"] as const).map((id) => ({
        id: `book-ship-${id}`,
        name: bookActionLabel(id, { ships: true }),
        note: `付 ${BOOK_ACTION_COST[id]} 本任意颜色的书（船扩修改）`,
        lines: [`付 ${BOOK_ACTION_COST[id]} 本任意颜色的书：${bookActionLabel(id, { ships: true })}`, "船扩修改对应基础书本行动"],
        img: assetUrl("bookActionDiy", id),
        ratio: 377 / 191,
    })),
    ...SHIP_BOOK_ACTION_IDS.map((id) => ({
        id: `book-${id}`, name: BOOK_ACTION_LABEL[id], note: `付 ${BOOK_ACTION_COST[id]} 本任意颜色的书`,
        lines: [`付 ${BOOK_ACTION_COST[id]} 本任意颜色的书：${bookActionLabel(id, { diyTiles: false })}`, "每局摆出 3 个，每轮每个只能用一次"],
        img: assetUrl("bookAction", id), ratio: 377 / 191,
    })),
];

const shipRoundScores: CodexItem[] = [
    ...(["bigMedicine", "bigBanking"] as const).map((id) => {
        const label = roundScoreLabel(id, { ships: true })!;
        return {
            id: `round-ship-${id}`,
            name: label.action,
            note: `轮末：${label.science}（替换原大建计分板）`,
            lines: [label.action, `轮末：${label.science}`, "船扩替换原大建回合计分板块（船厂也算大建筑）"],
            img: assetUrl("roundScore", roundScoreAssetId({ ships: true }, id)),
            ratio: 360 / 194,
        };
    }),
    ...ROUND_SCORE_IDS_SHIP.map((id) => {
        const label = ROUND_SCORE_LABEL[id];
        return {
            id: `round-${id}`, name: label.action, note: `轮末：${label.science}`, lines: [label.action, `轮末：${label.science}`],
            img: assetUrl("roundScore", id), ratio: 360 / 194,
        };
    }),
];

const shipFinalRounds: CodexItem[] = FINAL_ROUND_SCORE_IDS_SHIP.map((id) => ({
    id: `final-${id}`, name: FINAL_ROUND_LABEL[id].replace("最后一轮：", ""), note: FINAL_ROUND_LABEL[id],
    lines: [FINAL_ROUND_LABEL[id], "盖在第 6 轮回合计分板块的右半边"], img: assetUrl("finalRound", id), ratio: 360 / 194,
}));

const shipSecondFinals: CodexItem[] = SECOND_FINAL_SCORE_IDS.map((id) => {
    const info = SECOND_FINAL_LABEL[id];
    return {
        id: `secondFinal-${id}`, name: info.name, note: info.short,
        lines: [info.text, "船扩可选规则：开启「第 2 终局计分」后开局随机抽 1 张作第二大链"],
        img: assetUrl("secondFinal", id), ratio: 420 / 363,
    };
});

const shipBonusItems: CodexItem[] = [
    {
        id: "bonus-ship-bigBuildingsPass",
        name: bonusTileLabel("bigBuildingsPass", { ships: true }).short,
        note: `${bonusTileLabel("bigBuildingsPass", { ships: true }).text}（替换原大建板）`,
        lines: [...bonusTileLabel("bigBuildingsPass", { ships: true }).text.split("；"), "船扩替换原大建回合奖励板块（船厂也算大建筑）"],
        img: assetUrl("bonusShip", "bigBuildingsPass"),
        ratio: 239 / 640,
    },
    ...SHIP_BONUS_TILE_IDS.map((id) => ({
        id: `bonus-${id}`, name: BONUS_TILE_LABEL[id].short, note: BONUS_TILE_LABEL[id].text,
        lines: BONUS_TILE_LABEL[id].text.split("；"), img: assetUrl("bonus", id), ratio: 239 / 640,
    })),
];

const shipCities: CodexItem[] = SHIP_CITY_TILE_IDS.map((id) => ({
    id: `city-${id}`, name: CITY_TILE_LABEL[id], note: "另外都拿 1 把钥匙",
    lines: [CITY_TILE_LABEL[id], "组成城市时拿一张，另外都拿 1 把钥匙", ...(CITY_TILE_EXTRA[id] === undefined ? [] : [CITY_TILE_EXTRA[id]])],
    img: assetUrl("cityTile", id), ratio: 173 / 200,
}));

/** 主版图下面那一排 4 能量的公共行动（船扩加的 3 格） */
const shipPowerActions: CodexItem[] = SHIP_POWER_ACTIONS.map((id) => ({
    id: `action-${id}`, name: POWER_ACTION_LABEL[id], note: `花 ${POWER_ACTION_COST[id]} 能量`,
    lines: [`花 ${POWER_ACTION_COST[id]} 能量：${POWER_ACTION_LABEL[id]}`, "每轮每个格子只能用一次（用过盖叉）"],
    img: assetUrl("powerAction", id), ratio: 377 / 191,
}));

/** 船扩那几块只在「船扩」那一类里出现：基础/扩展那几栏里把它们去掉，免得同一个组件在两栏里各算一次 */
const minusShip = (items: CodexItem[], ids: readonly string[]) => items.filter((i) => !ids.includes(i.id));

// ---------- 分类 ----------

export const CATEGORIES: CodexCategory[] = [
    {
        id: "faction", name: "派系", note: "点开看完整的派系板", cols: 6, shape: { kind: "portrait" },
        groups: [
            ...withExpansion("基础派系", factions, expansionFactions),
            { title: "过去与未来（DIY@洛瑞 改过的 2 个）", items: diyExpansionFactions, editions: ["diy"] },
            { title: `过去与未来（DIY@pyc 改过的，做好了 ${pycExpansionFactions.length} 个）`, items: pycExpansionFactions, editions: ["pyc"] },
            { title: "民间派系", items: communityFactions, editions: ["community"] },
        ],
    },
    { id: "planning", name: "规划板", note: "规划板决定家园地形", cols: 3, shape: { kind: "contain", ratio: 1400 / 734 }, groups: one(planning) },
    {
        id: "palace", name: "宫殿板块", note: "#17 是固定组合开局时每局都在的那块", cols: 4, shape: { kind: "contain", ratio: 400 / 195 },
        groups: withExpansion("基础宫殿板块", palaces, EXPANSION_PALACES),
    },
    {
        id: "innovation", name: "创新板块", note: "每局摆出一部分，付书研发", cols: 4, shape: { kind: "contain", ratio: 663 / 404 },
        groups: withExpansion("基础创新板块", innovations, EXPANSION_INNOVATIONS),
    },
    {
        id: "competency", name: "能力板块", note: "学科前进到对应格子时拿；用扩展时 17 种里随机拿掉 5 种", cols: 6, shape: { kind: "contain", ratio: 260 / 251 },
        groups: withExpansion("基础能力板块", competencies, EXPANSION_COMPETENCIES),
    },
    {
        id: "bonus", name: "回合奖励", note: "每轮 pass 时换一块", cols: 10, shape: { kind: "contain", ratio: 239 / 640 },
        groups: withExpansion("基础回合奖励", bonuses, EXPANSION_BONUSES),
    },
    {
        id: "round", name: "回合计分", note: "每局随机摆 6 块，加一块终局回合计分", cols: 4, shape: { kind: "contain", ratio: 360 / 194 },
        groups: [
            { title: "回合计分板块", items: minusShip(roundScores, ROUND_SCORE_IDS_SHIP) },
            { title: "终局回合计分板块", items: minusShip(finalRounds, FINAL_ROUND_SCORE_IDS_SHIP) },
        ],
    },
    {
        id: "city", name: "城市板块", note: "组成城市时拿", cols: 7, shape: { kind: "contain", ratio: 173 / 200 },
        groups: withExpansion("基础城市板块", minusShip(cities, SHIP_CITY_TILE_IDS), EXPANSION_CITIES),
    },
    {
        id: "action", name: "公共行动", note: "地图下面那一排", cols: 4, shape: { kind: "contain", ratio: 377 / 191 },
        groups: [
            { title: "能量行动", items: minusShip(powerActions, [...SHIP_POWER_ACTIONS, ...registeredPowerActions("rebuild")]) },
            { title: "书本行动", items: minusShip(bookActions, SHIP_BOOK_ACTION_IDS) },
            { title: "书本行动 · 过去与未来", items: EXPANSION_BOOK_ACTIONS, editions: EXP },
        ],
    },
    {
        id: "expansion", name: "扩展标记", note: "过去与未来扩展的新标记和派系专属板块", cols: 6, shape: { kind: "contain", ratio: 1 },
        editions: EXP,
        groups: [
            { title: "时间旅行、解锁", items: EXPANSION_TOKENS },
            { title: "蜻蜓人专属能力板块", items: LIBELLAS_TILES },
            { title: "未来人专属板块", items: FUTURIST_TILES },
        ],
    },
    {
        // 船扩单独一类：船扩的所有组件都在这里，按类型分组；开局设置里「船扩」那个开关一开，这些就一起进这一局
        id: "ships", name: "船扩", note: "船扩（Sails & Trade）的全部组件：开局设置里开了「船扩」才进这一局", cols: 6,
        editions: ["ships"],
        shape: { kind: "contain", ratio: 663 / 404 },
        groups: [
            { id: "skill", tabLabel: "船厂技能板块", title: "船厂技能板块", cols: 6, items: shipSkillItems },
            { id: "innovation", tabLabel: "创新板块", title: "创新板块 22~26", cols: 4, items: shipInnovations },
            { id: "competency", tabLabel: "能力板块", title: "能力板块", cols: 6, items: shipCompetencies },
            { id: "book", tabLabel: "书本行动", title: "书本行动", cols: 4, items: shipBookActions },
            { id: "round", tabLabel: "回合计分板块", title: "回合计分板块", cols: 4, items: shipRoundScores },
            { id: "finalRound", tabLabel: "终局回合计分", title: "终局回合计分板块", cols: 4, items: shipFinalRounds },
            { id: "secondFinal", tabLabel: "第 2 终局计分", title: "第 2 终局计分板块（可选）", cols: 6, items: shipSecondFinals },
            { id: "bonus", tabLabel: "回合奖励板块", title: "回合奖励板块", cols: 10, items: shipBonusItems },
            { id: "city", tabLabel: "城市板块", title: "城市板块", cols: 7, items: shipCities },
            { id: "power", tabLabel: "公共行动", title: "公共行动（各 4 能量）", cols: 4, items: shipPowerActions },
        ],
    },
    {
        // DIY 宫殿（《DIY宫殿能力板等202612》第 1 页的 21 块）单独一类：从 DIY@pyc 挪出来独立成一个版本页签
        id: "diyPalaces", name: "DIY 宫殿", note: "出自《DIY宫殿能力板等202612》第 1 页的 21 块 DIY 宫殿板块：开局设置里开了「DIY 宫殿」并勾选后加入本局宫殿随机池", cols: 4,
        shape: { kind: "contain", ratio: 400 / 195 }, editions: ["diyPalaces"],
        groups: [
            { title: null, items: [], editions: ["diyPalaces"] },
        ],
    },
    {
        // 拆城与重建（自制纸质扩展）单独一类：夹在官方扩展、船扩和民间之间
        id: "rebuild", name: "拆城与重建", note: "自制扩展《拆城与重建》的全部组件：开局设置里开了「拆城与重建」才进这一局", cols: 4,
        shape: { kind: "contain", ratio: 663 / 404 }, editions: ["rebuild"],
        groups: [
            { id: "innovation", tabLabel: "创新板块", title: "创新板块 27~35（9 块）", cols: 4, items: rebuildInnovations, editions: ["rebuild"] },
            { id: "bonus", tabLabel: "回合奖励板块", title: "回合奖励板块 21~27（7 块）", cols: 7, items: rebuildBonusItems, editions: ["rebuild"] },
            { id: "competency", tabLabel: "能力板块", title: "能力板块 25~31（7 块）", cols: 7, items: rebuildCompetencies, editions: ["rebuild"] },
            { id: "book", tabLabel: "书本行动", title: "书本行动 13~21（9 个）", cols: 5, items: rebuildBookActions, editions: ["rebuild"] },
            { id: "power", tabLabel: "公共行动", title: "公共行动（3 个，画在同一块板件上）", cols: 2, items: rebuildPowerStrip, editions: ["rebuild"] },
        ],
    },
];

export const CODEX_TOTAL = CATEGORIES.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.items.length, 0), 0);

/**
 * 加上派系工坊里做的派系（存在服务器上的，名单要等拿到才有，所以现算）：
 * 只列收录了的，排在"民间派系"那一组里，只在"民间"这一套里出现。没收录的不列（12-10：图鉴只给大家看收录了的；
 * 没收录的在派系工坊首页、开局设置的"未收录"一栏里看得到）。
 * 名单里的派系拿到时已经登记过了（loadCustomFactions），能力说明、图都能照编号拿
 */
export function withCustomFactions(entries: readonly FactionEntry[]): CodexCategory[] {
    const adoptedEntries = entries.filter((f) => f.adopted);
    const diyPalaceItems: CodexItem[] = registeredPalaces().map((id) => {
        const mod = palaceModule(id)!;
        const lines = palaceLines(id, false);
        return { id: String(id), name: mod.text.name, note: lines[0], img: assetUrl("palace", id), lines };
    });
    const adopted = adoptedEntries.map((f): CodexItem => {
        const lines = factionAbilityLines(f.id as FactionId, { playerCount: 4 });
        const owner = f.ownerName?.trim() || "";
        const legacyBuiltinNames = new Set(["野牛族", "熔岩族", "改造家"]);
        // 优先显示该派系当前归属者的名字；没有归属者时，仅 3 个早期代码派系沿用旧出处说明，其余内置收录标明派系工坊收录
        const creatorLine = owner !== ""
            ? `${owner}在派系工坊里做的`
            : (f.first?.author ?? f.author) === "内置"
                ? (legacyBuiltinNames.has(f.record.name)
                    ? "出自《DIY种族》，原来写在代码里，现在在派系工坊里改"
                    : "派系工坊收录（内置）")
                : `${f.first?.author || f.author || "有人"}在派系工坊里做的`;
        return {
            id: f.id, name: f.record.name,
            lines: [...lines, creatorLine],
            note: lines.length > 0 ? lines.join("；") : "没有特别的能力", img: assetUrl("factionCommunity", f.id),
            ...(f.record.art !== null ? { focus: f.record.art.avatar } : {}),
        };
    });
    return CATEGORIES.map((c) => {
        if (c.id === "faction") {
            return {
                ...c,
                groups: c.groups.map((g) => (g.items !== communityFactions ? g : { ...g, items: [...g.items, ...adopted] })),
            };
        }
        if (c.id === "diyPalaces") {
            return {
                ...c,
                groups: c.groups.map((g) => (g.editions?.includes("diyPalaces") ? { ...g, items: diyPalaceItems } : g)),
            };
        }
        return c;
    });
}

/** "民间"这一套只列民间的组件：没写明属于它的组不出现（别的几套：没写 editions 的组每套都有） */
const OWN_ONLY: CodexEdition[] = ["community"];

/** 这一套里有的分类（一组都不剩的分类不出现）。all：所有分类，默认是固定的那些（加上自制派系的见 withCustomFactions） */
export function categoriesOf(edition: CodexEdition, all: readonly CodexCategory[] = CATEGORIES): CodexCategory[] {
    // DIY 宫殿单独一套：点进去只看 21 块 DIY 宫殿，不把基础/官方扩展那些分类一起列出来
    if (edition === "diyPalaces") return all.filter((c) => c.id === "diyPalaces");
    // 船扩不是官方扩展：它在"版本"那一排里自己占一条（官方扩展和民间之间），点进去只看船扩的全部配件
    if (edition === "ships") return all.filter((c) => c.id === "ships");
    // 拆城与重建也是单独一套：点进去只看本扩展的配件，不把基础/官方扩展那些分类一起列出来
    if (edition === "rebuild") return all.filter((c) => c.id === "rebuild");
    return all.filter((c) => (!c.editions || c.editions.includes(edition)) && groupsOf(c, edition).length > 0);
}

/** 这一套里这一类有的几组；不给 edition 就是全部 */
export function groupsOf(category: CodexCategory, edition?: CodexEdition): CodexGroup[] {
    return category.groups.filter((g) => !edition || (g.editions ? g.editions.includes(edition) : !OWN_ONLY.includes(edition)));
}

export function itemsOf(category: CodexCategory, edition?: CodexEdition): CodexItem[] {
    return groupsOf(category, edition).flatMap((g) => g.items);
}
