// Colab 高并发自包含 AoI-Value 融合标量小网格寻优与留出集验收脚本
// 由 scripts/buildColabGrid.ts (esbuild) 打包为单文件 aoi_value_grid_colab.mjs，零外部依赖上传至 Google Colab 运行。
//
// 高并发架构设计（适配 Colab High-RAM / A100 / TPU 等 16~96+ vCPU 实例）：
//  1. SharedArrayBuffer 零拷贝权重共享：主线程仅编译一次 AoI-Value 双网络 Float32 权重并装入 SharedArrayBuffer，
//     所有 worker_threads 直接映射同一块物理只读内存页（L3 Cache 友好，避免数十线程同时做 JSON/Base64 解析风暴）。
//  2. 单局级（Per-Game）细粒度原子任务拆分：不再以"1 种子 = 8 局串行"为粒度，而是拆成独立的 (gridIdx, seed, gameIdx) 原子任务，
//     彻底消除 48~96 核机器在阶段末尾的木桶长尾等待（Straggler Tail Latency）。
//  3. 双缓冲预取流水线（Per-Worker 2-Deep Prefetch）：在队列充足时每个 Worker 保持 2 个待执行任务预取，消除线程间 IPC 往返气泡；
//     队列收尾阶段自动切换为单任务动态抢占（Work-Stealing），保证所有核心同时收工。
//  4. 异步非阻塞流式断点续跑（grid_checkpoint.jsonl）：用 WriteStream 异步落盘每局结果，不阻塞主线程调度；Colab 中断重跑秒级续接。
import fs from "node:fs";
import os from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import {
    DEFAULT_CONFIG, OFFICIAL_ENHANCED_TUNED, PURE_AOI_VALUE_BLEND, buildBpTable, compileAoiValueModels, compileNeuralBundle,
    createAoiValuePlayer, lineupsFor, optionsOf, playGame, seedOutcome, summarize,
    turnAheadPlusBp, turnAheadPlusV1, turnAheadProPlayer,
    type AoiValueBlendParams, type BpData, type CompiledAoiValueModel, type GameResult,
    type NeuralBundleSpec, type Player, type RawAoiValueModel, type SetupKind,
} from "../src/index.ts";
import aoiValueRaw from "../src/weights/aoiValue.json" with { type: "json" };
import bgaNeuralRaw from "../src/weights/bgaNeural.json" with { type: "json" };
import bpDataRaw from "../../../apps/frontend/public/game-assets/bp-data.json" with { type: "json" };

export type OpponentKind = "nn" | "nnBase" | "turnAheadPro" | "turnAheadPlus";

/** 初版默认融合参数（作为固定基线 nn，对打它的目标是在同桌博弈中挑出显著优于初版的融合标量） */
const BASELINE_BLEND: AoiValueBlendParams = {
    baseLambda: 0.55,
    lateSlope: 0.10,
    oppWeight: 0.18,
    variantScale: 0.45,
};

interface SharedLayerMeta {
    rows: number;
    cols: number;
    byteOffset: number;
    length: number;
}

interface SharedModelMeta {
    id: string;
    offset: number[];
    layers: SharedLayerMeta[];
}

interface WorkerBootstrap {
    aoiSab: SharedArrayBuffer;
    aoiMeta: [SharedModelMeta, SharedModelMeta];
    opponent: OpponentKind;
}

interface AtomicGameTask {
    taskId: number;
    stage: string;
    candId: string;
    blend: AoiValueBlendParams;
    setup: SetupKind;
    expansion: boolean;
    ownSetup: boolean;
    seed: number;
    gameIdx: number;
}

interface AtomicGameReply {
    taskId: number;
    scores: number[] | null;
    steps: number;
    error?: string;
}

interface CheckpointRow {
    key: string;
    scores: number[] | null;
    steps: number;
    error?: string;
}

function packAoiModelsToSharedBuffer(
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel],
): { aoiSab: SharedArrayBuffer; aoiMeta: [SharedModelMeta, SharedModelMeta] } {
    let totalFloats = 0;
    for (const m of models) {
        for (const l of m.layers) totalFloats += l.weights.length;
    }
    const aoiSab = new SharedArrayBuffer(totalFloats * Float32Array.BYTES_PER_ELEMENT);
    const dst = new Float32Array(aoiSab);
    let cursor = 0;
    const metas = models.map((m): SharedModelMeta => ({
        id: m.id,
        offset: [...m.offset],
        layers: m.layers.map((l) => {
            const byteOffset = cursor * Float32Array.BYTES_PER_ELEMENT;
            dst.set(l.weights, cursor);
            cursor += l.weights.length;
            return { rows: l.rows, cols: l.cols, byteOffset, length: l.weights.length };
        }),
    }));
    return { aoiSab, aoiMeta: [metas[0], metas[1]] };
}

function attachSharedAoiModels(
    aoiSab: SharedArrayBuffer,
    aoiMeta: readonly [SharedModelMeta, SharedModelMeta],
): readonly [CompiledAoiValueModel, CompiledAoiValueModel] {
    const hydrate = (m: SharedModelMeta): CompiledAoiValueModel => ({
        id: m.id,
        offset: m.offset,
        layers: m.layers.map((l) => ({
            rows: l.rows,
            cols: l.cols,
            weights: new Float32Array(aoiSab, l.byteOffset, l.length),
            outBuf: new Float32Array(l.rows),
        })),
    });
    return [hydrate(aoiMeta[0]), hydrate(aoiMeta[1])];
}

// ============================================================================
// Worker 线程：零拷贝挂载共享权重 + 缓存候选 Player 实例 + 执行单局原子任务
// ============================================================================
if (!isMainThread) {
    const boot = workerData as WorkerBootstrap;
    const sharedAoiModels = attachSharedAoiModels(boot.aoiSab, boot.aoiMeta);
    const neuralBundle = compileNeuralBundle(bgaNeuralRaw as unknown as NeuralBundleSpec);
    const { table: bpTable } = buildBpTable(bpDataRaw as unknown as BpData);
    const getBundle = () => neuralBundle;
    const getModels = () => sharedAoiModels;

    const opponentFixed: Player =
        boot.opponent === "nn"
            ? createAoiValuePlayer("nn_baseline", "初版默认 NN", getBundle, null, OFFICIAL_ENHANCED_TUNED, BASELINE_BLEND, getModels)
            : boot.opponent === "nnBase"
            ? createAoiValuePlayer("nn_base", "NN-Base (纯原味 AoI-Value)", getBundle, null, OFFICIAL_ENHANCED_TUNED, PURE_AOI_VALUE_BLEND, getModels)
            : boot.opponent === "turnAheadPro"
            ? turnAheadProPlayer("turnAheadPro", "AI Pro", getBundle, null)
            : turnAheadPlusV1;

    const opponentOwnSetup: Player =
        boot.opponent === "nn"
            ? createAoiValuePlayer("nn_baseline_bp", "初版默认 NN (BP)", getBundle, bpTable, OFFICIAL_ENHANCED_TUNED, BASELINE_BLEND, getModels)
            : boot.opponent === "nnBase"
            ? createAoiValuePlayer("nn_base_bp", "NN-Base (纯原味 AoI-Value, BP)", getBundle, bpTable, OFFICIAL_ENHANCED_TUNED, PURE_AOI_VALUE_BLEND, getModels)
            : boot.opponent === "turnAheadPro"
            ? turnAheadProPlayer("turnAheadProBp", "AI Pro (BP)", getBundle, bpTable)
            : turnAheadPlusBp(bpTable);

    const candidateCache = new Map<string, Player>();
    const sideLineups4 = lineupsFor(4);

    function getCandidatePlayer(blend: AoiValueBlendParams, ownSetup: boolean): Player {
        const cacheKey = `${blend.baseLambda}|${blend.lateSlope}|${blend.oppWeight}|${blend.variantScale}|${blend.pureRaw ? 1 : 0}|${ownSetup ? 1 : 0}`;
        let p = candidateCache.get(cacheKey);
        if (!p) {
            p = createAoiValuePlayer(
                "nn_cand",
                "Grid Candidate NN",
                getBundle,
                ownSetup ? bpTable : null,
                OFFICIAL_ENHANCED_TUNED,
                blend,
                getModels,
            );
            candidateCache.set(cacheKey, p);
        }
        return p;
    }

    parentPort!.on("message", (task: AtomicGameTask) => {
        const opt = optionsOf({
            ...DEFAULT_CONFIG,
            a: "nn_cand",
            b: boot.opponent,
            players: 4,
            setup: task.setup,
            enhanced: true,
            expansion: task.expansion,
            ownSetup: task.ownSetup,
        });
        const playerA = getCandidatePlayer(task.blend, task.ownSetup);
        const playerB = task.ownSetup ? opponentOwnSetup : opponentFixed;
        const sides = sideLineups4[task.gameIdx];
        const res = playGame({
            options: opt,
            seed: task.seed,
            game: task.gameIdx,
            lineup: sides.map((tag) => (tag === "A" ? playerA : playerB)),
            sharedSetup: !task.ownSetup,
            ownPlacement: true,
        });
        const reply: AtomicGameReply = {
            taskId: task.taskId,
            scores: res.scores,
            steps: res.steps,
            ...(res.error !== undefined ? { error: res.error } : {}),
        };
        parentPort!.postMessage(reply);
    });
} else {
    await main();
}

// ============================================================================
// 主线程：高并发调度器、断点续跑、三阶段网格寻优与报告生成
// ============================================================================
function getArg(flag: string, fallback: string): string {
    const idx = process.argv.indexOf(flag);
    return idx >= 0 && process.argv[idx + 1] !== undefined && !process.argv[idx + 1].startsWith("--")
        ? process.argv[idx + 1]
        : fallback;
}

interface GridCandidate {
    id: string;
    label: string;
    blend: AoiValueBlendParams;
}

interface CandidateEvalSummary {
    id: string;
    label: string;
    blend: AoiValueBlendParams;
    seeds: number;
    games: number;
    errors: number;
    marginMean: number;
    marginLow: number;
    marginHigh: number;
    marginSd: number;
    verdict: string;
    winShareMean: number;
    soloWinMean: number;
    scoreA: number;
    scoreB: number;
}

function taskKey(stage: string, candId: string, seed: number, gameIdx: number): string {
    return `${stage}|${candId}|${seed}|${gameIdx}`;
}

function loadCheckpoints(filePath: string): Map<string, CheckpointRow> {
    const map = new Map<string, CheckpointRow>();
    if (!fs.existsSync(filePath)) return map;
    const content = fs.readFileSync(filePath, "utf8");
    for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
            const row = JSON.parse(trimmed) as CheckpointRow;
            if (typeof row.key === "string") map.set(row.key, row);
        } catch {
            // 忽略末尾未刷完的残行
        }
    }
    return map;
}

async function main() {
    const rawOpponent = getArg("--opponent", "nn");
    if (rawOpponent !== "nn" && rawOpponent !== "nnBase" && rawOpponent !== "turnAheadPro" && rawOpponent !== "turnAheadPlus") {
        throw new Error(`--opponent 仅支持 nn | nnBase | turnAheadPro | turnAheadPlus，收到: ${rawOpponent}`);
    }
    const opponent: OpponentKind = rawOpponent;
    const detectedCpus = os.availableParallelism();
    const rawJobs = Number(getArg("--jobs", "0"));
    const jobs = rawJobs > 0 ? Math.max(1, Math.floor(rawJobs)) : Math.max(1, detectedCpus);
    const seedsS1 = Math.max(1, Number(getArg("--seeds-s1", "16")));
    const seedsExp = Math.max(1, Number(getArg("--seeds-exp", "16")));
    const seedsCheck = Math.max(1, Number(getArg("--seeds-check", "32")));
    const setupKind = (getArg("--setup", "draft") as SetupKind);
    const outBlendPath = getArg("--out", "aoiValueBlend.json");
    const reportJsonPath = getArg("--report-json", "aoi_value_grid_report.json");
    const reportMdPath = getArg("--report-md", "aoi_value_grid_report.md");
    const checkpointPath = getArg("--checkpoint", "grid_checkpoint.jsonl");

    const tGlobalStart = Date.now();
    console.log("======================================================================");
    console.log(`🚀 AoI-Value 融合标量高并发网格寻优 (Colab Self-Contained Runner)`);
    console.log(`   对手基线 (--opponent) : ${opponent} ${opponent === "nn" ? "(初版默认融合参数 NN 自博弈)" : opponent === "nnBase" ? "(baseLambda=1 纯原味 AoI-Value)" : ""}`);
    console.log(`   检测逻辑核数 / 并发数 : ${detectedCpus} 核 / 启动 ${jobs} 个共享内存 Worker 线程`);
    console.log(`   开局模式 (--setup)    : ${setupKind} (4 人局 · aoi-base 基础地图)`);
    console.log(`   三阶段配对种子规模    : Stage1A=${seedsS1} 种子 | Stage1B(扩展)=${seedsExp} 种子 | Stage2(留出验收)=${seedsCheck} 种子`);
    console.log("======================================================================");

    // 1. 主线程一次性编译 AoI-Value 权重至 SharedArrayBuffer
    const compiledModels = compileAoiValueModels(aoiValueRaw as unknown as readonly RawAoiValueModel[]);
    const { aoiSab, aoiMeta } = packAoiModelsToSharedBuffer(compiledModels);
    const checkpoints = loadCheckpoints(checkpointPath);
    if (checkpoints.size > 0) {
        console.log(`♻️  已从断点文件 ${checkpointPath} 恢复 ${checkpoints.size} 局历史记录`);
    }
    const ckptStream = fs.createWriteStream(checkpointPath, { flags: "a", encoding: "utf8" });

    // 2. 启动常驻高并发线程池
    const selfUrl = new URL(import.meta.url);
    const bootData: WorkerBootstrap = { aoiSab, aoiMeta, opponent };
    const workers = Array.from({ length: jobs }, () => new Worker(selfUrl, { workerData: bootData }));

    const sideLineups4 = lineupsFor(4); // 8 games per seed

    async function runStage(
        stageId: string,
        stageTitle: string,
        candidates: readonly GridCandidate[],
        seeds: readonly number[],
        opts: { setup: SetupKind; expansion: boolean; ownSetup: boolean },
    ): Promise<CandidateEvalSummary[]> {
        const t0 = Date.now();
        // 按 (seed -> gameIdx -> candidate) 交错入队：多核并行时所有候选同步推进，绝无长尾偏斜
        const pendingTasks: AtomicGameTask[] = [];
        const resultsGrid = new Map<string, Map<number, (GameResult | undefined)[]>>();
        for (const c of candidates) {
            const bySeed = new Map<number, (GameResult | undefined)[]>();
            for (const s of seeds) bySeed.set(s, new Array<GameResult | undefined>(sideLineups4.length));
            resultsGrid.set(c.id, bySeed);
        }

        const taskMeta = new Map<number, { key: string; candId: string; seed: number; gameIdx: number }>();
        let nextTaskId = 1;
        let cachedCount = 0;

        for (const seed of seeds) {
            for (let gameIdx = 0; gameIdx < sideLineups4.length; gameIdx++) {
                for (const c of candidates) {
                    const key = taskKey(stageId, c.id, seed, gameIdx);
                    const hit = checkpoints.get(key);
                    if (hit !== undefined) {
                        resultsGrid.get(c.id)!.get(seed)![gameIdx] = {
                            scores: hit.scores,
                            factions: [],
                            steps: hit.steps,
                            ...(hit.error !== undefined ? { error: hit.error } : {}),
                        };
                        cachedCount++;
                    } else {
                        const taskId = nextTaskId++;
                        taskMeta.set(taskId, { key, candId: c.id, seed, gameIdx });
                        pendingTasks.push({
                            taskId,
                            stage: stageId,
                            candId: c.id,
                            blend: c.blend,
                            setup: opts.setup,
                            expansion: opts.expansion,
                            ownSetup: opts.ownSetup,
                            seed,
                            gameIdx,
                        });
                    }
                }
            }
        }

        const totalGames = candidates.length * seeds.length * sideLineups4.length;
        console.log(
            `\n⚔️  [${stageTitle}] 候选 ${candidates.length} 组 × ${seeds.length} 种子 × 8 局 = ${totalGames} 局 ` +
            `(断点命中 ${cachedCount} 局, 待跑 ${pendingTasks.length} 局, ${jobs} 线程高并发)...`,
        );

        if (pendingTasks.length > 0) {
            let queueIdx = 0;
            let completedNew = 0;
            const totalNew = pendingTasks.length;
            let lastLog = Date.now();
            const inflight = new Map<Worker, number>();

            await new Promise<void>((resolve, reject) => {
                const onError = (err: Error) => reject(err);
                const handlers = new Map<Worker, (reply: AtomicGameReply) => void>();

                const cleanup = () => {
                    for (const w of workers) {
                        w.off("error", onError);
                        const h = handlers.get(w);
                        if (h) w.off("message", h);
                    }
                };

                // 剩余任务充裕时维持每线程 2-deep 预取，收尾阶段降为 1-deep 精确抢占防饥饿
                const fillWorker = (w: Worker) => {
                    while (queueIdx < totalNew) {
                        const remaining = totalNew - queueIdx;
                        const cap = remaining > jobs ? 2 : 1;
                        const cur = inflight.get(w) ?? 0;
                        if (cur >= cap) break;
                        const task = pendingTasks[queueIdx++];
                        inflight.set(w, cur + 1);
                        w.postMessage(task);
                    }
                };

                for (const w of workers) {
                    inflight.set(w, 0);
                    w.on("error", onError);
                    const handler = (reply: AtomicGameReply) => {
                        inflight.set(w, Math.max(0, (inflight.get(w) ?? 1) - 1));
                        const meta = taskMeta.get(reply.taskId)!;
                        const gameRes: GameResult = {
                            scores: reply.scores,
                            factions: [],
                            steps: reply.steps,
                            ...(reply.error !== undefined ? { error: reply.error } : {}),
                        };
                        resultsGrid.get(meta.candId)!.get(meta.seed)![meta.gameIdx] = gameRes;
                        const row: CheckpointRow = {
                            key: meta.key,
                            scores: reply.scores,
                            steps: reply.steps,
                            ...(reply.error !== undefined ? { error: reply.error } : {}),
                        };
                        checkpoints.set(meta.key, row);
                        ckptStream.write(JSON.stringify(row) + "\n");

                        completedNew++;
                        const now = Date.now();
                        if (now - lastLog >= 10000 || completedNew === totalNew) {
                            lastLog = now;
                            const elapsedSec = Math.max(0.1, (now - t0) / 1000);
                            const gamesPerMin = (completedNew / elapsedSec) * 60;
                            const etaMin = completedNew < totalNew
                                ? ((totalNew - completedNew) / Math.max(1e-6, completedNew / elapsedSec)) / 60
                                : 0;
                            const pct = (((cachedCount + completedNew) / totalGames) * 100).toFixed(1);
                            console.log(
                                `   进度 ${cachedCount + completedNew}/${totalGames} 局 (${pct}%) | ` +
                                `吞吐 ${gamesPerMin.toFixed(1)} 局/分钟 | 预计剩余 ${etaMin.toFixed(1)} 分钟`,
                            );
                        }

                        if (completedNew === totalNew) {
                            cleanup();
                            resolve();
                        } else {
                            fillWorker(w);
                        }
                    };
                    handlers.set(w, handler);
                    w.on("message", handler);
                }

                for (const w of workers) fillWorker(w);
            });
        }

        const summaries: CandidateEvalSummary[] = candidates.map((c) => {
            const bySeed = resultsGrid.get(c.id)!;
            const margins: number[] = [];
            const winShares: number[] = [];
            const soloWins: number[] = [];
            const scoresA: number[] = [];
            const scoresB: number[] = [];
            let errors = 0;

            for (const seed of seeds) {
                const arr = bySeed.get(seed)! as GameResult[];
                for (const g of arr) {
                    if (!g || g.error !== undefined || g.scores === null) errors++;
                }
                if (arr.every((g) => g !== undefined && g.scores !== null)) {
                    const out = seedOutcome(seed, sideLineups4, arr);
                    if (out !== null) {
                        margins.push(out.margin);
                        winShares.push(out.winShareA);
                        soloWins.push(out.soloWinA);
                        scoresA.push(out.scoreA);
                        scoresB.push(out.scoreB);
                    }
                }
            }

            const mSum = summarize(margins, 0);
            const wSum = summarize(winShares, 0.5);
            const avgA = scoresA.reduce((a, b) => a + b, 0) / Math.max(1, scoresA.length);
            const avgB = scoresB.reduce((a, b) => a + b, 0) / Math.max(1, scoresB.length);
            const avgSolo = soloWins.reduce((a, b) => a + b, 0) / Math.max(1, soloWins.length);

            return {
                id: c.id,
                label: c.label,
                blend: c.blend,
                seeds: margins.length,
                games: seeds.length * sideLineups4.length,
                errors,
                marginMean: Number(mSum.mean.toFixed(2)),
                marginLow: Number(mSum.low.toFixed(2)),
                marginHigh: Number(mSum.high.toFixed(2)),
                marginSd: Number(mSum.sd.toFixed(2)),
                verdict: mSum.verdict,
                winShareMean: Number((wSum.mean * 100).toFixed(2)),
                soloWinMean: Number((avgSolo * 100).toFixed(2)),
                scoreA: Number(avgA.toFixed(2)),
                scoreB: Number(avgB.toFixed(2)),
            };
        });

        summaries.sort((a, b) => b.marginMean - a.marginMean);
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(`   ✅ [${stageTitle}] 完成 (${sec}s)，对 ${opponent} 排名：`);
        for (const s of summaries) {
            const sign = s.marginMean >= 0 ? "+" : "";
            console.log(
                `      ${s.label.padEnd(34)} | 分差 ${sign}${s.marginMean.toFixed(2)} [${s.marginLow.toFixed(2)}, ${s.marginHigh.toFixed(2)}] ` +
                `| 第一名份额 ${s.winShareMean.toFixed(1)}% | 1v3吃鸡 ${s.soloWinMean.toFixed(1)}% | 均分 ${s.scoreA.toFixed(1)} vs ${s.scoreB.toFixed(1)} | 错 ${s.errors}`,
            );
        }
        return summaries;
    }

    // ---------------- Stage 1A：核心三维标量 (baseLambda, lateSlope, oppWeight) ----------------
    const stage1Candidates: GridCandidate[] = [
        { id: "L30_flat_opp18", label: "L30_flat_opp18 (偏AI+ 30%)", blend: { baseLambda: 0.30, lateSlope: 0.00, oppWeight: 0.18, variantScale: 0.45 } },
        { id: "L45_ramp15_opp18", label: "L45_ramp15_opp18 (30%->45%->60%)", blend: { baseLambda: 0.45, lateSlope: 0.15, oppWeight: 0.18, variantScale: 0.45 } },
        { id: "L55_flat_opp18", label: "L55_flat_opp18 (55% 恒定)", blend: { baseLambda: 0.55, lateSlope: 0.00, oppWeight: 0.18, variantScale: 0.45 } },
        { id: "L55_ramp10_opp06", label: "L55_ramp10_opp06 (低对手牵制 0.06)", blend: { baseLambda: 0.55, lateSlope: 0.10, oppWeight: 0.06, variantScale: 0.45 } },
        { id: "L55_ramp10_opp18", label: "L55_ramp10_opp18 (初版默认基线)", blend: { ...BASELINE_BLEND } },
        { id: "L55_ramp10_opp32", label: "L55_ramp10_opp32 (高对手牵制 0.32)", blend: { baseLambda: 0.55, lateSlope: 0.10, oppWeight: 0.32, variantScale: 0.45 } },
        { id: "L75_flat_opp18", label: "L75_flat_opp18 (75% 恒定)", blend: { baseLambda: 0.75, lateSlope: 0.00, oppWeight: 0.18, variantScale: 0.45 } },
        { id: "L75_ramp15_opp18", label: "L75_ramp15_opp18 (60%->75%->90%)", blend: { baseLambda: 0.75, lateSlope: 0.15, oppWeight: 0.18, variantScale: 0.45 } },
        { id: "L75_ramp15_opp32", label: "L75_ramp15_opp32 (高NN+高牵制)", blend: { baseLambda: 0.75, lateSlope: 0.15, oppWeight: 0.32, variantScale: 0.45 } },
        { id: "L100_pure_opp20", label: "L100_pure_opp20 (100% 纯AoI-Value精排)", blend: { baseLambda: 1.00, lateSlope: 0.00, oppWeight: 0.20, variantScale: 0.45 } },
    ];
    const s1Seeds = Array.from({ length: seedsS1 }, (_, i) => 10001 + i);
    const stage1Results = await runStage(
        `s1_${opponent}_${setupKind}`,
        `Stage 1A：标准 4 人局核心三维融合标量寻优 (vs ${opponent})`,
        stage1Candidates,
        s1Seeds,
        { setup: setupKind, expansion: false, ownSetup: false },
    );

    const bestStage1 = stage1Results[0];

    // ---------------- Stage 1B：扩展 4 人局降权系数 variantScale ----------------
    const variantCandidates: GridCandidate[] = [
        { id: "var_00", label: "variantScale=0.00 (扩展局纯AI+)", blend: { ...bestStage1.blend, variantScale: 0.00 } },
        { id: "var_30", label: "variantScale=0.30 (扩展局轻度融合)", blend: { ...bestStage1.blend, variantScale: 0.30 } },
        { id: "var_50", label: "variantScale=0.50 (扩展局中度融合)", blend: { ...bestStage1.blend, variantScale: 0.50 } },
        { id: "var_80", label: "variantScale=0.80 (扩展局高度融合)", blend: { ...bestStage1.blend, variantScale: 0.80 } },
    ];
    const expSeeds = Array.from({ length: seedsExp }, (_, i) => 20001 + i);
    const stage1BResults = await runStage(
        `s1b_exp_${opponent}_${setupKind}`,
        `Stage 1B：扩展 4 人局降权比例 variantScale 寻优 (vs ${opponent})`,
        variantCandidates,
        expSeeds,
        { setup: setupKind, expansion: true, ownSetup: false },
    );

    const candidateChampion: AoiValueBlendParams = {
        baseLambda: bestStage1.blend.baseLambda,
        lateSlope: bestStage1.blend.lateSlope,
        oppWeight: bestStage1.blend.oppWeight,
        variantScale: stage1BResults[0].blend.variantScale,
    };

    // ---------------- Stage 2：完全未见留出集 (900001 起) 正式统计验收 ----------------
    const checkSeeds = Array.from({ length: seedsCheck }, (_, i) => 900001 + i);
    const stage2Results = await runStage(
        `s2_check_${opponent}_${setupKind}`,
        `Stage 2：独立留出种子 900001~${900000 + seedsCheck} 正式验收 (vs ${opponent})`,
        [{ id: "champion", label: "Grid Champion NN", blend: candidateChampion }],
        checkSeeds,
        { setup: setupKind, expansion: false, ownSetup: false },
    );
    const checkRes = stage2Results[0];

    // 关闭线程池与断点流
    for (const w of workers) await w.terminate();
    await new Promise<void>((resolve) => ckptStream.end(resolve));

    const isSameAsBaseline =
        candidateChampion.baseLambda === BASELINE_BLEND.baseLambda &&
        candidateChampion.lateSlope === BASELINE_BLEND.lateSlope &&
        candidateChampion.oppWeight === BASELINE_BLEND.oppWeight &&
        candidateChampion.variantScale === BASELINE_BLEND.variantScale;

    // 晋升规则：若对手是初版 nn，要求留出集 0 报错且平均净胜分 > 0（或本身就是初版参数）；若对手是 pro/plus，直接采用网格最优参数
    const promoted =
        checkRes.errors === 0 &&
        (opponent !== "nn" || isSameAsBaseline || checkRes.marginMean > 0);
    const finalBlend = promoted ? candidateChampion : BASELINE_BLEND;

    const outBlendJson = {
        note: promoted
            ? `Colab 高并发网格寻优胜出参数（对手=${opponent}, 留出集 ${checkRes.seeds} 种子/${checkRes.games} 局净胜 ${checkRes.marginMean >= 0 ? "+" : ""}${checkRes.marginMean} VP, 95% CI [${checkRes.marginLow}, ${checkRes.marginHigh}], 结论=${checkRes.verdict}）`
            : `Colab 网格寻优未在留出集显著超越初版默认参数（留出集对 ${opponent} 分差 ${checkRes.marginMean} VP），保留初版稳健默认参数`,
        ...finalBlend,
    };
    fs.writeFileSync(outBlendPath, JSON.stringify(outBlendJson, null, 2) + "\n", "utf8");

    const elapsedTotalSec = Number(((Date.now() - tGlobalStart) / 1000).toFixed(1));
    const reportObj = {
        evaluatedAt: new Date().toISOString(),
        opponent,
        setup: setupKind,
        detectedCpus,
        jobs,
        elapsedSec: elapsedTotalSec,
        baselineBlend: BASELINE_BLEND,
        candidateChampion,
        promoted,
        finalBlend,
        stage1A: stage1Results,
        stage1B: stage1BResults,
        stage2HeldOut: checkRes,
    };
    fs.writeFileSync(reportJsonPath, JSON.stringify(reportObj, null, 2) + "\n", "utf8");

    const mdLines = [
        `# AoI-Value 融合标量 Colab 高并发网格寻优报告（对手：\`${opponent}\`）`,
        "",
        `- **运行时间**：${reportObj.evaluatedAt}（总耗时 ${elapsedTotalSec}s，并发线程 ${jobs}/${detectedCpus}）`,
        `- **最终采纳参数**（已导出至 \`${outBlendPath}\`，是否晋升替换初版：**${promoted ? "是" : "否，保留初版"}**）：`,
        "",
        "```json",
        JSON.stringify(outBlendJson, null, 2),
        "```",
        "",
        `## 1. Stage 1A：标准 4 人局三维网格排名（${seedsS1} 种子 / 每组 ${seedsS1 * 8} 局 vs \`${opponent}\`）`,
        "",
        "| 排名 | 参数组 | baseLambda | lateSlope | oppWeight | 净胜分差 (95% CI) | 第一名份额 | 1v3 吃鸡率 | 均分 (A / B) |",
        "|---:|---|---:|---:|---:|---|---:|---:|---|",
        ...stage1Results.map((r, idx) => {
            const sign = r.marginMean >= 0 ? "+" : "";
            return `| ${idx + 1} | ${r.label} | ${r.blend.baseLambda.toFixed(2)} | ${r.blend.lateSlope.toFixed(2)} | ${r.blend.oppWeight.toFixed(2)} | ${sign}${r.marginMean.toFixed(2)} (${r.marginLow.toFixed(2)}～${r.marginHigh.toFixed(2)}) | ${r.winShareMean.toFixed(1)}% | ${r.soloWinMean.toFixed(1)}% | ${r.scoreA.toFixed(1)} / ${r.scoreB.toFixed(1)} |`;
        }),
        "",
        `## 2. Stage 1B：扩展 4 人局 \`variantScale\` 排名（${seedsExp} 种子 / 每组 ${seedsExp * 8} 局 vs \`${opponent}\`）`,
        "",
        "| 排名 | 参数组 | variantScale | 净胜分差 (95% CI) | 第一名份额 | 均分 (A / B) |",
        "|---:|---|---:|---|---:|---|",
        ...stage1BResults.map((r, idx) => {
            const sign = r.marginMean >= 0 ? "+" : "";
            return `| ${idx + 1} | ${r.label} | ${r.blend.variantScale.toFixed(2)} | ${sign}${r.marginMean.toFixed(2)} (${r.marginLow.toFixed(2)}～${r.marginHigh.toFixed(2)}) | ${r.winShareMean.toFixed(1)}% | ${r.scoreA.toFixed(1)} / ${r.scoreB.toFixed(1)} |`;
        }),
        "",
        `## 3. Stage 2：独立留出种子（900001～${900000 + seedsCheck}，共 ${checkRes.games} 局）正式验收`,
        "",
        `- **对 \`${opponent}\` 净胜分差**：**${checkRes.marginMean >= 0 ? "+" : ""}${checkRes.marginMean.toFixed(2)} VP**（95% 区间 \`${checkRes.marginLow.toFixed(2)} ～ ${checkRes.marginHigh.toFixed(2)}\`，评测台结论：**${checkRes.verdict}**）`,
        `- **占第一名份额**：${checkRes.winShareMean.toFixed(1)}%（1v3 单独吃鸡率 ${checkRes.soloWinMean.toFixed(1)}%）`,
        `- **双方均分**：${checkRes.scoreA.toFixed(1)} vs ${checkRes.scoreB.toFixed(1)}（出错局数：${checkRes.errors}）`,
        "",
    ];
    fs.writeFileSync(reportMdPath, mdLines.join("\n"), "utf8");

    console.log("\n======================================================================");
    console.log(`🏆 网格寻优完成 (总耗时 ${elapsedTotalSec}s)`);
    console.log(`   Stage 2 留出集对 ${opponent}: ${checkRes.marginMean >= 0 ? "+" : ""}${checkRes.marginMean.toFixed(2)} VP [${checkRes.marginLow.toFixed(2)}, ${checkRes.marginHigh.toFixed(2)}] (${checkRes.verdict})`);
    console.log(`   最终导出参数文件: ${outBlendPath}`);
    console.log(`   Markdown 报告   : ${reportMdPath}`);
    console.log("======================================================================");
}
