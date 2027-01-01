import { allLockedHexes, bridgeSpots, dockHexes, shipsOf as shipsEnabledOf, type GameState, type HexId, type MapGeometry, type PlayerState, type Seat } from "@aoi/engine/aoi";
import { beansOfState, seerOfHex, towersOfState } from "@aoi/community";
import { TERRAIN_COLOR, shade } from "./colors.ts";
import { assetUrl, reportMissing } from "./assets.ts";
import { STRUCTURE_NAME, TERRAIN_NAME, BOOK_NAME } from "./labels.ts";
import "./boards.css";
import { BOARD_PX, HEX_R, HEX_W, boardLabels, boardOf, facingCorner, hexCenter, hexPoints, isOfficialMap, mapCanvasKind, outlinePath, type ReachableHex } from "./mapView.ts";
import { useChangedHexes } from "./anim.tsx";
import { Annex, Piece, Scholar, pieceSprite } from "./pieces.tsx";

/** 地形图是 214 × 248 像素，宽对齐格子宽度，高按比例 */
const TILE_H = HEX_W * (248 / 214);

/** 桥两头伸进格子里多长（SVG 单位；一格的半径是 40） */
const BRIDGE_OVERHANG = 5;

interface Props {
    geo: MapGeometry;
    state: GameState;
    name: (seat: Seat) => string;
    /** 正在查看谁：TA 能到达的空格画虚线框，写上要几铲（要飞过去的写"飞"） */
    reach: ReachableHex[];
    /** 现在可以点的格子（放初始工坊、用免费铲子、建桥），画象牙白实线框；隔河组城时是能用的河流格 */
    targets: Set<HexId>;
    selected: HexId | null;
    /** 点了一个陆地格 */
    onHexClick: (id: HexId) => void;
    /** 船扩：船只移动时选中的那艘船，以及它还能免费走到的格（浅黄）、要付 1 点能量才能到的格（浅白） */
    shipPick?: { ship: number; free: HexId[]; power: HexId[] } | null;
    /** 船扩：这次可以点着选的自己的船（船只移动时） */
    shipHits?: { seat: Seat; ships: number[] };
    /** 点了一艘自己的帆船 */
    onShipClick?: (ship: number) => void;
    /** 船扩：亮着的河流格是不是"帆船下水"的落点（是的话提示语写下水，不写隔河组城） */
    shipPlaceTargets?: boolean;
}

/**
 * 地图：底图是一整张地图贴图（地形、河流、格子编号都画在上面），BOARD（boardOf）记的是它在 SVG 坐标里的位置。
 * 改造过的格子盖上新地形的图；上面再摆建筑、桥、城市轮廓，以及"能到哪里""现在能点哪里"的提示框
 */
export function MapBoard({ geo, state, name, reach, targets, selected, onHexClick, shipPick, shipHits, onShipClick, shipPlaceTargets }: Props) {
    const labels = boardLabels(geo);
    const BOARD = boardOf(geo);
    const isCustom = !isOfficialMap(geo.id);
    const canvasKind = mapCanvasKind(geo);
    const mapUrl = assetUrl("board", BOARD.image);
    const reachById = new Map(reach.map((r) => [r.id, r]));
    const land = geo.hexes.filter((h) => !h.river);
    const rivers = geo.hexes.filter((h) => h.river);
    const customLandOutline = isCustom ? outlinePath(geo, land.map((h) => h.id), HEX_R - 0.5) : "";
    const customOuterOutline = isCustom ? outlinePath(geo, geo.hexes.map((h) => h.id), HEX_R - 0.3) : "";
    // 自制/随机地图：计算所有合法架桥点，用于在水岸绘制与官方版图类似的浅色石桥墩提示
    const customBridgePairs: [HexId, HexId][] = [];
    if (isCustom) {
        for (const h of land) {
            for (const to of bridgeSpots(geo, h.id)) {
                if (h.id < to) customBridgePairs.push([h.id, to]);
            }
        }
    }
    // 自制/随机地图：水系背景板只盖住中间六边形区域，严格保留左侧回合轨（含小图双人中立格）与底部行动栏
    const sx = BOARD.w / BOARD_PX.w;
    const sy = BOARD.h / BOARD_PX.h;
    const basinX = BOARD.x + (canvasKind === "aoi-small" ? 240 : 182) * sx;
    const basinY = BOARD.y + 8 * sy;
    const basinW = BOARD.x + BOARD.w - basinX - 6 * sx;
    const basinH = BOARD.y + 872 * sy - basinY;
    const color = (seat: Seat) => TERRAIN_COLOR[state.players[seat].homeTerrain];
    /** 某个人的船在哪几格（船号 + 格） */
    const shipsOf = (seat: Seat) => Object.entries(state.players[seat]?.shipPos ?? {})
        .map(([k, hex]) => ({ ship: Number(k), hex }))
        .sort((a, b) => a.ship - b.ship);
    // 船扩：每格上有谁在停船（一格里可能并排停好几艘）；贸易标记是各家放在别人建筑头顶的那一格
    const shipsHere = new Map<HexId, { seat: Seat; ship: number }[]>();
    for (const p of state.players) {
        for (const [k, hex] of Object.entries(p.shipPos ?? {})) {
            const list = shipsHere.get(hex) ?? [];
            list.push({ seat: p.seat, ship: Number(k) });
            shipsHere.set(hex, list);
        }
    }
    const dockOwner = new Map<HexId, PlayerState>();
    if (shipsEnabledOf(state)) {
        for (const p of state.players) {
            for (const hex of dockHexes(state, p)) dockOwner.set(hex, p);
        }
    }
    // 这一步里变了的格子：闪一下；新建筑落下来、新地形淡入
    const justChanged = useChangedHexes(state);

    return (
        <svg
            className="mapboard"
            viewBox={`${BOARD.x} ${BOARD.y} ${BOARD.w} ${BOARD.h}`}
            role="group"
            aria-label={`${geo.name}，${land.length} 个陆地格。点格子看详情`}
        >
            {/* 第 1 层：底图。官方地图自带全部地形与河道；自制/随机地图复用左侧回合轨与底部行动栏外框，中间铺程序化水系与高清地形贴图 */}
            {isCustom && (
                <defs>
                    <linearGradient id="custom-basin-grad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#1b4d5f" />
                        <stop offset="50%" stopColor="#276e83" />
                        <stop offset="100%" stopColor="#184556" />
                    </linearGradient>
                    <linearGradient id="custom-river-hex" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#3595ae" />
                        <stop offset="100%" stopColor="#216c84" />
                    </linearGradient>
                </defs>
            )}
            <image
                href={mapUrl} x={BOARD.x} y={BOARD.y} width={BOARD.w} height={BOARD.h}
                preserveAspectRatio="none" onError={() => reportMissing(mapUrl)}
            />
            {isCustom && (
                <g aria-hidden className="custom-map-backdrop">
                    <rect
                        x={basinX} y={basinY} width={basinW} height={basinH} rx={12}
                        fill="url(#custom-basin-grad)" stroke="#4a3520" strokeWidth={4}
                    />
                    <rect
                        x={basinX + 2} y={basinY + 2} width={basinW - 4} height={basinH - 4} rx={10}
                        fill="none" stroke="#8c6a43" strokeWidth={2}
                    />
                    <rect
                        x={basinX + 4.5} y={basinY + 4.5} width={basinW - 9} height={basinH - 9} rx={8}
                        fill="none" stroke="rgba(235, 212, 162, 0.38)" strokeWidth={1}
                    />
                    {/* 程序化河流格 + 柔和波纹 */}
                    {rivers.map((h) => {
                        const c = hexCenter(h.row, h.col);
                        return (
                            <g key={h.id}>
                                <polygon
                                    points={hexPoints(c.x, c.y, HEX_R - 0.5)}
                                    fill="url(#custom-river-hex)"
                                    stroke="rgba(190,238,248,0.22)"
                                    strokeWidth={1.1}
                                />
                                <path
                                    d={`M ${(c.x - 14).toFixed(1)} ${(c.y - 2).toFixed(1)} Q ${(c.x - 5).toFixed(1)} ${(c.y - 8).toFixed(1)} ${(c.x + 4).toFixed(1)} ${(c.y - 2).toFixed(1)} T ${(c.x + 15).toFixed(1)} ${(c.y - 2).toFixed(1)}`}
                                    fill="none"
                                    stroke="rgba(215,248,255,0.22)"
                                    strokeWidth={1.5}
                                    strokeLinecap="round"
                                />
                            </g>
                        );
                    })}
                    {/* 合法架桥点：在两岸相对尖角处画低调石桥墩标记，视觉上对齐官方版图 */}
                    {customBridgePairs.map(([a, b]) => {
                        const ha = geo.byId[a], hb = geo.byId[b];
                        const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                        const p1 = facingCorner(ca, cb), p2 = facingCorner(cb, ca);
                        const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
                        const angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
                        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                        return (
                            <g key={`${a}-${b}`} transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${angle.toFixed(1)})`} opacity={0.55}>
                                <rect x={-len / 2 - 2} y={-4} width={6} height={8} rx={1.5} fill="#c4bba8" stroke="#3c342a" strokeWidth={0.9} />
                                <rect x={len / 2 - 4} y={-4} width={6} height={8} rx={1.5} fill="#c4bba8" stroke="#3c342a" strokeWidth={0.9} />
                                <line x1={-len / 2 + 5} y1={0} x2={len / 2 - 5} y2={0} stroke="rgba(235,226,204,0.45)" strokeWidth={1.4} strokeDasharray="3 3" />
                            </g>
                        );
                    })}
                </g>
            )}

            {/* 第 2 层：陆地格。官方地图只在改造后盖新图；自制/随机地图所有陆地格直接铺高清地形贴图并写上坐标编号 */}
            <g>
                {land.map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const hs = state.hexes[h.id];
                    const terrain = hs ? hs.terrain : h.terrain!;
                    const changed = terrain !== h.terrain;
                    const drawTile = isCustom || changed;
                    const second = hs?.second ? ` + ${name(hs.second.owner)}的${hs.second.outpost ? "外派" : ""}${STRUCTURE_NAME[hs.second.type]}` : "";
                    const owner = hs?.structure ? `，${name(hs.structure.owner)}的${hs.structure.outpost ? "外派" : ""}${STRUCTURE_NAME[hs.structure.type]}${second}`
                        : hs?.chrono !== undefined ? `，${name(hs.chrono)}的时间旅行板块` : "";
                    const title = `${labels[h.id]}：${TERRAIN_NAME[terrain]}${changed ? `（原来是${TERRAIN_NAME[h.terrain!]}）` : ""}${owner}`;
                    const url = assetUrl("terrain", terrain);
                    return (
                        <g
                            key={h.id}
                            data-hex={h.id}
                            className="hex-cell"
                            onClick={() => onHexClick(h.id)}
                            tabIndex={0}
                            role="button"
                            aria-label={title}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onHexClick(h.id); }
                            }}
                        >
                            <title>{`${title}。引擎编号 ${h.id}`}</title>
                            {drawTile && (
                                <>
                                    <image
                                        key={terrain}
                                        className={changed && justChanged.has(h.id) ? "terrain-in" : undefined}
                                        href={url} x={c.x - HEX_W / 2} y={c.y - TILE_H / 2} width={HEX_W} height={TILE_H}
                                        preserveAspectRatio="none" onError={() => reportMissing(url)}
                                    />
                                    {isCustom && (
                                        <polygon
                                            points={hexPoints(c.x, c.y, HEX_R - 0.5)}
                                            fill="none"
                                            stroke="rgba(247,242,226,0.88)"
                                            strokeWidth={1.7}
                                            pointerEvents="none"
                                        />
                                    )}
                                    <text className="hex-label-board" x={c.x} y={c.y - BOARD.labelDy}>{labels[h.id]}</text>
                                </>
                            )}
                            <polygon className="hex-hit" points={hexPoints(c.x, c.y, HEX_R)} />
                        </g>
                    );
                })}
            </g>

            {/* 第 2.5 层：自制/随机地图水陆岸线与版图外边界（与地图工坊编辑页完全一致） */}
            {isCustom && customLandOutline !== "" && (
                <g aria-hidden pointerEvents="none">
                    <path
                        d={customLandOutline}
                        fill="none"
                        stroke="rgba(16, 24, 28, 0.72)"
                        strokeWidth={4.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d={customLandOutline}
                        fill="none"
                        stroke="rgba(247, 242, 226, 0.9)"
                        strokeWidth={1.9}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </g>
            )}
            {isCustom && customOuterOutline !== "" && (
                <g aria-hidden pointerEvents="none">
                    <path
                        d={customOuterOutline}
                        fill="none"
                        stroke="rgba(34, 24, 14, 0.78)"
                        strokeWidth={5.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d={customOuterOutline}
                        fill="none"
                        stroke="#a88352"
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </g>
            )}

            {/* 第 3 层：城市轮廓。深色粗线 + 中间一道金线。隔河组成的城市（宫殿板块 14）把那格河也圈进去 */}
            <g aria-hidden className="city-outline">
                {state.cities.map((city) => {
                    const d = outlinePath(geo, city.river === undefined ? city.hexes : [...city.hexes, city.river], HEX_R - 2.5);
                    return (
                        <g key={city.id}>
                            <title>{`${name(city.owner)}的城市`}</title>
                            <path d={d} stroke="rgba(20,16,10,.85)" strokeWidth={6.5} />
                            <path d={d} stroke="#F0CF73" strokeWidth={2.6} />
                        </g>
                    );
                })}
            </g>

            {/* 第 4 层：可达范围。白色虚线框 + 要几铲 */}
            <g aria-hidden className="reach">
                {land.filter((h) => reachById.has(h.id)).map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const { spades, flight, tunnel } = reachById.get(h.id)!;
                    const text = spades === 0 ? "可建" : `${spades} 铲`;
                    return (
                        <g key={h.id} data-hex={h.id}>
                            <polygon points={hexPoints(c.x, c.y, HEX_R * 0.84)} />
                            <text x={c.x} y={c.y + HEX_R * 0.12}>{flight ? `飞·${text}` : tunnel ? `隧·${text}` : text}</text>
                        </g>
                    );
                })}
            </g>

            {/* 第 4.5 层：运河（82 版）。一条紫色木板桥，和桥一样大，架在 E7、E8 中间那条边上：
                它把 E7/E8 上方那条河（D10）和下面那条河（F10）连起来，船在两头之间走 1 格就到。
                它不算谁的桥，也不挡 E7 与 E8 相邻 */}
            <g aria-hidden className="canal">
                {(shipsEnabledOf(state) ? (geo.canals ?? []) : []).map(([a, b], i) => {
                    const ca = hexCenter(geo.byId[a].row, geo.byId[a].col);
                    const cb = hexCenter(geo.byId[b].row, geo.byId[b].col);
                    const mx = (ca.x + cb.x) / 2, my = (ca.y + cb.y) / 2;
                    const angle = (Math.atan2(cb.y - ca.y, cb.x - ca.x) * 180) / Math.PI;
                    // 和桥一样大：一格边长（HEX_R）+ 两头各伸出去 BRIDGE_OVERHANG，宽也和桥一样 10
                    const len = HEX_R + 2 * BRIDGE_OVERHANG;
                    const w = 10;
                    return (
                        <g key={i} transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${angle.toFixed(1)})`}>
                            <title>{`运河：${labels[a]} ↔ ${labels[b]}（走 1 格就到，不算桥）`}</title>
                            <rect x={-len / 2 + 1.5} y={-4} width={len} height={9} rx={2.5} fill="rgba(0,0,0,.45)" />
                            <rect
                                x={-len / 2} y={-w / 2} width={len} height={w} rx={2.5}
                                fill="#7B4DB0" stroke="#21102F" strokeWidth={1}
                            />
                            <line x1={-len / 2 + 3} y1={-2.6} x2={len / 2 - 3} y2={-2.6} stroke="rgba(255,255,255,.35)" strokeWidth={1.2} />
                        </g>
                    );
                })}
            </g>

            {/* 第 5 层：桥。一块木板，从一格朝着另一格的那个角，搭到另一格朝回来的那个角（两个角正好隔一条河） */}
            <g>
                {state.bridges.map((b, i) => {
                    const ha = geo.byId[b.a], hb = geo.byId[b.b];
                    const ca = hexCenter(ha.row, ha.col), cb = hexCenter(hb.row, hb.col);
                    const a = facingCorner(ca, cb), z = facingCorner(cb, ca);
                    const mx = (a.x + z.x) / 2, my = (a.y + z.y) / 2;
                    const angle = (Math.atan2(z.y - a.y, z.x - a.x) * 180) / Math.PI;
                    // 两头各往格子里多伸一点，看起来是搭在两岸上
                    const len = Math.hypot(z.x - a.x, z.y - a.y) + 2 * BRIDGE_OVERHANG;
                    const c = color(b.owner);
                    // 白桥（创新板块"老桥"）：白色木板，描主人的颜色，中间一个紫色圆点（1 点能量值）
                    const white = b.neutral === true;
                    return (
                        <g key={i} transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${angle.toFixed(1)})`} className="bridge">
                            <title>{`${name(b.owner)}的${white ? "白桥（不占名额）" : "桥"}：${labels[b.a]} — ${labels[b.b]}`}</title>
                            <rect x={-len / 2 + 1.5} y={-4} width={len} height={9} rx={2.5} fill="rgba(0,0,0,.45)" />
                            <rect x={-len / 2} y={-5.5} width={len} height={10} rx={2.5} fill={white ? "#F4F0E6" : c} stroke={white ? c : "rgba(0,0,0,.65)"} strokeWidth={white ? 2.2 : 1} />
                            <line x1={-len / 2 + 3} y1={-2.6} x2={len / 2 - 3} y2={-2.6} stroke="rgba(255,255,255,.35)" strokeWidth={1.2} />
                            {/* 白桥中间一个紫色圆点：组城时这座桥算 1 点能量值（和能量指示物同色） */}
                            {white && <circle cx={0} cy={-0.5} r={3.4} fill="#7B4DB0" stroke="#21102F" strokeWidth={0.8} />}
                        </g>
                    );
                })}
            </g>

            {/* 第 6 层：建筑 */}
            <g aria-hidden>
                {land.map((h) => {
                    const hex = state.hexes[h.id];
                    const first = hex?.structure;
                    if (!first) return null;
                    // 一格两座（改造家拆出来的）：左右错开、缩小一点，两座都画出来
                    const pieces = hex?.second === undefined ? [first] : [first, hex.second];
                    const c = hexCenter(h.row, h.col);
                    // key 里带上建筑种类：升级时换成一个新元素，新建筑从上面落下来
                    return (
                        <g key={`${h.id}-${first.type}-${hex?.second?.type ?? ""}`} className={justChanged.has(h.id) ? "piece-drop" : undefined}>
                            {pieces.map((s, i) => {
                                const dx = pieces.length === 1 ? 0 : i === 0 ? -9 : 9;
                                const dy = pieces.length === 1 ? 0 : i === 0 ? -4 : 5;
                                const x = c.x + dx;
                                const y = c.y + 2 + dy;
                                return (
                                    <g key={i}>
                                        {/* 中立建筑是浅色木头，下面垫一圈主人的颜色 */}
                                        {s.neutral && <ellipse cx={x} cy={y + 12} rx={17} ry={5.5} fill={color(s.owner)} stroke="rgba(0,0,0,.5)" />}
                                        <Piece type={s.type} color={s.neutral ? undefined : color(s.owner)} x={x} y={y} scale={pieces.length === 1 ? 1.45 : 1.12} />
                                        {/* 附楼：学者当附楼（点豆宫殿）画玩家颜色的小学者，普通附楼画紫色楔形块 */}
                                        {s.annex && (s.scholarAnnex
                                            ? <Scholar color={color(s.owner)} x={x + 17} y={y + 15} h={20} />
                                            : <Annex x={x + 17} y={y + 17} scale={1.3} />)}
                                    </g>
                                );
                            })}
                        </g>
                    );
                })}
            </g>

            {/* 第 6.2 层：时间旅行板块（过去与未来扩展）。圆片上站着放的人的 1 个学者 */}
            <g aria-hidden className="chrono-tokens">
                {land.map((h) => {
                    const seat = state.hexes[h.id]?.chrono;
                    if (seat === undefined) return null;
                    const c = hexCenter(h.row, h.col);
                    const r = HEX_R * 0.62;
                    const url = assetUrl("token", "timeTravel");
                    return (
                        <g key={`${h.id}-chrono`} className={justChanged.has(h.id) ? "piece-drop" : undefined}>
                            <circle cx={c.x + 1.5} cy={c.y + 2.5} r={r} fill="rgba(0,0,0,.45)" />
                            <image href={url} x={c.x - r} y={c.y - r} width={2 * r} height={2 * r} onError={() => reportMissing(url)} />
                            <circle cx={c.x} cy={c.y} r={r} fill="none" stroke={color(seat)} strokeWidth={3} />
                            <Scholar color={color(seat)} x={c.x} y={c.y + 6} h={26} />
                        </g>
                    );
                })}
            </g>

            {/* 第 6.2c 层：占卜师（DIY）放在格子上的学者。躺下的学者，颜色是占卜师的颜色；这格上还没有建筑、没有别的标记 */}
            <g aria-hidden className="seer-tokens">
                {land.map((h) => {
                    const seat = seerOfHex(state, h.id);
                    if (seat === undefined) return null;
                    const c = hexCenter(h.row, h.col);
                    // 学者贴图的中心在锚点上方 0.23 个图宽：先把中心摆到格子中心，再整体转 90 度躺下
                    const w = 26 / 0.465;
                    return (
                        <g key={`${h.id}-seer`} className={justChanged.has(h.id) ? "piece-drop" : undefined}>
                            <title>{`${name(seat)}的占卜师学者：新的大轮开始时这一格变成${name(seat)}的原生地形`}</title>
                            <g transform={`rotate(90 ${c.x} ${c.y})`}>
                                <Scholar color={color(seat)} x={c.x} y={c.y + 0.23 * w} h={26} />
                            </g>
                        </g>
                    );
                })}
            </g>

            {/* 第 6.2d 层：机械师（DIY）放在河流格上的塔。算城市里的 1 座建筑（2 点能量值），不挡航行和船只 */}
            <g aria-hidden className="river-towers">
                {towersOfState(state).map((t) => {
                    const info = geo.byId[t.hex];
                    if (info === undefined) return null;
                    const c = hexCenter(info.row, info.col);
                    return (
                        <g key={`river-tower-${t.seat}`} className={justChanged.has(t.hex) ? "piece-drop" : undefined}>
                            <title>{`${name(t.seat)}的河流塔：算城市里的 1 座建筑（2 点能量值）；不挡航行、也不挡船只停留`}</title>
                            <Piece type="tower" color={color(t.seat)} x={c.x} y={c.y + 2} scale={1.2} />
                        </g>
                    );
                })}
            </g>

            {/* 第 6.2e 层：武僧（DIY）放在河流格上的能量豆。画成这格河上的一本"付掉的那本书"（颜色就是付的书色），
                底下垫一圈主人的颜色好认是谁的；老存档没有记颜色，就画成紫色的能量豆 */}
            <g aria-hidden className="river-beans">
                {(() => {
                    const beans = beansOfState(state);
                    return beans.map((b, i) => {
                        const info = geo.byId[b.hex];
                        if (info === undefined) return null;
                        const c = hexCenter(info.row, info.col);
                        // 同一格上可能有好几个人的豆：并排错开摆
                        const same = beans.filter((x) => x.hex === b.hex);
                        const dx = (same.indexOf(b) - (same.length - 1) / 2) * HEX_R * 0.34;
                        const w = HEX_R * 0.52;
                        const url = b.book === undefined ? null : assetUrl("book", b.book);
                        const what = b.book === undefined ? "能量豆" : `${BOOK_NAME[b.book]}书变的能量豆`;
                        // 河流格上的豆（武僧放的那种）会让四周的陆地格算直接相邻；地形格上的豆（双子精灵的）就只是标记
                        const hint = info.river ? `（这格河让四周的陆地格对${name(b.seat)}视为直接相邻）` : "（标记）";
                        return (
                            <g key={`bean-${b.seat}-${b.hex}-${i}`} className={justChanged.has(b.hex) ? "piece-drop" : undefined}>
                                <title>{`${name(b.seat)}的${what}：${labels[b.hex]}${hint}`}</title>
                                <circle cx={c.x + dx} cy={c.y + 2.5} r={w * 0.6} fill={color(b.seat)} stroke="rgba(0,0,0,.5)" strokeWidth={1.2} />
                                {url === null
                                    ? <ellipse cx={c.x + dx} cy={c.y + 1} rx={w * 0.42} ry={w * 0.32} fill="#7B4DB0" stroke="#21102F" strokeWidth={0.9} />
                                    : <image href={url} x={c.x + dx - w / 2} y={c.y - w / 2 + 2} width={w} height={w} onError={() => reportMissing(url)} />}
                            </g>
                        );
                    });
                })()}
            </g>

            {/* 第 6.25 层：被派系领域能力（如无量空处）封锁的格子 */}
            {(() => {
                const locked = allLockedHexes(state);
                if (locked.size === 0) return null;
                return (
                    <g aria-hidden className="locked-hexes">
                        {land.filter((h) => locked.has(h.id)).map((h) => {
                            const c = hexCenter(h.row, h.col);
                            return (
                                <g key={`locked-${h.id}`}>
                                    <polygon points={hexPoints(c.x, c.y, HEX_R - 2.5)} />
                                    <text x={c.x} y={c.y + HEX_R * 0.56}>封</text>
                                </g>
                            );
                        })}
                    </g>
                );
            })()}

            {/* 第 6.2b 层：时间旅行标记（拆城与重建扩展 35）。和上面那个板块用同一张圆片，只是没有学者，边上写谁放的 */}
            <g aria-hidden className="travel-tokens">
                {land.map((h) => {
                    const hexState = state.hexes[h.id];
                    const seat = hexState?.travel;
                    if (seat === undefined || hexState?.structure !== null) return null;
                    const c = hexCenter(h.row, h.col);
                    const r = HEX_R * 0.5;
                    const url = assetUrl("token", "timeTravel");
                    return (
                        <g key={`${h.id}-travel`} className={justChanged.has(h.id) ? "piece-drop" : undefined}>
                            <title>{`${name(seat)}的时间旅行标记：在这格建工坊得 1 金币、1 本任选颜色的书`}</title>
                            <circle cx={c.x + 1.5} cy={c.y + 2.5} r={r} fill="rgba(0,0,0,.45)" />
                            <image href={url} x={c.x - r} y={c.y - r} width={2 * r} height={2 * r} onError={() => reportMissing(url)} />
                            <circle cx={c.x} cy={c.y} r={r} fill="none" stroke={color(seat)} strokeWidth={2.5} strokeDasharray="5 3" />
                        </g>
                    );
                })}
            </g>

            {/* 第 6.3 层：船扩。帆船停在河流格上；贸易标记是地形色的小剪影，各家一个并排摆在别人的建筑头顶；码头标记（锚）压在自己那座临河建筑下面 */}
            <g aria-hidden className="ship-tokens">
                {geo.hexes.map((h) => {
                    const here = shipsHere.get(h.id) ?? [];
                    const marks = state.hexes[h.id]?.marks ?? [];
                    if (here.length === 0 && marks.length === 0) return null;
                    const c = hexCenter(h.row, h.col);
                    // 帆船：一格里的好几艘叠放着摆，微微错开才数得出有几艘
                    const bw = HEX_R * 0.92;
                    const bh = bw * (125 / 112);
                    // 贸易标记：和主人的家园地形同色的剪影。一栋建筑上每家一个，并排摆在建筑头顶（格子编号下面那一条）
                    const mw = HEX_R * 0.34;
                    const mstep = mw * 1.04;   // 并排挨着摆，留一点缝不叠在一起
                    const mrowW = mw + mstep * (marks.length - 1);
                    return (
                        <g key={`ships-${h.id}`}>
                            {marks.map((m, i) => (
                                <g key={`mark-${m}`} filter="url(#piece-map)">
                                    <title>{`${name(m)}的贸易标记：${labels[h.id]}`}</title>
                                    <image
                                        href={pieceSprite("mark", color(m))}
                                        x={c.x - mrowW / 2 + i * mstep} y={c.y - HEX_R * 0.5}
                                        width={mw} height={mw * (189 / 141)}
                                    />
                                </g>
                            ))}
                            {here.map((s, i) => {
                                const dx = (i - (here.length - 1) / 2) * bw * 0.24;
                                const dy = i * bh * 0.07;
                                return (
                                    <g key={`ship-${s.seat}-${s.ship}`} filter="url(#piece-map)">
                                        <title>{`${name(s.seat)}的帆船：${labels[h.id]}`}</title>
                                        <image
                                            href={pieceSprite("ship", color(s.seat))}
                                            x={c.x + dx - bw / 2} y={c.y + 6 - bh / 2 - dy}
                                            width={bw} height={bh}
                                        />
                                    </g>
                                );
                            })}
                        </g>
                    );
                })}
                {/* 码头标记（锚）：压在自己所有带码头的临河建筑（含临河船坞、多码头）下面。垫一层玩家色小圆好认是谁的 */}
                {land.map((h) => {
                    const owner = dockOwner.get(h.id);
                    if (owner === undefined) return null;
                    const c = hexCenter(h.row, h.col);
                    const r = HEX_R * 0.24;
                    const cy = c.y + HEX_R * 0.5;
                    return (
                        <g key={`dock-${h.id}`}>
                            <title>{`${name(owner.seat)}的码头标记：${labels[h.id]}`}</title>
                            <circle cx={c.x} cy={cy} r={r} fill={color(owner.seat)} stroke="#FFFFFF" strokeWidth={1.6} />
                            <Anchor x={c.x} y={cy} size={HEX_R * 0.42} color="rgba(32,28,26,.9)" />
                        </g>
                    );
                })}
            </g>

            {/* 第 6.5 层：刚变了的格子闪两下白光（key 带版本号，每一步都重新播） */}
            <g aria-hidden className="hex-flashes">
                {[...justChanged].map((id) => {
                    const h = geo.byId[id];
                    if (!h) return null;
                    const c = hexCenter(h.row, h.col);
                    return <polygon key={`${id}-${state.version}`} className="hex-flash" points={hexPoints(c.x, c.y, HEX_R - 3)} />;
                })}
            </g>

            {/* 第 7 层：现在可以点的格子（象牙白实线框）、选中的格子（白色粗框） */}
            <g aria-hidden className="targets">
                {geo.hexes.filter((h) => targets.has(h.id)).map((h) => {
                    const c = hexCenter(h.row, h.col);
                    return <polygon key={h.id} data-hex={h.id} points={hexPoints(c.x, c.y, HEX_R * 0.8)} />;
                })}
                {selected && geo.byId[selected] && (() => {
                    const h = geo.byId[selected];
                    const c = hexCenter(h.row, h.col);
                    return <polygon className="selected" points={hexPoints(c.x, c.y, HEX_R - 3)} />;
                })()}
            </g>

            {/* 第 7.5 层：船只移动的高亮。选中那艘船能去的地方：浅黄＝免费、浅白＝付 1 点能量。
                这几格也放一个看不见的六边形接住点击（河流格平时不能点） */}
            {(shipPick !== null && shipPick !== undefined) && (
                <g className="ship-targets">
                    {geo.hexes.filter((h) => shipPick.free.includes(h.id) || shipPick.power.includes(h.id)).map((h) => {
                        const c = hexCenter(h.row, h.col);
                        const cost = shipPick.free.includes(h.id) ? "免费" : "付 1 点能量";
                        return (
                            <polygon
                                key={`pick-${h.id}`} data-hex={h.id} points={hexPoints(c.x, c.y, HEX_R * 0.78)}
                                className={shipPick.free.includes(h.id) ? "ship-target-free" : "ship-target-power"}
                                role="button" tabIndex={0} aria-label={`把第 ${shipPick.ship + 1} 艘船挪到 ${labels[h.id] ?? h.id}（${cost}）`}
                                onClick={() => onHexClick(h.id)}
                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onHexClick(h.id); } }}
                            >
                                <title>{`把第 ${shipPick.ship + 1} 艘船挪到 ${labels[h.id] ?? h.id}（${cost}）`}</title>
                            </polygon>
                        );
                    })}
                </g>
            )}

            {/* 第 7.6 层：船只移动时，自己的帆船可以直接点（选它，再看它能去哪） */}
            {shipHits !== undefined && shipHits.ships.length > 0 && (
                <g className="ship-hits">
                    {shipsOf(shipHits.seat).filter((s) => shipHits.ships.includes(s.ship)).map((s) => {
                        const h = geo.byId[s.hex];
                        if (h === undefined) return null;
                        const c = hexCenter(h.row, h.col);
                        const label = `第 ${s.ship + 1} 艘帆船（${labels[s.hex] ?? s.hex}）：点它选这艘船`;
                        return (
                            <circle
                                key={`hit-${s.ship}`} cx={c.x} cy={c.y + 6} r={HEX_R * 0.62}
                                className="ship-hit" role="button" tabIndex={0} aria-label={label}
                                onClick={() => onShipClick?.(s.ship)}
                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onShipClick?.(s.ship); } }}
                            >
                                <title>{label}</title>
                            </circle>
                        );
                    })}
                </g>
            )}

            {/* 第 8 层：能点的河流格（隔河组城选隔着哪一格河、帆船下水选放哪一格河）。河流格平时不能点，描了亮框的才放一个看不见的六边形接住点击 */}
            <g className="river-hits">
                {geo.hexes.filter((h) => h.river && targets.has(h.id)).map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const label = `河流格 ${labels[h.id] ?? h.id}`;
                    const tip = shipPlaceTargets === true ? `把帆船放在 ${label}` : `选择 ${label}`;
                    return (
                        <polygon
                            key={h.id} data-hex={h.id} points={hexPoints(c.x, c.y, HEX_R)} role="button" tabIndex={0} aria-label={tip}
                            onClick={() => onHexClick(h.id)}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onHexClick(h.id); } }}
                        >
                            <title>{tip}</title>
                        </polygon>
                    );
                })}
            </g>
        </svg>
    );
}

/**
 * 码头标记上的锚（SVG 画的，缩到多小都清楚）：白色外圈 + 玩家色描边。
 * size 是锚的宽度，(x, y) 是锚的中心
 */
function Anchor({ x, y, size, color }: { x: number; y: number; size: number; color: string }) {
    const k = size / 24;
    const parts = (
        <>
            <circle cx={12} cy={4.8} r={2.5} />
            <line x1={12} y1={7.2} x2={12} y2={20.2} />
            <line x1={7.3} y1={11} x2={16.7} y2={11} />
            <path d="M4.6 14.6 A7.4 7.4 0 0 0 12 20.6 A7.4 7.4 0 0 0 19.4 14.6" />
        </>
    );
    return (
        <g transform={`translate(${x - 12 * k} ${y - 12 * k}) scale(${k})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
            <g stroke="#FFFFFF" strokeWidth={3.4}>{parts}</g>
            <g stroke={color} strokeWidth={2.8}>{parts}</g>
        </g>
    );
}
