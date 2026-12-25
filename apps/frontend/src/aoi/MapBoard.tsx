import type { GameState, HexId, MapGeometry, Seat } from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { assetUrl, reportMissing } from "./assets.ts";
import { STRUCTURE_NAME, TERRAIN_NAME } from "./labels.ts";
import "./boards.css";
import { HEX_R, HEX_W, boardLabels, boardOf, facingCorner, hexCenter, hexPoints, outlinePath, type ReachableHex } from "./mapView.ts";
import { useChangedHexes } from "./anim.tsx";
import { Annex, Piece, Scholar } from "./pieces.tsx";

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
}

/**
 * 地图：底图是一整张地图贴图（地形、河流、格子编号都画在上面），BOARD（boardOf）记的是它在 SVG 坐标里的位置。
 * 改造过的格子盖上新地形的图；上面再摆建筑、桥、城市轮廓，以及"能到哪里""现在能点哪里"的提示框
 */
export function MapBoard({ geo, state, name, reach, targets, selected, onHexClick }: Props) {
    const labels = boardLabels(geo);
    const BOARD = boardOf(geo.id);
    const mapUrl = assetUrl("board", BOARD.image);
    const reachById = new Map(reach.map((r) => [r.id, r]));
    const land = geo.hexes.filter((h) => !h.river);
    const color = (seat: Seat) => TERRAIN_COLOR[state.players[seat].homeTerrain];
    // 这一步里变了的格子：闪一下；新建筑落下来、新地形淡入
    const justChanged = useChangedHexes(state);

    return (
        <svg
            className="mapboard"
            viewBox={`${BOARD.x} ${BOARD.y} ${BOARD.w} ${BOARD.h}`}
            role="group"
            aria-label={`${geo.name}，${land.length} 个陆地格。点格子看详情`}
        >
            {/* 第 1 层：底图。开局时的地形、河流、格子编号都在图上 */}
            <image
                href={mapUrl} x={BOARD.x} y={BOARD.y} width={BOARD.w} height={BOARD.h}
                preserveAspectRatio="none" onError={() => reportMissing(mapUrl)}
            />

            {/* 第 2 层：陆地格。改造过的格子盖上新地形的图（图上印的编号被盖住了，自己再写一遍）；
                每格再放一个看不见的六边形，用来点、用来显示鼠标停在哪一格 */}
            <g>
                {land.map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const hs = state.hexes[h.id];
                    const terrain = hs ? hs.terrain : h.terrain!;
                    const changed = terrain !== h.terrain;
                    const owner = hs?.structure ? `，${name(hs.structure.owner)}的${STRUCTURE_NAME[hs.structure.type]}`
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
                            {changed && (
                                <>
                                    <image
                                        key={terrain}
                                        className={justChanged.has(h.id) ? "terrain-in" : undefined}
                                        href={url} x={c.x - HEX_W / 2} y={c.y - TILE_H / 2} width={HEX_W} height={TILE_H}
                                        preserveAspectRatio="none" onError={() => reportMissing(url)}
                                    />
                                    <text className="hex-label-board" x={c.x} y={c.y - BOARD.labelDy}>{labels[h.id]}</text>
                                </>
                            )}
                            <polygon className="hex-hit" points={hexPoints(c.x, c.y, HEX_R)} />
                        </g>
                    );
                })}
            </g>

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

            {/* 第 8 层：能点的河流格（隔河组城选隔着哪一格河）。河流格平时不能点，描了亮框的才放一个看不见的六边形接住点击 */}
            <g className="river-hits">
                {geo.hexes.filter((h) => h.river && targets.has(h.id)).map((h) => {
                    const c = hexCenter(h.row, h.col);
                    const label = `河流格 ${labels[h.id] ?? h.id}`;
                    return (
                        <polygon
                            key={h.id} data-hex={h.id} points={hexPoints(c.x, c.y, HEX_R)} role="button" tabIndex={0} aria-label={label}
                            onClick={() => onHexClick(h.id)}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onHexClick(h.id); } }}
                        >
                            <title>{`隔着 ${label} 组城`}</title>
                        </polygon>
                    );
                })}
            </g>
        </svg>
    );
}
