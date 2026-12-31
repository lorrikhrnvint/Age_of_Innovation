// 开局设置里的开关：过去与未来扩展；DIY@洛瑞、DIY@pyc；自选官方派系；民间派系（默认关；派系强化包默认常开）。本地试玩和联机房间的开局设置都用这一块
import { useEffect } from "react";
import {
    diyBothFactionIds, diyFactionIds, diyFactionsOf, factionModule, factionPoolOf, factionsNeeded, palaceModule, registeredFactions, registeredPalaces,
    type DiySet, type FactionId, type OfficialFactionId, type PalaceTileId, type SetupMode, type SetupOptions,
} from "@aoi/engine/aoi";
import { href } from "../app/router.ts";
import { customRecords, loadCustomFactions, useCustomFactions } from "./customFactions.ts";
import { openAccountDialog, useAccount } from "../app/account.ts";
import { DIY_SET_NAME, describeBundle, factionAbilityLines, palaceTitle } from "./describe.ts";
import { factionName, palaceName } from "./labels.ts";

/** 能开能关的那几项 */
type SwitchKey = "diyBalance" | "diyPyc" | "expansion" | "ships" | "secondFinalScore" | "rebuild" | "officialPick" | "community" | "diyPalaces";

/** 几个开关的值。diyBalance 是"DIY@洛瑞"那个开关（以前叫"DIY 平衡"，记在浏览器里的名字没改） */
export type FactionRules = Required<Pick<SetupOptions, "enhanced" | "diyBalance" | "expansion" | "ships">> & {
    /** 船扩 / 拆城与重建可选子开关：开启第 2 终局计分（第二大链）；仅在 ships 或 rebuild 开启时出现并生效 */
    secondFinalScore: boolean;
    /** "DIY@pyc"开关。和"DIY@洛瑞"可以同时开：板块共用同一份，派系各用各的 */
    diyPyc: boolean;
    /** 两个 DIY 开关都开时，两套都改了的派系各用哪一套（派系编号 → 哪一套）。没选过的用 pyc 版 */
    diyPicks: Record<string, DiySet>;
    /** 民间派系：开了，勾选名单里勾着的派系和官方派系一起洗进随机池 */
    community: boolean;
    /** 拆城与重建（自制扩展）：开了，27~35 这 9 块创新板块一起洗进展示区 */
    rebuild: boolean;
    /** 民间派系的勾选名单（内置的和收录的）里去掉了哪几个。记的是"去掉的"：以后新加进来的派系默认是勾上的 */
    communityOff: string[];
    /** "未收录"那一栏（存在服务器上、还没收录的自制派系）里勾了哪几个。记的是"勾上的"：默认都不勾 */
    customOn: string[];
    /** 自选官方派系：开了，官方派系的勾选名单里去掉的那几个这局不进随机池 */
    officialPick: boolean;
    /** 官方派系的勾选名单里去掉了哪几个（扩展的派系也记在这里；没开扩展时它们本来就不在池里） */
    officialOff: string[];
    /** DIY 宫殿：开了，下面勾选的 DIY 宫殿一起加入宫殿随机池 */
    diyPalaces: boolean;
    /** DIY 宫殿勾选名单里去掉了哪几个（记去掉的：默认全部勾选） */
    diyPalacesOff: number[];
};

export const OFFICIAL_RULES: FactionRules = {
    enhanced: true, diyBalance: false, diyPyc: false, diyPicks: {}, expansion: false, ships: false, secondFinalScore: false, rebuild: false,
    community: false, communityOff: [], customOn: [], officialPick: false, officialOff: [],
    diyPalaces: false, diyPalacesOff: [],
};

/**
 * 两个 DIY 开关都开时要逐个选的派系：两套都改了的，而且这局随机池里本来有的（没开扩展时不列机械人、城市规划师）。
 * 只开了一个开关时是空的
 */
export function diyChoices(rules: Pick<FactionRules, "diyBalance" | "diyPyc" | "expansion" | "ships">): OfficialFactionId[] {
    if (!rules.diyBalance || !rules.diyPyc) return [];
    const pool = officialFactions(rules);
    return diyBothFactionIds().filter((id) => pool.includes(id));
}

/** 这个派系这局选的是哪一套：没选过就是 pyc */
export function diyPickOf(rules: Pick<FactionRules, "diyPicks">, id: string): DiySet {
    return rules.diyPicks[id] === "luorui" ? "luorui" : "pyc";
}

/**
 * 民间派系的两栏：
 *   民间：服务器上收录了的派系。默认都勾着。
 *     写在代码里的野牛族、熔岩族、改造家（c-bison、c-lava、c-reformer）服务器启动时都已经搬进了派系工坊（收录了的），
 *     列的是搬过去的那几个（u-…）。代码版还登记着，只给带它们的老对局用
 *   未收录：服务器上还没收录的自制派系。默认都不勾，要用哪个自己勾（这样没收录的也能拉朋友试一局）
 * 服务器的名单是 customFactions.ts 拿的；还没拿到、拿不到时只有内置的
 */
export function communityColumns(): { adopted: FactionId[]; unadopted: FactionId[] } {
    const { entries } = useCustomFactions.getState();
    const adopted = entries.filter((f) => f.adopted).map((f) => f.id as FactionId);
    // 还没连上服务器拿到工坊名单时，写成代码的内置民间派系也能兜底列出来；拿到名单以后按名字排掉，不会重复出现
    const names = new Set(entries.map((f) => f.record.name));
    const code = registeredFactions().filter((id) => id.startsWith("c-") && !names.has(factionName(id)));
    return {
        adopted: [...code, ...adopted],
        unadopted: entries.filter((f) => !f.adopted).map((f) => f.id as FactionId),
    };
}

/** 这局随机池里本来有的官方派系：基础的 12 个，开了扩展（或开了船扩，船扩一定带着扩展）再加 6 个 */
function officialFactions(rules: Pick<FactionRules, "expansion" | "ships">): OfficialFactionId[] {
    return factionPoolOf({ expansion: rules.expansion, ships: rules.ships }) as OfficialFactionId[];
}

/** 这局不进随机池的官方派系：开关开着时，名单里去掉的那几个；关着就是空的 */
export function excludedPicks(rules: Pick<FactionRules, "expansion" | "ships" | "officialPick" | "officialOff">): OfficialFactionId[] {
    return rules.officialPick ? officialFactions(rules).filter((id) => rules.officialOff.includes(id)) : [];
}

/**
 * "未收录"一栏怎么分组（M8-2）：自己的一组摆在最前面；别人的按作者分组（作者是派系的主人现在的昵称，没有主人的用第一版的作者名），
 * 按作者名排
 */
export function unadoptedGroups(unadopted: readonly FactionId[], me: string | null): { mine: boolean; author: string; ids: FactionId[] }[] {
    const { entries } = useCustomFactions.getState();
    const mine: FactionId[] = [];
    const others = new Map<string, FactionId[]>();
    for (const id of unadopted) {
        const e = entries.find((f) => f.id === id);
        if (e === undefined) continue;
        if (me !== null && e.owner === me) { mine.push(id); continue; }
        const author = e.ownerName ?? (e.first?.author || e.author || "没留名字");
        others.set(author, [...(others.get(author) ?? []), id]);
    }
    return [
        ...(mine.length > 0 ? [{ mine: true, author: "", ids: mine }] : []),
        ...[...others].sort(([a], [b]) => a.localeCompare(b, "zh-CN")).map(([author, ids]) => ({ mine: false, author, ids })),
    ];
}

/** 这局进随机池的民间派系：开关开着时，"民间"一栏里没被去掉的，加上"未收录"一栏里勾上的；关着就是空的 */
export function communityPicks(rules: Pick<FactionRules, "community" | "communityOff" | "customOn">): FactionId[] {
    if (!rules.community) return [];
    const { adopted, unadopted } = communityColumns();
    return [...adopted.filter((id) => !rules.communityOff.includes(id)), ...unadopted.filter((id) => rules.customOn.includes(id))];
}

/**
 * 几个开关写进开局设置。两个 DIY 开关（DIY@洛瑞、DIY@pyc）开了任何一个，或者开了船扩，创新板块（diyBalance）
 * 和宫殿、回合奖励板块、书本行动等（diyTiles）都用 DIY 版，共用同一份板块；
 * 派系用哪一套：开了 DIY@pyc 才写 diyFactions（引擎的 diyFactionsOf 算，逐个派系写明）；
 * 只开船扩、没开 DIY 派系时写空表 {}（仅改板块、不改派系）；只开 DIY@洛瑞 不写，和以前的局一样。
 * 联机房间由服务器照这个规矩写（GameRoom.ts）。
 * 民间派系一个都没勾就不写 communityFactions、官方派系一个都没去掉就不写 excludedFactions，这样的局和以前的一模一样。
 * 勾了自制派系（u-…）：它们的记录抄进 customFactions（快照），本地试玩的存档靠它读档；联机时服务器自己从数据库抄，不用网页给的
 */
/** 这局进随机池的 DIY 宫殿：开关开着时，名单里没被去掉的那几个；关着就是空的 */
export function communityPalacePicks(rules: Pick<FactionRules, "diyPalaces" | "diyPalacesOff">): PalaceTileId[] {
    if (!rules.diyPalaces) return [];
    return registeredPalaces().filter((id) => !rules.diyPalacesOff.includes(id));
}

export function rulesToOptions(
    rules: FactionRules,
): Pick<SetupOptions, "enhanced" | "diyBalance" | "diyTiles" | "diyFactions" | "expansion" | "ships" | "secondFinalScore" | "rebuild" | "communityFactions" | "communityPalaces" | "excludedFactions" | "customFactions"> {
    const community = communityPicks(rules);
    const palaces = communityPalacePicks(rules);
    const excluded = excludedPicks(rules);
    const custom = customRecords(community.filter((id) => id.startsWith("u-")));
    const ships = rules.rebuild ? false : rules.ships;
    const diy = rules.diyBalance || rules.diyPyc || ships;
    const diyFactions = diyFactionsOf({ luorui: rules.diyBalance, pyc: rules.diyPyc, picks: rules.diyPicks })
        ?? (ships && !rules.diyBalance ? {} : undefined);
    return {
        enhanced: true, diyBalance: diy, diyTiles: diy,
        // 船扩与拆城与重建互斥，且两者都绑在过去与未来扩展上：开了其一，扩展一定跟着开
        expansion: rules.expansion || ships || rules.rebuild, ships,
        ...((ships || rules.rebuild) && rules.secondFinalScore ? { secondFinalScore: true } : {}),
        ...(rules.rebuild ? { rebuild: true } : {}),
        ...(diyFactions !== undefined ? { diyFactions } : {}),
        ...(excluded.length > 0 ? { excludedFactions: excluded } : {}),
        ...(community.length > 0 ? { communityFactions: community } : {}),
        ...(palaces.length > 0 ? { communityPalaces: palaces } : {}),
        ...(custom.length > 0 ? { customFactions: custom } : {}),
    };
}

/** 派系不够摆：随机池里有几个、这种开局方式要几个 */
export interface FactionShortage { have: number; need: number }

/**
 * 去掉的官方派系太多时，剩下的不够这种开局方式摆（固定组合 7 个、轮抽人数 + 1 个、全摆轮抽人数个，勾上的民间派系也算数）。
 * 够就是 null。两个数都问引擎要，规矩只写在引擎一处（setup.ts）
 */
export function factionShortage(rules: FactionRules, playerCount: number, setupMode: SetupMode): FactionShortage | null {
    const have = factionPoolOf(rulesToOptions(rules)).length;
    const need = factionsNeeded({ playerCount, setupMode });
    return have < need ? { have, need } : null;
}

type Switch = { key: SwitchKey; name: string; text: string };

/** "开局设置说明"弹窗里的一组：标题、（可选）一句总的说明、每个选项的名字和说明（ui/GameSetupForm.tsx 的 SetupHelp 画） */
export interface HelpSection { title: string; note?: string; items: { name: string; text: string }[] }

const COMMUNITY: Switch = {
    key: "community",
    name: "民间派系",
    text: "玩家自己设计的派系。开了以后，下面勾着的派系和官方派系一起洗进随机池，能不能抽到看运气。规则以每个派系自己的说明为准。分两栏：“民间”是内置的和在派系工坊里收录了的，默认都勾着；“未收录”是派系工坊里存着、还没收录的，默认不勾，想试哪个自己勾",
};

const DIY_PALACES: Switch = {
    key: "diyPalaces",
    name: "DIY 宫殿",
    text: "出自《DIY宫殿能力板等202612》第 1 页的 21 块民间 DIY 宫殿板块。开了以后，可以自行勾选要把哪些 DIY 宫殿加入本局宫殿随机池（和官方/扩展宫殿一起随机；全摆轮抽时全部摆出）。一个都不勾，这局就和不开这个开关一样。可在组件图鉴「DIY 宫殿」查看所有 DIY 宫殿的卡图和完整说明",
};

const OFFICIAL_PICK: Switch = {
    key: "officialPick",
    name: "自选官方派系",
    text: "开了以后，下面名单里去掉勾的官方派系这局不进随机池（比如这局不想出现某个派系，或者用自己改过的版本顶替原版）。开了“过去与未来扩展”，扩展的 6 个派系也列在名单里。剩下的派系要够摆：固定组合 7 个，轮抽“人数 + 1”个，全摆轮抽和人数一样多（勾上的民间派系也算数），不够时开不了局。一个都不去掉，这局就和不开这个开关一样",
};

/** 船扩：全部内容都收在这一个开关里，而且它绑在过去与未来扩展上（开船扩必开扩展，关扩展必关船扩；与拆城与重建互斥） */
const SHIPS: Switch = {
    key: "ships",
    name: "船扩",
    text: "船扩（Sails & Trade）的全部内容都在这个开关里，开了就一起进这一局：船厂面板（每人一块，箱子轨、6 项箱子兑换、船厂技能板块、船只移动）；船厂技能板块 10 块（随机翻开「玩家人数 + 1」块，全摆轮抽把 10 块全摆出来，开局每人挑 1 块）；创新板块 22、23、24、25、26（船坞、地标、贸易联盟、贸易船队、小额豁免）；船扩的 7 种能力板块、展示板下面的额外底版以及 6 魔力板替换基础 4 魔力板；船扩的 3 个书本行动；回合计分板块 4 块、终局回合计分板块 1 块；回合奖励板块 7 块；主版图下面 3 个 4 能量的公共行动（建桥、得一艘帆船、做一次船只移动）；城市板块 2 种；帆船、贸易标记、箱子，以及船厂这种建筑。船扩绑在过去与未来扩展上：开了船扩，扩展一定跟着开，并默认启用 DIY 板块修改（不影响派系）；关掉扩展，船扩也一起关。船扩和拆城与重建互斥：开启船扩会自动关闭拆城与重建，反之亦然",
};

/** 船扩 / 拆城与重建可选子开关：第 2 终局计分（第二大链） */
const SECOND_FINAL_SCORE: Switch = {
    key: "secondFinalScore",
    name: "第 2 终局计分",
    text: "开启船扩或拆城与重建后可选：开局随机从第 2 终局计分板（边地建筑数、建筑聚落数、最大聚落建筑数、最大距离、大型建筑最大距离；船扩额外含最多贸易标记数）中抽取 1 张作为第二大链，游戏结束时在最大区域之后额外按 18 / 12 / 6 分计分",
};

/** 扩展：现在做好了哪些写在说明里，后面几课做完一样就加进去 */
const EXPANSION: Switch = {
    key: "expansion",
    name: "过去与未来扩展",
    text: "Future & Past。现在能用：解锁（主行动前花 1 个，拿掉一个行动格上的叉）；时间旅行（放一个板块占住格子、扩大可达范围，以后在上面建造拿回学者，终局每个扣 5 分）；新的回合奖励板块、书本行动、宫殿板块 18~20、城市板块、创新板块（老桥、大都会、宪法）；能力板块 17 种里随机拿掉 5 种；6 个新派系：贵族、机械人、城市规划师、河流守卫、蜻蜓人、未来人",
};

/** 拆城与重建：自制纸质扩展。内容两批：创新板块 27~35，第二批的回合奖励板块 21~27、能力板块 25~31、书本行动 13~21、3 个公共行动 */
const REBUILD: Switch = {
    key: "rebuild",
    name: "拆城与重建",
    text: "自制扩展《拆城与重建》（纸质板件）：开了才把这些内容洗进这一局——创新板块 27~35（27 前哨、28 水路运输、29 科学交流、30 灯塔、31 迁都、"
        + "32 经贸合作、33 三线建设、34 城市建设、35 时间旅行）；回合奖励板块 21~27（行会得分、大建得书、航行等级分、建城得分、聚落得分、公共行动得豆、创新少书）；"
        + "能力板块 25~31（按钮铲、+4 信仰、换板块、额外得分、附近得分、铲跳过得分、航跳过得分）；书本行动 13~21；主版图下面 3 个公共行动（4 能量建桥可以是陆桥、"
        + "6 能量航海科技 +1、6 能量退 1 个学者拿能力板）。和船扩互斥（开启拆城与重建会自动关闭船扩，反之亦然），且依赖过去与未来扩展（开启时会自动带上扩展，关掉扩展也会一起关闭）",
};

/**
 * "DIY@pyc"（《DIY官方种族修改202612》）一共改了这 12 个派系。引擎里做好了几个看 diyFactionIds("pyc")；
 * 还没做的先按官方版算，说明里写明是哪几个，做完一个这里自动少一个
 */
const PYC_PLANNED: OfficialFactionId[] = [
    "psychics", "monks", "navigators", "blessed", "goblins", "omar", "felines", "illusionists", "lizards", "mechas", "urbaneers", "riverguards",
];

function pycText(): string {
    const done = diyFactionIds("pyc");
    const todo = PYC_PLANNED.filter((id) => !done.includes(id));
    const names = (ids: OfficialFactionId[]) => ids.map((id) => factionName(id)).join("、");
    return `照《DIY官方种族修改202612》，一共改 12 个派系，派系板换成这一套的图。现在做好了 ${done.length} 个：${names(done)}（能力看组件图鉴的“${DIY_SET_NAME.pyc}”那一套，或者开局选派系时把鼠标停在派系板上）`
        + (todo.length > 0 ? `；还没做的 ${todo.length} 个先按官方版算：${names(todo)}` : "")
        + "。这一套没改的派系用官方版（默认含派系强化包）";
}

/** 两个 DIY 开关共用的板块、两个一起开时的规矩：不是开关，只在"开局设置说明"里各占一条 */
const DIY_NOTES: { name: string; text: string }[] = [
    {
        name: "DIY 板块",
        text: `“${DIY_SET_NAME.luorui}”“${DIY_SET_NAME.pyc}”或“船扩”开了任何一个就用，共用同一份：创新板块用 DIY 版（11 块数值不同，都不开时用基础版）；宫殿板块 1~9、11、12、15，能力板块「4 能量」（改成 6 能量、不算主行动），回合奖励板块「能量和金币」，书本行动「金币」「行会得分」也用 DIY 版（改过的换成 DIY 版的图）`,
    },
    {
        name: "两个 DIY 开关一起开",
        text: `同一个派系一局只用一个版本。只有一套改了的派系用那一套（比如鼹鼠用 ${DIY_SET_NAME.luorui} 版）；两套都改了的，在开关下面的名单里逐个选这局用哪一套，没选过的用 ${DIY_SET_NAME.pyc} 版。桌面上每块规划板的标题里写着这个派系用的是哪一版`,
    },
];

const SWITCHES: Switch[] = [
    {
        key: "diyBalance",
        name: DIY_SET_NAME.luorui,
        text: "照开局工具（以前叫“DIY 平衡”）：除了发明家、哲学家，基础的 10 个派系都改了（开局资源、能力），派系板换成这一套的图；过去与未来扩展的机械人（书本行动付几本书得几分、学科前进几级，派系特殊行动做有人做过的书本行动或能量行动）、城市规划师（开局多 1 本书，组城时也可以改成把学校降成行会并得 1 分）也用这一版",
    },
    {
        key: "diyPyc",
        name: DIY_SET_NAME.pyc,
        text: pycText(),
    },
];

/** 这几个开关的说明（界面上开关旁边不写说明，都放在"开局设置说明"弹窗里）。民间派系一个都没登记时没有那一组 */
export function rulesHelp(): HelpSection[] {
    const { adopted, unadopted } = communityColumns();
    const community = [...adopted, ...unadopted];
    // 内置的派系自己写了说明；自制派系的说明是照它的数值算出来的
    const describe = (id: FactionId) => {
        const own = factionModule(id)?.text.lines ?? [];
        return (own.length > 0 ? own : factionAbilityLines(id, { playerCount: 4 })).join("；") || "没有特别的能力";
    };
    const palaces = registeredPalaces();
    return [
        { title: "扩展", items: [REBUILD, SHIPS, SECOND_FINAL_SCORE, EXPANSION] },
        { title: "派系规则", note: "都不开时使用官方规则（默认含派系强化包）和基础版创新板块", items: [...SWITCHES, ...DIY_NOTES] },
        { title: "官方派系", items: [OFFICIAL_PICK] },
        ...(community.length === 0 ? [] : [{
            title: "民间派系",
            note: `${COMMUNITY.text}。一个都不勾，这局就和不开这个开关一样`,
            items: community.map((id) => ({ name: factionName(id) + (unadopted.includes(id) ? "（未收录）" : ""), text: describe(id) })),
        }]),
        ...(palaces.length === 0 ? [] : [{
            title: "DIY 宫殿",
            note: DIY_PALACES.text,
            items: palaces.map((id) => {
                const mod = palaceModule(id)!;
                const inc = describeBundle(mod.income);
                return { name: mod.text.name, text: `${mod.text.effect}${inc ? `；收入：${inc}` : ""}` };
            }),
        }]),
    ];
}

/**
 * 按钮开关：扩展、三个派系规则、自选官方派系、民间派系并排成一行（放不下就换行），点一下开、再点一下关。说明文字不写在这里，见 rulesHelp。
 * 两个 DIY 开关都开时，下面多一块名单：两套都改了的派系逐个选这局用哪一套。
 * shortage：派系不够摆时（factionShortage），在官方派系的名单下面提示一句
 */
export function FactionRulesField({ value, onChange, shortage = null }: {
    value: FactionRules; onChange: (value: FactionRules) => void; shortage?: FactionShortage | null;
}) {
    // 开、关一个开关。船扩和拆城与重建均绑在过去与未来扩展上且两者互斥；两者开启时都可选开启第 2 终局计分，都关闭时顺带关闭第 2 终局计分
    const setSwitch = (key: SwitchKey, on: boolean) => {
        if (key === "ships") {
            onChange(on
                ? { ...value, ships: true, expansion: true, rebuild: false }
                : { ...value, ships: false, secondFinalScore: false, expansion: value.expansion });
            return;
        }
        if (key === "expansion") {
            onChange(on ? { ...value, expansion: true } : { ...value, expansion: false, ships: false, secondFinalScore: false, rebuild: false });
            return;
        }
        if (key === "rebuild") {
            onChange(on
                ? { ...value, rebuild: true, expansion: true, ships: false }
                : { ...value, rebuild: false, secondFinalScore: false });
            return;
        }
        onChange({ ...value, [key]: on });
    };
    // 拆城与重建和船扩互斥：点击任意一项开启时自动关闭另一项（见 setSwitch）；这里保留 effective 兜底旧存档同时为真的情况
    const effective: FactionRules = value.rebuild ? { ...value, ships: false } : value;
    const one = (s: Switch) => (
        <label key={s.key} className="switch">
            <input
                type="checkbox" role="switch" checked={effective[s.key]} aria-label={s.name}
                onChange={(e) => setSwitch(s.key, e.target.checked)}
            />
            <span className="switch-track" aria-hidden />
            <strong className="switch-text">{s.name}</strong>
        </label>
    );
    // 服务器上的自制派系：这一块一出现就去要一次名单（拿不到也没关系，只是两栏里没有它们）
    useEffect(() => { void loadCustomFactions(); }, []);
    useCustomFactions((s) => s.entries);   // 名单到了、变了，这里重画
    const needLogin = useCustomFactions((s) => s.needLogin);   // 没登录拿不到名单（M8-3 第 2 步）
    const account = useAccount((s) => s.account);   // "未收录"一栏里我的排在前面（M8-2）
    // 民间派系的两栏（见 communityColumns）。一个派系都没有时这一组不显示
    const { adopted: community, unadopted } = communityColumns();
    const picked = community.filter((id) => !value.communityOff.includes(id));
    const setOff = (off: string[]) => onChange({ ...value, communityOff: off });
    const toggle = (id: string, on: boolean) => setOff(on ? value.communityOff.filter((x) => x !== id) : [...value.communityOff, id]);
    const customPicked = unadopted.filter((id) => value.customOn.includes(id));
    // 只留名单里还有的（改过、删掉的派系编号就不在了）
    const setCustomOn = (on: string[]) => onChange({ ...value, customOn: on.filter((id) => unadopted.includes(id as FactionId)) });
    // 两个 DIY 开关都开时要逐个选的派系（只开一个时是空的，这一块不显示）
    const choices = diyChoices(value);
    const setPick = (id: string, set: DiySet) => onChange({ ...value, diyPicks: { ...value.diyPicks, [id]: set } });
    const setAllPicks = (set: DiySet) => onChange({ ...value, diyPicks: { ...value.diyPicks, ...Object.fromEntries(choices.map((id) => [id, set])) } });
    const pickedPyc = choices.filter((id) => diyPickOf(value, id) === "pyc").length;
    // 官方派系的勾选名单：这局池子里本来有的（开了扩展才列扩展的 6 个；开了船扩一定带着扩展）
    const official = officialFactions(value);
    const officialIn = official.filter((id) => !value.officialOff.includes(id));
    const setOfficialOff = (off: string[]) => onChange({ ...value, officialOff: off });
    const toggleOfficial = (id: string, on: boolean) => setOfficialOff(on ? value.officialOff.filter((x) => x !== id) : [...value.officialOff, id]);
    // DIY 宫殿的勾选名单（显示中文名称）
    const allPalaces = registeredPalaces();
    const pickedPalaces = allPalaces.filter((id) => !value.diyPalacesOff.includes(id));
    const setPalacesOff = (off: number[]) => onChange({ ...value, diyPalacesOff: off });
    const togglePalace = (id: PalaceTileId, on: boolean) => setPalacesOff(on ? value.diyPalacesOff.filter((x) => x !== id) : [...value.diyPalacesOff, id]);
    return (
        <>
            <section>
                <fieldset className="rules">
                    <legend>
                        扩展
                        <span className="rules-legend-note">船扩、拆城与重建均依赖过去与未来扩展，且两者互斥</span>
                    </legend>
                    <div className="switch-row">
                        {one(REBUILD)}
                        {one(SHIPS)}
                        {(effective.ships || effective.rebuild) && one(SECOND_FINAL_SCORE)}
                        {one(EXPANSION)}
                    </div>
                </fieldset>
            </section>
            <section>
                <fieldset className="rules">
                    <legend>DIY</legend>
                    <div className="switch-row">
                        {SWITCHES.map(one)}
                        {one(OFFICIAL_PICK)}
                        {community.length + unadopted.length > 0 && one(COMMUNITY)}
                        {allPalaces.length > 0 && one(DIY_PALACES)}
                    </div>
                    {needLogin && (
                <p className="muted community-login">
                    民间派系（派系工坊做的）要<button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后能用民间派系")}>登录</button>以后才能用
                </p>
            )}
            {choices.length > 0 && (
                <div className="community-picks">
                    <p className="community-picks-head">
                        <span>两套都改了的派系用哪一版：{DIY_SET_NAME.luorui} {choices.length - pickedPyc} 个，{DIY_SET_NAME.pyc} {pickedPyc} 个</span>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={pickedPyc === 0} onClick={() => setAllPicks("luorui")}>全选洛瑞</button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={pickedPyc === choices.length} onClick={() => setAllPicks("pyc")}>全选 pyc</button>
                    </p>
                    <ul className="diy-picks">
                        {choices.map((id) => {
                            const picked = diyPickOf(value, id);
                            return (
                                <li key={id} className="diy-pick">
                                    <b>{factionName(id)}</b>
                                    <span className="ui-seg" role="radiogroup" aria-label={`${factionName(id)}用哪一版`}>
                                        {(["luorui", "pyc"] as const).map((set) => (
                                            <button key={set} type="button" role="radio" aria-checked={picked === set} className={picked === set ? "on" : undefined} onClick={() => setPick(id, set)}>
                                                {set === "luorui" ? "洛瑞" : "pyc"}
                                            </button>
                                        ))}
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
            {value.officialPick && (
                <div className="community-picks">
                    <p className="community-picks-head">
                        <span>进随机池的官方派系：{officialIn.length} / {official.length}</span>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={officialIn.length === official.length} onClick={() => setOfficialOff(value.officialOff.filter((id) => !official.includes(id as OfficialFactionId)))}>全选</button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={officialIn.length === 0} onClick={() => setOfficialOff([...new Set([...value.officialOff, ...official])])}>全不选</button>
                    </p>
                    <ul>
                        {official.map((id) => (
                            <li key={id}>
                                <label className="community-pick">
                                    <input type="checkbox" checked={!value.officialOff.includes(id)} onChange={(e) => toggleOfficial(id, e.target.checked)} />
                                    <b>{factionName(id)}</b>
                                </label>
                            </li>
                        ))}
                    </ul>
                    {shortage !== null && (
                        <p className="picks-short" role="alert">
                            随机池里只有 {shortage.have} 个派系，这种开局方式要 {shortage.need} 个。多勾几个，或者换一种开局方式
                        </p>
                    )}
                </div>
            )}
            {community.length > 0 && value.community && (
                <div className="community-picks">
                    <p className="community-picks-head">
                        <span>进随机池的民间派系：{picked.length} / {community.length}</span>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={picked.length === community.length} onClick={() => setOff(value.communityOff.filter((id) => !community.includes(id as FactionId)))}>全选</button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={picked.length === 0} onClick={() => setOff([...new Set([...value.communityOff, ...community])])}>全不选</button>
                    </p>
                    <ul>
                        {community.map((id) => (
                            <li key={id}>
                                <label className="community-pick">
                                    <input type="checkbox" checked={!value.communityOff.includes(id)} onChange={(e) => toggle(id, e.target.checked)} />
                                    <b>{factionName(id)}</b>
                                </label>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {unadopted.length > 0 && value.community && (
                <div className="community-picks">
                    <p className="community-picks-head">
                        <span>未收录的派系（<a href={href({ name: "workshop", section: "factions" })}>派系工坊</a>里存着的，默认不进池）：勾了 {customPicked.length} / {unadopted.length}</span>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={customPicked.length === unadopted.length} onClick={() => setCustomOn([...unadopted])}>全选</button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={customPicked.length === 0} onClick={() => setCustomOn([])}>全不选</button>
                    </p>
                    {unadoptedGroups(unadopted, account?.id ?? null).map((g) => {
                        const list = (
                            <ul>
                                {g.ids.map((id) => (
                                    <li key={id}>
                                        <label className="community-pick">
                                            <input
                                                type="checkbox" checked={value.customOn.includes(id)}
                                                onChange={(e) => setCustomOn(e.target.checked ? [...value.customOn, id] : value.customOn.filter((x) => x !== id))}
                                            />
                                            <b>{factionName(id)}</b>
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        );
                        const picked = g.ids.filter((id) => value.customOn.includes(id)).length;
                        // 我的：直接摆出来。别人的：按作者一组，默认收起（勾了的那一组打开）
                        return g.mine ? <div key="mine" className="community-group"><p className="community-group-head">我的</p>{list}</div> : (
                            <details key={g.author} className="community-group" open={picked > 0}>
                                <summary>{g.author}{picked > 0 ? `（勾了 ${picked} / ${g.ids.length}）` : `（${g.ids.length} 个）`}</summary>
                                {list}
                            </details>
                        );
                    })}
                </div>
            )}
            {allPalaces.length > 0 && value.diyPalaces && (
                <div className="community-picks">
                    <p className="community-picks-head">
                        <span>进宫殿池的 DIY 宫殿：{pickedPalaces.length} / {allPalaces.length}</span>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={pickedPalaces.length === allPalaces.length} onClick={() => setPalacesOff([])}>全选</button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={pickedPalaces.length === 0} onClick={() => setPalacesOff([...allPalaces])}>全不选</button>
                    </p>
                    <ul>
                        {allPalaces.map((id) => (
                            <li key={id}>
                                <label className="community-pick" title={palaceTitle(id)}>
                                    <input type="checkbox" checked={!value.diyPalacesOff.includes(id)} onChange={(e) => togglePalace(id, e.target.checked)} />
                                    <b>{palaceName(id)}</b>
                                </label>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
                </fieldset>
            </section>
        </>
    );
}
