// 熊猫人（DIY）：开局 2 本书；开局额外抽 1 块带中立建筑的创新板块摆在创新版图上方（费用 5 本任选颜色的书，
// 所有玩家都能研发）；研发带中立建筑的创新板块不付 5 金币、另得 2 铲 1 书；每次 pass 每座中立建筑 1 分 + 1 次任选学科前进 1 级。
import { afterAll, describe, expect, it } from "vitest";
import {
    LAST_ROUND, applyMove, clearFactions, factionModule, innovationCost, innovationDef, innovationSpace, validateMove,
    type GameState, type HexId, type InnovationId, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 熊猫人：开局 2 本任选颜色的书 + 开局积木与两项原子能力 */
const PANDA: FactionRecord = {
    ...blank("熊猫人"),
    start: { books: 2 },
    abilities: [
        { item: "startNeutralInnovation", params: {} },
        { item: "neutralInnovationBonus", params: {} },
        { item: "passPerNeutralGain", params: {} },
    ],
};

/** 带中立建筑的创新板块（不开船扩 / 拆城时的六个） */
const NEUTRAL_TILES: InnovationId[] = ["palace", "workshop", "school", "university", "monument", "guild"];

function make(record: FactionRecord, seed = "community"): { state: GameState; seat: Seat } {
    const id = registerRecord(record);
    const made = setsGame([id, "goblins"], {}, undefined, seed);
    const seat = seatOf(made, id);
    const state = answerAll(placeAll(made).state).state;
    return { state, seat };
}

/** 展示区里熊猫人那一格（extra） */
function extraOf(state: GameState) {
    return state.board.innovationDisplay.find((s) => s.extra === true);
}

describe("熊猫人：开局", () => {
    it("能力文件登记好", () => {
        const id = registerRecord(PANDA);
        expect(factionModule(id)?.afterMove).toBeTypeOf("function");
        expect(factionModule(id)?.setupDone).toBeTypeOf("function");
    });

    it("开局拿到 2 本任选颜色的书（回应选颜色的决策以后就是具体的颜色）", () => {
        const { state, seat } = make(PANDA);
        const books = state.players[seat].books;
        const total = Object.values(books).reduce((sum, n) => sum + (n ?? 0), 0);
        expect(total).toBe(2);
    });

    it("开局额外摆出 1 块带中立建筑的创新板块：本局没出现过的、费用 5 本任选颜色的书", () => {
        const { state } = make(PANDA);
        const extra = extraOf(state);
        expect(extra).toBeDefined();
        expect(NEUTRAL_TILES).toContain(extra!.tile);
        expect(extra!.books).toEqual({ gray: 5 });
        expect(extra!.takenBy).toBeNull();
        // 其余格子都不是 extra，而且额外那块不在原来的展示区里
        const normal = state.board.innovationDisplay.filter((s) => s.extra !== true);
        expect(normal.some((s) => s.tile === extra!.tile)).toBe(false);
        expect(innovationDef(extra!.tile).neutral).toBeDefined();
    });

    it("同一种子重开，抽到的还是同一块", () => {
        const a = make(PANDA, "panda-same").state.board.innovationDisplay.find((s) => s.extra === true);
        const b = make(PANDA, "panda-same").state.board.innovationDisplay.find((s) => s.extra === true);
        expect(a?.tile).toBe(b?.tile);
    });

    it("本局所有带中立建筑的创新板块都出现了：这条不生效（不摆额外那一块）", () => {
        const id = registerRecord(PANDA);
        const made = setsGame([id, "goblins"]);
        const seat = seatOf(made, id);
        const state = answerAll(placeAll(made).state).state;
        // 把六个都塞进展示区，再把额外那一格拿掉，重新跑一遍 setupDone
        const filled: GameState = {
            ...state,
            board: {
                ...state.board,
                innovationDisplay: [
                    ...state.board.innovationDisplay.filter((s) => s.extra !== true),
                    ...NEUTRAL_TILES.map((tile) => ({ tile, books: { gray: 2 }, takenBy: null })),
                ],
            },
        };
        const again = factionModule(id)!.setupDone!(filled, seat);
        expect(again.board.innovationDisplay.some((s) => s.extra === true)).toBe(false);
    });

    it("没有玩家选熊猫人：展示区里没有额外那一块", () => {
        const { state } = make(blank("什么都没有"));
        expect(extraOf(state)).toBeUndefined();
    });
});

describe("熊猫人：研发带中立建筑的创新板块", () => {
    it("额外那一块不用按规划板加书：5 本任选颜色的书、不付金币（带中立建筑）", () => {
        const { state, seat } = make(PANDA);
        const extra = extraOf(state)!;
        const pills = innovationCost(state.players[seat], extra, state.hexes);
        expect(pills.books).toEqual({ gray: 5 });
        expect(pills.coins).toBe(0);
        // 同一块对别的玩家：书一样，没建出宫殿就要 5 金币
        const other = seatOf(state, "goblins");
        expect(innovationCost(state.players[other], extra, state.hexes).coins).toBe(5);
    });

    it("熊猫人研发这一块：付 5 本书，拿 2 把铲子 + 1 本书", () => {
        const { state, seat } = make(PANDA);
        const extra = extraOf(state)!;
        const ready = turnOf(withPlayer(state, seat, {
            books: { banking: 0, engineering: 0, law: 5, medicine: 0 }, coins: state.players[seat].coins,
        }), seat);
        const before = ready.players[seat];
        const move = { t: "developInnovation" as const, tile: extra.tile, books: { law: 5 } };
        expect(validateMove(ready, seat, move)).toBeNull();
        const done = applyMove(ready, seat, move);
        const after = done.state.players[seat];
        expect(after.innovations).toContain(extra.tile);
        expect(after.books.law ?? 0).toBe(0);
        expect(after.coins).toBe(before.coins); // 不付 5 金币
        // 2 把免费铲子的决策 + 1 本任选颜色的书
        const spadesAsk = done.state.pending.find((d) => d.kind === "spades");
        expect(spadesAsk).toMatchObject({ seat, spades: 2, canBuild: true });
        expect(done.state.pending.some((d) => d.kind === "bookColor")).toBe(true);
        expect(done.events.some((e) => e.type === "tileTaken" && e.tile === extra.tile)).toBe(true);
    });

    it("研发别的（不带中立建筑）创新板块：不触发 2 铲 1 书，也不免 5 金币", () => {
        const { state, seat } = make(PANDA);
        const plain = state.board.innovationDisplay.find((s) => innovationDef(s.tile).neutral === undefined && s.takenBy === null)!;
        const ready = turnOf(withPlayer(state, seat, {
            books: { law: 9, banking: 9, engineering: 9, medicine: 9 },
            coins: state.players[seat].coins + 10,
        }), seat);
        const cost = innovationCost(ready.players[seat], plain, ready.hexes);
        // 照这一格要的颜色付，任选颜色的那几本拿法律凑
        const books: Record<string, number> = {};
        for (const [color, n] of Object.entries(cost.books)) if (color !== "gray") books[color] = n;
        books.law = (books.law ?? 0) + (cost.books.gray ?? 0);
        const move = { t: "developInnovation" as const, tile: plain.tile, books };
        expect(validateMove(ready, seat, move)).toBeNull();
        const done = applyMove(ready, seat, move);
        expect(done.state.players[seat].coins).toBe(ready.players[seat].coins - cost.coins); // 没宫殿照样付 5 金币
        expect(done.state.pending.some((d) => d.kind === "spades")).toBe(false);
        expect(done.state.pending.some((d) => d.kind === "bookColor")).toBe(false);
    });
});

describe("熊猫人：pass 时按中立建筑数得分", () => {
    it("版图上每有 1 座中立建筑：1 分 + 1 次任选学科前进 1 级（自己的普通建筑不算）", () => {
        const { state, seat } = make(PANDA);
        const land = Object.keys(state.hexes) as HexId[];
        let ready = turnOf(state, seat);
        ready = withStructure(ready, land[0], seat, "workshop", { neutral: true });
        ready = withStructure(ready, land[1], seat, "palace", { neutral: true });
        ready = withStructure(ready, land[2], seat, "workshop"); // 自己的普通建筑不算
        ready = { ...ready, round: LAST_ROUND };
        const before = ready.players[seat];
        const done = applyMove(ready, seat, { t: "pass", bonusTile: null });
        const after = done.state.players[seat];
        expect(after.vp).toBe(before.vp + 2);
        const levels = done.state.pending.filter((d) => d.kind === "scienceLevels");
        expect(levels).toHaveLength(2);
        expect(levels.every((d) => d.seat === seat)).toBe(true);
    });

    it("一座中立建筑都没有：pass 照常，多加的分和学科决策都没有", () => {
        const { state, seat } = make(PANDA);
        const ready = { ...turnOf(state, seat), round: LAST_ROUND };
        const before = ready.players[seat];
        const done = applyMove(ready, seat, { t: "pass", bonusTile: null });
        expect(done.state.players[seat].vp).toBe(before.vp);
        expect(done.state.pending.some((d) => d.kind === "scienceLevels")).toBe(false);
    });
});

describe("熊猫人：额外那一块的展示格", () => {
    it("展示区里额外那一格能查到（innovationSpace），拿走过以后 takenBy 记上", () => {
        const { state, seat } = make(PANDA);
        const extra = extraOf(state)!;
        expect(innovationSpace(state, extra.tile)?.extra).toBe(true);
        const ready = turnOf(withPlayer(state, seat, { books: { banking: 0, engineering: 0, law: 5, medicine: 0 } }), seat);
        const move = { t: "developInnovation" as const, tile: extra.tile, books: { law: 5 } };
        const done = applyMove(ready, seat, move).state;
        expect(innovationSpace(done, extra.tile)).toBeUndefined();
        expect(done.board.innovationDisplay.find((s) => s.extra === true)?.takenBy).toBe(seat);
    });
});
