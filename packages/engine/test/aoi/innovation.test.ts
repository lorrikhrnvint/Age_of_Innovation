import { describe, it, expect } from "vitest";
import {
    applyDevelopInnovation, applyMove, getLegalMoves, innovationCost, isBookPaymentFor, validateDevelopInnovation,
    type GameState, type InnovationSpace,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");

/** 展示区换成固定的 3 格，方便测：人口普查、高等学院还在，排水系统被沼泽玩家拿走了 */
const display: InnovationSpace[] = [
    { tile: "census", books: { banking: 2, gray: 3 }, takenBy: null },
    { tile: "colleges", books: { banking: 2, law: 2, gray: 1 }, takenBy: null },
    { tile: "sewerage", books: { law: 2, gray: 3 }, takenBy: swamp },
];
const census = display[0];

/** 轮到平原玩家（还没建宫殿），手上 4 本银行、3 本法律、1 本工程，10 金币 */
const game: GameState = withPlayer(
    turnOf({ ...base, board: { ...base.board, innovationDisplay: display } }, plains),
    plains,
    { books: { banking: 4, law: 3, engineering: 1, medicine: 0 }, coins: 10 },
);

/** 平原玩家已经建好了宫殿（只改规划板，不在地图上放） */
const withPalace = withPlayer(game, plains, { buildingsLeft: { ...game.players[plains].buildingsLeft, palace: 0 } });

describe("费用", () => {
    it("第 1 块：展示区那一格印的书；还没建宫殿，另付 5 金币", () => {
        expect(innovationCost(game.players[plains], census)).toEqual({ books: { banking: 2, gray: 3 }, coins: 5 });
    });
    it("宫殿建好了就不用付金币", () => {
        expect(innovationCost(withPalace.players[plains], census).coins).toBe(0);
    });
    it("版图上有自己的中立宫殿（规划板上的还没建）：也不用付金币；别人的中立宫殿不算", () => {
        const mine = { ...game.hexes.D5, structure: { owner: plains, type: "palace" as const, neutral: true, annex: false, city: null } };
        const hexes = { ...game.hexes, D5: mine };
        expect(innovationCost(game.players[plains], census, hexes).coins).toBe(0);
        const others = { ...game.hexes, D5: { ...mine, structure: { ...mine.structure, owner: (plains + 1) % game.players.length } } };
        expect(innovationCost(game.players[plains], census, others).coins).toBe(5);
        expect(innovationCost(game.players[plains], census).coins).toBe(5); // 不传版图：只看规划板
    });
    it("第 2、3 块：规划板上那一格另付 1、2 本任选颜色的书", () => {
        const second = withPlayer(game, plains, { innovations: ["steel"] });
        const third = withPlayer(game, plains, { innovations: ["steel", "guild"] });
        expect(innovationCost(second.players[plains], census).books).toEqual({ banking: 2, gray: 4 });
        expect(innovationCost(third.players[plains], census).books).toEqual({ banking: 2, gray: 5 });
    });
    it("荒地的第 2 块不用另付书，第 3 块另付 2 本", () => {
        const p = { ...game.players[plains], planning: "wasteland" as const };
        expect(innovationCost({ ...p, innovations: ["steel"] }, census).books).toEqual({ banking: 2, gray: 3 });
        expect(innovationCost({ ...p, innovations: ["steel", "guild"] }, census).books).toEqual({ banking: 2, gray: 5 });
    });
});

describe("付的书对不对", () => {
    const cost = { banking: 2, law: 2, gray: 1 };
    it("指定颜色够数，总数正好", () => {
        expect(isBookPaymentFor({ banking: 2, law: 2, medicine: 1 }, cost)).toBe(true);
        expect(isBookPaymentFor({ banking: 3, law: 2 }, cost)).toBe(true); // 任选的那本也付银行
    });
    it("指定颜色不够：false", () => {
        expect(isBookPaymentFor({ banking: 1, law: 2, medicine: 2 }, cost)).toBe(false);
    });
    it("总数多了、少了：false", () => {
        expect(isBookPaymentFor({ banking: 2, law: 2, medicine: 2 }, cost)).toBe(false);
        expect(isBookPaymentFor({ banking: 2, law: 2 }, cost)).toBe(false);
    });
    it("付灰色、负数、小数：false", () => {
        expect(isBookPaymentFor({ banking: 2, law: 2, gray: 1 } as never, cost)).toBe(false);
        expect(isBookPaymentFor({ banking: 3, law: 3, medicine: -1 }, cost)).toBe(false);
        expect(isBookPaymentFor({ banking: 2.5, law: 2.5 }, cost)).toBe(false);
    });
});

describe("能不能研发", () => {
    const pay = { banking: 4, law: 1 };
    it("可以", () => {
        expect(validateDevelopInnovation(game, plains, "census", pay)).toBeNull();
    });
    it("被别人拿走了、这局没摆出来：tile-unavailable", () => {
        expect(validateDevelopInnovation(game, plains, "sewerage", { law: 2, banking: 3 })).toBe("tile-unavailable");
        expect(validateDevelopInnovation(game, plains, "steel", pay)).toBe("tile-unavailable");
    });
    it("已经有 3 块了：limit-reached", () => {
        const full = withPlayer(game, plains, { innovations: ["steel", "guild", "palace"] });
        expect(validateDevelopInnovation(full, plains, "census", { banking: 4, law: 3, engineering: 1 })).toBe("limit-reached");
    });
    it("付法不对：bad-move", () => {
        expect(validateDevelopInnovation(game, plains, "census", { law: 3, engineering: 1, banking: 1 })).toBe("bad-move");
    });
    it("书不够、金币不够：insufficient-resources", () => {
        expect(validateDevelopInnovation(game, plains, "census", { banking: 2, medicine: 3 })).toBe("insufficient-resources");
        const poor = withPlayer(game, plains, { coins: 4 });
        expect(validateDevelopInnovation(poor, plains, "census", pay)).toBe("insufficient-resources");
        const poorWithPalace = withPlayer(withPalace, plains, { coins: 0 });
        expect(validateDevelopInnovation(poorWithPalace, plains, "census", pay)).toBeNull();
    });
    it("这回合已经做过主行动、不是自己的回合", () => {
        const done = { ...game, turn: { ...game.turn!, mainActionDone: true } };
        expect(validateDevelopInnovation(done, plains, "census", pay)).toBe("main-action-done");
        expect(validateDevelopInnovation(game, swamp, "census", pay)).toBe("not-your-turn");
    });
});

describe("研发", () => {
    const { state, events } = applyDevelopInnovation(game, plains, "census", { banking: 4, law: 1 });
    const p = state.players[plains];

    it("付书、付 5 金币", () => {
        expect(p.books).toEqual({ banking: 0, law: 2, engineering: 1, medicine: 0 });
        expect(p.coins).toBe(5);
    });
    it("板块放到规划板上；展示区那一格记下是谁拿的", () => {
        expect(p.innovations).toEqual(["census"]);
        expect(state.board.innovationDisplay[0].takenBy).toBe(plains);
        expect(state.board.innovationDisplay.slice(1)).toEqual(display.slice(1));
    });
    it("算主行动", () => {
        expect(state.turn!.mainActionDone).toBe(true);
    });
    it("事件：拿了板块、付了什么", () => {
        expect(events).toContainEqual({ type: "tileTaken", seat: plains, tile: "census", kind: "innovation" });
        expect(events).toContainEqual({
            type: "resources", seat: plains, delta: { books: { banking: -4, law: -1 }, coins: -5 }, reason: "developInnovation",
        });
    });
    it("宫殿建好了：不付金币，事件里也没有金币", () => {
        const after = applyDevelopInnovation(withPalace, plains, "census", { banking: 4, law: 1 });
        expect(after.state.players[plains].coins).toBe(10);
        expect(after.events).toContainEqual({
            type: "resources", seat: plains, delta: { books: { banking: -4, law: -1 } }, reason: "developInnovation",
        });
    });
    it("这一轮的回合计分板块是\"拿创新板块 5 分\"：多 5 分", () => {
        const roundScores = [...game.board.roundScores];
        roundScores[game.round - 1] = "innovationLaw";
        const scored = { ...game, board: { ...game.board, roundScores } };
        const move = { t: "developInnovation", tile: "census", books: { banking: 4, law: 1 } } as const;
        const before = scored.players[plains].vp;
        const after = applyMove(scored, plains, move).state.players[plains].vp;
        expect(after - before).toBe(5);
    });
});

describe("getLegalMoves", () => {
    it("列出每一块的每一种付得起的付法", () => {
        const moves = getLegalMoves(game, plains).filter((m) => m.t === "developInnovation");
        // 人口普查：银行至少 2 本，一共 5 本，从 4 银行、3 法律、1 工程里付
        const census = moves.filter((m) => m.tile === "census");
        expect(census).toContainEqual({ t: "developInnovation", tile: "census", books: { banking: 4, law: 1 } });
        expect(census).toContainEqual({ t: "developInnovation", tile: "census", books: { banking: 2, law: 3 } });
        expect(census.every((m) => (m.books.banking ?? 0) >= 2)).toBe(true);
        // 高等学院：银行、法律各至少 2 本
        expect(moves.filter((m) => m.tile === "colleges")).toHaveLength(3);
        expect(moves.some((m) => m.tile === "sewerage")).toBe(false);
    });
});