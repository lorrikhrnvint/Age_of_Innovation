/**
 * 船扩：码头标记（锚）。
 *
 * 规则：
 *  - 开局把初始建筑放完以后，由起始玩家开始、按行动顺序，每人把自己的 1 个码头标记放到自己的一座临河建筑下面。
 *    这一步没有任何临河建筑的人先不放；游戏过程中建出第一座临河建筑时立刻补上。
 *  - 所有临河建成的船厂自动获得码头标记。
 *  - 一个人只有 1 个码头标记，所以只有一格上有它。
 *  - 拿到帆船时，要选一个"码头相邻的河流格"把船放下去（dockRiverHexes）；
 *    版图上有码头或者船坞，才能拿船（canGetShip）。
 *
 * 补放在 applyMove 里统一做（syncDocks），不用每条建造路径各自记账。
 */
import { CONTRACT_VERSION, type Decision, type DecisionChoice, type GameEvent, type GameState, type HexId, type PlayerState, type RuleError, type Seat } from "./types.js";
import { SHIPS_TOTAL } from "./constants.js";
import { geometryOf } from "./reach.js";
import { around, isCoastal } from "./ships.js";
import { shipsOf } from "./rules.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";

/** 这个人所有临河的陆地建筑格（含船厂；一格两座建筑时按格算一次）。没开船扩的局没有码头这回事，一律空 */
export function dockOptions(state: GameState, seat: Seat): HexId[] {
    if (!shipsOf(state)) return [];
    const result: HexId[] = [];
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.structure === null || h.structure.owner !== seat || h.structure.outpost === true) continue;
        if (isCoastal(state, hex)) result.push(hex);
    }
    return result;
}

/** 这个人所有的船厂所在格（含创新板块 22 给的白色中立船厂、拆过的格子） */
export function shipyardHexes(state: GameState, seat: Seat): HexId[] {
    const out: HexId[] = [];
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (structuresOn(h).some((s) => s.type === "shipyard" && s.owner === seat)) out.push(hex);
    }
    return out;
}

/** 船厂建在哪一格（优先临河船厂；没有船厂返回 undefined） */
export function shipyardHex(state: GameState, seat: Seat): HexId | undefined {
    const yards = shipyardHexes(state, seat);
    return yards.find((hex) => isCoastal(state, hex)) ?? yards[0];
}

/**
 * 这个人的码头压在哪几格：docks（创新板块 25 起一个人可以有好几个）加上老写法 dock，
 * 再加上所有临河船厂（含中立船厂，规则：所有临河建成的船厂自动获得码头）。一座都没有就是空数组
 */
export function dockHexes(state: GameState, p: PlayerState): HexId[] {
    const marked = [...new Set([...(p.docks ?? []), ...(p.dock === undefined ? [] : [p.dock])])];
    const kept = marked.filter((hex) => {
        const h = state.hexes[hex];
        return structuresOn(h).some((s) => s.owner === p.seat && s.outpost !== true) && isCoastal(state, hex);
    });
    for (const yard of shipyardHexes(state, p.seat)) {
        if (isCoastal(state, yard) && !kept.includes(yard)) kept.push(yard);
    }
    return kept;
}

/**
 * 这个人的码头压在哪一格（第一个）：docks 里第一座还站得住的，或者临河船厂那一格。
 * 都没有就是还没有码头
 */
export function dockHex(state: GameState, p: PlayerState): HexId | undefined {
    return dockHexes(state, p)[0];
}

/** 有没有资格拿帆船：版图上有自己的码头或者船坞（规则：必须先有码头或船坞才能获得帆船） */
export function canGetShip(state: GameState, seat: Seat): boolean {
    return dockHexes(state, state.players[seat]).length > 0;
}

/** 码头旁边的河流格（所有码头旁边的都算）：拿到帆船时只能把船放在这些格子里 */
export function dockRiverHexes(state: GameState, seat: Seat): HexId[] {
    const geo = geometryOf(state);
    const rivers = new Set<HexId>();
    for (const dock of dockHexes(state, state.players[seat])) {
        for (const n of around(geo, dock)) if (geo.byId[n]?.river === true) rivers.add(n);
    }
    return [...rivers].sort();
}

/** 回应"放码头"：选的格子必须是自己的一座临河建筑 */
export function validateDock(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "dock") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(hex)) return "invalid-choice";
    return null;
}

/** 放下码头标记。调用前先用 validateDock 检查 */
export function applyDock(state: GameState, seat: Seat, hex: HexId): Applied {
    const placed = placeDock(state, seat, hex);
    const d = state.pending[0];
    const v87 = (state.contractVersion ?? CONTRACT_VERSION) >= 87;
    const allRivers = dockRiverHexes(placed.state, seat);
    // 87 版起：放好新码头后，顺手刷新队列里该玩家已有的 shipPlace 选项，使新码头与所有旧码头旁的河格均可选
    let nextPending = v87 && allRivers.length > 0
        ? placed.state.pending.map((x) => (x.seat === seat && x.kind === "shipPlace" ? { ...x, options: allRivers } : x))
        : placed.state.pending;
    // 船扩创新板块 25 贸易船队 / 首次放码头时的箱子码头船：码头放好后，接着让新帆船下水
    if (d.kind !== "dock" || d.thenShips === undefined) {
        return nextPending === placed.state.pending
            ? placed
            : { state: { ...placed.state, pending: nextPending }, events: placed.events };
    }
    const geo = geometryOf(placed.state);
    // 87 版起：新船可摆放在任意一个码头旁边的河流格（不再局限于刚放下的这个码头）
    const rivers = v87 ? allRivers : around(geo, hex).filter((n) => geo.byId[n]?.river === true);
    if (rivers.length === 0) {
        return nextPending === placed.state.pending
            ? placed
            : { state: { ...placed.state, pending: nextPending }, events: placed.events };
    }
    const p = placed.state.players[seat];
    const queued = nextPending.filter((x) => x.seat === seat && x.kind === "shipPlace").length;
    const slots = Math.max(SHIPS_TOTAL, p.shipSlots ?? SHIPS_TOTAL);
    const free = Math.max(0, slots - Object.keys(p.shipPos ?? {}).length - queued);
    const ships = Math.min(d.thenShips, Math.max(0, (p.ships ?? 0) - queued), free);
    const decisions: Decision[] = Array.from({ length: ships }, (_, i): Decision => ({
        id: `${d.id}-ship-${i}`, seat, kind: "shipPlace", options: rivers,
    }));
    nextPending = [...decisions, ...nextPending];
    return { state: { ...placed.state, pending: nextPending }, events: placed.events };
}

/** 把码头记到这个人身上（不动决策队列）：追加到 docks，第一个同时写进 dock（老字段） */
function withDock(state: GameState, seat: Seat, hex: HexId): GameState {
    return {
        ...state,
        players: state.players.map((p) => {
            if (p.seat !== seat) return p;
            const docks = [...new Set([...(p.docks ?? []), ...(p.dock === undefined ? [] : [p.dock])])];
            if (docks.includes(hex)) return p;
            return { ...p, dock: p.dock ?? hex, docks: [...docks, hex] };
        }),
    };
}

function placeDock(state: GameState, seat: Seat, hex: HexId): Applied {
    return {
        state: { ...withDock(state, seat, hex), pending: state.pending.slice(1) },
        events: [{ type: "dockPlaced", seat, hex }],
    };
}

/**
 * 建出临河建筑以后把码头补上：码头还没定的人，一旦有了临河建筑就自动放上去（优先临河船厂）。
 * 能力板块「箱子码头船」欠下的码头标记（pendingDocks）也在这里补：拿到那块牌时还没有临河建筑的人，
 * 第一座建出来的临河建筑补一个；连开局那个码头都还没放的人，第二座临河建筑再补一个（规则原文）。
 * 开局阶段不自动放（那时由 dock 决策问玩家挑哪一座）。applyMove 最后统一调用
 */
export function syncDocks(state: GameState): Applied {
    if (state.phase === "setup") return { state, events: [] };
    const v84 = (state.contractVersion ?? CONTRACT_VERSION) >= 84;
    let next = state;
    const events: GameEvent[] = [];
    for (const original of state.players) {
        // 84 版起：队列里还有这位玩家的放码头决策（如开局 setup-dock-seat）没回答时，不抢先自动补放，
        // 否则开局有 2 座临河建筑的玩家会被自动压 1 个、自己选完再压第 2 个，变成开局放了 2 个码头标记
        if (v84 && next.pending.some((d) => d.seat === original.seat && d.kind === "dock")) continue;
        let pending = next.players[original.seat].pendingDocks ?? 0;
        const p = next.players[original.seat];
        const liveDock = new Set(dockHexes(next, p));
        const hasMark = [...new Set([...(p.docks ?? []), ...(p.dock === undefined ? [] : [p.dock])])].some((hex) => liveDock.has(hex));
        // 还没有压着默认码头标记的人先补 1 个（不消耗 pendingDocks），之后再逐个补欠下的额外码头标记
        let needBase = !hasMark;
        while (needBase || pending > 0) {
            const player = next.players[original.seat];
            const live = new Set(dockHexes(next, player));
            const marked = new Set([...new Set([...(player.docks ?? []), ...(player.dock === undefined ? [] : [player.dock])])].filter((hex) => live.has(hex)));
            const taken = needBase ? marked : live;
            const options = dockOptions(next, original.seat).filter((hex) => !taken.has(hex));
            if (options.length === 0) break;
            const yard = shipyardHex(next, original.seat);
            const pick = yard !== undefined && options.includes(yard) ? yard : pickAmong(next, options);
            next = withDock(next, original.seat, pick);
            events.push({ type: "dockPlaced", seat: original.seat, hex: pick });
            if (needBase) needBase = false;
            else pending -= 1;
        }
        if ((next.players[original.seat].pendingDocks ?? 0) !== pending) {
            next = {
                ...next,
                players: next.players.map((q) => (q.seat === original.seat
                    ? { ...q, pendingDocks: pending === 0 ? undefined : pending }
                    : q)),
            };
        }
    }
    return { state: next, events };
}

/** 几座候选里挑一座：下水河格最多的（能放船的地方最多），一样多时按格子编号排 */
function pickAmong(state: GameState, options: HexId[]): HexId {
    const geo = geometryOf(state);
    const rivers = (hex: HexId) => around(geo, hex).filter((n) => geo.byId[n]?.river === true).length;
    return [...options].sort((a, b) => rivers(b) - rivers(a) || a.localeCompare(b))[0];
}

/**
 * 给"码头还没定、又有临河建筑"的人挑一格压上：优先临河的船厂，其次下水河格最多的那一座（能放船的地方最多），
 * 最后按格子编号排。开局初始建筑放完时和游戏中途建出第一座临河建筑时都用它
 */
function pickDock(state: GameState, seat: Seat): HexId | undefined {
    const options = dockOptions(state, seat);
    if (options.length === 0) return undefined;
    const yard = shipyardHex(state, seat);
    if (yard !== undefined && options.includes(yard)) return yard;
    return pickAmong(state, options);
}

/**
 * 开局：初始建筑放完，按行动顺序给"有临河建筑、还没放码头"的人各排一个 dock 决策，让他自己挑压在哪一座下面。
 * 一座临河建筑都没有的人先不放，等以后建出第一座时由 syncDocks 自动补
 */
export function setupDockDecisions(state: GameState): Decision[] {
    const decisions: Decision[] = [];
    for (const seat of state.turnOrder) {
        if (state.players[seat]?.dock !== undefined) continue;
        const options = dockOptions(state, seat);
        if (options.length === 0) continue;
        decisions.push({ id: `setup-dock-${seat}`, seat, kind: "dock", options });
    }
    return decisions;
}

/**
 * 开局：初始建筑放完，把码头标记放上去（普通人开局只有一两座临河建筑，没什么可挑的，直接放；
 * 一座临河建筑都没有的先不放，等以后建出第一座时由 syncDocks 补）
 */
export function autoDockSingle(state: GameState): GameState {
    let next = state;
    for (const p of state.players) {
        if (p.dock !== undefined) continue;
        const hex = pickDock(next, p.seat);
        if (hex !== undefined) next = withDock(next, p.seat, hex);
    }
    return next;
}

/** 决策里的选择类型（decide.ts 用） */
export type DockChoice = Extract<DecisionChoice, { kind: "dock" }>;
