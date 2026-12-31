// 地图的"画法"：格子画在哪、版图上印的编号是什么、某个玩家能到达哪些空格、城市的轮廓。
// 规则本身（邻接、可达范围）全部调用引擎函数，这里只负责换算成屏幕坐标。
import type { CSSProperties } from "react";
import {
    MAPS, bridgesFor, chronoHexesOf, hexesInReach, neighbors, occupiedError, parseMap, reachOrigins, reachRange, resolveMapDef, shipReachSet, terrainDistance, validateFlight, validateTunnel,
    type GameState, type HexId, type MapDef, type MapGeometry, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";

/** 解析好的内置地图按编号存起来；自定义/随机地图快照用 WeakMap 按 MapDef 对象缓存 */
const geometries = new Map<string, MapGeometry>();
const customGeometries = new WeakMap<MapDef, MapGeometry>();

/** 这张地图是不是官方自带底图（使用整张高清地图贴图） */
export function isOfficialMap(mapId: string): boolean {
    return mapId === "aoi-base" || mapId === "aoi-small";
}

/** 根据地图格子列数决定复用哪一面官方版图的画布外框（左侧回合轨与底部行动栏坐标系） */
export function mapCanvasKind(geo: Pick<MapGeometry, "id" | "hexes">): "aoi-base" | "aoi-small" {
    if (geo.id === "aoi-small") return "aoi-small";
    if (geo.id === "aoi-base") return "aoi-base";
    let maxCol = 0;
    for (const h of geo.hexes) if (h.col > maxCol) maxCol = h.col;
    return maxCol <= 9 ? "aoi-small" : "aoi-base";
}

/** 这张地图解析后的样子。数据来自引擎的 MAPS，和服务端用的是同一份 */
export function mapGeometry(mapId: string): MapGeometry {
    let geo = geometries.get(mapId);
    if (geo === undefined) {
        geo = parseMap(MAPS[mapId] ?? MAPS["aoi-base"]);
        geometries.set(mapId, geo);
    }
    return geo;
}

/** 根据开局选项解析地图几何：优先使用局面里携带的 customMap 快照 */
export function mapGeometryOf(options: Pick<SetupOptions, "mapId" | "customMap">): MapGeometry {
    const custom = options.customMap;
    if (custom !== undefined) {
        let geo = customGeometries.get(custom);
        if (geo === undefined) {
            geo = parseMap(custom);
            customGeometries.set(custom, geo);
        }
        return geo;
    }
    const resolved = resolveMapDef(options);
    if (resolved !== undefined) return mapGeometry(resolved.id);
    return mapGeometry("aoi-base");
}

/** 基础地图（版图 3~5 人那一面） */
export const AOI_BASE: MapGeometry = mapGeometry("aoi-base");

/** 六边形外接圆半径（中心到顶点），单位是 SVG 坐标，不是像素 */
export const HEX_R = 40;
/** 尖顶六边形的宽度，也是相邻两格中心的距离 */
export const HEX_W = Math.sqrt(3) * HEX_R;
const PAD = 8;                        // 地图四周留白

/**
 * 底图（地图贴图只裁掉四周不属于版图的一小圈，1552 × 968 像素）的大小。两张地图（版图正反两面）一样大，
 * 左边的回合轨、下面一排书本行动和能量行动在图上的位置也一样；我们自己的回合计分板块、书本行动、按钮叠在它们上面（见 boardBox）
 */
export const BOARD_PX = { w: 1552, h: 968 };

/**
 * 每张地图的底图：图片编号（board/图片编号），以及在图上量的格子位置：
 * 引擎 A1 格的中心 (a1x, a1y)，左右相邻两格中心隔 col 像素，上下相邻两行隔 row 像素，格子编号印在中心往上 label 像素。
 * 图上的六边形比正六边形扁一点，所以横竖用不同的比例，把图拉到正好对上 SVG 里的正六边形格子
 */
const MAP_ART: Record<string, { image: string; a1x: number; a1y: number; col: number; row: number; label: number }> = {
    "aoi-base": { image: "map", a1x: 245.5, a1y: 102, col: 99.9, row: 83.0, label: 38 },
    // 小地图的数字是拿版图上白色格线拟合出来的（让画出的六边形边和格线重合得最多）
    "aoi-small": { image: "mapSmall", a1x: 368, a1y: 103, col: 100.9, row: 84.9, label: 37 },
};

export interface BoardLayout {
    /** 底图的图片编号：assetUrl("board", image) */
    image: string;
    /** 底图在 SVG 坐标里的位置和大小 */
    x: number;
    y: number;
    w: number;
    h: number;
    /** 格子上印的编号在格子中心往上多少（SVG 单位） */
    labelDy: number;
}

/** 这张地图的底图摆在 SVG 坐标里的哪里（自制/随机地图自动按列数对齐大/小官方外框） */
export function boardOf(mapIdOrGeo: string | Pick<MapGeometry, "id" | "hexes">): BoardLayout {
    const kind = typeof mapIdOrGeo === "string"
        ? (mapIdOrGeo === "aoi-small" ? "aoi-small" : "aoi-base")
        : mapCanvasKind(mapIdOrGeo);
    const art = MAP_ART[kind] ?? MAP_ART["aoi-base"];
    const sx = HEX_W / art.col;
    const sy = (1.5 * HEX_R) / art.row;
    return {
        image: art.image,
        x: PAD + HEX_W / 2 - art.a1x * sx,
        y: PAD + HEX_R - art.a1y * sy,
        w: BOARD_PX.w * sx,
        h: BOARD_PX.h * sy,
        labelDy: art.label * sy,
    };
}

/**
 * 底图上的一块（单位是底图的像素）换成相对整张地图的百分比位置。
 * 叠在地图上的 HTML（回合计分板块、行动格）用它摆到图上对应的格子里，地图怎么缩放都对得上
 */
export function boardBox(x: number, y: number, w: number, h: number): CSSProperties {
    const pct = (v: number, total: number) => `${(v / total) * 100}%`;
    return { left: pct(x, BOARD_PX.w), top: pct(y, BOARD_PX.h), width: pct(w, BOARD_PX.w), height: pct(h, BOARD_PX.h) };
}

/** 格子中心坐标。odd-r 排法：奇数行（B、D、F…）整体右移半格 */
export function hexCenter(row: number, col: number): { x: number; y: number } {
    return {
        x: PAD + HEX_W * (col + 0.5 + (row % 2) * 0.5),
        y: PAD + HEX_R + row * 1.5 * HEX_R,
    };
}

/** 尖顶六边形第 k 个顶点（k = 0~5，从右下开始顺时针） */
function corner(cx: number, cy: number, r: number, k: number): { x: number; y: number } {
    const a = (Math.PI / 180) * (30 + 60 * k);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

/**
 * 格子 from 朝着格子 to 的那个角（六个角里离 to 最近的）。
 * 能架桥的两格隔着两格河、正好角对着角，两个角之间是一个半径（HEX_R）长
 */
export function facingCorner(from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
    let best = corner(from.x, from.y, HEX_R, 0);
    for (let k = 1; k < 6; k++) {
        const p = corner(from.x, from.y, HEX_R, k);
        if (Math.hypot(p.x - to.x, p.y - to.y) < Math.hypot(best.x - to.x, best.y - to.y)) best = p;
    }
    return best;
}

/** 尖顶六边形的 6 个顶点，拼成 SVG polygon 的 points 字符串 */
export function hexPoints(cx: number, cy: number, r: number): string {
    const pts: string[] = [];
    for (let k = 0; k < 6; k++) {
        const p = corner(cx, cy, r, k);
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    return pts.join(" ");
}

/**
 * 版图上印的编号：每行只数陆地格，河流不占号。
 * 引擎的 HexId 连河流一起数，所以两者会不一样，例如引擎的 A3 在版图上印的是 A2。
 * 界面上给玩家看版图编号，鼠标悬停时再附上引擎编号，方便对照日志。
 * 河流格版图上没有编号，写成"C5、D5、E4 之间的河"（隔河组城时要说是哪一格河）
 */
export function boardLabels(geo: MapGeometry): Record<HexId, string> {
    const labels: Record<HexId, string> = {};
    const countInRow: number[] = [];
    for (const h of geo.hexes) {   // parseMap 按"逐行、每行从左到右"的顺序给出格子
        if (h.river) continue;
        countInRow[h.row] = (countInRow[h.row] ?? 0) + 1;
        labels[h.id] = String.fromCharCode(65 + h.row) + countInRow[h.row];
    }
    for (const h of geo.hexes) {
        if (!h.river) continue;
        const land = neighbors(geo, h.id).filter((id) => !geo.byId[id].river).map((id) => labels[id]);
        labels[h.id] = land.length > 0 ? `${land.join("、")} 之间的河` : "河";
    }
    return labels;
}

export interface ReachableHex {
    id: HexId;
    /** 改造成这位玩家的家园地形要几铲；0 表示可以直接建 */
    spades: number;
    /** 要飞过去才能到（宫殿板块 9） */
    flight?: boolean;
    /** 要挖隧道才能到（鼹鼠） */
    tunnel?: boolean;
}

/**
 * 某个玩家可达范围内、还没有建筑的格子。这是"TA 能在哪建造"的第一步答案。
 * 用的是引擎的 reachOrigins（自己的建筑和时间旅行板块）和 reachRange，和引擎判断"够不够得着"的算法完全一样
 * （包括回合奖励板块"河边工坊"给的航行 +1）。
 * 有飞行能力（宫殿板块 9）、手上有学者时，再加上只有飞过去才能到的空格；
 * 鼹鼠再加上只有挖隧道才能到的空格（工具够不够不管，到时候按钮会变灰）
 */
export function reachableEmpty(geo: MapGeometry, state: GameState, seat: Seat): ReachableHex[] {
    const p = state.players[seat];
    if (p === undefined) return [];   // 开局还没选完，玩家还不存在
    const ownBridges = bridgesFor(state, seat, geo);
    // 空格：没有建筑，也没有别人的时间旅行板块（自己的板块上可以建）
    const empty = (id: HexId) => state.hexes[id] !== undefined && occupiedError(state, seat, id) === null;
    const spades = (id: HexId) => terrainDistance(state.hexes[id].terrain, p.homeTerrain);
    const own = chronoHexesOf(state, seat).filter(empty);
    // 船扩：自己的帆船紧挨着的地形格也在可达范围里（引擎的 shipReachSet，只认相邻那 6 格里非河流的几格）
    const byShip = [...shipReachSet(state, seat)];
    const reach = [...new Set([...hexesInReach(geo, reachOrigins(state, seat), reachRange(p), ownBridges), ...own, ...byShip])].filter(empty);
    const flight = Object.keys(state.hexes)
        .filter((id) => empty(id) && !reach.includes(id) && validateFlight(state, seat, id) === null);
    const tunnel = Object.keys(state.hexes)
        .filter((id) => empty(id) && !reach.includes(id) && !flight.includes(id) && validateTunnel(state, seat, id) === null);
    return [
        ...reach.map((id) => ({ id, spades: spades(id) })),
        ...flight.map((id) => ({ id, spades: spades(id), flight: true })),
        ...tunnel.map((id) => ({ id, spades: spades(id), tunnel: true })),
    ];
}

/**
 * 城市的轮廓：一组格子最外面的那一圈边，拼成 SVG path。
 * 做法：每个格子看自己的 6 条边，边对面的格子不在这组里，这条边就是轮廓的一部分。
 * 第 k 条边连着第 k、k+1 个顶点，它对面那一格的中心在 60° + 60°×k 的方向上，距离是 HEX_W。
 */
export function outlinePath(geo: MapGeometry, ids: HexId[], r: number): string {
    const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
    const inside = new Set(ids.map((id) => {
        const c = hexCenter(geo.byId[id].row, geo.byId[id].col);
        return key(c.x, c.y);
    }));
    const parts: string[] = [];
    for (const id of ids) {
        const c = hexCenter(geo.byId[id].row, geo.byId[id].col);
        for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 180) * (60 + 60 * k);
            if (inside.has(key(c.x + HEX_W * Math.cos(a), c.y + HEX_W * Math.sin(a)))) continue;
            const p = corner(c.x, c.y, r, k), q = corner(c.x, c.y, r, (k + 1) % 6);
            parts.push(`M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`);
        }
    }
    return parts.join("");
}
