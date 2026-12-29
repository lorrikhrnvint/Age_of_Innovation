// 纯 TypeScript Float32Array 轻量神经网络算子与预分配前向推理层（零外部依赖、零 GC 堆分配）。
// 严格对齐 PyTorch (torch.nn.Linear / torch.nn.LayerNorm(eps=1e-5) / torch.nn.SiLU) 的 float32 数值语义（误差 < 1e-5）。

export type EncodedTensor =
    | number[]
    | { dtype: "f32"; shape?: number[]; b64: string }
    | { dtype: "f16"; shape?: number[]; b64: string };

export interface LinearLayerSpec {
    inDim: number;
    outDim: number;
    /** 展平的 row-major 权重 [outDim, inDim] */
    weight: EncodedTensor;
    /** 偏置 [outDim] */
    bias: EncodedTensor;
}

export interface LayerNormSpec {
    dim: number;
    eps?: number;
    weight: EncodedTensor;
    bias: EncodedTensor;
}

export interface MlpBlockSpec {
    linear: LinearLayerSpec;
    norm?: LayerNormSpec;
    activation?: "silu" | "relu" | "none";
}

export interface ResBlockSpec {
    dim: number;
    fc1: LinearLayerSpec;
    ln1: LayerNormSpec;
    fc2: LinearLayerSpec;
    ln2: LayerNormSpec;
}

export interface MlpNetSpec {
    kind: "mlp";
    inDim: number;
    outDim: number;
    inputMean?: EncodedTensor;
    inputStd?: EncodedTensor;
    blocks: MlpBlockSpec[];
    head: LinearLayerSpec;
}

export interface ResidualNetSpec {
    kind: "residual_mlp";
    inDim: number;
    hiddenDim: number;
    headDim: number;
    outDim: number;
    inputMean?: EncodedTensor;
    inputStd?: EncodedTensor;
    stem: { linear: LinearLayerSpec; norm: LayerNormSpec };
    blocks: ResBlockSpec[];
    headHidden: { linear: LinearLayerSpec; norm: LayerNormSpec };
    headOut: LinearLayerSpec;
}

export interface TdValueBlendSpec {
    /** 第 3~4 轮基础融合权重 λ_base ∈ [0, 1]（默认 0.55） */
    baseLambda: number;
    /** 前后期轮次斜率 δ_late：R1~2 取 baseLambda - lateSlope，R5~6 取 baseLambda + lateSlope（默认 0.10） */
    lateSlope: number;
    /** 多人局对手预期终局均分牵制系数 γ_opp（默认 0.28） */
    oppWeight: number;
    /** 非标准主配置（2/3/5 人、小地图、扩展、DIY、民间派系）相对于标准 4p 的融合缩放比例（默认 0.55） */
    variantScale: number;
    /** 叠加 PolicyNet 的缩放系数（默认 1.0） */
    policyScale?: number;
}

export interface TdValueSubModelSpec {
    id: string;
    lambdaTd?: number;
    /** 第 1~6 轮预期剩余得分基线 offset[0..5] */
    offset: number[];
    /** 网络输出缩放因子（默认 20，对齐 AoI-Value: vp + offset[r-1] + 20 * f(x)） */
    scale?: number;
    net: MlpNetSpec;
}

export interface TdValueEnsembleSpec {
    models: TdValueSubModelSpec[];
    blend?: Partial<TdValueBlendSpec>;
}

export interface NeuralBundleSpec {
    formatVersion: 1;
    trainedAt: string;
    contractVersion: number;
    gamesCount?: number;
    generation?: number;
    notes?: string;
    draftNet?: MlpNetSpec;
    placementNet?: MlpNetSpec;
    turnNet?: ResidualNetSpec;
    policyNet?: MlpNetSpec;
    tdValue?: TdValueEnsembleSpec;
    /** "aoiValue" 时 AI Pro 主行动价值由 AoI-Value 392d 价值头提供（PolicyNet 按 AoI 锚点训练） */
    valueHead?: "aoiValue";
}

/** IEEE-754 half-precision (FP16) 转 float32 */
function float16ToFloat32(h: number): number {
    const s = (h & 0x8000) >> 15;
    const e = (h & 0x7c00) >> 10;
    const f = h & 0x03ff;
    if (e === 0) {
        return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    }
    if (e === 0x1f) {
        return f ? NaN : (s ? -Infinity : Infinity);
    }
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

function decodeBase64Bytes(b64: string): Uint8Array {
    if (typeof Buffer !== "undefined") {
        const buf = Buffer.from(b64, "base64");
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function decodeTensor(enc: EncodedTensor, expectedLength?: number): Float32Array {
    let out: Float32Array;
    if (Array.isArray(enc)) {
        out = Float32Array.from(enc);
    } else if (enc.dtype === "f32") {
        const bytes = decodeBase64Bytes(enc.b64);
        const aligned = bytes.byteOffset % 4 === 0
            ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
            : new Float32Array(bytes.slice().buffer);
        out = new Float32Array(aligned);
    } else if (enc.dtype === "f16") {
        const bytes = decodeBase64Bytes(enc.b64);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const len = bytes.byteLength >> 1;
        out = new Float32Array(len);
        for (let i = 0; i < len; i++) {
            out[i] = float16ToFloat32(view.getUint16(i * 2, true));
        }
    } else {
        throw new Error(`Unsupported tensor encoding`);
    }
    if (expectedLength !== undefined && out.length !== expectedLength) {
        throw new Error(`Tensor length mismatch: expected ${expectedLength}, got ${out.length}`);
    }
    return out;
}

/** out = W * x + b，对齐 PyTorch nn.Linear(inDim, outDim)（4 路展开提速，数值严格一致） */
export function linearForward(
    x: Float32Array,
    weight: Float32Array,
    bias: Float32Array,
    inDim: number,
    outDim: number,
    out: Float32Array,
): void {
    const inDim4 = inDim & ~3;
    for (let o = 0; o < outDim; o++) {
        const rowOffset = o * inDim;
        let sum = bias[o];
        let i = 0;
        for (; i < inDim4; i += 4) {
            sum +=
                weight[rowOffset + i] * x[i] +
                weight[rowOffset + i + 1] * x[i + 1] +
                weight[rowOffset + i + 2] * x[i + 2] +
                weight[rowOffset + i + 3] * x[i + 3];
        }
        for (; i < inDim; i++) {
            sum += weight[rowOffset + i] * x[i];
        }
        out[o] = sum;
    }
}

/** 原地 LayerNorm，严格使用有偏方差 (/ dim) 对齐 PyTorch nn.LayerNorm(dim, eps=1e-5) */
export function layerNormInPlace(
    x: Float32Array,
    weight: Float32Array,
    bias: Float32Array,
    dim: number,
    eps = 1e-5,
): void {
    let sum = 0;
    for (let i = 0; i < dim; i++) sum += x[i];
    const mean = sum / dim;
    let varSum = 0;
    for (let i = 0; i < dim; i++) {
        const d = x[i] - mean;
        varSum += d * d;
    }
    const invStd = 1 / Math.sqrt(varSum / dim + eps);
    for (let i = 0; i < dim; i++) {
        x[i] = (x[i] - mean) * invStd * weight[i] + bias[i];
    }
}

/** 原地 SiLU (x * sigmoid(x))，对齐 PyTorch nn.SiLU */
export function siluInPlace(x: Float32Array, dim: number): void {
    for (let i = 0; i < dim; i++) {
        const v = x[i];
        x[i] = v / (1 + Math.exp(-v));
    }
}

export function reluInPlace(x: Float32Array, dim: number): void {
    for (let i = 0; i < dim; i++) {
        if (x[i] < 0) x[i] = 0;
    }
}

interface CompiledLinear {
    inDim: number;
    outDim: number;
    weight: Float32Array;
    bias: Float32Array;
}

interface CompiledLayerNorm {
    dim: number;
    eps: number;
    weight: Float32Array;
    bias: Float32Array;
}

function compileLinear(spec: LinearLayerSpec): CompiledLinear {
    return {
        inDim: spec.inDim,
        outDim: spec.outDim,
        weight: decodeTensor(spec.weight, spec.inDim * spec.outDim),
        bias: decodeTensor(spec.bias, spec.outDim),
    };
}

function compileLayerNorm(spec: LayerNormSpec): CompiledLayerNorm {
    return {
        dim: spec.dim,
        eps: spec.eps ?? 1e-5,
        weight: decodeTensor(spec.weight, spec.dim),
        bias: decodeTensor(spec.bias, spec.dim),
    };
}

/** 编译后的轻量前馈 MLP（用于 DraftNet 与 PlacementNet），全程零堆内存分配 */
export class CompiledMlp {
    readonly inDim: number;
    readonly outDim: number;
    private readonly mean: Float32Array | null;
    private readonly invStd: Float32Array | null;
    private readonly blocks: Array<{
        linear: CompiledLinear;
        norm: CompiledLayerNorm | null;
        activation: "silu" | "relu" | "none";
        outBuf: Float32Array;
    }>;
    private readonly head: CompiledLinear;
    private readonly normInputBuf: Float32Array;
    private readonly outBuf: Float32Array;

    constructor(spec: MlpNetSpec) {
        this.inDim = spec.inDim;
        this.outDim = spec.outDim;
        this.mean = spec.inputMean ? decodeTensor(spec.inputMean, spec.inDim) : null;
        if (spec.inputStd) {
            const std = decodeTensor(spec.inputStd, spec.inDim);
            this.invStd = new Float32Array(spec.inDim);
            for (let i = 0; i < spec.inDim; i++) {
                this.invStd[i] = std[i] > 1e-6 ? 1 / std[i] : 1;
            }
        } else {
            this.invStd = null;
        }
        this.normInputBuf = new Float32Array(spec.inDim);
        this.blocks = spec.blocks.map((b) => {
            const lin = compileLinear(b.linear);
            return {
                linear: lin,
                norm: b.norm ? compileLayerNorm(b.norm) : null,
                activation: b.activation ?? "silu",
                outBuf: new Float32Array(lin.outDim),
            };
        });
        this.head = compileLinear(spec.head);
        this.outBuf = new Float32Array(spec.outDim);
    }

    forward(x: Float32Array): Float32Array {
        if (x.length !== this.inDim) {
            throw new Error(`CompiledMlp input dim mismatch: expected ${this.inDim}, got ${x.length}`);
        }
        let cur: Float32Array;
        if (this.mean && this.invStd) {
            for (let i = 0; i < this.inDim; i++) {
                this.normInputBuf[i] = (x[i] - this.mean[i]) * this.invStd[i];
            }
            cur = this.normInputBuf;
        } else {
            cur = x;
        }
        for (const b of this.blocks) {
            linearForward(cur, b.linear.weight, b.linear.bias, b.linear.inDim, b.linear.outDim, b.outBuf);
            if (b.norm) layerNormInPlace(b.outBuf, b.norm.weight, b.norm.bias, b.norm.dim, b.norm.eps);
            if (b.activation === "silu") siluInPlace(b.outBuf, b.linear.outDim);
            else if (b.activation === "relu") reluInPlace(b.outBuf, b.linear.outDim);
            cur = b.outBuf;
        }
        linearForward(cur, this.head.weight, this.head.bias, this.head.inDim, this.head.outDim, this.outBuf);
        return this.outBuf;
    }
}

/**
 * 编译后的残差价值网络（用于 TurnResidualNet）：
 *   x -> Standardize -> Stem(Linear+LN+SiLU) -> K × ResBlock(x + SiLU(LN2(FC2(SiLU(LN1(FC1(x)))))))
 *     -> HeadHidden(Linear+LN+SiLU) -> HeadOut(Linear) -> [residualScore, winLogit]
 */
export class CompiledResidualMlp {
    readonly inDim: number;
    readonly hiddenDim: number;
    readonly headDim: number;
    readonly outDim: number;
    private readonly mean: Float32Array | null;
    private readonly invStd: Float32Array | null;
    private readonly stemLin: CompiledLinear;
    private readonly stemLn: CompiledLayerNorm;
    private readonly blocks: Array<{
        fc1: CompiledLinear;
        ln1: CompiledLayerNorm;
        fc2: CompiledLinear;
        ln2: CompiledLayerNorm;
    }>;
    private readonly headHiddenLin: CompiledLinear;
    private readonly headHiddenLn: CompiledLayerNorm;
    private readonly headOut: CompiledLinear;

    private readonly normInputBuf: Float32Array;
    private readonly stateBuf: Float32Array;
    private readonly tmpBuf1: Float32Array;
    private readonly tmpBuf2: Float32Array;
    private readonly headBuf: Float32Array;
    private readonly outBuf: Float32Array;

    constructor(spec: ResidualNetSpec) {
        this.inDim = spec.inDim;
        this.hiddenDim = spec.hiddenDim;
        this.headDim = spec.headDim;
        this.outDim = spec.outDim;
        this.mean = spec.inputMean ? decodeTensor(spec.inputMean, spec.inDim) : null;
        if (spec.inputStd) {
            const std = decodeTensor(spec.inputStd, spec.inDim);
            this.invStd = new Float32Array(spec.inDim);
            for (let i = 0; i < spec.inDim; i++) {
                this.invStd[i] = std[i] > 1e-6 ? 1 / std[i] : 1;
            }
        } else {
            this.invStd = null;
        }
        this.stemLin = compileLinear(spec.stem.linear);
        this.stemLn = compileLayerNorm(spec.stem.norm);
        this.blocks = spec.blocks.map((b) => ({
            fc1: compileLinear(b.fc1),
            ln1: compileLayerNorm(b.ln1),
            fc2: compileLinear(b.fc2),
            ln2: compileLayerNorm(b.ln2),
        }));
        this.headHiddenLin = compileLinear(spec.headHidden.linear);
        this.headHiddenLn = compileLayerNorm(spec.headHidden.norm);
        this.headOut = compileLinear(spec.headOut);

        this.normInputBuf = new Float32Array(spec.inDim);
        this.stateBuf = new Float32Array(spec.hiddenDim);
        this.tmpBuf1 = new Float32Array(spec.hiddenDim);
        this.tmpBuf2 = new Float32Array(spec.hiddenDim);
        this.headBuf = new Float32Array(spec.headDim);
        this.outBuf = new Float32Array(spec.outDim);
    }

    forward(x: Float32Array): Float32Array {
        if (x.length !== this.inDim) {
            throw new Error(`CompiledResidualMlp input dim mismatch: expected ${this.inDim}, got ${x.length}`);
        }
        let inp: Float32Array;
        if (this.mean && this.invStd) {
            for (let i = 0; i < this.inDim; i++) {
                this.normInputBuf[i] = (x[i] - this.mean[i]) * this.invStd[i];
            }
            inp = this.normInputBuf;
        } else {
            inp = x;
        }

        const H = this.hiddenDim;
        linearForward(inp, this.stemLin.weight, this.stemLin.bias, this.inDim, H, this.stateBuf);
        layerNormInPlace(this.stateBuf, this.stemLn.weight, this.stemLn.bias, H, this.stemLn.eps);
        siluInPlace(this.stateBuf, H);

        for (const blk of this.blocks) {
            linearForward(this.stateBuf, blk.fc1.weight, blk.fc1.bias, H, H, this.tmpBuf1);
            layerNormInPlace(this.tmpBuf1, blk.ln1.weight, blk.ln1.bias, H, blk.ln1.eps);
            siluInPlace(this.tmpBuf1, H);

            linearForward(this.tmpBuf1, blk.fc2.weight, blk.fc2.bias, H, H, this.tmpBuf2);
            layerNormInPlace(this.tmpBuf2, blk.ln2.weight, blk.ln2.bias, H, blk.ln2.eps);

            for (let i = 0; i < H; i++) {
                this.stateBuf[i] += this.tmpBuf2[i];
            }
            siluInPlace(this.stateBuf, H);
        }

        linearForward(this.stateBuf, this.headHiddenLin.weight, this.headHiddenLin.bias, H, this.headDim, this.headBuf);
        layerNormInPlace(this.headBuf, this.headHiddenLn.weight, this.headHiddenLn.bias, this.headDim, this.headHiddenLn.eps);
        siluInPlace(this.headBuf, this.headDim);

        linearForward(this.headBuf, this.headOut.weight, this.headOut.bias, this.headDim, this.outDim, this.outBuf);
        return this.outBuf;
    }
}

export const DEFAULT_TD_VALUE_BLEND: TdValueBlendSpec = {
    baseLambda: 0.55,
    lateSlope: 0.10,
    oppWeight: 0.28,
    variantScale: 0.55,
    policyScale: 1.0,
};

export const TD_DELTA_CLAMP = 95;

/**
 * 编译后的双异构 TD(λ) 终局总分预测集成（借鉴 AoI-Value 训练与估值策略）：
 *   S_hat(s, i) = vp_i + mean_m( offset_m[round - 1] + clamp(scale_m * net_m(x_i), -95, +95) )
 */
export class CompiledTdValueEnsemble {
    readonly blend: TdValueBlendSpec;
    readonly models: Array<{
        id: string;
        offset: Float32Array;
        scale: number;
        net: CompiledMlp;
    }>;

    constructor(spec: TdValueEnsembleSpec) {
        if (!spec.models || spec.models.length === 0) {
            throw new Error("TdValueEnsembleSpec requires at least 1 sub-model");
        }
        this.blend = {
            baseLambda: spec.blend?.baseLambda ?? DEFAULT_TD_VALUE_BLEND.baseLambda,
            lateSlope: spec.blend?.lateSlope ?? DEFAULT_TD_VALUE_BLEND.lateSlope,
            oppWeight: spec.blend?.oppWeight ?? DEFAULT_TD_VALUE_BLEND.oppWeight,
            variantScale: spec.blend?.variantScale ?? DEFAULT_TD_VALUE_BLEND.variantScale,
            policyScale: spec.blend?.policyScale ?? DEFAULT_TD_VALUE_BLEND.policyScale,
        };
        this.models = spec.models.map((m) => {
            if (m.offset.length < 6) {
                throw new Error(`TdValueSubModel ${m.id} offset length must be >= 6`);
            }
            return {
                id: m.id,
                offset: Float32Array.from(m.offset.slice(0, 6)),
                scale: m.scale ?? 20,
                net: new CompiledMlp(m.net),
            };
        });
    }

    predictSeat(features: Float32Array, vp: number, round: number): number {
        const rIdx = Math.max(0, Math.min(5, (round || 1) - 1));
        let sum = 0;
        for (let i = 0; i < this.models.length; i++) {
            const m = this.models[i];
            const raw = m.net.forward(features)[0];
            const scaled = Number.isFinite(raw) ? raw * m.scale : 0;
            const clamped = scaled < -TD_DELTA_CLAMP ? -TD_DELTA_CLAMP : scaled > TD_DELTA_CLAMP ? TD_DELTA_CLAMP : scaled;
            sum += vp + m.offset[rIdx] + clamped;
        }
        return sum / this.models.length;
    }
}

export interface CompiledNeuralBundle {
    meta: Omit<NeuralBundleSpec, "draftNet" | "placementNet" | "turnNet" | "policyNet" | "tdValue">;
    draftNet: CompiledMlp | null;
    placementNet: CompiledMlp | null;
    turnNet: CompiledResidualMlp | null;
    policyNet: CompiledMlp | null;
    tdValue: CompiledTdValueEnsemble | null;
}

export function compileNeuralBundle(spec: NeuralBundleSpec): CompiledNeuralBundle {
    return {
        meta: {
            formatVersion: spec.formatVersion,
            trainedAt: spec.trainedAt,
            contractVersion: spec.contractVersion,
            gamesCount: spec.gamesCount,
            generation: spec.generation,
            notes: spec.notes,
            valueHead: spec.valueHead,
        },
        draftNet: spec.draftNet ? new CompiledMlp(spec.draftNet) : null,
        placementNet: spec.placementNet ? new CompiledMlp(spec.placementNet) : null,
        turnNet: spec.turnNet ? new CompiledResidualMlp(spec.turnNet) : null,
        policyNet: spec.policyNet ? new CompiledMlp(spec.policyNet) : null,
        tdValue: spec.tdValue && spec.tdValue.models.length > 0 ? new CompiledTdValueEnsemble(spec.tdValue) : null,
    };
}
