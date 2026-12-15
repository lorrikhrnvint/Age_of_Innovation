// 对局几页共用的：对局列表（所有对局：列表页的"所有对局"和统计页用；我的对局：列表页、首页用）和几个小工具。
import { create } from "zustand";
import { useAccount } from "../../app/account.ts";
import { learnFactionName } from "../../aoi/labels.ts";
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

/** 开局方式的中文名：固定组合 / 轮抽 / 全摆轮抽，逆序的后面加"·逆序" */
export function modeName(g: AdminGameSummary): string {
    const m = g.options.setupMode;
    if (m.kind === "sets") return "固定组合";
    const base = "all" in m && m.all ? "全摆轮抽" : "轮抽";
    return "order" in m && m.order === "reverseSnake" ? `${base}·逆序` : base;
}

/** 打完的局里得分最高的座位（并列的都算赢）；没打完是空的 */
export function winners(g: AdminGameSummary): number[] {
    if (g.outcome.status !== "ended") return [];
    const scores = g.outcome.scores;
    const best = Math.max(...scores.map((s) => s ?? -Infinity));
    return g.seats.map((s) => s.seat).filter((seat) => scores[seat] === best);
}
