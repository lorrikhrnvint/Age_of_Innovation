import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
    CHRONO_PENALTY, DISCIPLINES, SCIENCE_SCORE_POINTS, chronoHexesOf, largestArea, rankPoints, resourceValue,
    type FinalScore, type GameState, type Seat,
} from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import type { LogEntry } from "./GameLog.tsx";
import { computeGameStats, type BuildingCurveKind, type CurveSeries, type GameStats, type StatRow } from "./gameStats.ts";
import { DISCIPLINE_NAME, factionName } from "./labels.ts";
import { FactionToken } from "./pieces.tsx";

/** 计分表上的一行：引擎算好的终局分，加上名次 */
interface Row {
    score: FinalScore;
    /** 名次从 1 开始；总分一样的名次一样 */
    rank: number;
}

/** 按总分从高到低排，算出名次 */
export function rankFinalScores(scores: FinalScore[]): Row[] {
    return [...scores]
        .sort((a, b) => b.total - a.total)
        .map((score) => ({ score, rank: 1 + scores.filter((s) => s.total > score.total).length }));
}

/** 一句话说谁赢了："小明 获胜，92 分"或"小明、小红 并列第一，92 分" */
export function winnerText(scores: FinalScore[], name: (seat: Seat) => string): string {
    const top = rankFinalScores(scores).filter((r) => r.rank === 1);
    if (top.length === 0) return "";
    const names = top.map((r) => name(r.score.seat)).join("、");
    return `${names} ${top.length > 1 ? "并列第一" : "获胜"}，${top[0].score.total} 分`;
}

type SheetTab = "scores" | "stats" | "curve";

interface Props {
    state: GameState;
    name: (seat: Seat) => string;
    log?: readonly LogEntry[];
    onClose: () => void;
}

/**
 * 终局计分表：游戏结束时盖在桌面上，分 3 个页签：
 *  1. 终局计分：游戏中分数、最大区域、学科、剩余资源、总分
 *  2. 数值统计：参考 BGA《大创造时代》的终局玩家统计表（分数来源拆解、吸能、建造扩张、学科板块、行动节奏）
 *  3. 分数曲线：各轮 pass 结算后（开局 → 第 1~6 轮 → 终局）每位玩家的分数变化曲线
 * 用浏览器自带的 <dialog>：按 Esc 能关，打开时键盘焦点在表里
 */
export function FinalScoreSheet({ state, name, log, onClose }: Props) {
    const ref = useRef<HTMLDialogElement>(null);
    const [tab, setTab] = useState<SheetTab>("scores");
    useEffect(() => {
        const dialog = ref.current;
        if (dialog && !dialog.open) dialog.showModal();
    }, []);

    const scores = state.finalScores ?? [];
    // 过去与未来扩展：时间旅行板块扣分单独一列（没开扩展的局没有这一项）
    const chrono = state.options.expansion === true;
    const rows = useMemo(() => rankFinalScores(scores), [scores]);
    const stats = useMemo(
        () => computeGameStats(state, rows.map((r) => r.score), log ?? []),
        [state, rows, log],
    );
    // 每门学科的名次分，下标 = 座位号。和引擎 finalScores 里的算法一样：双人局中立派系排在最后一起比
    const neutral = state.board.neutral;
    const sciencePoints = Object.fromEntries(
        DISCIPLINES.map((d) => [d, rankPoints(
            [...state.players.map((p) => p.science[d]), ...(neutral === null ? [] : [neutral.science[d]])],
            SCIENCE_SCORE_POINTS,
        )]),
    );

    const tabs: { id: SheetTab; label: string }[] = [
        { id: "scores", label: "终局计分" },
        { id: "stats", label: "数值统计" },
        { id: "curve", label: "数值曲线" },
    ];

    return (
        <dialog ref={ref} className="finalsheet" aria-labelledby="finalsheet-title" onClose={onClose}>
            <header className="finalsheet-head">
                <div className="finalsheet-head-top">
                    <div>
                        <h2 id="finalsheet-title">终局结算</h2>
                        <p className="finalsheet-winner">{winnerText(scores, name)}</p>
                    </div>
                    <div className="finalsheet-tabs" role="tablist" aria-label="终局页面切换">
                        {tabs.map((t) => (
                            <button
                                key={t.id}
                                type="button"
                                role="tab"
                                aria-selected={tab === t.id}
                                className={tab === t.id ? "finalsheet-tab is-on" : "finalsheet-tab"}
                                onClick={() => setTab(t.id)}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            <div className="finalsheet-body" role="tabpanel">
                {tab === "scores" && (
                    <table className="finalsheet-table">
                        <thead>
                            <tr>
                                <th scope="col" className="finalsheet-rank">名次</th>
                                <th scope="col" className="finalsheet-who">玩家</th>
                                <th scope="col">游戏中</th>
                                <th scope="col">最大区域</th>
                                <th scope="col">学科</th>
                                <th scope="col">剩余资源</th>
                                {chrono && <th scope="col">时间旅行</th>}
                                <th scope="col">总分</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(({ score, rank }) => {
                                const p = state.players[score.seat];
                                const color = TERRAIN_COLOR[p.homeTerrain];
                                const part = (key: string) => score.breakdown[key] ?? 0;
                                const scored = DISCIPLINES.filter((d) => sciencePoints[d][p.seat] > 0);
                                return (
                                    <tr key={score.seat} className={rank === 1 ? "finalsheet-top" : undefined} style={{ ["--seat" as string]: color }}>
                                        <td className="finalsheet-rank num">{rank}</td>
                                        <th scope="row" className="finalsheet-who">
                                            <span className="finalsheet-player">
                                                <FactionToken faction={p.faction} name={factionName(p.faction)} color={color} size={34} />
                                                <span>
                                                    <b>{name(p.seat)}</b>
                                                    <small>{factionName(p.faction)}</small>
                                                </span>
                                            </span>
                                        </th>
                                        <td><Points n={part("game")} /></td>
                                        <td><Points n={part("area")} plus detail={`最大一片 ${largestArea(state, p.seat)} 座`} /></td>
                                        <td>
                                            <Points
                                                n={part("science")} plus
                                                detail={scored.length === 0 ? "没有学科得分" : scored.map((d) => `${DISCIPLINE_NAME[d]} ${p.science[d]} 级 +${sciencePoints[d][p.seat]}`).join("，")}
                                            />
                                        </td>
                                        <td><Points n={part("resources")} plus detail={`折合 ${resourceValue(p)} 金币`} /></td>
                                        {chrono && <td><Points n={part("chrono")} detail={`版图上还有 ${chronoHexesOf(state, p.seat).length} 个`} /></td>}
                                        <td className="finalsheet-total num">{score.total}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}

                {tab === "stats" && <StatsTable state={state} name={name} stats={stats} />}
                {tab === "curve" && <ScoreCurveView state={state} name={name} stats={stats} />}
            </div>

            <footer className="finalsheet-foot">
                <p>
                    {tab === "scores" && (
                        <>
                            最大区域：自己互相够得着的建筑连成一片，按最大那片的座数排名，18 / 12 / 6 分。
                            学科：每门按等级排名，8 / 4 / 2 分，0 级不算。并列的平分，向下取整。
                            剩余资源：金币、工具、书、学者、碗 III 的能量各算 1 金币，5 金币 1 分。
                            {chrono && ` 时间旅行：版图上每个还放着自己学者的时间旅行板块扣 ${CHRONO_PENALTY} 分。`}
                            {neutral !== null && (
                                <>
                                    {" "}双人局：中立派系也一起排名，但自己不得分。它的最大区域 {neutral.area} 座；
                                    学科 {DISCIPLINES.map((d) => `${DISCIPLINE_NAME[d]} ${neutral.science[d]} 级`).join("，")}。
                                </>
                            )}
                        </>
                    )}
                    {tab === "stats" && (
                        stats.hasLog
                            ? "按终局名次从左到右排列；每项数据高者以金色高亮。所有数据由本局完整日志精确统计。"
                            : "当前页面没有完整对局日志，仅展示终局版面可统计的项目。"
                    )}
                    {tab === "curve" && (
                        stats.hasLog
                            ? "左侧切换查看每轮全员 pass 结算后的分数曲线（虚线段为终局计分加成）及各类建筑数量变化曲线。悬停或点击节点查看明细，点击图例或表格行可高亮单人曲线。"
                            : "当前页面没有完整对局日志，仅展示开局与终局数据。"
                    )}
                </p>
                <button type="button" className="btn btn-primary" onClick={() => ref.current?.close()}>收起，看版图</button>
            </footer>
        </dialog>
    );
}

/** 一格分数：大字是分，下面一行小字说明怎么来的。终局加的分前面带"+" */
function Points({ n, plus = false, detail }: { n: number; plus?: boolean; detail?: string }) {
    return (
        <span className={n === 0 ? "finalsheet-pts finalsheet-zero" : "finalsheet-pts"}>
            <b className="num">{plus && n > 0 ? `+${n}` : n}</b>
            {detail && <small>{detail}</small>}
        </span>
    );
}

// ---------- Tab 2：BGA 风格数值统计表 ----------

function bestIndexSet(row: StatRow): Set<number> {
    if (row.highlight === undefined || row.cells.length < 2) return new Set();
    const nums = row.cells.map((c) => c.num);
    if (nums.some((n) => n === undefined)) return new Set();
    const values = nums as number[];
    const max = Math.max(...values);
    const min = Math.min(...values);
    if (max === min) return new Set();
    const target = row.highlight === "max" ? max : min;
    if (row.highlight === "max" && target <= 0) return new Set();
    const set = new Set<number>();
    values.forEach((v, i) => { if (v === target) set.add(i); });
    return set;
}

function StatsTable({ state, name, stats }: { state: GameState; name: (seat: Seat) => string; stats: GameStats }) {
    return (
        <div className="fs-stats-wrap">
            <table className="fs-stats-table">
                <thead>
                    <tr>
                        <th scope="col" className="fs-stats-metric">统计项</th>
                        {stats.seats.map((seat, idx) => {
                            const p = state.players[seat];
                            const color = TERRAIN_COLOR[p.homeTerrain];
                            return (
                                <th key={seat} scope="col" className="fs-stats-player" style={{ ["--seat" as string]: color }}>
                                    <span className="fs-stats-who">
                                        <FactionToken faction={p.faction} name={factionName(p.faction)} color={color} size={26} />
                                        <span>
                                            <b>#{idx + 1} {name(seat)}</b>
                                            <small>{factionName(p.faction)}</small>
                                        </span>
                                    </span>
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {stats.sections.map((sec) => (
                        <StatSectionRows key={sec.id} sec={sec} colSpan={stats.seats.length + 1} />
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function StatSectionRows({ sec, colSpan }: { sec: GameStats["sections"][number]; colSpan: number }) {
    return (
        <>
            <tr className="fs-stats-sec">
                <th colSpan={colSpan} scope="colgroup">{sec.title}</th>
            </tr>
            {sec.rows.map((row) => {
                const best = bestIndexSet(row);
                const rowCls = [
                    row.emphasis ? "fs-stats-em" : "",
                    row.indent ? "fs-stats-sub" : "",
                ].filter(Boolean).join(" ") || undefined;
                return (
                    <tr key={row.id} className={rowCls}>
                        <th scope="row" className="fs-stats-metric" title={row.hint}>
                            {row.label}
                        </th>
                        {row.cells.map((cell, i) => {
                            const isZero = cell.num === 0;
                            const isNeg = row.negative === true && (cell.num ?? 0) < 0;
                            const isBest = best.has(i);
                            const cls = [
                                "fs-stats-val",
                                isZero ? "fs-stats-zero" : "",
                                isNeg ? "fs-stats-neg" : "",
                                isBest ? "fs-stats-best" : "",
                            ].filter(Boolean).join(" ");
                            return (
                                <td key={i} className={cls}>
                                    <b className="num">{cell.text}</b>
                                    {cell.sub && <small className="num">{cell.sub}</small>}
                                </td>
                            );
                        })}
                    </tr>
                );
            })}
        </>
    );
}

// ---------- Tab 3：数值曲线（左侧切换分数曲线与各类建筑数量曲线） ----------

type CurveTabId = "score" | BuildingCurveKind;

function niceScale(minVal: number, maxVal: number, minStep = 1): number[] {
    if (minStep === 1 && minVal >= 0 && maxVal <= 5) {
        const top = Math.max(1, maxVal);
        return Array.from({ length: top + 1 }, (_, i) => i);
    }
    const lo = minVal >= 0 ? 0 : Math.floor(minVal / minStep) * minStep;
    const span = Math.max(minStep * 4, maxVal - lo);
    const raw = span / 5;
    const mag = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
    const stepInt = Math.max(minStep, Math.round(step));
    const ticks: number[] = [];
    for (let v = lo; v < maxVal + stepInt; v += stepInt) {
        ticks.push(v);
        if (v >= maxVal) break;
    }
    return ticks;
}

const CHART_W = 720;
const CHART_H = 260;
const PAD = { top: 18, right: 26, bottom: 34, left: 42 };

function ScoreCurveView({ state, name, stats }: { state: GameState; name: (seat: Seat) => string; stats: GameStats }) {
    const [focusSeat, setFocusSeat] = useState<Seat | null>(null);
    const [activeCurve, setActiveCurve] = useState<CurveTabId>("score");
    const toggleSeat = (seat: Seat) => setFocusSeat((cur) => (cur === seat ? null : seat));

    const curveTabs: { id: CurveTabId; label: string; group?: "score" | "building" }[] = [
        { id: "score", label: "每轮分数", group: "score" },
        ...stats.buildingCurves.map((g) => ({ id: g.kind as CurveTabId, label: g.label, group: "building" as const })),
    ];

    const isScore = activeCurve === "score";
    const activeBld = stats.buildingCurves.find((g) => g.kind === activeCurve) ?? stats.buildingCurves[0];

    return (
        <div className="fs-curve">
            <div className="fs-curve-legend" role="group" aria-label="玩家图例，点击高亮单人曲线">
                {stats.curveSeries.map((s) => {
                    const p = state.players[s.seat];
                    const active = focusSeat === null || focusSeat === s.seat;
                    const displaySeries = isScore ? s : activeBld?.series.find((b) => b.seat === s.seat) ?? s;
                    const endVal = displaySeries.scores[displaySeries.scores.length - 1];
                    return (
                        <button
                            key={s.seat}
                            type="button"
                            className={focusSeat === s.seat ? "fs-curve-chip is-focus" : active ? "fs-curve-chip" : "fs-curve-chip is-dim"}
                            aria-pressed={focusSeat === s.seat}
                            onClick={() => toggleSeat(s.seat)}
                        >
                            <i style={{ background: s.color }} aria-hidden />
                            <b>{name(s.seat)}</b>
                            <small>{factionName(p.faction)}</small>
                            <span className="num">{endVal} {isScore ? "分" : "座"}</span>
                        </button>
                    );
                })}
            </div>

            <div className="fs-curve-layout">
                <nav className="fs-curve-nav" role="tablist" aria-label="切换数值曲线" aria-orientation="vertical">
                    {curveTabs.map((item, i) => (
                        <button
                            key={item.id}
                            type="button"
                            role="tab"
                            aria-selected={activeCurve === item.id}
                            className={[
                                "fs-curve-nav-item",
                                activeCurve === item.id ? "is-on" : "",
                                i === 1 ? "is-split" : "",
                            ].filter(Boolean).join(" ")}
                            onClick={() => setActiveCurve(item.id)}
                        >
                            {item.label}
                        </button>
                    ))}
                </nav>

                <div className="fs-curve-main" role="tabpanel">
                    {isScore ? (
                        <CurveBlock
                            key="score"
                            title="每轮 pass 后分数曲线"
                            unit="分"
                            points={stats.curvePoints}
                            series={stats.curveSeries}
                            dashedLast
                            minStep={5}
                            focusSeat={focusSeat}
                            onToggleSeat={toggleSeat}
                            name={name}
                        />
                    ) : activeBld ? (
                        <CurveBlock
                            key={activeBld.kind}
                            title={`每轮建筑数量变化（${activeBld.label}）`}
                            unit="座"
                            points={stats.buildingPoints}
                            series={activeBld.series}
                            minStep={1}
                            focusSeat={focusSeat}
                            onToggleSeat={toggleSeat}
                            name={name}
                        />
                    ) : null}
                </div>
            </div>
        </div>
    );
}

function CurveBlock({
    title, unit, points, series, dashedLast = false, minStep = 1, focusSeat, onToggleSeat, name,
}: {
    title: string;
    unit: string;
    points: string[];
    series: CurveSeries[];
    /** 最后一段用虚线+竖向分隔线标示（用于分数曲线的「第 6 轮 → 终局」） */
    dashedLast?: boolean;
    minStep?: number;
    focusSeat: Seat | null;
    onToggleSeat: (seat: Seat) => void;
    name: (seat: Seat) => string;
}) {
    const [hoverIdx, setHoverIdx] = useState<number | null>(null);
    const tipId = useId();
    const wrapRef = useRef<HTMLDivElement>(null);

    const allVals = series.flatMap((s) => s.scores);
    const minVal = allVals.length > 0 ? Math.min(...allVals) : 0;
    const maxVal = allVals.length > 0 ? Math.max(...allVals) : 10;
    const ticks = niceScale(minVal, maxVal, minStep);
    const yMin = ticks[0];
    const yMax = ticks[ticks.length - 1];
    const plotW = CHART_W - PAD.left - PAD.right;
    const plotH = CHART_H - PAD.top - PAD.bottom;

    const xOf = (i: number) => PAD.left + (points.length <= 1 ? 0 : (i / (points.length - 1)) * plotW);
    const yOf = (v: number) => PAD.top + plotH - ((v - yMin) / Math.max(1, yMax - yMin)) * plotH;
    const slotW = points.length <= 1 ? plotW : plotW / (points.length - 1);

    // 手机点击点位展开 tooltip，点外面收起
    useEffect(() => {
        if (hoverIdx === null) return;
        const onDown = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setHoverIdx(null); };
        document.addEventListener("pointerdown", onDown);
        return () => document.removeEventListener("pointerdown", onDown);
    }, [hoverIdx]);

    const sortedAt = (idx: number): (CurveSeries & { score: number; delta: number | null })[] =>
        series
            .map((s) => ({ ...s, score: s.scores[idx], delta: s.deltas[idx] }))
            .sort((a, b) => b.score - a.score);

    const tipPct = hoverIdx === null ? 50 : Math.min(Math.max((xOf(hoverIdx) / CHART_W) * 100, 18), 82);

    return (
        <section className="fs-curve-block" aria-label={title}>
            <h3 className="fs-curve-heading">{title}</h3>
            <div
                className="fs-curve-stage"
                ref={wrapRef}
                onPointerLeave={(e) => { if (e.pointerType !== "touch") setHoverIdx(null); }}
            >
                <svg
                    className="fs-curve-svg"
                    viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                    role="img"
                    aria-label={title}
                >
                    {ticks.map((t) => (
                        <g key={t}>
                            <line className="fs-curve-grid" x1={PAD.left} x2={CHART_W - PAD.right} y1={yOf(t)} y2={yOf(t)} />
                            <text className="fs-curve-tick" x={PAD.left - 8} y={yOf(t)} dy="0.32em" textAnchor="end">{t}</text>
                        </g>
                    ))}

                    {dashedLast && points.length >= 2 && (
                        <line
                            className="fs-curve-final-sep"
                            x1={xOf(points.length - 2)}
                            x2={xOf(points.length - 2)}
                            y1={PAD.top}
                            y2={PAD.top + plotH}
                        />
                    )}

                    {hoverIdx !== null && (
                        <line
                            className="fs-curve-cursor"
                            x1={xOf(hoverIdx)}
                            x2={xOf(hoverIdx)}
                            y1={PAD.top}
                            y2={PAD.top + plotH}
                        />
                    )}

                    <line className="fs-curve-axis" x1={PAD.left} x2={CHART_W - PAD.right} y1={yOf(yMin)} y2={yOf(yMin)} />
                    {points.map((label, i) => (
                        <text
                            key={label}
                            className={hoverIdx === i ? "fs-curve-tick fs-curve-tick-on" : "fs-curve-tick"}
                            x={xOf(i)}
                            y={CHART_H - 10}
                            textAnchor="middle"
                        >
                            {label}
                        </text>
                    ))}

                    {[...series]
                        .sort((a, b) => (a.seat === focusSeat ? 1 : b.seat === focusSeat ? -1 : 0))
                        .map((s) => {
                            const dimmed = focusSeat !== null && focusSeat !== s.seat;
                            const lastIdx = s.scores.length - 1;
                            const solidEnd = dashedLast ? lastIdx : s.scores.length;
                            const solidPts = s.scores.slice(0, solidEnd).map((v, i) => `${xOf(i)},${yOf(v)}`).join(" ");
                            const finalSeg = dashedLast && lastIdx >= 1
                                ? `M${xOf(lastIdx - 1)},${yOf(s.scores[lastIdx - 1])} L${xOf(lastIdx)},${yOf(s.scores[lastIdx])}`
                                : "";
                            return (
                                <g key={s.seat} className={dimmed ? "fs-curve-series is-dim" : "fs-curve-series"}>
                                    <polyline
                                        fill="none"
                                        stroke={s.color}
                                        strokeWidth={focusSeat === s.seat ? 3.5 : 2.6}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        points={solidPts}
                                    />
                                    {finalSeg && (
                                        <path
                                            fill="none"
                                            stroke={s.color}
                                            strokeWidth={focusSeat === s.seat ? 3.5 : 2.6}
                                            strokeDasharray="6 4"
                                            strokeLinecap="round"
                                            d={finalSeg}
                                        />
                                    )}
                                    {s.scores.map((v, i) => {
                                        const hot = hoverIdx === i;
                                        return (
                                            <circle
                                                key={i}
                                                cx={xOf(i)}
                                                cy={yOf(v)}
                                                r={hot ? 6 : focusSeat === s.seat ? 4.8 : 4}
                                                fill={s.color}
                                                stroke="#111823"
                                                strokeWidth={2}
                                            />
                                        );
                                    })}
                                </g>
                            );
                        })}

                    {points.map((label, i) => {
                        const x0 = Math.max(PAD.left, xOf(i) - slotW / 2);
                        const x1 = Math.min(CHART_W - PAD.right, xOf(i) + slotW / 2);
                        return (
                            <rect
                                key={label}
                                className="fs-curve-hit"
                                x={x0}
                                y={PAD.top}
                                width={Math.max(12, x1 - x0)}
                                height={plotH}
                                tabIndex={0}
                                aria-describedby={hoverIdx === i ? tipId : undefined}
                                aria-label={`${label}：${sortedAt(i).map((r) => `${name(r.seat)} ${r.score} ${unit}`).join("，")}`}
                                onPointerEnter={() => setHoverIdx(i)}
                                onPointerDown={() => setHoverIdx(i)}
                                onFocus={() => setHoverIdx(i)}
                                onBlur={(e) => { if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setHoverIdx(null); }}
                            />
                        );
                    })}
                </svg>

                {hoverIdx !== null && (
                    <div id={tipId} role="tooltip" className="fs-curve-tip" style={{ left: `${tipPct}%` }}>
                        <span className="fs-curve-tip-title">{points[hoverIdx]}</span>
                        {sortedAt(hoverIdx).map((r) => (
                            <span key={r.seat} className="fs-curve-tip-row">
                                <i style={{ background: r.color }} aria-hidden />
                                <span className="fs-curve-tip-name">{name(r.seat)}</span>
                                <b className="num">{r.score} {unit}</b>
                                {r.delta !== null && (
                                    <em className={r.delta > 0 ? "num fs-delta-up" : r.delta < 0 ? "num fs-delta-down" : "num"}>
                                        {r.delta >= 0 ? `+${r.delta}` : r.delta}
                                    </em>
                                )}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            <div className="fs-curve-table-wrap">
                <table className="fs-curve-table">
                    <thead>
                        <tr>
                            <th scope="col" className="fs-stats-metric">玩家</th>
                            {points.map((label) => <th key={label} scope="col">{label}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {series.map((s) => (
                            <tr
                                key={s.seat}
                                className={focusSeat === s.seat ? "is-focus" : focusSeat !== null ? "is-dim" : undefined}
                                onClick={() => onToggleSeat(s.seat)}
                            >
                                <th scope="row" className="fs-stats-metric">
                                    <span className="fs-curve-row-who">
                                        <i style={{ background: s.color }} aria-hidden />
                                        <b>{name(s.seat)}</b>
                                    </span>
                                </th>
                                {s.scores.map((v, i) => {
                                    const d = s.deltas[i];
                                    return (
                                        <td key={i} className={i === s.scores.length - 1 ? "fs-curve-td-final num" : "num"}>
                                            <b>{v}</b>
                                            {d !== null && (
                                                <small className={d > 0 ? "fs-delta-up" : d < 0 ? "fs-delta-down" : undefined}>
                                                    {d >= 0 ? `+${d}` : d}
                                                </small>
                                            )}
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
