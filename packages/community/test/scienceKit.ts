// M7-5 的两份测试（scienceDown.test.ts、scienceSpend.test.ts）共用的小工具：拼记录、摆局面、做派系行动、回应专属决定。
import {
    BUILDINGS_TOTAL, applyMove, factionActions, factionChoices, factionModule, getLegalMoves, terrainDistance,
    type Discipline, type FactionId, type GameEvent, type GameState, type HexId, type Json, type Move, type PlayerState, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure, withoutStructure } from "./helpers.ts";

/** 清单里一项的默认参数，改掉 over 里的几个 */
export const params = (item: string, over: Params = {}): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
export const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});
/** 四门学科都是 n 级 */
export const each = (n: number): Record<Discipline, number> => ({ banking: n, law: n, engineering: n, medicine: n });

export interface Table { state: GameState; seat: Seat; other: Seat; id: FactionId }

/**
 * record 和哥布林的 2 人局（开了扩展），开局做完，轮到 record 的派系。science、keys 这些直接改。
 * 改了手上的学者数时，供应区的跟着调（两处加起来不变，局面的不变量才对得上）
 */
export function table(record: FactionRecord, over: Partial<PlayerState> = {}): Table {
    const id = registerRecord(record);
    const start = answerAll(placeAll(setsGame([id, "goblins"], { expansion: true })).state).state;
    const seat = seatOf(start, id);
    const p = start.players[seat];
    const supply = over.scholars === undefined ? {} : { scholarsInSupply: p.scholars + p.scholarsInSupply - over.scholars };
    return { state: turnOf(withPlayer(start, seat, { ...over, ...supply }), seat), seat, other: seat === 0 ? 1 : 0, id };
}

/** 直接往地图上放、拿走建筑以后，把每个人规划板上剩的建筑数照地图重新算一遍（规划板上的 + 地图上的 = 总数） */
function recount(state: GameState): GameState {
    return {
        ...state,
        players: state.players.map((p) => ({
            ...p,
            buildingsLeft: Object.fromEntries(Object.entries(BUILDINGS_TOTAL).map(([b, total]) => [b, total
                - Object.values(state.hexes).filter((h) => h.structure?.owner === p.seat && h.structure.type === b && !h.structure.neutral).length])) as PlayerState["buildingsLeft"],
        })),
    };
}

/**
 * 在 table 的局面上再摆一排格子（rowOf 的 4 格，原来的建筑拿走）：row[0] 是家园地形、上面有自己的一座 first（默认工坊）；
 * row[1] 是离家园地形 distance 把铲子的空地；row[2]、row[3] 是空的家园地形。给足金币和工具
 */
export function field(record: FactionRecord, over: Partial<PlayerState> = {}, distance = 1, first: "workshop" | "guild" = "workshop"): Table & { row: HexId[] } {
    const t = table(record, { coins: 40, tools: 20, ...over });
    let state = t.state;
    const row = rowOf(state);
    const home = state.players[t.seat].homeTerrain;
    const far = [...new Set(Object.values(state.hexes).map((h) => h.terrain))].find((terrain) => terrainDistance(terrain, home) === distance);
    if (far === undefined) throw new Error(`没有离家园地形 ${distance} 把铲子的地形`);
    for (const id of row) state = withoutStructure(state, id);
    state = { ...state, hexes: { ...state.hexes, ...Object.fromEntries(row.map((id, i) => [id, { ...state.hexes[id], terrain: i === 1 ? far : home }])) } };
    return { ...t, state: recount(withStructure(state, row[0], t.seat, first)), row };
}

/** 把一门学科 12 级的位置记给 seat（摆局面时直接把等级改成 12 的，要一起记上） */
export const own12 = (state: GameState, discipline: Discipline, seat: Seat): GameState =>
    ({ ...state, board: { ...state.board, level12: { ...state.board.level12, [discipline]: seat } } });

export const act = (state: GameState, seat: Seat, action: string, args?: Json) =>
    applyMove(state, seat, args === undefined ? { t: "factionAction", action } : { t: "factionAction", action, args });
/** 回应队列最前面那个专属决定 */
export const choose = (state: GameState, seat: Seat, value: Json) => applyMove(state, seat, { t: "decide", id: state.pending[0].id, choice: { kind: "faction", value } });
/** 现在能做的某个派系行动有哪些选法（没有选法的行动能做时是 [null]） */
export const actionArgs = (state: GameState, seat: Seat, action: string): Json[] =>
    getLegalMoves(state, seat).filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction" && m.action === action).map((m) => m.args ?? null);
/** 现在等着的专属决定能选哪些值 */
export const choiceValues = (state: GameState, seat: Seat): Json[] =>
    getLegalMoves(state, seat).flatMap((m) => (m.t === "decide" && m.choice.kind === "faction" ? [m.choice.value] : []));
/** 行动菜单上这个专属行动的字：行动的名字，后面是每种选法的字（界面拼成"名字：选法"）。现在不能做就是空的 */
export const actionLabels = (state: GameState, seat: Seat, action: string): string[] => {
    const found = factionActions(state, seat).find((a) => a.action === action);
    return found === undefined ? [] : [found.label, ...(found.options ?? []).map((o) => o.label)];
};
/** 现在等着的专属决定：每个选项按钮上的字 */
export const choiceLabels = (state: GameState): string[] => {
    const d = state.pending[0];
    return d?.kind === "faction" ? factionChoices(state, d).map((c) => c.label) : [];
};
/** 现在等着的专属决定：面板上的标题 */
export const decisionTitle = (state: GameState): string | undefined => {
    const d = state.pending[0];
    return d?.kind === "faction" ? factionModule(state.players[d.seat].faction)?.text.decisions?.[d.key] : undefined;
};
export const science = (state: GameState, seat: Seat) => state.players[seat].science;
export const scienceEvents = (events: GameEvent[]) =>
    events.filter((e): e is Extract<GameEvent, { type: "science" }> => e.type === "science").map((e) => `${e.discipline} ${e.from}→${e.to}`);
/** 这几条事件里，学科前进经过能量格给的能量（引擎给的）一共几点 */
export const powerFromScience = (events: GameEvent[]) =>
    events.reduce((sum, e) => sum + (e.type === "resources" && e.reason === "science" ? (e.delta.power ?? 0) : 0), 0);
/** 这几条事件里，派系能力给的某样资源一共多少 */
export const fromFaction = (events: GameEvent[], key: "coins" | "tools" | "power" | "vp") =>
    events.reduce((sum, e) => sum + (e.type === "resources" && e.reason === "faction" ? (e.delta[key] ?? 0) : 0), 0);
