// 吸能：有人新建或升级了建筑，相邻的其他玩家可以获得能量，拿 N 点付 N-1 分。
// 能拿几点看的是邻居自己挨着的建筑（能量值加起来），和新建、升级的那座是什么建筑没有关系。
// 规则书：每次建造、每次升级各算一次。同一回合在同一格先建后升是两次，邻居可以吸两次（点数一样），
// 第二次按第一次拿完以后的能量碗和分数算。
// 谁和这一格相邻，按建造、升级那一刻的桥算：同一回合后来才建的桥不算（endturn.ts 把当时的桥传进来）。
import { structurePower } from "./city.js";
import { modified } from "./extension.js";
import { gainPower, leechOffer } from "./power.js";
import { isAdjacent, neighbors } from "./map.js";
import { palaceModified } from "./palaceExtension.js";
import { geometryOf } from "./reach.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import type { Bridge, Decision, GameEvent, GameState, HexId, MapGeometry, PlayerState, RuleError, Seat } from "./types.js";

/** 这位玩家的吸能参数（默认：距离 1、扣分减免 0） */
function leechParamsOf(state: GameState, p: PlayerState): { range: number; discount: number } {
    return palaceModified("leechParams", p, { range: 1, discount: 0 }, { state, player: p });
}

/** 从 hex 出发，走不超过 range 步（共享边和桥都算 1 步）能到的所有格子集合（不含 hex 本身） */
function hexesWithinSteps(geo: MapGeometry, bridges: readonly Bridge[], hex: HexId, range: number): Set<HexId> {
    const visited = new Set<HexId>([hex]);
    let frontier: HexId[] = [hex];
    for (let step = 0; step < range && frontier.length > 0; step++) {
        const next: HexId[] = [];
        for (const cur of frontier) {
            const adj = neighbors(geo, cur);
            for (const n of adj) {
                if (!visited.has(n)) { visited.add(n); next.push(n); }
            }
            for (const br of bridges) {
                const other = br.a === cur ? br.b : br.b === cur ? br.a : null;
                if (other !== null && !visited.has(other)) { visited.add(other); next.push(other); }
            }
        }
        frontier = next;
    }
    visited.delete(hex);
    return visited;
}

/**
 * builder 在 hex 建了东西：其他每位玩家和 hex 相邻的建筑，能量值加起来是多少。
 * 新建筑自己的能量值不算。没有相邻建筑的玩家不出现在结果里。
 * 相邻按 state.bridges 算：要按"建造那一刻的桥"算时，传一份 bridges 换成当时那些桥的局面（leechDecisions 就是这样做的）。
 */
export function leechAmounts(state: GameState, builder: Seat, hex: HexId): { seat: Seat; power: number }[] {
    const builderPlayer = state.players[builder];
    if (modified("leechDisabled", builderPlayer, { give: false, receive: false }, { state, player: builderPlayer }).give) {
        return [];
    }
    const geo = geometryOf(state);
    const totals = new Map<Seat, number>();
    const rangeCache = new Map<number, Set<HexId>>();
    const inRange = (range: number, id: HexId): boolean => {
        if (range <= 1) return isAdjacent(geo, state.bridges, id, hex);
        let set = rangeCache.get(range);
        if (set === undefined) {
            set = hexesWithinSteps(geo, state.bridges, hex, range);
            rangeCache.set(range, set);
        }
        return set.has(id);
    };
    for (const [id, h] of Object.entries(state.hexes)) {
        // 这一格算一块地：拆过的格子（改造家）两座的能量值加起来，不分成两块
        for (const s of structuresOn(h)) {
            if (s.owner === builder || id === hex) continue;
            const ownerPlayer = state.players[s.owner];
            if (modified("leechDisabled", ownerPlayer, { give: false, receive: false }, { state, player: ownerPlayer }).receive) continue;
            const range = leechParamsOf(state, ownerPlayer).range;
            if (!inRange(range, id)) continue;
            totals.set(s.owner, (totals.get(s.owner) ?? 0) + structurePower(s, state));
        }
    }
    // 按行动顺序排，从建造者的下一位开始
    const order = state.turnOrder;
    const start = order.indexOf(builder);
    const result: { seat: Seat; power: number }[] = [];
    for (let i = 1; i < order.length; i++) {
        const seat = order[(start + i) % order.length];
        const power = totals.get(seat);
        if (power !== undefined) result.push({ seat, power });
    }
    return result;
}

/**
 * seat 拿了一次能量以后，重新算他还没回应的吸能：后一次要按前一次拿完以后的能量碗和分数算。
 *  - 一点都拿不到了：去掉，不再问
 *  - 只能拿 1 点了（不用付分）：直接给，不再问
 *  - 别的：能拿几点、付几分改成现在的
 * 碗的余量和分数只会越拿越少，所以拿决策里现在的点数接着往下算就行
 */
export function settleLeeches(state: GameState, seat: Seat): Applied {
    const events: GameEvent[] = [];
    let player = state.players[seat];
    let pending = state.pending;
    for (let again = true; again;) {
        again = false;
        const kept: Decision[] = [];
        for (const d of pending) {
            if (d.kind !== "leech" || d.seat !== seat) { kept.push(d); continue; }
            const offer = leechOffer(d.power, player.power, player.vp, leechParamsOf(state, player).discount);
            if (offer === null) continue;
            if (offer.vpCost === 0) {
                player = { ...player, power: gainPower(player.power, offer.power).bowls };
                events.push({ type: "leech", seat, from: d.from, power: offer.power, vpCost: 0, accepted: true });
                again = true; // 碗又变了：前面算过的再算一遍
                continue;
            }
            kept.push(offer.power === d.power && offer.vpCost === d.vpCost ? d : { ...d, ...offer });
        }
        pending = kept;
    }
    if (pending.length === state.pending.length && pending.every((d, i) => d === state.pending[i])) return { state, events };
    return { state: { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)), pending }, events };
}

/**
 * 从 hex 向邻居发起吸能。
 * 一点能量都拿不到的不发起；不用付分的（只拿 1 点）直接自动接受；其余排进待决策队列。
 * nth：这一回合里这一格是第几次建造 / 升级（从 0 数）。同一格先建后升是两次，各发起一次：
 * 第 1 次的决策编号和以前一样，第 2 次起后面加 -2、-3……，编号不重复。
 * bridges：建造、升级那一刻版图上的桥（不传就是现在所有的桥），相邻按它算
 */
export function leechDecisions(
    state: GameState, builder: Seat, hex: HexId, nth = 0, bridges: Bridge[] = state.bridges,
): Applied {
    const events: GameEvent[] = [];
    let next = state;
    // 谁相邻按 bridges 算；能量碗、分数还是现在的
    for (const { seat, power: offered } of leechAmounts({ ...state, bridges }, builder, hex)) {
        const p = next.players[seat];
        const offer = leechOffer(offered, p.power, p.vp, leechParamsOf(next, p).discount);
        if (offer === null) continue;
        if (offer.vpCost === 0) {
            const gained = { ...p, power: gainPower(p.power, offer.power).bowls };
            next = { ...next, players: next.players.map((q) => (q.seat === seat ? gained : q)) };
            events.push({ type: "leech", seat, from: builder, power: offer.power, vpCost: 0, accepted: true });
            // 这一回合别的格子已经问过他、他还没回应的：碗变了，重新算
            const settled = settleLeeches(next, seat);
            next = settled.state;
            events.push(...settled.events);
        } else {
            const id = `leech-${state.version}-${hex}-${seat}${nth === 0 ? "" : `-${nth + 1}`}`;
            next = { ...next, pending: [...next.pending, { id, seat, kind: "leech", from: builder, ...offer }] };
        }
    }
    return { state: next, events };
}

/**
 * 这一步里建造 / 升级了的格子（turn.builtHexes 新多出来的那几项）：记下这时版图上有几座桥（turn.builtBridges）。
 * 回合结束发起吸能时，谁和这一格相邻按这时的桥算；同一回合后来才建的桥不算（endturn.ts）。applyMove 每一步最后调用
 */
export function recordBuilds(state: GameState): GameState {
    const turn = state.turn;
    if (turn === null) return state;
    const known = turn.builtBridges ?? [];
    const snaps = turn.builtBridgeSnapshots ?? [];
    if (known.length === turn.builtHexes.length && snaps.length === turn.builtHexes.length) return state;
    const builtBridges = turn.builtHexes.map((_, i) => known[i] ?? state.bridges.length);
    const snapshot = [...state.bridges];
    const builtBridgeSnapshots = turn.builtHexes.map((_, i) => snaps[i] ?? snapshot);
    return { ...state, turn: { ...turn, builtBridges, builtBridgeSnapshots } };
}

export function validateLeech(state: GameState, seat: Seat): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "leech") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return null;
}

/**
 * 回应吸能：接受就拿能量、付分；不接受什么都不变。调用前先用 validateLeech 检查。
 * 接受以后，这个人还没回应的别的吸能按拿完以后的碗和分数重新算（settleLeeches）
 */
export function applyLeech(state: GameState, seat: Seat, accept: boolean): Applied {
    const d = state.pending[0];
    if (d.kind !== "leech") throw new Error("队列第一个不是吸能");
    const rest = state.pending.slice(1);
    if (!accept) {
        return {
            state: { ...state, pending: rest },
            events: [{ type: "leech", seat, from: d.from, power: d.power, vpCost: d.vpCost, accepted: false }],
        };
    }
    const p = state.players[seat];
    // 照现在的碗和分数再算一遍（正常情况下和决策里写的一样）
    const offer = leechOffer(d.power, p.power, p.vp, leechParamsOf(state, p).discount) ?? { power: 0, vpCost: 0 };
    const taken = { ...p, power: gainPower(p.power, offer.power).bowls, vp: p.vp - offer.vpCost };
    const settled = settleLeeches({ ...state, players: state.players.map((q) => (q.seat === seat ? taken : q)), pending: rest }, seat);
    return {
        state: settled.state,
        events: [{ type: "leech", seat, from: d.from, power: offer.power, vpCost: offer.vpCost, accepted: true }, ...settled.events],
    };
}
