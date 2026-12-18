// 三项新特征（M9-7 第二次调权重前加的）：这一轮还剩的回合计分、最大一片的座数、接下来建工坊要花的改造
import { describe, expect, it } from "vitest";
import {
    applyMove, createGame, getLegalMoves, largestArea, pickRandomMove, toolsPerSpade,
    type GameState, type PlayerState, type RoundScoreId,
} from "@aoi/engine/aoi";
import {
    DEFAULT_CONFIG, EXPAND_K, MISSING_SPADES, OFFICIAL_ENHANCED, OFFICIAL_ENHANCED_TUNED, areaSize, chances, evaluate,
    expansionCost, optionsOf, roundNotStarted, streamFor, thisRoundVp,
} from "../src/index.ts";

const options = optionsOf({ ...DEFAULT_CONFIG, a: "turnAhead", b: "random", players: 2 });

/** 随机走到第 round 轮、轮到某人做主行动；skip 是这一轮里再随机走几个回合 */
function stateAt(round: number, seed = 1, skip = 0): GameState {
    let state = createGame(options, `expand-${seed}`);
    const random = streamFor(seed, "expand");
    let ends = 0;
    while (state.phase !== "ended") {
        const ready = state.round >= round && state.phase === "actions" && state.pending.length === 0;
        if (ready && ends >= skip) break;
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const move = pickRandomMove(state, getLegalMoves(state, seat), random);
        if (state.round >= round && move.t === "endTurn") ends++;
        state = applyMove(state, seat, move).state;
    }
    return state;
}

function withPlayer(state: GameState, seat: number, patch: Partial<PlayerState>): GameState {
    return { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)) };
}

const ROUNDS: RoundScoreId[] = ["workshopLaw", "guildLaw", "schoolBanking", "bigMedicine", "trackEngineering", "levelMedicine"];

describe("这一轮还剩的回合计分", () => {
    it("还没 pass：这一轮计分板块奖励的行动还能做几次 × 每次的分；pass 了是 0", () => {
        const state = { ...stateAt(2, 1, 1), board: { ...stateAt(2, 1, 1).board, roundScores: ROUNDS } };
        const seat = state.turn!.seat;
        expect(roundNotStarted(state)).toBe(false);
        expect(thisRoundVp(state, seat)).toBe(3 * chances(state, seat, "guild"));
        expect(thisRoundVp(withPlayer(state, seat, { passed: true }), seat)).toBe(0);
    });

    it("一轮刚开始：这一轮算在\"以后几轮\"里，这里是 0（不算两遍）", () => {
        const state = stateAt(3, 2);
        expect(roundNotStarted(state)).toBe(true);
        expect(thisRoundVp(state, state.turn!.seat)).toBe(0);
    });
});

describe("最大一片", () => {
    it("和引擎终局区域计分用的一样", () => {
        const state = stateAt(3, 3, 2);
        for (const p of state.players) expect(areaSize(state, p.seat)).toBe(largestArea(state, p.seat));
    });
});

describe("接下来建工坊要花的改造", () => {
    const state = stateAt(2, 4, 1);
    const seat = state.turn!.seat;
    const p = state.players[seat];

    it("推改造轨（每铲的工具变少）：只会更少", () => {
        const up = withPlayer(state, seat, { terraforming: p.terraforming + 1 });
        if (toolsPerSpade(up.players[seat]) < toolsPerSpade(p)) expect(expansionCost(up, seat)).toBeLessThanOrEqual(expansionCost(state, seat));
        expect(expansionCost(up, seat) / toolsPerSpade(up.players[seat])).toBe(expansionCost(state, seat) / toolsPerSpade(p));
    });

    it("推航行轨（够得着的格子变多）：只会更少或一样", () => {
        const up = withPlayer(state, seat, { sailing: p.sailing + 1 });
        expect(expansionCost(up, seat)).toBeLessThanOrEqual(expansionCost(state, seat));
    });

    it("规划板上没有工坊了：0；够得着的空格不够，缺的按 MISSING_SPADES 铲算", () => {
        expect(expansionCost(withPlayer(state, seat, { buildingsLeft: { ...p.buildingsLeft, workshop: 0 } }), seat)).toBe(0);
        // 把这个人的建筑都拿掉：一格都够不着，每座都按 MISSING_SPADES 算
        const hexes = Object.fromEntries(Object.entries(state.hexes).map(([id, h]) => [id, h.structure?.owner === seat ? { ...h, structure: null } : h]));
        const bare: GameState = { ...state, hexes };
        expect(expansionCost(bare, seat)).toBe(Math.min(EXPAND_K, p.buildingsLeft.workshop) * MISSING_SPADES * toolsPerSpade(p));
    });
});

describe("权重", () => {
    it("AI、AI+ 的权重里这三项是 0：评估和加这三项之前一样", () => {
        const state = stateAt(3, 5, 1);
        const seat = state.turn!.seat;
        for (const w of [OFFICIAL_ENHANCED, OFFICIAL_ENHANCED_TUNED]) {
            const e = evaluate(state, seat, w);
            expect([e.potential.thisRound, e.potential.area, e.potential.expansion]).toEqual([0, 0, 0]);
        }
    });
});
