import { describe, it, expect } from "vitest";
import {
    FINAL_ROUND_SCORE_CONFLICTS, FINAL_ROUND_SCORES, FINAL_ROUND_SCORE_IDS, LAST_ROUND, MAPS, ROUND_SCORE_TILES,
    actionPoints, createGame, isBorder, parseMap, pickFinalRoundScore, scoreActions,
    type FinalRoundScoreId, type GameEvent, type GameState, type RoundScoreId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf } from "./fixtures.ts";

const geo = parseMap(MAPS["aoi-base"]);
const game = readyGame();
const plains = seatOf(game, "plains");

/** 改成第 round 轮，这一轮的回合计分板块是 tile，终局回合计分板块是 final */
function inRound(state: GameState, round: number, tile: RoundScoreId, final: FinalRoundScoreId): GameState {
    const roundScores = [...state.board.roundScores];
    roundScores[round - 1] = tile;
    return { ...state, round, board: { ...state.board, roundScores, finalRoundScore: final } };
}

describe("终局回合计分板块", () => {
    it("4 + 1 块：原来的四块，加船扩规则书的贸易标记 2 分（bigBuilding 仅留给 76~83 版老存档重放）", () => {
        expect(FINAL_ROUND_SCORE_IDS).toHaveLength(5);
        expect(FINAL_ROUND_SCORE_IDS).not.toContain("bigBuilding");
        expect(FINAL_ROUND_SCORES.guild).toEqual({ id: "guild", action: "guild", vp: 3 });
        expect(FINAL_ROUND_SCORES.borderWorkshop).toEqual({ id: "borderWorkshop", action: "borderWorkshop", vp: 3 });
        expect(FINAL_ROUND_SCORES.school).toEqual({ id: "school", action: "school", vp: 4 });
        expect(FINAL_ROUND_SCORES.workshop).toEqual({ id: "workshop", action: "workshop", vp: 2 });
        expect(FINAL_ROUND_SCORES.tradeMark).toEqual({ id: "tradeMark", action: "tradeMark", vp: 2 });
        expect(FINAL_ROUND_SCORES.bigBuilding).toEqual({ id: "bigBuilding", action: "bigBuilding", vp: 5 });
    });
    it("第 6 轮是工坊板块：两块工坊的都跳过", () => {
        expect(pickFinalRoundScore(["workshop", "borderWorkshop", "guild", "school"], "workshopLaw")).toBe("guild");
    });
    it("第 6 轮是行会板块：跳过行会", () => {
        expect(pickFinalRoundScore(["guild", "school", "workshop", "borderWorkshop"], "guildMedicine")).toBe("school");
    });
    it("第 6 轮是殖民板块：贸易标记那块也得跳过", () => {
        expect(pickFinalRoundScore(["tradeMark", "bigBuilding"], "coloniseMedicine")).toBe("bigBuilding");
    });
    it("开 200 局：终局板块从来不会和第 6 轮的左半边算到同一种行动", () => {
        for (let i = 0; i < 200; i++) {
            const s = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, `final-${i}`);
            const round6 = ROUND_SCORE_TILES[s.board.roundScores[LAST_ROUND - 1]].action;
            const final = s.board.finalRoundScore;
            expect(FINAL_ROUND_SCORE_CONFLICTS[final]).not.toContain(round6);
        }
    });
});

describe("版图边缘", () => {
    it("最外圈的格子是边缘，里面的不是", () => {
        expect(isBorder(geo, "E1")).toBe(true);
        expect(isBorder(geo, "A5")).toBe(true);
        expect(isBorder(geo, "I8")).toBe(true);
        expect(isBorder(geo, "C6")).toBe(false);
    });
    it("在边缘建工坊：同时算工坊和边缘工坊", () => {
        expect(scoreActions(geo, { type: "built", seat: 0, hex: "E1", structure: "workshop" }))
            .toEqual({ workshop: 1, borderWorkshop: 1 });
        expect(scoreActions(geo, { type: "built", seat: 0, hex: "C6", structure: "workshop" })).toEqual({ workshop: 1 });
    });
});

describe("第 6 轮的行动得分", () => {
    const built = (hex: string): GameEvent => ({ type: "built", seat: plains, hex, structure: "workshop" });

    it("第 6 轮：回合计分板块和终局板块都算", () => {
        const s = inRound(game, LAST_ROUND, "trackEngineering", "borderWorkshop");
        const { state, events } = actionPoints(s, [built("E1"), { type: "track", seat: plains, track: "sailing", from: 0, to: 1 }]);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 3 + 3);
        expect(events).toEqual([
            { type: "resources", seat: plains, delta: { vp: 3 }, reason: "finalRoundScore" },
            { type: "resources", seat: plains, delta: { vp: 3 }, reason: "roundScore" },
        ]);
    });
    it("第 6 轮：不在边缘的工坊不算边缘工坊", () => {
        const s = inRound(game, LAST_ROUND, "trackEngineering", "borderWorkshop");
        const { events } = actionPoints(s, [built("C6")]);
        expect(events).toEqual([]);
    });
    it("第 5 轮：终局板块还不算", () => {
        const s = inRound(game, 5, "trackEngineering", "workshop");
        const { events } = actionPoints(s, [built("C6")]);
        expect(events).toEqual([]);
    });
    it("船扩那两块：贸易标记 2 分、建大建筑 5 分（宫殿 / 大学 / 船厂都算）", () => {
        const trade: GameEvent = { type: "shipTraded", seat: plains, hex: "C6" };
        const s1 = inRound(game, LAST_ROUND, "trackEngineering", "tradeMark");
        const one = actionPoints(s1, [trade]);
        expect(one.state.players[plains].vp).toBe(s1.players[plains].vp + 2);
        expect(one.events).toEqual([{ type: "resources", seat: plains, delta: { vp: 2 }, reason: "finalRoundScore" }]);
        // 殖民那条不算"放置贸易标记"
        expect(actionPoints(s1, [{ type: "shipReturned", seat: plains, ship: 0, forBuild: true }]).events).toEqual([]);

        const s2 = inRound(game, LAST_ROUND, "trackEngineering", "bigBuilding");
        for (const e of [
            { type: "built", seat: plains, hex: "C6", structure: "palace" },
            { type: "built", seat: plains, hex: "C6", structure: "university" },
            { type: "built", seat: plains, hex: "C6", structure: "shipyard" },
            { type: "upgraded", seat: plains, hex: "C6", from: "guild", to: "shipyard" },
        ] as GameEvent[]) {
            expect(actionPoints(s2, [e]).events).toEqual([
                { type: "resources", seat: plains, delta: { vp: 5 }, reason: "finalRoundScore" },
            ]);
        }
        // 建工坊不算大建筑
        expect(actionPoints(s2, [built("C6")]).events).toEqual([]);
    });
});