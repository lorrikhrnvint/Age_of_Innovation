// 评估函数和看 1 步的 AI 电脑
import { describe, expect, it } from "vitest";
import { applyMove, createGame, getLegalMoves, pickRandomMove, type GameState, type Move } from "@aoi/engine/aoi";
import {
    OFFICIAL_ENHANCED, avoidEarlyPass, cityProgress, evaluate, incomesLeft, onePlyV1, optionsOf, phaseWeights, playGame,
    randomPlayer, roundSpecialSources, scoreMoves, streamFor, valueOf, DEFAULT_CONFIG, type Scored,
} from "../src/index.ts";

const options = optionsOf({ ...DEFAULT_CONFIG, a: "onePly", b: "random", players: 2 });

/** 随机走到第 round 轮的行动阶段（开局走完、轮到某人做主行动） */
function stateAt(round: number, seed = 1): GameState {
    let state = createGame(options, `eval-${seed}`);
    const random = streamFor(seed, "eval");
    while (state.phase !== "ended" && !(state.round >= round && state.phase === "actions" && state.pending.length === 0)) {
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), random)).state;
    }
    return state;
}

describe("权重", () => {
    it("第 1、2 轮前期，第 3、4 轮中期，第 5、6 轮后期；开局算前期", () => {
        expect(phaseWeights(OFFICIAL_ENHANCED, 0)).toBe(OFFICIAL_ENHANCED.early);
        expect(phaseWeights(OFFICIAL_ENHANCED, 2)).toBe(OFFICIAL_ENHANCED.early);
        expect(phaseWeights(OFFICIAL_ENHANCED, 3)).toBe(OFFICIAL_ENHANCED.mid);
        expect(phaseWeights(OFFICIAL_ENHANCED, 6)).toBe(OFFICIAL_ENHANCED.late);
    });

    it("一份资源折成分：书不分颜色", () => {
        const v = OFFICIAL_ENHANCED.mid.values;
        expect(valueOf({ coins: 2, tools: 1, books: { law: 1, gray: 1 } }, v)).toBeCloseTo(2 * v.coins + v.tools + 2 * v.books, 10);
        expect(valueOf({}, v)).toBe(0);
    });
});

describe("评估函数", () => {
    it("开局刚走完：三段都算得出来，总分是有限的数", () => {
        const state = stateAt(1);
        const e = evaluate(state, 0, OFFICIAL_ENHANCED);
        expect(Number.isFinite(e.total)).toBe(true);
        expect(e.now).toBeGreaterThan(0);
        expect(e.longTerm.income).toBeGreaterThan(0);
        expect(e.potential.buildings).toBeGreaterThan(0);
    });

    it("还有几次收入：第 1 轮里还有 5 次，第 4 轮里还有 2 次", () => {
        expect(incomesLeft(stateAt(1))).toBe(5);
        expect(incomesLeft(stateAt(4))).toBe(2);
    });

    it("打完了：只看终局分（减去别人的那一份）", () => {
        let state = createGame(options, "eval-end");
        const random = streamFor(3, "end");
        while (state.phase !== "ended") {
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), random)).state;
        }
        const e = evaluate(state, 0, OFFICIAL_ENHANCED);
        const [mine, theirs] = [state.finalScores![0].total, state.finalScores![1].total];
        expect(e.now).toBe(mine);
        expect(e.total).toBeCloseTo(mine - theirs * OFFICIAL_ENHANCED.late.relative, 10);
        expect(e.longTerm.income).toBe(0);
    });

    it("离下一座城市的进度在 0～1 之间", () => {
        for (const round of [1, 3, 5]) {
            const x = cityProgress(stateAt(round), 0);
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(1);
        }
    });

    it("每轮能用一次的特殊行动：写法和 specialsUsed 一样", () => {
        const state = stateAt(5, 2);
        for (const s of roundSpecialSources(state, 0)) expect(s).toMatch(/^(faction|palace:\d+|competency:\w+|innovation:\w+)$/);
    });
});

describe("看 1 步的 AI 电脑", () => {
    it("挑的指令在引擎给的里面；有别的可选时不挑转换、爆能", () => {
        const state = stateAt(2);
        const seat = state.turn!.seat;
        const moves = getLegalMoves(state, seat);
        const move = onePlyV1.pick(state, seat, moves, streamFor(1, "pick"));
        expect(moves).toContain(move);
        expect(["convert", "sacrificePower", "unlock"]).not.toContain(move.t);
        expect(scoreMoves(state, seat, moves, OFFICIAL_ENHANCED).every((s) => s.move.t !== "convert")).toBe(true);
    });

    it("不轻易 pass：还有让局面变好的主行动就不 pass", () => {
        const state = stateAt(2);
        const seat = state.turn!.seat;
        const now = evaluate(state, seat, OFFICIAL_ENHANCED).total;
        const pass: Move = { t: "pass", bonusTile: null };
        const build = { t: "upgrade", hex: "A1", to: "guild" } as Move;
        const r = streamFor(1, "x");
        const better: Scored[] = [{ move: pass, value: now + 5 }, { move: build, value: now + 1 }];
        expect(avoidEarlyPass(state, seat, better, pass, OFFICIAL_ENHANCED, r)).toBe(build);
        const worse: Scored[] = [{ move: pass, value: now + 5 }, { move: build, value: now - 1 }];
        expect(avoidEarlyPass(state, seat, worse, pass, OFFICIAL_ENHANCED, r)).toBe(pass);
    });

    it("和随机电脑打一局：打得完，不出错", () => {
        const r = playGame({ options, seed: 7, lineup: [onePlyV1, randomPlayer] });
        expect(r.error).toBeUndefined();
        expect(r.scores).toHaveLength(2);
    });
});
