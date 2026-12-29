import "./games.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { Shell } from "../../app/Shell.tsx";
import { href, navigate } from "../../app/router.ts";
import { PHASE_NAME, factionName } from "../../aoi/labels.ts";
import { abandonGame, abandonSoloAiGames, curateHotGame, deleteGame, hideGame, rematchGame, uncurateHotGame, type AdminGameSummary, type MyGame, type RematchMode } from "./api.ts";
import {
    GAME_RULE_SWITCHES, activeRuleSwitches, ago, humans, loadGames, loadMyGames, localDay, modeKind, modeName,
    ruleSwitchSummary, shortTime, useGameList, useMyGames, winners,
    type ModeKind, type RuleSwitchKey,
} from "./data.ts";
import { NeedLogin } from "./NeedLogin.tsx";
import { useAccount } from "../../app/account.ts";
import { continueGame } from "../../net.ts";
import { abandonReasonLabel } from "../../ui/waitingSetup.ts";

// #/games：我的对局（M8-3）。管理员上面多一个切换"所有对局"（就是以前的历史对局列表）。
// 我的对局每一行后面能继续、隐藏、弃局、删除；上面一块"我的战绩"。
// 上面一排筛选，下面一局一行，点一行进回放（#/games/房间码）。
// 列表、筛选条件和翻到第几页记在这个文件的 store 里：看完回放点"返回列表"，还是原来的筛选和那一页。
// 一页几局记在浏览器里（localStorage）。改了筛选、排序就回到第 1 页。

type Status = "all" | "ended" | "playing" | "abandoned" | "broken";
type Sort = "created" | "lastMove" | "steps";
type SwitchState = "on" | "off";

interface Filters {
    /** 名字或房间码，包含就算 */
    q: string;
    status: Status;
    /** 0 是不限 */
    players: number;
    map: "all" | "aoi-base" | "aoi-small";
    mode: "all" | ModeKind;
    bots: "all" | "with" | "without";
    /** 只看未开任何扩展/DIY 开关的纯基础对局 */
    vanillaOnly: boolean;
    /** 按单项开局开关筛选：on 只看开启，off 只看未开 */
    switches: Partial<Record<RuleSwitchKey, SwitchState>>;
    minSteps: number;
    /** "2026-12-01"：按你电脑的时区算开局那天；空的是不限 */
    from: string;
    to: string;
    sort: Sort;
    /** 我的对局：显示我隐藏了的 */
    showHidden: boolean;
}

const NO_FILTERS: Filters = {
    q: "", status: "all", players: 0, map: "all", mode: "all", bots: "all",
    vanillaOnly: false, switches: {},
    minSteps: 0, from: "", to: "", sort: "created", showHidden: false,
};

interface GamesStore {
    /** 看我的对局还是所有对局（管理员） */
    scope: "mine" | "all";
    filters: Filters;
    /** 第几页，从 1 数 */
    page: number;
    pageSize: number;
}

const PAGE_SIZES = [20, 50, 100];
const PAGE_SIZE_KEY = "aoi-games-page-size";

function savedPageSize(): number {
    try {
        const n = Number(localStorage.getItem(PAGE_SIZE_KEY));
        return PAGE_SIZES.includes(n) ? n : 50;
    } catch {
        return 50;
    }
}

const useGames = create<GamesStore>(() => ({ scope: "mine", filters: NO_FILTERS, page: 1, pageSize: savedPageSize() }));

function setPageSize(pageSize: number) {
    // 换了一页几局：尽量还停在刚才看的那几局（第一局还在新的那一页上）
    useGames.setState((s) => ({ pageSize, page: Math.floor(((s.page - 1) * s.pageSize) / pageSize) + 1 }));
    try {
        localStorage.setItem(PAGE_SIZE_KEY, String(pageSize));
    } catch {
        // 存不了就算了
    }
}

function setFilters(patch: Partial<Filters>) {
    useGames.setState((s) => ({ filters: { ...s.filters, ...patch }, page: 1 }));
}

// ---------- 筛选 ----------

function matches(g: AdminGameSummary, f: Filters): boolean {
    const q = f.q.trim().toLowerCase();
    if (q && !g.code.toLowerCase().includes(q) && !humans(g).some((s) => s.nickname.toLowerCase().includes(q))) return false;
    const abandoned = g.abandonedAt !== null && g.outcome.status !== "ended";
    if (f.status === "abandoned" ? !abandoned : f.status !== "all" && (abandoned || g.outcome.status !== f.status)) return false;
    if (!f.showHidden && (g as Partial<MyGame>).hidden === true) return false;
    if (f.players !== 0 && g.options.playerCount !== f.players) return false;
    if (f.map !== "all" && g.options.mapId !== f.map) return false;
    if (f.mode !== "all" && modeKind(g) !== f.mode) return false;
    const hasBot = g.seats.some((s) => s.bot);
    if (f.bots === "with" && !hasBot) return false;
    if (f.bots === "without" && hasBot) return false;
    if (f.vanillaOnly && activeRuleSwitches(g).length > 0) return false;
    for (const sw of GAME_RULE_SWITCHES) {
        const want = f.switches[sw.key];
        if (want === "on" && !sw.isOn(g)) return false;
        if (want === "off" && sw.isOn(g)) return false;
    }
    if (g.steps < f.minSteps) return false;
    const day = localDay(g.createdAt);
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    return true;
}

function sortKey(g: AdminGameSummary, sort: Sort): string | number {
    if (sort === "steps") return g.steps;
    if (sort === "lastMove") return g.lastMoveAt ?? g.createdAt;
    return g.createdAt;
}

// ---------- 页面 ----------

export function GamesPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    const wantedScope = useGames((s) => s.scope);
    const scope = account?.admin === true ? wantedScope : "mine";
    const allList = useGameList((s) => s.list);
    const myList = useMyGames((s) => s.list);
    const list = scope === "all" ? allList : myList;
    const loadingAll = useGameList((s) => s.loading);
    const loadingMine = useMyGames((s) => s.loading);
    const loading = scope === "all" ? loadingAll : loadingMine;
    const reload = () => void (scope === "all" ? loadGames() : loadMyGames());
    const filters = useGames((s) => s.filters);
    const pageSize = useGames((s) => s.pageSize);
    const wantedPage = useGames((s) => s.page);
    const panel = useRef<HTMLElement>(null);

    // 每次进这一页、登录、换账户、切换"我的 / 所有"都重新拉一次；之前拉到的先照样显示
    useEffect(() => { if (account !== null) reload(); }, [account?.id, scope]);   // eslint-disable-line react-hooks/exhaustive-deps

    const games: AdminGameSummary[] = list?.ok ? list.data.games : [];
    const shown = useMemo(() => {
        const out = games.filter((g) => matches(g, filters));
        out.sort((a, b) => {
            const ka = sortKey(a, filters.sort), kb = sortKey(b, filters.sort);
            return ka < kb ? 1 : ka > kb ? -1 : 0;
        });
        return out;
    }, [games, filters]);

    // 这一页的几局。刷新以后局数变少了、页码超出去了，就停在最后一页
    const pages = Math.max(1, Math.ceil(shown.length / pageSize));
    const page = Math.min(wantedPage, pages);
    const pageGames = shown.slice((page - 1) * pageSize, page * pageSize);
    const goPage = (n: number) => {
        useGames.setState({ page: Math.max(1, Math.min(pages, n)) });
        // 表格顶上已经滚出屏幕了（在下面的翻页按钮上点的）：滚回表格开头
        const top = panel.current?.getBoundingClientRect().top ?? 0;
        if (top < 0) window.scrollBy({ top: top - 70 });
    };

    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null || (list && !list.ok && list.needLogin)) return <Shell><NeedLogin what="看自己的对局" /></Shell>;

    const counts = {
        ended: games.filter((g) => g.outcome.status === "ended").length,
        players: new Set(games.flatMap((g) => humans(g).map((s) => s.nickname))).size,
    };
    const mineList = scope === "mine" ? games as MyGame[] : null;
    const soloAiCount = mineList === null ? 0 : mineList.filter(
        (g) => g.outcome.status === "playing" && g.abandonedAt === null && g.humans === 1 && g.seats.some((s) => s.bot === true),
    ).length;

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    {account.admin && (
                        <span className="ui-seg games-scope" role="tablist">
                            <button type="button" className={scope === "mine" ? "on" : ""} onClick={() => useGames.setState({ scope: "mine", page: 1 })}>我的对局</button>
                            <button type="button" className={scope === "all" ? "on" : ""} onClick={() => useGames.setState({ scope: "all", page: 1 })}>所有对局</button>
                        </span>
                    )}
                    <h1>{scope === "all" ? "所有对局" : "我的对局"}</h1>
                    <p className="muted">
                        {list?.ok
                            ? scope === "all"
                                ? <>一共 {games.length} 局，{counts.ended} 局打完了，{counts.players} 个名字玩过。点一局看回放。</>
                                : <>你坐过 {games.length} 局，{counts.ended} 局打完了。点一局看回放；没打完的点“继续”。</>
                            : scope === "all" ? "服务器上存档的每一局。点一局看回放。" : "你坐过的每一局。"}
                    </p>
                </div>
                <div className="games-head-actions">
                    {scope === "mine" && soloAiCount > 0 && (
                        <BulkAbandonSoloAiButton count={soloAiCount} onChanged={reload} />
                    )}
                    {account.admin && <a className="ui-btn ui-btn-quiet" href={href({ name: "stats" })}>数据统计 →</a>}
                    <button type="button" className="ui-btn" onClick={reload} disabled={loading}>{loading ? "正在读…" : "刷新"}</button>
                </div>
            </header>

            {list && !list.ok && <p className="ui-notice ui-notice-error" role="alert">{list.message}</p>}

            {mineList !== null && mineList.length > 0 && <MyRecord games={mineList} />}

            <FilterBar filters={filters} scope={scope} />

            <section className="ui-panel games-panel" ref={panel}>
                <div className="games-count">
                    <span className="muted">
                        {list === null
                            ? "正在读存档…（服务器重启以后第一次打开要把每一局重放一遍，可能要几秒）"
                            : shown.length === 0
                                ? "筛出 0 局"
                                : `筛出 ${shown.length} 局，这是第 ${(page - 1) * pageSize + 1}–${(page - 1) * pageSize + pageGames.length} 局`}
                    </span>
                    {shown.length > 0 && (
                        <span className="games-pager-wrap">
                            <Pager page={page} pages={pages} onPage={goPage} />
                            <label className="games-page-size muted">
                                每页
                                <select className="field-input" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                                    {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} 局</option>)}
                                </select>
                            </label>
                        </span>
                    )}
                </div>
                {shown.length > 0 && (
                    <table className="games-table">
                        <thead>
                            <tr>
                                <th>开局</th>
                                <th>房间</th>
                                <th>玩家（派系 · 分数）</th>
                                <th>设置</th>
                                <th>进度</th>
                                <th className="num-col">步数</th>
                                <th>最后一步</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {pageGames.map((g) => <GameRow key={g.code} game={g} mine={scope === "mine" ? g as MyGame : null} isAdmin={account.admin === true} onChanged={reload} />)}
                        </tbody>
                    </table>
                )}
                {pages > 1 && (
                    <div className="games-count games-count-bottom">
                        <Pager page={page} pages={pages} onPage={goPage} />
                    </div>
                )}
            </section>
        </Shell>
    );
}

/** 筛选里改过几项（不算搜索框）：手机上收起时按钮上写着 */
function changedCount(f: Filters): number {
    const scalarKeys: (keyof Filters)[] = ["status", "players", "map", "mode", "bots", "vanillaOnly", "minSteps", "from", "to", "sort", "showHidden"];
    const scalar = scalarKeys.filter((k) => f[k] !== NO_FILTERS[k]).length;
    return scalar + Object.keys(f.switches).length;
}

function toggleSwitchFilter(f: Filters, key: RuleSwitchKey) {
    const cur = f.switches[key];
    const next: SwitchState | undefined = cur === undefined ? "on" : cur === "on" ? "off" : undefined;
    const switches = { ...f.switches };
    if (next === undefined) delete switches[key];
    else switches[key] = next;
    setFilters({ switches, ...(next === "on" ? { vanillaOnly: false } : {}) });
}

/**
 * 上面一排筛选。手机上（games.css 里 720px 以下）只露搜索框和"筛选"按钮，别的收起来，点按钮再展开；
 * 电脑上 .games-filters-more 是 display: contents，和以前一样排成一排
 */
function FilterBar({ filters: f, scope }: { filters: Filters; scope: "mine" | "all" }) {
    const n = changedCount(f);
    const changed = n > 0 || f.q !== "";
    const [open, setOpen] = useState(false);
    return (
        <section className={open ? "ui-panel ui-pad games-filters is-open" : "ui-panel ui-pad games-filters"}>
            <label className="field games-search">
                <span>名字或房间码</span>
                <input className="field-input" value={f.q} placeholder="比如 pyc、22TFE" onChange={(e) => setFilters({ q: e.target.value })} />
            </label>
            <button type="button" className="ui-btn ui-btn-quiet games-filter-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? "收起筛选" : n > 0 ? `筛选（${n}）` : "筛选"}
            </button>
            <div className="games-filters-more">
                <Seg label="状态" value={f.status} onChange={(status) => setFilters({ status })}
                    options={[["all", "全部"], ["ended", "打完了"], ["playing", "进行中"], ["abandoned", "弃局"], ["broken", "规则改过"]]} />
                {scope === "mine" && (
                    <label className="games-hidden-toggle muted">
                        <input type="checkbox" checked={f.showHidden} onChange={(e) => setFilters({ showHidden: e.target.checked })} /> 显示我隐藏了的
                    </label>
                )}
                <Seg label="人数" value={f.players} onChange={(players) => setFilters({ players })}
                    options={[[0, "不限"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]]} />
                <Seg label="地图" value={f.map} onChange={(map) => setFilters({ map })}
                    options={[["all", "不限"], ["aoi-base", "基础"], ["aoi-small", "小"]]} />
                <Seg label="方式" value={f.mode} onChange={(mode) => setFilters({ mode })}
                    options={[["all", "不限"], ["sets", "固定组合"], ["draft", "轮抽"], ["draftAll", "全摆轮抽"]]} />
                <Seg label="电脑" value={f.bots} onChange={(bots) => setFilters({ bots })}
                    options={[["all", "不限"], ["with", "有电脑"], ["without", "全是人"]]} />
                <label className="field games-num">
                    <span>至少几步</span>
                    <input className="field-input" type="number" inputMode="numeric" min={0} step={10} value={f.minSteps || ""} placeholder="0"
                        onChange={(e) => setFilters({ minSteps: Math.max(0, Number(e.target.value) || 0) })} />
                </label>
                <label className="field games-date">
                    <span>开局日期从</span>
                    <input className="field-input" type="date" value={f.from} onChange={(e) => setFilters({ from: e.target.value })} />
                </label>
                <label className="field games-date">
                    <span>到</span>
                    <input className="field-input" type="date" value={f.to} onChange={(e) => setFilters({ to: e.target.value })} />
                </label>
                <Seg label="排序" value={f.sort} onChange={(sort) => setFilters({ sort })}
                    options={[["created", "开局最新"], ["lastMove", "最近有人走"], ["steps", "步数最多"]]} />
                <div className="field games-switches-field">
                    <span>开局开关 <small className="games-switches-hint">（点 1 下筛开启 · 点 2 下筛未开）</small></span>
                    <div className="games-switch-chips" role="group" aria-label="开局开关筛选">
                        <button
                            type="button"
                            className={f.vanillaOnly ? "games-switch-chip is-on is-vanilla" : "games-switch-chip is-vanilla"}
                            aria-pressed={f.vanillaOnly}
                            title="只看未开启任何扩展或 DIY 开关的纯基础对局"
                            onClick={() => setFilters(f.vanillaOnly ? { vanillaOnly: false } : { vanillaOnly: true, switches: {} })}
                        >
                            {f.vanillaOnly ? "✓ 纯基础" : "纯基础"}
                        </button>
                        {GAME_RULE_SWITCHES.map((sw) => {
                            const state = f.switches[sw.key];
                            const cls = [
                                "games-switch-chip",
                                sw.group === "ext" ? "is-ext" : "is-diy",
                                state === "on" ? "is-on" : state === "off" ? "is-off" : "",
                            ].filter(Boolean).join(" ");
                            const title = state === "on"
                                ? `${sw.full}：只看开启的局（再点筛未开启）`
                                : state === "off"
                                    ? `${sw.full}：只看未开启的局（再点恢复不限）`
                                    : `${sw.full}：不限（点一下只看开启）`;
                            return (
                                <button
                                    key={sw.key}
                                    type="button"
                                    className={cls}
                                    title={title}
                                    onClick={() => toggleSwitchFilter(f, sw.key)}
                                >
                                    {state === "on" ? `✓ ${sw.label}` : state === "off" ? `✕ ${sw.label}` : sw.label}
                                </button>
                            );
                        })}
                    </div>
                </div>
                <button type="button" className="ui-btn ui-btn-quiet games-reset" disabled={!changed} onClick={() => useGames.setState({ filters: NO_FILTERS, page: 1 })}>
                    清空筛选
                </button>
            </div>
        </section>
    );
}

/**
 * 翻页：‹ 1 … 4 5 6 … 11 ›。第一页、最后一页、当前页前后各一页一直露着，中间省略的地方写 …
 */
function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (n: number) => void }) {
    const shown = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
    // 只隔一页的省略号不如直接把那一页露出来
    if (shown.has(3) && !shown.has(2)) shown.add(2);
    if (shown.has(pages - 2) && !shown.has(pages - 1)) shown.add(pages - 1);
    const nums = [...shown].sort((a, b) => a - b);
    return (
        <nav className="games-pager" aria-label="翻页">
            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="上一页">‹<span className="games-pager-word"> 上一页</span></button>
            {nums.map((n, i) => (
                <span key={n} className="games-pager-item">
                    {i > 0 && n - nums[i - 1] > 1 && <span className="games-pager-gap" aria-hidden>…</span>}
                    <button
                        type="button" className={n === page ? "ui-btn ui-btn-sm games-pager-on" : "ui-btn ui-btn-sm ui-btn-quiet"}
                        aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}
                    >
                        {n}
                    </button>
                </span>
            ))}
            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="下一页"><span className="games-pager-word">下一页 </span>›</button>
        </nav>
    );
}

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
    return (
        <div className="field">
            <span>{label}</span>
            <div className="ui-seg games-seg" role="radiogroup" aria-label={label}>
                {options.map(([v, text]) => (
                    <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={value === v ? "on" : undefined} onClick={() => onChange(v)}>
                        {text}
                    </button>
                ))}
            </div>
        </div>
    );
}

function GameRow({ game: g, mine, isAdmin, onChanged }: { game: AdminGameSummary; mine: MyGame | null; isAdmin: boolean; onChanged: () => void }) {
    const o = g.outcome;
    const won = winners(g);
    const activeSwitches = activeRuleSwitches(g);
    const switchSummary = ruleSwitchSummary(g);
    const open = () => navigate({ name: "replay", code: g.code });
    return (
        <tr className="games-row" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
            <td className="nowrap g-time" title={new Date(g.createdAt).toLocaleString()}>{shortTime(g.createdAt)}</td>
            <td className="g-code"><a className="games-code" href={href({ name: "replay", code: g.code })} onClick={(e) => e.stopPropagation()}>{g.code}</a></td>
            <td className="g-seats">
                <ul className="games-seats">
                    {g.seats.map((s) => {
                        const faction = o.factions[s.seat];
                        const score = o.scores[s.seat];
                        return (
                            <li key={s.seat} className={[s.bot ? "is-bot" : "", won.includes(s.seat) ? "is-winner" : "", mine?.mySeat === s.seat ? "is-me" : ""].join(" ").trim() || undefined}
                                title={s.bot ? "电脑" : [s.host ? "房主" : "", s.account !== undefined && s.account !== s.nickname ? `账户：${s.account}` : s.accountId === undefined ? "还没归到账户下" : ""].filter(Boolean).join(" · ") || undefined}>
                                <b>{s.nickname}</b>
                                {faction && <span>{factionName(faction)}</span>}
                                {score !== null && o.round > 0 && <em className="num">{score}</em>}
                            </li>
                        );
                    })}
                </ul>
            </td>
            <td className="g-tags" title={switchSummary}>
                <span className="games-tags">
                    <span className="ui-tag">{g.options.playerCount} 人</span>
                    <span className="ui-tag">{g.options.mapId === "aoi-small" ? "小地图" : "基础图"}</span>
                    <span className="ui-tag">{modeName(g)}</span>
                    {activeSwitches.length === 0 ? (
                        <span className="ui-tag is-vanilla" title={switchSummary}>纯基础</span>
                    ) : (
                        activeSwitches.map((sw) => {
                            const extra = sw.badge?.(g);
                            return (
                                <span
                                    key={sw.key}
                                    className={sw.group === "ext" ? "ui-tag is-ext" : "ui-tag is-diy"}
                                    title={`${sw.detail(g)}\n${switchSummary}`}
                                >
                                    {sw.label}{extra ? ` ${extra}` : ""}
                                </span>
                            );
                        })
                    )}
                </span>
            </td>
            <td className="g-progress"><Progress game={g} /></td>
            <td className="num num-col g-steps">{g.steps}</td>
            <td className="nowrap muted g-last" data-steps={g.steps} title={g.lastMoveAt ? new Date(g.lastMoveAt).toLocaleString() : undefined}>{g.lastMoveAt ? ago(g.lastMoveAt) : "—"}</td>
            <td className="g-actions" onClick={(e) => e.stopPropagation()}>
                {mine !== null
                    ? <MyActions game={mine} isAdmin={isAdmin} onChanged={onChanged} />
                    : <AdminRowActions game={g} onChanged={onChanged} />}
            </td>
        </tr>
    );
}

/** 所有对局（管理员视角）一行后面的按钮：收录 / 取消收录 */
function AdminRowActions({ game: g, onChanged }: { game: AdminGameSummary; onChanged: () => void }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const curated = g.curated === true;
    const toggle = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const r = curated ? await uncurateHotGame(g.code) : await curateHotGame(g.code);
        setBusy(false);
        if (!r.ok) setError(r.message);
        else onChanged();
    };
    return (
        <span className="games-actions">
            {curated ? (
                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={busy} title="从热局重放中取消收录" onClick={() => void toggle()}>
                    {busy ? "处理中…" : "取消收录"}
                </button>
            ) : (
                <button type="button" className="ui-btn ui-btn-sm games-curate-btn" disabled={busy || g.outcome.status === "broken"} title="收录到热局重放，供所有玩家以相同设置、先后手与 BP 搭配开局" onClick={() => void toggle()}>
                    {busy ? "收录中…" : "收录"}
                </button>
            )}
            {error !== null && <span className="games-error">{error}</span>}
        </span>
    );
}

/** 我的对局一行后面的几个按钮：继续、重开、收录、隐藏、弃局、删除 */
function MyActions({ game: g, isAdmin, onChanged }: { game: MyGame; isAdmin: boolean; onChanged: () => void }) {
    const [confirm, setConfirm] = useState<"abandon" | "delete" | null>(null);
    const [rematchOpen, setRematchOpen] = useState(false);
    const [curating, setCurating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const playing = g.outcome.status === "playing" && g.abandonedAt === null;
    const curated = g.curated === true;
    const run = async (work: Promise<{ ok: boolean; message?: string }>) => {
        const r = await work;
        setConfirm(null);
        if (!r.ok) setError(r.message ?? "没成功");
        else { setError(null); onChanged(); }
    };
    const toggleCurate = async () => {
        if (curating) return;
        setCurating(true);
        setError(null);
        const r = curated && isAdmin ? await uncurateHotGame(g.code) : await curateHotGame(g.code);
        setCurating(false);
        if (!r.ok) setError(r.message);
        else onChanged();
    };
    if (confirm !== null) {
        return (
            <span className="games-actions">
                <span className="games-confirm">{confirm === "abandon" ? "弃局以后不算进行中，还能看回放" : "真删：回放和统计里都没有了，找不回来"}</span>
                <button type="button" className="ui-btn ui-btn-sm games-danger" onClick={() => void run(confirm === "abandon" ? abandonGame(g.code) : deleteGame(g.code))}>
                    {confirm === "abandon" ? "确定弃局" : "确定删除"}
                </button>
                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm(null)}>算了</button>
            </span>
        );
    }
    return (
        <span className="games-actions">
            {playing && g.outcome.active === g.mySeat && <em className="games-turn">轮到你</em>}
            {playing && <button type="button" className="ui-btn ui-btn-sm ui-btn-primary" onClick={() => void continueGame(g.code)}>继续</button>}
            {g.outcome.status !== "broken" && (
                <button type="button" className="ui-btn ui-btn-sm" title="以相同的开局设置和先后手一键重开一局（可选同轮抽池或同 BP 搭配）" onClick={() => { setError(null); setRematchOpen(true); }}>
                    重开
                </button>
            )}
            {curated ? (
                isAdmin ? (
                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={curating} title="已收录在热局重放，点击取消收录" onClick={() => void toggleCurate()}>
                        {curating ? "处理中…" : "已收录"}
                    </button>
                ) : (
                    <span className="ui-tag games-curated-tag" title="已收录在热局重放中">已收录</span>
                )
            ) : (
                g.outcome.status !== "broken" && (
                    <button type="button" className="ui-btn ui-btn-sm games-curate-btn" disabled={curating} title="将本局收录到「热局重放」，所有玩家都可以以相同开局设置、先后手与 BP 搭配开局" onClick={() => void toggleCurate()}>
                        {curating ? "收录中…" : "收录"}
                    </button>
                )
            )}
            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" title={g.hidden ? "放回列表里" : "只是你自己的列表里不显示，别人不受影响"} onClick={() => void run(hideGame(g.code, !g.hidden))}>
                {g.hidden ? "放出来" : "隐藏"}
            </button>
            {g.canAbandon && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("abandon")}>弃局</button>}
            {g.canDelete && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("delete")}>删除</button>}
            {!g.canDelete && g.humans > 1 && !g.live && <span className="muted games-hint" title="多人局不能自己删：可以弃局、隐藏；真要删找管理员">多人局</span>}
            {error !== null && <span className="games-error">{error}</span>}
            {rematchOpen && <RematchDialog game={g} onClose={() => setRematchOpen(false)} />}
        </span>
    );
}

/** 一键重开弹窗：选择「同设置+同轮抽池+同先后手」还是「同设置+同先后手+同 BP 搭配」 */
function RematchDialog({ game: g, onClose }: { game: MyGame; onClose: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [busyMode, setBusyMode] = useState<RematchMode | null>(null);
    const [error, setError] = useState<string | null>(null);
    const bpReady = g.seats.every((s) => g.outcome.factions[s.seat] !== null);

    useEffect(() => {
        const d = dialogRef.current;
        if (d && !d.open) d.showModal();
    }, []);

    const go = async (mode: RematchMode) => {
        if (busyMode !== null) return;
        setBusyMode(mode);
        setError(null);
        const res = await rematchGame(g.code, mode);
        if (!res.ok) {
            setBusyMode(null);
            setError(res.message);
            return;
        }
        dialogRef.current?.close();
        onClose();
        await continueGame(res.data.code);
    };

    const isSets = g.options.setupMode.kind === "sets";
    return (
        <dialog
            ref={dialogRef}
            className="site-dialog rematch-dialog"
            aria-labelledby={`rematch-title-${g.code}`}
            onClose={onClose}
            onClick={(e) => { if (e.target === e.currentTarget && busyMode === null) e.currentTarget.close(); }}
        >
            <span className="ui-kicker">一键重开 · 房间 {g.code}</span>
            <h2 id={`rematch-title-${g.code}`}>选择重新开始的方式</h2>
            <p className="muted leave-dialog-desc">
                保留原对局的全部玩家座位（含 AI）、开局设置与先后手顺序，新建一局并立刻进入房间。
            </p>
            {error && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
            <div className="rematch-options">
                <button
                    type="button"
                    className="rematch-card"
                    disabled={busyMode !== null}
                    onClick={() => void go("samePool")}
                >
                    <strong>{busyMode === "samePool" ? "正在开局…" : `相同开局设置 · 相同${isSets ? "开局组合" : "轮抽池"} · 相同先后手`}</strong>
                    <small>版图板块、{isSets ? "7 组开局组合" : "轮抽池"}与先后手和原局完全一致，大家重新{isSets ? "选组合" : "轮抽"}开打。</small>
                </button>
                <button
                    type="button"
                    className="rematch-card"
                    disabled={busyMode !== null || !bpReady}
                    onClick={() => void go("sameBp")}
                >
                    <strong>{busyMode === "sameBp" ? "正在开局…" : "相同开局设置 · 相同先后手 · 相同 BP 搭配"}</strong>
                    <small>
                        {bpReady
                            ? "直接沿用原局各玩家的派系、颜色、宫殿、回合奖励与船厂技能搭配，从放置初始工坊开始。"
                            : "原对局尚未完成轮抽 / 选组合，无法沿用相同 BP 搭配。"}
                    </small>
                </button>
            </div>
            <div className="leave-dialog-actions">
                <button type="button" className="ui-btn ui-btn-quiet" disabled={busyMode !== null} onClick={() => dialogRef.current?.close()}>
                    取消
                </button>
            </div>
        </dialog>
    );
}

/** 我的战绩（M8-3）：只算我坐过的局；可以不算和电脑打的 */
function MyRecord({ games }: { games: MyGame[] }) {
    const [humansOnly, setHumansOnly] = useState(false);
    const list = games.filter((g) => !humansOnly || g.humans > 1);
    const ended = list.filter((g) => g.outcome.status === "ended");
    const wins = ended.filter((g) => winners(g).includes(g.mySeat)).length;
    const scores = ended.map((g) => g.outcome.scores[g.mySeat]).filter((v): v is number => v !== null);
    const factions = new Map<string, number>();
    for (const g of list) {
        const f = g.outcome.factions[g.mySeat];
        if (f) factions.set(f, (factions.get(f) ?? 0) + 1);
    }
    const top = [...factions].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return (
        <section className="ui-panel ui-pad games-record">
            <h2 className="panel-heading">我的战绩</h2>
            <dl>
                <div><dt>打了</dt><dd className="num">{list.length} 局</dd></div>
                <div><dt>打完</dt><dd className="num">{ended.length} 局</dd></div>
                <div><dt>赢了</dt><dd className="num">{wins} 局{ended.length > 0 && <small>（{Math.round((wins / ended.length) * 100)}%）</small>}</dd></div>
                <div><dt>打完的平均分</dt><dd className="num">{scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : "—"}</dd></div>
                <div><dt>常用派系</dt><dd>{top.length > 0 ? top.map(([f, n]) => `${factionName(f as never)} ${n}`).join("、") : "—"}</dd></div>
            </dl>
            <label className="games-record-filter muted"><input type="checkbox" checked={humansOnly} onChange={(e) => setHumansOnly(e.target.checked)} /> 不算和电脑打的（只算有两个以上真人的局）</label>
        </section>
    );
}

/** 我的对局页顶部的「一键弃局纯 AI 对局」按钮与确认弹窗 */
function BulkAbandonSoloAiButton({ count, onChanged }: { count: number; onChanged: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const run = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const res = await abandonSoloAiGames();
        setBusy(false);
        if (!res.ok) {
            setError(res.message);
            return;
        }
        dialogRef.current?.close();
        onChanged();
    };

    return (
        <>
            <button type="button" className="ui-btn" onClick={() => { setError(null); dialogRef.current?.showModal(); }}>
                一键弃局纯 AI 对局（{count}）
            </button>
            <dialog
                ref={dialogRef}
                className="site-dialog leave-dialog solo-ai-dialog"
                aria-labelledby="games-solo-ai-title"
                onClick={(e) => { if (e.target === e.currentTarget && !busy) e.currentTarget.close(); }}
            >
                <span className="ui-kicker">批量弃局</span>
                <h2 id="games-solo-ai-title">一键弃局所有未结束的纯 AI 对局？</h2>
                <p className="muted leave-dialog-desc">
                    将把你名下 <strong className="solo-ai-count">{count}</strong> 局尚未结束且其余玩家均为 AI 电脑的房间全部标为主动弃局（仍可查看回放；多人对局不受影响）。
                </p>
                {error && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
                <div className="leave-dialog-actions">
                    <button type="button" className="ui-btn ui-btn-quiet" disabled={busy} onClick={() => dialogRef.current?.close()}>
                        取消
                    </button>
                    <button type="button" className="ui-btn ui-btn-primary solo-ai-confirm" disabled={busy} autoFocus onClick={() => void run()}>
                        {busy ? "正在弃局…" : `确认一键弃局（${count} 局）`}
                    </button>
                </div>
            </dialog>
        </>
    );
}

function Progress({ game: g }: { game: AdminGameSummary }) {
    const o = g.outcome;
    if (o.status === "ended") return <span className="games-status is-ended">打完了</span>;
    if (g.abandonedAt !== null) {
        return (
            <span className="games-status is-abandoned" title={new Date(g.abandonedAt).toLocaleString()}>
                已弃局（{abandonReasonLabel(g.abandonReason)}）
            </span>
        );
    }
    if (o.status === "broken") {
        return (
            <span className="games-status is-broken" title={`现在的引擎重放到第 ${o.brokenAt} 步不认了：${o.error}`}>
                规则改过 · 只能回放到第 {(o.brokenAt ?? 1) - 1} 步
            </span>
        );
    }
    return <span className="games-status">{o.round === 0 ? "开局设置" : `第 ${o.round} 轮 · ${PHASE_NAME[o.phase]}`}</span>;
}
