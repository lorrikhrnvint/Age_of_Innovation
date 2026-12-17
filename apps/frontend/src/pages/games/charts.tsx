// 统计页用的几种小图：数字卡片、柱状图（可以叠几段）、横条列表。手写 SVG，不另装图表库。
//
// 画法照 dataviz 的规矩：柱子最粗 24px、顶上 4px 圆角、底下是直的；叠起来的几段之间留 2px 底色的缝；
// 网格线是 1px 很淡的实线；数字和文字用文字的颜色，不用柱子的颜色；两组以上有图例；
// 鼠标移到柱子上（或者用 Tab 走到柱子上）显示提示；每张图下面能展开看数据表。
// 颜色是深色底上验过色盲区分度的三种（STATS_COLORS），按固定顺序用。
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** 图里用的颜色：第 1 组蓝、第 2 组橙、第 3 组青（在面板底色 #111823 上验过，色盲也分得开） */
export const STATS_COLORS = ["#338ced", "#e76624", "#00a888"] as const;

/** 1234 → "1,234"；12345 → "1.2万" */
export function fmt(n: number): string {
    if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万`;
    return Math.round(n).toLocaleString("zh-CN");
}

// ---------- 数字卡片 ----------

export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
    return (
        <div className="stat-tile">
            <span className="stat-label">{label}</span>
            <b className="stat-value">{value}</b>
            {note && <span className="stat-note">{note}</span>}
        </div>
    );
}

// ---------- 图的外框：标题、说明、图例、"看数据" ----------

export interface Series {
    name: string;
}

export function ChartCard({ title, note, legend, table, children }: {
    title: string;
    note?: ReactNode;
    /** 两组以上时传进来，画图例 */
    legend?: Series[];
    /** 展开"看数据"时的表：表头和每一行 */
    table?: { head: string[]; rows: (string | number)[][] };
    children: ReactNode;
}) {
    return (
        <section className="ui-panel chart-card">
            <header className="chart-head">
                <h2>{title}</h2>
                {note && <p className="muted">{note}</p>}
                {legend && legend.length > 1 && (
                    <ul className="chart-legend">
                        {legend.map((s, i) => (
                            <li key={s.name}><i style={{ background: STATS_COLORS[i] }} aria-hidden />{s.name}</li>
                        ))}
                    </ul>
                )}
            </header>
            {children}
            {table && table.rows.length > 0 && (
                <details className="chart-table">
                    <summary>看数据</summary>
                    <div className="chart-table-scroll">
                        <table>
                            <thead><tr>{table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                            <tbody>
                                {table.rows.map((row, i) => (
                                    <tr key={i}>{row.map((c, k) => <td key={k} className={typeof c === "number" ? "num" : undefined}>{typeof c === "number" ? fmt(c) : c}</td>)}</tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </details>
            )}
        </section>
    );
}

// ---------- 柱状图 ----------

export interface Column {
    /** 横轴上的字 */
    label: string;
    /** 提示里的标题（不写就用 label） */
    title?: string;
    /** 每一组的数，顺序和 series 一样；一组就是一个数 */
    values: number[];
}

/** 容器现在多宽（跟着窗口变） */
function useWidth<T extends HTMLElement>() {
    const ref = useRef<T>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        ro.observe(el);
        setWidth(el.getBoundingClientRect().width);
        return () => ro.disconnect();
    }, []);
    return [ref, width] as const;
}

/** 纵轴刻度：0 起，取 1 / 2 / 5 × 10ⁿ 的整数步长，大概 4 格 */
function niceTicks(max: number): number[] {
    if (max <= 0) return [0, 1];
    const raw = max / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
    const stepInt = Math.max(1, Math.round(step));
    const ticks: number[] = [];
    for (let v = 0; v < max + stepInt; v += stepInt) {
        ticks.push(v);
        if (v >= max) break;
    }
    return ticks;
}

/** 顶上两个角圆、底下直的柱子（叠起来的最上面一段也用它） */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
    const rr = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

const PAD = { top: 12, right: 8, bottom: 26, left: 40 };
const GAP = 2;

/**
 * 柱状图。series 有几组，每根柱子就叠几段（从下往上按 series 的顺序）。
 * 鼠标或键盘停在一根柱子上：这根柱子亮一点，旁边显示这一列每一组的数和合计
 */
export function ColumnChart({ columns, series, height = 220, unit = "局" }: { columns: Column[]; series: Series[]; height?: number; unit?: string }) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [hover, setHover] = useState<{ i: number } | null>(null);
    const tipId = useId();

    const totals = columns.map((c) => c.values.reduce((a, b) => a + b, 0));
    const ticks = niceTicks(Math.max(0, ...totals));
    const top = ticks[ticks.length - 1];
    const plotW = Math.max(0, width - PAD.left - PAD.right);
    const plotH = height - PAD.top - PAD.bottom;
    const slot = columns.length > 0 ? plotW / columns.length : 0;
    const barW = Math.max(2, Math.min(24, slot * 0.64));
    const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
    // 横轴的字隔几个写一个，免得挤在一起（一个字大约 7px 宽，左右留点空）
    const labelW = Math.max(...columns.map((c) => c.label.length), 1) * 7 + 10;
    const every = Math.max(1, Math.ceil(labelW / Math.max(1, slot)));

    const show = (i: number) => setHover({ i });
    // 手机上手指点一下柱子显示提示，手指抬起来不收（不然一闪就没了）；点到图外面才收
    useEffect(() => {
        if (hover === null) return;
        const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setHover(null); };
        document.addEventListener("pointerdown", onDown);
        return () => document.removeEventListener("pointerdown", onDown);
    }, [hover, ref]);
    // 提示框大约 130px 宽，放在柱子正上方；靠近左右两边时往里挪，不出屏幕
    const tipLeft = (i: number) => Math.min(Math.max(PAD.left + slot * i + slot / 2, 70), Math.max(70, width - 70));

    return (
        <div className="chart" ref={ref} style={{ height }} onPointerLeave={(e) => { if (e.pointerType !== "touch") setHover(null); }}>
            {width > 0 && (
                <svg width={width} height={height} role="img" aria-label={`${series.map((s) => s.name).join("、")}，共 ${columns.length} 列`}>
                    {ticks.map((t) => (
                        <g key={t}>
                            <line className="chart-grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
                            <text className="chart-tick" x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{fmt(t)}</text>
                        </g>
                    ))}
                    {columns.map((c, i) => {
                        const cx = PAD.left + slot * i + slot / 2;
                        const x = cx - barW / 2;
                        let acc = 0;
                        const last = c.values.reduce((k, v, j) => (v > 0 ? j : k), -1);
                        const segs = c.values.map((v, j) => {
                            if (v <= 0) return null;
                            const y0 = y(acc), y1 = y(acc + v);
                            acc += v;
                            // 上面还有一段：顶上让出 2px 缝
                            const h = Math.max(0, y0 - y1 - (j === last ? 0 : GAP));
                            const yy = j === last ? y1 : y1 + GAP;
                            return j === last
                                ? <path key={j} d={roundedTop(x, yy, barW, h, 4)} fill={STATS_COLORS[j]} />
                                : <rect key={j} x={x} y={yy} width={barW} height={h} fill={STATS_COLORS[j]} />;
                        });
                        return (
                            <g key={i}>
                                <g className={hover?.i === i ? "chart-col is-hover" : "chart-col"}>{segs}</g>
                                {/* 能点的范围是整条竖着的一格，比柱子大 */}
                                <rect
                                    className="chart-hit" x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH}
                                    tabIndex={0} aria-describedby={hover?.i === i ? tipId : undefined}
                                    aria-label={`${c.title ?? c.label}：${series.map((s, j) => `${s.name} ${c.values[j]}`).join("，")}`}
                                    onPointerEnter={() => show(i)} onPointerDown={() => show(i)} onFocus={() => show(i)}
                                    onBlur={(e) => { if (!ref.current?.contains(e.relatedTarget as Node | null)) setHover(null); }}
                                />
                                {i % every === 0 && (
                                    <text className="chart-tick" x={cx} y={height - 8} textAnchor="middle">{c.label}</text>
                                )}
                            </g>
                        );
                    })}
                    <line className="chart-axis" x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} />
                </svg>
            )}
            {/* 提示框贴着这根柱子的顶上 */}
            {hover && columns[hover.i] && (
                <div id={tipId} role="tooltip" className="chart-tip" style={{ left: tipLeft(hover.i), top: y(totals[hover.i]) - 8 }}>
                    <span className="chart-tip-title">{columns[hover.i].title ?? columns[hover.i].label}</span>
                    {series.length > 1 && series.map((s, j) => (
                        <span key={s.name} className="chart-tip-row">
                            <i style={{ background: STATS_COLORS[j] }} aria-hidden />
                            <b>{fmt(columns[hover.i].values[j])}</b>{s.name}
                        </span>
                    ))}
                    <span className="chart-tip-row chart-tip-total"><b>{fmt(totals[hover.i])}</b>{series.length > 1 ? `合计（${unit}）` : unit}</span>
                </div>
            )}
        </div>
    );
}

// ---------- 横条列表 ----------

export interface BarRow {
    label: string;
    value: number;
    /** 条右边写的字（不写就写 value） */
    text?: string;
    /** 鼠标停上去显示的说明 */
    hint?: string;
}

/** 一行一个：名字、横条、数。条的长度按这一组里最大的那个算 */
export function BarList({ rows, max }: { rows: BarRow[]; max?: number }) {
    const top = max ?? Math.max(1, ...rows.map((r) => r.value));
    return (
        <ul className="bar-list">
            {rows.map((r) => (
                <li key={r.label} title={r.hint}>
                    <span className="bar-label">{r.label}</span>
                    <span className="bar-track"><i style={{ width: `${(r.value / top) * 100}%` }} /></span>
                    <span className="bar-value num">{r.text ?? fmt(r.value)}</span>
                </li>
            ))}
        </ul>
    );
}
