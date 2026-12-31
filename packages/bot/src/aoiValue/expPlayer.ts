// 《过去与未来》扩展神经网络纯 TS 玩家（NN-Exp）：
//  1. 复用冻结 AoI-Value (td50 + td52) 392d 价值基线 + 112d×2 隐层，叠加训练好的 ResTower 残差塔 (736 -> 256 -> 128 -> 1)
//     - 纯基础局：resGateBase = 0.05（与训练门禁完全一致，零遗忘且略有增益）
//     - 扩展局：resScaleExp = 0.35（掌握时间旅行、解锁、6 扩展派系、3 扩展宫殿与扩展机制）
//  2. 原子级 unlockPlans（评估 解锁 → [可选换资源] → 重开行动 → 回合末）与扩展 power5ToBook 转换
//  3. DraftNetExp (232d，含未来人 24 种开局摆法) + PlacementNetExp (80d，含时间旅行落格) 全流程开局接管
//  4. 非 4p / 非支持地图平滑退回 AI+，船扩局由 players.ts 自动委派给船扩补丁版，绝不崩溃
import {
    DISCIPLINES, LAST_ROUND, expansionOf, getLegalMoves, largestArea, pickRandomMove,
    shipsOf, terrainDistance, validateMove,
    type Discipline, type GameState, type Move, type Seat,
} from "@aoi/engine/aoi";
import { evaluate, scoresNow } from "../evaluate/evaluate.js";
import type { Weights } from "../evaluate/weights.js";
import { CompiledMlp, type MlpNetSpec } from "../model/nnMath.js";
import { createNeuralSetupPicker, getDefaultNeuralBundle } from "../model/index.js";
import type { Player } from "../player.js";
import { convertPlans, type Plan } from "../search/convertPlan.js";
import { FREE, MAX_TURN_STEPS, endsTurn, myMove, tryApply } from "../search/turn.js";
import { pickBestTurn, type TurnScored } from "../search/turnAhead.js";
import type { SetupPicker } from "../setup/bpPick.js";
import type { BpTable } from "../setup/bpRates.js";
import { OFFICIAL_ENHANCED_TUNED } from "../weights/index.js";
import rawExpBundle from "../weights/aoiExpBundle.json" with { type: "json" };
import {
    fastForwardToActionsPhase, projectPassedToNextRound, settlePendingOpponentLeeches, toAoiValueBoard,
} from "./adapter.js";
import {
    ACTION_PRIOR_DIM, DRAFT_EXP_DIM, PLACE_EXP_DIM, VALUE_FEATURE_DIM,
    encodeActionPrior96, encodeDraftExp232, encodePlaceExp80, encodeValue512WithBoard,
} from "./expFeatures.js";
import { lastRoundCleanupAoiValue } from "./hybrid.js";
import { isWastedShipMove } from "./shipsValue.js";
import {
    getDefaultAoiValueModels, predictAoiValueWithHidden, type CompiledAoiValueModel,
} from "./predict.js";

export interface ExpBundleSpec {
    formatVersion: number;
    trainedAt?: string;
    generation?: number;
    resGateBase: number;
    resScaleExp: number;
    resTower: MlpNetSpec;
    actionPriorNet: MlpNetSpec;
    draftNetExp?: MlpNetSpec;
    placementNetExp?: MlpNetSpec;
}

export interface CompiledExpBundle {
    readonly generation: number;
    readonly resGateBase: number;
    readonly resScaleExp: number;
    readonly resTower: CompiledMlp;
    readonly actionPriorNet: CompiledMlp;
    readonly draftNetExp: CompiledMlp | null;
    readonly placementNetExp: CompiledMlp | null;
}

export function compileExpBundle(spec: ExpBundleSpec): CompiledExpBundle {
    return {
        generation: spec.generation ?? 1,
        resGateBase: spec.resGateBase ?? 0.0,
        resScaleExp: spec.resScaleExp ?? 0.35,
        resTower: new CompiledMlp(spec.resTower),
        actionPriorNet: new CompiledMlp(spec.actionPriorNet),
        draftNetExp: spec.draftNetExp ? new CompiledMlp(spec.draftNetExp) : null,
        placementNetExp: spec.placementNetExp ? new CompiledMlp(spec.placementNetExp) : null,
    };
}

let cachedExpBundle: CompiledExpBundle | null = null;

export function getDefaultExpBundle(): CompiledExpBundle {
    if (cachedExpBundle === null) {
        cachedExpBundle = compileExpBundle(rawExpBundle as unknown as ExpBundleSpec);
    }
    return cachedExpBundle;
}

export const NN_EXP_OPP_WEIGHT = 0.28;

const scratchFeat512 = new Float32Array(VALUE_FEATURE_DIM);
const scratchResIn = new Float32Array(VALUE_FEATURE_DIM + 112 + 112);
const scratchPrior96 = new Float32Array(ACTION_PRIOR_DIM);
const scratchDraft232 = new Float32Array(DRAFT_EXP_DIM);
const scratchPlace80 = new Float32Array(PLACE_EXP_DIM);

/**
 * 预测单座位终局总分（与 C++ NeuralModel::predict_seat_total_vp 严格对齐）：
 *   V_base(392d) + gate * clamp(20 * ResTower([x512, h50, h52]), -65, +65)
 */
export function predictExpSeatTotalVp(
    x512: Float32Array,
    round: number,
    vp: number,
    isExpansion: boolean,
    aoiModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    expBundle: CompiledExpBundle = getDefaultExpBundle(),
): number {
    const { value: basePred, h50, h52 } = predictAoiValueWithHidden({ round, vp, features: x512 }, aoiModels);
    const gate = isExpansion ? expBundle.resScaleExp : expBundle.resGateBase;
    if (Math.abs(gate) < 1e-8) return basePred;

    scratchResIn.set(x512, 0);
    scratchResIn.set(h50, 512);
    scratchResIn.set(h52, 624);
    const deltaRaw = expBundle.resTower.forward(scratchResIn)[0];
    let deltaVp = 20.0 * deltaRaw;
    if (deltaVp > 65.0) deltaVp = 65.0;
    else if (deltaVp < -65.0) deltaVp = -65.0;
    return basePred + gate * deltaVp;
}

function relativeFinalScore(state: GameState, seat: Seat, oppWeight: number): number | null {
    const scores = scoresNow(state);
    const n = scores.length;
    if (n < 2 || n > 5) return null;
    const my = scores[seat] ?? 0;
    if (oppWeight === 0) return my;
    let oppSum = 0;
    for (let i = 0; i < n; i++) if (i !== seat) oppSum += scores[i];
    return my - oppWeight * (oppSum / (n - 1));
}

/**
 * 评估当前盘面对 seat 的相对价值：V(seat) - oppWeight * mean(V(opponents))
 * 严格对齐 C++ evaluate_state_all_4 / hybrid.ts（含跨轮投影、R6 精确终局分、对手挂起吸能模拟）。
 */
export function evaluateExpRelative(
    state: GameState,
    seat: Seat,
    aoiModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    expBundle: CompiledExpBundle = getDefaultExpBundle(),
    oppWeight = NN_EXP_OPP_WEIGHT,
): number | null {
    if (state.phase === "ended") return relativeFinalScore(state, seat, oppWeight);
    let cur = (state.phase === "scienceBonus" || state.phase === "income")
        ? fastForwardToActionsPhase(state)
        : state;
    if (cur.phase === "ended") return relativeFinalScore(cur, seat, oppWeight);

    const n = cur.players.length;
    const supportedMap = cur.options.mapId === "aoi-base" || cur.options.mapId === "aoi-small";
    if (n < 2 || n > 5 || !supportedMap || cur.phase !== "actions") return null;

    if (oppWeight > 0 && cur.pending.length > 0 && cur.pending[0].kind === "leech" && cur.pending[0].seat !== seat) {
        cur = settlePendingOpponentLeeches(cur, seat);
    }

    const isExp = expansionOf(cur);
    try {
        if (oppWeight === 0) {
            if (!cur.players[seat].passed) {
                const activeBoard = toAoiValueBoard(cur, { raw: true });
                if (activeBoard === null) return null;
                const areas = isExp ? cur.players.map((pl) => largestArea(cur, pl.seat)) : [];
                const enc = encodeValue512WithBoard(cur, seat, activeBoard, areas, scratchFeat512);
                const pred = predictExpSeatTotalVp(enc.features, enc.round, enc.vp, isExp, aoiModels, expBundle);
                return Number.isFinite(pred) ? pred : null;
            }
            if (cur.round >= LAST_ROUND) {
                const scores = scoresNow(cur);
                return scores.length === n ? (scores[seat] ?? null) : null;
            }
            const projState = projectPassedToNextRound(cur);
            const projBoard = toAoiValueBoard(projState, { raw: true });
            if (projBoard === null) return null;
            const projAreas = isExp ? projState.players.map((pl) => largestArea(projState, pl.seat)) : [];
            const enc = encodeValue512WithBoard(projState, seat, projBoard, projAreas, scratchFeat512);
            const pred = predictExpSeatTotalVp(enc.features, enc.round, enc.vp, isExp, aoiModels, expBundle);
            return Number.isFinite(pred) ? pred : null;
        }

        const anyActive = cur.players.some((p) => !p.passed);
        const anyPassed = cur.players.some((p) => p.passed);

        const activeBoard = anyActive ? toAoiValueBoard(cur, { raw: true }) : null;
        if (anyActive && activeBoard === null) return null;
        const activeAreas = (anyActive && isExp) ? cur.players.map((pl) => largestArea(cur, pl.seat)) : [];

        let projState: GameState | null = null;
        let projBoard: ReturnType<typeof toAoiValueBoard> = null;
        let projAreas: number[] = [];
        let r6Scores: number[] | null = null;
        if (anyPassed) {
            if (cur.round < LAST_ROUND) {
                projState = projectPassedToNextRound(cur);
                projBoard = toAoiValueBoard(projState, { raw: true });
                if (projBoard === null) return null;
                if (isExp) projAreas = projState.players.map((pl) => largestArea(projState!, pl.seat));
            } else {
                r6Scores = scoresNow(cur);
                if (r6Scores.length !== n) return null;
            }
        }

        let myPred = 0;
        let oppSum = 0;
        for (let i = 0; i < n; i++) {
            let pred: number;
            if (cur.players[i].passed) {
                if (cur.round < LAST_ROUND) {
                    const enc = encodeValue512WithBoard(projState!, i as Seat, projBoard!, projAreas, scratchFeat512);
                    pred = predictExpSeatTotalVp(enc.features, enc.round, enc.vp, isExp, aoiModels, expBundle);
                } else {
                    pred = r6Scores![i];
                }
            } else {
                const enc = encodeValue512WithBoard(cur, i as Seat, activeBoard!, activeAreas, scratchFeat512);
                pred = predictExpSeatTotalVp(enc.features, enc.round, enc.vp, isExp, aoiModels, expBundle);
            }
            if (!Number.isFinite(pred)) return null;
            if (i === seat) myPred = pred;
            else oppSum += pred;
        }
        return oppWeight === 0 ? myPred : myPred - oppWeight * (oppSum / (n - 1));
    } catch {
        return null;
    }
}

/** NN-Exp 开局与建筑落位选择器：DraftNetExp (232d) + PlacementNetExp (80d)，未知决策平滑退回默认开局器 */
export function createExpSetupPicker(
    getExpBundle: () => CompiledExpBundle = getDefaultExpBundle,
    bpTable: BpTable | null = null,
): SetupPicker {
    const fallback = createNeuralSetupPicker(getDefaultNeuralBundle, bpTable);
    return (state, seat, moves, random) => {
        if (moves.length === 0) return null;
        const first = moves[0];
        if (first.t !== "decide") return null;
        const kind = first.choice.kind;
        const expBundle = getExpBundle();

        if ((kind === "draftPick" || kind === "palaceTile" || kind === "futuristSetup") && expBundle.draftNetExp) {
            let bestScore = -Infinity;
            let bestMoves: Move[] = [];
            for (const m of moves) {
                if (m.t !== "decide") continue;
                const sc = expBundle.draftNetExp.forward(encodeDraftExp232(state, seat, m, scratchDraft232))[0];
                if (sc > bestScore + 1e-6) {
                    bestScore = sc;
                    bestMoves = [m];
                } else if (sc >= bestScore - 1e-6) {
                    bestMoves.push(m);
                }
            }
            if (bestMoves.length > 0) return bestMoves[Math.floor(random() * bestMoves.length)];
        }

        if ((kind === "initialWorkshop" || kind === "placeBuilding") && expBundle.placementNetExp) {
            let bestScore = -Infinity;
            let bestMoves: Move[] = [];
            for (const m of moves) {
                if (m.t !== "decide") continue;
                if ("skip" in m.choice) continue;
                const sc = expBundle.placementNetExp.forward(encodePlaceExp80(state, seat, m, scratchPlace80))[0];
                if (sc > bestScore + 1e-6) {
                    bestScore = sc;
                    bestMoves = [m];
                } else if (sc >= bestScore - 1e-6) {
                    bestMoves.push(m);
                }
            }
            if (bestMoves.length > 0) return bestMoves[Math.floor(random() * bestMoves.length)];
        }

        return fallback(state, seat, moves, random);
    };
}

const DET_ZERO = () => 0;

/** 扩展局补充 5 能量换 1 书（含先爆碗 II 能量）解锁的新书本行动 / 创新板块方案 */
function power5ToBookPlans(
    state: GameState,
    seat: Seat,
    legalNow: readonly Move[],
): { plan: Plan; ready: GameState }[] {
    if (!expansionOf(state)) return [];
    const p = state.players[seat];
    const liquidPower = p.power[2] + Math.floor(p.power[1] / 2);
    if (liquidPower < 5) return [];

    const nowKeys = new Set(legalNow.map((m) => JSON.stringify(m)));
    const out: { plan: Plan; ready: GameState }[] = [];
    const seenAct = new Set<string>();

    const sac = Math.max(0, 5 - p.power[2]);
    let baseReady: GameState | null = state;
    const prefixSteps: Move[] = [];
    if (sac > 0) {
        const sm: Move = { t: "sacrificePower", times: sac };
        if (validateMove(state, seat, sm) !== null) return [];
        baseReady = tryApply(state, seat, sm);
        if (baseReady === null) return [];
        prefixSteps.push(sm);
    }

    for (const color of DISCIPLINES as readonly Discipline[]) {
        const convMove: Move = { t: "convert", conversion: "power5ToBook", times: 1, color };
        if (validateMove(baseReady, seat, convMove) !== null) continue;
        const ready = tryApply(baseReady, seat, convMove);
        if (ready === null) continue;
        for (const m of getLegalMoves(ready, seat)) {
            if (m.t !== "bookAction" && m.t !== "developInnovation") continue;
            const k = JSON.stringify(m);
            if (nowKeys.has(k)) continue;
            const dedupKey = m.t === "bookAction" ? `ba:${m.id}:${m.hex ?? "-"}` : `inn:${m.tile}`;
            if (seenAct.has(dedupKey)) continue;
            seenAct.add(dedupKey);
            out.push({ plan: { steps: [...prefixSteps, convMove], action: m }, ready });
            if (out.length >= 4) return out;
        }
    }
    return out;
}

function finishTurnExp(
    state: GameState,
    seat: Seat,
    last: Move,
    weights: Weights,
    setupSubPicker: SetupPicker,
    aoiModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel],
    expBundle: CompiledExpBundle,
): GameState {
    let s = state;
    let move = last;
    for (let step = 0; step < MAX_TURN_STEPS && !endsTurn(move) && myMove(s, seat); step++) {
        const nonFree = getLegalMoves(s, seat).filter((m) => !FREE.includes(m.t));
        if (nonFree.length === 0) break;
        if (nonFree.length === 1) {
            const only = tryApply(s, seat, nonFree[0]);
            if (only === null) break;
            s = only;
            move = nonFree[0];
            continue;
        }
        const sub = setupSubPicker(s, seat, nonFree, DET_ZERO);
        if (sub !== null) {
            const next = tryApply(s, seat, sub);
            if (next !== null) {
                s = next;
                move = sub;
                continue;
            }
        }

        // 高分支子决策（如 3 把免费铲子 80+ 变体）：与 C++ finish_turn_rollout 对齐，先用 ActionPriorNet / PlacementNetExp 筛 Top-8
        let evalMoves: readonly Move[] = nonFree;
        if (nonFree.length > 10) {
            const ranked: { m: Move; sc: number }[] = [];
            const p0 = s.players[seat];
            const pendSpades = s.pending[0]?.kind === "spades" ? s.pending[0].spades : 0;
            for (const m of nonFree) {
                if (m.t === "decide" && m.choice.kind === "spades" && !("skip" in m.choice)) {
                    const ch = m.choice;
                    if ((ch.toHome === true || ch.use !== undefined) && !ch.build) {
                        const dist = terrainDistance(s.hexes[ch.hex].terrain, p0.homeTerrain);
                        if (dist <= pendSpades) continue;
                    }
                }
                let sc = 0;
                if (m.t === "decide" && m.choice.kind === "chrono" && !("skip" in m.choice) && expBundle.placementNetExp) {
                    sc = expBundle.placementNetExp.forward(encodePlaceExp80(s, seat, m, scratchPlace80))[0];
                } else {
                    const nxt = tryApply(s, seat, m);
                    if (nxt === null) continue;
                    sc = expBundle.actionPriorNet.forward(encodeActionPrior96(s, seat, m, nxt, false, false, scratchPrior96))[0]
                        + (nxt.players[seat].vp - p0.vp) * 0.25;
                    if (m.t === "decide" && m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build) sc += 1.5;
                }
                ranked.push({ m, sc });
            }
            ranked.sort((a, b) => b.sc - a.sc);
            evalMoves = ranked.slice(0, 8).map((x) => x.m);
        }

        let best: { state: GameState; move: Move; value: number } | null = null;
        for (const m of evalMoves) {
            const next = tryApply(s, seat, m);
            if (next === null) continue;
            // 回合内中间子决策仅评估本座（提速 ~3x），回合末候选精排仍保持完整 4 座 oppWeight=0.28
            let val = evaluateExpRelative(next, seat, aoiModels, expBundle, 0);
            if (val === null || !Number.isFinite(val)) val = evaluate(next, seat, weights).total;
            if (m.t === "decide" && m.choice.kind === "chrono" && !("skip" in m.choice) && expBundle.placementNetExp) {
                val += 0.15 * expBundle.placementNetExp.forward(encodePlaceExp80(s, seat, m, scratchPlace80))[0];
            }
            if (best === null || val > best.value) best = { state: next, move: m, value: val };
        }
        if (best === null) break;
        s = best.state;
        move = best.move;
    }
    return s;
}

function matchesUnlockedSpace(unlockMove: Extract<Move, { t: "unlock" }>, act: Move): boolean {
    const sp = unlockMove.space;
    if (sp.kind === "power") return act.t === "powerAction" && act.id === sp.id;
    if (sp.kind === "book") return act.t === "bookAction" && act.id === sp.id;
    return act.t === "specialAction" && act.source === sp.source;
}

export interface RolledExpCandidate {
    move: Move;
    action: Move;
    converts: boolean;
    endState: GameState;
}

/**
 * 使用权威 TS 规则引擎将当前所有合法宏回合候选（直接行动 + convertPlans + power5ToBook + 原子 unlockPlans）
 * 推演至回合终点，供纯 TS NN-Exp 与 C++ HexGNN-V2 批量估值轨道复用。
 */
export function expandTurnCandidatesExp(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker: SetupPicker = createExpSetupPicker(),
    aoiModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    expBundle: CompiledExpBundle = getDefaultExpBundle(),
): RolledExpCandidate[] {
    const rolled: RolledExpCandidate[] = [];
    const filterShips = shipsOf(state);
    const directRaw = moves.filter((m) => !FREE.includes(m.t));
    const directFiltered = filterShips
        ? directRaw.filter((m) => !isWastedShipMove(state, seat, m))
        : directRaw;
    const directList = directFiltered.length > 0 ? directFiltered : (directRaw.length > 0 ? directRaw : moves);

    // 同一书本行动 / 创新板块的不同付书颜色组合最多保留 2 种（与 C++ max_book_splits=2 对齐）
    const bookActCounts = new Map<string, number>();
    const innovCounts = new Map<string, number>();

    for (const mv of directList) {
        if (mv.t === "bookAction") {
            const k = `${mv.id}:${mv.hex ?? "-"}`;
            const c = bookActCounts.get(k) ?? 0;
            if (c >= 2) continue;
            bookActCounts.set(k, c + 1);
        } else if (mv.t === "developInnovation") {
            const c = innovCounts.get(mv.tile) ?? 0;
            if (c >= 2) continue;
            innovCounts.set(mv.tile, c + 1);
        }
        const next = tryApply(state, seat, mv);
        if (next === null) continue;
        const endState = finishTurnExp(next, seat, mv, weights, setupSubPicker, aoiModels, expBundle);
        rolled.push({ move: mv, action: mv, converts: false, endState });
    }

    if (state.pending.length === 0 && state.turn?.seat === seat && !state.turn.mainActionDone) {
        const cplans = [
            ...convertPlans(state, seat, moves),
            ...power5ToBookPlans(state, seat, moves),
        ];
        for (const { plan, ready } of cplans) {
            if (filterShips && isWastedShipMove(ready, seat, plan.action)) continue;
            const next = tryApply(ready, seat, plan.action);
            if (next === null) continue;
            const endState = finishTurnExp(next, seat, plan.action, weights, setupSubPicker, aoiModels, expBundle);
            rolled.push({ move: plan.steps[0], action: plan.action, converts: true, endState });
        }

        // 原子 unlockPlans：unlock(space) -> [可选 convertPlans] -> 重开行动 -> 回合末
        const p = state.players[seat];
        if (p.unlocks > 0 && state.turn.unlockUsed !== true) {
            for (const mv of moves) {
                if (mv.t !== "unlock") continue;
                const afterU = tryApply(state, seat, mv);
                if (afterU === null) continue;
                const uLegals = getLegalMoves(afterU, seat);
                let emitted = 0;
                for (const act of uLegals) {
                    if (!matchesUnlockedSpace(mv, act)) continue;
                    if (filterShips && isWastedShipMove(afterU, seat, act)) continue;
                    const next = tryApply(afterU, seat, act);
                    if (next === null) continue;
                    const endState = finishTurnExp(next, seat, act, weights, setupSubPicker, aoiModels, expBundle);
                    rolled.push({ move: mv, action: act, converts: true, endState });
                    emitted++;
                    if (emitted >= 4) break;
                }
                if (emitted === 0) {
                    const uCplans = [
                        ...convertPlans(afterU, seat, uLegals),
                        ...power5ToBookPlans(afterU, seat, uLegals),
                    ];
                    for (const { plan, ready } of uCplans) {
                        if (!matchesUnlockedSpace(mv, plan.action)) continue;
                        if (filterShips && isWastedShipMove(ready, seat, plan.action)) continue;
                        const next = tryApply(ready, seat, plan.action);
                        if (next === null) continue;
                        const endState = finishTurnExp(next, seat, plan.action, weights, setupSubPicker, aoiModels, expBundle);
                        rolled.push({ move: mv, action: plan.action, converts: true, endState });
                        emitted++;
                        if (emitted >= 2) break;
                    }
                }
            }
        }
    }

    return rolled;
}

/** 对当前所有宏回合候选（直接行动 + convertPlans + power5ToBook + 原子 unlockPlans）走完回合并用 ResTower 估值 */
export function scoreTurnExp(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker: SetupPicker = createExpSetupPicker(),
    aoiModels: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    expBundle: CompiledExpBundle = getDefaultExpBundle(),
): TurnScored[] {
    const rolled = expandTurnCandidatesExp(state, seat, moves, weights, setupSubPicker, aoiModels, expBundle);
    if (rolled.length === 0) return [];

    return rolled.map((item) => {
        let val = evaluateExpRelative(item.endState, seat, aoiModels, expBundle, NN_EXP_OPP_WEIGHT);
        if (val === null || !Number.isFinite(val)) {
            val = evaluate(item.endState, seat, weights).total;
        }
        if (item.move.t === "decide" && item.move.choice.kind === "chrono" && !("skip" in item.move.choice) && expBundle.placementNetExp) {
            val += 0.15 * expBundle.placementNetExp.forward(encodePlaceExp80(state, seat, item.move, scratchPlace80))[0];
        }
        return {
            move: item.move,
            action: item.action,
            converts: item.converts,
            value: val,
        };
    });
}

/** 构造 NN-Exp 玩家（《过去与未来》扩展纯 TS 单步残差价值网络 + 原子 unlockPlans + DraftNetExp/PlacementNetExp） */
export function createNnExpPlayer(
    name: string,
    description: string,
    bpTable: BpTable | null = null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    getModels: () => readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels,
    getExpBundle: () => CompiledExpBundle = getDefaultExpBundle,
): Player {
    const setup = createExpSetupPicker(getExpBundle, bpTable);
    return {
        name,
        description,
        placesOwnSetup: true,
        pick(state, seat, moves, random) {
            if (moves.length <= 1) return moves[0];
            const chosen = setup(state, seat, moves, random);
            if (chosen !== null && chosen !== undefined) return chosen;
            if (state.phase === "setup") return pickRandomMove(state, moves, random);
            const aoiModels = getModels();
            const expBundle = getExpBundle();
            const scored = scoreTurnExp(state, seat, moves, weights, setup, aoiModels, expBundle);
            if (scored.length === 0) return moves[Math.floor(random() * moves.length)];
            const picked = pickBestTurn(scored, random);
            if (picked.action.t === "pass" && picked.move.t === "pass") {
                return lastRoundCleanupAoiValue(state, seat, moves, weights, aoiModels) ?? picked.move;
            }
            return picked.move;
        },
    };
}
