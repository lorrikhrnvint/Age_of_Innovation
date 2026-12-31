// 和"某位玩家在地图上能够到哪里"有关的小工具。规则本身都在 map.ts 里，这里只是把 GameState 接上去。
import { FREE_TRACKS_SAILING } from "./constants.js";
import { competencyDef } from "./content/competencies.js";
import { MAPS } from "./content/maps.js";
import { bridgesFor } from "./bridge.js";
import { bonusTilesOf, modified } from "./extension.js";
import { hexesInReach, parseMap } from "./map.js";
import type { GameState, HexId, MapDef, MapGeometry, PlayerState, Seat, SetupOptions } from "./types.js";

/** 解析好的内置地图按编号缓存；自制/随机地图快照按 MapDef 对象引用 WeakMap 缓存，兼顾性能与内存回收 */
const geometries = new Map<string, MapGeometry>();
const customGeometries = new WeakMap<MapDef, MapGeometry>();

/** 根据开局选项取出地图定义：优先使用随局面携带的自定义/随机地图快照，否则查内置 MAPS */
export function resolveMapDef(options: Pick<SetupOptions, "mapId" | "customMap">): MapDef | undefined {
    return options.customMap ?? MAPS[options.mapId];
}

/** 这局用的地图（解析好的） */
export function geometryOf(state: GameState): MapGeometry {
    const custom = state.options.customMap;
    if (custom !== undefined) {
        let geo = customGeometries.get(custom);
        if (geo === undefined) {
            geo = parseMap(custom);
            customGeometries.set(custom, geo);
        }
        return geo;
    }
    const id = state.options.mapId;
    if (!geometries.has(id)) geometries.set(id, parseMap(MAPS[id]));
    return geometries.get(id)!;
}

/** 这一格是不是河流格（版图上有、而且是河流） */
export function isRiverHex(state: GameState, hex: HexId): boolean {
    const info = geometryOf(state).byId[hex];
    return info !== undefined && info.river === true;
}

/** 版图上所有的河流格（按格号排序） */
export function riverHexes(state: GameState): HexId[] {
    return geometryOf(state).hexes.filter((h) => h.river).map((h) => h.id).sort();
}

/** 某位玩家所有建筑所在的格子（中立建筑也算，它们也属于这位玩家） */
export function structuresOf(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((id) => state.hexes[id].structure?.owner === seat);
}

/** 某位玩家放在版图上的时间旅行板块所在的格子（过去与未来扩展） */
export function chronoHexesOf(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((id) => state.hexes[id].chrono === seat);
}

/**
 * 可达范围从哪些格子算起：自己的非外派主建筑，再加上自己的时间旅行板块（过去与未来扩展），
 * 再加上派系钩子 reachOrigins 给的格子（机械师：河流格上的塔也算起点）。
 * 改造并建造、免费铲子、中立建筑、飞行、挖隧道、建桥、放时间旅行板块都从这些格子算
 */
export function reachOrigins(state: GameState, seat: Seat): HexId[] {
    const base = Object.keys(state.hexes).filter((id) => {
        const h = state.hexes[id];
        return (h.structure?.owner === seat && h.structure.outpost !== true) || h.chrono === seat;
    });
    const p = state.players[seat];
    if (p === undefined) return base;
    const extra = modified("reachOrigins", p, [], { state, player: p, geo: geometryOf(state) });
    if (extra.length === 0) return base;
    return [...new Set([...base, ...extra])].sort();
}

/** 航行轨按几级算：开了"无视航行轨 / 改造轨"的电脑按 3 级，别人就是自己的航行等级 */
export function sailingLevel(p: PlayerState): number {
    return p.free?.tracks === true ? Math.max(p.sailing, FREE_TRACKS_SAILING) : p.sailing;
}

/**
 * 航行值：航行等级（sailingLevel），加上能力板块"航运"（过去与未来扩展）一直有的 +1，
 * 再加上派系一直有的 +N（玩家身上的 sailingBonus，僧侣 pyc；别的派系没有这一项，加的是 0）。终局区域计分也用这个
 */
export function sailingValue(p: PlayerState): number {
    const base = sailingLevel(p) + p.competencies.reduce((sum, c) => sum + (competencyDef(c)?.sailingBonus ?? 0), 0) + (p.sailingBonus ?? 0);
    return modified("sailingValue", p, base, { player: p }); // 登记的派系（M7-1）可以改
}

/**
 * 航行范围：航行值，加上回合奖励板块"河边工坊"的 +1。
 * 这一轮已经 pass 的人不加：pass 时手上的板块已经换成下一轮的了（原来那块也还回去了），下一轮才生效，
 * 轮末学科奖励的铲子用不上它。passed 在下一轮开始时（nextRound）清掉，从收入阶段起就加上了
 */
export function reachRange(p: PlayerState): number {
    const bonus = p.passed ? 0 : bonusTilesOf(p).filter((t) => t === "riverWorkshop").length;
    return sailingValue(p) + bonus;
}

// ---------- 够得着的格子记下来（M9-5 提速） ----------
// getLegalMoves 一次要检查几十条"在这一格改造并建造"，每条都要问这一格够不够得着。以前每问一次都从头算一遍
// 这位玩家所有建筑能到的范围；现在同一个局面里算一次、记下来，后面直接查。
//
// 什么时候重算：记下的结果挂在局面的 hexes（地图上每一格的状态）这个对象上，再按"哪张地图、哪个座位、航行范围几格"分开记，
// 拿的时候还要对一下 bridges（版图上的桥）是不是同一个对象。所以：
//  - 新建了建筑、升级、放了时间旅行板块：引擎生成新的 hexes，挂不上旧的，重算
//  - 推了航行轨、换了回合奖励板块（河边工坊 +1）、拿了"航运"、派系加的航行值：航行范围变了，key 不一样，重算
//  - 建了桥：引擎生成新的 bridges，对不上，重算
//  - 只是转换资源、拿收入这类不动地图的：hexes、bridges 还是原来那两个对象，航行范围也一样，直接用记下的
// 这要求引擎不原地改 hexes、bridges（一直是这样：每一步都生成新的对象，旧局面不变）。
// 记下的东西挂在 WeakMap 上：局面没人用了，记下的跟着一起回收，不会越攒越多

interface ReachEntry {
    bridges: GameState["bridges"];
    beans: GameState["beans"];
    towers: GameState["towers"];
    ext: PlayerState["ext"];
    reach: ReadonlySet<HexId>;
}
const reachCache = new WeakMap<GameState["hexes"], Map<string, ReachEntry>>();

/** 这位玩家够得着的格子（不含时间旅行板块那条特例）。extra：这一次的航行范围另外加几格（蜥蜴 pyc 等） */
export function reachSet(state: GameState, seat: Seat, extra = 0): ReadonlySet<HexId> {
    const range = reachRange(state.players[seat]) + extra;
    const key = `${state.options.mapId}|${seat}|${range}`;
    let byKey = reachCache.get(state.hexes);
    if (byKey === undefined) {
        byKey = new Map();
        reachCache.set(state.hexes, byKey);
    }
    const ext = state.players[seat].ext;
    const hit = byKey.get(key);
    if (hit !== undefined && hit.bridges === state.bridges && hit.beans === state.beans && hit.towers === state.towers && hit.ext === ext) return hit.reach;
    const geo = geometryOf(state);
    // 武僧的豆连出来的虚拟桥以及派系 virtualBridges 也算
    const ownBridges = bridgesFor(state, seat, geo);
    const reach = new Set(hexesInReach(geo, reachOrigins(state, seat), range, ownBridges));
    byKey.set(key, { bridges: state.bridges, beans: state.beans, towers: state.towers, ext, reach });
    return reach;
}

/** 这一格在不在这位玩家的可达范围内。自己的时间旅行板块所在的格子一定算（在上面建造不用再看够不够得着） */
export function isInReach(state: GameState, seat: Seat, hex: HexId, extra = 0): boolean {
    if (state.hexes[hex]?.chrono === seat) return true;
    return reachSet(state, seat, extra).has(hex);
}