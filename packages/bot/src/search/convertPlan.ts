// 缺什么补什么（M9-6）：转换、爆能不单独做，只在"做某个主行动差一点资源"时，配一套最省的转换补上。
//  1. 先问引擎哪些主行动"差一点"：假想手上金币、工具、学者、碗 III 的能量都很多，这时能做、现在做不了的就是
//  2. 在假想的局面上试走它，手上少了多少就是它的费用；和真实手上的比，算出缺什么
//  3. 按"能量最便宜"的顺序补：能量不够先爆能；学者只能用 5 能量换；工具先用 3 能量换、再用多出来的学者换；
//     金币先用 1 能量换、再用多出来的工具、书换
//  4. 在真实局面上把这套转换走一遍，再让引擎验这个行动现在能不能做；不认就丢掉
//  5. 和别的主行动一起比分：换掉的资源已经从手上扣了，所以不会为了一个不值的行动乱换
// 书不假想（书只能用 5 能量换 1 本，很少是最省的；而且书的付法要分颜色，假想很多书会多出几十条候选）
import {
    DISCIPLINES, getLegalMoves, validateMove,
    type Discipline, type GameState, type Move, type PlayerState, type Seat,
} from "@aoi/engine/aoi";
import { FREE, tryApply } from "./turn.js";

/** 假想多给的量 */
const PLENTY = 60;

/** 一个主行动，加上做它之前要先走的转换 */
export interface Plan {
    /** 先走的转换、爆能（按顺序） */
    steps: Move[];
    /** 主行动 */
    action: Move;
}

/** 做一个主行动要付的：金币、工具、学者、碗 III 的能量 */
export interface Cost {
    coins: number;
    tools: number;
    scholars: number;
    power: number;
}

/** 假想的局面：seat 手上金币、工具、学者、碗 III 的能量都多给 PLENTY */
export function richState(state: GameState, seat: Seat): GameState {
    const p = state.players[seat];
    const rich: PlayerState = {
        ...p,
        coins: p.coins + PLENTY,
        tools: p.tools + PLENTY,
        scholars: p.scholars + PLENTY,
        power: [p.power[0], p.power[1], p.power[2] + PLENTY],
    };
    return { ...state, players: state.players.map((x) => (x.seat === seat ? rich : x)) };
}

const keyOf = (m: Move) => JSON.stringify(m);

/** 只差资源、现在做不了的主行动 */
export function nearMoves(state: GameState, seat: Seat, legalNow: readonly Move[]): Move[] {
    const now = new Set(legalNow.map(keyOf));
    return getLegalMoves(richState(state, seat), seat).filter((m) => !FREE.includes(m.t) && !now.has(keyOf(m)));
}

/** 在假想的局面上试走，看手上少了多少。得到的（负数）算 0。走不了返回 null */
export function costOf(rich: GameState, seat: Seat, move: Move): Cost | null {
    const after = tryApply(rich, seat, move);
    if (after === null) return null;
    const a = rich.players[seat];
    const b = after.players[seat];
    return {
        coins: Math.max(0, a.coins - b.coins),
        tools: Math.max(0, a.tools - b.tools),
        scholars: Math.max(0, a.scholars - b.scholars),
        power: Math.max(0, a.power[2] - b.power[2]),
    };
}

/**
 * 按费用配一套转换，让手上的够付。配不出来返回 null。
 * 顺序就是上面第 3 条：能量最便宜，先用能量；能量不够才用多出来的学者、工具、书
 */
export function conversionsFor(p: PlayerState, cost: Cost): Move[] | null {
    const short = {
        coins: Math.max(0, cost.coins - p.coins),
        tools: Math.max(0, cost.tools - p.tools),
        scholars: Math.max(0, cost.scholars - p.scholars),
    };
    // 多出来的（付完这个行动还剩的），可以拿去换
    let spareScholars = Math.max(0, p.scholars - cost.scholars);
    let spareTools = Math.max(0, p.tools - cost.tools);
    const spareBooks: Record<Discipline, number> = { ...p.books };

    // 能量：碗 III 现有的，加上把碗 II 爆进来最多能有的
    const powerMax = p.power[2] + Math.floor(p.power[1] / 2);
    let power = cost.power;
    const steps: Move[] = [];
    const convert = (conversion: Extract<Move, { t: "convert" }>["conversion"], times: number, color?: Discipline) => {
        if (times > 0) steps.push({ t: "convert", conversion, times, ...(color === undefined ? {} : { color }) });
    };

    // 学者：只能用 5 能量换
    if (short.scholars > 0) {
        if (p.scholarsInSupply < short.scholars || power + 5 * short.scholars > powerMax) return null;
        power += 5 * short.scholars;
        convert("power5ToScholar", short.scholars);
    }
    // 工具：先 3 能量换 1 个，不够再用多出来的学者
    const toolsByPower = Math.min(short.tools, Math.floor((powerMax - power) / 3));
    power += 3 * toolsByPower;
    convert("power3ToTool", toolsByPower);
    const toolsByScholar = short.tools - toolsByPower;
    if (toolsByScholar > spareScholars) return null;
    spareScholars -= toolsByScholar;
    convert("scholarToTool", toolsByScholar);
    // 金币：先 1 能量换 1 个，不够再用多出来的工具、书（哪种颜色的书多先用哪种）
    const coinsByPower = Math.min(short.coins, powerMax - power);
    power += coinsByPower;
    convert("power1ToCoin", coinsByPower);
    let coinsLeft = short.coins - coinsByPower;
    const coinsByTool = Math.min(coinsLeft, spareTools);
    spareTools -= coinsByTool;
    coinsLeft -= coinsByTool;
    convert("toolToCoin", coinsByTool);
    for (const color of [...DISCIPLINES].sort((x, y) => spareBooks[y] - spareBooks[x])) {
        const n = Math.min(coinsLeft, spareBooks[color]);
        coinsLeft -= n;
        convert("bookToCoin", n, color);
    }
    if (coinsLeft > 0) return null;

    // 碗 III 不够：先爆能（转换之前做）
    const sacrifice = Math.max(0, power - p.power[2]);
    if (sacrifice > 0) steps.unshift({ t: "sacrificePower", times: sacrifice });
    return steps;
}

/** 在真实局面上把转换走一遍，引擎认这个行动才算。返回走完转换的局面，不认返回 null */
export function checkPlan(state: GameState, seat: Seat, plan: Plan): GameState | null {
    let s = state;
    for (const step of plan.steps) {
        if (validateMove(s, seat, step) !== null) return null;
        const next = tryApply(s, seat, step);
        if (next === null) return null;
        s = next;
    }
    return validateMove(s, seat, plan.action) === null ? s : null;
}

/** 所有"差一点"、配上转换以后能做的主行动。each 里给的是走完转换的局面（还没做主行动） */
export function convertPlans(state: GameState, seat: Seat, legalNow: readonly Move[]): { plan: Plan; ready: GameState }[] {
    const near = nearMoves(state, seat, legalNow);
    if (near.length === 0) return [];
    const rich = richState(state, seat);
    const out: { plan: Plan; ready: GameState }[] = [];
    for (const action of near) {
        const cost = costOf(rich, seat, action);
        if (cost === null) continue;
        const steps = conversionsFor(state.players[seat], cost);
        if (steps === null || steps.length === 0) continue;
        const plan = { steps, action };
        const ready = checkPlan(state, seat, plan);
        if (ready !== null) out.push({ plan, ready });
    }
    return out;
}
