// 看完整个回合的 AI 电脑（M9-6）：走完回合、缺什么补什么、最后一轮把剩余资源换成分
import { describe, expect, it } from "vitest";
import {
    applyMove, createGame, getLegalMoves, LAST_ROUND, pickRandomMove, validateMove,
    type GameState, type Move, type PlayerState,
} from "@aoi/engine/aoi";
import {
    DEFAULT_CONFIG, OFFICIAL_ENHANCED, checkPlan, conversionsFor, convertPlans, finishTurn, lastRoundCleanup, myMove,
    nearMoves, optionsOf, playGame, randomPlayer, scoreTurn, streamFor, turnAheadV1, type Player,
} from "../src/index.ts";

const options = optionsOf({ ...DEFAULT_CONFIG, a: "turnAhead", b: "random", players: 2 });

/** 随机走到第 round 轮、轮到某人做主行动 */
function stateAt(round: number, seed = 1): GameState {
    let state = createGame(options, `turn-${seed}`);
    const random = streamFor(seed, "turn");
    while (state.phase !== "ended" && !(state.round >= round && state.phase === "actions" && state.pending.length === 0)) {
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), random)).state;
    }
    return state;
}

/** 改一下某位玩家的资源 */
function withPlayer(state: GameState, seat: number, patch: Partial<PlayerState>): GameState {
    return { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)) };
}

const base = stateAt(2);
const seat = base.turn!.seat;
const p0 = base.players[seat];
const noBooks = { banking: 0, law: 0, engineering: 0, medicine: 0 } as PlayerState["books"];
const poor = (patch: Partial<PlayerState>): PlayerState => ({ ...p0, coins: 0, tools: 0, scholars: 0, books: noBooks, power: [0, 0, 0], ...patch });

describe("配转换：能量最便宜，先用能量", () => {
    it("差 3 金币，碗 III 有 5 能量：1 能量换 1 金币，换 3 次", () => {
        expect(conversionsFor(poor({ power: [0, 0, 5] }), { coins: 3, tools: 0, scholars: 0, power: 0 }))
            .toEqual([{ t: "convert", conversion: "power1ToCoin", times: 3 }]);
    });
    it("差 2 工具，碗 III 只有 2 能量、碗 II 有 10：先爆 4 次，再 3 能量换 1 工具换 2 次", () => {
        expect(conversionsFor(poor({ power: [0, 10, 2] }), { coins: 0, tools: 2, scholars: 0, power: 0 })).toEqual([
            { t: "sacrificePower", times: 4 },
            { t: "convert", conversion: "power3ToTool", times: 2 },
        ]);
    });
    it("行动自己也要付能量：一起算", () => {
        expect(conversionsFor(poor({ power: [0, 0, 7] }), { coins: 3, tools: 0, scholars: 0, power: 4 }))
            .toEqual([{ t: "convert", conversion: "power1ToCoin", times: 3 }]);
        expect(conversionsFor(poor({ power: [0, 0, 6] }), { coins: 3, tools: 0, scholars: 0, power: 4 })).toBeNull();
    });
    it("能量不够：工具用多出来的学者换，金币用多出来的工具、书换（哪种书多先用哪种）", () => {
        expect(conversionsFor(
            poor({ scholars: 2, books: { ...noBooks, law: 1, medicine: 2 } }),
            { coins: 3, tools: 1, scholars: 1, power: 0 },
        )).toEqual([
            { t: "convert", conversion: "scholarToTool", times: 1 },
            { t: "convert", conversion: "bookToCoin", times: 2, color: "medicine" },
            { t: "convert", conversion: "bookToCoin", times: 1, color: "law" },
        ]);
    });
    it("学者只能用 5 能量换；能量不够、供应区没学者：配不出来", () => {
        expect(conversionsFor(poor({ power: [0, 0, 5] }), { coins: 0, tools: 0, scholars: 1, power: 0 }))
            .toEqual([{ t: "convert", conversion: "power5ToScholar", times: 1 }]);
        expect(conversionsFor(poor({ power: [0, 0, 4] }), { coins: 0, tools: 0, scholars: 1, power: 0 })).toBeNull();
        expect(conversionsFor(poor({ power: [0, 0, 5], scholarsInSupply: 0 }), { coins: 0, tools: 0, scholars: 1, power: 0 })).toBeNull();
    });
    it("不缺：什么都不换", () => {
        expect(conversionsFor(poor({ coins: 5 }), { coins: 3, tools: 0, scholars: 0, power: 0 })).toEqual([]);
    });
});

describe("差一点的主行动", () => {
    it("手上没金币没工具：建造、升级都做不了，但在\"差一点\"里；配上转换以后引擎认", () => {
        const broke = withPlayer(base, seat, { coins: 0, tools: 0, scholars: 0, power: [0, 4, 12] });
        const legal = getLegalMoves(broke, seat);
        expect(legal.some((m) => m.t === "upgrade")).toBe(false);
        const near = nearMoves(broke, seat, legal);
        expect(near.some((m) => m.t === "upgrade")).toBe(true);
        const plans = convertPlans(broke, seat, legal);
        expect(plans.length).toBeGreaterThan(0);
        for (const { plan, ready } of plans) {
            expect(plan.steps.length).toBeGreaterThan(0);
            expect(plan.steps.every((s) => s.t === "convert" || s.t === "sacrificePower")).toBe(true);
            expect(validateMove(ready, seat, plan.action)).toBeNull();
        }
    });
    it("引擎不认的计划丢掉", () => {
        const broke = withPlayer(base, seat, { coins: 0, tools: 0, power: [0, 0, 0] });
        const upgrade = nearMoves(broke, seat, getLegalMoves(broke, seat)).find((m) => m.t === "upgrade")!;
        expect(checkPlan(broke, seat, { steps: [{ t: "convert", conversion: "power1ToCoin", times: 5 }], action: upgrade })).toBeNull();
    });
});

describe("走完回合", () => {
    it("每个候选走完以后：不是自己的回合了（或者在等别人的决定）", () => {
        const state = stateAt(3, 2);
        const s = state.turn!.seat;
        for (const move of getLegalMoves(state, s).filter((m) => m.t !== "convert" && m.t !== "sacrificePower").slice(0, 40)) {
            const next = applyMove(state, s, move).state;
            const end = finishTurn(next, s, move, OFFICIAL_ENHANCED);
            const stillMine = end.phase === "actions" && end.pending.length === 0 && end.turn?.seat === s && end.turn.mainActionDone;
            expect(stillMine && myMove(end, s)).toBe(false);
        }
    });
    it("每个候选都打出分；pass、结束回合本身也是候选", () => {
        const scored = scoreTurn(base, seat, getLegalMoves(base, seat), OFFICIAL_ENHANCED);
        expect(scored.length).toBeGreaterThan(0);
        expect(scored.every((s) => Number.isFinite(s.value))).toBe(true);
        expect(scored.some((s) => s.action.t === "pass")).toBe(true);
    });
});

describe("最后一轮 pass 之前", () => {
    it("碗 II 还有能量：先爆能（碗 III 的能量终局算资源）", () => {
        let state = stateAt(LAST_ROUND, 3);
        const s = state.turn!.seat;
        state = withPlayer(state, s, { power: [0, 6, 0] });
        expect(lastRoundCleanup(state, s, getLegalMoves(state, s), OFFICIAL_ENHANCED)).toEqual({ t: "sacrificePower", times: 1 });
    });
    it("不是最后一轮：不做", () => {
        const state = withPlayer(base, seat, { power: [0, 6, 0] });
        expect(lastRoundCleanup(state, seat, getLegalMoves(state, seat), OFFICIAL_ENHANCED)).toBeNull();
    });
});

describe("和随机电脑打完整局", () => {
    it("走的每一步引擎都认，会用转换，分比随机电脑高", () => {
        const used: Move["t"][] = [];
        const spy: Player = {
            ...turnAheadV1,
            pick(state, s, moves, random) {
                const m = turnAheadV1.pick(state, s, moves, random);
                used.push(m.t);
                return m;
            },
        };
        let total = 0;
        for (const seed of [1, 2]) {
            const result = playGame({ options, seed, lineup: [spy, randomPlayer] });
            expect(result.error).toBeUndefined();
            total += result.scores![0] - result.scores![1];
        }
        expect(used.filter((t) => t === "convert" || t === "sacrificePower").length).toBeGreaterThan(0);
        expect(total).toBeGreaterThan(0);
    }, 30_000);
});
