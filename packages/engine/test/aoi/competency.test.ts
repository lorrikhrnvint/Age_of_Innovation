import { describe, it, expect } from "vitest";
import {
    ALL_COMPETENCY_IDS, COMPETENCY_IDS, SHIP_COMPETENCY_IDS, applyCompetency, applyDecide, applyMove, applyUpgrade, competencyOptions, competencyPosition, createGame,
    refreshCompetencyDecisions, validateCompetency, validateDecide, validateMove, type Decision, type GameEvent, type GameState,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");
const grid = base.board.competencyGrid;

describe("开局摆放", () => {
    it("12 种能力板块各占一格：4 门学科各一列，每列 3 格", () => {
        expect(Object.values(grid).every((column) => column.length === 3)).toBe(true);
        expect(Object.values(grid).flat()).toHaveLength(12);
        expect(new Set(Object.values(grid).flat()).size).toBe(12);
    });
    it("每种 2 张（3 人局船扩：人数减 1）：展示区 12 种和底下额外底版上的 4 种都是 2 张", () => {
        const shown = Object.values(base.board.competencyGrid).flat();
        for (const id of shown) expect(base.board.competenciesLeft[id]).toBe(2);
        const extra = (base.board.extraCompetencySlots ?? []).map((s) => s.tile);
        for (const id of extra) expect(base.board.competenciesLeft[id]).toBe(2);
        // 这局上桌的一共 16 种
        expect(Object.values(base.board.competenciesLeft).filter((n) => n === 2)).toHaveLength(16);
    });
    it("同一个 seed 摆法一样，换一个 seed 摆法不一样", () => {
        const options = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" as const } };
        expect(createGame(options, "m14").board.competencyGrid).toEqual(grid);
        expect(createGame(options, "another").board.competencyGrid).not.toEqual(grid);
    });
    it("competencyPosition：在哪一列、第几行", () => {
        expect(competencyPosition(base, grid.law[2])).toEqual({ discipline: "law", row: 2 });
    });
});

describe("能拿哪些", () => {
    it("一开始 16 种都能拿：先按展示区一列一列排，再是额外底版上的 4 种", () => {
        expect(competencyOptions(base, plains)).toEqual([
            ...grid.banking, ...grid.law, ...grid.engineering, ...grid.medicine,
            ...(base.board.extraCompetencySlots ?? []).map((s) => s.tile),
        ]);
    });
    it("自己已经有的不能再拿；被拿光的也不能拿", () => {
        const owned = withPlayer(base, plains, { competencies: [grid.banking[0]] });
        const empty = { ...owned, board: { ...owned.board, competenciesLeft: { ...owned.board.competenciesLeft, [grid.law[1]]: 0 } } };
        const options = competencyOptions(empty, plains);
        expect(options).toHaveLength(14);
        expect(options).not.toContain(grid.banking[0]);
        expect(options).not.toContain(grid.law[1]);
    });
});

describe("升级成学校、大学：排进选能力板块的决策", () => {
    const g = withPlayer(turnOf(withStructure(base, "C6", plains, "guild"), plains), plains, { tools: 10, coins: 20 });

    it("升学校：排进一个决策，选项是现在能拿的那些", () => {
        const { state } = applyUpgrade(g, plains, "C6", "school");
        expect(state.pending).toEqual([
            { id: `competency-${g.version}`, seat: plains, kind: "competency", options: competencyOptions(g, plains) },
        ]);
    });
    it("升大学：也要选", () => {
        const s = withStructure(g, "C6", plains, "school");
        expect(applyUpgrade(s, plains, "C6", "university").state.pending[0].kind).toBe("competency");
    });
    it("升行会、宫殿：不用选能力板块", () => {
        expect(applyUpgrade(withStructure(g, "C6", plains, "workshop"), plains, "C6", "guild").state.pending).toEqual([]);
        expect(applyUpgrade(g, plains, "C6", "palace").state.pending.map((d) => d.kind)).toEqual(["palaceTile"]);
    });
    it("一张都拿不了：不排决策", () => {
        const none = withPlayer(g, plains, { competencies: [...ALL_COMPETENCY_IDS, ...SHIP_COMPETENCY_IDS] });
        expect(applyUpgrade(none, plains, "C6", "school").state.pending).toEqual([]);
    });
});

describe("选能力板块", () => {
    const g = withPlayer(turnOf(withStructure(base, "C6", plains, "guild"), plains), plains, { tools: 10, coins: 20 });
    const waiting = applyUpgrade(g, plains, "C6", "school").state;
    const p = waiting.players[plains];

    /** 从第 row 行、学科 d 那一列拿 */
    function take(d: "banking" | "law" | "engineering" | "medicine", row: number): GameState {
        return applyCompetency(waiting, plains, grid[d][row]).state;
    }

    it("能选的可以；不在选项里：invalid-choice；别人来选：not-your-decision", () => {
        expect(validateCompetency(waiting, plains, grid.law[0])).toBeNull();
        expect(validateCompetency(waiting, swamp, grid.law[0])).toBe("not-your-decision");
        const fewer = { ...waiting, pending: [{ id: "c", seat: plains, kind: "competency" as const, options: [grid.law[0]] }] };
        expect(validateCompetency(fewer, plains, grid.law[1])).toBe("invalid-choice");
    });
    it("第 1 行：这一列的学科前进 3 级，不给书", () => {
        const after = take("law", 0).players[plains];
        expect(after.science.law).toBe(p.science.law + 3);
        expect(after.books).toEqual(p.books);
    });
    it("第 2 行：前进 2 级，1 本这门学科的书", () => {
        const after = take("medicine", 1).players[plains];
        expect(after.science.medicine).toBe(p.science.medicine + 2);
        expect(after.books.medicine).toBe(p.books.medicine + 1);
    });
    it("第 3 行：前进 1 级，2 本这门学科的书", () => {
        const after = take("engineering", 2).players[plains];
        expect(after.science.engineering).toBe(p.science.engineering + 1);
        expect(after.books.engineering).toBe(p.books.engineering + 2);
    });
    it("板块归这位玩家，那一叠少一张，决策移出队列", () => {
        const after = take("law", 0);
        expect(after.players[plains].competencies).toEqual([grid.law[0]]);
        expect(after.board.competenciesLeft[grid.law[0]]).toBe(1);
        expect(after.pending).toEqual([]);
    });
    it("事件：拿板块、拿书、学科前进", () => {
        const { events } = applyCompetency(waiting, plains, grid.medicine[1]);
        expect(events).toEqual([
            { type: "tileTaken", seat: plains, tile: grid.medicine[1], kind: "competency" },
            { type: "resources", seat: plains, delta: { books: { medicine: 1 } }, reason: "competency" },
            { type: "science", seat: plains, discipline: "medicine", from: 0, to: 2 },
        ]);
    });
    it("通过 decide 回应也一样", () => {
        const d = waiting.pending[0];
        expect(validateDecide(waiting, plains, d.id, { kind: "competency", tile: grid.law[0] })).toBeNull();
        expect(applyDecide(waiting, plains, { kind: "competency", tile: grid.law[0] }).state).toEqual(take("law", 0));
    });
});
// M7-4：决策上写着 plain（混沌法师建出学校另拿的那块）：板块照拿、板块自己的效果照给，那一格的学科和书都不给（extra 也不给）
describe("选能力板块：不拿那一格的学科和书（plain）", () => {
    const g = withPlayer(turnOf(withStructure(base, "C6", plains, "guild"), plains), plains, { tools: 10, coins: 20 });
    const waiting = applyUpgrade(g, plains, "C6", "school").state;
    const mark = (extra?: { levels: number; books: number }): GameState => ({
        ...waiting,
        pending: waiting.pending.map((d) => (d.kind === "competency" ? { ...d, plain: true as const, ...(extra === undefined ? {} : { extra }) } : d)),
    });
    const p = waiting.players[plains];
    it("每一行：学科不前进、不给书；板块归这位玩家，那一叠少一张", () => {
        for (const [d, row] of [["law", 0], ["medicine", 1], ["engineering", 2]] as const) {
            const tile = grid[d][row];
            const after = applyCompetency(mark(), plains, tile).state;
            expect(after.players[plains].science).toEqual(p.science);
            expect(after.players[plains].books).toEqual(p.books);
            expect(after.players[plains].competencies).toEqual([tile]);
            expect(after.board.competenciesLeft[tile]).toBe(waiting.board.competenciesLeft[tile]! - 1);
        }
    });
    it("板块自己的效果照给：和平常拿同一块比，只差那一格的学科和书", () => {
        for (const tile of COMPETENCY_IDS.filter((id) => (waiting.board.competenciesLeft[id] ?? 0) > 0)) {
            const { discipline } = competencyPosition(waiting, tile);
            const normal = applyCompetency(waiting, plains, tile);
            const plain = applyCompetency(mark(), plains, tile);
            const strip = (s: GameState) => ({ ...s.players[plains], science: { ...s.players[plains].science, [discipline]: 0 }, books: { ...s.players[plains].books, [discipline]: 0 }, power: [0, 0, 0], vp: 0 });
            expect(strip(plain.state), tile).toEqual(strip(normal.state));
            // 学科前进和它带来的能量、那一格的书，是平常多出来的；别的事件一样
            const rest = (events: GameEvent[]) => events.filter((e) => e.type !== "science" && !(e.type === "resources" && (e.reason === "competency" || e.reason === "science")));
            expect(rest(plain.events), tile).toEqual(rest(normal.events));
        }
    });
    it("和宫殿板块 5 的 extra 碰上：也不给", () => {
        const after = applyCompetency(mark({ levels: 1, books: 1 }), plains, grid.medicine[1]).state.players[plains];
        expect(after.science).toEqual(p.science);
        expect(after.books).toEqual(p.books);
    });
    it("能力板块拿完时重新筛选项，标记还在", () => {
        const tile = grid.law[0];
        const marked = mark();
        const empty = { ...marked, board: { ...marked.board, competenciesLeft: { ...marked.board.competenciesLeft, [tile]: 0 } } };
        const d = refreshCompetencyDecisions(empty).pending.find((x) => x.kind === "competency") as Extract<Decision, { kind: "competency" }>;
        expect(d.plain).toBe(true);
        expect(d.options).not.toContain(tile);
    });
});

// 12-10：同一个人同时等着两个"选能力板块"的决策（升学校给一块，同一步又从别处给一块），选项是排决策那一刻算的。
// 先选的那块拿走以后，另一个决策里不能再列着它（不然能拿到两块一样的）；每一步做完照现在的局面重新筛一遍（move.ts 调 refreshCompetencyDecisions）
describe("同时等着两个选能力板块的决策", () => {
    const options = competencyOptions(base, plains);
    const two: Decision[] = [
        { id: "c-a", seat: plains, kind: "competency", options },
        { id: "c-b", seat: plains, kind: "competency", options },
    ];
    const waiting: GameState = { ...base, phase: "actions", turn: { seat: plains, mainActionDone: true, builtHexes: [] }, pending: two };
    const tile = grid.law[0];

    it("先在一个里拿了，另一个里就没有它了，选它不行", () => {
        const after = applyMove(waiting, plains, { t: "decide", id: "c-a", choice: { kind: "competency", tile } }).state;
        const left = after.pending.find((d) => d.id === "c-b") as Extract<Decision, { kind: "competency" }>;
        expect(left.options).toHaveLength(options.length - 1);
        expect(left.options).not.toContain(tile);
        expect(validateMove(after, plains, { t: "decide", id: "c-b", choice: { kind: "competency", tile } })).toBe("invalid-choice");
        // 别的照常能选
        expect(validateMove(after, plains, { t: "decide", id: "c-b", choice: { kind: "competency", tile: grid.law[1] } })).toBeNull();
    });
    it("供应区拿完了的也去掉（别人拿走最后一张）", () => {
        const empty = { ...waiting, board: { ...waiting.board, competenciesLeft: { ...waiting.board.competenciesLeft, [tile]: 0 } } };
        const refreshed = refreshCompetencyDecisions(empty);
        expect(refreshed.pending.every((d) => d.kind === "competency" && !d.options.includes(tile))).toBe(true);
    });
    it("一块都不剩的决策直接去掉；别的决策不动", () => {
        const only: Decision[] = [{ id: "c-a", seat: plains, kind: "competency", options: [tile] }, { id: "lvl", seat: plains, kind: "scienceLevels", levels: 1 }];
        const owned = withPlayer({ ...waiting, pending: only }, plains, { competencies: [tile] });
        expect(refreshCompetencyDecisions(owned).pending.map((d) => d.id)).toEqual(["lvl"]);
    });
    it("没有要筛的：原样返回（同一个对象）", () => {
        expect(refreshCompetencyDecisions(waiting)).toBe(waiting);
        expect(refreshCompetencyDecisions(base)).toBe(base);
    });
});
