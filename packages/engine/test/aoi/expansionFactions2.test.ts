// 过去与未来扩展 M6-6：蜻蜓人、未来人
import { describe, it, expect } from "vitest";
import {
    ALL_FACTION_IDS, EXPANSION_FACTION_IDS, LIBELLAS_TILE_IDS,
    applyInitialWorkshop, applyMove, applyPickSet, collectIncome, createGame, createPlayer, futuristIncome, futuristProfits,
    futuristSetups, getLegalMoves, startRound, validateMove,
    type CompetencyId, type Decision, type FactionId, type FuturistState, type GameState, type HexId, type LibellasTileId,
    type Move, type SetupSet, type Terrain,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, settleDocks, settleShipSkills, turnOf, withPlayer } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
type Player = GameState["players"][number];
const as = (faction: FactionId, overrides: Partial<Player> = {}, s: GameState = base): GameState =>
    withPlayer(turnOf(s, plains), plains, { faction, coins: 30, tools: 20, ...overrides });

describe("开局：扩展的 6 个派系都进随机池", () => {
    it("开了扩展、全摆轮抽：18 个派系都摆出来", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, expansion: true }, "m66");
        expect(g.board.draft!.faction).toEqual(ALL_FACTION_IDS);
        expect(ALL_FACTION_IDS).toHaveLength(18);
        expect(EXPANSION_FACTION_IDS).toEqual(expect.arrayContaining(["libellas", "futurists"]));
    });
    it("蜻蜓人开局身边有 4 块专属能力板块；别的派系没有", () => {
        const make = (faction: FactionId) => createPlayer(0, { planning: "plains", faction, bonusTile: "coins6" });
        expect(make("libellas").libellasTiles).toEqual(LIBELLAS_TILE_IDS);
        expect(make("philosophers").libellasTiles).toBeUndefined();
        expect(make("futurists").science).toEqual({ ...make("inventors").science, law: make("inventors").science.law + 1, medicine: make("inventors").science.medicine + 1 });
    });
});

describe("蜻蜓人：拿普通能力板块时再拿一块专属能力板块", () => {
    const tile: CompetencyId = base.board.competencyGrid.law[2]; // 法律那一列
    /** 轮到 plains（派系是 faction），正要拿法律列的一块能力板块 */
    const taking = (faction: FactionId, overrides: Partial<Player> = {}): GameState => {
        const s = as(faction, { competencies: [], ...(faction === "libellas" ? { libellasTiles: [...LIBELLAS_TILE_IDS] } : {}), ...overrides });
        return { ...s, pending: [{ id: "c", seat: plains, kind: "competency", options: [tile] } as Decision] };
    };
    const take: Move = { t: "decide", id: "c", choice: { kind: "competency", tile } };
    const pick = (t: LibellasTileId, id: string): Move => ({ t: "decide", id, choice: { kind: "libellasTile", tile: t } });
    /** 别的派系拿同一块能力板块以后的样子，用来对比 */
    const plain = applyMove(taking("inventors"), plains, take).state;
    const taken = applyMove(taking("libellas"), plains, take).state;
    const d = taken.pending[0];

    it("拿了普通能力板块：排一个选专属板块的决策，记着那一列的学科", () => {
        expect(d).toMatchObject({ seat: plains, kind: "libellasTile", options: LIBELLAS_TILE_IDS, discipline: "law" });
        expect(getLegalMoves(taken, plains)).toEqual(LIBELLAS_TILE_IDS.map((t) => pick(t, d.id)));
        expect(plain.pending.some((x) => x.kind === "libellasTile")).toBe(false);
    });
    it("选「1 工具 + 3 金币」：那门学科前进 1 级、拿 1 本同色的书，再拿板块上的东西", () => {
        const { state, events } = applyMove(taken, plains, pick("toolCoins", d.id));
        const p = state.players[plains], q = plain.players[plains];
        expect(p.science.law).toBe(q.science.law + 1);
        expect(p.books.law).toBe(q.books.law + 1);
        expect(p.tools).toBe(q.tools + 1);
        expect(p.coins).toBe(q.coins + 3);
        expect(p.libellasTiles).toEqual(["toolUnlock", "scholar", "powerBridge"]);
        expect(events).toContainEqual({ type: "tileTaken", seat: plains, tile: "toolCoins", kind: "libellas" });
        expect(events.some((e) => e.type === "science" && e.discipline === "law")).toBe(true);
        expect(state.pending.some((x) => x.kind === "libellasTile")).toBe(false);
    });
    it("另外三块：1 工具 + 1 解锁；1 学者；4 能量 + 免费建一座桥", () => {
        const q = plain.players[plains];
        const unlock = applyMove(taken, plains, pick("toolUnlock", d.id)).state.players[plains];
        expect([unlock.tools, unlock.unlocks]).toEqual([q.tools + 1, q.unlocks + 1]);
        const scholar = applyMove(taken, plains, pick("scholar", d.id)).state.players[plains];
        expect([scholar.scholars, scholar.scholarsInSupply]).toEqual([q.scholars + 1, q.scholarsInSupply - 1]);
        const bridge = applyMove(taken, plains, pick("powerBridge", d.id));
        expect(bridge.state.pending[0]).toMatchObject({ seat: plains, kind: "bridge" });
        expect(bridge.events).toContainEqual(expect.objectContaining({ type: "resources", delta: { books: { law: 1 }, power: 4 }, reason: "faction" }));
    });
    it("已经拿走的专属板块不能再拿；4 块都拿完以后，再拿普通能力板块什么都不多给", () => {
        const three = applyMove(taking("libellas", { libellasTiles: ["scholar"] }), plains, take).state;
        expect(validateMove(three, plains, pick("toolCoins", three.pending[0].id))).toBe("tile-unavailable");
        expect(validateMove(three, plains, pick("scholar", three.pending[0].id))).toBeNull();
        const none = applyMove(taking("libellas", { libellasTiles: [] }), plains, take).state;
        expect(none.pending.some((x) => x.kind === "libellasTile")).toBe(false);
        expect(none.players[plains].science).toEqual(plain.players[plains].science);
        expect(none.players[plains].books).toEqual(plain.players[plains].books);
    });
});

/** 开一局 3 人局，三组依次是 sets；放完初始工坊，停在开局要选的东西那里。途中遇到未来人摆板块就用 setup */
function setupGame(sets: Omit<SetupSet, "id" | "takenBy">[], start: Partial<Record<Terrain, HexId[]>>, stopAtFuturist = false): GameState {
    const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m14");
    let state: GameState = { ...g, board: { ...g.board, setupSets: sets.map((s, i) => ({ ...s, id: i, takenBy: null })) } };
    for (const id of [0, 1, 2]) state = applyPickSet(state, state.pending[0].seat, id);
    if (stopAtFuturist) return state;
    const placed: Record<number, number> = {};
    while (state.phase === "setup") {
        const d = state.pending[0];
        // 船扩：先各挑一块船厂技能板块，测试里一律挑第一个
        if (d.kind === "shipSkill") {
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
            continue;
        }
        if (d.kind === "futuristSetup") {
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "futuristSetup", income: ["tools", "books", "unlock"], profit30: "chrono", profit40: "levels" } }).state;
            continue;
        }
        const k = placed[d.seat] ?? 0;
        placed[d.seat] = k + 1;
        state = applyInitialWorkshop(state, d.seat, start[state.players[d.seat].homeTerrain]![k]);
    }
    return state;
}
const START = { plains: ["C6", "E1"], swamp: ["C7", "A10"], forest: ["B6", "I1"], desert: ["D5", "A12"] };
const SETS = [
    { planning: "swamp" as const, faction: "futurists" as const, bonusTile: "guildBuild" as const },
    { planning: "desert" as const, faction: "riverguards" as const, bonusTile: "coins6" as const },
    { planning: "forest" as const, faction: "inventors" as const, bonusTile: "levelAction" as const },
];

describe("未来人：开局", () => {
    it("选完派系以后先摆板块：3 块收入板块分给第 2、4、6 轮，两块利润板块各选一面（24 种摆法）", () => {
        const s = setupGame(SETS, START, true);
        const seat = seatOf(s, "swamp");
        expect(s.pending).toEqual([{ id: `futurist-setup-${seat}`, seat, kind: "futuristSetup" }]);
        expect(futuristSetups()).toHaveLength(24);
        expect(getLegalMoves(s, seat)).toHaveLength(24);
        const choose = (income: string[], profit30 = "coins", profit40 = "tools") =>
            ({ t: "decide", id: s.pending[0].id, choice: { kind: "futuristSetup", income, profit30, profit40 } }) as Move;
        expect(validateMove(s, seat, choose(["tools", "tools", "unlock"]))).toBe("invalid-choice");
        expect(validateMove(s, seat, choose(["tools", "books"]))).toBe("invalid-choice");
        expect(validateMove(s, seat, choose(["unlock", "tools", "books"], "tools"))).toBe("invalid-choice");
        const move = choose(["unlock", "tools", "books"], "chrono", "levels");
        expect(validateMove(s, seat, move)).toBeNull();
        const { state, events } = applyMove(s, seat, move);
        expect(state.players[seat].futurist).toEqual({ income: ["unlock", "tools", "books"], profit30: "chrono", profit40: "levels" });
        // 船扩：摆完板块先各挑一块船厂技能板块，挑完才放初始工坊
        expect(state.pending[0].kind).toBe("shipSkill");
        expect(settleShipSkills(state).pending[0].kind).toBe("initialWorkshop");
        expect(events).toContainEqual({ type: "futuristSetup", seat, income: ["unlock", "tools", "books"], profit30: "chrono", profit40: "levels" });
    });
    it("所有人放完初始工坊以后，先放 1 个时间旅行板块，排在别的开局能力（河流守卫的桥、沙漠的铲子、发明家的能力板块）前面", () => {
        const s = setupGame(SETS, START);
        const seat = seatOf(s, "swamp");
        // 船扩：码头标记的决策排在整队最前面，这里先把它们滤掉看开局能力的先后
        const rest = s.pending.filter((d) => d.kind !== "dock");
        expect(rest[0]).toEqual({ id: `setup-chrono-${seat}`, seat, kind: "chrono" });
        expect(rest.slice(1).map((d) => d.kind).sort()).toEqual(["bridge", "competency", "spades"]);
        const docked = settleDocks(s);
        const place = getLegalMoves(docked, seat).find((m) => m.t === "decide" && m.choice.kind === "chrono" && !("skip" in m.choice))!;
        expect(place).toBeDefined();
        const { state } = applyMove(docked, seat, place);
        const hex = (place as Extract<Move, { t: "decide" }>).choice as { hex: HexId };
        expect(state.hexes[hex.hex].chrono).toBe(seat);
        expect(state.players[seat].scholarsInSupply).toBe(s.players[seat].scholarsInSupply - 1);
        expect(state.pending[0].kind).not.toBe("dock");
    });
});

describe("未来人：第 2、4、6 轮的收入板块", () => {
    const futurist: FuturistState = { income: ["tools", "books", "unlock"], profit30: "coins", profit40: "tools" };
    const at = (round: number, f: FuturistState = futurist): GameState => ({ ...as("futurists", { futurist: f }), round, pending: [] });
    it("第 2 轮多拿 2 工具，拿完弃掉；第 3 轮没有", () => {
        const plain = collectIncome({ ...as("futurists"), round: 2, pending: [] }).players[plains];
        const p = collectIncome(at(2)).players[plains];
        expect(p.tools).toBe(plain.tools + 2);
        expect(p.futurist!.income).toEqual([null, "books", "unlock"]);
        expect(futuristIncome(at(3).players[plains], 3)).toEqual({});
        expect(collectIncome(at(3)).players[plains].futurist).toEqual(futurist);
    });
    it("第 4 轮 2 本任选颜色的书（排选颜色的决策），第 6 轮 1 解锁", () => {
        const four = collectIncome(at(4));
        const books = four.pending.find((d) => d.kind === "bookColor" && d.seat === plains);
        const plainBooks = collectIncome({ ...as("futurists"), round: 4, pending: [] }).pending.find((d) => d.kind === "bookColor" && d.seat === plains);
        expect((books as { count: number }).count).toBe(((plainBooks as { count: number } | undefined)?.count ?? 0) + 2);
        expect(four.players[plains].futurist!.income).toEqual(["tools", null, "unlock"]);
        const six = collectIncome(at(6));
        expect(six.players[plains].unlocks).toBe(at(6).players[plains].unlocks + 1);
        expect(six.players[plains].futurist!.income).toEqual(["tools", "books", null]);
    });
    it("开始一轮时日志里单独记一条", () => {
        const s = { ...at(2), turn: null };
        expect(startRound(s).events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 2 }, reason: "futuristIncome" });
    });
});

describe("未来人：30 分、40 分的利润板块", () => {
    const state = (vp: number, f: Partial<FuturistState> = {}): GameState =>
        ({ ...as("futurists", { vp, futurist: { income: [null, null, null], profit30: "coins", profit40: "tools", ...f } }), pending: [] });
    it("不到 30 分：什么都没有", () => {
        const s = state(29);
        expect(futuristProfits(s)).toEqual({ state: s, events: [] });
    });
    it("到 30 分：4 金币，板块弃掉，不会拿第二次", () => {
        const s = state(30);
        const { state: after, events } = futuristProfits(s);
        expect(after.players[plains].coins).toBe(s.players[plains].coins + 4);
        expect(after.players[plains].futurist).toMatchObject({ profit30: null, profit40: "tools" });
        expect(events).toContainEqual({ type: "futuristProfit", seat: plains, vp: 30, side: "coins" });
        expect(futuristProfits(after)).toEqual({ state: after, events: [] });
    });
    it("30 分选了时间旅行那一面：排一个放时间旅行板块的决策", () => {
        const { state: after } = futuristProfits(state(33, { profit30: "chrono" }));
        expect(after.pending[0]).toMatchObject({ seat: plains, kind: "chrono" });
        expect(after.players[plains].futurist!.profit30).toBeNull();
    });
    it("一步越过 30 和 40：两块都拿。40 分：3 工具，或者任选学科前进 4 次", () => {
        const s = state(41);
        const both = futuristProfits(s).state.players[plains];
        expect([both.coins, both.tools]).toEqual([s.players[plains].coins + 4, s.players[plains].tools + 3]);
        expect(both.futurist).toMatchObject({ profit30: null, profit40: null });
        const levels = futuristProfits(state(40, { profit30: null, profit40: "levels" })).state;
        expect(levels.pending.filter((d) => d.kind === "scienceLevels" && d.seat === plains && d.levels === 1)).toHaveLength(4);
    });
    it("游戏结束以后（终局计分加的分）不算", () => {
        const s: GameState = { ...state(50), phase: "ended" };
        expect(futuristProfits(s)).toEqual({ state: s, events: [] });
    });
    it("走一步得分越过 30：这一步做完就拿到", () => {
        // 能力板块「工具、分、金币」给 5 分：26 → 31
        const s = state(26);
        const tile: CompetencyId = "bonusToolVpCoins";
        // 把这块牌塞进展示区第一格（摆在哪一格不影响它给的东西）
        const board = {
            ...s.board,
            competencyGrid: { ...s.board.competencyGrid, banking: [tile, ...s.board.competencyGrid.banking.slice(1)] },
            competenciesLeft: { ...s.board.competenciesLeft, [tile]: 1 },
        };
        const withDecision: GameState = { ...withPlayer(s, plains, { competencies: [] }), board, pending: [{ id: "c", seat: plains, kind: "competency", options: [tile] }] };
        const { state: after, events } = applyMove(withDecision, plains, { t: "decide", id: "c", choice: { kind: "competency", tile } });
        expect(after.players[plains].vp).toBeGreaterThanOrEqual(31);
        expect(after.players[plains].coins).toBe(s.players[plains].coins + 2 + 4);
        expect(events).toContainEqual({ type: "futuristProfit", seat: plains, vp: 30, side: "coins" });
    });
});
