import "./games.css";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { href } from "../../app/router.ts";
import { useAccount } from "../../app/account.ts";
import { assetUrl, useMissingAssets } from "../../aoi/assets.ts";
import { DIY_SET_NAME } from "../../aoi/describe.ts";
import { loadCustomFactions, useCustomFactions } from "../../aoi/customFactions.ts";
import type { FactionId } from "@aoi/engine/aoi";
import { StatTile, fmt } from "./charts.tsx";
import { GAME_RULE_SWITCHES, type RuleSwitchKey } from "./data.ts";
import { AdminOpsStatsView } from "./AdminOpsStats.tsx";
import { FirstColWithPreview, HoverZone, type HoverDetailData } from "./HoverPreview.tsx";
import {
    DEFAULT_PUBLIC_FILTERS, buildSampleSet, computeFactionStats, computeOfficialVersionMatrix, computeOtherComponentStats,
    computeOverview, computePalaceStats, computeSwitchEnvironments, factionBoardArtOf, factionFocusOf,
    factionLinesForVersion, loadPublicStats, resetPublicFilters,
    updatePublicFilters, usePublicStatsFilters, usePublicStatsStore,
    type ComponentStatRow, type FactionStatRow, type OfficialFactionMatrixRow, type OfficialMatrixCell,
    type OtherComponentKind, type PalaceStatRow, type PalaceViewGroup, type PublicStatsFilters,
    type ScoreBreakdownAvg, type SeatScope, type SwitchEnvironmentRow, type SwitchFilterState, type TimeRange,
} from "./publicStats.ts";

type MainTab = "palace" | "faction" | "switches" | "other" | "ops";
type FactionSubView = "community" | "matrix" | "all";
type SortDir = "desc" | "asc";

const SCOPE_OPTIONS: [SeatScope, string, string][] = [
    ["human", "仅真人", "统计全部完结局里的真人玩家座位（排除电脑低分干扰，同时保留单人打 AI 的测试样本）"],
    ["pvp", "仅多人局", "仅统计至少有 2 名真人的联机对抗局中的真人座位"],
    ["humanAi", "真人+AI", "统计真人与正规 AI（AI / AI+ / fast-v14 / NN-Base / NN-Exp）座位，排除早期随机电脑及无视资源/轨道电脑"],
    ["all", "全部座位", "包含所有真人与全部电脑座位"],
];

const RANGE_OPTIONS: [TimeRange, string][] = [
    ["all", "全部时间"],
    ["90", "近 90 天"],
    ["30", "近 30 天"],
];

const MIN_PLAYS_OPTIONS: [PublicStatsFilters["minPlays"], string][] = [
    [0, "不限"],
    [3, "≥3 场"],
    [5, "≥5 场"],
    [10, "≥10 场"],
];

const BREAKDOWN_PARTS: { key: keyof ScoreBreakdownAvg; label: string; color: string }[] = [
    { key: "game", label: "局内得分", color: "#338ced" },
    { key: "area", label: "最大区域", color: "#e76624" },
    { key: "secondArea", label: "第2终局", color: "#a855f7" },
    { key: "science", label: "学科排名", color: "#00a888" },
    { key: "resources", label: "剩余资源", color: "#eab308" },
];

const fmt1 = (n: number | null | undefined, digits = 1): string =>
    n === null || n === undefined || Number.isNaN(n) ? "—" : n.toFixed(digits);

const fmtPct = (rate: number | null | undefined): string =>
    rate === null || rate === undefined || Number.isNaN(rate) ? "—" : `${Math.round(rate * 100)}%`;

const fmtDelta = (d: number | null | undefined): string => {
    if (d === null || d === undefined || Number.isNaN(d)) return "—";
    const r = Math.round(d * 10) / 10;
    return r > 0 ? `+${r.toFixed(1)}` : r.toFixed(1);
};

function deltaClass(d: number | null | undefined): string {
    if (d === null || d === undefined || Math.abs(d) < 1.5) return "pstats-delta";
    return d > 0 ? "pstats-delta is-pos" : "pstats-delta is-neg";
}

function durationText(min: number | null): string {
    if (min === null) return "—";
    const m = Math.round(min);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

function BreakdownBar({ bd, extraHint }: { bd: ScoreBreakdownAvg | null; extraHint?: string }) {
    if (bd === null) return <span className="muted">—</span>;
    const posParts = BREAKDOWN_PARTS
        .map((p) => ({ ...p, val: Math.max(0, bd[p.key]) }))
        .filter((p) => p.val > 0.05);
    const sum = posParts.reduce((s, p) => s + p.val, 0);
    if (sum <= 0) return <span className="muted">—</span>;

    const tipLines = [
        ...BREAKDOWN_PARTS
            .filter((p) => Math.abs(bd[p.key]) >= 0.05 || p.key === "game" || p.key === "area" || p.key === "science")
            .map((p) => `${p.label}：${bd[p.key].toFixed(1)} 分（${Math.round((Math.max(0, bd[p.key]) / sum) * 100)}%）`),
        ...(bd.chrono < -0.05 ? [`时间旅行扣分：${bd.chrono.toFixed(1)} 分`] : []),
        ...(extraHint ? [extraHint] : []),
    ].join("\n");

    return (
        <div className="pstats-bd" title={tipLines}>
            <div className="pstats-bd-bar" aria-hidden>
                {posParts.map((p) => (
                    <i key={p.key} style={{ width: `${(p.val / sum) * 100}%`, background: p.color }} />
                ))}
            </div>
            <span className="pstats-bd-nums num">
                {Math.round(bd.game)}+{Math.round(bd.area + bd.secondArea)}+{Math.round(bd.science)}+{Math.round(bd.resources)}
            </span>
        </div>
    );
}

function SortTh({
    label, col, sortCol, sortDir, onSort, align = "right", title,
}: {
    label: string;
    col: string;
    sortCol: string;
    sortDir: SortDir;
    onSort: (col: string) => void;
    align?: "left" | "right";
    title?: string;
}) {
    const active = sortCol === col;
    return (
        <th className={align === "right" ? "num" : undefined} title={title}>
            <button
                type="button"
                className={active ? "pstats-sort is-on" : "pstats-sort"}
                onClick={() => onSort(col)}
            >
                {label}
                <span aria-hidden>{active ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</span>
            </button>
        </th>
    );
}

function useSortState<T extends string>(initialCol: T, initialDir: SortDir = "desc") {
    const [col, setCol] = useState<T>(initialCol);
    const [dir, setDir] = useState<SortDir>(initialDir);
    const toggle = (next: string) => {
        if (next === col) setDir((d) => (d === "desc" ? "asc" : "desc"));
        else {
            setCol(next as T);
            setDir(next === "draftStep" ? "asc" : "desc");
        }
    };
    return { col, dir, toggle };
}

function cmpNullable(a: number | null | undefined, b: number | null | undefined, dir: SortDir): number {
    const av = a === null || a === undefined || Number.isNaN(a) ? null : a;
    const bv = b === null || b === undefined || Number.isNaN(b) ? null : b;
    if (av === null && bv === null) return 0;
    if (av === null) return 1; // 空值永远沉底
    if (bv === null) return -1;
    return dir === "desc" ? bv - av : av - bv;
}

export function StatsPage() {
    const account = useAccount((s) => s.account);
    const isAdmin = account?.admin === true;
    const [tab, setTab] = useState<MainTab>("palace");

    const res = usePublicStatsStore((s) => s.res);
    const loading = usePublicStatsStore((s) => s.loading);
    const filters = usePublicStatsFilters((s) => s.filters);
    // 自制派系的派系板现画完成或切换占位图时触发重绘
    useMissingAssets((s) => s.swapped);

    // 初次进入及登录/切换账户时拉取（登录后接口会附带完整自制派系图信息）
    useEffect(() => { void loadPublicStats(true); }, [account?.id]);
    const customLoaded = useCustomFactions((s) => s.loaded);
    useEffect(() => { if (account !== null && !customLoaded) void loadCustomFactions(); }, [account, customLoaded]);

    // 退出管理员账户时若停在运营子页，自动切回公开统计页
    useEffect(() => { if (!isAdmin && tab === "ops") setTab("palace"); }, [isAdmin, tab]);

    const data = res?.ok ? res.data : null;
    const sample = useMemo(
        () => buildSampleSet(data?.games ?? [], filters),
        [data?.games, filters],
    );
    const overview = useMemo(() => computeOverview(sample), [sample]);

    const tabs: { id: MainTab; label: string; badge?: string }[] = [
        { id: "palace", label: "宫殿板块" },
        { id: "faction", label: "派系数据" },
        { id: "switches", label: "各开关环境" },
        { id: "other", label: "其他配件" },
        ...(isAdmin ? [{ id: "ops" as const, label: "运营统计", badge: "管理员" }] : []),
    ];

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <span className="ui-kicker">仅统计已完结对局</span>
                    <h1>数据统计</h1>
                    <p className="muted">
                        各规则开关下的 DIY 宫殿、民间派系与全配件终局分数表现。
                        {data && <>当前共收录 <b className="num">{fmt(data.games.length)}</b> 局打完的对局。</>}
                    </p>
                </div>
                <div className="games-head-actions">
                    {account && <a className="ui-btn ui-btn-quiet" href={href({ name: "games" })}>我的对局</a>}
                    {tab !== "ops" && (
                        <button type="button" className="ui-btn" onClick={() => void loadPublicStats(true)} disabled={loading}>
                            {loading ? "正在读…" : "刷新数据"}
                        </button>
                    )}
                </div>
            </header>

            <nav className="pstats-tabs" role="tablist" aria-label="统计维度切换">
                {tabs.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.id}
                        className={tab === t.id ? "pstats-tab is-on" : "pstats-tab"}
                        onClick={() => setTab(t.id)}
                    >
                        <span>{t.label}</span>
                        {t.badge && <small className="pstats-tab-badge">{t.badge}</small>}
                    </button>
                ))}
            </nav>

            {tab === "ops" && isAdmin ? (
                <AdminOpsStatsView />
            ) : (
                <>
                    {res && !res.ok && <p className="ui-notice ui-notice-error" role="alert">{res.message}</p>}

                    <PublicFilterBar filters={filters} />

                    {res === null ? (
                        <p className="muted stats-loading">正在载入已完结对局统计数据…</p>
                    ) : (
                        <div className={loading ? "stats is-loading" : "stats"}>
                            <OverviewBar overview={overview} scope={filters.scope} />

                            {tab === "palace" && <PalaceSection sample={sample} minPlays={filters.minPlays} />}
                            {tab === "faction" && (
                                <FactionSection
                                    sample={sample}
                                    chains={data?.factions ?? []}
                                    minPlays={filters.minPlays}
                                />
                            )}
                            {tab === "switches" && <SwitchesSection sample={sample} scope={filters.scope} />}
                            {tab === "other" && <OtherComponentsSection sample={sample} minPlays={filters.minPlays} />}
                        </div>
                    )}
                </>
            )}
        </Shell>
    );
}

// ---------- 全局筛选栏 ----------

function countChangedFilters(f: PublicStatsFilters): number {
    const keys: (keyof PublicStatsFilters)[] = ["scope", "range", "players", "map", "mode", "vanillaOnly", "minPlays"];
    const base = keys.filter((k) => f[k] !== DEFAULT_PUBLIC_FILTERS[k]).length;
    return base + Object.keys(f.switches).length;
}

function toggleRuleChip(f: PublicStatsFilters, key: RuleSwitchKey) {
    const cur = f.switches[key];
    const next: SwitchFilterState | undefined = cur === undefined ? "on" : cur === "on" ? "off" : undefined;
    const switches = { ...f.switches };
    if (next === undefined) delete switches[key];
    else switches[key] = next;
    updatePublicFilters({ switches, ...(next === "on" ? { vanillaOnly: false } : {}) });
}

function PublicFilterBar({ filters: f }: { filters: PublicStatsFilters }) {
    const [mobileOpen, setMobileOpen] = useState(false);
    const changed = countChangedFilters(f);

    const applyPreset = (preset: "all" | "vanilla" | RuleSwitchKey) => {
        if (preset === "all") updatePublicFilters({ vanillaOnly: false, switches: {} });
        else if (preset === "vanilla") updatePublicFilters({ vanillaOnly: true, switches: {} });
        else updatePublicFilters({ vanillaOnly: false, switches: { [preset]: "on" } });
    };

    const singleSwitchKeys = Object.entries(f.switches);
    const activePreset = f.vanillaOnly
        ? "vanilla"
        : singleSwitchKeys.length === 0 ? "all"
        : singleSwitchKeys.length === 1 && singleSwitchKeys[0][1] === "on" ? singleSwitchKeys[0][0]
        : null;

    return (
        <section className={mobileOpen ? "ui-panel ui-pad games-filters pstats-filters is-open" : "ui-panel ui-pad games-filters pstats-filters"}>
            <div className="field pstats-scope-field">
                <span>统计口径</span>
                <div className="ui-seg games-seg" role="radiogroup" aria-label="座位统计口径">
                    {SCOPE_OPTIONS.map(([val, label, hint]) => (
                        <button
                            key={val}
                            type="button"
                            role="radio"
                            aria-checked={f.scope === val}
                            className={f.scope === val ? "on" : undefined}
                            title={hint}
                            onClick={() => updatePublicFilters({ scope: val })}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <button
                type="button"
                className="ui-btn ui-btn-quiet games-filter-toggle"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(!mobileOpen)}
            >
                {mobileOpen ? "收起筛选" : changed > 0 ? `筛选（${changed}）` : "开关筛选"}
            </button>

            <div className="games-filters-more">
                <div className="field">
                    <span>人数</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="人数">
                        {([[0, "不限"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]] as const).map(([v, text]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={f.players === v}
                                className={f.players === v ? "on" : undefined}
                                onClick={() => updatePublicFilters({ players: v })}
                            >
                                {text}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="field">
                    <span>地图</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="地图">
                        {([["all", "不限"], ["aoi-base", "基础"], ["aoi-small", "小图"]] as const).map(([v, text]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={f.map === v}
                                className={f.map === v ? "on" : undefined}
                                onClick={() => updatePublicFilters({ map: v })}
                            >
                                {text}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="field">
                    <span>开局方式</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="开局方式">
                        {([["all", "不限"], ["draft", "轮抽"], ["draftAll", "全摆"], ["sets", "固定"]] as const).map(([v, text]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={f.mode === v}
                                className={f.mode === v ? "on" : undefined}
                                onClick={() => updatePublicFilters({ mode: v })}
                            >
                                {text}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="field">
                    <span>时间</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="时间范围">
                        {RANGE_OPTIONS.map(([v, text]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={f.range === v}
                                className={f.range === v ? "on" : undefined}
                                onClick={() => updatePublicFilters({ range: v })}
                            >
                                {text}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="field">
                    <span>最低场次</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="最低登场场次门槛">
                        {MIN_PLAYS_OPTIONS.map(([v, text]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={f.minPlays === v}
                                className={f.minPlays === v ? "on" : undefined}
                                onClick={() => updatePublicFilters({ minPlays: v })}
                            >
                                {text}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="field games-switches-field">
                    <span>
                        开局规则开关{" "}
                        <small className="games-switches-hint">（点 1 下 ✓ 只看开启 · 点 2 下 ✕ 只看未开 · 可任意组合叠加）</small>
                    </span>
                    <div className="games-switch-chips" role="group" aria-label="开局规则开关筛选">
                        <button
                            type="button"
                            className={activePreset === "all" ? "games-switch-chip is-on" : "games-switch-chip"}
                            onClick={() => applyPreset("all")}
                        >
                            全部开关
                        </button>
                        <button
                            type="button"
                            className={f.vanillaOnly ? "games-switch-chip is-on is-vanilla" : "games-switch-chip is-vanilla"}
                            aria-pressed={f.vanillaOnly}
                            title="只看未开启任何扩展、DIY 变体、民间派系或 DIY 宫殿的官方基础对局"
                            onClick={() => updatePublicFilters(f.vanillaOnly ? { vanillaOnly: false } : { vanillaOnly: true, switches: {} })}
                        >
                            {f.vanillaOnly ? "✓ 纯官方基础" : "纯官方基础"}
                        </button>
                        {GAME_RULE_SWITCHES.map((sw) => {
                            const state = f.switches[sw.key];
                            const cls = [
                                "games-switch-chip",
                                sw.group === "ext" ? "is-ext" : "is-diy",
                                state === "on" ? "is-on" : state === "off" ? "is-off" : "",
                            ].filter(Boolean).join(" ");
                            const title = state === "on"
                                ? `${sw.full}：当前只看开启局（再点筛未开启）`
                                : state === "off"
                                    ? `${sw.full}：当前只看未开启局（再点恢复不限）`
                                    : `${sw.full}：不限（点一下只看开启）`;
                            return (
                                <button
                                    key={sw.key}
                                    type="button"
                                    className={cls}
                                    title={title}
                                    onClick={() => toggleRuleChip(f, sw.key)}
                                >
                                    {state === "on" ? `✓ ${sw.label}` : state === "off" ? `✕ ${sw.label}` : sw.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <button
                    type="button"
                    className="ui-btn ui-btn-quiet games-reset"
                    disabled={changed === 0}
                    onClick={resetPublicFilters}
                >
                    重置筛选
                </button>
            </div>
        </section>
    );
}

// ---------- 顶部环境基准水位条 ----------

function OverviewBar({ overview: o, scope }: { overview: ReturnType<typeof computeOverview>; scope: SeatScope }) {
    const scopeText = SCOPE_OPTIONS.find((s) => s[0] === scope)?.[1] ?? "";
    const iqrNote = o.medianScore !== null && o.p25Score !== null && o.p75Score !== null
        ? `中位 ${Math.round(o.medianScore)} · 四分位 ${Math.round(o.p25Score)}~${Math.round(o.p75Score)}`
        : "无匹配样本";
    const orderSummary = o.orders.length > 0
        ? o.orders.map((x) => `${x.order}号 ${Math.round(x.mean)}`).join(" / ")
        : "—";
    const orderSub = o.orders.length > 0
        ? o.orders.map((x) => `${x.order}号(${fmtDelta(x.delta)})`).join(" · ")
        : undefined;

    return (
        <div className="stat-tiles pstats-kpis">
            <StatTile
                label="完结对局样本"
                value={`${fmt(o.gameCount)} 局`}
                note={`${scopeText}共 ${fmt(o.seatCount)} 个座位`}
            />
            <StatTile
                label="当前环境基准均分"
                value={o.meanScore !== null ? fmt1(o.meanScore) : "—"}
                note={iqrNote}
            />
            <StatTile
                label="夺冠平均分"
                value={o.winnerMeanScore !== null ? fmt1(o.winnerMeanScore) : "—"}
                note={o.top2GapMean !== null ? `冠亚军平均分差 ${fmt1(o.top2GapMean)} 分` : undefined}
            />
            <div className="stat-tile pstats-kpi-wide">
                <span className="stat-label">当前环境终局分构成均值</span>
                <BreakdownBar bd={o.breakdown} />
                <span className="stat-note">蓝:局内 · 橙:区域 · 紫:第2终局 · 绿:学科 · 黄:资源</span>
            </div>
            <div className="stat-tile pstats-kpi-wide">
                <span className="stat-label">第 1 轮起始顺位均分</span>
                <b className="stat-value pstats-order-val num">{orderSummary}</b>
                {orderSub && <span className="stat-note num">{orderSub}</span>}
            </div>
        </div>
    );
}

// ---------- Tab 1：宫殿板块 ----------

type PalaceSortCol =
    | "id" | "offered" | "pickRate" | "picks" | "draftStep"
    | "buildRate" | "mean" | "builtMean" | "delta" | "directVp" | "max" | "winRate";

function PalaceSection({
    sample, minPlays,
}: {
    sample: ReturnType<typeof buildSampleSet>;
    minPlays: PublicStatsFilters["minPlays"];
}) {
    const [group, setGroup] = useState<PalaceViewGroup>("diy");
    const [splitDiyOfficial, setSplitDiyOfficial] = useState(true);
    const { col, dir, toggle } = useSortState<PalaceSortCol>("picks", "desc");

    const rawRows = useMemo(
        () => computePalaceStats(sample, group, splitDiyOfficial),
        [sample, group, splitDiyOfficial],
    );

    const rows = useMemo(() => {
        const filtered = rawRows.filter((r) => r.picks >= minPlays);
        const valOf = (r: PalaceStatRow): number | null => {
            switch (col) {
                case "id": return -r.id;
                case "offered": return r.offered;
                case "pickRate": return r.tablePickRate;
                case "picks": return r.picks;
                case "draftStep": return r.avgDraftStep;
                case "buildRate": return r.buildRate;
                case "mean": return r.meanScore;
                case "builtMean": return r.builtMeanScore;
                case "delta": return r.builtDelta ?? r.delta;
                case "directVp": return r.builtDirectVpMean ?? r.directVpMean;
                case "max": return r.maxScore;
                case "winRate": return r.winRate;
            }
        };
        return [...filtered].sort((a, b) => cmpNullable(valOf(a), valOf(b), dir) || a.id - b.id);
    }, [rawRows, minPlays, col, dir]);

    const maxScoreBar = Math.max(1, ...rows.map((r) => r.builtMeanScore ?? r.meanScore ?? 0));

    return (
        <section className="ui-panel chart-card">
            <header className="chart-head pstats-sec-head">
                <div>
                    <h2>宫殿板块分数与落地表现</h2>
                    <p className="muted">
                        轮抽局玩家开局即选定宫殿板块，但局内未必升级宫殿；<b>「建出局均分」</b>与<b>「建出 Δ基准」</b>仅统计终局前真正建出宫殿使其生效的对局，更能反映宫殿真实强度。
                    </p>
                </div>
                <div className="pstats-sub-controls">
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="宫殿范围">
                        {([
                            ["diy", "DIY 宫殿 (21块)"],
                            ["official", "官方与 DIY 改版"],
                            ["all", "全部宫殿"],
                        ] as const).map(([v, label]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={group === v}
                                className={group === v ? "on" : undefined}
                                onClick={() => setGroup(v)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {group !== "diy" && (
                        <label className="pstats-check muted">
                            <input
                                type="checkbox"
                                checked={splitDiyOfficial}
                                onChange={(e) => setSplitDiyOfficial(e.target.checked)}
                            />
                            区分基础宫殿的官方版 / DIY 改版
                        </label>
                    )}
                </div>
            </header>

            {rows.length === 0 ? (
                <p className="muted stats-empty">当前筛选条件下没有满足场次门槛的宫殿记录。</p>
            ) : (
                <div className="chart-table-scroll stats-card-table">
                    <table className="stats-table pstats-table">
                        <thead>
                            <tr>
                                <SortTh label="宫殿板块" col="id" sortCol={col} sortDir={dir} onSort={toggle} align="left" />
                                <SortTh label="入池" col="offered" sortCol={col} sortDir={dir} onSort={toggle} title="该宫殿出现在本局可选池的完结局数" />
                                <SortTh label="全桌选用率" col="pickRate" sortCol={col} sortDir={dir} onSort={toggle} title="被桌内任意座位选走的次数 ÷ 入池局数（识别无人问津或必抢宫殿）" />
                                <SortTh label="样本选用" col="picks" sortCol={col} sortDir={dir} onSort={toggle} title="当前统计口径（如仅真人）选用该宫殿的场次" />
                                <SortTh label="轮抽抓位" col="draftStep" sortCol={col} sortDir={dir} onSort={toggle} title="轮抽局中平均在全局第几手被拿走（越小代表越早被抢）" />
                                <SortTh label="建出率" col="buildRate" sortCol={col} sortDir={dir} onSort={toggle} title="终局前实际升级建出宫殿的场次 ÷ 样本选用场次" />
                                <SortTh label="选用均分(中位)" col="mean" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="建出局均分" col="builtMean" sortCol={col} sortDir={dir} onSort={toggle} title="仅统计实际建出宫殿的对局终局均分" />
                                <SortTh label="Δ基准" col="delta" sortCol={col} sortDir={dir} onSort={toggle} title="建出局（无建出时取选用局）较同环境基准均分的净分差" />
                                <SortTh label="宫殿直接分" col="directVp" sortCol={col} sortDir={dir} onSort={toggle} title="由建宫殿即时分、宫殿行动、宫殿 pass、飞行/学科级数直接产出的场均 VP" />
                                <SortTh label="区间 / 最高" col="max" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="胜率" col="winRate" sortCol={col} sortDir={dir} onSort={toggle} />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => {
                                const lowSample = r.picks > 0 && r.picks < 5;
                                const zeroSample = r.picks === 0;
                                const mainDelta = r.builtDelta ?? r.delta;
                                const barVal = r.builtMeanScore ?? r.meanScore ?? 0;
                                const directVal = r.builtDirectVpMean ?? r.directVpMean;
                                const hoverDetail: HoverDetailData = {
                                    title: r.name,
                                    img: r.img,
                                    shape: "tile",
                                    fallbackText: `#${r.id}`,
                                    tags: [{
                                        text: r.versionTag,
                                        tone: r.isDiyCommunity || r.isDiyModifiedTile ? "diy" : r.versionTag === "官方扩展" ? "ext" : "neutral",
                                    }],
                                    lines: r.detailLines,
                                };
                                return (
                                    <tr key={r.key} className={zeroSample ? "pstats-row-zero" : lowSample ? "pstats-row-low" : undefined}>
                                        <td>
                                            <FirstColWithPreview detail={hoverDetail}>
                                                <div className="pstats-item-cell">
                                                    <div className="pstats-item-title">
                                                        <b>{r.name}</b>
                                                        <span className={r.isDiyCommunity || r.isDiyModifiedTile ? "ui-tag is-diy" : "ui-tag"}>
                                                            {r.versionTag}
                                                        </span>
                                                    </div>
                                                    <small className="pstats-item-desc">{r.effectText}</small>
                                                </div>
                                            </FirstColWithPreview>
                                        </td>
                                        <td className="num">{r.offered}</td>
                                        <td className="num" title={`入池 ${r.offered} 局，全桌共选走 ${r.tablePicks} 次`}>
                                            {fmtPct(r.tablePickRate)}
                                        </td>
                                        <td className="num">
                                            <b>{r.picks}</b>
                                            {lowSample && <small className="pstats-low-tag">少</small>}
                                        </td>
                                        <td className="num">{fmt1(r.avgDraftStep)}</td>
                                        <td className="num" title={`建出 ${r.builtCount} / ${r.picks} 局`}>
                                            {r.picks > 0 ? `${fmtPct(r.buildRate)} (${r.builtCount})` : "—"}
                                        </td>
                                        <td className="num">
                                            {r.meanScore !== null ? (
                                                <>{fmt1(r.meanScore)} <small className="muted">({Math.round(r.medianScore ?? 0)})</small></>
                                            ) : "—"}
                                        </td>
                                        <td className="stats-bar-cell">
                                            {barVal > 0 ? (
                                                <>
                                                    <span className="bar-track"><i style={{ width: `${(barVal / maxScoreBar) * 100}%` }} /></span>
                                                    <b className="num">{fmt1(r.builtMeanScore ?? r.meanScore)}</b>
                                                </>
                                            ) : <span className="muted num">—</span>}
                                        </td>
                                        <td className={`num ${deltaClass(mainDelta)}`}>{fmtDelta(mainDelta)}</td>
                                        <td className="num">{directVal !== null ? fmt1(directVal) : "—"}</td>
                                        <td className="num nowrap">
                                            {r.minScore !== null && r.maxScore !== null ? (
                                                <>
                                                    <small className="muted">{r.minScore}~</small>
                                                    {r.bestCode ? (
                                                        <a className="games-code" href={href({ name: "replay", code: r.bestCode })} title={`点击查看最高分回放 ${r.bestCode}`}>
                                                            {r.maxScore}
                                                        </a>
                                                    ) : (
                                                        <b>{r.maxScore}</b>
                                                    )}
                                                </>
                                            ) : "—"}
                                        </td>
                                        <td className="num" title={r.picks > 0 ? `赢 ${r.wins} / ${r.picks} 局` : undefined}>
                                            {fmtPct(r.winRate)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

// ---------- Tab 2：派系数据 ----------

type FactionSortCol = "plays" | "offered" | "pickRate" | "draftStep" | "mean" | "delta" | "stdDev" | "max" | "directVp" | "winRate";

function FactionSection({
    sample, chains, minPlays,
}: {
    sample: ReturnType<typeof buildSampleSet>;
    chains: readonly import("./api.ts").PublicFactionChainItem[];
    minPlays: PublicStatsFilters["minPlays"];
}) {
    const [view, setView] = useState<FactionSubView>("community");
    const [adoptedOnly, setAdoptedOnly] = useState(true);
    const [mergeVersions, setMergeVersions] = useState(true);
    const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
    const { col, dir, toggle } = useSortState<FactionSortCol>("plays", "desc");

    const rawRows = useMemo(
        () => view === "matrix" ? [] : computeFactionStats(sample, chains, {
            mode: view === "community" ? "community" : "all",
            adoptedOnly,
            mergeCommunityVersions: mergeVersions,
        }),
        [sample, chains, view, adoptedOnly, mergeVersions],
    );

    const rows = useMemo(() => {
        const filtered = rawRows.filter((r) => r.plays >= Math.max(1, minPlays));
        const valOf = (r: FactionStatRow): number | null => {
            switch (col) {
                case "plays": return r.plays;
                case "offered": return r.offered;
                case "pickRate": return r.tablePickRate;
                case "draftStep": return r.avgDraftStep;
                case "mean": return r.meanScore;
                case "delta": return r.delta;
                case "stdDev": return r.stdDev;
                case "max": return r.maxScore;
                case "directVp": return r.directFactionVp;
                case "winRate": return r.winRate;
            }
        };
        return [...filtered].sort((a, b) => cmpNullable(valOf(a), valOf(b), dir) || b.plays - a.plays);
    }, [rawRows, minPlays, col, dir]);

    const matrixRows = useMemo(
        () => view === "matrix" ? computeOfficialVersionMatrix(sample) : [],
        [sample, view],
    );

    const maxAvg = Math.max(1, ...rows.map((r) => r.meanScore ?? 0));
    const toggleExpand = (k: string) => setExpandedKeys((cur) => ({ ...cur, [k]: !cur[k] }));

    return (
        <section className="ui-panel chart-card">
            <header className="chart-head pstats-sec-head">
                <div>
                    <h2>派系分数与跨版本对比</h2>
                    <p className="muted">
                        按每个座位当局<b>实际生效的派系版本</b>统计；民间派系支持合并历代修改版本并展开对比每次改版前后的分数变化，点最高分可直接打开该局回放。
                    </p>
                </div>
                <div className="pstats-sub-controls">
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="派系视图">
                        {([
                            ["community", "民间派系"],
                            ["matrix", `官方 vs ${DIY_SET_NAME.luorui} vs ${DIY_SET_NAME.pyc}`],
                            ["all", "全派系总榜"],
                        ] as const).map(([v, label]) => (
                            <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={view === v}
                                className={view === v ? "on" : undefined}
                                onClick={() => setView(v)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {view !== "matrix" && (
                        <>
                            <label className="pstats-check muted">
                                <input
                                    type="checkbox"
                                    checked={!adoptedOnly}
                                    onChange={(e) => setAdoptedOnly(!e.target.checked)}
                                />
                                含未收录测试派系
                            </label>
                            <label className="pstats-check muted">
                                <input
                                    type="checkbox"
                                    checked={mergeVersions}
                                    onChange={(e) => setMergeVersions(e.target.checked)}
                                />
                                合并同名历代版本
                            </label>
                        </>
                    )}
                </div>
            </header>

            {view === "matrix" ? (
                <OfficialMatrixTable rows={matrixRows} minPlays={minPlays} />
            ) : rows.length === 0 ? (
                <p className="muted stats-empty">当前筛选条件下没有满足门槛的派系对局记录。</p>
            ) : (
                <div className="chart-table-scroll stats-card-table">
                    <table className="stats-table pstats-table">
                        <thead>
                            <tr>
                                <th>派系 · 版本</th>
                                <SortTh label="出场" col="plays" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="全桌选用率" col="pickRate" sortCol={col} sortDir={dir} onSort={toggle} title="全桌选走次数 ÷ 候选池出现局数" />
                                <SortTh label="轮抽抓位" col="draftStep" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="平均分(中位)" col="mean" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="Δ基准" col="delta" sortCol={col} sortDir={dir} onSort={toggle} title="较同环境同口径基准均分的净胜分" />
                                <SortTh label="波动 σ / 最高" col="max" sortCol={col} sortDir={dir} onSort={toggle} title="终局总分标准差与单局最高纪录" />
                                <th>终局分五维构成</th>
                                <SortTh label="派系直分" col="directVp" sortCol={col} sortDir={dir} onSort={toggle} title="派系专属能力/挖隧道/未来人利润板直接产出的 VP（不含登记扩展内记作其他来源的间接收益）" />
                                <SortTh label="胜率 / 顺位" col="winRate" sortCol={col} sortDir={dir} onSort={toggle} title="第一名率与归一化顺位得分（100% 为全拿第一，0% 为全垫底）" />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => {
                                const low = r.plays < 5;
                                const hasSubs = r.subVersions.length > 1;
                                const open = expandedKeys[r.key] === true;
                                const badgeCls = r.version === "community" || r.version === "pyc" || r.version === "luorui"
                                    ? "ui-tag is-diy"
                                    : "ui-tag";
                                const isDiyTone = r.version === "community" || r.version === "pyc" || r.version === "luorui";
                                const hoverDetail: HoverDetailData = {
                                    title: r.name,
                                    subtitle: r.author ? `派系作者：@${r.author}` : undefined,
                                    img: factionBoardArtOf(r.factionId, r.version, r.name),
                                    shape: "portrait",
                                    focus: factionFocusOf(r.factionId),
                                    tags: [
                                        { text: r.versionLabel, tone: isDiyTone ? "diy" : "neutral" },
                                        ...(!r.adopted ? [{ text: "未收录", tone: "warn" as const }] : []),
                                    ],
                                    lines: factionLinesForVersion(r.factionId, r.version),
                                };
                                return (
                                    <Fragment key={r.key}>
                                        <tr className={low ? "pstats-row-low" : undefined}>
                                            <td>
                                                <FirstColWithPreview detail={hoverDetail}>
                                                    <div className="pstats-faction-cell">
                                                        <b>{r.name}</b>
                                                        <span className={badgeCls}>{r.versionLabel}</span>
                                                        {!r.adopted && <span className="ui-tag pstats-unadopted">未收录</span>}
                                                        {r.author && <small className="muted">@{r.author}</small>}
                                                        {hasSubs && (
                                                            <button
                                                                type="button"
                                                                className="pstats-ver-btn"
                                                                aria-expanded={open}
                                                                onClick={() => toggleExpand(r.key)}
                                                            >
                                                                {open ? `▴ 收起 ${r.subVersions.length} 版` : `▾ ${r.subVersions.length} 版演变`}
                                                            </button>
                                                        )}
                                                    </div>
                                                </FirstColWithPreview>
                                            </td>
                                            <td className="num">
                                                <b>{r.plays}</b>
                                                {low && <small className="pstats-low-tag">少</small>}
                                            </td>
                                            <td className="num" title={`入池 ${r.offered} 局，全桌选 ${r.tablePicks} 次`}>
                                                {fmtPct(r.tablePickRate)} <small className="muted">({r.offered})</small>
                                            </td>
                                            <td className="num">{fmt1(r.avgDraftStep)}</td>
                                            <td className="stats-bar-cell">
                                                <span className="bar-track">
                                                    <i style={{ width: `${((r.meanScore ?? 0) / maxAvg) * 100}%` }} />
                                                </span>
                                                <span className="num nowrap">
                                                    <b>{fmt1(r.meanScore)}</b>{" "}
                                                    <small className="muted">({Math.round(r.medianScore ?? 0)})</small>
                                                </span>
                                            </td>
                                            <td className={`num ${deltaClass(r.delta)}`}>{fmtDelta(r.delta)}</td>
                                            <td className="num nowrap">
                                                <small className="muted">±{r.stdDev !== null ? Math.round(r.stdDev) : "—"} / </small>
                                                {r.bestCode && r.maxScore !== null ? (
                                                    <a className="games-code" href={href({ name: "replay", code: r.bestCode })} title={`查看最高分对局回放 ${r.bestCode}`}>
                                                        {r.maxScore}
                                                    </a>
                                                ) : (
                                                    <b>{r.maxScore ?? "—"}</b>
                                                )}
                                            </td>
                                            <td>
                                                <BreakdownBar
                                                    bd={r.breakdown}
                                                    extraHint={r.directFactionVp !== null ? `派系能力直接得分：${r.directFactionVp.toFixed(1)} 分` : undefined}
                                                />
                                            </td>
                                            <td className="num">{fmt1(r.directFactionVp)}</td>
                                            <td className="num nowrap">
                                                {fmtPct(r.winRate)}{" "}
                                                <small className="muted">({fmtPct(r.placementMean)})</small>
                                            </td>
                                        </tr>
                                        {hasSubs && open && r.subVersions.map((sv) => {
                                            const subId = sv.id as FactionId;
                                            const subDetail: HoverDetailData = {
                                                title: `${r.name} · ${sv.label}`,
                                                subtitle: sv.createdAt ? `保存日期：${sv.createdAt.slice(0, 10)}（${sv.id.slice(0, 10)}）` : sv.id,
                                                img: factionBoardArtOf(subId, "community", r.name),
                                                shape: "portrait",
                                                focus: factionFocusOf(subId),
                                                tags: [
                                                    { text: "民间", tone: "diy" },
                                                    ...(!sv.adopted ? [{ text: "未收录", tone: "warn" as const }] : []),
                                                ],
                                                lines: factionLinesForVersion(subId, "community"),
                                            };
                                            return (
                                                <tr key={`${r.key}:${sv.id}`} className="pstats-subver-row">
                                                    <td>
                                                        <FirstColWithPreview detail={subDetail} indent>
                                                            <div className="pstats-faction-cell">
                                                                <span>↳ {sv.label}</span>
                                                                {sv.createdAt && <small className="muted">{sv.createdAt.slice(0, 10)}</small>}
                                                                {!sv.adopted && <small className="pstats-unadopted-txt">未收录</small>}
                                                            </div>
                                                        </FirstColWithPreview>
                                                    </td>
                                                    <td className="num">{sv.plays}</td>
                                                    <td className="num muted">—</td>
                                                    <td className="num muted">—</td>
                                                    <td className="num"><b>{fmt1(sv.meanScore)}</b></td>
                                                    <td className={`num ${deltaClass(sv.delta)}`}>{fmtDelta(sv.delta)}</td>
                                                    <td className="num muted" colSpan={3}>单版本历史表现（编号 {sv.id.slice(0, 10)}）</td>
                                                    <td className="num">{fmtPct(sv.winRate)}</td>
                                                </tr>
                                            );
                                        })}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

function MatrixCellView({
    cell, minPlays, detail,
}: {
    cell: OfficialMatrixCell;
    minPlays: number;
    detail: HoverDetailData;
}) {
    if (!cell.supported) return <td className="num muted" colSpan={3}>未改动</td>;
    if (cell.plays === 0 || cell.plays < minPlays) {
        return (
            <td className="num muted" colSpan={3}>
                <HoverZone detail={detail}>
                    {cell.plays === 0 ? "—" : `${cell.plays} 场（低于门槛）`}
                </HoverZone>
            </td>
        );
    }
    return (
        <>
            <td className="num"><HoverZone detail={detail}>{cell.plays}</HoverZone></td>
            <td className="num"><HoverZone detail={detail}><b>{fmt1(cell.meanScore)}</b></HoverZone></td>
            <td className={`num ${deltaClass(cell.delta)}`}><HoverZone detail={detail}>{fmtDelta(cell.delta)}</HoverZone></td>
        </>
    );
}

function OfficialMatrixTable({ rows, minPlays }: { rows: OfficialFactionMatrixRow[]; minPlays: number }) {
    const visible = rows.filter((r) => r.totalPlays >= minPlays);
    if (visible.length === 0) return <p className="muted stats-empty">当前筛选条件下没有官方派系样本。</p>;
    return (
        <div className="chart-table-scroll stats-card-table">
            <table className="stats-table pstats-table pstats-matrix">
                <thead>
                    <tr>
                        <th rowSpan={2}>派系</th>
                        <th colSpan={3} className="pstats-colgroup">官方 / 强化包</th>
                        <th colSpan={3} className="pstats-colgroup">{DIY_SET_NAME.luorui}</th>
                        <th colSpan={3} className="pstats-colgroup">{DIY_SET_NAME.pyc}</th>
                    </tr>
                    <tr>
                        <th className="num">场次</th><th className="num">均分</th><th className="num">Δ基准</th>
                        <th className="num">场次</th><th className="num">均分</th><th className="num">Δ基准</th>
                        <th className="num">场次</th><th className="num">均分</th><th className="num">Δ基准</th>
                    </tr>
                </thead>
                <tbody>
                    {visible.map((r) => {
                        const offLines = factionLinesForVersion(r.factionId, "enhanced");
                        const luoLines = factionLinesForVersion(r.factionId, "luorui");
                        const pycLines = factionLinesForVersion(r.factionId, "pyc");
                        const focus = factionFocusOf(r.factionId);
                        const firstColDetail: HoverDetailData = {
                            title: r.name,
                            img: factionBoardArtOf(r.factionId, "enhanced", r.name),
                            shape: "portrait",
                            focus,
                            tags: r.isExpansion ? [{ text: "过去与未来扩展", tone: "ext" }] : [{ text: "基础派系" }],
                            sections: [
                                { heading: "官方 / 强化包版", lines: offLines },
                                ...(r.luorui.supported ? [{ heading: `${DIY_SET_NAME.luorui} 版`, lines: luoLines }] : []),
                                ...(r.pyc.supported ? [{ heading: `${DIY_SET_NAME.pyc} 版`, lines: pycLines }] : []),
                            ],
                        };
                        const offDetail: HoverDetailData = {
                            title: `${r.name} · 官方 / 强化包`,
                            img: factionBoardArtOf(r.factionId, "enhanced", r.name),
                            shape: "portrait",
                            focus,
                            lines: offLines,
                        };
                        const luoDetail: HoverDetailData = {
                            title: `${r.name} · ${DIY_SET_NAME.luorui}`,
                            img: factionBoardArtOf(r.factionId, "luorui", r.name),
                            shape: "portrait",
                            focus,
                            tags: [{ text: DIY_SET_NAME.luorui, tone: "diy" }],
                            lines: luoLines,
                        };
                        const pycDetail: HoverDetailData = {
                            title: `${r.name} · ${DIY_SET_NAME.pyc}`,
                            img: factionBoardArtOf(r.factionId, "pyc", r.name),
                            shape: "portrait",
                            focus,
                            tags: [{ text: DIY_SET_NAME.pyc, tone: "diy" }],
                            lines: pycLines,
                        };
                        return (
                            <tr key={r.factionId}>
                                <td>
                                    <FirstColWithPreview detail={firstColDetail}>
                                        <div className="pstats-faction-cell">
                                            <b>{r.name}</b>
                                            {r.isExpansion && <span className="ui-tag is-ext">扩展</span>}
                                        </div>
                                    </FirstColWithPreview>
                                </td>
                                <MatrixCellView cell={r.official} minPlays={minPlays} detail={offDetail} />
                                <MatrixCellView cell={r.luorui} minPlays={minPlays} detail={luoDetail} />
                                <MatrixCellView cell={r.pyc} minPlays={minPlays} detail={pycDetail} />
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

// ---------- Tab 3：各开关环境横向对比 ----------

const SWITCH_VISUAL_META: Record<string, { img: string; shape: "tile" | "portrait" | "square"; fallback: string; desc: string[] }> = {
    vanilla: {
        img: assetUrl("board", "map"),
        shape: "tile",
        fallback: "基",
        desc: ["未开启扩展、DIY 变体、民间派系或 DIY 宫殿的纯官方基础环境（默认含官方派系强化包）。"],
    },
    expansion: {
        img: assetUrl("innovation", "metropolis"),
        shape: "tile",
        fallback: "扩",
        desc: [
            "《过去与未来》官方扩展：新增 6 个扩展派系（贵族、机械人、城市规划师、河流守卫、蜻蜓人、未来人）。",
            "新增解锁标记、时间旅行板块，以及扩展宫殿 18~20、创新板块（老桥、大都会、宪法）、能力板块、回合奖励与书本行动。",
        ],
    },
    rebuild: {
        img: assetUrl("innovationDiy", "cityBuild"),
        shape: "tile",
        fallback: "拆",
        desc: [
            "自制扩展《拆城与重建》：包含创新板块 27~35、回合奖励板块 21~27、能力板块 25~31、书本行动 13~21 及主版图下方 3 个公共行动。",
            "与船扩互斥，开启时自动联动启用《过去与未来》扩展。",
        ],
    },
    ships: {
        img: assetUrl("innovation", "tradeFleet"),
        shape: "tile",
        fallback: "船",
        desc: [
            "船扩（帆船与贸易）：包含船厂建筑、箱子轨兑换、10 块船厂技能板块、帆船与贸易标记。",
            "联动开启《过去与未来》扩展与 DIY 板块修改，并加入创新 22~26、7 种新能力板块、额外能力底版及 3 个 4 能量公共行动。",
        ],
    },
    secondFinalScore: {
        img: assetUrl("secondFinal", "tradeMarks"),
        shape: "tile",
        fallback: "2链",
        desc: [
            "船扩 / 拆城与重建可选子开关：开局从第 2 终局计分板（边地建筑数、建筑聚落数、最大聚落建筑数、最大距离、大建最大距离；船扩额外含最多贸易标记数）随机抽 1 张。",
            "终局除最大区域外，按第二大链再按 18 / 12 / 6 分计分一次。",
        ],
    },
    luorui: {
        img: assetUrl("factionDiy", "psychics"),
        shape: "portrait",
        fallback: "洛",
        desc: [
            `${DIY_SET_NAME.luorui} 社区平衡补丁：修改基础 10 个派系与扩展机械人、城市规划师的开局与能力。`,
            "同步启用 DIY 板块修改（创新板块、部分宫殿、6 能量能力板、回合奖励与书本行动）。",
        ],
    },
    pyc: {
        img: assetUrl("factionPyc", "psychics"),
        shape: "portrait",
        fallback: "P",
        desc: [
            `${DIY_SET_NAME.pyc}（《DIY官方种族修改202612》）：修改通灵者、僧侣、航海家、圣者、哥布林、奥马尔、猫人族、魔术师、蜥蜴、机械人、城市规划师、河流守卫。`,
            "同步启用 DIY 板块修改。",
        ],
    },
    community: {
        img: assetUrl("factionCommunity", "c-lava"),
        shape: "portrait",
        fallback: "民",
        desc: ["将勾选的内置/派系工坊民间派系洗入本局派系候选池。"],
    },
    diyPalaces: {
        img: assetUrl("palace", 38),
        shape: "tile",
        fallback: "宫",
        desc: ["将《DIY宫殿能力板等202612》勾选的 DIY 宫殿（编号 #21~#41，共 21 块）洗入本局宫殿随机池。"],
    },
    officialPick: {
        img: assetUrl("faction", "inventors"),
        shape: "portrait",
        fallback: "选",
        desc: ["开局前手动禁用部分官方派系，定制本局候选派系池。"],
    },
};

function switchHoverDetail(r: SwitchEnvironmentRow): HoverDetailData {
    const preset = SWITCH_VISUAL_META[r.key];
    const comboImg = r.label.includes("船扩")
        ? assetUrl("innovation", "tradeFleet")
        : r.label.includes("DIY 宫殿")
            ? assetUrl("palace", 38)
            : r.label.includes(DIY_SET_NAME.pyc)
                ? assetUrl("factionPyc", "psychics")
                : r.label.includes(DIY_SET_NAME.luorui) || r.label.includes("洛瑞")
                    ? assetUrl("factionDiy", "psychics")
                    : r.label.includes("过去与未来")
                        ? assetUrl("innovation", "metropolis")
                        : assetUrl("board", "map");
    const comboShape: "tile" | "portrait" = (r.label.includes("pyc") || r.label.includes("洛瑞")) && !r.label.includes("船扩") && !r.label.includes("宫殿")
        ? "portrait"
        : "tile";

    const statLines: string[] = r.games > 0 && r.breakdown !== null
        ? [
            `完结样本：${r.games} 局（当前口径 ${r.seats} 个座位），平均总分 ${fmt1(r.meanScore)}，夺冠均分 ${fmt1(r.winnerMean)}`,
            `终局分均值拆解：局内 ${r.breakdown.game.toFixed(1)} + 区域 ${r.breakdown.area.toFixed(1)}${r.breakdown.secondArea > 0.05 ? ` + 第2终局 ${r.breakdown.secondArea.toFixed(1)}` : ""} + 学科 ${r.breakdown.science.toFixed(1)} + 资源 ${r.breakdown.resources.toFixed(1)}${r.breakdown.chrono < -0.05 ? `（时间旅行 ${r.breakdown.chrono.toFixed(1)}）` : ""}`,
            `盘面发育均值：城市 ${fmt1(r.avgCities)} 座 · 最大区域 ${fmt1(r.avgArea)} 座 · 四门学科合计 ${fmt1(r.avgScience)} 级`,
        ]
        : ["当前筛选条件下暂无该环境的完结对局样本。"];

    return {
        title: r.label,
        img: preset?.img ?? comboImg,
        shape: preset?.shape ?? comboShape,
        fallbackText: preset?.fallback ?? ([...r.label][0] ?? "环"),
        tags: r.group === "ext" ? [{ text: "扩展", tone: "ext" }]
            : r.group === "diy" ? [{ text: "DIY", tone: "diy" }]
            : r.group === "combo" ? [{ text: "规则组合" }]
            : [{ text: "官方基础" }],
        lines: [...(preset?.desc ?? [`规则组合包：${r.label}`]), ...statLines],
    };
}

function EnvTable({ rows }: { rows: SwitchEnvironmentRow[] }) {
    const maxMean = Math.max(1, ...rows.map((r) => r.meanScore ?? 0));
    return (
        <div className="chart-table-scroll stats-card-table">
            <table className="stats-table pstats-table">
                <thead>
                    <tr>
                        <th>规则开关 / 环境组合</th>
                        <th className="num">完结局数</th>
                        <th className="num">有效座位</th>
                        <th>平均总分(中位)</th>
                        <th className="num">夺冠均分</th>
                        <th className="num" title="同局第 1 名与最后 1 名的平均分差（反映局内差距拉大程度）">头末分差</th>
                        <th>终局分构成均值</th>
                        <th className="num" title="场均城市数 / 最大区域座数 / 四门学科总级数">城 / 区域 / 学科级</th>
                        <th className="num">中位步数 / 用时</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => (
                        <tr key={r.key} className={r.games === 0 ? "pstats-row-zero" : r.games < 5 ? "pstats-row-low" : undefined}>
                            <td>
                                <FirstColWithPreview detail={switchHoverDetail(r)}>
                                    <div className="pstats-faction-cell">
                                        <b>{r.label}</b>
                                        {r.group === "ext" && <span className="ui-tag is-ext">扩展</span>}
                                        {r.group === "diy" && <span className="ui-tag is-diy">DIY</span>}
                                    </div>
                                </FirstColWithPreview>
                            </td>
                            <td className="num"><b>{r.games}</b></td>
                            <td className="num">{r.seats}</td>
                            <td className="stats-bar-cell">
                                {r.meanScore !== null ? (
                                    <>
                                        <span className="bar-track"><i style={{ width: `${(r.meanScore / maxMean) * 100}%` }} /></span>
                                        <span className="num nowrap">
                                            <b>{fmt1(r.meanScore)}</b> <small className="muted">({Math.round(r.medianScore ?? 0)})</small>
                                        </span>
                                    </>
                                ) : <span className="muted">—</span>}
                            </td>
                            <td className="num">{fmt1(r.winnerMean)}</td>
                            <td className="num">{fmt1(r.spreadMean)}</td>
                            <td><BreakdownBar bd={r.breakdown} /></td>
                            <td className="num nowrap">
                                {r.avgCities !== null
                                    ? `${r.avgCities.toFixed(1)} / ${r.avgArea?.toFixed(1)} / ${r.avgScience?.toFixed(1)}`
                                    : "—"}
                            </td>
                            <td className="num nowrap muted">
                                {r.medianSteps !== null ? `${Math.round(r.medianSteps)}步 · ${durationText(r.medianMinutes)}` : "—"}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function SwitchesSection({
    sample, scope,
}: {
    sample: ReturnType<typeof buildSampleSet>;
    scope: SeatScope;
}) {
    const { bySwitch, byCombo } = useMemo(
        () => computeSwitchEnvironments(sample, scope),
        [sample, scope],
    );

    return (
        <div className="stats">
            <section className="ui-panel chart-card">
                <header className="chart-head">
                    <h2>单项开局开关水位对比</h2>
                    <p className="muted">对比各规则开关开启时的总体分数水位、夺冠线、终局分构成及盘面发育速度（同一局开启多个开关会同时计入对应行）。</p>
                </header>
                <EnvTable rows={bySwitch} />
            </section>

            <section className="ui-panel chart-card">
                <header className="chart-head">
                    <h2>实际规则组合包排行（互斥分组）</h2>
                    <p className="muted">按每局实际开启的完整规则组合互斥归类，直观比较不同规则包之间的平均得分差异。</p>
                </header>
                {byCombo.length === 0 ? (
                    <p className="muted stats-empty">当前筛选条件下没有完结对局。</p>
                ) : (
                    <EnvTable rows={byCombo} />
                )}
            </section>
        </div>
    );
}

// ---------- Tab 4：其他核心配件 ----------

type OtherSortCol = "picks" | "offered" | "pickRate" | "draftStep" | "buildRate" | "mean" | "delta" | "directVp" | "winRate";

const OTHER_KINDS: [OtherComponentKind, string, string][] = [
    ["planning", "规划板（7 地形）", "开局规划板决定了家园地形、初始收益与航行/改造推进费用"],
    ["bonus", "开局回合奖励", "开局轮抽或固定组合拿到的第 1 块回合奖励板块（区分官方版与 DIY 改版）"],
    ["innovation", "创新板块", "对局中付费研发的创新板块（区分基础版、DIY 版、扩展与船扩 22~26，含板块直接贡献 VP）"],
    ["competency", "能力板块", "学科前进获取的能力板块（区分官方 4 能量与 DIY 6 能量改版，含板块直接贡献 VP）"],
    ["shipSkill", "船厂技能（船扩）", "船扩开局轮抽的 01~10 号船厂技能板块及船厂实际建出率"],
];

function OtherComponentsSection({
    sample, minPlays,
}: {
    sample: ReturnType<typeof buildSampleSet>;
    minPlays: PublicStatsFilters["minPlays"];
}) {
    const [kind, setKind] = useState<OtherComponentKind>("planning");
    const { col, dir, toggle } = useSortState<OtherSortCol>("picks", "desc");

    const rawRows = useMemo(() => computeOtherComponentStats(sample, kind), [sample, kind]);
    const hasDraft = kind === "planning" || kind === "bonus" || kind === "shipSkill";
    const hasDirectVp = kind === "innovation" || kind === "competency";
    const hasBuildRate = kind === "shipSkill";

    const rows = useMemo(() => {
        const filtered = rawRows.filter((r) => r.picks >= minPlays);
        const valOf = (r: ComponentStatRow): number | null => {
            switch (col) {
                case "picks": return r.picks;
                case "offered": return r.offered;
                case "pickRate": return r.tablePickRate;
                case "draftStep": return r.avgDraftStep;
                case "buildRate": return r.buildRate;
                case "mean": return r.meanScore;
                case "delta": return r.delta;
                case "directVp": return r.directVpMean;
                case "winRate": return r.winRate;
            }
        };
        return [...filtered].sort((a, b) => cmpNullable(valOf(a), valOf(b), dir) || b.picks - a.picks);
    }, [rawRows, minPlays, col, dir]);

    const maxMean = Math.max(1, ...rows.map((r) => r.meanScore ?? 0));
    const currentInfo = OTHER_KINDS.find((k) => k[0] === kind)!;

    return (
        <section className="ui-panel chart-card">
            <header className="chart-head pstats-sec-head">
                <div>
                    <h2>{currentInfo[1]}</h2>
                    <p className="muted">{currentInfo[2]}</p>
                </div>
                <div className="ui-seg games-seg pstats-other-seg" role="radiogroup" aria-label="其他配件类型">
                    {OTHER_KINDS.map(([k, label]) => (
                        <button
                            key={k}
                            type="button"
                            role="radio"
                            aria-checked={kind === k}
                            className={kind === k ? "on" : undefined}
                            onClick={() => setKind(k)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </header>

            {rows.length === 0 ? (
                <p className="muted stats-empty">当前筛选条件下没有满足门槛的配件记录（如查看船厂技能请确保未排除「船扩」开关）。</p>
            ) : (
                <div className="chart-table-scroll stats-card-table">
                    <table className="stats-table pstats-table">
                        <thead>
                            <tr>
                                <th>配件</th>
                                <SortTh label="摆出局数" col="offered" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label={hasDraft ? "全桌选用率" : "全桌获取人次/局"} col="pickRate" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="样本持有数" col="picks" sortCol={col} sortDir={dir} onSort={toggle} />
                                {hasDraft && <SortTh label="轮抽抓位" col="draftStep" sortCol={col} sortDir={dir} onSort={toggle} />}
                                {hasBuildRate && <SortTh label="船厂建出率" col="buildRate" sortCol={col} sortDir={dir} onSort={toggle} />}
                                <SortTh label="持有者均分(中位)" col="mean" sortCol={col} sortDir={dir} onSort={toggle} />
                                <SortTh label="Δ基准" col="delta" sortCol={col} sortDir={dir} onSort={toggle} />
                                {hasDirectVp && <SortTh label="板块直接分" col="directVp" sortCol={col} sortDir={dir} onSort={toggle} title="该板块在局内直接产出的平均 VP" />}
                                <SortTh label="胜率" col="winRate" sortCol={col} sortDir={dir} onSort={toggle} />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => {
                                const zero = r.picks === 0;
                                const low = r.picks > 0 && r.picks < 5;
                                const hoverDetail: HoverDetailData = {
                                    title: r.name,
                                    colorDot: r.color,
                                    img: r.img,
                                    shape: r.thumbShape,
                                    tags: r.versionTag ? [{ text: r.versionTag, tone: r.versionTag === "船扩" || r.versionTag === "船扩版" ? "ext" : "diy" }] : undefined,
                                    lines: r.detailLines,
                                };
                                return (
                                    <tr key={r.key} className={zero ? "pstats-row-zero" : low ? "pstats-row-low" : undefined}>
                                        <td>
                                            <FirstColWithPreview detail={hoverDetail}>
                                                <div className="pstats-item-cell">
                                                    <div className="pstats-item-title">
                                                        {r.color && <i className="pstats-color-dot" style={{ background: r.color }} aria-hidden />}
                                                        <b>{r.name}</b>
                                                        {r.versionTag && <span className="ui-tag is-diy">{r.versionTag}</span>}
                                                    </div>
                                                    {kind !== "planning" && <small className="pstats-item-desc">{r.note}</small>}
                                                </div>
                                            </FirstColWithPreview>
                                        </td>
                                        <td className="num">{r.offered}</td>
                                        <td className="num">
                                            {hasDraft ? fmtPct(r.tablePickRate) : (r.tablePickRate !== null ? r.tablePickRate.toFixed(2) : "—")}
                                        </td>
                                        <td className="num">
                                            <b>{r.picks}</b>
                                            {low && <small className="pstats-low-tag">少</small>}
                                        </td>
                                        {hasDraft && <td className="num">{fmt1(r.avgDraftStep)}</td>}
                                        {hasBuildRate && <td className="num">{fmtPct(r.buildRate)}</td>}
                                        <td className="stats-bar-cell">
                                            {r.meanScore !== null ? (
                                                <>
                                                    <span className="bar-track"><i style={{ width: `${(r.meanScore / maxMean) * 100}%` }} /></span>
                                                    <span className="num nowrap">
                                                        <b>{fmt1(r.meanScore)}</b> <small className="muted">({Math.round(r.medianScore ?? 0)})</small>
                                                    </span>
                                                </>
                                            ) : <span className="muted">—</span>}
                                        </td>
                                        <td className={`num ${deltaClass(r.delta)}`}>{fmtDelta(r.delta)}</td>
                                        {hasDirectVp && <td className="num">{fmt1(r.directVpMean)}</td>}
                                        <td className="num">{fmtPct(r.winRate)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
