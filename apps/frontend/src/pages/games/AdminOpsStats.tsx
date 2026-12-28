// 管理员专属的站点运营统计子页（原 #/stats 内容）：每日开局、活跃时段、开局设置局数、步数/时长分布、活跃玩家榜。
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import type { FactionId } from "@aoi/engine/aoi";
import { factionName } from "../../aoi/labels.ts";
import type { AdminGameSummary } from "./api.ts";
import { useAccount } from "../../app/account.ts";
import { BarList, ChartCard, ColumnChart, StatTile, fmt, type Column } from "./charts.tsx";
import { GAME_RULE_SWITCHES, humans, loadGames, localDay, modeName, shortTime, useGameList, winners } from "./data.ts";
import { FirstColWithPreview } from "./HoverPreview.tsx";
import { factionBoardArtOf, factionFocusOf, factionLinesForVersion } from "./publicStats.ts";

type Range = "7" | "30" | "90" | "all";
const RANGES: [Range, string][] = [["7", "近 7 天"], ["30", "近 30 天"], ["90", "近 90 天"], ["all", "全部"]];

interface OpsFilters {
    range: Range;
    bots: boolean;
}

const useOpsFilters = create<OpsFilters>(() => ({ range: "all", bots: false }));

const DAY = 24 * 3600 * 1000;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

function startOfDay(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function minutesOf(g: AdminGameSummary): number | null {
    return g.lastMoveAt ? (new Date(g.lastMoveAt).getTime() - new Date(g.createdAt).getTime()) / 60000 : null;
}

function duration(min: number): string {
    const m = Math.round(min);
    return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分`;
}

function median(xs: number[]): number | null {
    if (xs.length === 0) return null;
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

function daily(games: AdminGameSummary[], range: Range): Column[] {
    if (games.length === 0) return [];
    const today = startOfDay(new Date());
    const first = range === "all"
        ? startOfDay(new Date(Math.min(...games.map((g) => new Date(g.createdAt).getTime()))))
        : new Date(today.getTime() - (Number(range) - 1) * DAY);
    const byDay = new Map<string, number[]>();
    for (const g of games) {
        const v = byDay.get(localDay(g.createdAt)) ?? [0, 0, 0];
        v[g.outcome.status === "ended" ? 0 : g.outcome.status === "playing" ? 1 : 2]++;
        byDay.set(localDay(g.createdAt), v);
    }
    const out: Column[] = [];
    for (let d = first; d <= today; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        const key = localDay(d);
        out.push({ label: key.slice(5), title: `${key} 周${WEEKDAY[d.getDay()]}`, values: byDay.get(key) ?? [0, 0, 0] });
    }
    return out;
}

function hours(games: AdminGameSummary[]): Column[] {
    const n = Array<number>(24).fill(0);
    for (const g of games) n[new Date(g.createdAt).getHours()]++;
    return n.map((v, h) => ({ label: String(h), title: `${h} 点到 ${h + 1} 点开局`, values: [v] }));
}

function stepBins(ended: AdminGameSummary[]): Column[] {
    if (ended.length === 0) return [];
    const W = 50;
    const lo = Math.floor(Math.min(...ended.map((g) => g.steps)) / W);
    const hi = Math.floor(Math.max(...ended.map((g) => g.steps)) / W);
    const n = Array<number>(hi - lo + 1).fill(0);
    for (const g of ended) n[Math.floor(g.steps / W) - lo]++;
    return n.map((v, i) => {
        const a = (lo + i) * W;
        return { label: String(a), title: `${a}–${a + W - 1} 步`, values: [v] };
    });
}

function durationBins(ended: AdminGameSummary[]): Column[] {
    const mins = ended.map(minutesOf).filter((m): m is number => m !== null);
    if (mins.length === 0) return [];
    const W = 15, CAP = 12;
    const used = Math.min(CAP, Math.floor(Math.max(...mins) / W)) + 1;
    const n = Array<number>(used).fill(0);
    for (const m of mins) n[Math.min(CAP, Math.floor(m / W))]++;
    return n.map((v, i) => i === CAP
        ? { label: "3h+", title: "3 小时以上", values: [v] }
        : { label: String(i * W), title: `${i * W}–${(i + 1) * W} 分钟`, values: [v] });
}

interface PlayerRow {
    name: string;
    games: number;
    ended: number;
    wins: number;
    scores: number[];
    best: number | null;
    last: string;
}

function players(games: AdminGameSummary[]): PlayerRow[] {
    const map = new Map<string, PlayerRow>();
    for (const g of games) {
        const won = winners(g);
        for (const s of humans(g)) {
            const p = map.get(s.nickname) ?? { name: s.nickname, games: 0, ended: 0, wins: 0, scores: [], best: null, last: g.createdAt };
            p.games++;
            if (g.createdAt > p.last) p.last = g.createdAt;
            if (g.outcome.status === "ended") {
                p.ended++;
                const score = g.outcome.scores[s.seat];
                if (score !== null) {
                    p.scores.push(score);
                    p.best = Math.max(p.best ?? score, score);
                }
                if (won.includes(s.seat)) p.wins++;
            }
            map.set(s.nickname, p);
        }
    }
    return [...map.values()].sort((a, b) => b.games - a.games || b.ended - a.ended || a.name.localeCompare(b.name));
}

interface FactionRow {
    faction: FactionId;
    plays: number;
    wins: number;
    total: number;
}

function factions(ended: AdminGameSummary[], bots: boolean): FactionRow[] {
    const map = new Map<FactionId, FactionRow>();
    for (const g of ended) {
        const won = winners(g);
        for (const s of g.seats) {
            if (s.bot && !bots) continue;
            const f = g.outcome.factions[s.seat];
            const score = g.outcome.scores[s.seat];
            if (!f || score === null) continue;
            const r = map.get(f) ?? { faction: f, plays: 0, wins: 0, total: 0 };
            r.plays++;
            r.total += score;
            if (won.includes(s.seat)) r.wins++;
            map.set(f, r);
        }
    }
    return [...map.values()].sort((a, b) => b.plays - a.plays || b.total / b.plays - a.total / a.plays);
}

function countBy(games: AdminGameSummary[], key: (g: AdminGameSummary) => string, order?: string[]) {
    const map = new Map<string, number>();
    for (const g of games) map.set(key(g), (map.get(key(g)) ?? 0) + 1);
    const rows = [...map.entries()].map(([label, value]) => ({ label, value, text: `${value}（${pct(value, games.length)}）` }));
    return order ? rows.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label)) : rows.sort((a, b) => b.value - a.value);
}

export function AdminOpsStatsView() {
    const list = useGameList((s) => s.list);
    const loading = useGameList((s) => s.loading);
    const { range, bots } = useOpsFilters();
    const [allPlayers, setAllPlayers] = useState(false);

    const accountId = useAccount((s) => s.account?.id ?? "");
    useEffect(() => { void loadGames(); }, [accountId]);

    const all = list?.ok ? list.data.games : [];
    const s = useMemo(() => {
        const since = range === "all" ? 0 : startOfDay(new Date()).getTime() - (Number(range) - 1) * DAY;
        const games = all.filter((g) => new Date(g.createdAt).getTime() >= since);
        const ended = games.filter((g) => g.outcome.status === "ended");
        const endedMinutes = ended.map(minutesOf).filter((m): m is number => m !== null);
        return {
            games,
            ended,
            names: new Set(games.flatMap((g) => humans(g).map((p) => p.nickname))).size,
            steps: games.reduce((a, g) => a + g.steps, 0),
            withBots: games.filter((g) => g.seats.some((p) => p.bot)).length,
            medianMinutes: median(endedMinutes),
            medianSteps: median(ended.map((g) => g.steps)),
            daily: daily(games, range),
            hours: hours(games),
            stepBins: stepBins(ended),
            durationBins: durationBins(ended),
            players: players(games),
            factions: factions(ended, bots),
        };
    }, [all, range, bots]);

    const shownPlayers = allPlayers ? s.players : s.players.slice(0, 15);
    const maxGames = Math.max(1, ...s.players.map((p) => p.games));
    const maxAvg = Math.max(1, ...s.factions.map((f) => f.total / f.plays));

    return (
        <>
            {list && !list.ok && <p className="ui-notice ui-notice-error" role="alert">{list.message}</p>}

            <section className="ui-panel ui-pad games-filters stats-filters">
                <div className="field">
                    <span>时间范围（按开局那天）</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="时间范围">
                        {RANGES.map(([v, text]) => (
                            <button key={v} type="button" role="radio" aria-checked={range === v} className={range === v ? "on" : undefined} onClick={() => useOpsFilters.setState({ range: v })}>{text}</button>
                        ))}
                    </div>
                </div>
                <div className="field">
                    <span>派系统计</span>
                    <div className="ui-seg games-seg" role="radiogroup" aria-label="派系统计算不算电脑">
                        <button type="button" role="radio" aria-checked={!bots} className={!bots ? "on" : undefined} onClick={() => useOpsFilters.setState({ bots: false })}>只算人</button>
                        <button type="button" role="radio" aria-checked={bots} className={bots ? "on" : undefined} onClick={() => useOpsFilters.setState({ bots: true })}>连电脑一起算</button>
                    </div>
                </div>
                <button type="button" className="ui-btn games-reset" onClick={() => void loadGames()} disabled={loading}>
                    {loading ? "正在读…" : "刷新全部存档"}
                </button>
            </section>

            {list === null ? (
                <p className="muted stats-loading">正在读全部存档…（包含未完结对局，可能要几秒）</p>
            ) : (
                <div className={loading ? "stats is-loading" : "stats"}>
                    <div className="stat-tiles">
                        <StatTile label="总对局（含未打完）" value={fmt(s.games.length)} note={`打完 ${s.ended.length} 局（${pct(s.ended.length, s.games.length)}）`} />
                        <StatTile label="玩过的名字" value={fmt(s.names)} />
                        <StatTile label="一共走了" value={`${fmt(s.steps)} 步`} />
                        <StatTile label="打完一局用时" value={s.medianMinutes === null ? "—" : duration(s.medianMinutes)} note="中位数，开局到最后一步" />
                        <StatTile label="打完一局步数" value={s.medianSteps === null ? "—" : `${fmt(s.medianSteps)} 步`} note="中位数" />
                        <StatTile label="有电脑的局" value={pct(s.withBots, s.games.length)} note={`${s.withBots} 局`} />
                    </div>

                    <ChartCard
                        title="每天开局" note="按开局那天算；“没打完”包括还在打的"
                        legend={[{ name: "打完了" }, { name: "没打完" }, { name: "规则改过" }]}
                        table={{ head: ["日期", "打完了", "没打完", "规则改过"], rows: s.daily.map((c) => [c.title ?? c.label, ...c.values]) }}
                    >
                        <ColumnChart columns={s.daily} series={[{ name: "打完了" }, { name: "没打完" }, { name: "规则改过" }]} />
                    </ChartCard>

                    <div className="stats-grid">
                        <ChartCard title="几点开局" note="一天里每个钟头开了几局（你电脑的时区）" table={{ head: ["时段", "局数"], rows: s.hours.map((c) => [c.title ?? c.label, c.values[0]]) }}>
                            <ColumnChart columns={s.hours} series={[{ name: "开局" }]} height={200} />
                        </ChartCard>
                        <ChartCard title="开局设置" note="每种设置占几局（含未完结局）">
                            <div className="stats-settings">
                                <div><h3>人数</h3><BarList rows={countBy(s.games, (g) => `${g.options.playerCount} 人`, ["2 人", "3 人", "4 人", "5 人"])} /></div>
                                <div><h3>开局方式</h3><BarList rows={countBy(s.games, modeName)} /></div>
                                <div><h3>地图</h3><BarList rows={countBy(s.games, (g) => (g.options.mapId === "aoi-small" ? "小地图" : "基础地图"))} /></div>
                                <div>
                                    <h3>规则开关（开了的局）</h3>
                                    <BarList max={s.games.length || 1} rows={GAME_RULE_SWITCHES.map((sw) => {
                                        const n = s.games.filter(sw.isOn).length;
                                        return { label: sw.full, value: n, text: `${n}（${pct(n, s.games.length)}）` };
                                    })} />
                                </div>
                            </div>
                        </ChartCard>
                        <ChartCard title="打完的局走了几步" note="每 50 步一格；电脑走的也算" table={{ head: ["步数", "局数"], rows: s.stepBins.map((c) => [c.title ?? c.label, c.values[0]]) }}>
                            {s.stepBins.length > 0 ? <ColumnChart columns={s.stepBins} series={[{ name: "打完的局" }]} height={200} /> : <p className="muted stats-empty">这段时间没有打完的局。</p>}
                        </ChartCard>
                        <ChartCard title="打完的局用了多久" note="开局到最后一步，每 15 分钟一格" table={{ head: ["用时", "局数"], rows: s.durationBins.map((c) => [c.title ?? c.label, c.values[0]]) }}>
                            {s.durationBins.length > 0 ? <ColumnChart columns={s.durationBins} series={[{ name: "打完的局" }]} height={200} /> : <p className="muted stats-empty">这段时间没有打完的局。</p>}
                        </ChartCard>
                    </div>

                    <section className="ui-panel chart-card">
                        <header className="chart-head">
                            <h2>玩家活跃榜（仅管理员可见）</h2>
                            <p className="muted">胜率 = 赢的局 ÷ 打完的局，并列第一都算赢；分数只算打完的局。和电脑打的也算。</p>
                        </header>
                        <div className="chart-table-scroll stats-card-table">
                            <table className="stats-table">
                                <thead>
                                    <tr><th>名字</th><th>对局</th><th className="num">打完</th><th className="num">赢</th><th className="num">胜率</th><th className="num">平均分</th><th className="num">最高分</th><th>最近一局</th></tr>
                                </thead>
                                <tbody>
                                    {shownPlayers.map((p) => (
                                        <tr key={p.name}>
                                            <td><b>{p.name}</b></td>
                                            <td className="stats-bar-cell">
                                                <span className="bar-track"><i style={{ width: `${(p.games / maxGames) * 100}%` }} /></span>
                                                <span className="num">{p.games}</span>
                                            </td>
                                            <td className="num">{p.ended}</td>
                                            <td className="num">{p.wins}</td>
                                            <td className="num">{pct(p.wins, p.ended)}</td>
                                            <td className="num">{p.scores.length ? Math.round(p.scores.reduce((a, b) => a + b, 0) / p.scores.length) : "—"}</td>
                                            <td className="num">{p.best ?? "—"}</td>
                                            <td className="muted nowrap">{shortTime(p.last)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {s.players.length > 15 && (
                            <button type="button" className="ui-btn ui-btn-quiet stats-more" onClick={() => setAllPlayers(!allPlayers)}>
                                {allPlayers ? "只看前 15 个" : `看全部 ${s.players.length} 个`}
                            </button>
                        )}
                    </section>

                    <section className="ui-panel chart-card">
                        <header className="chart-head">
                            <h2>派系简表</h2>
                            <p className="muted">只算打完的局{bots ? "，电脑用的派系也算" : "，只算人用的派系"}。</p>
                        </header>
                        {s.factions.length === 0 ? <p className="muted stats-empty">这段时间没有打完的局。</p> : (
                            <div className="chart-table-scroll stats-card-table">
                                <table className="stats-table">
                                    <thead>
                                        <tr><th>派系</th><th className="num">出场</th><th className="num">赢</th><th className="num">胜率</th><th>平均分</th></tr>
                                    </thead>
                                    <tbody>
                                        {s.factions.map((f) => {
                                            const avg = f.total / f.plays;
                                            const isComm = f.faction.startsWith("c-") || f.faction.startsWith("u-");
                                            const ver = isComm ? "community" : "enhanced";
                                            const fLabel = factionName(f.faction);
                                            return (
                                                <tr key={f.faction}>
                                                    <td>
                                                        <FirstColWithPreview
                                                            detail={{
                                                                title: fLabel,
                                                                img: factionBoardArtOf(f.faction, ver, fLabel),
                                                                shape: "portrait",
                                                                focus: factionFocusOf(f.faction),
                                                                lines: factionLinesForVersion(f.faction, ver),
                                                            }}
                                                        >
                                                            <b>{fLabel}</b>
                                                        </FirstColWithPreview>
                                                    </td>
                                                    <td className="num">{f.plays}</td>
                                                    <td className="num">{f.wins}</td>
                                                    <td className="num">{pct(f.wins, f.plays)}</td>
                                                    <td className="stats-bar-cell">
                                                        <span className="bar-track"><i style={{ width: `${(avg / maxAvg) * 100}%` }} /></span>
                                                        <span className="num">{Math.round(avg)}</span>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>
                </div>
            )}
        </>
    );
}
