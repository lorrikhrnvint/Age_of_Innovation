// 地图缩略图与交互编辑画布组件（SVG）：
//  - 缩略图模式（compact）：地图工坊卡片、开局设置选择器中毫秒级渲染（纯色六边形 + 水系轮廓 + 运河）
//  - 编辑/大图模式（interactive / textured）：使用现有 7 种高清地形贴图 terrain/*.webp、坐标编号、架桥点预览、违例红线高亮、点击与拖拽刷格
import { useMemo } from "react";
import { parseMap, type HexId, type MapDef } from "@aoi/engine/aoi";
import type { MapAnalysis } from "@aoi/community";
import { TERRAIN_COLOR } from "../../../aoi/colors.ts";
import { assetUrl } from "../../../aoi/assets.ts";
import { HEX_R, HEX_W, boardLabels, facingCorner, hexCenter, hexPoints } from "../../../aoi/mapView.ts";

const TILE_H = HEX_W * (248 / 214);

interface Props {
    def: MapDef;
    /** true 时用 7 色高精度贴图（编辑器画布）；false 时用轻快色块（卡片缩略图） */
    textured?: boolean;
    /** 显示版图坐标编号（A1, A2…） */
    showLabels?: boolean;
    /** 体检结果：用于在编辑器里按开关高亮同色相邻红线、架桥点、河道违例 */
    analysis?: MapAnalysis | null;
    showBridges?: boolean;
    showIssues?: boolean;
    /** 运河编辑模式下选中的第一个河流格 */
    canalFirst?: HexId | null;
    /** 交互回调：点击或拖拽经过某格 */
    onHexDown?: (id: HexId) => void;
    onHexEnter?: (id: HexId) => void;
    className?: string;
}

export function MapPreviewSvg({
    def,
    textured = false,
    showLabels = false,
    analysis = null,
    showBridges = false,
    showIssues = false,
    canalFirst = null,
    onHexDown,
    onHexEnter,
    className,
}: Props) {
    const geo = useMemo(() => {
        try {
            return parseMap(def);
        } catch {
            return null;
        }
    }, [def]);

    const labels = useMemo(() => (geo ? boardLabels(geo) : {}), [geo]);

    if (geo === null || geo.hexes.length === 0) {
        return <div className={className}>地图格式无法预览</div>;
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const h of geo.hexes) {
        const c = hexCenter(h.row, h.col);
        if (c.x - HEX_W / 2 < minX) minX = c.x - HEX_W / 2;
        if (c.x + HEX_W / 2 > maxX) maxX = c.x + HEX_W / 2;
        if (c.y - HEX_R < minY) minY = c.y - HEX_R;
        if (c.y + HEX_R > maxY) maxY = c.y + HEX_R;
    }
    const pad = textured ? 18 : 12;
    const vbX = minX - pad;
    const vbY = minY - pad;
    const vbW = maxX - minX + pad * 2;
    const vbH = maxY - minY + pad * 2;

    const issueHexSet = useMemo(() => {
        const s = new Set<HexId>();
        if (showIssues && analysis) {
            for (const h of analysis.riverDegreeViolations) s.add(h);
            for (const h of analysis.no1SpadeHexes) s.add(h);
        }
        return s;
    }, [showIssues, analysis]);

    const interactive = onHexDown !== undefined;

    return (
        <svg
            className={className ? `map-svg-preview ${className}` : "map-svg-preview"}
            viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
            role="img"
            aria-label={`${def.name} 地图预览`}
            onContextMenu={interactive ? (e) => e.preventDefault() : undefined}
        >
            <defs>
                <linearGradient id="mw-river-bg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#1b556b" />
                    <stop offset="50%" stopColor="#26778f" />
                    <stop offset="100%" stopColor="#1a4e63" />
                </linearGradient>
                <linearGradient id="mw-river-cell" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3595ae" />
                    <stop offset="100%" stopColor="#1f6a82" />
                </linearGradient>
            </defs>

            <rect x={vbX} y={vbY} width={vbW} height={vbH} rx={textured ? 14 : 8} fill="url(#mw-river-bg)" />

            {/* 底层：所有格子 */}
            <g>
                {geo.hexes.map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const pts = hexPoints(c.x, c.y, HEX_R - 0.6);
                    const isCanalStart = canalFirst === h.id;
                    const riverIssue = showIssues && analysis?.riverDegreeViolations.includes(h.id);
                    const no1Spade = showIssues && analysis?.no1SpadeHexes.includes(h.id);
                    return (
                        <g
                            key={h.id}
                            className={interactive ? "mw-hex is-interactive" : "mw-hex"}
                            onPointerDown={onHexDown ? (e) => {
                                if (e.button !== 0) return;
                                e.preventDefault();
                                onHexDown(h.id);
                            } : undefined}
                            onPointerEnter={onHexEnter ? (e) => {
                                if (e.buttons === 1) onHexEnter(h.id);
                            } : undefined}
                        >
                            {h.river ? (
                                <>
                                    <polygon
                                        points={pts}
                                        fill="url(#mw-river-cell)"
                                        stroke={isCanalStart ? "#e0b3ff" : riverIssue ? "#f59e0b" : "rgba(180,235,248,0.28)"}
                                        strokeWidth={isCanalStart ? 3.5 : riverIssue ? 3 : 1.1}
                                    />
                                    {textured && (
                                        <path
                                            d={`M ${(c.x - 14).toFixed(1)} ${(c.y - 3).toFixed(1)} Q ${(c.x - 4).toFixed(1)} ${(c.y - 9).toFixed(1)} ${(c.x + 4).toFixed(1)} ${(c.y - 3).toFixed(1)} T ${(c.x + 15).toFixed(1)} ${(c.y - 3).toFixed(1)}`}
                                            fill="none"
                                            stroke="rgba(210,245,255,0.22)"
                                            strokeWidth={1.6}
                                            strokeLinecap="round"
                                        />
                                    )}
                                </>
                            ) : (
                                <>
                                    {textured ? (
                                        <image
                                            href={assetUrl("terrain", h.terrain!)}
                                            x={c.x - HEX_W / 2}
                                            y={c.y - TILE_H / 2}
                                            width={HEX_W}
                                            height={TILE_H}
                                            preserveAspectRatio="none"
                                        />
                                    ) : (
                                        <polygon points={pts} fill={TERRAIN_COLOR[h.terrain!]} />
                                    )}
                                    <polygon
                                        points={pts}
                                        fill="none"
                                        stroke={no1Spade ? "#f59e0b" : "rgba(247,242,226,0.88)"}
                                        strokeWidth={no1Spade ? 2.6 : textured ? 1.8 : 1.3}
                                    />
                                </>
                            )}
                            {showLabels && !h.river && (
                                <text
                                    className="mw-hex-label"
                                    x={c.x}
                                    y={c.y - HEX_R * 0.56}
                                    textAnchor="middle"
                                    fontSize={12.5}
                                    fontWeight={700}
                                >
                                    {labels[h.id]}
                                </text>
                            )}
                            {showLabels && h.river && interactive && (
                                <text
                                    x={c.x}
                                    y={c.y + 4}
                                    textAnchor="middle"
                                    fontSize={10}
                                    fill={isCanalStart ? "#f3e8ff" : "rgba(215,244,255,0.55)"}
                                    pointerEvents="none"
                                >
                                    {h.id}
                                </text>
                            )}
                            {issueHexSet.has(h.id) && <title>{riverIssue ? "河道度数不在 1~3 之间" : "该格没有 1 铲可达的陆地邻居"}</title>}
                        </g>
                    );
                })}
            </g>

            {/* 架桥点预览层 */}
            {showBridges && analysis && (
                <g pointerEvents="none">
                    {analysis.bridgePairs.map(([a, b]) => {
                        const ha = geo.byId[a], hb = geo.byId[b];
                        if (!ha || !hb) return null;
                        const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                        const p1 = facingCorner(ca, cb), p2 = facingCorner(cb, ca);
                        return (
                            <line
                                key={`${a}-${b}`}
                                x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                                stroke="rgba(255, 240, 175, 0.85)"
                                strokeWidth={textured ? 4.2 : 2.6}
                                strokeLinecap="round"
                                strokeDasharray="5 4"
                            />
                        );
                    })}
                </g>
            )}

            {/* 运河层（船扩紫色木桥） */}
            {geo.canals.length > 0 && (
                <g pointerEvents="none">
                    {geo.canals.map(([a, b], i) => {
                        const ha = geo.byId[a], hb = geo.byId[b];
                        if (!ha || !hb) return null;
                        const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                        const mx = (ca.x + cb.x) / 2, my = (ca.y + cb.y) / 2;
                        const angle = (Math.atan2(cb.y - ca.y, cb.x - ca.x) * 180) / Math.PI;
                        const len = HEX_R + 10;
                        return (
                            <g key={i} transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${angle.toFixed(1)})`}>
                                <rect x={-len / 2} y={-5} width={len} height={10} rx={2.5} fill="#8b5cf6" stroke="#1e1033" strokeWidth={1.2} />
                            </g>
                        );
                    })}
                </g>
            )}

            {/* 同色相邻红线警告层 */}
            {showIssues && analysis && analysis.sameColorPairs.length > 0 && (
                <g pointerEvents="none">
                    {analysis.sameColorPairs.map(([a, b]) => {
                        const ha = geo.byId[a], hb = geo.byId[b];
                        if (!ha || !hb) return null;
                        const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                        return (
                            <g key={`${a}-${b}`}>
                                <line x1={ca.x} y1={ca.y} x2={cb.x} y2={cb.y} stroke="#ef4444" strokeWidth={5} strokeLinecap="round" />
                                <circle cx={(ca.x + cb.x) / 2} cy={(ca.y + cb.y) / 2} r={8} fill="#ef4444" stroke="#fff" strokeWidth={1.6} />
                            </g>
                        );
                    })}
                </g>
            )}
        </svg>
    );
}
