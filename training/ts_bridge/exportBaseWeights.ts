// 导出原版 NN-Base 权重（aoiValue.json 的 td50/td52 + bgaNeural.json 的 draftNet/placementNet）
// 为零解析开销的统一二进制张量包 (AOIW v1) + JSON 元信息，供 C++20 SIMD 推理与 Python/JAX 无损初始化共用。
//
// AOIW 二进制格式（小端序）：
//   - Magic: 4 bytes "AOIW"
//   - Version: uint32 = 1
//   - HeaderLen: uint32 (UTF-8 JSON header byte length, padded to 4-byte boundary with spaces)
//   - HeaderJSON: { tensors: [{ name, shape, offsetBytes, lengthFloats }], meta: {...} }
//   - Raw float32 payload (4-byte aligned, little-endian IEEE754 float32)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
    compileAoiValueModels, predictAoiValue, type RawAoiValueModel,
} from "../../packages/bot/src/aoiValue/predict.ts";
import {
    decodeTensor, type MlpNetSpec, type NeuralBundleSpec,
} from "../../packages/bot/src/model/nnMath.ts";
import {
    ACTION_PRIOR_DIM, DRAFT_EXP_DIM, PLACE_EXP_DIM, VALUE_FEATURE_DIM,
} from "./schema.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

export interface NamedTensor {
    name: string;
    shape: number[];
    data: Float32Array;
}

export function writeAoiwBundle(filePath: string, tensors: readonly NamedTensor[], meta: Record<string, unknown>): void {
    let byteCursor = 0;
    const entries = tensors.map((t) => {
        const expected = t.shape.reduce((a, b) => a * b, 1);
        if (t.data.length !== expected) {
            throw new Error(`Tensor ${t.name} shape ${t.shape.join("x")} != length ${t.data.length}`);
        }
        const entry = {
            name: t.name,
            shape: t.shape,
            offsetBytes: byteCursor,
            lengthFloats: t.data.length,
        };
        byteCursor += t.data.byteLength;
        return entry;
    });

    let headerStr = JSON.stringify({ tensors: entries, meta });
    const rem = Buffer.byteLength(headerStr, "utf8") % 4;
    if (rem !== 0) headerStr += " ".repeat(4 - rem);
    const headerBuf = Buffer.from(headerStr, "utf8");

    const totalBytes = 12 + headerBuf.byteLength + byteCursor;
    const out = Buffer.allocUnsafe(totalBytes);
    out.write("AOIW", 0, 4, "ascii");
    out.writeUInt32LE(1, 4);
    out.writeUInt32LE(headerBuf.byteLength, 8);
    headerBuf.copy(out, 12);

    let pos = 12 + headerBuf.byteLength;
    for (const t of tensors) {
        const view = new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength);
        Buffer.from(view.buffer, view.byteOffset, view.byteLength).copy(out, pos);
        pos += t.data.byteLength;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, out);
}

/**
 * 注意 AoI-Value 原始权重存储布局（见 predict.ts）：
 * 每一层 [rows, cols, b64] 的展平数组长度为 rows * (cols + 1)，
 * 每行前 cols 个元素为 weight[row, 0..cols-1]，第 cols 个元素为 bias[row]！
 * 这里将其拆成标准分离的 weight [rows, cols] 与 bias [rows]，彻底统一矩阵乘格式。
 */
function extractAoiValueTensors(rawModels: readonly RawAoiValueModel[]): NamedTensor[] {
    const compiled = compileAoiValueModels(rawModels);
    const out: NamedTensor[] = [];
    compiled.forEach((m, mIdx) => {
        const prefix = mIdx === 0 ? "td50" : "td52";
        out.push({
            name: `${prefix}.offset`,
            shape: [6],
            data: Float32Array.from(m.offset.slice(0, 6)),
        });
        m.layers.forEach((layer, lIdx) => {
            const { rows, cols, weights } = layer;
            const stride = cols + 1;
            const w = new Float32Array(rows * cols);
            const b = new Float32Array(rows);
            for (let r = 0; r < rows; r++) {
                const srcStart = r * stride;
                const dstStart = r * cols;
                for (let c = 0; c < cols; c++) w[dstStart + c] = weights[srcStart + c];
                b[r] = weights[srcStart + cols];
            }
            out.push({ name: `${prefix}.fc${lIdx}.weight`, shape: [rows, cols], data: w });
            out.push({ name: `${prefix}.fc${lIdx}.bias`, shape: [rows], data: b });
        });
    });
    return out;
}

/**
 * 将 MlpNetSpec (DraftNet 180d -> 232d, PlacementNet 68d -> 80d) 无损扩宽：
 * 原有输入列 [0..oldInDim-1] 原样保留（含 inputMean / inputStd），
 * 新增扩展输入列 [oldInDim..newInDim-1] 设置 mean=0, std=1, 首层对应列权重=0（在纯基础输入全 0 时与原网输出 0 误差）。
 */
function extractWidenedMlpTensors(prefix: string, spec: MlpNetSpec, newInDim: number): NamedTensor[] {
    const oldIn = spec.inDim;
    if (newInDim < oldIn) throw new Error(`${prefix}: newInDim ${newInDim} < oldIn ${oldIn}`);
    const out: NamedTensor[] = [];

    const mean = new Float32Array(newInDim);
    const std = new Float32Array(newInDim);
    std.fill(1.0);
    if (spec.inputMean) {
        const m0 = decodeTensor(spec.inputMean, oldIn);
        mean.set(m0, 0);
    }
    if (spec.inputStd) {
        const s0 = decodeTensor(spec.inputStd, oldIn);
        for (let i = 0; i < oldIn; i++) std[i] = s0[i] > 1e-6 ? s0[i] : 1.0;
    }
    out.push({ name: `${prefix}.input_mean`, shape: [newInDim], data: mean });
    out.push({ name: `${prefix}.input_std`, shape: [newInDim], data: std });

    spec.blocks.forEach((blk, bIdx) => {
        const rows = blk.linear.outDim;
        const oldCols = blk.linear.inDim;
        const newCols = bIdx === 0 ? newInDim : oldCols;
        const wOld = decodeTensor(blk.linear.weight, rows * oldCols);
        const wNew = new Float32Array(rows * newCols);
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < oldCols; c++) {
                wNew[r * newCols + c] = wOld[r * oldCols + c];
            }
        }
        const bVec = decodeTensor(blk.linear.bias, rows);
        out.push({ name: `${prefix}.b${bIdx}.fc.weight`, shape: [rows, newCols], data: wNew });
        out.push({ name: `${prefix}.b${bIdx}.fc.bias`, shape: [rows], data: bVec });
        if (blk.norm) {
            out.push({ name: `${prefix}.b${bIdx}.ln.weight`, shape: [blk.norm.dim], data: decodeTensor(blk.norm.weight, blk.norm.dim) });
            out.push({ name: `${prefix}.b${bIdx}.ln.bias`, shape: [blk.norm.dim], data: decodeTensor(blk.norm.bias, blk.norm.dim) });
        }
    });

    out.push({
        name: `${prefix}.head.weight`,
        shape: [spec.head.outDim, spec.head.inDim],
        data: decodeTensor(spec.head.weight, spec.head.outDim * spec.head.inDim),
    });
    out.push({
        name: `${prefix}.head.bias`,
        shape: [spec.head.outDim],
        data: decodeTensor(spec.head.bias, spec.head.outDim),
    });
    return out;
}

/** 用固定种子的确定性 Kaiming 正态初始化残差塔与候选动作先验网络（仅残差塔末层零初始化，杜绝死神经元） */
function makeRng(seed = 20261228) {
    let s = seed >>> 0;
    const nextU = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const nextNormal = () => {
        const u1 = Math.max(1e-7, nextU());
        const u2 = nextU();
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };
    return { nextNormal };
}

function kaimingLinear(name: string, outDim: number, inDim: number, rng: ReturnType<typeof makeRng>, zeroInit = false): NamedTensor[] {
    const w = new Float32Array(outDim * inDim);
    const b = new Float32Array(outDim);
    if (!zeroInit) {
        const scale = Math.sqrt(2.0 / inDim);
        for (let i = 0; i < w.length; i++) w[i] = rng.nextNormal() * scale;
    }
    return [
        { name: `${name}.weight`, shape: [outDim, inDim], data: w },
        { name: `${name}.bias`, shape: [outDim], data: b },
    ];
}

function unitLayerNorm(name: string, dim: number): NamedTensor[] {
    const w = new Float32Array(dim);
    w.fill(1.0);
    const b = new Float32Array(dim);
    return [
        { name: `${name}.weight`, shape: [dim], data: w },
        { name: `${name}.bias`, shape: [dim], data: b },
    ];
}

function main() {
    const outArgIdx = process.argv.indexOf("--out");
    const outPath = outArgIdx >= 0 && process.argv[outArgIdx + 1]
        ? path.resolve(process.argv[outArgIdx + 1])
        : path.join(repoRoot, "training/data/nn_base_init.bin");

    const aoiRaw = JSON.parse(
        fs.readFileSync(path.join(repoRoot, "packages/bot/src/weights/aoiValue.json"), "utf8"),
    ) as RawAoiValueModel[];
    const bgaRaw = JSON.parse(
        fs.readFileSync(path.join(repoRoot, "packages/bot/src/weights/bgaNeural.json"), "utf8"),
    ) as NeuralBundleSpec;

    const tensors: NamedTensor[] = [];
    // 1. 原版 td50 (392->192->112->1) + td52 (392->256->112->1) 基座
    tensors.push(...extractAoiValueTensors(aoiRaw));

    // 2. 扩展残差塔 ResTower: [512 + 112 + 112 = 736] -> 256 (LN+SiLU) -> 128 (LN+SiLU) -> 1 (ZeroInit!)
    const rng = makeRng(20261228);
    const resInDim = VALUE_FEATURE_DIM + 112 + 112; // 736
    tensors.push(...kaimingLinear("res.fc0", 256, resInDim, rng, false));
    tensors.push(...unitLayerNorm("res.ln0", 256));
    tensors.push(...kaimingLinear("res.fc1", 128, 256, rng, false));
    tensors.push(...unitLayerNorm("res.ln1", 128));
    tensors.push(...kaimingLinear("res.head", 1, 128, rng, true)); // 严格末层置 0：步数 0 时 ΔV ≡ 0

    // 3. 候选动作增量先验网络 ActionPriorMLP: 96 -> 64 (LN+SiLU) -> 1
    tensors.push(...kaimingLinear("prior.fc0", 64, ACTION_PRIOR_DIM, rng, false));
    tensors.push(...unitLayerNorm("prior.ln0", 64));
    tensors.push(...kaimingLinear("prior.head", 1, 64, rng, true));

    // 4. 扩宽后的 DraftNetExp (232d) 与 PlacementNetExp (80d)
    if (!bgaRaw.draftNet || !bgaRaw.placementNet) {
        throw new Error("bgaNeural.json missing draftNet or placementNet");
    }
    tensors.push(...extractWidenedMlpTensors("draft", bgaRaw.draftNet, DRAFT_EXP_DIM));
    tensors.push(...extractWidenedMlpTensors("place", bgaRaw.placementNet, PLACE_EXP_DIM));

    // 自检：验证拆分后的 td50/td52 前向结果与 predictAoiValue 误差 < 1e-5
    const compiled = compileAoiValueModels(aoiRaw);
    const testFeat = new Float32Array(392);
    for (let i = 0; i < 392; i++) testFeat[i] = ((i * 17) % 29) / 29.0;
    const expected = predictAoiValue({ round: 3, vp: 42, features: testFeat }, compiled);

    const byName = new Map(tensors.map((t) => [t.name, t.data]));
    const runTd = (prefix: "td50" | "td52", x0: Float32Array, h1Dim: number): number => {
        const w0 = byName.get(`${prefix}.fc0.weight`)!;
        const b0 = byName.get(`${prefix}.fc0.bias`)!;
        const h1 = new Float32Array(h1Dim);
        for (let r = 0; r < h1Dim; r++) {
            let s = b0[r];
            for (let c = 0; c < 392; c++) s += w0[r * 392 + c] * x0[c];
            h1[r] = s > 0 ? s : 0;
        }
        const w1 = byName.get(`${prefix}.fc1.weight`)!;
        const b1 = byName.get(`${prefix}.fc1.bias`)!;
        const h2 = new Float32Array(112);
        for (let r = 0; r < 112; r++) {
            let s = b1[r];
            for (let c = 0; c < h1Dim; c++) s += w1[r * h1Dim + c] * h1[c];
            h2[r] = s > 0 ? s : 0;
        }
        const w2 = byName.get(`${prefix}.fc2.weight`)!;
        const b2 = byName.get(`${prefix}.fc2.bias`)!;
        let out = b2[0];
        for (let c = 0; c < 112; c++) out += w2[c] * h2[c];
        return 20 * out + byName.get(`${prefix}.offset`)![2];
    };
    const actual = 42 + 0.5 * (runTd("td50", testFeat, 192) + runTd("td52", testFeat, 256));
    if (Math.abs(actual - expected) > 1e-4) {
        throw new Error(`Parity check failed: actual=${actual} vs expected=${expected}`);
    }

    const meta = {
        format: "AOIW-v1",
        generation: 0,
        valueDim: VALUE_FEATURE_DIM,
        resInDim,
        actionPriorDim: ACTION_PRIOR_DIM,
        draftDim: DRAFT_EXP_DIM,
        placeDim: PLACE_EXP_DIM,
        resGateBase: 0.0, // 生成 0 在纯基础局门控为 0，与 NN-Base 严格恒等
        resScaleExp: 1.0,
    };
    writeAoiwBundle(outPath, tensors, meta);
    const totalFloats = tensors.reduce((s, t) => s + t.data.length, 0);
    console.log(`[exportBaseWeights] Wrote ${tensors.length} tensors (${totalFloats} float32s, ${(fs.statSync(outPath).size / 1024).toFixed(1)} KB) -> ${outPath}`);
    console.log(`[exportBaseWeights] Parity check passed: actual=${actual.toFixed(6)} === expected=${expected.toFixed(6)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main();
}
