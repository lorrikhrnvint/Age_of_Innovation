// Colab 自包含同种子对打验收脚本（由 esbuild 打包为单文件 arena_colab.mjs 随 bga-dataset.tar.gz 一同上传至 Colab）：
// 内嵌：
//   - @aoi/engine + @aoi/bot 完整规则与推理引擎
//   - 一期已验收权重 bgaNeuralV1.json (AI Pro v1)
//   - 线上基线权重 OFFICIAL_ENHANCED_TUNED (AI+) 与 BP 胜率表 bp-data.json
// 在 Colab 训练出 bgaNeural_v2.json 后直接运行：
//   node arena_colab.mjs --v2 bgaNeural_v2.json --out bgaNeural.json --report arena_report.json
import fs from "node:fs";
import os from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import {
    DEFAULT_CONFIG, buildBpTable, compileNeuralBundle, lineupsFor, optionsOf, playGame,
    seedOutcome, summarize, turnAheadPlusBp, turnAheadPlusV1, turnAheadProPlayer,
    type BpData, type NeuralBundleSpec, type Player, type SetupKind,
} from "../src/index.ts";
import v1SpecRaw from "../src/weights/bgaNeuralV1.json" with { type: "json" };
import bpDataRaw from "../../../apps/frontend/public/game-assets/bp-data.json" with { type: "json" };

interface SuiteSpec {
    id: string;
    title: string;
    players: number;
    setup: SetupKind;
    ownSetup: boolean;
    from: number;
    seeds: number;
    opponent: "v1" | "plus";
}

interface WorkerInitData {
    v2JsonPath: string;
}

interface WorkerTask {
    taskId: number;
    players: number;
    setup: SetupKind;
    ownSetup: boolean;
    seed: number;
    opponent: "v1" | "plus";
}

interface WorkerResult {
    taskId: number;
    seed: number;
    errors: number;
    margin: number | null;
    winShareA: number | null;
    soloWinA: number | null;
    scoreA: number | null;
    scoreB: number | null;
}

if (!isMainThread) {
    const { v2JsonPath } = workerData as WorkerInitData;
    const v2Spec = JSON.parse(fs.readFileSync(v2JsonPath, "utf8")) as NeuralBundleSpec;
    const v1Bundle = compileNeuralBundle(v1SpecRaw as unknown as NeuralBundleSpec);
    const v2Bundle = compileNeuralBundle(v2Spec);
    const { table: bpTable } = buildBpTable(bpDataRaw as unknown as BpData);

    const proV2 = turnAheadProPlayer("AI_Pro_v2", "二期 AI Pro (含 PolicyNet)", () => v2Bundle, null);
    const proV2Bp = turnAheadProPlayer("AI_Pro_v2_BP", "二期 AI Pro (含 PolicyNet + BP)", () => v2Bundle, bpTable);
    const proV1 = turnAheadProPlayer("AI_Pro_v1", "一期 AI Pro", () => v1Bundle, null);
    const proV1Bp = turnAheadProPlayer("AI_Pro_v1_BP", "一期 AI Pro (BP)", () => v1Bundle, bpTable);
    const plus = turnAheadPlusV1;
    const plusBp = turnAheadPlusBp(bpTable);

    parentPort!.on("message", (task: WorkerTask) => {
        const opt = optionsOf({
            ...DEFAULT_CONFIG,
            a: "turnAheadPro",
            b: "turnAheadPlus",
            players: task.players,
            setup: task.setup,
            ownSetup: task.ownSetup,
        });
        const playerA: Player = task.ownSetup ? proV2Bp : proV2;
        const playerB: Player =
            task.opponent === "v1"
                ? (task.ownSetup ? proV1Bp : proV1)
                : (task.ownSetup ? plusBp : plus);

        const lu = lineupsFor(task.players);
        const results = lu.map((l, g) =>
            playGame({
                options: opt,
                seed: task.seed,
                game: g,
                lineup: l.map((tag) => (tag === "A" ? playerA : playerB)),
                sharedSetup: !task.ownSetup,
                ownPlacement: true,
            }),
        );
        const errors = results.filter((r) => r.error !== undefined || r.scores === null).length;
        const outcome = seedOutcome(task.seed, lu, results);
        const reply: WorkerResult = {
            taskId: task.taskId,
            seed: task.seed,
            errors,
            margin: outcome?.margin ?? null,
            winShareA: outcome?.winShareA ?? null,
            soloWinA: outcome?.soloWinA ?? null,
            scoreA: outcome?.scoreA ?? null,
            scoreB: outcome?.scoreB ?? null,
        };
        parentPort!.postMessage(reply);
    });
} else {
    function getArg(flag: string, fallback: string): string {
        const idx = process.argv.indexOf(flag);
        return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
    }

    const v2Path = getArg("--v2", "bgaNeural_v2.json");
    const outPath = getArg("--out", "bgaNeural.json");
    const reportPath = getArg("--report", "arena_report.json");
    const seeds2p = Number(getArg("--seeds-2p", "40"));
    const seeds4p = Number(getArg("--seeds-4p", "30"));
    const seedsDraft = Number(getArg("--seeds-draft", "30"));
    const seedsPlus = Number(getArg("--seeds-plus", "20"));
    const jobs = Math.max(1, Number(getArg("--jobs", String(Math.min(12, os.availableParallelism())))));
    const fromSeed = Number(getArg("--from", "900001"));

    const allSuites: SuiteSpec[] = [
        {
            id: "v2_vs_v1_2p_fixed",
            title: "2人固定同开局 (二期 v2 vs 一期 v1)",
            players: 2,
            setup: "sets",
            ownSetup: false,
            from: fromSeed,
            seeds: seeds2p,
            opponent: "v1",
        },
        {
            id: "v2_vs_v1_4p_fixed",
            title: "4人固定同开局 (二期 v2 vs 一期 v1)",
            players: 4,
            setup: "sets",
            ownSetup: false,
            from: fromSeed,
            seeds: seeds4p,
            opponent: "v1",
        },
        {
            id: "v2_vs_v1_4p_draft",
            title: "4人全流程轮抽+落位 (二期 v2 vs 一期 v1)",
            players: 4,
            setup: "draft",
            ownSetup: true,
            from: fromSeed,
            seeds: seedsDraft,
            opponent: "v1",
        },
        {
            id: "v2_vs_plus_4p_fixed",
            title: "4人固定同开局 (二期 v2 vs 线上 AI+)",
            players: 4,
            setup: "sets",
            ownSetup: false,
            from: fromSeed,
            seeds: seedsPlus,
            opponent: "plus",
        },
    ];
    const suites = allSuites.filter((s) => s.seeds > 0);

    const selfUrl = new URL(import.meta.url);
    const workers = Array.from({ length: jobs }, () => new Worker(selfUrl, { workerData: { v2JsonPath: v2Path } }));

    async function runSuite(suite: SuiteSpec) {
        const t0 = Date.now();
        const totalSeeds = suite.seeds;
        const gamesPerSeed = lineupsFor(suite.players).length;
        console.log(`\n⚔️  [${suite.title}] ${totalSeeds} 种子 (${totalSeeds * gamesPerSeed} 局), ${jobs} 线程并行...`);

        const margins: number[] = [];
        const winShares: number[] = [];
        const soloWins: number[] = [];
        const scoresA: number[] = [];
        const scoresB: number[] = [];
        let totalErrors = 0;

        let nextSeedOffset = 0;
        let finished = 0;
        let lastLogTime = Date.now();

        await new Promise<void>((resolve, reject) => {
            const onError = (err: Error) => reject(err);
            const handlers = new Map<Worker, (res: WorkerResult) => void>();

            const cleanup = () => {
                for (const w of workers) {
                    w.off("error", onError);
                    const h = handlers.get(w);
                    if (h) w.off("message", h);
                }
            };

            const dispatch = (w: Worker) => {
                if (nextSeedOffset >= totalSeeds) return;
                const seed = suite.from + nextSeedOffset++;
                const task: WorkerTask = {
                    taskId: seed,
                    players: suite.players,
                    setup: suite.setup,
                    ownSetup: suite.ownSetup,
                    seed,
                    opponent: suite.opponent,
                };
                w.postMessage(task);
            };

            for (const w of workers) {
                w.on("error", onError);
                const handler = (res: WorkerResult) => {
                    totalErrors += res.errors;
                    if (res.margin !== null) {
                        margins.push(res.margin);
                        winShares.push(res.winShareA!);
                        soloWins.push(res.soloWinA!);
                        scoresA.push(res.scoreA!);
                        scoresB.push(res.scoreB!);
                    }
                    finished++;
                    const now = Date.now();
                    if (now - lastLogTime >= 12000 || finished === totalSeeds) {
                        lastLogTime = now;
                        const curMean = margins.length > 0 ? margins.reduce((a, b) => a + b, 0) / margins.length : 0;
                        const elapsedMin = (now - t0) / 60000;
                        const etaMin = finished < totalSeeds ? (elapsedMin / finished) * (totalSeeds - finished) : 0;
                        console.log(
                            `   进度 ${finished}/${totalSeeds} 种子 | 实时分差 ${curMean >= 0 ? "+" : ""}${curMean.toFixed(2)} VP | 剩余约 ${etaMin.toFixed(1)} 分钟`,
                        );
                    }
                    if (finished === totalSeeds) {
                        cleanup();
                        resolve();
                    } else {
                        dispatch(w);
                    }
                };
                handlers.set(w, handler);
                w.on("message", handler);
            }

            for (const w of workers) dispatch(w);
        });

        const mSum = summarize(margins, 0);
        const wSum = summarize(winShares, 0.5);
        const avgA = scoresA.reduce((a, b) => a + b, 0) / Math.max(1, scoresA.length);
        const avgB = scoresB.reduce((a, b) => a + b, 0) / Math.max(1, scoresB.length);
        const avgSolo = soloWins.reduce((a, b) => a + b, 0) / Math.max(1, soloWins.length);
        const sec = ((Date.now() - t0) / 1000).toFixed(1);

        console.log(
            `   ✅ 完成 (${sec}s): 分差 ${mSum.mean >= 0 ? "+" : ""}${mSum.mean.toFixed(2)} [${mSum.low.toFixed(2)}, ${mSum.high.toFixed(2)}] (${mSum.verdict}) | ` +
            `均分 ${avgA.toFixed(1)} vs ${avgB.toFixed(1)} | 第一名份额 ${(wSum.mean * 100).toFixed(1)}% | 出错 ${totalErrors}`,
        );

        return {
            ...suite,
            games: totalSeeds * gamesPerSeed,
            errors: totalErrors,
            elapsedSec: Number(sec),
            avgScoreA: Number(avgA.toFixed(2)),
            avgScoreB: Number(avgB.toFixed(2)),
            marginMean: Number(mSum.mean.toFixed(2)),
            marginLow: Number(mSum.low.toFixed(2)),
            marginHigh: Number(mSum.high.toFixed(2)),
            verdict: mSum.verdict,
            winShareMean: Number((wSum.mean * 100).toFixed(2)),
            soloWinMean: Number((avgSolo * 100).toFixed(2)),
        };
    }

    (async () => {
        const tStart = Date.now();
        console.log(`🏟️  启动同种子对打验收 (线程数=${jobs}, 起始保留种子=${fromSeed})`);
        const suiteReports = [];
        for (const s of suites) {
            suiteReports.push(await runSuite(s));
        }
        for (const w of workers) await w.terminate();

        const v1Suites = suiteReports.filter((r) => r.opponent === "v1");
        const totalErrors = suiteReports.reduce((a, r) => a + r.errors, 0);
        // 以 4 人固定开局 (权重 0.45) + 4 人全流程轮抽 (权重 0.35) + 2 人固定开局 (权重 0.20) 综合裁决二期是否优于一期
        const m2p = v1Suites.find((r) => r.id === "v2_vs_v1_2p_fixed");
        const m4p = v1Suites.find((r) => r.id === "v2_vs_v1_4p_fixed");
        const mDr = v1Suites.find((r) => r.id === "v2_vs_v1_4p_draft");

        const weightedGain =
            (m4p ? m4p.marginMean * 0.45 : 0) +
            (mDr ? mDr.marginMean * 0.35 : 0) +
            (m2p ? m2p.marginMean * 0.20 : 0);
        const anyWeaker = v1Suites.some((r) => r.verdict === "更弱");
        const any4pRegression = (m4p && m4p.marginMean < -0.5) || (mDr && mDr.marginMean < -0.5);

        const promoteV2 = totalErrors === 0 && !anyWeaker && !any4pRegression && weightedGain > 0.3;
        const selectedVersion = promoteV2 ? "v2 (二期：含 PolicyNet 策略先验头)" : "v1 (一期：DraftNet + PlacementNet + TurnResidualNet)";

        if (promoteV2) {
            fs.copyFileSync(v2Path, outPath);
        } else {
            fs.writeFileSync(outPath, JSON.stringify(v1SpecRaw));
        }

        const report = {
            evaluatedAt: new Date().toISOString(),
            elapsedSec: Number(((Date.now() - tStart) / 1000).toFixed(1)),
            jobs,
            promoteV2,
            selectedVersion,
            weightedGainVsV1: Number(weightedGain.toFixed(2)),
            totalErrors,
            outputWeightsFile: outPath,
            suites: suiteReports,
        };
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

        console.log("\n==================================================================");
        console.log(`🏆 同种子对打裁决结论: 选用 【${selectedVersion}】`);
        console.log(`   对一期综合加权净胜: ${weightedGain >= 0 ? "+" : ""}${weightedGain.toFixed(2)} VP (总报错局数: ${totalErrors})`);
        console.log(`   最终导出权重已写入: ${outPath}`);
        console.log("==================================================================");
    })();
}
