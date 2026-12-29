// 对局几页共用的：对局列表（所有对局：列表页的"所有对局"和统计页用；我的对局：列表页、首页用）和几个小工具。
import { expansionEnabled, rebuildEnabled, shipsEnabled } from "@aoi/engine/aoi";
import { create } from "zustand";
import { useAccount } from "../../app/account.ts";
import { DIY_SET_NAME, diySetsOf } from "../../aoi/describe.ts";
import { factionName, learnFactionName } from "../../aoi/labels.ts";
import { fetchGameList, fetchMyGames, type AdminGameList, type AdminGameSummary, type Fetched, type MyGameList } from "./api.ts";

/** 记下列表里自制派系的名字：这个浏览器没登记过那些派系，不记的话页面上显示的是编号 u-… */
function learnNames(games: readonly AdminGameSummary[]): void {
    for (const g of games) g.outcome.factions.forEach((id, seat) => learnFactionName(id, g.outcome.names?.[seat]));
}

interface GameListStore {
    /** 还没拿过是 null；拿过一次以后刷新时先照样显示旧的 */
    list: Fetched<AdminGameList> | null;
    loading: boolean;
}

export const useGameList = create<GameListStore>(() => ({ list: null, loading: false }));

/** 向服务器要一次对局列表。已经在要了就不再要 */
export async function loadGames() {
    if (useGameList.getState().loading) return;
    useGameList.setState({ loading: true });
    const list = await fetchGameList();
    if (list.ok) learnNames(list.data.games);
    useGameList.setState({ list, loading: false });
}

/** 我坐过的对局（M8-3） */
export const useMyGames = create<{ list: Fetched<MyGameList> | null; loading: boolean }>(() => ({ list: null, loading: false }));

/** 向服务器要一次我的对局。已经在要了就不再要 */
export async function loadMyGames() {
    if (useMyGames.getState().loading) return;
    useMyGames.setState({ loading: true });
    const list = await fetchMyGames();
    if (list.ok) learnNames(list.data.games);
    useMyGames.setState({ list, loading: false });
}

/** 忘掉拿到的列表（换账户、退出登录时） */
export function clearGames() {
    useGameList.setState({ list: null });
    useMyGames.setState({ list: null });
}

// 换账户、退出登录：上一个账户的列表不要再显示
let lastAccount: string | null | undefined;
useAccount.subscribe((s) => {
    const id = s.account?.id ?? null;
    if (lastAccount !== undefined && id !== lastAccount) clearGames();
    lastAccount = id;
});

// ---------- 时间 ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** 本地时区的那一天："2026-12-08" */
export function localDay(iso: string | Date): string {
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "12-08 03:23"；不是今年的带上年份 */
export function shortTime(iso: string): string {
    const d = new Date(iso);
    const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

/** "3 分钟前"、"2 小时前"、"5 天前" */
export function ago(iso: string): string {
    const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return `${min} 分钟前`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} 小时前`;
    return `${Math.floor(h / 24)} 天前`;
}

// ---------- 对局 ----------

/** 座位上的人（不算电脑） */
export const humans = (g: AdminGameSummary) => g.seats.filter((s) => !s.bot);

/** 开局方式的大类（筛选用） */
export type ModeKind = "sets" | "draft" | "draftAll";

/** 规则开关和开局方式计算所需的最小字段（AdminGameSummary 和 LobbyGame 都满足） */
export type RuleInfo = Pick<AdminGameSummary, "options" | "contractVersion">;

export function modeKind(g: Pick<AdminGameSummary, "options">): ModeKind {
    const m = g.options.setupMode;
    if (m.kind === "sets") return "sets";
    return "all" in m && m.all ? "draftAll" : "draft";
}

/** 开局方式的中文名：固定组合 / 轮抽 / 全摆轮抽，逆序的后面加"·逆序" */
export function modeName(g: Pick<AdminGameSummary, "options">): string {
    const m = g.options.setupMode;
    if (m.kind === "sets") return "固定组合";
    const base = "all" in m && m.all ? "全摆轮抽" : "轮抽";
    return "order" in m && m.order === "reverseSnake" ? `${base}·逆序` : base;
}

/** 开局设置里的规则开关（分扩展与 DIY 两组，与开局设置表单一致） */
export type RuleSwitchKey =
    | "rebuild" | "ships" | "secondFinalScore" | "expansion"
    | "enhanced" | "luorui" | "pyc" | "officialPick" | "community" | "diyPalaces";

export interface RuleSwitchDef {
    key: RuleSwitchKey;
    /** 列表标签与筛选按钮上的短名 */
    label: string;
    /** 统计页与悬停提示里的完整名 */
    full: string;
    group: "ext" | "diy";
    isOn: (g: RuleInfo) => boolean;
    /** 标签上可选附带的数量后缀（比如禁用几个、勾选几个） */
    badge?: (g: RuleInfo) => string | null;
    /** 悬停说明 */
    detail: (g: RuleInfo) => string;
}

export const GAME_RULE_SWITCHES: readonly RuleSwitchDef[] = [
    {
        key: "rebuild",
        label: "拆城与重建",
        full: "拆城与重建",
        group: "ext",
        isOn: (g) => g.options.rebuild === true,
        detail: () => "扩展：自制扩展《拆城与重建》（与船扩互斥，自动联动过去与未来）",
    },
    {
        key: "ships",
        label: "船扩",
        full: "船扩",
        group: "ext",
        isOn: (g) => shipsEnabled(g.options, g.contractVersion),
        detail: () => "扩展：船扩（帆船与贸易）",
    },
    {
        key: "secondFinalScore",
        label: "第 2 终局",
        full: "第 2 终局计分",
        group: "ext",
        isOn: (g) => (shipsEnabled(g.options, g.contractVersion) || rebuildEnabled(g.options)) && g.options.secondFinalScore === true,
        detail: () => "扩展：可选第 2 终局计分（第二大链）",
    },
    {
        key: "expansion",
        label: "过去与未来",
        full: "过去与未来扩展",
        group: "ext",
        isOn: (g) => expansionEnabled(g.options, g.contractVersion),
        detail: (g) => g.options.expansion !== true && shipsEnabled(g.options, g.contractVersion)
            ? "扩展：过去与未来扩展（随船扩联动开启）"
            : "扩展：过去与未来扩展",
    },
    {
        key: "enhanced",
        label: "强化包",
        full: "派系强化包",
        group: "diy",
        isOn: (g) => g.options.enhanced === true,
        detail: () => "DIY：派系强化包",
    },
    {
        key: "luorui",
        label: DIY_SET_NAME.luorui,
        full: DIY_SET_NAME.luorui,
        group: "diy",
        isOn: (g) => diySetsOf(g.options).includes("luorui"),
        detail: () => `DIY：${DIY_SET_NAME.luorui}`,
    },
    {
        key: "pyc",
        label: DIY_SET_NAME.pyc,
        full: DIY_SET_NAME.pyc,
        group: "diy",
        isOn: (g) => diySetsOf(g.options).includes("pyc"),
        detail: () => `DIY：${DIY_SET_NAME.pyc}`,
    },
    {
        key: "officialPick",
        label: "自选官方",
        full: "自选官方派系",
        group: "diy",
        isOn: (g) => (g.options.excludedFactions?.length ?? 0) > 0,
        badge: (g) => {
            const n = g.options.excludedFactions?.length ?? 0;
            return n > 0 ? `-${n}` : null;
        },
        detail: (g) => {
            const ex = g.options.excludedFactions ?? [];
            return ex.length > 0
                ? `DIY：自选官方派系（禁用 ${ex.length} 个：${ex.map((id) => factionName(id)).join("、")}）`
                : "DIY：自选官方派系";
        },
    },
    {
        key: "community",
        label: "民间派系",
        full: "民间派系",
        group: "diy",
        isOn: (g) => (g.options.communityFactions?.length ?? 0) > 0,
        badge: (g) => {
            const n = g.options.communityFactions?.length ?? 0;
            return n > 0 ? String(n) : null;
        },
        detail: (g) => `DIY：民间派系（随机池加入 ${g.options.communityFactions?.length ?? 0} 个）`,
    },
    {
        key: "diyPalaces",
        label: "DIY 宫殿",
        full: "DIY 宫殿",
        group: "diy",
        isOn: (g) => (g.options.communityPalaces?.length ?? 0) > 0,
        badge: (g) => {
            const n = g.options.communityPalaces?.length ?? 0;
            return n > 0 ? String(n) : null;
        },
        detail: (g) => `DIY：DIY 宫殿（随机池加入 ${g.options.communityPalaces?.length ?? 0} 块）`,
    },
];

/** 这一局开启了的规则开关 */
export function activeRuleSwitches(g: RuleInfo): RuleSwitchDef[] {
    return GAME_RULE_SWITCHES.filter((sw) => sw.isOn(g));
}

/** 这一局全部规则开关的开启/未开概览（供悬停查看） */
export function ruleSwitchSummary(g: RuleInfo): string {
    const on = GAME_RULE_SWITCHES.filter((sw) => sw.isOn(g)).map((sw) => sw.full);
    const off = GAME_RULE_SWITCHES.filter((sw) => !sw.isOn(g)).map((sw) => sw.full);
    return [
        `已开启（${on.length}）：${on.length > 0 ? on.join("、") : "无（纯基础规则）"}`,
        `未开启（${off.length}）：${off.length > 0 ? off.join("、") : "无"}`,
    ].join("\n");
}

/** 打完的局里得分最高的座位（并列的都算赢）；没打完是空的 */
export function winners(g: AdminGameSummary): number[] {
    if (g.outcome.status !== "ended") return [];
    const scores = g.outcome.scores;
    const best = Math.max(...scores.map((s) => s ?? -Infinity));
    return g.seats.map((s) => s.seat).filter((seat) => scores[seat] === best);
}
