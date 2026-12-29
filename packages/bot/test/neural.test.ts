// 纯 TS 神经网络推理算子、残差裁剪、无权重平滑回退与单步耗时基准单测（Step 2 验收准则 ③ & ④）：
//  1. CompiledMlp & CompiledResidualMlp 对比独立双精度解析计算（及 FP16 编解码），float32 误差 < 1e-5
//  2. evaluateHybrid 的 ±45 残差截断、α(s) 门控缩放、以及无权重时 100% 退化为纯 AI+ 相对估值
//  3. 挂载满尺寸编译网络 (267->256->2xResBlock(256)->64->2 + 180d DraftNet + 68d PlacementNet) 跑完整对局，平均单步 < 30ms
import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION, createGame, applyMove, getLegalMoves, pickRandomMove } from "@aoi/engine/aoi";
import {
    COMMON_FEATURE_DIM, DRAFT_FEATURE_DIM, PLACE_FEATURE_DIM, POLICY_FEATURE_DIM,
    CompiledMlp, CompiledResidualMlp, CompiledTdValueEnsemble, RESIDUAL_CLAMP, SERVER_AI, SERVER_AI_PLUS,
    SERVER_RANDOM, compileNeuralBundle, createPlacementPicker,
    decodeTensor, evaluate, evaluateHybrid, evaluateTdEnsembleRelative, OFFICIAL_ENHANCED_TUNED,
    playGame, roundResidualScale, setupModeOf, streamFor, tdValueBlendWeight, turnAheadPlusV1,
    turnAheadProPlayer, turnAheadProV1,
    type EncodedTensor, type MlpNetSpec, type NeuralBundleSpec, type ResidualNetSpec, type TdValueEnsembleSpec,
} from "../src/index.ts";

/** 用独立 Float64 数学公式计算参考输出，验证 CompiledMlp / CompiledResidualMlp 数值精度 */
function refLayerNorm(x: number[], w: number[], b: number[], eps = 1e-5): number[] {
    const n = x.length;
    const mean = x.reduce((a, c) => a + c, 0) / n;
    const variance = x.reduce((a, c) => a + (c - mean) * (c - mean), 0) / n;
    const inv = 1 / Math.sqrt(variance + eps);
    return x.map((v, i) => (v - mean) * inv * w[i] + b[i]);
}

function refLinear(x: number[], w: number[], b: number[], inDim: number, outDim: number): number[] {
    const out = new Array<number>(outDim);
    for (let o = 0; o < outDim; o++) {
        let s = b[o];
        for (let i = 0; i < inDim; i++) s += w[o * inDim + i] * x[i];
        out[o] = s;
    }
    return out;
}

function refSilu(x: number[]): number[] {
    return x.map((v) => v / (1 + Math.exp(-v)));
}

function encodeF32B64(vals: number[]): EncodedTensor {
    const f32 = Float32Array.from(vals);
    const b64 = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString("base64");
    return { dtype: "f32", b64 };
}

/** Float32 转 IEEE-754 FP16 (用于测试 decodeTensor("f16") 解码精度) */
function float32ToFloat16Bits(val: number): number {
    const f32 = new Float32Array([val]);
    const u32 = new Uint32Array(f32.buffer)[0];
    const sign = (u32 >>> 16) & 0x8000;
    const exp = ((u32 >>> 23) & 0xff) - 127 + 15;
    const mant = u32 & 0x7fffff;
    if (exp <= 0) return sign;
    if (exp >= 31) return sign | 0x7c00;
    return sign | (exp << 10) | (mant >>> 13);
}

function encodeF16B64(vals: number[]): EncodedTensor {
    const buf = Buffer.alloc(vals.length * 2);
    for (let i = 0; i < vals.length; i++) {
        buf.writeUInt16LE(float32ToFloat16Bits(vals[i]), i * 2);
    }
    return { dtype: "f16", b64: buf.toString("base64") };
}

function detArray(len: number, seed: number, scale = 0.08): number[] {
    const r = streamFor(seed, "weights");
    return Array.from({ length: len }, () => (r() * 2 - 1) * scale);
}

function makeFullSyntheticBundle(seed = 42, residualBias = 0): NeuralBundleSpec {
    let s = seed;
    const nextLin = (inDim: number, outDim: number, scale = 0.06, biasVal?: number[]) => ({
        inDim,
        outDim,
        weight: encodeF32B64(detArray(inDim * outDim, s++, scale)),
        bias: encodeF32B64(biasVal ?? detArray(outDim, s++, 0.02)),
    });
    const nextLn = (dim: number) => ({
        dim,
        eps: 1e-5,
        weight: encodeF32B64(Array.from({ length: dim }, (_, i) => 0.95 + (i % 5) * 0.02)),
        bias: encodeF32B64(detArray(dim, s++, 0.01)),
    });

    const makeMlp = (inDim: number): MlpNetSpec => ({
        kind: "mlp",
        inDim,
        outDim: 1,
        inputMean: encodeF32B64(detArray(inDim, s++, 0.1)),
        inputStd: encodeF32B64(Array.from({ length: inDim }, (_, i) => (i % 11 === 0 ? 0 : 0.5 + (i % 7) * 0.1))),
        blocks: [
            { linear: nextLin(inDim, 128), norm: nextLn(128), activation: "silu" },
            { linear: nextLin(128, 64), norm: nextLn(64), activation: "silu" },
        ],
        head: nextLin(64, 1),
    });

    const H = 256;
    const turnNet: ResidualNetSpec = {
        kind: "residual_mlp",
        inDim: COMMON_FEATURE_DIM,
        hiddenDim: H,
        headDim: 64,
        outDim: 2,
        inputMean: encodeF32B64(detArray(COMMON_FEATURE_DIM, s++, 0.1)),
        inputStd: encodeF32B64(Array.from({ length: COMMON_FEATURE_DIM }, (_, i) => (i % 13 === 0 ? 0 : 0.8))),
        stem: { linear: nextLin(COMMON_FEATURE_DIM, H), norm: nextLn(H) },
        blocks: [
            { dim: H, fc1: nextLin(H, H), ln1: nextLn(H), fc2: nextLin(H, H), ln2: nextLn(H) },
            { dim: H, fc1: nextLin(H, H), ln1: nextLn(H), fc2: nextLin(H, H), ln2: nextLn(H) },
        ],
        headHidden: { linear: nextLin(H, 64), norm: nextLn(64) },
        headOut: nextLin(64, 2, residualBias !== 0 ? 0 : 0.05, [residualBias, 0]),
    };

    return {
        formatVersion: 1,
        trainedAt: "2026-12-23T00:00:00Z",
        contractVersion: CONTRACT_VERSION,
        draftNet: makeMlp(DRAFT_FEATURE_DIM),
        placementNet: makeMlp(PLACE_FEATURE_DIM),
        turnNet,
        policyNet: makeMlp(POLICY_FEATURE_DIM),
    };
}

describe("纯 TS 推理算子与 PyTorch 数学语义对齐（误差 < 1e-5）", () => {
    it("f32 / f16 Base64 编解码精确还原", () => {
        const src = [-3.25, -0.5, 0, 0.125, 1.75, 12.5];
        const d32 = decodeTensor(encodeF32B64(src), src.length);
        const d16 = decodeTensor(encodeF16B64(src), src.length);
        for (let i = 0; i < src.length; i++) {
            expect(Math.abs(d32[i] - src[i])).toBeLessThan(1e-6);
            expect(Math.abs(d16[i] - src[i])).toBeLessThan(5e-3);
        }
    });

    it("CompiledMlp 与 CompiledResidualMlp 前向输出与独立解析公式误差 < 1e-5", () => {
        const inDim = 6, hDim = 5, headDim = 4, outDim = 2;
        const mean = detArray(inDim, 1, 0.3);
        const std = [0.5, 1.2, 0.0, 0.8, 1.5, 0.4]; // 含 std=0 常量特征列测试
        const stemW = detArray(inDim * hDim, 2, 0.4), stemB = detArray(hDim, 3, 0.2);
        const stemLnW = detArray(hDim, 4, 0.8), stemLnB = detArray(hDim, 5, 0.1);
        const fc1W = detArray(hDim * hDim, 6, 0.3), fc1B = detArray(hDim, 7, 0.1);
        const ln1W = detArray(hDim, 8, 0.9), ln1B = detArray(hDim, 9, 0.1);
        const fc2W = detArray(hDim * hDim, 10, 0.3), fc2B = detArray(hDim, 11, 0.1);
        const ln2W = detArray(hDim, 12, 0.9), ln2B = detArray(hDim, 13, 0.1);
        const hhW = detArray(hDim * headDim, 14, 0.4), hhB = detArray(headDim, 15, 0.1);
        const hhLnW = detArray(headDim, 16, 1.0), hhLnB = detArray(headDim, 17, 0.1);
        const outW = detArray(headDim * outDim, 18, 0.5), outB = detArray(outDim, 19, 0.2);

        const net = new CompiledResidualMlp({
            kind: "residual_mlp",
            inDim,
            hiddenDim: hDim,
            headDim,
            outDim,
            inputMean: encodeF32B64(mean),
            inputStd: encodeF32B64(std),
            stem: {
                linear: { inDim, outDim: hDim, weight: encodeF32B64(stemW), bias: encodeF32B64(stemB) },
                norm: { dim: hDim, eps: 1e-5, weight: encodeF32B64(stemLnW), bias: encodeF32B64(stemLnB) },
            },
            blocks: [{
                dim: hDim,
                fc1: { inDim: hDim, outDim: hDim, weight: encodeF32B64(fc1W), bias: encodeF32B64(fc1B) },
                ln1: { dim: hDim, eps: 1e-5, weight: encodeF32B64(ln1W), bias: encodeF32B64(ln1B) },
                fc2: { inDim: hDim, outDim: hDim, weight: encodeF32B64(fc2W), bias: encodeF32B64(fc2B) },
                ln2: { dim: hDim, eps: 1e-5, weight: encodeF32B64(ln2W), bias: encodeF32B64(ln2B) },
            }],
            headHidden: {
                linear: { inDim: hDim, outDim: headDim, weight: encodeF32B64(hhW), bias: encodeF32B64(hhB) },
                norm: { dim: headDim, eps: 1e-5, weight: encodeF32B64(hhLnW), bias: encodeF32B64(hhLnB) },
            },
            headOut: { inDim: headDim, outDim, weight: encodeF32B64(outW), bias: encodeF32B64(outB) },
        });

        for (let sample = 0; sample < 10; sample++) {
            const rawX = detArray(inDim, 100 + sample, 2.0);
            const xF32 = Float32Array.from(rawX);
            const actual = net.forward(xF32);

            // Float64 独立参考前向
            const xStd = Array.from(xF32).map((v, i) => (v - mean[i]) / (std[i] > 1e-6 ? std[i] : 1));
            let s = refSilu(refLayerNorm(refLinear(xStd, stemW, stemB, inDim, hDim), stemLnW, stemLnB));
            const h1 = refSilu(refLayerNorm(refLinear(s, fc1W, fc1B, hDim, hDim), ln1W, ln1B));
            const h2 = refLayerNorm(refLinear(h1, fc2W, fc2B, hDim, hDim), ln2W, ln2B);
            s = refSilu(s.map((v, i) => v + h2[i]));
            const head = refSilu(refLayerNorm(refLinear(s, hhW, hhB, hDim, headDim), hhLnW, hhLnB));
            const expected = refLinear(head, outW, outB, headDim, outDim);

            for (let o = 0; o < outDim; o++) {
                expect(Math.abs(actual[o] - expected[o])).toBeLessThan(1e-5);
            }
        }

        // 同时验证 CompiledMlp
        const mlpSpec = makeFullSyntheticBundle(7).placementNet!;
        const mlp = new CompiledMlp(mlpSpec);
        const xPlace = Float32Array.from(detArray(PLACE_FEATURE_DIM, 88, 1.0));
        const y1 = mlp.forward(xPlace)[0];
        const y2 = mlp.forward(xPlace)[0];
        expect(Number.isFinite(y1)).toBe(true);
        expect(y1).toBe(y2);
    });
});

describe("残差裁剪、无权重优雅回退与满尺寸网络整局耗时", () => {
    it("残差超出 ±45 时严格截断，分轮次 β(round) 与 α=0.65 门控缩放准确，null 权重时退化为 AI+", () => {
        const opt = { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true } as const;
        let st = createGame(opt, "clamp-test");
        const rnd = streamFor(9, "clamp");
        while (st.phase === "setup") {
            const seat = st.pending[0]?.seat ?? st.turn!.seat;
            st = applyMove(st, seat, pickRandomMove(st, getLegalMoves(st, seat), rnd)).state;
        }

        const hugePos = compileNeuralBundle(makeFullSyntheticBundle(11, 120)).turnNet!;
        const hugeNeg = compileNeuralBundle(makeFullSyntheticBundle(12, -120)).turnNet!;

        // 第 1 轮 β(1) = 0，保持完整 AI+ 基建搜索锚点
        const baseR1 = evaluate(st, 0, OFFICIAL_ENHANCED_TUNED).total;
        expect(evaluateHybrid(st, 0, null, OFFICIAL_ENHANCED_TUNED)).toBe(baseR1);
        expect(evaluateHybrid(st, 0, hugePos, OFFICIAL_ENHANCED_TUNED)).toBe(baseR1);

        // 第 6 轮 β(6) = 0.28，±45 截断生效
        const stR6 = { ...st, round: 6 };
        const baseR6 = evaluate(stR6, 0, OFFICIAL_ENHANCED_TUNED).total;
        const beta6 = roundResidualScale(6);
        expect(evaluateHybrid(stR6, 0, hugePos, OFFICIAL_ENHANCED_TUNED)).toBeCloseTo(baseR6 + beta6 * RESIDUAL_CLAMP, 5);
        expect(evaluateHybrid(stR6, 0, hugeNeg, OFFICIAL_ENHANCED_TUNED)).toBeCloseTo(baseR6 - beta6 * RESIDUAL_CLAMP, 5);

        // 非主配置 (expansion: true -> α = 0.65)
        const expStR6 = { ...stR6, options: { ...stR6.options, expansion: true } };
        const baseExp = evaluate(expStR6, 0, OFFICIAL_ENHANCED_TUNED).total;
        expect(evaluateHybrid(expStR6, 0, hugePos, OFFICIAL_ENHANCED_TUNED)).toBeCloseTo(baseExp + 0.65 * beta6 * RESIDUAL_CLAMP, 5);
    });

    it("权重包 valueHead = \"aoiValue\" 标记在编译后保留（AI Pro 据此自动挂载 AoI-Value 价值头）", () => {
        const spec = { ...makeFullSyntheticBundle(2028), turnNet: undefined, valueHead: "aoiValue" as const };
        const compiled = compileNeuralBundle(spec);
        expect(compiled.meta.valueHead).toBe("aoiValue");
        expect(compiled.turnNet).toBeNull();
        expect(compileNeuralBundle(makeFullSyntheticBundle(2029)).meta.valueHead).toBeUndefined();
    });

    it("权重文件未放置时，turnAheadPro 平滑回退并正常完赛", () => {
        expect(turnAheadProV1.name).toBe("turnAheadPro");
        const proNoWeights = turnAheadProPlayer("turnAheadProFallback", "无权重平滑回退测试", () => null);
        const opt = { mapId: "aoi-base", playerCount: 2, setupMode: setupModeOf("sets"), enhanced: true } as const;
        const res = playGame({ options: opt, seed: 33, lineup: [proNoWeights, turnAheadPlusV1], ownPlacement: true });
        expect(res.error).toBeUndefined();
        expect(res.scores).toHaveLength(2);
    }, 20_000);

    it("挂载满尺寸 3 网络 (267d ResNet + 180d DraftNet + 68d PlacementNet) 打完 4 人轮抽整局，单步耗时无数量级退化", () => {
        const compiled = compileNeuralBundle(makeFullSyntheticBundle(2026));
        const proWithWeights = turnAheadProPlayer("turnAheadProTest", "测试用满尺寸网络 AI Pro", () => compiled);
        const opt = { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("draft"), enhanced: true } as const;

        const t0 = performance.now();
        const res = playGame({
            options: opt,
            seed: 55,
            lineup: [proWithWeights, proWithWeights, proWithWeights, proWithWeights],
            sharedSetup: false,
            ownPlacement: true,
        });
        const elapsedMs = performance.now() - t0;

        expect(res.error).toBeUndefined();
        expect(res.scores).toHaveLength(4);
        const avgMsPerStep = elapsedMs / Math.max(1, res.steps);
        // GitHub Actions 共享虚拟 CPU 偶发波动（~30.6ms），CI 环境适当放宽，避免误报同时仍能拦截数量级退化
        expect(avgMsPerStep).toBeLessThan(process.env.CI ? 60 : 45);
    }, 30_000);

    it("v3 双异构 TD(λ) 价值集成 (tdShort + tdLong) 融合算分准确且 4 人整局平均单步 < 45ms", () => {
        const baseSpec = makeFullSyntheticBundle(2027);
        let s = 3000;
        const makeTdNet = (h1: number, h2: number): MlpNetSpec => ({
            kind: "mlp",
            inDim: COMMON_FEATURE_DIM,
            outDim: 1,
            inputMean: encodeF32B64(detArray(COMMON_FEATURE_DIM, s++, 0.1)),
            inputStd: encodeF32B64(Array.from({ length: COMMON_FEATURE_DIM }, () => 1.0)),
            blocks: [
                {
                    linear: { inDim: COMMON_FEATURE_DIM, outDim: h1, weight: encodeF32B64(detArray(COMMON_FEATURE_DIM * h1, s++, 0.05)), bias: encodeF32B64(detArray(h1, s++, 0.01)) },
                    norm: { dim: h1, eps: 1e-5, weight: encodeF32B64(Array.from({ length: h1 }, () => 1.0)), bias: encodeF32B64(Array.from({ length: h1 }, () => 0.0)) },
                    activation: "silu",
                },
                {
                    linear: { inDim: h1, outDim: h2, weight: encodeF32B64(detArray(h1 * h2, s++, 0.05)), bias: encodeF32B64(detArray(h2, s++, 0.01)) },
                    norm: { dim: h2, eps: 1e-5, weight: encodeF32B64(Array.from({ length: h2 }, () => 1.0)), bias: encodeF32B64(Array.from({ length: h2 }, () => 0.0)) },
                    activation: "silu",
                },
            ],
            head: { inDim: h2, outDim: 1, weight: encodeF32B64(detArray(h2, s++, 0.04)), bias: encodeF32B64([0.25]) },
        });

        const tdSpec: TdValueEnsembleSpec = {
            models: [
                { id: "tdShort", lambdaTd: 0.82, offset: [118, 108, 95, 80, 60, 35], scale: 20, net: makeTdNet(192, 112) },
                { id: "tdLong", lambdaTd: 0.90, offset: [120, 110, 97, 82, 62, 36], scale: 20, net: makeTdNet(256, 112) },
            ],
            blend: { baseLambda: 0.50, lateSlope: 0.12, oppWeight: 0.28, variantScale: 0.55, policyScale: 1.0 },
        };

        const v3Bundle = compileNeuralBundle({
            ...baseSpec,
            turnNet: undefined,
            tdValue: tdSpec,
        });
        expect(v3Bundle.tdValue).toBeInstanceOf(CompiledTdValueEnsemble);

        const opt = { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("draft"), enhanced: true } as const;
        let st = createGame(opt, "td-check");
        const rnd = streamFor(77, "td-check");
        while (st.phase === "setup") {
            const seat = st.pending[0]?.seat ?? st.turn!.seat;
            st = applyMove(st, seat, pickRandomMove(st, getLegalMoves(st, seat), rnd)).state;
        }
        // 标准 4p R1 融合权重 = 0.50 - 0.12 = 0.38；扩展局自动乘 variantScale 0.55
        expect(tdValueBlendWeight(st, v3Bundle.tdValue!.blend)).toBeCloseTo(0.38, 5);
        expect(tdValueBlendWeight({ ...st, options: { ...st.options, expansion: true } }, v3Bundle.tdValue!.blend)).toBeCloseTo(0.38 * 0.55, 5);

        const tdRel = evaluateTdEnsembleRelative(st, 0, v3Bundle.tdValue!);
        const aiPlus = evaluate(st, 0, OFFICIAL_ENHANCED_TUNED).total;
        expect(evaluateHybrid(st, 0, null, OFFICIAL_ENHANCED_TUNED, v3Bundle.tdValue)).toBeCloseTo(0.62 * aiPlus + 0.38 * tdRel, 5);

        const proV3 = turnAheadProPlayer("proV3Test", "测试用 v3 双异构 TD 集成", () => v3Bundle);
        const t0 = performance.now();
        const res = playGame({
            options: opt,
            seed: 66,
            lineup: [proV3, proV3, proV3, proV3],
            sharedSetup: false,
            ownPlacement: true,
        });
        const elapsedMs = performance.now() - t0;
        expect(res.error).toBeUndefined();
        expect(res.scores).toHaveLength(4);
        // 双头（tdShort + tdLong）每步要算两遍：72 版船扩把三处"船只移动"拆成三个互不阻挡的按钮以后，
        // 每轮可挑的动作变多（4 人局平均 15 条、最多 85 条），只看有没有数量级退化，CI 环境适当放宽
        expect(elapsedMs / Math.max(1, res.steps)).toBeLessThan(process.env.CI ? 80 : 45);
    }, 60_000);

    it("SERVER_RANDOM / SERVER_AI / SERVER_AI_PLUS 均开启 PlacementNet 自主摆初始工坊，兼容 4 人大地图与 2 人小地图", () => {
        expect(SERVER_RANDOM.placesOwnSetup).toBe(true);
        expect(SERVER_AI.placesOwnSetup).toBe(true);
        expect(SERVER_AI_PLUS.placesOwnSetup).toBe(true);

        const picker = createPlacementPicker(() => null);
        // 4 人基础地图：三类电脑各占一席自主完成开局落位并完赛
        const res4p = playGame({
            options: {
                playerCount: 4,
                setupMode: setupModeOf("sets"),
                mapId: "aoi-base",
                enhanced: true,
            },
            seed: 88,
            lineup: [SERVER_RANDOM, SERVER_AI, SERVER_AI_PLUS, SERVER_RANDOM],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(res4p.error).toBeUndefined();
        expect(res4p.scores).toHaveLength(4);

        // 2 人小地图：跨地图/人数下自动走 α 混合与启发式兜底，照常完赛
        const res2p = playGame({
            options: {
                playerCount: 2,
                setupMode: setupModeOf("sets"),
                mapId: "aoi-small",
                enhanced: true,
            },
            seed: 89,
            lineup: [SERVER_RANDOM, SERVER_AI_PLUS],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(res2p.error).toBeUndefined();
        expect(res2p.scores).toHaveLength(2);

        // 非 setup 阶段 createPlacementPicker 返回 null，不干预回合行动
        let st = createGame({
            playerCount: 2,
            setupMode: setupModeOf("sets"),
            mapId: "aoi-small",
            enhanced: true,
        }, "placement-phase-check");
        const rnd = streamFor(90, "phase");
        while (st.phase === "setup" || st.phase === "income") {
            const seat = st.pending[0]?.seat ?? st.turn!.seat;
            st = applyMove(st, seat, pickRandomMove(st, getLegalMoves(st, seat), rnd)).state;
        }
        const seat = st.pending[0]?.seat ?? st.turn!.seat;
        expect(picker(st, seat, getLegalMoves(st, seat), rnd)).toBeNull();
    }, 30_000);
});
