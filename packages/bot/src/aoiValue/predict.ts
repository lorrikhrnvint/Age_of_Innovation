// AoI Value 双网络前向推理器（纯 TS Float32Array 零外部依赖实现）
// Adapted from AoI Value by @一千 (Kry4ta1)
// Required Notice: Copyright (c) 2026 Kry4ta1 (https://github.com/Kry4ta1/AoI-Value)
// Code License: PolyForm Noncommercial License 1.0.0
// Weights License: Creative Commons Attribution-NonCommercial 4.0 (CC BY-NC 4.0)
import rawWeights from "../weights/aoiValue.json" with { type: "json" };

export interface RawAoiValueModel {
    id: string;
    offset: number[];
    layers: [number, number, string][];
}

export interface CompiledAoiValueLayer {
    readonly rows: number;
    readonly cols: number;
    readonly weights: Float32Array;
    readonly outBuf: Float32Array;
}

export interface CompiledAoiValueModel {
    readonly id: string;
    readonly offset: readonly number[];
    readonly layers: readonly CompiledAoiValueLayer[];
}

export interface AoiValueInput {
    readonly round: number;
    readonly vp: number;
    readonly features: ArrayLike<number>;
}

function decodeBase64Float32LE(encoded: string, expectedLength: number): Float32Array {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(expectedLength);
    for (let i = 0; i < expectedLength; i++) {
        out[i] = view.getFloat32(i * 4, true);
    }
    return out;
}

export function compileAoiValueModels(raw: readonly RawAoiValueModel[]): readonly [CompiledAoiValueModel, CompiledAoiValueModel] {
    if (raw.length !== 2) {
        throw new Error(`Expected two AoI-Value networks, got ${raw.length}`);
    }
    const compiled = raw.map((model): CompiledAoiValueModel => ({
        id: model.id,
        offset: [...model.offset],
        layers: model.layers.map(([rows, cols, encoded]) => ({
            rows,
            cols,
            weights: decodeBase64Float32LE(encoded, rows * (cols + 1)),
            outBuf: new Float32Array(rows),
        })),
    }));
    return [compiled[0], compiled[1]];
}

let cachedModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel] | null = null;

export function getDefaultAoiValueModels(): readonly [CompiledAoiValueModel, CompiledAoiValueModel] {
    if (cachedModels === null) {
        cachedModels = compileAoiValueModels(rawWeights as unknown as readonly RawAoiValueModel[]);
    }
    return cachedModels;
}

const scratchIn = new Float32Array(392);

function forward(model: CompiledAoiValueModel, input: ArrayLike<number>): number {
    for (let i = 0; i < 392; i++) scratchIn[i] = input[i];
    let x: Float32Array = scratchIn;
    const lastIdx = model.layers.length - 1;
    for (let index = 0; index < model.layers.length; index++) {
        const { rows, cols, weights, outBuf } = model.layers[index];
        const stride = cols + 1;
        const isLast = index === lastIdx;
        const cols4 = cols & ~3;
        for (let j = 0; j < rows; j++) {
            const start = j * stride;
            let v = weights[start + cols];
            let k = 0;
            for (; k < cols4; k += 4) {
                v +=
                    x[k] * weights[start + k] +
                    x[k + 1] * weights[start + k + 1] +
                    x[k + 2] * weights[start + k + 2] +
                    x[k + 3] * weights[start + k + 3];
            }
            for (; k < cols; k++) {
                v += x[k] * weights[start + k];
            }
            outBuf[j] = isLast ? v : v > 0 ? v : 0;
        }
        x = outBuf;
    }
    return x[0];
}

/**
 * 预测单座位终局总分（与 AoI-Value predict.mjs 数值严格对齐）：
 *   vp + 0.5 * ((20 * td50(x) + offset_50[r-1]) + (20 * td52(x) + offset_52[r-1]))
 */
export function predictAoiValue(
    { round, vp, features }: AoiValueInput,
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
): number {
    if (!Number.isInteger(round) || round < 1 || round > 6 || !Number.isFinite(vp)) {
        throw new Error("Expected a round from 1 to 6 and a numeric vp");
    }
    if (features.length !== 392) {
        throw new Error(`Expected 392 numeric features, got ${features.length}`);
    }
    const r0 = 20 * forward(models[0], features) + models[0].offset[round - 1];
    const r1 = 20 * forward(models[1], features) + models[1].offset[round - 1];
    return vp + (r0 + r1) / 2;
}

/**
 * 与 predictAoiValue 完全一致，但同时返回 td50 / td52 倒数第二层 112 维 ReLU 激活（复用内部缓冲，零堆分配），
 * 供 NN-Exp 的 ResTower 残差塔拼接 [x512, h50, h52] 使用。调用方需在下一次推理前读取 h50 / h52。
 */
export function predictAoiValueWithHidden(
    { round, vp, features }: AoiValueInput,
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
): { value: number; h50: Float32Array; h52: Float32Array } {
    if (!Number.isInteger(round) || round < 1 || round > 6 || !Number.isFinite(vp)) {
        throw new Error("Expected a round from 1 to 6 and a numeric vp");
    }
    if (features.length < 392) {
        throw new Error(`Expected at least 392 numeric features, got ${features.length}`);
    }
    const r0 = 20 * forward(models[0], features) + models[0].offset[round - 1];
    const r1 = 20 * forward(models[1], features) + models[1].offset[round - 1];
    return {
        value: vp + (r0 + r1) / 2,
        h50: models[0].layers[1].outBuf,
        h52: models[1].layers[1].outBuf,
    };
}
