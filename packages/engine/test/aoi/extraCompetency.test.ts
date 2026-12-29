// 船扩：能力板块展示板下面那块额外底版（73 版起）。
// 24 种（基础 12 + 过去与未来 5 + 船扩 7）里这局用 16 种：12 种摆在展示区、4 种摆在底版上，剩下 8 种不用。
// 拿底版上那一格：这一格左边印着的那门学科 +1 级、+2 本书（和展示区最下面那行一样）。
import { describe, expect, it } from "vitest";
import {
    COMPETENCY_IDS, DISCIPLINES, EXPANSION_COMPETENCY_IDS, EXTRA_COMPETENCY_REWARD, SHIP_COMPETENCY_IDS,
    applyMove, competencyOptions, competencyPosition, competencyCopies, createGame, refreshCompetencyDecisions, validateMove,
    type CompetencyId, type Decision, type GameState, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, withPlayer } from "./fixtures.ts";

const ALL = [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS, ...SHIP_COMPETENCY_IDS];

function newGame(players: number, expansion: boolean, contractVersion?: number): GameState {
    return createGame({ playerCount: players, mapId: "aoi-base", setupMode: { kind: "sets" }, expansion }, "extra-comp", contractVersion);
}

/** 展示区 12 格里的板块 */
function onGrid(state: GameState): CompetencyId[] {
    return DISCIPLINES.flatMap((d) => state.board.competencyGrid[d]);
}

/** 摆一张"选能力板块"的决策在队列最前面，选项照现在的局面算 */
function asking(state: GameState, seat: Seat): GameState {
    return { ...state, pending: [{ id: "c", seat, kind: "competency", options: competencyOptions(state, seat) }] };
}

function take(state: GameState, seat: Seat, tile: CompetencyId) {
    return applyMove(state, seat, { t: "decide", id: "c", choice: { kind: "competency", tile } });
}

describe("额外底版：开局摆放", () => {
    it("4 格，学科从左到右是银行、法律、工程、医学", () => {
        const s = newGame(3, true);
        const slots = s.board.extraCompetencySlots ?? [];
        expect(slots.map((x) => x.discipline)).toEqual([...DISCIPLINES]);
        expect(slots).toHaveLength(4);
    });

    it("这局用 16 种：展示区 12 种 + 底版 4 种，两处不重复，剩下 8 种不用", () => {
        const s = newGame(4, true);
        const slots = (s.board.extraCompetencySlots ?? []).map((x) => x.tile);
        expect(new Set(slots).size).toBe(4);
        for (const tile of slots) expect(onGrid(s)).not.toContain(tile);
        expect([...onGrid(s), ...slots]).toHaveLength(16);
        expect(s.board.competenciesOut).toHaveLength(ALL.length - 16);
        expect(s.board.competenciesOut).toHaveLength(8);
        // 三种池子合起来正好 24 种
        expect(ALL).toHaveLength(24);
        expect(new Set([...onGrid(s), ...slots, ...s.board.competenciesOut]).size).toBe(24);
    });

    it("底版上的 4 种也有张数：船扩全部 16 种为 2~3 人 2 张、4 人 3 张、5 人 4 张；不用的 8 种是 0 张", () => {
        for (const [players, copies] of [[2, 2], [3, 2], [4, 3], [5, 4]] as const) {
            const s = newGame(players, true);
            expect(competencyCopies(players)).toBe(copies);
            for (const slot of s.board.extraCompetencySlots ?? []) {
                expect(s.board.competenciesLeft[slot.tile]).toBe(copies);
            }
            for (const out of s.board.competenciesOut) expect(s.board.competenciesLeft[out] ?? 0).toBe(0);
        }
        // 老存档（83 版）仍按旧逻辑 4 人 4 张重放，84 版老存档 2 人 1 张
        const old4 = newGame(4, true, 83);
        for (const slot of old4.board.extraCompetencySlots ?? []) {
            expect(old4.board.competenciesLeft[slot.tile]).toBe(4);
        }
        const old2v84 = newGame(2, true, 84);
        for (const slot of old2v84.board.extraCompetencySlots ?? []) {
            expect(old2v84.board.competenciesLeft[slot.tile]).toBe(1);
        }
        // 不开船扩：仍按基础规则每叠 4 张
        const noShips4 = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: false, expansion: true }, "extra-comp");
        for (const id of onGrid(noShips4)) {
            expect(noShips4.board.competenciesLeft[id]).toBe(4);
        }
    });

    it("难度：不打开过去与未来时池子里只有 19 种，一样是 16 种上桌、3 种不用", () => {
        const s = newGame(3, false);
        expect((s.board.extraCompetencySlots ?? [])).toHaveLength(4);
        expect(s.board.competenciesOut).toHaveLength(19 - 16);
    });

    it("72 版及更早的存档没有这块底版，那 4 种照旧算这局没有", () => {
        const s = newGame(3, true, 72);
        expect(s.board.extraCompetencySlots).toEqual([]);
        expect(s.board.competenciesOut).toHaveLength(24 - 12);
    });
});

describe("额外底版：拿板块", () => {
    /** 3 人局、行动阶段，轮到 seat；底版上第 i 格的那种板块 */
    function setup(index: number) {
        const base = readyGame();
        const seat = base.turn!.seat;
        const slot = (base.board.extraCompetencySlots ?? [])[index];
        return { state: base, seat, slot };
    }

    it("底版上的板块也算能拿的（接在展示区后面）", () => {
        const { state, seat, slot } = setup(0);
        const options = competencyOptions(state, seat);
        expect(options).toContain(slot.tile);
        expect(options.slice(-4)).toEqual((state.board.extraCompetencySlots ?? []).map((x) => x.tile).filter((id) => options.includes(id)));
    });

    it("拿工程那一格：工程 +1 级、+2 本书，这一格少 1 张，板块归自己", () => {
        const { state, seat, slot } = setup(2);
        expect(slot.discipline).toBe("engineering");
        const before = state.players[seat];
        const leftBefore = state.board.competenciesLeft[slot.tile] ?? 0;
        const asking1 = asking(state, seat);
        const { state: after, events } = take(asking1, seat, slot.tile);
        const p = after.players[seat];
        expect(p.competencies).toContain(slot.tile);
        expect(p.books.engineering).toBe(before.books.engineering + EXTRA_COMPETENCY_REWARD.books);
        expect(p.science.engineering).toBe(before.science.engineering + EXTRA_COMPETENCY_REWARD.levels);
        expect(after.board.competenciesLeft[slot.tile]).toBe(leftBefore - 1);
        // 别的学科、别的书都不动
        for (const d of DISCIPLINES) {
            if (d === "engineering") continue;
            expect(p.books[d]).toBe(before.books[d]);
            expect(p.science[d]).toBe(before.science[d]);
        }
        expect(events.some((e) => e.type === "resources" && e.reason === "competency"
            && JSON.stringify(e.delta) === JSON.stringify({ books: { engineering: 2 } }))).toBe(true);
        expect(events.some((e) => e.type === "tileTaken" && e.tile === slot.tile && e.kind === "competency")).toBe(true);
    });

    it("位置：底版上的板块行号记 -1，学科按那一格印的算", () => {
        const { state, seat, slot } = setup(1);
        expect(competencyPosition(state, slot.tile)).toEqual({ discipline: "law", row: -1 });
        expect(seat).toBeGreaterThanOrEqual(0);
    });

    it("拿完这一格的张数就空了：不再出现在选项里，也不能再拿", () => {
        let { state, seat, slot } = setup(3);
        const copies = state.board.competenciesLeft[slot.tile] ?? 0;
        expect(copies).toBe(2);
        // 3 张全拿走（每次重新问一遍，模拟三个人分别来拿）
        for (let i = 0; i < copies; i++) {
            const asking1 = withPlayer(asking(state, seat), seat, { competencies: [] });
            expect(competencyOptions(asking1, seat)).toContain(slot.tile);
            state = take(asking1, seat, slot.tile).state;
            expect(state.board.competenciesLeft[slot.tile]).toBe(copies - i - 1);
        }
        expect(state.board.competenciesLeft[slot.tile]).toBe(0);
        const empty = withPlayer(asking(state, seat), seat, { competencies: [] });
        expect(competencyOptions(empty, seat)).not.toContain(slot.tile);
        expect(validateMove(empty, seat, { t: "decide", id: "c", choice: { kind: "competency", tile: slot.tile } })).toBe("invalid-choice");
    });

    it("自己已经有的那种不能再拿（规则同展示区）", () => {
        const { state, seat, slot } = setup(0);
        const owned = withPlayer(asking(state, seat), seat, { competencies: [slot.tile] });
        expect(competencyOptions(owned, seat)).not.toContain(slot.tile);
    });

    it("刷新待决策时不会把底版上的选项筛掉（它的张数记在 competenciesLeft 里，不是 0）", () => {
        const { state, seat, slot } = setup(0);
        const two: GameState = {
            ...asking(state, seat),
            pending: [
                { id: "c-a", seat, kind: "competency", options: [slot.tile] },
                { id: "c-b", seat, kind: "competency", options: [slot.tile, onGrid(state)[0]] },
            ] as Decision[],
        };
        const refreshed = refreshCompetencyDecisions(two);
        expect(refreshed.pending).toHaveLength(2);
        expect((refreshed.pending[0] as Extract<Decision, { kind: "competency" }>).options).toContain(slot.tile);
    });
});
