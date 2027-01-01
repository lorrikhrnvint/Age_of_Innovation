// 船扩：船厂面板最下面那一块"船只移动"特殊行动。
//
// 规则（按玩家口述）：
//  - 帆船只在两个状态：停在版图的河流格上，或者在自己的供应堆里；每人最多 3 艘（START_SHIPS）。
//  - 贸易标记也只有两个状态：放在别的玩家的建筑上，或者在自己的供应堆里；每人 15 个（MARKS_TOTAL）。
//  - 每个大轮只能做一次这个特殊行动，占一个主行动。做的时候把自己在版图上的帆船都挪一遍：
//    每一艘最多挪"当前航行科技等级"格，可以给某一艘多付 1 点能量让它多挪 1 格。
//  - 能落到的地方：直接相邻的河流格；还有"没有自己贸易标记的、别人建筑所在的临海陆地格"——
//    落到建筑上的那艘船这次马上就不能再动，而且一次行动结束时它换成本人的贸易标记。
//    一栋建筑上只能停一艘船，也不能两艘船挤到同一栋建筑上。贸易标记不够时这一步就不许走。
//    一栋建筑能被其他玩家各放一个贸易标记（自己放过的不能重复放），所以格子上记的是 marks 数组（CONTRACT_VERSION 60）。
//  - 运河（规则里"行经相邻的运河到另一端的河流格"）：82 版起写进地图数据（MapDef.canals），
//    主版图一条——E7、E8 之间那条紫色的桥，两头是引擎 D10 与 F10 两格河，走一步就能过去（两边都算）；
//    运河不算任何人的桥，也不影响 E7 与 E8 相邻。见 canalAcross。
//  - 帆船自己也当起点用（CONTRACT_VERSION 59）：船紧挨着的地形格（河流格不算）都能改造 / 建造，
//    不按航行等级往外延伸——船在哪儿，就只有它那 6 个邻居算数（shipReachSet）。
//  - 建工坊的时候，如果这一格旁边（相邻 6 格）有自己的帆船，可以把那一艘退回供应堆，
//    换掉工坊的 1 工具、2 金币（改造要的铲子工具照付）：terraformAndBuild 的 shipPay（shipNextTo 找那艘船）。
import { BOX_MAX, MARKS_TOTAL, SHIPS_TOTAL } from "./constants.js";
import { competencyDef } from "./content/competencies.js";
import { settleLeeches } from "./leech.js";
import { geometryOf, reachRange, sailingLevel } from "./reach.js";
import { payPower } from "./power.js";
import { shipsOf } from "./rules.js";
import { shipUseScience, tradeBoxes } from "./shipSkills.js";
import { checkFreeAction, type Applied } from "./turn.js";
import {
    CONTRACT_VERSION,
    type GameEvent, type GameState, type HexId, type HexState, type MapGeometry, type PlayerState, type RuleError, type Seat, type Structure,
    type StructureType, type TurnInfo,
} from "./types.js";
import { structuresOn } from "./stack.js";

/**
 * 船扩：船在别人的建筑上换成贸易标记时，船的主人拿多少箱子与分。
 * 按建筑分组（玩家口述）：工坊、行会、灯塔、学院 → 2 箱 + 1 分；船厂、要塞、大学、纪念碑 → 3 箱 + 2 分。
 * 对应到引擎里的建筑类型：灯塔＝塔楼 tower、学院＝学校 school、要塞＝宫殿 palace。
 * 两组正好是"能量值 1~2"和"能量值 3~4"（constants.ts 的 STRUCTURE_POWER），所以这张表是显式写出来的，改哪一格直接改这里
 */
export const TRADE_BONUS: Record<StructureType, { boxes: number; vp: number }> = {
    workshop: { boxes: 2, vp: 1 },
    guild: { boxes: 2, vp: 1 },
    school: { boxes: 2, vp: 1 },
    tower: { boxes: 2, vp: 1 },
    shipyard: { boxes: 3, vp: 2 },
    palace: { boxes: 3, vp: 2 },
    university: { boxes: 3, vp: 2 },
    monument: { boxes: 3, vp: 2 },
};

/** 大建筑：大学 / 宫殿 / 船厂 / 纪念碑（船扩能力板块「贸易得分」在这上面放标记多拿分） */
export const BIG_STRUCTURES: readonly StructureType[] = ["university", "palace", "shipyard", "monument"];

/**
 * 贸易标记放在这一格时按哪座建筑结算：一格只有一座就是它自己；
 * 一格两座（改造家拆的、小人族再盖的、双筑人一次盖两座）取"最高级"的那座——大建筑优先，
 * 其次行会 / 塔楼 / 学校，最后工坊；两座同档（都是工坊 / 行会）按前面的那座
 */
export function tradeStructureOf(h: HexState): StructureType {
    const owner = h.structure?.owner;
    const structures = structuresOn(h).filter((s) => s.owner === owner);
    if (structures.length === 0) return h.structure!.type;
    const rank = (s: Structure) => TRADE_BONUS[s.type] ?? { boxes: 0, vp: 0 };
    let best = structures[0];
    for (const s of structures.slice(1)) {
        const a = rank(s);
        const b = rank(best);
        if (a.boxes > b.boxes || (a.boxes === b.boxes && a.vp > b.vp)) best = s;
    }
    return best.type;
}

/** 这一格是不是河流格（版图上画成水的那几格） */
export function isRiver(state: GameState, hex: HexId): boolean {
    return geometryOf(state).byId[hex]?.river === true;
}

/** 这一格是不是"临海"的陆地格：挨着至少一格河流格（和 roundScore 的 isRiverside 一个意思） */
export function isCoastal(state: GameState, hex: HexId): boolean {
    const geo = geometryOf(state);
    const h = geo.byId[hex];
    if (h === undefined || h.river) return false;
    return around(geo, hex).some((n) => geo.byId[n]?.river === true);
}

/** 一格的 6 个邻居（引擎 map.ts 的 neighbors 是内部实现，这里按同一套 odd-r 排法算，免得把地图模块的缓存也拖进来） */
export function around(geo: ReturnType<typeof geometryOf>, hex: HexId): HexId[] {
    const h = geo.byId[hex];
    const dirs: [number, number][] = h.row % 2 === 0
        ? [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]]
        : [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
    const result: HexId[] = [];
    for (const [dr, dc] of dirs) {
        const row = h.row + dr;
        const col = h.col + dc;
        if (row < 0 || col < 0) continue;
        const id = String.fromCharCode(65 + row) + (col + 1);
        if (id in geo.byId) result.push(id);
    }
    return result;
}

/** 玩家地图上所有的船：船编号 → 所在格 */
export function shipsOnMap(p: PlayerState): { ship: number; hex: HexId }[] {
    const pos = p.shipPos ?? {};
    return Object.keys(pos)
        .map((k) => ({ ship: Number(k), hex: pos[Number(k)] }))
        .sort((a, b) => a.ship - b.ship);
}

/** 这一格上有没有船（谁的都算）：一栋建筑上只能停一艘 */
export function shipOnHex(state: GameState, hex: HexId): { seat: Seat; ship: number } | null {
    for (const p of state.players) {
        for (const s of shipsOnMap(p)) if (s.hex === hex) return { seat: p.seat, ship: s.ship };
    }
    return null;
}

/** 这个人一共有几个船位：平常 3 个；创新板块 25 贸易船队加了 2 个（shipSlots 写 5） */
export function shipSlots(p: PlayerState): number {
    return Math.max(SHIPS_TOTAL, p.shipSlots ?? SHIPS_TOTAL);
}

/** 船厂建好了没有（船厂是第 6 种建筑，每人 1 座；建好了规划板上就没有了） */
export function hasShipyard(p: PlayerState): boolean {
    return p.buildingsLeft.shipyard === 0;
}

// ---------- 帆船当"起点"：旁边的地形格能改造；建工坊时可以退一艘船抵掉工坊的花费 ----------

const EMPTY_HEXES: ReadonlySet<HexId> = new Set<HexId>();

/**
 * 记下的"从帆船出发够得着的格子"。挂在这一步的 players 上：
 * 挪了船、退了一艘船都会生成新的 players，自然重算
 */
const shipReachCache = new WeakMap<GameState["players"], Map<Seat, ReadonlySet<HexId>>>();

/**
 * 帆船旁边能改造 / 建造的地形格（船扩）：每一艘船紧挨着的 6 格里，非河流的那几格。
 * 规则只认"相邻"这一层，不按航行等级往外延伸——船挪一格，够得着的范围跟着挪一格
 */
export function shipReachSet(state: GameState, seat: Seat): ReadonlySet<HexId> {
    const p = state.players[seat];
    if (p === undefined) return EMPTY_HEXES;
    const ships = shipsOnMap(p);
    if (ships.length === 0) return EMPTY_HEXES;
    let bySeat = shipReachCache.get(state.players);
    if (bySeat === undefined) {
        bySeat = new Map();
        shipReachCache.set(state.players, bySeat);
    }
    const hit = bySeat.get(seat);
    if (hit !== undefined) return hit;
    const geo = geometryOf(state);
    const reach = new Set<HexId>();
    for (const s of ships) {
        if (geo.byId[s.hex]?.river !== true) continue; // 只有河流格上的帆船才提供相邻陆地可达性
        for (const n of around(geo, s.hex)) {
            if (geo.byId[n]?.river === true) continue; // 河流格不能改造、不能建
            reach.add(n);
        }
    }
    bySeat.set(seat, reach);
    return reach;
}

/**
 * 这一格旁边有没有自己位于河流格上的帆船：有就返回那艘船的编号（建工坊时把它退回供应堆，工坊就免费），没有返回 null。
 * 按规则书规定，只有处于河流格上的己方帆船才算数（已上岸停在他人建筑上待结算交易的船不算）
 */
export function shipNextTo(state: GameState, seat: Seat, hex: HexId): number | null {
    const p = state.players[seat];
    if (p === undefined) return null;
    const geo = geometryOf(state);
    const near = around(geo, hex);
    for (const s of shipsOnMap(p)) {
        if (geo.byId[s.hex]?.river === true && near.includes(s.hex)) return s.ship;
    }
    return null;
}

/**
 * 这一格旁边自己有哪几艘船（按编号排）。双筑人一次建两座工坊时，每座都能各退一艘抵费：
 * 第一座用 shipPay 那艘、第二座用 shipPay2 那艘
 */
export function shipsNextTo(state: GameState, seat: Seat, hex: HexId): number[] {
    const p = state.players[seat];
    if (p === undefined) return [];
    const geo = geometryOf(state);
    const near = around(geo, hex);
    const out: number[] = [];
    for (const s of shipsOnMap(p)) {
        if (geo.byId[s.hex]?.river === true && near.includes(s.hex)) out.push(s.ship);
    }
    return out.sort((a, b) => a - b);
}

/**
 * 这艘船这次最多能免费挪几格（84 版起）：航行轨等级 + 过去与未来扩展「航行 +1」能力板块 + 当轮持有的「河边工坊（航行 +1）」跳过奖励板
 * （即 reachRange(p)）；付 1 点能量再多 1 格。83 版及更早老存档仅按航行轨等级算
 */
export function shipSteps(p: PlayerState, extraPower: boolean, legacyTrackOnly = false): number {
    const base = legacyTrackOnly ? sailingLevel(p) : reachRange(p);
    return Math.max(0, base) + (extraPower ? 1 : 0);
}

/** 从一个河流格出发，只走河流格，最多 steps 步能到的河流格（含步数）。运河接上了以后也走这里 */
function riverDistances(state: GameState, from: HexId, steps: number): Map<HexId, number> {
    const dist = new Map<HexId, number>();
    if (!isRiver(state, from) || steps <= 0) return dist;
    const geo = geometryOf(state);
    let frontier: HexId[] = [from];
    for (let step = 1; step <= steps && frontier.length > 0; step++) {
        const next: HexId[] = [];
        for (const id of frontier) {
            // 相邻的河流格，再加上运河的另一头（82 版：运河也只是一步，和普通走一格一样花 1 点移动力）
            const spots = [...around(geo, id)];
            const across = canalAcross(geo, id);
            if (across !== null) spots.push(across);
            for (const n of spots) {
                if (!isRiver(state, n) || dist.has(n) || n === from) continue;
                dist.set(n, step);
                next.push(n);
            }
        }
        frontier = next;
    }
    return dist;
}

/**
 * 运河（82 版）：这一格河流格通过运河走一步能到的另一格河流格；这一格没有运河就返回 null。
 * 每条运河两头都算（从哪一头过去都是 1 格）。运河不算桥：它不进 state.bridges，也不改陆地格之间的相邻关系
 */
export function canalAcross(geo: MapGeometry, hex: HexId): HexId | null {
    for (const [a, b] of geo.canals) {
        if (a === hex) return b;
        if (b === hex) return a;
    }
    return null;
}

/** 一艘船能落到的目标：普通河流格，或者"能上岸交易"的别人建筑格 */
export interface ShipTarget {
    hex: HexId;
    /** 走过去要几步 */
    steps: number;
    /** 这一格是别人的建筑（落上去就结束这艘船的移动，行动结束换成贸易标记） */
    trade: boolean;
}

/**
 * 这艘船现在能落到哪几格（不看到能量：能量够得着、多走一格付 1 点的也在里面，steps 会说明要几步）。
 * 说不清（船不在河上）就返回空数组
 */
export function shipTargets(state: GameState, seat: Seat, ship: number): ShipTarget[] {
    const p = state.players[seat];
    const from = p.shipPos?.[ship];
    if (from === undefined || !isRiver(state, from)) return [];
    const reach = shipReach(state, seat, ship);
    // 免费额度剩下的 + 还能额外用能量多走的步数（109 版起花几点能量就走几格；85~108 版每艘船至多额外付 1 点走 1 格）
    const max = reach.free + reach.power;
    const dist = riverDistances(state, from, max);
    const result: ShipTarget[] = [];
    for (const [hex, steps] of dist) result.push({ hex, steps, trade: false });
    // 从走过的那几格再上岸一步：临海的、别人建筑的、没有自己贸易标记的、还没有船停着的格子
    // 起点自己也算一站（steps 0）：船就停在建筑旁边时，上岸只要 1 步，不用先挪开
    for (const [riverHex, steps] of [[from, 0] as [HexId, number], ...dist]) {
        for (const n of around(geometryOf(state), riverHex)) {
            if (!isCoastal(state, n)) continue;
            const h = state.hexes[n];
            if (h === undefined || h.structure === null) continue;
            if (h.structure.owner === seat) continue; // 自己的建筑不做交易
            if (h.marks?.includes(seat)) continue; // 这栋楼上已经有自己的贸易标记了；别人的标记不挡
            if (shipOnHex(state, n) !== null) continue; // 一栋建筑上只能停一艘船
            if (result.some((t) => t.hex === n)) continue;
            const total = steps + 1;
            if (total > max) continue;
            result.push({ hex: n, steps: total, trade: true });
        }
    }
    return result.sort((a, b) => a.steps - b.steps || a.hex.localeCompare(b.hex));
}

/** 这个特殊行动现在能不能开（不看具体挪哪艘船）：用没用过、主行动 */
export function validateShipMoveStart(state: GameState, seat: Seat): RuleError | null {
    return shipMoveGate(state, seat, false);
}

/**
 * validateShipMoveStart 和 validateShipMove 共用的检查。
 * moving 为真表示"这次八边形已经在挪船了"（shipMoveActive）：那时 specialsUsed 里已经有它自己，不能当成"这一轮做过了"
 * 不要求先造船厂：造不造船厂都能做一次船只移动（船厂只影响船厂技能板块上的特殊行动）
 * 船只移动是一般橙色八边形特殊行动：占掉这个回合（turn）的主行动，所以一个回合里只能做一次；
 * 但船厂这块只看自己的叉（SHIP_MOVE_SOURCE），创新板块 25 那块、额外公共行动条 4 能量那格是另外两个
 * 按钮，各有各的叉、互不阻挡——同一个大轮里换到自己下个回合还能再做另一处
 * 版图上一艘船都没有也能开（开完直接"结束船只移动"）
 */
function shipMoveGate(state: GameState, seat: Seat, moving: boolean): RuleError | null {
    const error = checkFreeAction(state, seat);
    if (error !== null) return error;
    // 船只移动是船扩的内容：没开船扩的局一次也开不了（不然会白占一个主行动）
    if (!shipsOf(state)) return "bad-move";
    const p = state.players[seat];
    if (p.passed) return "main-action-done";
    const turn = state.turn!;
    if (!moving && p.specialsUsed.includes(SHIP_MOVE_SOURCE)) return "action-taken";
    // 已经在挪船了：船扩书本行动 1 开的那次不能再开一次船厂这块；挪过了就不能重开
    if (!moving && turn.shipMoveActive === true) {
        const moved = Object.keys(turn.shipWalk ?? {}).length > 0 || (turn.shipDone ?? []).length > 0;
        if (moved || turn.shipMoveSteps !== undefined || turn.shipMoveNoCross === true) return "action-taken";
    }
    // 这个回合的主行动已经用掉就不能再开
    if (turn.shipMoveActive !== true && turn.mainActionDone) return "main-action-done";
    return null;
}

/** 特殊行动在 specialsUsed 里的名字（船厂面板最下面那块） */
export const SHIP_MOVE_SOURCE = "shipyard";

/**
 * 这次船只移动里，这一艘船还能怎么走。
 * 规则：每艘船有"有效航行值"格免费额度；85 版起每艘船至多额外支付 1 点能量多走 1 格（付过一次就不能再付）。
 * 84 版及更早老存档保留无限付能量重放兼容。
 */
export interface ShipReach {
    /** 这次行动里这艘船已经走了几格 */
    walked: number;
    /** 这艘船这次的免费额度（有效航行值） */
    total: number;
    /** 还能免费走几格 */
    free: number;
    /** 这艘船这次是否已经付过额外能量 */
    paid: boolean;
    /** 这艘船还能额外付几点能量多走几格（109 版起就是碗 III 里现有的能量数；85~108 版最多 1，已付过则为 0） */
    power: number;
    /** 不能再动：上了别人的建筑，或者既没免费额度也不能再付能量了 */
    finished: boolean;
}

export function shipReach(state: GameState, seat: Seat, ship: number): ShipReach {
    const p = state.players[seat];
    const turn = state.turn!;
    const paid = (turn.shipPower ?? []).includes(ship);
    const walked = (turn.shipWalk ?? {})[ship] ?? 0;
    // 船扩书本行动 1（shipMoveSteps）：每艘船固定几格，不看航行等级，也不能付能量多走（power 恒为 0，界面就不显示发光的格子）
    const fixed = turn.shipMoveSteps;
    const cv = state.contractVersion ?? CONTRACT_VERSION;
    const legacy = cv < 84;
    const total = fixed === undefined ? shipSteps(p, false, legacy) : fixed;
    const done = (turn.shipDone ?? []).includes(ship);
    const free = Math.max(0, total - walked);
    // 109 版起：不多收着付，碗 III 里有多少能量就能多走几格（花 X 点能量走 X 步）；85~108 版每艘船至多额外付 1 点走 1 格
    const power = fixed !== undefined
        ? 0
        : cv >= 109
            ? Math.max(0, p.power[2])
            : cv >= 85 ? (paid ? 0 : Math.min(1, Math.max(0, p.power[2]))) : Math.max(0, p.power[2]);
    return { walked, total, free, paid, power, finished: done || (free === 0 && power === 0) };
}

/**
 * 走 steps 步要付几点能量：免费额度还剩几格就走几格不要钱，超出去的每格 1 点；
 * 已经走过来、已经付过的那几格不再重复收（walked 超过 total 的部分就是付过的）
 */
export function shipStepCost(reach: ShipReach, steps: number): number {
    return Math.max(0, reach.walked + steps - reach.total) - Math.max(0, reach.walked - reach.total);
}

/** 挪一艘船：这一艘、到这一格、付不付能量，行不行 */
export function validateShipMove(
    state: GameState, seat: Seat, ship: number, to: HexId, power = false,
): RuleError | null {
    const error = shipMoveGate(state, seat, state.turn!.shipMoveActive === true);
    if (error !== null) return error;
    const p = state.players[seat];
    if (!Number.isInteger(ship) || ship < 0 || ship >= shipSlots(p)) return "bad-move";
    const from = p.shipPos?.[ship];
    if (from === undefined) return "bad-move"; // 这艘船在供应堆里
    const reach = shipReach(state, seat, ship);
    if (reach.finished) return "action-taken"; // 这艘船这次已经走完了（走满额度 / 上了建筑）
    const target = shipTargets(state, seat, ship).find((t) => t.hex === to);
    if (target === undefined) return "bad-move";
    // 超过免费额度的步数，每步付 1 点能量（能量够就一直走，直到自己停）
    const cost = shipStepCost(reach, target.steps);
    if (cost === 0) {
        if (power) return "bad-move"; // 用不着付能量
    } else if (power !== true) {
        return "bad-move"; // 这几格要付能量才够
    } else if (payPower(p, cost) === null) {
        return "insufficient-power";
    }
    if (target.trade) {
        // 落上去就要换贸易标记：标记不够这一步就走不了（规则：三艘船去别人建筑上、只有两个标记时，第三艘走不了）
        const pendingTrades = shipsOnMap(p).filter((s) => state.hexes[s.hex]?.structure?.owner !== seat
            && state.hexes[s.hex]?.structure != null).length;
        const marks = p.marks ?? 0;
        if (marks - pendingTrades < 1) return "insufficient-resources";
    }
    return null;
}

/** 挪一艘船（一步、或者一次跨几格）。调用前先用 validateShipMove 检查 */
export function applyShipMove(
    state: GameState, seat: Seat, ship: number, to: HexId, power = false,
): Applied {
    const p = state.players[seat];
    const turn = state.turn!;
    const from = p.shipPos![ship];
    const reach = shipReach(state, seat, ship);
    const steps = shipTargets(state, seat, ship).find((t) => t.hex === to)?.steps ?? 1;
    // 超过免费额度的步数每步 1 点能量（和 validateShipMove 一个算法）
    const cost = power ? shipStepCost(reach, steps) : 0;
    const trade = state.hexes[to]?.structure != null && state.hexes[to]?.structure?.owner !== seat;
    const events: GameEvent[] = [{ type: "shipMoved", seat, ship, from, to }];
    let player: PlayerState = { ...p, shipPos: { ...p.shipPos, [ship]: to } };
    if (cost > 0) {
        const paid = payPower(p, cost);
        if (paid !== null) player = { ...paid, shipPos: player.shipPos };
        events.push({ type: "resources", seat, delta: { power: -cost }, reason: "shipMove" });
    }
    const walk = { ...(turn.shipWalk ?? {}) };
    walk[ship] = (walk[ship] ?? 0) + steps;
    // 船扩书本行动 1 开的那次（shipMoveSteps）、主版图下面 4 能量公共行动开的那次（shipMoveNoCross）：
    // 主行动已经用掉，不往 specialsUsed 里记船厂那个叉——那一轮的八边形特殊行动是另一回事，不能被它们顺手用掉
    const fromBook = (turn.shipMoveSteps ?? undefined) !== undefined || turn.shipMoveNoCross === true;
    const nextTurn: TurnInfo = {
        ...turn,
        // 第一次挪船就把主行动用掉，并把这次特殊行动记成用过了；后面几艘船还能接着挪
        mainActionDone: true,
        shipMoveActive: true,
        shipWalk: walk,
        shipPower: cost > 0 && !(turn.shipPower ?? []).includes(ship) ? [...(turn.shipPower ?? []), ship] : turn.shipPower,
        // 上了别人的建筑就结束这艘船（行动结束时换成本人的贸易标记）
        shipDone: trade ? [...(turn.shipDone ?? []), ship] : turn.shipDone,
    };
    return {
        state: {
            ...state,
            players: state.players.map((x) => (x.seat === seat
                ? {
                    ...player,
                    specialsUsed: fromBook || x.specialsUsed.includes(SHIP_MOVE_SOURCE)
                        ? x.specialsUsed
                        : [...x.specialsUsed, SHIP_MOVE_SOURCE],
                }
                : x)),
            turn: nextTurn,
        },
        events,
    };
}

/** 结束这次船只移动：停在别人建筑上的船换成本人的贸易标记 */
export function validateShipMoveEnd(state: GameState, seat: Seat): RuleError | null {
    const error = checkFreeAction(state, seat);
    if (error !== null) return error;
    if (state.turn!.shipMoveActive !== true) return "bad-move";
    return null;
}

/** 结束这次船只移动并把贸易标记放下。调用前先用 validateShipMoveEnd 检查 */
export function applyShipMoveEnd(state: GameState, seat: Seat): Applied {
    const p = state.players[seat];
    const events: GameEvent[] = [];
    let marks = p.marks ?? MARKS_TOTAL;
    let ships = p.ships ?? 0;
    let boxes = p.boxes ?? 0;
    let vp = p.vp;
    let traded = 0;
    const shipPos: Record<number, HexId> = { ...(p.shipPos ?? {}) };
    const hexes = { ...state.hexes };
    const players = [...state.players];
    // 船在别人建筑上换成贸易标记时，建筑的所有者可以选"-1 分换 1 箱"：一家一格问一次，按贸易顺序排队
    const pending = [...state.pending];
    for (const s of shipsOnMap(p)) {
        const h = hexes[s.hex];
        const owner = h?.structure?.owner;
        // 只在"别人的建筑"上换标记；停在河里（包括自己建筑？自己建筑上不了船）的船留着
        if (h === undefined || h.structure === null || owner === seat) continue;
        if (marks <= 0) continue; // 兜底：不该发生（validateShipMove 已经挡住）
        const structure = tradeStructureOf(h);
        const bonus = TRADE_BONUS[structure] ?? { boxes: 0, vp: 0 };
        // 船厂技能板块（船扩）：03 每次贸易多 1 箱
        const extraBoxes = tradeBoxes(p);
        marks -= 1;
        hexes[s.hex] = { ...h, marks: [...(h.marks ?? []), seat] };
        delete shipPos[s.ship];
        // 退回供应堆：供应堆最多就是自己的船位（25 贸易船队给了 5 个），多出来的不记
        ships = Math.min(shipSlots(p), ships + 1);
        // 船的主人按这座建筑的类型拿箱子与分
        boxes = Math.min(boxes + bonus.boxes + extraBoxes, BOX_MAX);
        vp += bonus.vp;
        // 船扩能力板块「贸易得分」：在大建筑上放贸易标记 2 分、小建筑 1 分（另算，和上面的贸易奖励叠加）
        const markVp = p.competencies.reduce((sum, c) => {
            const table = competencyDef(c)?.tradeMarkVp;
            if (table === undefined) return sum;
            return sum + (BIG_STRUCTURES.includes(structure) ? table.big : table.small);
        }, 0);
        if (markVp > 0) {
            vp += markVp;
            events.push({ type: "resources", seat, delta: { vp: markVp }, reason: "competency" });
        }
        traded += 1;
        events.push({ type: "shipTraded", seat, hex: s.hex }, { type: "shipReturned", seat, ship: s.ship });
        events.push({ type: "tradeBonus", seat, hex: s.hex, structure, boxes: bonus.boxes + extraBoxes, vp: bonus.vp });
        // 建筑的所有者：手里有分才问得出来"-1 分换 1 箱"，没分别问了
        if (owner !== null && owner !== undefined && players[owner] !== undefined && players[owner].vp >= 1) {
            pending.push({
                id: `tradeBox-${state.version}-${s.hex}-${owner}`,
                seat: owner,
                kind: "tradeBox",
                hex: s.hex,
                boxes: 1,
                vp: 1,
            });
        }
    }
    // 船厂技能板块（船扩）：10 每用 1 艘船任选学科前进 1 级（这次贸易了几座建筑就前进几次）
    const levelCount = traded * shipUseScience(p);
    for (let i = levelCount - 1; i >= 0; i--) {
        pending.unshift({ id: `trade-${state.version}-${seat}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    return {
        state: {
            ...state,
            hexes,
            players: state.players.map((x) => (x.seat === seat
                ? { ...x, shipPos, marks, ships, boxes, vp }
                : x)),
            pending,
            turn: { ...state.turn!, shipMoveActive: false, shipMoveSteps: undefined, shipMoveNoCross: undefined },
        },
        events,
    };
}

// ---------- 被贸易的建筑：所有者可以 -1 分换 1 箱 ----------

function pruneBoxDecisions(state: GameState, seat: Seat): GameState {
    const vp = state.players[seat].vp;
    const filtered = state.pending.filter((d) => {
        if (d.seat !== seat) return true;
        if (d.kind === "tradeBox") return vp >= d.vp;
        if (d.kind === "shipPayBox") return vp >= 1;
        return true;
    });
    return filtered.length === state.pending.length ? state : { ...state, pending: filtered };
}

export function validateTradeBox(state: GameState, seat: Seat, accept = false): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "tradeBox") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (accept && state.players[seat].vp < d.vp) return "insufficient-resources";
    return null;
}

/** 回应"-1 分换 1 箱"：接收就扣 1 分、拿 1 箱（箱子满 15 就只扣分）；不接收什么都不变 */
export function applyTradeBox(state: GameState, seat: Seat, accept: boolean): Applied {
    const d = state.pending[0];
    if (d.kind !== "tradeBox") throw new Error("队列第一个不是贸易换箱");
    const rest = state.pending.slice(1);
    const p = state.players[seat];
    if (!accept) {
        return { state: { ...state, pending: rest }, events: [{ type: "tradeBox", seat, hex: d.hex, accepted: false }] };
    }
    const boxes = Math.min((p.boxes ?? 0) + d.boxes, BOX_MAX);
    const updated: GameState = {
        ...state,
        pending: rest,
        players: state.players.map((x) => (x.seat === seat ? { ...x, boxes, vp: x.vp - d.vp } : x)),
    };
    const settled = settleLeeches(pruneBoxDecisions(updated, seat), seat);
    return {
        state: settled.state,
        events: [{ type: "tradeBox", seat, hex: d.hex, accepted: true }, ...settled.events],
    };
}

// ---------- 用船抵掉工坊花费以后：可以 -1 分换 1 交易点（1 箱） ----------

export function validateShipPayBox(state: GameState, seat: Seat, accept = false): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "shipPayBox") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (accept && state.players[seat].vp < 1) return "insufficient-resources";
    return null;
}

/** 回应"用船抵费后 -1 分换 1 箱"：接收就扣 1 分、拿 1 箱（箱子满 15 就只扣分）；不接收什么都不变 */
export function applyShipPayBox(state: GameState, seat: Seat, accept: boolean): Applied {
    const d = state.pending[0];
    if (d.kind !== "shipPayBox") throw new Error("队列第一个不是用船抵费的换箱");
    const rest = state.pending.slice(1);
    const p = state.players[seat];
    if (!accept) {
        return { state: { ...state, pending: rest }, events: [{ type: "shipPayBox", seat, hex: d.hex, accepted: false }] };
    }
    const boxes = Math.min((p.boxes ?? 0) + 1, BOX_MAX);
    const updated: GameState = {
        ...state,
        pending: rest,
        players: state.players.map((x) => (x.seat === seat ? { ...x, boxes, vp: x.vp - 1 } : x)),
    };
    const settled = settleLeeches(pruneBoxDecisions(updated, seat), seat);
    return {
        state: settled.state,
        events: [{ type: "shipPayBox", seat, hex: d.hex, accepted: true }, ...settled.events],
    };
}

/**
 * 把局面上"船停在别人建筑上"这件事结掉（结束回合前的兜底：没人点"结束船只移动"也不会漏掉标记）。
 * 没在进行船只移动时原样返回
 */
export function settleShips(state: GameState, seat: Seat): Applied {
    if (state.turn?.shipMoveActive !== true || state.turn.seat !== seat) return { state, events: [] };
    return applyShipMoveEnd(state, seat);
}

// ---------- 拿到新帆船：挑一个码头旁边的河流格下水 ----------

/** 下一艘船用哪个编号（0 ~ SHIPS_TOTAL-1 里最小的空号；都在地图上就没有了，返回 -1） */
export function nextShipNumber(p: PlayerState): number {
    const pos = p.shipPos ?? {};
    for (let i = 0; i < shipSlots(p); i++) {
        if (pos[i] === undefined) return i;
    }
    return -1;
}

/** 回应"新船下水"：选的格必须是这个码头旁边的河流格 */
export function validateShipPlace(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "shipPlace") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(hex)) return "invalid-choice";
    return null;
}

/** 新拿到的帆船放到码头旁边的河流格上：供应堆少一艘，地图上多一艘。一个河格里可以停任意多艘 */
export function applyShipPlace(state: GameState, seat: Seat, hex: HexId): Applied {
    const p = state.players[seat];
    const ship = nextShipNumber(p);
    // 供应堆里没船、或者版图上没有空船位：这一步不该被排出来（shipDecisions 会先挡）。
    // 真撞上了就只把决策消掉，绝不能让"船"凭空多出来或者白少一艘
    if (ship < 0 || (p.ships ?? 0) <= 0) {
        return { state: { ...state, pending: state.pending.slice(1) }, events: [] };
    }
    const player: PlayerState = {
        ...p,
        ships: Math.max(0, (p.ships ?? 0) - 1),
        shipPos: { ...(p.shipPos ?? {}), [ship]: hex },
    };
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending: state.pending.slice(1),
        },
        events: [{ type: "shipPlaced", seat, ship, hex }],
    };
}

/**
 * 开始这次船只移动：先占掉这个回合的主行动、记成这一轮用过了（盖上船厂这块的叉），再一艘一艘挪。
 * 规则上是"一般橙色八边形特殊行动"：点一下就开始，占这个回合的主行动
 */
export function applyShipMoveStart(state: GameState, seat: Seat): Applied {
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat && !q.specialsUsed.includes(SHIP_MOVE_SOURCE)
                ? { ...q, specialsUsed: [...q.specialsUsed, SHIP_MOVE_SOURCE] }
                : q)),
            turn: { ...state.turn!, mainActionDone: true, shipMoveActive: true, shipWalk: {}, shipPower: [], shipDone: [], shipMoveSteps: undefined, shipMoveNoCross: undefined },
        },
        events: [],
    };
}
