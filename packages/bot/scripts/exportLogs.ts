// BGA 日志批量重放与神经网络训练数据集导出脚本：
// 用法：
//   npx tsx packages/bot/scripts/exportLogs.ts [logsDir=logs] [outDir=packages/bot/runs/bga-dataset] [limit=9999]
//
// 产物（全部写入 outDir，并自动打包单文件 bga-dataset.tar.gz 便于一键拖拽上传至 Google Colab）：
//   1. manifest.json          ：数据集元信息、特征维数、各层样本统计、按 Table ID 哈希的 8:1:1 切分明细
//   2. draft_x.f32 / meta.i32 ：DraftNet 样本（全部 ~1,180 局跑通 setup 的零误差轮抽步 × 全部合法候选）
//   3. place_x.f32 / meta.i32 ：PlacementNet 样本（全部 ~1,180 局跑通 setup 的初始工坊/灯塔/大学落位步 × 全部合法候选格）
//   4. turn_x.f32  / meta.f32 / info.i32 ：TurnResidualNet 样本（分层 tier=0 exact / tier=1 near / tier=2 安全前缀）
//   5. neg_pos_x.f32 / neg_bad_x.f32 / neg_meta.f32 / neg_info.i32 ：防离线盲区同回合对比负采样（必含"提前直接 pass"反例）
//   6. phase2_actions.jsonl.gz：二期 Policy 策略先验头所需的精标动作轨迹样本
//   7. bga-dataset.tar.gz     ：包含 1~5 的单文件压缩包（约 15~25 MB），Colab 一键解压即训
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { CONTRACT_VERSION, applyMove, getLegalMoves, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import {
    COMMON_FEATURE_DIM, DRAFT_FEATURE_DIM, PLACE_FEATURE_DIM,
    extractCommonFeatures, extractDraftFeatures, extractPlaceFeatures, extractPlacementTarget,
} from "../src/features/index.js";
import { evaluateRelativeFast, finishTurnHybrid } from "../src/model/neuralEval.js";
import { replayBgaLog, type RecordedStep } from "../src/replay/replayLog.js";
import { FREE } from "../src/search/turn.js";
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

/** 动态扩容的 Float32 / Int32 连续缓冲区，避免大数组装箱开销 */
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

/** 构造标准 POSIX ustar tar.gz 归档（纯 TS 零外部依赖，Python tarfile.open 可直接秒解） */
function createTarGz(files: Array<{ name: string; data: Buffer }>): Buffer {
    const blocks: Buffer[] = [];
    for (const f of files) {
        const header = Buffer.alloc(512, 0);
        header.write(f.name, 0, Math.min(100, Buffer.byteLength(f.name)), "utf8");
        header.write("0000644\0", 100, 8, "ascii");
        header.write("0000000\0", 108, 8, "ascii");
        header.write("0000000\0", 116, 8, "ascii");
        header.write(f.data.length.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
        const mtime = Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0";
        header.write(mtime, 136, 12, "ascii");
        header.fill(0x20, 148, 156); // checksum 占位空格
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
    blocks.push(Buffer.alloc(1024, 0)); // EOF 双空块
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

function main() {
    const logsDir = path.resolve(process.argv[2] ?? "logs");
    const outDir = path.resolve(process.argv[3] ?? "packages/bot/runs/bga-dataset");
    const limit = Number(process.argv[4] ?? 9999);

    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith(".txt")).sort().slice(0, limit);
    fs.mkdirSync(outDir, { recursive: true });

    // 1. DraftNet 收集器：
    //    draft_x: [totalDraftCands, DRAFT_FEATURE_DIM]
    //    draft_group_i32: 每个决策组 5 个 int32 -> [startOffset, candCount, chosenLocalIdx, split, tier]
    //    draft_group_f32: 每个决策组 2 个 float32 -> [seatFinalRelAdv, seatWon]
    const draftX = new Float32Collector(1024 * 1024);
    const draftGroupI32 = new Int32Collector(65536);
    const draftGroupF32 = new Float32Collector(32768);
    let draftCandTotal = 0;
    let draftGroupTotal = 0;

    // 2. PlacementNet 收集器：
    //    place_x: [totalPlaceCands, PLACE_FEATURE_DIM]
    //    place_group_i32: 每个决策组 5 个 int32 -> [startOffset, candCount, chosenLocalIdx, split, tier]
    //    place_group_f32: 每个决策组 2 个 float32 -> [seatFinalRelAdv, seatWon]
    const placeX = new Float32Collector(1024 * 1024);
    const placeGroupI32 = new Int32Collector(65536);
    const placeGroupF32 = new Float32Collector(32768);
    let placeCandTotal = 0;
    let placeGroupTotal = 0;

    // 3. TurnResidualNet 收集器：
    //    turn_x: [totalTurnStates * 4, COMMON_FEATURE_DIM]（每个采样时刻同时写入 4 个座位，便于吃鸡 4 人 Softmax 交叉熵联合监督！）
    //    turn_f32: 每条样本 3 个 float32 -> [finalRelAdv, baseRelEval, residualTarget]
    //    turn_i32: 每条样本 5 个 int32   -> [split, tier, round, seat, wonFlag]
    const turnX = new Float32Collector(8 * 1024 * 1024);
    const turnF32 = new Float32Collector(512 * 1024);
    const turnI32 = new Int32Collector(512 * 1024);
    let turnSampleTotal = 0;

    // 4. 防离线盲区同回合对比负采样收集器（仅高分玩家 >= 195 分的非 pass 主行动回合）：
    //    neg_pos_x: [totalPairs, COMMON_FEATURE_DIM]（真人走完本回合的终点特征）
    //    neg_bad_x: [totalPairs, COMMON_FEATURE_DIM]（劣质反例走完本回合的终点特征）
    //    neg_f32  : 每对 3 个 float32 -> [posBaseRel, badBaseRel, humanFinalRelAdv]
    //    neg_i32  : 每对 4 个 int32   -> [split, tier, round, kind(0=prematurePass, 1=randomAlt)]
    const negPosX = new Float32Collector(2 * 1024 * 1024);
    const negBadX = new Float32Collector(2 * 1024 * 1024);
    const negF32 = new Float32Collector(128 * 1024);
    const negI32 = new Int32Collector(128 * 1024);
    let negPairTotal = 0;

    // 5. 二期 Policy 动作样本流（仅 exact 完赛局的主行动决策，压缩 JSONL）
    const policyLines: string[] = [];

    const scratchCommon = new Float32Array(COMMON_FEATURE_DIM);
    const scratchDraft = new Float32Array(DRAFT_FEATURE_DIM);
    const scratchPlace = new Float32Array(PLACE_FEATURE_DIM);

    const stats = {
        totalFiles: files.length,
        exactGames: 0,
        nearGames: 0,
        prefixGames: 0,
        setupCompleteGames: 0,
        skippedUnparseable: 0,
        splitGames: { train: 0, val: 0, test: 0 },
        exactSplitGames: { train: 0, val: 0, test: 0 },
    };

    const t0 = Date.now();
    for (let fi = 0; fi < files.length; fi++) {
        const file = files[fi];
        const raw = fs.readFileSync(path.join(logsDir, file), "utf8");
        const res = replayBgaLog(raw, { recordSteps: true });

        if (!res.steps || !res.expectedScores || res.expectedScores.length !== 4 || !res.header) {
            stats.skippedUnparseable++;
            continue;
        }

        const expected = res.expectedScores;
        const split = splitOfTableId(res.tableId);
        const splitKey = split === 0 ? "train" : split === 1 ? "val" : "test";

        // 判定该局所属质量分层 tier：
        //   0 = exact (ended-OK，4 人终局总分 100% 一致)
        //   1 = near  (跑完第 6 轮进入 ended，且 4 人最大分差 <= 2 VP)
        //   2 = prefix(中途中断，但已完整跑过 setup 阶段，仅取安全前缀轮次 round <= failRound - 1)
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
            // 裁掉报错当轮作为安全缓冲（例如 r=4 报错，只取第 1~3 轮已完整闭环的回合状态）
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

        // ---------------- A. 提取 DraftNet 与 PlacementNet 样本（全部 ~1,180 局 setup 零误差可用） ----------------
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
                // 仅收集开局初始摆放（或安全轮次内的免费摆放）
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

        // ---------------- B. 提取 TurnResidualNet 局面样本、对比负例与二期 Policy 动作样本 ----------------
        if (maxSafeTurnRound < 1) continue;

        // 为控制相关性与体积，每个完整回合结束时刻（endTurn 之前）采样一次全场 4 人状态（每局约 35~45 个关键回合检查点 -> 每局 ~150 条状态）
        let turnCheckpointIdx = 0;
        for (let si = 0; si < steps.length; si++) {
            const step = steps[si];
            const st = step.stateBefore;
            if (!st || st.phase !== "actions" || st.round < 1 || st.round > maxSafeTurnRound) continue;

            // 1. 回合终点状态采样：在 endTurn 执行前的干净回合终点（每隔 2 个回合采样一次全场 4 座，第 5~6 轮加密为每回合采样）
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

            // 2. 主行动起点：收集对比负例（防提前 pass）与二期 Policy 动作样本
            const isMainTurnStart =
                st.pending.length === 0 &&
                st.turn?.seat === step.seat &&
                !st.turn.mainActionDone &&
                !FREE.includes(step.move.t);

            if (isMainTurnStart) {
                const seat = step.seat;
                // 二期 Policy 样本：仅在 exact 局且隔步采集以保持文件紧凑
                if (tier === 0 && policyLines.length < 45000 && si % 3 === 0) {
                    const legalMain = getLegalMoves(st, seat).filter((m) => !FREE.includes(m.t));
                    if (legalMain.length >= 2) {
                        policyLines.push(JSON.stringify({
                            t: res.tableId,
                            sp: split,
                            r: st.round,
                            s: seat,
                            adv: Number(relAdv[seat].toFixed(2)),
                            chosen: step.move,
                            legalCount: legalMain.length,
                        }));
                    }
                }

                // 防离线盲区对比负采样（Section 3.3）：高分玩家 (>= 195 分) 在未真正 pass 的主行动起点
                if (
                    (tier === 0 || tier === 1) &&
                    expected[seat] >= 195 &&
                    step.move.t !== "pass" &&
                    si % 2 === 0
                ) {
                    // 寻找真人走完本回合的终点状态（向后扫描到本回合 endTurn 前的状态）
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
                            // 反例 1（必选）：揣着满手资源当场直接 pass！
                            const pm = passMoves[0];
                            try {
                                const afterPass = applyMove(st, seat, pm).state;
                                const passEnd = finishTurnHybrid(afterPass, seat, pm, null, OFFICIAL_ENHANCED_TUNED);
                                const posFeats = extractCommonFeatures(humanEndState, seat, scratchCommon);
                                negPosX.pushVector(posFeats);
                                const posBase = evaluateRelativeFast(humanEndState, seat, OFFICIAL_ENHANCED_TUNED);

                                const badFeats = extractCommonFeatures(passEnd, seat, scratchCommon);
                                negBadX.pushVector(badFeats);
                                const badBase = evaluateRelativeFast(passEnd, seat, OFFICIAL_ENHANCED_TUNED);

                                negF32.pushScalars(posBase, badBase, relAdv[seat]);
                                negI32.pushScalars(split, tier, st.round, 0);
                                negPairTotal++;
                            } catch {
                                // 忽略极个别异常分支
                            }
                        }

                        // 反例 2：同起点随机抽一条真人未选的非自由次优主行动（仅在终局冠军 >= 210 分回合采样）
                        if (expected[seat] >= 210) {
                            const altMain = legalHere.filter(
                                (m) => !FREE.includes(m.t) && m.t !== "pass" && m.t !== step.move.t,
                            );
                            if (altMain.length > 0) {
                                const pickIdx = ((si * 31 + seat * 7) >>> 0) % altMain.length;
                                const am = altMain[pickIdx];
                                try {
                                    const afterAlt = applyMove(st, seat, am).state;
                                    const altEnd = finishTurnHybrid(afterAlt, seat, am, null, OFFICIAL_ENHANCED_TUNED);
                                    const posFeats = extractCommonFeatures(humanEndState, seat, scratchCommon);
                                    negPosX.pushVector(posFeats);
                                    const posBase = evaluateRelativeFast(humanEndState, seat, OFFICIAL_ENHANCED_TUNED);

                                    const badFeats = extractCommonFeatures(altEnd, seat, scratchCommon);
                                    negBadX.pushVector(badFeats);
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

        if ((fi + 1) % 200 === 0 || fi + 1 === files.length) {
            const sec = ((Date.now() - t0) / 1000).toFixed(1);
            console.log(
                `[${fi + 1}/${files.length} ${sec}s] exact=${stats.exactGames} near=${stats.nearGames} prefix=${stats.prefixGames} | ` +
                `draft=${draftGroupTotal}(${draftCandTotal}) place=${placeGroupTotal}(${placeCandTotal}) turn=${turnSampleTotal} neg=${negPairTotal}`,
            );
        }
    }

    const manifest = {
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        contractVersion: CONTRACT_VERSION,
        dims: {
            common: COMMON_FEATURE_DIM,
            draft: DRAFT_FEATURE_DIM,
            place: PLACE_FEATURE_DIM,
        },
        counts: {
            draftGroups: draftGroupTotal,
            draftCandidates: draftCandTotal,
            placeGroups: placeGroupTotal,
            placeCandidates: placeCandTotal,
            turnSamples: turnSampleTotal,
            negPairs: negPairTotal,
            phase2ActionSamples: policyLines.length,
        },
        stats,
        files: {
            draftX: { name: "draft_x.f32", dtype: "float32", shape: [draftCandTotal, DRAFT_FEATURE_DIM] },
            draftGroupI32: { name: "draft_group.i32", dtype: "int32", shape: [draftGroupTotal, 5], columns: ["startOffset", "candCount", "chosenIdx", "split", "tier"] },
            draftGroupF32: { name: "draft_group.f32", dtype: "float32", shape: [draftGroupTotal, 2], columns: ["finalRelAdv", "won"] },
            placeX: { name: "place_x.f32", dtype: "float32", shape: [placeCandTotal, PLACE_FEATURE_DIM] },
            placeGroupI32: { name: "place_group.i32", dtype: "int32", shape: [placeGroupTotal, 5], columns: ["startOffset", "candCount", "chosenIdx", "split", "tier"] },
            placeGroupF32: { name: "place_group.f32", dtype: "float32", shape: [placeGroupTotal, 2], columns: ["finalRelAdv", "won"] },
            turnX: { name: "turn_x.f32", dtype: "float32", shape: [turnSampleTotal, COMMON_FEATURE_DIM] },
            turnF32: { name: "turn_meta.f32", dtype: "float32", shape: [turnSampleTotal, 3], columns: ["finalRelAdv", "baseRelEval", "residualTarget"] },
            turnI32: { name: "turn_info.i32", dtype: "int32", shape: [turnSampleTotal, 5], columns: ["split", "tier", "round", "seat", "won"] },
            negPosX: { name: "neg_pos_x.f32", dtype: "float32", shape: [negPairTotal, COMMON_FEATURE_DIM] },
            negBadX: { name: "neg_bad_x.f32", dtype: "float32", shape: [negPairTotal, COMMON_FEATURE_DIM] },
            negF32: { name: "neg_meta.f32", dtype: "float32", shape: [negPairTotal, 3], columns: ["posBaseRel", "badBaseRel", "humanFinalRelAdv"] },
            negI32: { name: "neg_info.i32", dtype: "int32", shape: [negPairTotal, 4], columns: ["split", "tier", "round", "kind"] },
        },
    };

    const rawOutputs: Array<{ name: string; data: Buffer }> = [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
        { name: "draft_x.f32", data: draftX.toBuffer() },
        { name: "draft_group.i32", data: draftGroupI32.toBuffer() },
        { name: "draft_group.f32", data: draftGroupF32.toBuffer() },
        { name: "place_x.f32", data: placeX.toBuffer() },
        { name: "place_group.i32", data: placeGroupI32.toBuffer() },
        { name: "place_group.f32", data: placeGroupF32.toBuffer() },
        { name: "turn_x.f32", data: turnX.toBuffer() },
        { name: "turn_meta.f32", data: turnF32.toBuffer() },
        { name: "turn_info.i32", data: turnI32.toBuffer() },
        { name: "neg_pos_x.f32", data: negPosX.toBuffer() },
        { name: "neg_bad_x.f32", data: negBadX.toBuffer() },
        { name: "neg_meta.f32", data: negF32.toBuffer() },
        { name: "neg_info.i32", data: negI32.toBuffer() },
    ];

    let rawTotalBytes = 0;
    for (const item of rawOutputs) {
        fs.writeFileSync(path.join(outDir, item.name), item.data);
        rawTotalBytes += item.data.length;
    }

    if (policyLines.length > 0) {
        const gzPolicy = zlib.gzipSync(Buffer.from(policyLines.join("\n") + "\n", "utf8"), { level: 6 });
        fs.writeFileSync(path.join(outDir, "phase2_actions.jsonl.gz"), gzPolicy);
    }

    const tarGz = createTarGz(rawOutputs);
    const tarGzPath = path.join(outDir, "bga-dataset.tar.gz");
    fs.writeFileSync(tarGzPath, tarGz);

    const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
    console.log(`\n✅ Dataset export finished in ${elapsed}s -> ${outDir}`);
    console.log(`   Raw binary total : ${(rawTotalBytes / 1024 / 1024).toFixed(2)} MB`);
    console.log(`   Colab bundle     : ${tarGzPath} (${(tarGz.length / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`   Summary          :`, JSON.stringify(manifest.counts));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("exportLogs.ts")) {
    main();
}
