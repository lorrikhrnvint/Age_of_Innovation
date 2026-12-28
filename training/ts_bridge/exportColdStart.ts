// 从 backups/aoi.sqlite 防污染提取《过去与未来》与基础局冷启动监督数据集：
//  1. 按 code 逐局 try/catch 只读查询 moves，安全跳过 SQLite 损坏页；
//  2. 强制剔除未完赛局、弃局、options.bots 作弊局、p.free 座位、船扩局 (shipsOf === true) 与民间派系局；
//  3. 严格分层防价值污染：
//     - Tier-A 价值 & 跨轮里程碑样本：仅取「4 人 + 无随机电脑 (RND) + 纯官方非 DIY」的高质量对抗局，
//       提取 512d 特征、TD(λ=0.85) 目标、终局五项分源拆解 [game_delta, area, science, resources, chrono] 及 R+1/R+2 跨轮里程碑；
//     - Tier-B 真人宏动作增量对比样本：仅取「纯官方非 DIY 局中终局 >= 95 分的真人座位 (!seat.bot)」，
//       提取真人实际回合 vs 同局面其他合法候选回合的 96d 增量特征对 (pos_96, neg_96)，预热 ActionPriorMLP；
//     - Tier-C 真人轮抽/未来人设置 & 落位对比样本：提取 232d 轮抽对与 80d 落位（含 chrono）对比对，预热 DraftNetExp / PlacementNetExp。
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
    DISCIPLINES, LAST_ROUND, activePalace, applyMove, createGame, expansionOf, getLegalMoves,
    incomeOf, shipsOf, validateMove,
    type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { convertPlans } from "../../packages/bot/src/search/convertPlan.ts";
import { FREE, MAX_TURN_STEPS, endsTurn, myMove, tryApply } from "../../packages/bot/src/search/turn.ts";
import { evaluate } from "../../packages/bot/src/evaluate/evaluate.ts";
import { OFFICIAL_ENHANCED_TUNED } from "../../packages/bot/src/weights/index.ts";
import { writeAoiwBundle, type NamedTensor } from "./exportBaseWeights.ts";
import {
    ACTION_PRIOR_DIM, DRAFT_EXP_DIM, PLACE_EXP_DIM, VALUE_FEATURE_DIM,
    encodeActionPrior96, encodeDraftExp232, encodePlaceExp80, encodeValue512,
} from "./schema.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

interface SavedSeatRow {
    seat: number;
    nickname: string;
    bot?: boolean;
    ai?: boolean;
    plus?: boolean;
    nn?: boolean;
    nnBase?: boolean;
}

function resolveDefaultDbPath(): string {
    const cliIdx = process.argv.indexOf("--db");
    if (cliIdx >= 0 && process.argv[cliIdx + 1]) return path.resolve(process.argv[cliIdx + 1]);
    const localDb = path.join(repoRoot, "backups/aoi.sqlite");
    if (fs.existsSync(localDb)) return localDb;
    const mainRepoDb = "/Users/tangqiuyuan/Desktop/Age_of_Innovation/backups/aoi.sqlite";
    if (fs.existsSync(mainRepoDb)) return mainRepoDb;
    throw new Error(`找不到 backups/aoi.sqlite，请通过 --db 指定路径`);
}

function computeIncomeScalar(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    const inc = incomeOf(p, state.options, state.bridges, state.hexes);
    const books = (inc.books?.gray ?? 0) + DISCIPLINES.reduce((s, d) => s + (inc.books?.[d] ?? 0), 0);
    return (inc.coins ?? 0) + (inc.tools ?? 0) * 2 + (inc.power ?? 0) * 0.5 + (inc.scholars ?? 0) * 3.5 + books * 2.5 + (inc.vp ?? 0) * 1.2;
}

function countOwnChronos(state: GameState, seat: Seat): number {
    let n = 0;
    for (const h of Object.values(state.hexes)) if (h.chrono === seat) n++;
    return n;
}

/** 用轻量贪心收尾模拟一个候选主行动走完本回合后的终点状态（供构造冷启动负例） */
function rolloutCandidateTurn(state: GameState, seat: Seat, firstMove: Move): GameState | null {
    let s = tryApply(state, seat, firstMove);
    if (s === null) return null;
    let last = firstMove;
    for (let step = 0; step < MAX_TURN_STEPS && !endsTurn(last) && myMove(s, seat); step++) {
        const legal = getLegalMoves(s, seat).filter((m) => !FREE.includes(m.t));
        if (legal.length === 0) break;
        if (legal.length === 1) {
            const next = tryApply(s, seat, legal[0]);
            if (!next) break;
            s = next;
            last = legal[0];
            continue;
        }
        let best: { st: GameState; mv: Move; v: number } | null = null;
        for (const m of legal.slice(0, 16)) {
            const next = tryApply(s, seat, m);
            if (!next) continue;
            const v = evaluate(next, seat, OFFICIAL_ENHANCED_TUNED).total;
            if (best === null || v > best.v) best = { st: next, mv: m, v };
        }
        if (!best) break;
        s = best.st;
        last = best.mv;
    }
    return s;
}

function main() {
    const dbPath = resolveDefaultDbPath();
    const outIdx = process.argv.indexOf("--out");
    const outPath = outIdx >= 0 && process.argv[outIdx + 1]
        ? path.resolve(process.argv[outIdx + 1])
        : path.join(repoRoot, "training/data/cold_start.bin");

    const db = new DatabaseSync(dbPath, { readOnly: true });
    const gameRows = db.prepare(
        "SELECT code, options, seed, seats, contract_version, abandoned_at FROM games",
    ).all() as Array<{
        code: string;
        options: string;
        seed: string;
        seats: string;
        contract_version: number;
        abandoned_at: string | null;
    }>;

    const selectMoves = db.prepare("SELECT seat, move FROM moves WHERE code = ? ORDER BY seq ASC");

    const stats = {
        totalRows: gameRows.length,
        corruptSkipped: 0,
        abandonedOrShortSkipped: 0,
        cheatBotsSkipped: 0,
        shipsOrCommSkipped: 0,
        diySkipped: 0,
        not4pOrMapSkipped: 0,
        replayErrorSkipped: 0,
        notEndedSkipped: 0,
        tierACompetitiveGames: 0,
        tierAExpGames: 0,
        tierABaseGames: 0,
        tierBHumanGamesWithRandom: 0,
        valueSamples: 0,
        priorPairs: 0,
        draftPairs: 0,
        placePairs: 0,
    };

    // 动态收集数组，最后拼成紧凑 Float32Array
    const valFeatChunks: Float32Array[] = [];
    const valMetaChunks: number[] = []; // [round, vp, isExp, weight, tdTarget, finalTotal] = 6 floats
    const valBreakChunks: number[] = []; // 5 floats: [gameDelta, area, science, resources, chrono]
    const valMileChunks: number[] = []; // 10 floats: R+1 (5) + R+2 (5)

    const priorPosChunks: Float32Array[] = [];
    const priorNegChunks: Float32Array[] = [];
    const priorWeightChunks: number[] = [];

    const draftPosChunks: Float32Array[] = [];
    const draftNegChunks: Float32Array[] = [];
    const draftWeightChunks: number[] = [];

    const placePosChunks: Float32Array[] = [];
    const placeNegChunks: Float32Array[] = [];
    const placeWeightChunks: number[] = [];

    // 确定性伪随机挑选负例
    let negRng = 135792468;
    const nextRand = () => {
        negRng = (negRng + 0x6d2b79f5) >>> 0;
        let t = Math.imul(negRng ^ (negRng >>> 15), negRng | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (const row of gameRows) {
        if (row.abandoned_at !== null) {
            stats.abandonedOrShortSkipped++;
            continue;
        }
        let options: SetupOptions;
        let seats: SavedSeatRow[];
        try {
            options = JSON.parse(row.options) as SetupOptions;
            seats = JSON.parse(row.seats) as SavedSeatRow[];
        } catch {
            stats.replayErrorSkipped++;
            continue;
        }

        if (options.playerCount !== 4 || options.mapId !== "aoi-base") {
            stats.not4pOrMapSkipped++;
            continue;
        }
        if (options.bots?.some((b) => b.freeResources === true || b.freeTracks === true)) {
            stats.cheatBotsSkipped++;
            continue;
        }
        if ((options.communityFactions?.length ?? 0) > 0 || (options.communityPalaces?.length ?? 0) > 0 || (options.customFactions?.length ?? 0) > 0) {
            stats.shipsOrCommSkipped++;
            continue;
        }
        if (options.diyBalance === true || options.diyTiles === true || (options.diyFactions && Object.keys(options.diyFactions).length > 0)) {
            stats.diySkipped++;
            continue;
        }

        let moveRows: Array<{ seat: number; move: string }>;
        try {
            moveRows = selectMoves.all(row.code) as Array<{ seat: number; move: string }>;
        } catch {
            stats.corruptSkipped++;
            continue;
        }
        if (moveRows.length < 150) {
            stats.abandonedOrShortSkipped++;
            continue;
        }

        let state: GameState;
        try {
            state = createGame(options, row.seed, row.contract_version);
        } catch {
            stats.replayErrorSkipped++;
            continue;
        }
        if (shipsOf(state)) {
            stats.shipsOrCommSkipped++;
            continue;
        }
        if (state.players.some((p) => p.free?.resources === true || p.free?.tracks === true)) {
            stats.cheatBotsSkipped++;
            continue;
        }

        const isExp = expansionOf(state);
        const hasRandomBot = seats.some((s) => s.bot === true && !s.ai && !s.plus && !s.nn && !s.nnBase);
        const humanSeats = new Set<number>(seats.filter((s) => s.bot !== true).map((s) => s.seat));

        // 暂存本局轨迹，等确认完赛后再入库
        interface TurnSnap {
            round: number;
            isRoundStart: boolean;
            state: GameState;
        }
        const snaps: TurnSnap[] = [];
        const roundStartMap = new Map<number, GameState>();

        const gameDraftPairs: Array<{ seat: number; pos: Float32Array; neg: Float32Array }> = [];
        const gamePlacePairs: Array<{ seat: number; pos: Float32Array; neg: Float32Array }> = [];
        const gamePriorPairs: Array<{ seat: number; pos: Float32Array; neg: Float32Array }> = [];

        // 记录真人当前正在进行的回合起点
        let pendingHumanTurn: {
            seat: Seat;
            startState: GameState;
            usedUnlock: boolean;
            usedConvert: boolean;
            mainMove: Move | null;
        } | null = null;

        let replayFailed = false;
        for (let stepIdx = 0; stepIdx < moveRows.length; stepIdx++) {
            const mr = moveRows[stepIdx];
            let mv: Move;
            try {
                mv = JSON.parse(mr.move) as Move;
            } catch {
                replayFailed = true;
                break;
            }
            const seat = mr.seat as Seat;

            // 1. 记录每轮首次进入 actions 阶段的轮首快照
            if (state.phase === "actions" && !roundStartMap.has(state.round)) {
                roundStartMap.set(state.round, state);
                snaps.push({ round: state.round, isRoundStart: true, state });
            }

            // 2. 真人开局轮抽 / 未来人设置 / 初始工坊 / 时间旅行落位对比对收集
            if (humanSeats.has(seat) && mv.t === "decide") {
                const ck = mv.choice.kind;
                if (ck === "draftPick" || ck === "futuristSetup" || (state.phase === "actions" && ck === "palaceTile")) {
                    const legals = getLegalMoves(state, seat).filter(
                        (m) => m.t === "decide" && m.choice.kind === ck && JSON.stringify(m) !== JSON.stringify(mv),
                    );
                    if (legals.length > 0) {
                        const pos = encodeDraftExp232(state, seat, mv);
                        const sampleCount = Math.min(3, legals.length);
                        for (let k = 0; k < sampleCount; k++) {
                            const alt = legals[Math.floor(nextRand() * legals.length)];
                            gameDraftPairs.push({ seat, pos, neg: encodeDraftExp232(state, seat, alt) });
                        }
                    }
                } else if ((ck === "initialWorkshop" || ck === "placeBuilding" || ck === "chrono") && !("skip" in mv.choice)) {
                    const legals = getLegalMoves(state, seat).filter(
                        (m) => m.t === "decide" && m.choice.kind === ck && !("skip" in m.choice) && JSON.stringify(m) !== JSON.stringify(mv),
                    );
                    if (legals.length > 0) {
                        const pos = encodePlaceExp80(state, seat, mv);
                        const sampleCount = Math.min(4, legals.length);
                        for (let k = 0; k < sampleCount; k++) {
                            const alt = legals[Math.floor(nextRand() * legals.length)];
                            gamePlacePairs.push({ seat, pos, neg: encodePlaceExp80(state, seat, alt) });
                        }
                    }
                }
            }

            // 3. 真人行动阶段宏回合跟踪
            if (state.phase === "actions" && state.pending.length === 0 && state.turn?.seat === seat && humanSeats.has(seat)) {
                if (!state.turn.mainActionDone && pendingHumanTurn === null) {
                    pendingHumanTurn = {
                        seat,
                        startState: state,
                        usedUnlock: false,
                        usedConvert: false,
                        mainMove: null,
                    };
                }
                if (pendingHumanTurn && pendingHumanTurn.seat === seat) {
                    if (mv.t === "unlock") pendingHumanTurn.usedUnlock = true;
                    else if (mv.t === "convert" || mv.t === "sacrificePower") pendingHumanTurn.usedConvert = true;
                    else if (pendingHumanTurn.mainMove === null && mv.t !== "endTurn") {
                        pendingHumanTurn.mainMove = mv;
                    }
                }
            }

            if (validateMove(state, seat, mv) !== null) {
                replayFailed = true;
                break;
            }
            const prevTurnSeat = state.turn?.seat;
            state = applyMove(state, seat, mv).state;

            // 回合结束时保存盘面快照 & 构造真人宏动作正负对
            if (mv.t === "endTurn" && state.phase === "actions") {
                snaps.push({ round: state.round, isRoundStart: false, state });
                if (pendingHumanTurn && pendingHumanTurn.seat === prevTurnSeat && pendingHumanTurn.mainMove !== null) {
                    const st0 = pendingHumanTurn.startState;
                    const chosenMain = pendingHumanTurn.mainMove;
                    const posFeat = encodeActionPrior96(
                        st0, prevTurnSeat, chosenMain, state, pendingHumanTurn.usedUnlock, pendingHumanTurn.usedConvert,
                    );
                    const rawLegals = getLegalMoves(st0, prevTurnSeat).filter((m) => !FREE.includes(m.t) && m.t !== "endTurn");
                    const convLegals = convertPlans(st0, prevTurnSeat, getLegalMoves(st0, prevTurnSeat));
                    const alts: Array<{ action: Move; end: GameState; conv: boolean }> = [];
                    for (const m of rawLegals) {
                        if (JSON.stringify(m) === JSON.stringify(chosenMain)) continue;
                        const end = rolloutCandidateTurn(st0, prevTurnSeat, m);
                        if (end) alts.push({ action: m, end, conv: false });
                        if (alts.length >= 10) break;
                    }
                    for (const cp of convLegals.slice(0, 4)) {
                        if (JSON.stringify(cp.plan.action) === JSON.stringify(chosenMain)) continue;
                        const end = rolloutCandidateTurn(cp.ready, prevTurnSeat, cp.plan.action);
                        if (end) alts.push({ action: cp.plan.action, end, conv: true });
                    }
                    if (alts.length > 0) {
                        const nNeg = Math.min(4, alts.length);
                        for (let k = 0; k < nNeg; k++) {
                            const pick = alts[Math.floor(nextRand() * alts.length)];
                            const negFeat = encodeActionPrior96(st0, prevTurnSeat, pick.action, pick.end, false, pick.conv);
                            gamePriorPairs.push({ seat: prevTurnSeat, pos: posFeat, neg: negFeat });
                        }
                    }
                    pendingHumanTurn = null;
                }
            } else if (state.turn?.seat !== pendingHumanTurn?.seat && state.pending.length === 0) {
                pendingHumanTurn = null;
            }
        }

        if (replayFailed) {
            stats.replayErrorSkipped++;
            continue;
        }
        if (state.phase !== "ended" || state.finalScores === null) {
            stats.notEndedSkipped++;
            continue;
        }

        const finals = state.finalScores;
        const scoreBySeat = [0, 1, 2, 3].map((s) => finals.find((f) => f.seat === s)?.total ?? state.players[s].vp);
        const tableMean = scoreBySeat.reduce((a, b) => a + b, 0) / 4;

        // ---------------- Tier-A：无随机电脑的 4 人正式对抗局 -> 价值 & 跨轮里程碑样本 ----------------
        if (!hasRandomBot) {
            stats.tierACompetitiveGames++;
            if (isExp) stats.tierAExpGames++;
            else stats.tierABaseGames++;

            // 筛选未 pass 的有效盘面（与 AoI-Value 训练分布严格对齐）
            for (let s = 0; s < 4; s++) {
                const seatSnaps = snaps.filter((sn) => sn.state.phase === "actions" && !sn.state.players[s].passed);
                if (seatSnaps.length === 0) continue;
                const fs = finals.find((f) => f.seat === s)!;
                const finalTotal = fs.total;
                const bGame = fs.breakdown.game ?? finalTotal;
                const bArea = fs.breakdown.area ?? 0;
                const bSci = fs.breakdown.science ?? 0;
                const bRes = fs.breakdown.resources ?? 0;
                const bChrono = fs.breakdown.chrono ?? 0;

                // TD(λ=0.85) 后向递推：由于冷启动阶段网络初始为 NN-Base，真实轨迹末锚定 finalTotal
                // 对轨迹上的每一步构造指数加权多步目标（后期步直通终局真实分，前期步平滑过渡）
                const T = seatSnaps.length;
                const encodedList = seatSnaps.map((sn) => ({
                    snap: sn,
                    enc: encodeValue512(sn.state, s as Seat),
                }));

                let gNext = finalTotal;
                const lambda = 0.85;
                for (let t = T - 1; t >= 0; t--) {
                    const { snap, enc } = encodedList[t];
                    // 用终局真实分做无偏多步锚定（自对弈循环中再叠加神经网络 Bootstrap）
                    const gNow = t === T - 1 ? finalTotal : (1 - lambda) * finalTotal + lambda * gNext;
                    gNext = gNow;

                    const baseWeight = (snap.isRoundStart ? 2.2 : 1.0) * (isExp ? 2.0 : 1.0);
                    valFeatChunks.push(enc.features);
                    valMetaChunks.push(enc.round, enc.vp, isExp ? 1 : 0, baseWeight, gNow, finalTotal);
                    valBreakChunks.push(
                        (bGame - enc.vp) / 20,
                        bArea / 18,
                        bSci / 24,
                        bRes / 10,
                        bChrono / 15,
                    );

                    // R+1 与 R+2 跨轮里程碑真实标签
                    const curChronos = countOwnChronos(snap.state, s as Seat);
                    for (const horizon of [1, 2] as const) {
                        const targetR = snap.round + horizon;
                        const futureState = roundStartMap.get(targetR) ?? state;
                        const fp = futureState.players[s];
                        const fInc = targetR <= LAST_ROUND ? computeIncomeScalar(futureState, s as Seat) / 25 : computeIncomeScalar(state, s as Seat) / 25;
                        const fPal = activePalace(fp) !== null || fp.buildingsLeft.palace === 0 ? 1 : 0;
                        const fCities = fp.cityTiles.length / 4;
                        const fInnovs = fp.innovations.length / 3;
                        const fChronos = countOwnChronos(futureState, s as Seat);
                        const resolvedRatio = curChronos > 0 ? Math.max(0, (curChronos - fChronos) / curChronos) : 1.0;
                        valMileChunks.push(fInc, fPal, fCities, fInnovs, resolvedRatio);
                    }
                    stats.valueSamples++;
                }
            }
        } else if (humanSeats.size > 0) {
            stats.tierBHumanGamesWithRandom++;
        }

        // ---------------- Tier-B & Tier-C：高质量真人座位 -> 动作先验、轮抽与落位对比样本 ----------------
        const expBoost = isExp ? 1.5 : 0.8;
        for (const pair of gamePriorPairs) {
            const sc = scoreBySeat[pair.seat];
            if (sc < 95) continue; // 过滤消极/挂机低分真人局
            const w = expBoost * Math.max(0.5, Math.min(2.5, 1.0 + (sc - Math.max(115, tableMean)) / 30));
            priorPosChunks.push(pair.pos);
            priorNegChunks.push(pair.neg);
            priorWeightChunks.push(w);
            stats.priorPairs++;
        }
        for (const pair of gameDraftPairs) {
            const sc = scoreBySeat[pair.seat];
            if (sc < 95) continue;
            const w = expBoost * Math.max(0.5, Math.min(2.5, 1.0 + (sc - Math.max(115, tableMean)) / 30));
            draftPosChunks.push(pair.pos);
            draftNegChunks.push(pair.neg);
            draftWeightChunks.push(w);
            stats.draftPairs++;
        }
        for (const pair of gamePlacePairs) {
            const sc = scoreBySeat[pair.seat];
            if (sc < 95) continue;
            const w = expBoost * Math.max(0.5, Math.min(2.5, 1.0 + (sc - Math.max(115, tableMean)) / 30));
            placePosChunks.push(pair.pos);
            placeNegChunks.push(pair.neg);
            placeWeightChunks.push(w);
            stats.placePairs++;
        }
    }

    db.close();

    const packRows = (rows: Float32Array[], dim: number): Float32Array => {
        const out = new Float32Array(rows.length * dim);
        for (let i = 0; i < rows.length; i++) out.set(rows[i], i * dim);
        return out;
    };

    const tensors: NamedTensor[] = [
        { name: "value.features", shape: [stats.valueSamples, VALUE_FEATURE_DIM], data: packRows(valFeatChunks, VALUE_FEATURE_DIM) },
        { name: "value.meta", shape: [stats.valueSamples, 6], data: Float32Array.from(valMetaChunks) },
        { name: "value.breakdown", shape: [stats.valueSamples, 5], data: Float32Array.from(valBreakChunks) },
        { name: "value.milestones", shape: [stats.valueSamples, 10], data: Float32Array.from(valMileChunks) },
        { name: "prior.pos", shape: [stats.priorPairs, ACTION_PRIOR_DIM], data: packRows(priorPosChunks, ACTION_PRIOR_DIM) },
        { name: "prior.neg", shape: [stats.priorPairs, ACTION_PRIOR_DIM], data: packRows(priorNegChunks, ACTION_PRIOR_DIM) },
        { name: "prior.weight", shape: [stats.priorPairs], data: Float32Array.from(priorWeightChunks) },
        { name: "draft.pos", shape: [stats.draftPairs, DRAFT_EXP_DIM], data: packRows(draftPosChunks, DRAFT_EXP_DIM) },
        { name: "draft.neg", shape: [stats.draftPairs, DRAFT_EXP_DIM], data: packRows(draftNegChunks, DRAFT_EXP_DIM) },
        { name: "draft.weight", shape: [stats.draftPairs], data: Float32Array.from(draftWeightChunks) },
        { name: "place.pos", shape: [stats.placePairs, PLACE_EXP_DIM], data: packRows(placePosChunks, PLACE_EXP_DIM) },
        { name: "place.neg", shape: [stats.placePairs, PLACE_EXP_DIM], data: packRows(placeNegChunks, PLACE_EXP_DIM) },
        { name: "place.weight", shape: [stats.placePairs], data: Float32Array.from(placeWeightChunks) },
    ];

    writeAoiwBundle(outPath, tensors, stats);
    const reportPath = outPath.replace(/\.bin$/, "_report.json");
    fs.writeFileSync(reportPath, JSON.stringify(stats, null, 2), "utf8");
    console.log(`[exportColdStart] Done! Stats:\n${JSON.stringify(stats, null, 2)}`);
    console.log(`[exportColdStart] Bundle size: ${(fs.statSync(outPath).size / (1024 * 1024)).toFixed(2)} MB -> ${outPath}`);
}

main();
