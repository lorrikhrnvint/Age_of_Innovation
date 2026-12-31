// 神学家（DIY）：开局 1 学者 1 本任选颜色的书，并把标记放到 A 或 F 分区。
// 行动阶段里每花 1 个学者标记往下（A→F）移 1 格，每花 1 本书往上（F→A）移 1 格；
// 每跨过一道分区边界立刻拿那道边界的奖励：A↔B 1 金币、B↔C 3 能量、C↔D 1 工具、D↔E 任选学科 1 级、E↔F 1 金币。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionModule, invariantErrors,
    type Decision, type FactionId, type GameState, type Json, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const SAINT: FactionRecord = {
    ...blank("神学家"),
    start: { scholars: 1, books: 1 },
    startScience: { law: 1 },
    abilities: [{ item: "theologianTrack", params: {} }],
};

const register = (): FactionId => registerRecord(SAINT);

/** 开局摆完，按 zone 回应"标记放 A 还是 F"（别的决策挑第一个） */
function game(zone: 0 | 5): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    const start = made.pending.find((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "theologianStart");
    expect(start).toBeDefined();
    const answered = answerAll(made, (s, moves) => {
        const d = s.pending[0];
        if (d.kind === "faction" && d.key === "theologianStart") {
            return { t: "decide", id: d.id, choice: { kind: "faction", value: { zone } } };
        }
        return moves[0];
    }).state;
    return { state: answered, seat, id };
}

const zoneOf = (state: GameState, seat: Seat): Json | undefined => state.players[seat].ext?.theologianZone;

/** 直接在这一步里花掉 n 个学者（走真的"派学者退回供应区"，花 1 个学者、学科 +1） */
function spendScholar(state: GameState, seat: Seat): GameState {
    const p = state.players[seat];
    // 先从供应区拿几个到手上（账要平：手上 +n、供应区 −n），再走一次"派学者退回供应区"
    const n = Math.min(3, p.scholarsInSupply);
    const ready = turnOf(withPlayer(state, seat, { scholars: p.scholars + n, scholarsInSupply: p.scholarsInSupply - n }), seat);
    return applyMove(ready, seat, { t: "sendScholar", discipline: "banking", space: "return" }).state;
}

/** 这一步里花掉 1 本书：书按颜色记，所以照引擎的写法造一条 resources 事件再叫 afterMove */
function spendBook(state: GameState, seat: Seat, id: FactionId, color: "law" | "banking"): GameState {
    const p = state.players[seat];
    const books = { ...p.books, [color]: p.books[color] - 1 };
    const after = withPlayer(turnOf(state, seat), seat, { books });
    const module = factionModule(id);
    if (module?.afterMove === undefined) throw new Error("神学家没有 afterMove");
    return module.afterMove(after, seat, {
        actor: seat,
        move: { t: "bookAction", id: "freeGuild", books: { [color]: 1 } } as never,
        events: [{ type: "resources", seat, delta: { books: { [color]: -1 } }, reason: "bookAction" }],
    }).state;
}

/** 现在等着的学科决策（跨了 D↔E 那道边界才排） */
const levelDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "scienceLevels" }> => d.kind === "scienceLevels" && d.seat === seat);

describe("神学家：开局", () => {
    it("开局给 1 个学者、1 本任选颜色的书，并排一次“标记放 A 还是 F”", () => {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"]));
        const seat = seatOf(made.state, id);
        expect(made.state.pending.some((d) => d.kind === "bookColor" && d.seat === seat)).toBe(true);
        expect(made.state.pending.some((d) => d.kind === "faction" && d.key === "theologianStart" && d.seat === seat)).toBe(true);
        const answered = answerAll(made.state).state;
        const p = answered.players[seat];
        expect(p.scholars).toBeGreaterThanOrEqual(1);
        expect(Object.values(p.books).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
        expect(invariantErrors(answered)).toEqual([]);
    });

    it("选 A：标记在 A 分区；选 F：标记在 F 分区", () => {
        const a = game(0);
        expect(zoneOf(a.state, a.seat)).toBe(0);
        const f = game(5);
        expect(zoneOf(f.state, f.seat)).toBe(5);
    });
});

describe("神学家：花学者往下走", () => {
    it("在 B 分区花 1 个学者：走到 C，得 3 能量", () => {
        const { state, seat } = game(0);
        let s = withPlayer(turnOf(state, seat), seat, { ext: { ...state.players[seat].ext, theologianZone: 1 }, power: [0, 3, 9] });
        const before = s.players[seat].power[2];
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(2);
        expect(s.players[seat].power[2]).toBe(before + 3);
        expect(invariantErrors(s)).toEqual([]);
    });

    it("在 E 分区花 1 个学者：走到 F，得 1 金币", () => {
        const { state, seat } = game(0);
        let s = withPlayer(turnOf(state, seat), seat, { ext: { ...state.players[seat].ext, theologianZone: 4 } });
        const coins = s.players[seat].coins;
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(5);
        expect(s.players[seat].coins).toBe(coins + 1);
    });

    it("在 F 分区花学者：走不动，也没有奖励", () => {
        const { state, seat } = game(0);
        let s = withPlayer(turnOf(state, seat), seat, { ext: { ...state.players[seat].ext, theologianZone: 5 } });
        const before = s.players[seat];
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(5);
        expect(s.players[seat].coins).toBe(before.coins);
        expect(s.players[seat].power).toEqual(before.power);
        expect(levelDecisions(s, seat)).toHaveLength(0);
    });
});

describe("神学家：花书往上走", () => {
    it("在 C 分区花 1 本书：走到 B，得 3 能量", () => {
        const { state, seat, id } = game(0);
        const s0 = withPlayer(turnOf(state, seat), seat, {
            ext: { ...state.players[seat].ext, theologianZone: 2 }, power: [0, 3, 9],
            books: { ...state.players[seat].books, law: 2 },
        });
        const before = s0.players[seat].power[2];
        const s = spendBook(s0, seat, id, "law");
        expect(zoneOf(s, seat)).toBe(1);
        expect(s.players[seat].power[2]).toBe(before + 3);
    });

    it("在 B 分区花 1 本书：走到 A，得 1 金币", () => {
        const { state, seat, id } = game(0);
        const s0 = withPlayer(turnOf(state, seat), seat, {
            ext: { ...state.players[seat].ext, theologianZone: 1 },
            books: { ...state.players[seat].books, law: 2 },
        });
        const coins = s0.players[seat].coins;
        const s = spendBook(s0, seat, id, "law");
        expect(zoneOf(s, seat)).toBe(0);
        expect(s.players[seat].coins).toBe(coins + 1);
    });

    it("在 A 分区花书：走不动，也没有奖励", () => {
        const { state, seat, id } = game(0);
        const s0 = withPlayer(turnOf(state, seat), seat, {
            ext: { ...state.players[seat].ext, theologianZone: 0 },
            books: { ...state.players[seat].books, law: 2 },
        });
        const before = s0.players[seat];
        const s = spendBook(s0, seat, id, "law");
        expect(zoneOf(s, seat)).toBe(0);
        expect(s.players[seat].coins).toBe(before.coins);
        expect(s.players[seat].power).toEqual(before.power);
    });
});

describe("神学家：学科那一道边界", () => {
    it("在 D 分区花 1 个学者：走到 E，排一次“任选学科前进 1 级”，回应后学科 +1", () => {
        const { state, seat } = game(0);
        let s = withPlayer(turnOf(state, seat), seat, { ext: { ...state.players[seat].ext, theologianZone: 3 } });
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(4);
        expect(levelDecisions(s, seat)).toHaveLength(1);
        const law = s.players[seat].science.law;
        const d = levelDecisions(s, seat)[0];
        const done = applyMove(s, seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: "law" } }).state;
        expect(done.players[seat].science.law).toBe(law + 1);
    });

    it("一步跨两道边界（C → E）：1 工具 + 一次学科", () => {
        const { state, seat } = game(0);
        let s = withPlayer(turnOf(state, seat), seat, {
            ext: { ...state.players[seat].ext, theologianZone: 2 },
            tools: 5,
        });
        const p = s.players[seat];
        // 两步学者：C → D → E
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(3);
        expect(s.players[seat].tools).toBe(p.tools + 1);
        s = spendScholar(s, seat);
        expect(zoneOf(s, seat)).toBe(4);
        expect(levelDecisions(s, seat)).toHaveLength(1);
    });
});

describe("神学家：玩家卡片上的几行", () => {
    it("把 A 到 F 六个分区都列出来，并标出标记在哪一格", () => {
        const { state, seat, id } = game(0);
        const s = withPlayer(state, seat, { ext: { ...state.players[seat].ext, theologianZone: 2 } });
        const rows = factionModule(id)?.status?.(s.players[seat]) ?? [];
        expect(rows).toHaveLength(2);
        expect(rows[0].label).toContain("分区");
        for (const letter of ["A", "B", "C", "D", "E", "F"]) expect(rows[0].value).toContain(letter);
        expect(rows[0].value).toContain("▶C◀");
        expect(rows[1].value).toContain("C");
    });
});



