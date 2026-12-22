// BGA 日志多进程并行重放与一期+二期神经网络训练数据集 + Colab 同种子验收器打包脚本：
// 用法：
//   npx tsx packages/bot/scripts/exportLogs.ts [logsDir=logs] [outDir=packages/bot/runs/bga-dataset] [limit=9999]
//
// 单文件产物 bga-dataset.tar.gz 内含：
//   1. manifest.json                       ：数据集元信息、四网络维数、分层统计与 8:1:1 TableID 哈希切分
//   2. draft_x.f32 / draft_group.{i32,f32} ：DraftNet 样本 (180d)
//   3. place_x.f32 / place_group.{i32,f32} ：PlacementNet 样本 (68d)
//   4. turn_x.f32  / turn_meta.f32 / turn_info.i32 ：TurnResidualNet 样本 (267d)
//   5. neg_pos_x.f32 / neg_bad_x.f32 / neg_meta.f32 / neg_info.i32 ：防提前 pass 对比负例
//   6. policy_x.f32 / policy_cand.f32 / policy_group.{i32,f32} ：二期 PolicyNet State-Action 列表排序样本 (148d)
//   7. arena_colab.mjs                     ：esbuild 打包的零依赖 Colab 同种子对打验收器（内嵌一期权重 + AI+ + BP 表）
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
    CONTRACT_VERSION, applyMove, getLegalMoves, type GameState, type Move, type Seat,
} from "@aoi/engine/aoi";
import { evaluate } from "../src/evaluate/evaluate.js";
import {
    COMMON_FEATURE_DIM, DRAFT_FEATURE_DIM, PLACE_FEATURE_DIM, POLICY_FEATURE_DIM,
    capturePolicyStartSnapshot, confidenceAlpha, extractCommonFeatures, extractDraftFeatures,
    extractPlaceFeatures, extractPlacementTarget, extractPolicyFeatures, isPolicySubDecisionMove,
} from "../src/features/index.js";
import {
    RESIDUAL_CLAMP, createNeuralSetupPicker, evaluateRelativeFast, finishTurnHybrid,
    loadNeuralBundleFromFile, roundResidualScale,
} from "../src/model/index.js";
import { replayBgaLog, type RecordedStep } from "../src/replay/replayLog.js";
import { convertPlans } from "../src/search/convertPlan.js";
import { FREE, tryApply } from "../src/search/turn.js";
import { OFFICIAL_ENHANCED_TUNED } from "../src/weights/index.js";

/** 按 Table ID 做确定性 FNV-1a 哈希，严格保证同一局的所有样本落在同一 split (0=train 80%, 1=val 10%, 2=test 10%) */
export function splitOfTableId(tableId: string): 0 | 1 | 2 {
    let h = 0x811c9dc5;
    for (let i = 0; i < tableId.length; i++) {
        h ^= tableId.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    const bucket = h % 100;
    if (bucket < 80) return 0;
    if (bucket < 90) return 1;
    return 2;
}

class Float32Collector {
    buf: Float32Array;
    length = 0;
    constructor(initialCapacity = 65536) {
        this.buf = new Float32Array(initialCapacity);
    }
    pushVector(vec: Float32Array): void {
        if (this.length + vec.length > this.buf.length) {
            let nextCap = this.buf.length * 2;
            while (nextCap < this.length + vec.length) nextCap *= 2;
            const next = new Float32Array(nextCap);
            next.set(this.buf.subarray(0, this.length));
            this.buf = next;
        }
        this.buf.set(vec, this.length);
        this.length += vec.length;
    }
    pushScalars(...vals: number[]): void {
        if (this.length + vals.length > this.buf.length) {
            let nextCap = this.buf.length * 2;
            while (nextCap < this.length + vals.length) nextCap *= 2;
            const next = new Float32Array(nextCap);
            next.set(this.buf.subarray(0, this.length));
            this.buf = next;
        }
        for (let i = 0; i < vals.length; i++) this.buf[this.length++] = vals[i];
    }
    toBuffer(): Buffer {
        const view = this.buf.subarray(0, this.length);
        return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
    }
}

class Int32Collector {
    buf: Int32Array;
    length = 0;
    constructor(initialCapacity = 32768) {
        this.buf = new Int32Array(initialCapacity);
    }
    pushScalars(...vals: number[]): void {
        if (this.length + vals.length > this.buf.length) {
            let nextCap = this.buf.length * 2;
            while (nextCap < this.length + vals.length) nextCap *= 2;
            const next = new Int32Array(nextCap);
            next.set(this.buf.subarray(0, this.length));
            this.buf = next;
        }
        for (let i = 0; i < vals.length; i++) this.buf[this.length++] = vals[i] | 0;
    }
    toBuffer(): Buffer {
        const view = this.buf.subarray(0, this.length);
        return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
    }
}

function movesEqual(a: Move, b: Move): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

function createTarGz(files: Array<{ name: string; data: Buffer; mode?: string }>): Buffer {
    const blocks: Buffer[] = [];
    for (const f of files) {
        const header = Buffer.alloc(512, 0);
        header.write(f.name, 0, Math.min(100, Buffer.byteLength(f.name)), "utf8");
        header.write((f.mode ?? "0000644") + "\0", 100, 8, "ascii");
        header.write("0000000\0", 108, 8, "ascii");
        header.write("0000000\0", 116, 8, "ascii");
        header.write(f.data.length.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
        const mtime = Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0";
        header.write(mtime, 136, 12, "ascii");
        header.fill(0x20, 148, 156);
        header.write("0", 156, 1, "ascii");
        header.write("ustar\0", 257, 6, "ascii");
        header.write("00", 263, 2, "ascii");

        let chksum = 0;
        for (let i = 0; i < 512; i++) chksum += header[i];
        header.write(chksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");

        blocks.push(header);
        blocks.push(f.data);
        const rem = f.data.length % 512;
        if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
    }
    blocks.push(Buffer.alloc(1024, 0));
    return zlib.gzipSync(Buffer.concat(blocks), { level: 6 });
}

function computeRelFinalAdvantages(scores: readonly number[]): { relAdv: number[]; winSeatMask: number[] } {
    const n = scores.length;
    const sum = scores.reduce((a, b) => a + b, 0);
    const maxScore = Math.max(...scores);
    const relAdv = scores.map((s) => (n > 1 ? s - (sum - s) / (n - 1) : 0));
    const winSeatMask = scores.map((s) => (s === maxScore ? 1 : 0));
    return { relAdv, winSeatMask };
}

interface ShardStats {
    totalFiles: number;
    exactGames: number;
    nearGames: number;
    prefixGames: number;
    setupCompleteGames: number;
    skippedUnparseable: number;
    splitGames: { train: number; val: number; test: number };
    exactSplitGames: { train: number; val: number; test: number };
}

interface ShardCounts {
    draftGroups: number;
    draftCandidates: number;
    placeGroups: number;
    placeCandidates: number;
    turnSamples: number;
    negPairs: number;
    policyGroups: number;
    policyCandidates: number;
    policyByKind: { mainTurn: number; leech: number; competency: number; cityTile: number };
}

const MAX_POLICY_EXPORT_CANDS = 20;

function processShard(logsDir: string, fileList: string[], shardPath: string, v1WeightsPath: string): { stats: ShardStats; counts: ShardCounts } {
    const v1Bundle = loadNeuralBundleFromFile(v1WeightsPath);
    const v1TurnNet = v1Bundle?.turnNet ?? null;
    const v1Setup = v1Bundle ? createNeuralSetupPicker(() => v1Bundle, null) : null;

    const draftX = new Float32Collector(262144);
    const draftGroupI32 = new Int32Collector(16384);
    const draftGroupF32 = new Float32Collector(8192);
    let draftCandTotal = 0;
    let draftGroupTotal = 0;

    const placeX = new Float32Collector(262144);
    const placeGroupI32 = new Int32Collector(16384);
    const placeGroupF32 = new Float32Collector(8192);
    let placeCandTotal = 0;
    let placeGroupTotal = 0;

    const turnX = new Float32Collector(1024 * 1024);
    const turnF32 = new Float32Collector(65536);
    const turnI32 = new Int32Collector(65536);
    let turnSampleTotal = 0;

    const negPosX = new Float32Collector(262144);
    const negBadX = new Float32Collector(262144);
    const negF32 = new Float32Collector(16384);
    const negI32 = new Int32Collector(16384);
    let negPairTotal = 0;

    // 二期 PolicyNet 收集器：
    //   policy_x        : [totalPolCands, POLICY_FEATURE_DIM]
    //   policy_cand_f32 : [totalPolCands, 2] -> [baseEval, phase1Anchor]
    //   policy_group_i32: [totalPolGroups, 6] -> [localStartOffset, candCount, chosenIdx, split, tier, kind(0=main,1=leech,2=comp,3=city)]
    //   policy_group_f32: [totalPolGroups, 2] -> [seatFinalRelAdv, seatWon]
    const policyX = new Float32Collector(1024 * 1024);
    const policyCandF32 = new Float32Collector(65536);
    const policyGroupI32 = new Int32Collector(32768);
    const policyGroupF32 = new Float32Collector(16384);
    let policyCandTotal = 0;
    let policyGroupTotal = 0;
    const policyByKind = { mainTurn: 0, leech: 0, competency: 0, cityTile: 0 };

    const scratchCommon = new Float32Array(COMMON_FEATURE_DIM);
    const scratchDraft = new Float32Array(DRAFT_FEATURE_DIM);
    const scratchPlace = new Float32Array(PLACE_FEATURE_DIM);
    const scratchPolicy = new Float32Array(POLICY_FEATURE_DIM);

    const stats: ShardStats = {
        totalFiles: fileList.length,
        exactGames: 0,
        nearGames: 0,
        prefixGames: 0,
        setupCompleteGames: 0,
        skippedUnparseable: 0,
        splitGames: { train: 0, val: 0, test: 0 },
        exactSplitGames: { train: 0, val: 0, test: 0 },
    };

    function computePhase1Anchor(endState: GameState, seat: Seat, base: number): number {
        if (v1TurnNet === null || endState.phase === "ended") return base;
        const beta = roundResidualScale(endState.round);
        if (beta <= 0) return base;
        const alpha = confidenceAlpha(endState);
        if (alpha <= 0) return base;
        const rawRes = v1TurnNet.forward(extractCommonFeatures(endState, seat, scratchCommon))[0];
        const clamped = !Number.isFinite(rawRes)
            ? 0
            : rawRes < -RESIDUAL_CLAMP ? -RESIDUAL_CLAMP : rawRes > RESIDUAL_CLAMP ? RESIDUAL_CLAMP : rawRes;
        return base + alpha * beta * clamped;
    }

    for (const file of fileList) {
        const raw = fs.readFileSync(path.join(logsDir, file), "utf8");
        const res = replayBgaLog(raw, { recordSteps: true });

        if (!res.steps || !res.expectedScores || res.expectedScores.length !== 4 || !res.header) {
            stats.skippedUnparseable++;
            continue;
        }

        const expected = res.expectedScores;
        const split = splitOfTableId(res.tableId);
        const splitKey = split === 0 ? "train" : split === 1 ? "val" : "test";

        let tier: 0 | 1 | 2 | -1 = -1;
        let maxSafeTurnRound = 0;
        if (res.ok) {
            tier = 0;
            maxSafeTurnRound = 6;
            stats.exactGames++;
            stats.exactSplitGames[splitKey]++;
        } else if (res.actualScores && res.finalState?.phase === "ended") {
            const maxDiff = Math.max(...expected.map((e, s) => Math.abs((res.actualScores![s] ?? e) - e)));
            if (maxDiff <= 2) {
                tier = 1;
                maxSafeTurnRound = 6;
                stats.nearGames++;
            }
        } else if (res.finalState && res.finalState.phase !== "setup" && res.finalState.round >= 1) {
            tier = 2;
            maxSafeTurnRound = Math.max(0, res.finalState.round - 1);
            stats.prefixGames++;
        }

        const passedSetup = res.ok || (res.finalState !== undefined && res.finalState.phase !== "setup");
        if (!passedSetup || tier === -1) {
            stats.skippedUnparseable++;
            continue;
        }

        stats.setupCompleteGames++;
        stats.splitGames[splitKey]++;

        const { relAdv, winSeatMask } = computeRelFinalAdvantages(expected);
        const steps: RecordedStep[] = res.steps;

        // A. DraftNet & PlacementNet
        for (let si = 0; si < steps.length; si++) {
            const stBefore = steps[si].stateBefore;
            if (!stBefore) continue;
            const mv = steps[si].move;
            const seat = steps[si].seat;

            if (mv.t === "decide" && (mv.choice.kind === "draftPick" || mv.choice.kind === "pickSet" || mv.choice.kind === "palaceTile")) {
                if (stBefore.phase !== "setup" && tier === 2 && stBefore.round > maxSafeTurnRound) continue;
                const legal = getLegalMoves(stBefore, seat).filter(
                    (m) => m.t === "decide" && m.choice.kind === mv.choice.kind,
                );
                if (legal.length < 2) continue;
                const chosenIdx = legal.findIndex((m) => movesEqual(m, mv));
                if (chosenIdx === -1) continue;

                const startOffset = draftCandTotal;
                for (const cand of legal) {
                    draftX.pushVector(extractDraftFeatures(stBefore, seat, cand, scratchDraft));
                    draftCandTotal++;
                }
                draftGroupI32.pushScalars(startOffset, legal.length, chosenIdx, split, tier);
                draftGroupF32.pushScalars(relAdv[seat], winSeatMask[seat]);
                draftGroupTotal++;
            } else if (extractPlacementTarget(stBefore, seat, mv) !== null) {
                if (stBefore.phase !== "setup" && tier === 2 && stBefore.round > maxSafeTurnRound) continue;
                const legal = getLegalMoves(stBefore, seat).filter(
                    (m) => extractPlacementTarget(stBefore, seat, m) !== null,
                );
                if (legal.length < 2) continue;
                const chosenIdx = legal.findIndex((m) => movesEqual(m, mv));
                if (chosenIdx === -1) continue;

                const startOffset = placeCandTotal;
                for (const cand of legal) {
                    placeX.pushVector(extractPlaceFeatures(stBefore, seat, cand, scratchPlace));
                    placeCandTotal++;
                }
                placeGroupI32.pushScalars(startOffset, legal.length, chosenIdx, split, tier);
                placeGroupF32.pushScalars(relAdv[seat], winSeatMask[seat]);
                placeGroupTotal++;
            }
        }

        if (maxSafeTurnRound < 1) continue;

        // B. TurnResidualNet + 对比负例 + 二期 PolicyNet 样本
        let turnCheckpointIdx = 0;
        let mainTurnCounter = 0;
        let leechCounter = 0;

        for (let si = 0; si < steps.length; si++) {
            const step = steps[si];
            const st = step.stateBefore;
            if (!st || st.phase !== "actions" || st.round < 1 || st.round > maxSafeTurnRound) continue;
            const seat = step.seat;

            // 1. 回合终点状态采样
            if (step.move.t === "endTurn") {
                turnCheckpointIdx++;
                const stride = st.round >= 5 ? 2 : 3;
                if (turnCheckpointIdx % stride === 0) {
                    for (let s = 0 as Seat; s < st.players.length; s = (s + 1) as Seat) {
                        const feats = extractCommonFeatures(st, s, scratchCommon);
                        const baseRel = evaluateRelativeFast(st, s, OFFICIAL_ENHANCED_TUNED);
                        const targetRes = relAdv[s] - baseRel;
                        turnX.pushVector(feats);
                        turnF32.pushScalars(relAdv[s], baseRel, targetRes);
                        turnI32.pushScalars(split, tier, st.round, s, winSeatMask[s]);
                        turnSampleTotal++;
                    }
                }
            }

            // 2. 二期 PolicyNet 局中子决策采样（付费吸能 leech / 选能力板 competency / 选城市板 cityTile，仅学 >= 185 分高手）
            if (expected[seat] >= 185 && isPolicySubDecisionMove(st, step.move) && step.move.t === "decide") {
                const subKind = step.move.choice.kind;
                if (subKind === "leech") {
                    const pend = st.pending[0];
                    // 0 费吸能无争议必吸，仅采集需要扣 VP 的付费吸能博弈样本（隔 1 采 1 控制比例）
                    if (!pend || pend.kind !== "leech" || pend.vpCost <= 0) continue;
                    leechCounter++;
                    if (leechCounter % 2 !== 0) continue;
                }
                const nonFree = getLegalMoves(st, seat).filter((m) => !FREE.includes(m.t));
                if (nonFree.length >= 2) {
                    const chosenIdx = nonFree.findIndex((m) => movesEqual(m, step.move));
                    if (chosenIdx !== -1) {
                        const cands: Array<{ action: Move; endState: GameState; base: number; anchor: number }> = [];
                        let bestAnchor = -Infinity;
                        let valid = true;
                        for (const m of nonFree) {
                            const nxt = tryApply(st, seat, m);
                            if (!nxt) { valid = false; break; }
                            const endSt = subKind === "leech"
                                ? nxt
                                : finishTurnHybrid(nxt, seat, m, v1TurnNet, OFFICIAL_ENHANCED_TUNED, v1Setup, null);
                            const base = evaluate(endSt, seat, OFFICIAL_ENHANCED_TUNED).total;
                            const anchor = subKind === "leech" ? base : computePhase1Anchor(endSt, seat, base);
                            if (anchor > bestAnchor) bestAnchor = anchor;
                            cands.push({ action: m, endState: endSt, base, anchor });
                        }
                        if (valid && cands.length >= 2) {
                            const snap = capturePolicyStartSnapshot(st, seat);
                            const startOffset = policyCandTotal;
                            for (const c of cands) {
                                policyX.pushVector(
                                    extractPolicyFeatures(st, snap, c.action, c.endState, false, c.anchor - bestAnchor, scratchPolicy),
                                );
                                policyCandF32.pushScalars(c.base, c.anchor);
                                policyCandTotal++;
                            }
                            const kindCode = subKind === "leech" ? 1 : subKind === "competency" ? 2 : 3;
                            policyGroupI32.pushScalars(startOffset, cands.length, chosenIdx, split, tier, kindCode);
                            policyGroupF32.pushScalars(relAdv[seat], winSeatMask[seat]);
                            policyGroupTotal++;
                            if (kindCode === 1) policyByKind.leech++;
                            else if (kindCode === 2) policyByKind.competency++;
                            else policyByKind.cityTile++;
                        }
                    }
                }
            }

            // 3. 主行动真实回合起点（支持真人先走若干 FREE 转换/爆能再走主行动的完整 convertPlan 对齐！）
            const isTrueTurnHead =
                st.pending.length === 0 &&
                st.turn?.seat === seat &&
                !st.turn.mainActionDone &&
                (si === 0 || steps[si - 1].seat !== seat || !steps[si - 1].stateBefore || steps[si - 1].stateBefore!.turn?.seat !== seat || steps[si - 1].move.t === "endTurn");

            if (isTrueTurnHead) {
                // 向后跳过本回合开头的 FREE 自由转换步，找到真人实际执行的主行动
                let mainStepIdx = -1;
                for (let k = si; k < Math.min(steps.length, si + 10); k++) {
                    if (steps[k].seat !== seat) break;
                    if (!FREE.includes(steps[k].move.t)) {
                        mainStepIdx = k;
                        break;
                    }
                }
                if (mainStepIdx !== -1 && expected[seat] >= 185) {
                    mainTurnCounter++;
                    // 隔回合采样（第 1、5、6 轮关键开局与收官适当加密），兼顾多样性与紧凑体积
                    const takeTurn = (st.round <= 2 || st.round >= 5) ? (mainTurnCounter % 2 === 0) : (mainTurnCounter % 3 === 0);
                    if (takeTurn) {
                        const humanAction = steps[mainStepIdx].move;
                        const legalHere = getLegalMoves(st, seat);
                        interface RolledPolCand {
                            action: Move;
                            converts: boolean;
                            endState: GameState;
                            base: number;
                            anchor: number;
                        }
                        const rolled: RolledPolCand[] = [];
                        for (const m of legalHere.filter((x) => !FREE.includes(x.t))) {
                            const nxt = tryApply(st, seat, m);
                            if (!nxt) continue;
                            const endSt = finishTurnHybrid(nxt, seat, m, v1TurnNet, OFFICIAL_ENHANCED_TUNED, v1Setup, null);
                            const base = evaluate(endSt, seat, OFFICIAL_ENHANCED_TUNED).total;
                            rolled.push({ action: m, converts: false, endState: endSt, base, anchor: base });
                        }
                        for (const { plan, ready } of convertPlans(st, seat, legalHere)) {
                            const nxt = tryApply(ready, seat, plan.action);
                            if (!nxt) continue;
                            const endSt = finishTurnHybrid(nxt, seat, plan.action, v1TurnNet, OFFICIAL_ENHANCED_TUNED, v1Setup, null);
                            const base = evaluate(endSt, seat, OFFICIAL_ENHANCED_TUNED).total;
                            rolled.push({ action: plan.action, converts: true, endState: endSt, base, anchor: base });
                        }

                        if (rolled.length >= 2) {
                            let humanMatch = rolled.find((r) => movesEqual(r.action, humanAction));
                            // 若真人使用了特殊手动组合转换未在默认 convertPlans 中，但在 mainStepIdx 可直接走，补入真实候选
                            if (!humanMatch && mainStepIdx > si && steps[mainStepIdx].stateBefore) {
                                const stMid = steps[mainStepIdx].stateBefore!;
                                const nxt = tryApply(stMid, seat, humanAction);
                                if (nxt) {
                                    const endSt = finishTurnHybrid(nxt, seat, humanAction, v1TurnNet, OFFICIAL_ENHANCED_TUNED, v1Setup, null);
                                    const base = evaluate(endSt, seat, OFFICIAL_ENHANCED_TUNED).total;
                                    humanMatch = { action: humanAction, converts: true, endState: endSt, base, anchor: base };
                                    rolled.push(humanMatch);
                                }
                            }

                            if (humanMatch) {
                                let kept = rolled;
                                if (rolled.length > MAX_POLICY_EXPORT_CANDS) {
                                    const sorted = [...rolled].sort((a, b) => b.base - a.base);
                                    const set = new Set<RolledPolCand>();
                                    set.add(humanMatch);
                                    for (const item of sorted) {
                                        if (item.action.t === "pass") set.add(item);
                                    }
                                    for (let i = 0; i < sorted.length && set.size < MAX_POLICY_EXPORT_CANDS; i++) {
                                        set.add(sorted[i]);
                                    }
                                    kept = Array.from(set);
                                }

                                let bestAnchor = -Infinity;
                                for (const c of kept) {
                                    c.anchor = computePhase1Anchor(c.endState, seat, c.base);
                                    if (c.anchor > bestAnchor) bestAnchor = c.anchor;
                                }
                                const chosenIdx = kept.indexOf(humanMatch);
                                if (chosenIdx !== -1 && kept.length >= 2) {
                                    const snap = capturePolicyStartSnapshot(st, seat);
                                    const startOffset = policyCandTotal;
                                    for (const c of kept) {
                                        policyX.pushVector(
                                            extractPolicyFeatures(st, snap, c.action, c.endState, c.converts, c.anchor - bestAnchor, scratchPolicy),
                                        );
                                        policyCandF32.pushScalars(c.base, c.anchor);
                                        policyCandTotal++;
                                    }
                                    policyGroupI32.pushScalars(startOffset, kept.length, chosenIdx, split, tier, 0);
                                    policyGroupF32.pushScalars(relAdv[seat], winSeatMask[seat]);
                                    policyGroupTotal++;
                                    policyByKind.mainTurn++;
                                }
                            }
                        }
                    }
                }
            }

            // 4. 一期同回合对比负例（防提前 pass）
            const isMainStep =
                st.pending.length === 0 &&
                st.turn?.seat === seat &&
                !st.turn.mainActionDone &&
                !FREE.includes(step.move.t);

            if (isMainStep && (tier === 0 || tier === 1) && expected[seat] >= 195 && step.move.t !== "pass" && si % 2 === 0) {
                let humanEndState: GameState | null = null;
                for (let k = si; k < Math.min(steps.length, si + 16); k++) {
                    if (steps[k].seat === seat && steps[k].move.t === "endTurn" && steps[k].stateBefore) {
                        humanEndState = steps[k].stateBefore!;
                        break;
                    }
                }
                if (humanEndState && humanEndState.phase === "actions") {
                    const legalHere = getLegalMoves(st, seat);
                    const passMoves = legalHere.filter((m) => m.t === "pass");
                    if (passMoves.length > 0) {
                        const pm = passMoves[0];
                        try {
                            const afterPass = applyMove(st, seat, pm).state;
                            const passEnd = finishTurnHybrid(afterPass, seat, pm, null, OFFICIAL_ENHANCED_TUNED);
                            negPosX.pushVector(extractCommonFeatures(humanEndState, seat, scratchCommon));
                            const posBase = evaluateRelativeFast(humanEndState, seat, OFFICIAL_ENHANCED_TUNED);
                            negBadX.pushVector(extractCommonFeatures(passEnd, seat, scratchCommon));
                            const badBase = evaluateRelativeFast(passEnd, seat, OFFICIAL_ENHANCED_TUNED);
                            negF32.pushScalars(posBase, badBase, relAdv[seat]);
                            negI32.pushScalars(split, tier, st.round, 0);
                            negPairTotal++;
                        } catch {
                            // 忽略
                        }
                    }
                    if (expected[seat] >= 210) {
                        const altMain = legalHere.filter((m) => !FREE.includes(m.t) && m.t !== "pass" && m.t !== step.move.t);
                        if (altMain.length > 0) {
                            const pickIdx = ((si * 31 + seat * 7) >>> 0) % altMain.length;
                            const am = altMain[pickIdx];
                            try {
                                const afterAlt = applyMove(st, seat, am).state;
                                const altEnd = finishTurnHybrid(afterAlt, seat, am, null, OFFICIAL_ENHANCED_TUNED);
                                negPosX.pushVector(extractCommonFeatures(humanEndState, seat, scratchCommon));
                                const posBase = evaluateRelativeFast(humanEndState, seat, OFFICIAL_ENHANCED_TUNED);
                                negBadX.pushVector(extractCommonFeatures(altEnd, seat, scratchCommon));
                                const badBase = evaluateRelativeFast(altEnd, seat, OFFICIAL_ENHANCED_TUNED);
                                negF32.pushScalars(posBase, badBase, relAdv[seat]);
                                negI32.pushScalars(split, tier, st.round, 1);
                                negPairTotal++;
                            } catch {
                                // 忽略
                            }
                        }
                    }
                }
            }
        }
    }

    fs.mkdirSync(shardPath, { recursive: true });
    fs.writeFileSync(path.join(shardPath, "draft_x.f32"), draftX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "draft_group.i32"), draftGroupI32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "draft_group.f32"), draftGroupF32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "place_x.f32"), placeX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "place_group.i32"), placeGroupI32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "place_group.f32"), placeGroupF32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "turn_x.f32"), turnX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "turn_meta.f32"), turnF32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "turn_info.i32"), turnI32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "neg_pos_x.f32"), negPosX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "neg_bad_x.f32"), negBadX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "neg_meta.f32"), negF32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "neg_info.i32"), negI32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "policy_x.f32"), policyX.toBuffer());
    fs.writeFileSync(path.join(shardPath, "policy_cand.f32"), policyCandF32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "policy_group.i32"), policyGroupI32.toBuffer());
    fs.writeFileSync(path.join(shardPath, "policy_group.f32"), policyGroupF32.toBuffer());

    return {
        stats,
        counts: {
            draftGroups: draftGroupTotal,
            draftCandidates: draftCandTotal,
            placeGroups: placeGroupTotal,
            placeCandidates: placeCandTotal,
            turnSamples: turnSampleTotal,
            negPairs: negPairTotal,
            policyGroups: policyGroupTotal,
            policyCandidates: policyCandTotal,
            policyByKind,
        },
    };
}

function concatGroupI32WithOffset(shardDirs: string[], fileName: string, cols: number, candCountsPerShard: number[]): Buffer {
    const chunks: Buffer[] = [];
    let globalCandOffset = 0;
    for (let s = 0; s < shardDirs.length; s++) {
        const raw = fs.readFileSync(path.join(shardDirs[s], fileName));
        if (raw.length > 0) {
            const copy = Buffer.from(raw);
            const arr = new Int32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
            for (let i = 0; i < arr.length; i += cols) {
                arr[i] += globalCandOffset; // 第 0 列恒为 startOffset
            }
            chunks.push(copy);
        }
        globalCandOffset += candCountsPerShard[s];
    }
    return Buffer.concat(chunks);
}

function concatPlain(shardDirs: string[], fileName: string): Buffer {
    return Buffer.concat(shardDirs.map((d) => fs.readFileSync(path.join(d, fileName))));
}

function buildArenaColabBundle(outFile: string): void {
    const req = createRequire(import.meta.url);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const entry = path.resolve(here, "./colabArena.ts");
    const esbuild = req("esbuild");
    esbuild.buildSync({
        entryPoints: [entry],
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node20",
        outfile: outFile,
        banner: {
            js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
        },
    });
}

async function main() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const v1WeightsPath = path.resolve(here, "../src/weights/bgaNeuralV1.json");

    if (process.env.EXPORT_SHARD_WORKER === "1") {
        process.on("message", (msg: { logsDir: string; files: string[]; shardPath: string }) => {
            const res = processShard(msg.logsDir, msg.files, msg.shardPath, v1WeightsPath);
            process.send!(res);
            process.disconnect?.();
        });
        return;
    }

    const logsDir = path.resolve(process.argv[2] ?? "logs");
    const outDir = path.resolve(process.argv[3] ?? "packages/bot/runs/bga-dataset");
    const limit = Number(process.argv[4] ?? 9999);
    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith(".txt")).sort().slice(0, limit);
    fs.mkdirSync(outDir, { recursive: true });

    const jobs = Math.min(12, Math.max(1, Math.min(files.length, os.availableParallelism() - 2)));
    const tmpShardRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aoi-export-shards-"));
    const shardFiles: string[][] = Array.from({ length: jobs }, () => []);
    for (let i = 0; i < files.length; i++) {
        shardFiles[i % jobs].push(files[i]);
    }

    const t0 = Date.now();
    console.log(`🚀 启动 ${jobs} 进程并行导出 ${files.length} 局 BGA 日志（含二期 PolicyNet State-Action 列表样本）...`);

    const selfPath = fileURLToPath(import.meta.url);
    const shardDirs = shardFiles.map((_, idx) => path.join(tmpShardRoot, `shard-${idx}`));
    const shardResults = await Promise.all(
        shardFiles.map(
            (chunk, idx) =>
                new Promise<{ stats: ShardStats; counts: ShardCounts }>((resolve, reject) => {
                    const w = fork(selfPath, [], { env: { ...process.env, EXPORT_SHARD_WORKER: "1" } });
                    w.on("error", reject);
                    w.on("message", (r: { stats: ShardStats; counts: ShardCounts }) => resolve(r));
                    w.send({ logsDir, files: chunk, shardPath: shardDirs[idx] });
                }),
        ),
    );

    const totalStats: ShardStats = {
        totalFiles: files.length,
        exactGames: 0,
        nearGames: 0,
        prefixGames: 0,
        setupCompleteGames: 0,
        skippedUnparseable: 0,
        splitGames: { train: 0, val: 0, test: 0 },
        exactSplitGames: { train: 0, val: 0, test: 0 },
    };
    const totalCounts: ShardCounts = {
        draftGroups: 0,
        draftCandidates: 0,
        placeGroups: 0,
        placeCandidates: 0,
        turnSamples: 0,
        negPairs: 0,
        policyGroups: 0,
        policyCandidates: 0,
        policyByKind: { mainTurn: 0, leech: 0, competency: 0, cityTile: 0 },
    };

    for (const r of shardResults) {
        totalStats.exactGames += r.stats.exactGames;
        totalStats.nearGames += r.stats.nearGames;
        totalStats.prefixGames += r.stats.prefixGames;
        totalStats.setupCompleteGames += r.stats.setupCompleteGames;
        totalStats.skippedUnparseable += r.stats.skippedUnparseable;
        for (const k of ["train", "val", "test"] as const) {
            totalStats.splitGames[k] += r.stats.splitGames[k];
            totalStats.exactSplitGames[k] += r.stats.exactSplitGames[k];
        }
        totalCounts.draftGroups += r.counts.draftGroups;
        totalCounts.draftCandidates += r.counts.draftCandidates;
        totalCounts.placeGroups += r.counts.placeGroups;
        totalCounts.placeCandidates += r.counts.placeCandidates;
        totalCounts.turnSamples += r.counts.turnSamples;
        totalCounts.negPairs += r.counts.negPairs;
        totalCounts.policyGroups += r.counts.policyGroups;
        totalCounts.policyCandidates += r.counts.policyCandidates;
        totalCounts.policyByKind.mainTurn += r.counts.policyByKind.mainTurn;
        totalCounts.policyByKind.leech += r.counts.policyByKind.leech;
        totalCounts.policyByKind.competency += r.counts.policyByKind.competency;
        totalCounts.policyByKind.cityTile += r.counts.policyByKind.cityTile;
    }

    const arenaMjsPath = path.join(outDir, "arena_colab.mjs");
    buildArenaColabBundle(arenaMjsPath);
    const arenaMjsBuf = fs.readFileSync(arenaMjsPath);

    const manifest = {
        formatVersion: 2,
        exportedAt: new Date().toISOString(),
        contractVersion: CONTRACT_VERSION,
        dims: {
            common: COMMON_FEATURE_DIM,
            draft: DRAFT_FEATURE_DIM,
            place: PLACE_FEATURE_DIM,
            policy: POLICY_FEATURE_DIM,
        },
        counts: totalCounts,
        stats: totalStats,
        files: {
            draftX: { name: "draft_x.f32", dtype: "float32", shape: [totalCounts.draftCandidates, DRAFT_FEATURE_DIM] },
            draftGroupI32: { name: "draft_group.i32", dtype: "int32", shape: [totalCounts.draftGroups, 5], columns: ["startOffset", "candCount", "chosenIdx", "split", "tier"] },
            draftGroupF32: { name: "draft_group.f32", dtype: "float32", shape: [totalCounts.draftGroups, 2], columns: ["finalRelAdv", "won"] },
            placeX: { name: "place_x.f32", dtype: "float32", shape: [totalCounts.placeCandidates, PLACE_FEATURE_DIM] },
            placeGroupI32: { name: "place_group.i32", dtype: "int32", shape: [totalCounts.placeGroups, 5], columns: ["startOffset", "candCount", "chosenIdx", "split", "tier"] },
            placeGroupF32: { name: "place_group.f32", dtype: "float32", shape: [totalCounts.placeGroups, 2], columns: ["finalRelAdv", "won"] },
            turnX: { name: "turn_x.f32", dtype: "float32", shape: [totalCounts.turnSamples, COMMON_FEATURE_DIM] },
            turnF32: { name: "turn_meta.f32", dtype: "float32", shape: [totalCounts.turnSamples, 3], columns: ["finalRelAdv", "baseRelEval", "residualTarget"] },
            turnI32: { name: "turn_info.i32", dtype: "int32", shape: [totalCounts.turnSamples, 5], columns: ["split", "tier", "round", "seat", "won"] },
            negPosX: { name: "neg_pos_x.f32", dtype: "float32", shape: [totalCounts.negPairs, COMMON_FEATURE_DIM] },
            negBadX: { name: "neg_bad_x.f32", dtype: "float32", shape: [totalCounts.negPairs, COMMON_FEATURE_DIM] },
            negF32: { name: "neg_meta.f32", dtype: "float32", shape: [totalCounts.negPairs, 3], columns: ["posBaseRel", "badBaseRel", "humanFinalRelAdv"] },
            negI32: { name: "neg_info.i32", dtype: "int32", shape: [totalCounts.negPairs, 4], columns: ["split", "tier", "round", "kind"] },
            policyX: { name: "policy_x.f32", dtype: "float32", shape: [totalCounts.policyCandidates, POLICY_FEATURE_DIM] },
            policyCandF32: { name: "policy_cand.f32", dtype: "float32", shape: [totalCounts.policyCandidates, 2], columns: ["baseEval", "phase1Anchor"] },
            policyGroupI32: { name: "policy_group.i32", dtype: "int32", shape: [totalCounts.policyGroups, 6], columns: ["startOffset", "candCount", "chosenIdx", "split", "tier", "kind"] },
            policyGroupF32: { name: "policy_group.f32", dtype: "float32", shape: [totalCounts.policyGroups, 2], columns: ["finalRelAdv", "won"] },
        },
    };

    const rawOutputs: Array<{ name: string; data: Buffer }> = [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
        { name: "draft_x.f32", data: concatPlain(shardDirs, "draft_x.f32") },
        { name: "draft_group.i32", data: concatGroupI32WithOffset(shardDirs, "draft_group.i32", 5, shardResults.map((r) => r.counts.draftCandidates)) },
        { name: "draft_group.f32", data: concatPlain(shardDirs, "draft_group.f32") },
        { name: "place_x.f32", data: concatPlain(shardDirs, "place_x.f32") },
        { name: "place_group.i32", data: concatGroupI32WithOffset(shardDirs, "place_group.i32", 5, shardResults.map((r) => r.counts.placeCandidates)) },
        { name: "place_group.f32", data: concatPlain(shardDirs, "place_group.f32") },
        { name: "turn_x.f32", data: concatPlain(shardDirs, "turn_x.f32") },
        { name: "turn_meta.f32", data: concatPlain(shardDirs, "turn_meta.f32") },
        { name: "turn_info.i32", data: concatPlain(shardDirs, "turn_info.i32") },
        { name: "neg_pos_x.f32", data: concatPlain(shardDirs, "neg_pos_x.f32") },
        { name: "neg_bad_x.f32", data: concatPlain(shardDirs, "neg_bad_x.f32") },
        { name: "neg_meta.f32", data: concatPlain(shardDirs, "neg_meta.f32") },
        { name: "neg_info.i32", data: concatPlain(shardDirs, "neg_info.i32") },
        { name: "policy_x.f32", data: concatPlain(shardDirs, "policy_x.f32") },
        { name: "policy_cand.f32", data: concatPlain(shardDirs, "policy_cand.f32") },
        { name: "policy_group.i32", data: concatGroupI32WithOffset(shardDirs, "policy_group.i32", 6, shardResults.map((r) => r.counts.policyCandidates)) },
        { name: "policy_group.f32", data: concatPlain(shardDirs, "policy_group.f32") },
        { name: "arena_colab.mjs", data: arenaMjsBuf },
    ];

    fs.rmSync(tmpShardRoot, { recursive: true, force: true });

    let rawTotalBytes = 0;
    for (const item of rawOutputs) {
        fs.writeFileSync(path.join(outDir, item.name), item.data);
        rawTotalBytes += item.data.length;
    }

    // 同时把一期权重副本打进 tar.gz，支持 Colab 直接热加载一期基础三网络只精训二期 PolicyNet 或全量联合重训
    const v1JsonBuf = fs.existsSync(v1WeightsPath) ? fs.readFileSync(v1WeightsPath) : null;
    const tarItems = v1JsonBuf ? [...rawOutputs, { name: "bgaNeuralV1.json", data: v1JsonBuf }] : rawOutputs;

    const tarGz = createTarGz(tarItems);
    const tarGzPath = path.join(outDir, "bga-dataset.tar.gz");
    fs.writeFileSync(tarGzPath, tarGz);

    const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
    console.log(`\n✅ Phase 2 Dataset + Colab Arena export finished in ${elapsed}s -> ${outDir}`);
    console.log(`   Raw binary total : ${(rawTotalBytes / 1024 / 1024).toFixed(2)} MB`);
    console.log(`   Colab bundle     : ${tarGzPath} (${(tarGz.length / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`   Summary          :`, JSON.stringify(manifest.counts));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("exportLogs.ts")) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
