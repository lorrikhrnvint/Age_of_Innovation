// 电脑遇到「拆城与重建」扩展（27~35）时：这 9 块板块的编号不被当成官方基础 18 块、
// 两个新决策（放时间旅行标记、领一张城市板块）能列出候选也能编码，不会卡住
import { beforeAll, describe, it, expect } from "vitest";
import { registerCommunity } from "@aoi/community";
import {
    applyMove, applySpecialAction, createGame, getLegalMoves, pickRandomMove, validateMove,
    type GameState, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { canEncodeAoiValue, toAoiValueBoard } from "../src/aoiValue/adapter.ts";
import { extractCommonFeatures, isOfficialUnmodifiedInnovation } from "../src/features/commonFeatures.ts";
import { streamFor } from "../src/index.ts";

beforeAll(() => {
    registerCommunity();
});

const options: SetupOptions = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, rebuild: true };

/** 开了拆城扩的一局，随便走到行动阶段（第 1 轮，轮到某个人身上） */
function game(seed = 21): GameState {
    let state = createGame(options, `bot-rebuild-${seed}`);
    const random = streamFor(seed, "rebuild");
    let guard = 0;
    while (guard++ < 600 && !(state.phase === "actions" && state.turn !== null)) {
        const seat: Seat = state.pending[0]?.seat ?? state.turn!.seat;
        state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), random)).state;
    }
    return state;
}

describe("拆城与重建：电脑认识这 9 块板块", () => {
    it("9 块都不算官方基础板块（编码时按 unknown 位，不进 18 块那一列）", () => {
        for (const id of ["outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
            "tradeCooperation", "threeLine", "cityBuild", "timeTravel"] as const) {
            expect(isOfficialUnmodifiedInnovation(id, options)).toBe(false);
        }
        expect(isOfficialUnmodifiedInnovation("census", options)).toBe(true);
    });

    it("拿到这些板块的局照样能编码成 AoI-Value 局面", () => {
        const s = game();
        const withInnovations: GameState = {
            ...s,
            players: s.players.map((p) => (p.seat === 0 ? { ...p, innovations: ["timeTravel", "cityBuild", "census"] } : p)),
        };
        expect(canEncodeAoiValue(withInnovations)).toBe(true);
        expect(toAoiValueBoard(withInnovations)).not.toBeNull();
        expect(() => extractCommonFeatures(withInnovations, 0 as Seat)).not.toThrow();
    });
});

describe("拆城与重建：两个新决策电脑能走", () => {
    it("时间旅行标记：能列出所有能放的格子，每条都合法", () => {
        const s = game();
        const seat = s.turn!.seat;
        const withDecision = applySpecialAction(s, seat, "innovation:timeTravel").state;
        const moves = getLegalMoves(withDecision, seat);
        expect(moves.length).toBeGreaterThan(0);
        for (const m of moves) expect(validateMove(withDecision, seat, m)).toBeNull();
    });

    it("领城市板块：有几张片就有几条，都合法", () => {
        const s = game();
        const seat = s.turn!.seat;
        const withTiles: GameState = {
            ...s,
            players: s.players.map((p) => (p.seat === seat ? { ...p, cityTiles: ["coins", "books"] } : p)),
        };
        const withDecision: GameState = { ...withTiles, pending: [{ id: "test-city", seat, kind: "cityTileCopy", options: ["coins", "books"] }] };
        const moves = getLegalMoves(withDecision, seat);
        expect(moves).toHaveLength(2);
        for (const m of moves) expect(validateMove(withDecision, seat, m)).toBeNull();
    });
});
