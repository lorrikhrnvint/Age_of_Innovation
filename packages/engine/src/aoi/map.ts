import { TERRAIN_BY_CODE, TERRAIN_WHEEL } from "./constants.js";
import type { Bridge, HexId, HexInfo, HexState, MapDef, MapGeometry, Terrain, TerrainCode } from "./types.js";

/** 行列下标 → 格子编号，例如 (0, 0) → "A1"，(4, 6) → "E7" */
export function hexId(row: number, col: number): HexId {
    return String.fromCharCode(65 + row) + (col + 1);
}

/** 把地图定义解析成格子列表；遇到不认识的字符直接报错 */
export function parseMap(def: MapDef): MapGeometry {
    const hexes: HexInfo[] = [];
    def.rows.forEach((line, row) => {
        [...line].forEach((ch, col) => {
            const id = hexId(row, col);
            if (ch === ".") return;   // 版图外：不是格子，也不算邻居
            if (ch === "~") {
                hexes.push({ id, row, col, river: true, terrain: null });
            } else if (ch in TERRAIN_BY_CODE) {
                hexes.push({ id, row, col, river: false, terrain: TERRAIN_BY_CODE[ch as TerrainCode] });
            } else {
                throw new Error(`地图 ${def.id} 的 ${id} 有不认识的字符 "${ch}"`);
            }
        });
    });
    const byId: Record<HexId, HexInfo> = {};
    for (const h of hexes) byId[h.id] = h;
    // 运河（82 版）：地图定义里写的那几对河流格，原样带进 MapGeometry
    const canals: [HexId, HexId][] = (def.canals ?? []).map(([a, b]) => [a, b]);
    return { id: def.id, name: def.name, rowCount: def.rows.length, hexes, byId, canals };
}

/**
 * 校验一张自定义地图定义是否能安全用于开局：
 *  - 行列合法、无未知字符
 *  - 7 种地形每种至少 2 格（确保任意规划板都能放下两座初始工坊）
 *  - 运河（如有）两头都是图内不同的河流格
 * 合法返回 null，不合法返回中文原因
 */
export function validateMapDef(def: MapDef): string | null {
    if (!def || typeof def !== "object") return "地图数据为空";
    if (typeof def.id !== "string" || def.id.trim() === "") return "地图缺少编号";
    if (!Array.isArray(def.rows) || def.rows.length < 3 || def.rows.length > 20) return "地图行数必须在 3~20 之间";
    const width = def.rows[0]?.length ?? 0;
    if (width < 3 || width > 26) return "地图列数必须在 3~26 之间";
    for (let i = 0; i < def.rows.length; i++) {
        if (typeof def.rows[i] !== "string" || def.rows[i].length !== width) return `第 ${i + 1} 行长度不一致`;
    }
    let geo: MapGeometry;
    try {
        geo = parseMap(def);
    } catch (e) {
        return e instanceof Error ? e.message : "地图格式无法解析";
    }
    const counts: Record<Terrain, number> = {
        desert: 0, plains: 0, swamp: 0, lake: 0, forest: 0, mountain: 0, wasteland: 0,
    };
    let land = 0;
    for (const h of geo.hexes) {
        if (h.terrain !== null) {
            counts[h.terrain]++;
            land++;
        }
    }
    if (land < 35) return `陆地格太少（当前 ${land} 格，至少需要 35 格）`;
    for (const t of TERRAIN_WHEEL) {
        if (counts[t] < 2) return `地形 ${t} 数量不足 2 格，无法保证开局放置初始工坊`;
    }
    if (def.canals !== undefined) {
        if (!Array.isArray(def.canals)) return "运河格式不合法";
        for (const pair of def.canals) {
            if (!Array.isArray(pair) || pair.length !== 2) return "运河必须是两个格号组成的一对";
            const [a, b] = pair;
            if (a === b) return `运河两端不能是同一格（${a}）`;
            const ha = geo.byId[a], hb = geo.byId[b];
            if (ha === undefined || !ha.river || hb === undefined || !hb.river) {
                return `运河 ${a} ↔ ${b} 的两端必须都是版图内的河流格`;
            }
        }
    }
    return null;
}

/** 开局时 GameState.hexes 的初始值：每个陆地格，地形照地图，没有建筑 */
export function initialHexes(geo: MapGeometry): Record<HexId, HexState> {
    const result: Record<HexId, HexState> = {};
    for (const h of geo.hexes) {
        if (h.terrain !== null) result[h.id] = { terrain: h.terrain, structure: null };
    }
    return result;
}

// ---------- 只和地图有关的结果记下来（M9-5 提速） ----------
// 邻居、经过河流够得着的格子、能架桥到哪、隧道、飞行：这些只看地图，和局面无关。地图解析好以后不会再变，
// 所以按地图记，算一次以后直接拿。记下的数组是冻住的（Object.freeze）：调用的地方只能读，要是哪里改它会直接报错，
// 不会悄悄把记下的结果弄坏

const geoCaches = new WeakMap<MapGeometry, Map<string, readonly HexId[]>>();

/** 按地图记：key 一样就拿记下的，没有就算一次、冻住、记下 */
function remembered(geo: MapGeometry, key: string, compute: () => HexId[]): HexId[] {
    let cache = geoCaches.get(geo);
    if (cache === undefined) {
        cache = new Map();
        geoCaches.set(geo, cache);
    }
    let result = cache.get(key);
    if (result === undefined) {
        result = Object.freeze(compute());
        cache.set(key, result);
    }
    return result as HexId[];
}

// odd-r 排法下 6 个方向的（行偏移, 列偏移）
const EVEN_ROW_DIRS: [number, number][] = [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
const ODD_ROW_DIRS: [number, number][] = [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];

/** 一个格子周围 6 个位置的（行, 列），版图外的位置也算在里面 */
function around(h: { row: number; col: number }): [number, number][] {
    const dirs = h.row % 2 === 0 ? EVEN_ROW_DIRS : ODD_ROW_DIRS;
    return dirs.map(([dr, dc]) => [h.row + dr, h.col + dc]);
}

/** 一个格子的所有邻居（陆地和河流都算），地图外的不算。按地图记下（M9-5），返回的数组不能改 */
export function neighbors(geo: MapGeometry, id: HexId): HexId[] {
    return remembered(geo, `n|${id}`, () => {
        const result: HexId[] = [];
        for (const [row, col] of around(geo.byId[id])) {
            if (row < 0 || col < 0) continue; // 版图外
            const n = hexId(row, col);
            if (n in geo.byId) result.push(n);
        }
        return result;
    });
}

/** 一格在版图上是不是边缘格（最外圈，地图内邻居不足 6 格） */
export function isEdgeHex(geo: MapGeometry, id: HexId): boolean {
    if (!(id in geo.byId)) return false;
    return neighbors(geo, id).length < 6;
}

/**
 * 版图上两格之间的最短六边形步数（相邻为 1，河流格与陆地格同样计 1 步，全图通行取最短路径）。
 * 对应规则书「两座建筑之间的格数（空间数），若存在多条路径相连，取最短的那条为准」以及创新板块「水路运输」。
 */
export function hexDistance(geo: MapGeometry, from: HexId, to: HexId): number {
    if (from === to) return 0;
    if (!(from in geo.byId) || !(to in geo.byId)) return 0;
    const dist = new Map<HexId, number>([[from, 0]]);
    const queue: HexId[] = [from];
    for (let head = 0; head < queue.length; head++) {
        const cur = queue[head];
        const d = dist.get(cur)!;
        for (const next of neighbors(geo, cur)) {
            if (next === to) return d + 1;
            if (!dist.has(next)) {
                dist.set(next, d + 1);
                queue.push(next);
            }
        }
    }
    return 0;
}

/** 两个陆地格是否相邻：共用一条边，或者有桥连着 */
export function isAdjacent(geo: MapGeometry, bridges: Bridge[], a: HexId, b: HexId): boolean {
    if (bridges.some((br) => (br.a === a && br.b === b) || (br.a === b && br.b === a))) return true;
    return neighbors(geo, a).includes(b);
}

/**
 * 从一个格子出发，可达范围（reach）内的所有陆地格（不含自己）：
 *  - 相邻的陆地格（包括桥对岸）
 *  - 经过不超过 sailing 个河流格能到的陆地格
 * 桥只连桥两头的那两格（广度优先不经过桥），所以"经过河流够得着的"只看地图，按地图记下（M9-5），桥每次另外加
 */
export function reachFrom(geo: MapGeometry, from: HexId, sailing: number, bridges: Bridge[]): HexId[] {
    const byRiver = remembered(geo, `r|${from}|${sailing}`, () => {
        const found = new Set<HexId>();
        // 广度优先：frontier 里是"刚走到的河流格"，depth 是已经过了几个河流格
        const seenRiver = new Set<HexId>();
        let frontier: HexId[] = [from];
        for (let depth = 0; depth <= sailing && frontier.length > 0; depth++) {
            const next: HexId[] = [];
            for (const id of frontier) {
                for (const n of neighbors(geo, id)) {
                    if (geo.byId[n].river) {
                        if (!seenRiver.has(n)) { seenRiver.add(n); next.push(n); }
                    } else if (n !== from) {
                        found.add(n);
                    }
                }
            }
            frontier = next;
        }
        return [...found].sort();
    });
    const ends = bridges.flatMap((br) => (br.a === from ? [br.b] : br.b === from ? [br.a] : []));
    if (ends.length === 0) return [...byRiver];
    return [...new Set([...byRiver, ...ends])].sort();
}

/**
 * 从格子 from 出发，飞过 1~2 格（陆地、河流都行）能落到的陆地格，也就是走 3 步以内能到的陆地格（不含自己）。
 * 宫殿板块 9 的飞行用。走 1 步就到的（相邻的）也在里面，要不要排除由调用的地方决定。
 * 按地图记下（M9-5），返回的数组不能改
 */
export function flightFrom(geo: MapGeometry, from: HexId): HexId[] {
    return remembered(geo, `f|${from}`, () => {
        const seen = new Set<HexId>([from]);
        let frontier: HexId[] = [from];
        for (let step = 0; step < 3; step++) {
            const next: HexId[] = [];
            for (const id of frontier) {
                for (const n of neighbors(geo, id)) {
                    if (!seen.has(n)) { seen.add(n); next.push(n); }
                }
            }
            frontier = next;
        }
        seen.delete(from);
        return [...seen].filter((id) => !geo.byId[id].river).sort();
    });
}

/**
 * 从格子 from 出发，正好隔一格（中间那格是陆地、河流都行）的陆地格：走 2 步能到、走 1 步到不了的。
 * 鼹鼠挖隧道用（终局区域计分也按这个算连在一起）。按地图记下（M9-5），返回的数组不能改
 */
export function tunnelFrom(geo: MapGeometry, from: HexId): HexId[] {
    return remembered(geo, `t|${from}`, () => {
        const near = neighbors(geo, from);
        const found = new Set<HexId>();
        for (const m of near) {
            for (const n of neighbors(geo, m)) {
                if (n !== from && !near.includes(n) && !geo.byId[n].river) found.add(n);
            }
        }
        return [...found].sort();
    });
}

/** 从多个格子（通常是玩家的所有建筑）出发，可达范围的并集 */
export function hexesInReach(geo: MapGeometry, sources: HexId[], sailing: number, bridges: Bridge[]): HexId[] {
    const all = new Set<HexId>();
    for (const s of sources) for (const id of reachFrom(geo, s, sailing, bridges)) all.add(id);
    return [...all].sort();
}

/** 把格子分成若干组：linked(a, b) 为真的两格属于同一组（连通分量） */
export function groupHexes(ids: HexId[], linked: (a: HexId, b: HexId) => boolean): HexId[][] {
    const groups: HexId[][] = [];
    const visited = new Set<HexId>();
    for (const start of ids) {
        if (visited.has(start)) continue;
        const group: HexId[] = [];
        const queue = [start];
        visited.add(start);
        while (queue.length > 0) {
            const cur = queue.shift()!;
            group.push(cur);
            for (const other of ids) {
                if (!visited.has(other) && linked(cur, other)) {
                    visited.add(other);
                    queue.push(other);
                }
            }
        }
        groups.push(group.sort());
    }
    return groups;
}

/**
 * 从陆地格 from 出发，能架桥到哪些陆地格。桥要跨过河：
 * 对面那格和 from 不相邻，两格周围正好有 2 个共同的位置，而且这 2 个都是河流格
 * （桥就架在这两个河流格中间那条边上）。
 * 版图边上：2 个共同位置里有一个在版图外、另一个是河流格，也能架（桥沿着版图边，比如大地图的 G1—I1）。
 * overLand 为真时（鼹鼠付工具建的桥），共同邻居是陆地也行。
 * 只看地图，按地图记下（M9-5），返回的数组不能改
 */
export function bridgeSpots(geo: MapGeometry, from: HexId, overLand = false): HexId[] {
    return remembered(geo, `b|${from}|${overLand}`, () => computeBridgeSpots(geo, from, overLand));
}

function computeBridgeSpots(geo: MapGeometry, from: HexId, overLand: boolean): HexId[] {
    const key = ([row, col]: [number, number]) => `${row},${col}`;
    const f = geo.byId[from];
    const mine = around(f).map(key);
    const result: HexId[] = [];
    for (const h of geo.hexes) {
        if (h.river || h.id === from || mine.includes(key([h.row, h.col]))) continue;
        const common = around(h).filter((cell) => mine.includes(key(cell)));
        if (common.length !== 2) continue;
        // 共同位置里在版图上的那几格（版图外的位置没有格子）
        const onMap = common.filter(([row, col]) => row >= 0 && col >= 0).map(([row, col]) => geo.byId[hexId(row, col)]).filter((x) => x !== undefined);
        const ok = onMap.length === 2
            ? overLand || onMap.every((n) => n.river)
            : onMap.length === 1 && onMap[0].river; // 版图边上：另一边是版图外，这一边要是河
        if (ok) result.push(h.id);
    }
    return result;
}
