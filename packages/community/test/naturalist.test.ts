// 博物学家（DIY）：开局 1 门 +1 级、另 1 门 +1 级；开局多拿 1 块本局没出现的回合奖励板块；
// 每轮 pass 时手上 2 块板块 2 换 2，两块的 pass 奖励都结算；结算科学奖励时对应学科少 2 级。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionModule, invariantErrors, ROUND_SCORE_TILES, scienceBonusOf,
    type Decision, type FactionId, type GameState, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 博物学家：开局两门任意学科各 +1 级（scienceChoices: 2），开局资源留空 */
const NATURALIST: FactionRecord = {
    ...blank("博物学家"),
    scienceChoices: 2,
    abilities: [{ item: "naturalist", params: {} }],
};

const register = (): FactionId => registerRecord(NATURALIST);

/** 开局摆完、等着的决策都回应掉（两门学科挑第一个走法） */
function game(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"]));
    const seat = seatOf(made.state, id);
    const state = answerAll(made.state).state;
    return { state, seat, id };
}

/** 角色板旁边那片板块（ext.naturalist.tile） */
const extraOf = (state: GameState, seat: Seat): string | null => {
    const raw = state.players[seat].ext?.naturalist;
    if (typeof raw !== "object" || raw === null) return null;
    const tile = (raw as Record<string, unknown>).tile;
    return typeof tile === "string" ? tile : null;
};

/** 等着的"再挑 1 片板块"决策 */
const takeDecision = (state: GameState, seat: Seat) =>
    state.pending.find((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "naturalistTake" && d.seat === seat);

describe("博物学家：开局", () => {
    it("抽 1 块本局没出现的回合奖励板块，放在角色板旁边", () => {
        const { state, seat } = game();
        const extra = extraOf(state, seat);
        expect(extra).not.toBeNull();
        // 版图上摆着的、别的玩家手上的都没有这一块
        expect(state.board.bonusTiles.some((t) => t.id === extra)).toBe(false);
        expect(state.players.some((p) => p.bonusTile === extra)).toBe(false);
        expect(invariantErrors(state)).toEqual([]);
    });

    it("记录里开局学科选择 2 次，开局两门任意学科各 +1 级", () => {
        const { state, seat } = game();
        const total = Object.values(state.players[seat].science).reduce((a, b) => a + b, 0);
        expect(total).toBeGreaterThanOrEqual(2);
    });

    it("玩家卡片上有三行：角色板旁边的板块、手上两块、科学奖励", () => {
        const { state, seat, id } = game();
        const rows = factionModule(id)?.status?.(state.players[seat]) ?? [];
        expect(rows).toHaveLength(3);
        expect(rows[0].label).toContain("角色板旁边");
        expect(rows[1].label).toContain("手上两块");
        expect(rows[2].value).toContain("少 2 级");
    });
});

describe("博物学家：pass 时 2 换 2", () => {
    it("第 1 轮 pass：引擎换 1 片，角色板旁边那片放回场上，并排一次“再挑 1 片”；回应后手上 2 片", () => {
        const { state, seat } = game();
        const before = state.players[seat];
        const extra = extraOf(state, seat)!;
        const taken = state.board.bonusTiles[0].id;
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: taken }).state;
        // 引擎换来的那片到了手上
        expect(passed.players[seat].bonusTile).toBe(taken);
        // 角色板旁边那片已经放回场上（金币不带）
        const back = passed.board.bonusTiles.find((t) => t.id === extra);
        expect(back).toBeDefined();
        expect(back?.coins).toBe(0);
        // 排了一次"再挑 1 片"
        const d = takeDecision(passed, seat);
        expect(d).toBeDefined();
        // 挑一片新的：手上就是两块
        const pick = passed.board.bonusTiles[0].id;
        const done = applyMove(passed, seat, { t: "decide", id: d!.id, choice: { kind: "faction", value: { tile: pick } } }).state;
        expect(extraOf(done, seat)).toBe(pick);
        expect(done.players[seat].bonusTile).toBe(taken);
        expect(done.board.bonusTiles.some((t) => t.id === pick)).toBe(false);
        expect(done.players[seat].coins).toBeGreaterThanOrEqual(before.coins);
        expect(invariantErrors(done)).toEqual([]);
    });

    it("挑的那片板块上有金币，挑的时候一起拿走", () => {
        const { state, seat } = game();
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: state.board.bonusTiles[0].id }).state;
        const d = takeDecision(passed, seat)!;
        // 给场上第一片板块攒 5 金币
        const pick = passed.board.bonusTiles[0].id;
        const rich = {
            ...passed,
            board: { ...passed.board, bonusTiles: passed.board.bonusTiles.map((t) => (t.id === pick ? { ...t, coins: 5 } : t)) },
        };
        const coins = rich.players[seat].coins;
        const done = applyMove(rich, seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { tile: pick } } }).state;
        expect(done.players[seat].coins).toBe(coins + 5);
        expect(extraOf(done, seat)).toBe(pick);
    });

    it("角色板旁边那片板块的 pass 奖励也结算（大学 = 每座 4 分）", () => {
        const { state, seat } = game();
        const row = Object.keys(state.hexes).filter((id) => state.hexes[id].structure === null).slice(0, 1);
        let s = withPlayer(state, seat, { ext: { ...state.players[seat].ext, naturalist: { tile: "bigBuildingsPass" } } });
        s = withStructure(s, row[0], seat, "university");
        const vp = s.players[seat].vp;
        const passed = applyMove(turnOf(s, seat), seat, { t: "pass", bonusTile: s.board.bonusTiles[0].id }).state;
        expect(passed.players[seat].vp).toBeGreaterThanOrEqual(vp + 4);
    });

    it("第 6 轮 pass：不换片、不再排挑片决策，角色板旁边那片留在手上", () => {
        const { state, seat } = game();
        const extra = extraOf(state, seat)!;
        const last: GameState = { ...turnOf(state, seat), round: 6 };
        const passed = applyMove(last, seat, { t: "pass", bonusTile: null }).state;
        expect(takeDecision(passed, seat)).toBeUndefined();
        expect(passed.board.bonusTiles.some((t) => t.id === extra)).toBe(false);
        expect(extraOf(passed, seat)).toBe(extra);
        expect(invariantErrors(passed)).toEqual([]);
    });
});

describe("博物学家：科学奖励少 2 级", () => {
    /** 找一轮科学奖励给的是资源（不是船 / 航行等级）的 */
    const roundWithGain = (state: GameState): number => {
        for (let i = 0; i < 6; i += 1) {
            const science = ROUND_SCORE_TILES[state.board.roundScores[i]].science;
            if (Object.keys(science.reward).length > 0 && science.ships === undefined && science.sailing === undefined) return i + 1;
        }
        throw new Error("这局没有给资源的科学奖励");
    };

    it("学科正好等于每几级给一份时，少 2 级以后这一份就没了", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const s = withPlayer(state, seat, { science: { ...state.players[seat].science, [science.discipline]: science.per } });
        // 不给派系改数时（givenLevels 0）应有 1 份；博物学家减 2 级以后变成 0 份
        const plain = scienceBonusOf(s, seat, round, 0);
        expect(Object.keys(plain.gain).length).toBeGreaterThan(0);
        const gimped = scienceBonusOf(s, seat, round);
        expect(gimped.gain).toEqual({});
        expect(gimped.spades).toBe(0);
    });

    it("学科等级不够 2 级时按 0 算，不会算成负的", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const s = withPlayer(state, seat, { science: { ...state.players[seat].science, [science.discipline]: 1 } });
        const gimped = scienceBonusOf(s, seat, round);
        expect(gimped.gain).toEqual({});
        expect(gimped.spades).toBe(0);
    });

    it("只有博物学家自己的科学奖励被改，别人的照常", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const other = state.players.find((p) => p.seat !== seat)!;
        const s = {
            ...state,
            players: state.players.map((p) => (p.seat === other.seat || p.seat === seat ? { ...p, science: { ...p.science, [science.discipline]: science.per } } : p)),
        };
        const mine = scienceBonusOf(s, seat, round);
        const theirs = scienceBonusOf(s, other.seat, round);
        expect(mine.gain).toEqual({});
        expect(Object.keys(theirs.gain).length).toBeGreaterThan(0);
    });
});
