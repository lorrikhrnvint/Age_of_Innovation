// 地图缩略图与交互编辑画布组件（SVG）：
//  - 缩略图模式（compact）：地图工坊卡片、开局设置选择器中毫秒级渲染（纯色六边形 + 水系轮廓 + 运河）
//  - 编辑/大图模式（interactive / textured）：使用现有 7 种高清地形贴图 terrain/*.webp、坐标编号、架桥点预览、违例红线高亮、点击与拖拽刷格
import { useId, useMemo, useRef, type PointerEvent } from "react";
import { parseMap, type HexId, type MapDef } from "@aoi/engine/aoi";
import type { MapAnalysis } from "@aoi/community";
import { TERRAIN_COLOR } from "../../../aoi/colors.ts";
import { assetUrl } from "../../../aoi/assets.ts";
import { HEX_R, HEX_W, boardLabels, facingCorner, hexCenter, hexPoints, outlinePath } from "../../../aoi/mapView.ts";

const TILE_H = HEX_W * (248 / 214);

interface Props {
    def: MapDef;
    /** true 时用 7 色高精度贴图（编辑器画布）；false 时用轻快色块（卡片缩略图） */
    textured?: boolean;
    /** 河流配色："light" 为缩略图纯白底高对比风格；"board" 与试玩/对局棋盘（MapBoard）完全一致 */
    riverTone?: "light" | "board";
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
    /** 触摸屏是否开启手指连续涂色（false 时单指点按涂色、滑动可滚动/平移画布；鼠标始终支持左键拖拽连涂） */
    touchDrag?: boolean;
    className?: string;
}

export function MapPreviewSvg({
    def,
    textured = false,
    riverTone = "light",
    showLabels = false,
    analysis = null,
    showBridges = false,
    showIssues = false,
    canalFirst = null,
    onHexDown,
    onHexEnter,
    touchDrag = false,
    className,
}: Props) {
    const uid = useId().replace(/:/g, "");
    const riverBgId = `mw-river-bg-${uid}`;
    const riverCellId = `mw-river-cell-${uid}`;
    const boardRiver = riverTone === "board";
    // 触摸/鼠标连续涂色状态：使用 elementFromPoint 支持移动端跨格拖拽，点按模式下滑动超过阈值则判为滚动不误触
    const dragRef = useRef<{ active: boolean; pointerId: number | null; lastHex: HexId | null }>({
        active: false, pointerId: null, lastHex: null,
    });
    const tapRef = useRef<{ pointerId: number; hexId: HexId; x: number; y: number; moved: boolean } | null>(null);
    const geo = useMemo(() => {
        try {
            return parseMap(def);
        } catch {
            return null;
        }
    }, [def]);

    const labels = useMemo(() => (geo ? boardLabels(geo) : {}), [geo]);
    const landOutline = useMemo(() => {
        if (geo === null || !boardRiver) return "";
        const landIds = geo.hexes.filter((h) => !h.river).map((h) => h.id);
        return outlinePath(geo, landIds, HEX_R - 0.6);
    }, [geo, boardRiver]);
    const boardOuterOutline = useMemo(() => {
        if (geo === null) return "";
        return outlinePath(geo, geo.hexes.map((h) => h.id), HEX_R - 0.3);
    }, [geo]);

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

    const hexFromTarget = (el: EventTarget | null): HexId | null => {
        if (!(el instanceof Element)) return null;
        const g = el.closest("[data-hex-id]");
        return (g?.getAttribute("data-hex-id") as HexId | null) ?? null;
    };

    const hexAtPoint = (x: number, y: number): HexId | null => {
        const el = document.elementFromPoint(x, y);
        return hexFromTarget(el);
    };

    const endGesture = () => {
        dragRef.current.active = false;
        dragRef.current.pointerId = null;
        dragRef.current.lastHex = null;
        tapRef.current = null;
    };

    const handleSvgPointerDown = interactive ? (e: PointerEvent<SVGSVGElement>) => {
        const isTouch = e.pointerType === "touch";
        if (!isTouch && e.button !== 0) return;
        const hexId = hexFromTarget(e.target);
        if (hexId === null) return;
        if (isTouch && !touchDrag) {
            // 手机点按模式：不阻止浏览器原生滚动/平移，抬起时未滑动才落笔
            tapRef.current = { pointerId: e.pointerId, hexId, x: e.clientX, y: e.clientY, moved: false };
            return;
        }
        e.preventDefault();
        dragRef.current = { active: true, pointerId: e.pointerId, lastHex: hexId };
        onHexDown?.(hexId);
    } : undefined;

    const handleSvgPointerMove = interactive ? (e: PointerEvent<SVGSVGElement>) => {
        const tap = tapRef.current;
        if (tap !== null && tap.pointerId === e.pointerId) {
            if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap.moved = true;
            return;
        }
        const drag = dragRef.current;
        if (!drag.active || drag.pointerId !== e.pointerId) return;
        if (e.pointerType !== "touch" && (e.buttons & 1) === 0) {
            endGesture();
            return;
        }
        const hexId = e.pointerType === "touch" ? hexAtPoint(e.clientX, e.clientY) : hexFromTarget(e.target);
        if (hexId !== null && hexId !== drag.lastHex) {
            drag.lastHex = hexId;
            onHexEnter?.(hexId);
        }
    } : undefined;

    const handleSvgPointerUp = interactive ? (e: PointerEvent<SVGSVGElement>) => {
        const tap = tapRef.current;
        if (tap !== null && tap.pointerId === e.pointerId) {
            if (!tap.moved) onHexDown?.(tap.hexId);
            tapRef.current = null;
        }
        if (dragRef.current.pointerId === e.pointerId) endGesture();
    } : undefined;

    const svgClass = [
        "map-svg-preview",
        interactive && !touchDrag ? "is-touch-pan" : "",
        className ?? "",
    ].filter(Boolean).join(" ");

    return (
        <svg
            className={svgClass}
            viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
            role="img"
            aria-label={`${def.name} 地图预览`}
            onContextMenu={interactive ? (e) => e.preventDefault() : undefined}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={interactive ? endGesture : undefined}
            onPointerLeave={interactive ? (e) => { if (e.pointerType !== "touch") endGesture(); } : undefined}
        >
            {boardRiver && (
                <defs>
                    <linearGradient id={riverBgId} x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#1b4d5f" />
                        <stop offset="50%" stopColor="#276e83" />
                        <stop offset="100%" stopColor="#184556" />
                    </linearGradient>
                    <linearGradient id={riverCellId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#3595ae" />
                        <stop offset="100%" stopColor="#216c84" />
                    </linearGradient>
                </defs>
            )}

            <rect
                x={vbX}
                y={vbY}
                width={vbW}
                height={vbH}
                rx={textured ? 14 : 8}
                fill={boardRiver ? `url(#${riverBgId})` : "#ffffff"}
            />
            {boardRiver && (
                <g pointerEvents="none">
                    {/* 原版地图外框风格：深木褐外缘 + 古铜描边 + 柔和内金线 */}
                    <rect
                        x={vbX + 2}
                        y={vbY + 2}
                        width={vbW - 4}
                        height={vbH - 4}
                        rx={12}
                        fill="none"
                        stroke="#4a3520"
                        strokeWidth={4}
                    />
                    <rect
                        x={vbX + 4}
                        y={vbY + 4}
                        width={vbW - 8}
                        height={vbH - 8}
                        rx={10}
                        fill="none"
                        stroke="#8c6a43"
                        strokeWidth={2}
                    />
                    <rect
                        x={vbX + 6.5}
                        y={vbY + 6.5}
                        width={vbW - 13}
                        height={vbH - 13}
                        rx={8}
                        fill="none"
                        stroke="rgba(235, 212, 162, 0.38)"
                        strokeWidth={1}
                    />
                </g>
            )}

            {/* 底层：先画河流格再画陆地格，确保白底缩略图蓝色虚线只分割河格、不被陆地实边杂叠 */}
            <g>
                {[...geo.hexes.filter((h) => h.river), ...geo.hexes.filter((h) => !h.river)].map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const pts = hexPoints(c.x, c.y, HEX_R - 0.6);
                    const isCanalStart = canalFirst === h.id;
                    const riverIssue = showIssues && analysis?.riverDegreeViolations.includes(h.id);
                    const no1Spade = showIssues && analysis?.no1SpadeHexes.includes(h.id);
                    return (
                        <g
                            key={h.id}
                            data-hex-id={h.id}
                            className={interactive ? "mw-hex is-interactive" : "mw-hex"}
                        >
                            {h.river ? (
                                <>
                                    <polygon
                                        points={pts}
                                        fill={boardRiver ? `url(#${riverCellId})` : "#ffffff"}
                                        stroke={
                                            isCanalStart ? (boardRiver ? "#e0b3ff" : "#7c3aed")
                                                : riverIssue ? (boardRiver ? "#f59e0b" : "#d97706")
                                                    : boardRiver ? "rgba(190,238,248,0.22)" : "#3b96d6"
                                        }
                                        strokeWidth={isCanalStart ? (boardRiver ? 3.5 : 4) : riverIssue ? (boardRiver ? 3 : 3.2) : boardRiver ? 1.1 : 2.2}
                                        strokeDasharray={!boardRiver && !isCanalStart && !riverIssue ? "7 5" : undefined}
                                    />
                                    {boardRiver && (
                                        <path
                                            d={`M ${(c.x - 14).toFixed(1)} ${(c.y - 2).toFixed(1)} Q ${(c.x - 5).toFixed(1)} ${(c.y - 8).toFixed(1)} ${(c.x + 4).toFixed(1)} ${(c.y - 2).toFixed(1)} T ${(c.x + 15).toFixed(1)} ${(c.y - 2).toFixed(1)}`}
                                            fill="none"
                                            stroke="rgba(215,248,255,0.22)"
                                            strokeWidth={1.5}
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
                                        stroke={no1Spade ? "#f59e0b" : boardRiver ? "rgba(247,242,226,0.88)" : "rgba(28,32,38,0.76)"}
                                        strokeWidth={no1Spade ? 2.6 : textured ? 1.8 : 1.5}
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
                                    fontWeight={600}
                                    fill={isCanalStart ? (boardRiver ? "#f3e8ff" : "#4c1d95") : boardRiver ? "rgba(220,248,255,0.72)" : "rgba(10,56,78,0.78)"}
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

            {/* 编辑页原版地图外边界与水陆岸线（深色礁岩描边 + 象牙白内缘 + 版图外轮廓古铜金框） */}
            {boardRiver && landOutline !== "" && (
                <g pointerEvents="none">
                    <path
                        d={landOutline}
                        fill="none"
                        stroke="rgba(16, 24, 28, 0.72)"
                        strokeWidth={4.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d={landOutline}
                        fill="none"
                        stroke="rgba(247, 242, 226, 0.9)"
                        strokeWidth={1.9}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </g>
            )}
            {boardRiver && boardOuterOutline !== "" && (
                <g pointerEvents="none">
                    <path
                        d={boardOuterOutline}
                        fill="none"
                        stroke="rgba(34, 24, 14, 0.78)"
                        strokeWidth={5.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d={boardOuterOutline}
                        fill="none"
                        stroke="#a88352"
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </g>
            )}

            {/* 白底缩略图：仅版图最外边界用粗金线 */}
            {!boardRiver && boardOuterOutline !== "" && (
                <g pointerEvents="none">
                    <path
                        d={boardOuterOutline}
                        fill="none"
                        stroke="rgba(86, 56, 10, 0.55)"
                        strokeWidth={5.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d={boardOuterOutline}
                        fill="none"
                        stroke="#e2b448"
                        strokeWidth={3.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </g>
            )}

            {/* 架桥点预览层 */}
            {showBridges && analysis && (
                <g pointerEvents="none">
                    {analysis.bridgePairs.map(([a, b]) => {
                        const ha = geo.byId[a], hb = geo.byId[b];
                        if (!ha || !hb) return null;
                        const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                        const p1 = facingCorner(ca, cb), p2 = facingCorner(cb, ca);
                        return (
                            <g key={`${a}-${b}`}>
                                <line
                                    x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                                    stroke="rgba(14, 24, 36, 0.55)"
                                    strokeWidth={textured ? 6.2 : 4}
                                    strokeLinecap="round"
                                />
                                <line
                                    x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                                    stroke="#fde047"
                                    strokeWidth={textured ? 3.8 : 2.4}
                                    strokeLinecap="round"
                                    strokeDasharray="5 4"
                                />
                            </g>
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
