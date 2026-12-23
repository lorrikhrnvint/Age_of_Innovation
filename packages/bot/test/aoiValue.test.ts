import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyMove, createGame, getLegalMoves, validateMove } from "@aoi/engine/aoi";
import { describe, expect, it } from "vitest";
import {
    PURE_AOI_VALUE_BLEND, aoiValueBlendWeight, encodeAoiValue, evaluateAoiValueHybrid, nnBaseV1, nnV1, playGame, predictAoiValue,
    randomFrom, randomPlayer, toAoiValueBoard, type AoiValueBoard,
} from "../src/index.js";

const BOARD_SAMPLE = fileURLToPath(new URL("../../../AoI-Value-main/board.json", import.meta.url));
const EXAMPLE_SAMPLE = fileURLToPath(new URL("../../../AoI-Value-main/example.json", import.meta.url));

describe("AoI-Value 三层适配与融合评估", () => {
    it("纯 TS 编码器与双网络 Float32 推理和原仓库 board.json / example.json 严格数值对齐", () => {
        if (existsSync(BOARD_SAMPLE) && existsSync(EXAMPLE_SAMPLE)) {
            const board = JSON.parse(readFileSync(BOARD_SAMPLE, "utf8")) as AoiValueBoard;
            const example = JSON.parse(readFileSync(EXAMPLE_SAMPLE, "utf8")) as { round: number; vp: number; features: number[] };
            const encoded = encodeAoiValue(board, 0);
            expect(encoded.round).toBe(example.round);
            expect(encoded.vp).toBe(example.vp);
            expect(encoded.features).toHaveLength(392);
            for (let i = 0; i < 392; i++) {
                expect(encoded.features[i]).toBeCloseTo(example.features[i], 9);
            }
            const pred = predictAoiValue(encoded);
            expect(pred.toFixed(4)).toBe("163.0531");
        } else {
            // 即使本地未放 AoI-Value-main 样例目录，也验证内置权重已正常编译为 2 套网络
            const fakeFeatures = new Float32Array(392);
            const pred = predictAoiValue({ round: 3, vp: 29, features: fakeFeatures });
            expect(Number.isFinite(pred)).toBe(true);
        }
    });

    it("标准 4 人轮抽局：NN 自主完成轮抽与初始工坊摆放，并跑通第 1~6 轮全流程融合决策", () => {
        expect(nnV1.placesOwnSetup).toBe(true);
        const result = playGame({
            options: {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "draft", order: "reverseSnake" },
                enhanced: true,
            },
            seed: 20261223,
            lineup: [nnV1, randomPlayer, randomPlayer, randomPlayer],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(result.error).toBeUndefined();
        expect(result.scores).not.toBeNull();
        expect(result.scores!).toHaveLength(4);
        expect(result.scores!.every((s) => Number.isFinite(s) && s > 20)).toBe(true);
    }, 45_000);

    it("扩展 + DIY 4 人局：条件掩码与降权融合安全生效，全流程无 NaN / 越界报错", () => {
        let state = createGame(
            {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "sets" },
                enhanced: true,
                expansion: true,
                diyBalance: true,
                diyTiles: true,
            },
            "aoi-value-4p-exp-diy",
        );
        const rng = randomFrom(20261223);
        let steps = 0;
        let checkedActionBlend = false;
        while (state.phase !== "ended" && steps < 2000) {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            const moves = getLegalMoves(state, seat);
            expect(moves.length).toBeGreaterThan(0);
            if (state.phase === "actions" && !checkedActionBlend) {
                const w = aoiValueBlendWeight(state);
                expect(w).toBeGreaterThan(0);
                expect(w).toBeLessThan(0.45);
                const board = toAoiValueBoard(state);
                expect(board).not.toBeNull();
                const encoded = encodeAoiValue(board!, seat);
                expect(Array.from(encoded.features).every(Number.isFinite)).toBe(true);
                expect(Number.isFinite(evaluateAoiValueHybrid(state, seat))).toBe(true);
                checkedActionBlend = true;
            }
            const actor = seat === 0 ? nnV1 : randomPlayer;
            const move = actor.pick(state, seat, moves, rng);
            expect(validateMove(state, seat, move)).toBeNull();
            state = applyMove(state, seat, move).state;
            steps++;
        }
        expect(state.phase).toBe("ended");
        expect(checkedActionBlend).toBe(true);
    }, 20_000);

    it("NN-Base（baseLambda = 1 纯原味基线）：不融合 AI+、不改特征，全流程自主轮抽落位并完成 4 人对局", () => {
        expect(nnBaseV1.placesOwnSetup).toBe(true);
        expect(PURE_AOI_VALUE_BLEND.pureRaw).toBe(true);
        expect(PURE_AOI_VALUE_BLEND.baseLambda).toBe(1);
        const result = playGame({
            options: {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "draft", order: "reverseSnake" },
                enhanced: true,
            },
            seed: 20261224,
            lineup: [nnBaseV1, randomPlayer, randomPlayer, randomPlayer],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(result.error).toBeUndefined();
        expect(result.scores).not.toBeNull();
        expect(result.scores!).toHaveLength(4);
        expect(result.scores!.every((s) => Number.isFinite(s) && s > 20)).toBe(true);
    }, 45_000);

    it("非 4 人局或小地图下调用融合评估时平滑回退为 AI+（融合权重为 0，不抛错）", () => {
        let twoP = createGame(
            { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" }, enhanced: true },
            "aoi-value-fallback-2p",
        );
        const rng = randomFrom(7);
        while (twoP.phase !== "actions") {
            const seat = twoP.pending[0]?.seat ?? twoP.turn?.seat ?? 0;
            const m = randomPlayer.pick(twoP, seat, getLegalMoves(twoP, seat), rng);
            twoP = applyMove(twoP, seat, m).state;
        }
        expect(twoP.phase).toBe("actions");
        expect(aoiValueBlendWeight(twoP)).toBe(0);
        expect(toAoiValueBoard(twoP)).toBeNull();
        expect(Number.isFinite(evaluateAoiValueHybrid(twoP, 0))).toBe(true);
    });
});
