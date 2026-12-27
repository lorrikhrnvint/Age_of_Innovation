// 这个包的测试共用的小工具。只用引擎公开的东西（@aoi/engine/aoi），不引用引擎的测试文件：这个包以后要单独成仓库。
import {
    applyMove, canPlaceSetupWorkshop, createGame, geometryOf, getLegalMoves, neighbors, validateMove,
    type Applied, type DraftItem, type FactionId, type GameEvent, type GameState, type HexId, type Move, type PalaceTileId,
    type PlanningId, type PlayerState, type Seat, type SetupOptions, type StructureType,
} from "@aoi/engine/aoi";

/** 座位想拿到的东西：派系一定要写，规划板、宫殿板块可以不写 */
export interface Want {
    faction: FactionId;
    planning?: PlanningId;
    palaceTile?: PalaceTileId;
}

const wantsItem = (w: Want, o: DraftItem): boolean =>
    (o.category === "faction" && o.id === w.faction)
    || (o.category === "planning" && o.id === w.planning)
    || (o.category === "palaceTile" && o.id === w.palaceTile);

/**
 * 全摆轮抽开一局：座位 i 拿到 wants[i] 写的东西，没写的类别拿第一个没人要的。
 * 停在放初始建筑之前。民间派系要先登记
 */
export function draftGame(wants: Want[], options: Partial<SetupOptions> = {}, seed = "community"): GameState {
    const communityFactions = wants.map((w) => w.faction).filter((id) => id.startsWith("c-") || id.startsWith("u-"));
    let state = createGame({
        playerCount: wants.length, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, communityFactions, ships: false, ...options,
    }, seed);
    while (state.pending[0]?.kind === "draftPick") {
        const d = state.pending[0];
        const mine = d.options.find((o) => wantsItem(wants[d.seat], o));
        const free = d.options.find((o) => !wants.some((w, seat) => seat !== d.seat && wantsItem(w, o)));
        const item = mine ?? free;
        if (item === undefined) throw new Error("轮抽：没有能拿的东西");
        state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item } }).state;
    }
    return state;
}

/**
 * 固定组合开一局：第 i 个选的人拿到 factions[i]（直接改摆出来的组合）。停在放初始建筑之前。
 * palaceTiles 写了就把场上的宫殿板块换成这几块
 */
export function setsGame(factions: FactionId[], options: Partial<SetupOptions> = {}, palaceTiles?: PalaceTileId[], seed = "community"): GameState {
    const made = createGame({ playerCount: factions.length, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: false, ...options }, seed);
    let state: GameState = {
        ...made,
        board: {
            ...made.board,
            setupSets: made.board.setupSets.map((s, i) => (i < factions.length ? { ...s, faction: factions[i] } : s)),
            ...(palaceTiles === undefined ? {} : { palaceTilesAvailable: palaceTiles }),
        },
    };
    for (let i = 0; i < factions.length; i++) {
        const d = state.pending[0];
        state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "pickSet", set: i } }).state;
    }
    return state;
}

export const seatOf = (state: GameState, faction: FactionId): Seat => state.players.findIndex((p) => p.faction === faction);

/** 这位玩家家园地形的第一块空地 */
export function firstFreeHome(state: GameState, seat: Seat): HexId {
    const home = state.players[seat].homeTerrain;
    const hex = Object.keys(state.hexes).find((id) => state.hexes[id].terrain === home && state.hexes[id].structure === null);
    if (hex === undefined) throw new Error("没有空的家园地形格");
    return hex;
}

/** 开局摆放的下一步：放在第一块空的家园地形上 */
export function placeNext(state: GameState): { state: GameState; events: GameEvent[]; id: string; seat: Seat } {
    const d = state.pending[0];
    if (d.kind !== "initialWorkshop" && d.kind !== "placeBuilding") throw new Error(`开局摆放时等着的是别的决策：${d.kind}`);
    const hex = firstFreeHome(state, d.seat);
    const choice = d.kind === "initialWorkshop"
        ? { kind: "initialWorkshop" as const, hex, ...(canPlaceSetupWorkshop(state, d.seat) ? {} : { tower: true }) }
        : { kind: "placeBuilding" as const, hex };
    return { ...applyMove(state, d.seat, { t: "decide", id: d.id, choice }), id: d.id, seat: d.seat };
}

export interface Placed { seat: Seat; structure: StructureType; hex: HexId; id: string }

/** 把开局摆放做完。返回放的顺序，和最后一步出的事件 */
export function placeAll(start: GameState): { state: GameState; placed: Placed[]; events: GameEvent[] } {
    let state = start;
    let events: GameEvent[] = [];
    const placed: Placed[] = [];
    while (state.phase === "setup") {
        // 船扩（这包的测试都关着船扩，走不到这两支）和开局码头：挑了才能接着摆建筑，这里一律挑第一个
        const pending = state.pending[0];
        if (pending !== undefined && (pending.kind === "shipSkill" || pending.kind === "dock")) {
            const moves = getLegalMoves(state, pending.seat);
            if (moves.length === 0) throw new Error(`开局挑 ${pending.kind} 时没有能选的`);
            state = applyMove(state, pending.seat, moves[0]).state;
            continue;
        }
        const step = placeNext(state);
        for (const e of step.events) if (e.type === "built") placed.push({ seat: e.seat, structure: e.structure, hex: e.hex, id: step.id });
        ({ state, events } = step);
    }
    return { state, placed, events };
}

/**
 * 把等着的决策都回应掉：每次用 pick 挑一个走法（不写就挑第一个）。返回最后的局面和这期间出的所有事件。
 * until 返回 true 就停
 */
export function answerAll(
    start: GameState, pick: (state: GameState, moves: Move[]) => Move = (_s, moves) => moves[0], until: (state: GameState) => boolean = () => false,
): { state: GameState; events: GameEvent[] } {
    let state = start;
    const events: GameEvent[] = [];
    for (let i = 0; state.pending.length > 0 && !until(state); i++) {
        if (i > 500) throw new Error("决策回应了 500 次还没完");
        const seat = state.pending[0].seat;
        const moves = getLegalMoves(state, seat);
        if (moves.length === 0) throw new Error(`座位 ${seat} 的决策 ${state.pending[0].kind} 没有能选的`);
        const step = applyMove(state, seat, pick(state, moves));
        state = step.state;
        events.push(...step.events);
    }
    return { state, events };
}

/** 改某位玩家的几个字段 */
export function withPlayer(state: GameState, seat: Seat, overrides: Partial<PlayerState>): GameState {
    return { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ...overrides } : p)) };
}

/** 直接在一格上放（或换成）某位玩家的建筑 */
export function withStructure(
    state: GameState, hex: HexId, owner: Seat, type: StructureType, extra: { neutral?: boolean; annex?: boolean } = {},
): GameState {
    const structure = { owner, type, neutral: extra.neutral ?? false, annex: extra.annex ?? false, city: null };
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure } } };
}

/** 拿走一格上的建筑 */
export function withoutStructure(state: GameState, hex: HexId): GameState {
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: null } } };
}

/** 直接轮到某位玩家，行动阶段，没有等着的决策 */
export function turnOf(state: GameState, seat: Seat): GameState {
    return { ...state, phase: "actions", pending: [], turn: { seat, mainActionDone: false, builtHexes: [] } };
}

/**
 * 彻底版：npm run test:full（环境变量 AOI_FULL=1）。打随机对局的测试平常少打几局，彻底版打全。
 * 每一种检查平常都还在，只是局数少；动了引擎或者加了新派系以后，跑一遍彻底版
 */
export const FULL = process.env.AOI_FULL === "1";

/** 带种子的随机数 */
export function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 从 F8 开始一格挨一格走出来的 4 块陆地（aoi-base；河不在 hexes 里） */
export function rowOf(state: GameState): HexId[] {
    const geo = geometryOf(state);
    const row: HexId[] = ["F8"];
    while (row.length < 4) {
        const next = neighbors(geo, row[row.length - 1]).find((id) => state.hexes[id] !== undefined && !row.includes(id));
        if (next === undefined) throw new Error("走不出 4 块连着的陆地");
        row.push(next);
    }
    return row;
}

/**
 * 摆一个局面走一步：faction 和哥布林开一局 2 人局（固定组合），开局做完；把 faction 自己的建筑都拿走，
 * 在连着的 4 格（rowOf，都改成它的家园地形）的前几格摆上 types 里的建筑，给足金币工具，轮到它，然后走 move。
 * bridgeAt 写了就在那一格和 A1 之间放一座它的桥（组城只看桥有没有一头在这组建筑里）。
 * edit 可以在走之前再改局面（比如在旁边放别人的建筑）
 */
export function scene(
    faction: FactionId, types: StructureType[], move: (seat: Seat, row: HexId[], state: GameState) => Move,
    extra: { bridgeAt?: HexId; edit?: (state: GameState, seat: Seat, row: HexId[]) => GameState; options?: Partial<SetupOptions> } = {},
): { before: GameState; after: Applied; seat: Seat; row: HexId[] } {
    let state = answerAll(placeAll(setsGame([faction, "goblins"], extra.options)).state).state;
    const row = rowOf(state);
    const seat = seatOf(state, faction);
    const home = state.players[seat].homeTerrain;
    for (const [id, h] of Object.entries(state.hexes)) if (h.structure !== null && (h.structure.owner === seat || row.includes(id))) state = withoutStructure(state, id);
    state = { ...state, hexes: { ...state.hexes, ...Object.fromEntries(row.map((id) => [id, { ...state.hexes[id], terrain: home }])) } };
    types.forEach((type, i) => { state = withStructure(state, row[i], seat, type); });
    if (extra.bridgeAt !== undefined) state = { ...state, bridges: [...state.bridges, { owner: seat, a: extra.bridgeAt, b: "A1" }] };
    state = turnOf(withPlayer(state, seat, { coins: 40, tools: 20 }), seat);
    if (extra.edit !== undefined) state = extra.edit(state, seat, row);
    const m = move(seat, row, state);
    const error = validateMove(state, seat, m);
    if (error !== null) throw new Error(`这一步走不了：${error} ${JSON.stringify(m)}`);
    return { before: state, after: applyMove(state, seat, m), seat, row };
}
