// TurnResidualNet 残差锚定混合评估与回合搜索（AI Pro 第 1~6 轮核心决策）：
//   V_hybrid(s, i) = E_rel(s, i) + α(s) * clamp(TurnResidualNet(x_common(s, i)), -45, +45)
// 特性：
//  1. 零重复计分：即时 VP、收入、特殊行动、扩展新增机制与 DIY 改动全部由引擎 + E_rel 精确算账
//  2. 预分配 Float32Array 特征缓冲 + 单次 finalScores 计算，单状态混合估值 ~0.1 ms
//  3. 权重文件缺失时平滑回退到现有 AI+（OFFICIAL_ENHANCED_TUNED）并仅打印一次提示，绝不阻塞启动
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LAST_ROUND, getLegalMoves, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { evaluate, scoresNow } from "../evaluate/evaluate.js";
import { longTermParts } from "../evaluate/longTerm.js";
import { potentialParts } from "../evaluate/potential.js";
import { phaseWeights, type Weights } from "../evaluate/weights.js";
import {
    COMMON_FEATURE_DIM, confidenceAlpha, extractCommonFeatures, extractCommonFeaturesAllSeats,
} from "../features/commonFeatures.js";
import {
    POLICY_FEATURE_DIM, capturePolicyStartSnapshot, extractPolicyFeatures, isPolicySubDecisionMove,
} from "../features/policyFeatures.js";
import { convertPlans } from "../search/convertPlan.js";
import { FREE, MAX_TURN_STEPS, endsTurn, myMove, tryApply } from "../search/turn.js";
import { pickBestTurn, type TurnScored } from "../search/turnAhead.js";
import { OFFICIAL_ENHANCED_TUNED } from "../weights/index.js";
import {
    compileNeuralBundle, type CompiledMlp, type CompiledNeuralBundle, type CompiledResidualMlp,
    type CompiledTdValueEnsemble, type NeuralBundleSpec, type TdValueBlendSpec,
} from "./nnMath.js";

export const RESIDUAL_CLAMP = 45;
export const POLICY_CLAMP = 18;

const scratchCommon = new Float32Array(COMMON_FEATURE_DIM);
const scratchCommonSeats = Array.from({ length: 5 }, () => new Float32Array(COMMON_FEATURE_DIM));
const scratchPolicy = new Float32Array(POLICY_FEATURE_DIM);

const sumValues = (o: object): number => {
    let s = 0;
    for (const v of Object.values(o)) s += v as number;
    return s;
};

/**
 * 单次共享 scoresNow(state) 计算 seat 的零和相对基线分 E_rel(s, seat)，
 * 比对每个座位分别调用 evaluate() 快约 3 倍（避免重复跑 4 次 finalScores 与 largestArea）。
 */
export function evaluateRelativeFast(state: GameState, seat: Seat, weights: Weights = OFFICIAL_ENHANCED_TUNED): number {
    const n = state.players.length;
    const w = phaseWeights(weights, state.round);
    const nows = scoresNow(state);
    if (n <= 1) return nows[seat] ?? 0;

    if (state.phase === "ended") {
        const myTotal = nows[seat];
        let oppSum = 0;
        for (let i = 0; i < n; i++) if (i !== seat) oppSum += nows[i];
        const oppMean = oppSum / (n - 1);
        // E_AI+(i) = now_i - w.relative * mean_{k!=i} now_k
        // E_AI+(i) - mean_{j!=i} E_AI+(j) 化简后恒等于 (1 + w.relative / (n - 1)) * (now_i - oppMean)
        return (1 + w.relative / (n - 1)) * (myTotal - oppMean);
    }

    const totals = new Array<number>(n);
    let nowSum = 0;
    for (let i = 0; i < n; i++) nowSum += nows[i];

    for (let i = 0; i < n; i++) {
        const rel = ((nowSum - nows[i]) / (n - 1)) * w.relative;
        const lt = sumValues(longTermParts(state, i, w));
        const pt = sumValues(potentialParts(state, i, w));
        totals[i] = nows[i] + lt + pt - rel;
    }

    let oppEvalSum = 0;
    for (let i = 0; i < n; i++) if (i !== seat) oppEvalSum += totals[i];
    return totals[seat] - oppEvalSum / (n - 1);
}

/**
 * 分轮次残差融合系数 β(round)：
 *  - 第 1~3 轮：保留 AI+ 经 CMA-ES 自博弈调优出的长视野基建激励（升级行会 +16.2 / 学校 +10.2），避免蒙特卡洛终局回归抵消早期基建权重
 *  - 第 4~6 轮：随终局临近递增注入 TurnResidualNet 的盘面协同残差（补齐最大连通区域、创新板/能力板组合、12 级冲刺与收官 pass 时机）
 */
export function roundResidualScale(round: number): number {
    if (round <= 3) return 0;
    if (round === 4) return 0.05;
    if (round === 5) return 0.16;
    return 0.28;
}

function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 计算双异构 TD(λ) 价值头在当前决策起点的融合权重 λ(state) ∈ [0, 1]（严格限定 4 人大地图局，覆盖第 1~6 轮） */
export function tdValueBlendWeight(state: GameState, blend: TdValueBlendSpec): number {
    if (state.players.length !== 4 || state.options.mapId !== "aoi-base") return 0;
    const rawRound =
        state.round <= 2 ? blend.baseLambda - blend.lateSlope :
        state.round <= 4 ? blend.baseLambda :
        blend.baseLambda + blend.lateSlope;
    const byRound = clamp01(rawRound);
    const isStandard4p = confidenceAlpha(state) >= 0.99;
    return isStandard4p ? byRound : clamp01(byRound * blend.variantScale);
}

/** 计算双异构 TD(λ) 价值集成对 seat 的相对预测终局分：S_me - oppWeight * mean(S_opp) */
export function evaluateTdEnsembleRelative(
    state: GameState,
    seat: Seat,
    tdValue: CompiledTdValueEnsemble,
): number {
    const n = state.players.length;
    const oppWeight = tdValue.blend.oppWeight;
    if (state.phase === "ended") {
        const scores = scoresNow(state);
        const my = scores[seat] ?? 0;
        if (n <= 1 || oppWeight === 0) return my;
        let oppSum = 0;
        for (let i = 0; i < n; i++) if (i !== seat) oppSum += scores[i];
        return my - oppWeight * (oppSum / (n - 1));
    }
    if (n <= 1 || oppWeight === 0) {
        const feats = extractCommonFeatures(state, seat, scratchCommon);
        return tdValue.predictSeat(feats, state.players[seat].vp, state.round);
    }
    const allFeats = extractCommonFeaturesAllSeats(state, scratchCommonSeats);
    let myPred = 0;
    let oppSum = 0;
    for (let i = 0; i < n; i++) {
        const pred = tdValue.predictSeat(allFeats[i], state.players[i].vp, state.round);
        if (i === seat) myPred = pred;
        else oppSum += pred;
    }
    return myPred - oppWeight * (oppSum / (n - 1));
}

/** 计算混合评估值 V_hybrid(s, seat)；支持 v3 双异构 TD(λ) 集成与 v1/v2 TurnResidualNet 向后兼容 */
export function evaluateHybrid(
    state: GameState,
    seat: Seat,
    turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    tdValue: CompiledTdValueEnsemble | null = null,
    fixedLambda?: number,
): number {
    const base = evaluate(state, seat, weights).total;
    if (tdValue !== null) {
        const lam = fixedLambda !== undefined ? fixedLambda : tdValueBlendWeight(state, tdValue.blend);
        if (lam <= 0) return base;
        const tdRel = evaluateTdEnsembleRelative(state, seat, tdValue);
        if (!Number.isFinite(tdRel)) return base;
        return lam >= 1 ? tdRel : (1 - lam) * base + lam * tdRel;
    }
    if (turnNet === null || state.phase === "ended") return base;
    const beta = roundResidualScale(state.round);
    if (beta <= 0) return base;
    const alpha = confidenceAlpha(state);
    if (alpha <= 0) return base;
    const feats = extractCommonFeatures(state, seat, scratchCommon);
    const rawRes = turnNet.forward(feats)[0];
    if (!Number.isFinite(rawRes)) return base;
    const clamped = rawRes < -RESIDUAL_CLAMP ? -RESIDUAL_CLAMP : rawRes > RESIDUAL_CLAMP ? RESIDUAL_CLAMP : rawRes;
    return base + alpha * beta * clamped;
}

const DET_ZERO = () => 0;

/** 从 state 往下走完本回合，强制单步零评估直通，建宫殿/免费落位与 setupPicker 一致，能力板/城市板支持 PolicyNet 协同精挑 */
export function finishTurnHybrid(
    state: GameState,
    seat: Seat,
    last: Move,
    _turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: ((s: GameState, seat: Seat, moves: readonly Move[], random: () => number) => Move | null) | null,
    policyNet: CompiledMlp | null = null,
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
        if (setupSubPicker) {
            const sub = setupSubPicker(s, seat, nonFree, DET_ZERO);
            if (sub !== null) {
                const next = tryApply(s, seat, sub);
                if (next !== null) {
                    s = next;
                    move = sub;
                    continue;
                }
            }
        }

        const useSubPolicy = policyNet !== null && isPolicySubDecisionMove(s, nonFree[0]);
        if (useSubPolicy) {
            const snap = capturePolicyStartSnapshot(s, seat);
            const alpha = confidenceAlpha(s);
            const subCands: Array<{ state: GameState; move: Move; base: number }> = [];
            let maxBase = -Infinity;
            for (const m of nonFree) {
                const next = tryApply(s, seat, m);
                if (next === null) continue;
                const base = evaluate(next, seat, weights).total;
                if (base > maxBase) maxBase = base;
                subCands.push({ state: next, move: m, base });
            }
            let bestSub: { state: GameState; move: Move; value: number } | null = null;
            for (const c of subCands) {
                const rawPol = policyNet!.forward(
                    extractPolicyFeatures(s, snap, c.move, c.state, false, c.base - maxBase, scratchPolicy),
                )[0];
                const pol = !Number.isFinite(rawPol)
                    ? 0
                    : rawPol < -POLICY_CLAMP ? -POLICY_CLAMP : rawPol > POLICY_CLAMP ? POLICY_CLAMP : rawPol;
                const value = c.base + alpha * pol;
                if (bestSub === null || value > bestSub.value) bestSub = { state: c.state, move: c.move, value };
            }
            if (bestSub === null) break;
            s = bestSub.state;
            move = bestSub.move;
            continue;
        }

        let best: { state: GameState; move: Move; value: number } | null = null;
        for (const m of nonFree) {
            const next = tryApply(s, seat, m);
            if (next === null) continue;
            const value = evaluate(next, seat, weights).total;
            if (best === null || value > best.value) best = { state: next, move: m, value };
        }
        if (best === null) break;
        s = best.state;
        move = best.move;
    }
    return s;
}

/**
 * 外部价值头（如 AoI-Value 392d）注入接口：由上层 players.ts 构造并传入，避免 model ↔ aoiValue 循环依赖。
 *  - weight(state)：在决策起点计算的融合权重 λ ∈ [0, 1]（0 表示不启用）
 *  - relative(state, seat)：候选终点的相对预测终局分（无法编码时返回 null）
 */
export interface ExternalValueHead {
    weight(state: GameState): number;
    relative(state: GameState, seat: Seat): number | null;
    /** false 时 PolicyNet 不再叠加到外部价值头接管的主行动上，仅保留付费吸能与能力板/城市板子决策 */
    policyOnMainActions?: boolean;
}

const MAX_NEURAL_RERANK = 8;
const MAX_TD_RERANK = 8;
const MAX_POLICY_RERANK = 12;

export function turnValueHybrid(
    state: GameState,
    seat: Seat,
    move: Move,
    turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: ((s: GameState, seat: Seat, moves: readonly Move[], random: () => number) => Move | null) | null,
    policyNet: CompiledMlp | null = null,
    tdValue: CompiledTdValueEnsemble | null = null,
): number | null {
    const next = tryApply(state, seat, move);
    if (next === null) return null;
    const endState = finishTurnHybrid(next, seat, move, turnNet, weights, setupSubPicker, policyNet);
    const fixedLam = tdValue !== null ? tdValueBlendWeight(state, tdValue.blend) : undefined;
    return evaluateHybrid(endState, seat, turnNet, weights, tdValue, fixedLam);
}

export interface RolledHybridCandidate {
    move: Move;
    action: Move;
    converts: boolean;
    endState: GameState;
    base: number;
    anchor: number;
}

/** 展开当前回合全部候选并计算价值锚点分（供 scoreTurnHybrid 与自博弈训练采样 100% 共享同一逻辑） */
export function rollAndAnchorTurnCandidates(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: ((s: GameState, seat: Seat, moves: readonly Move[], random: () => number) => Move | null) | null,
    policyNet: CompiledMlp | null = null,
    tdValue: CompiledTdValueEnsemble | null = null,
    extValue: ExternalValueHead | null = null,
): { candidates: RolledHybridCandidate[]; bestAnchor: number; hasPol: boolean } {
    const rolled: RolledHybridCandidate[] = [];
    const directMoves = moves.filter((m) => !FREE.includes(m.t));
    for (const move of directMoves.length > 0 ? directMoves : moves) {
        const next = tryApply(state, seat, move);
        if (next === null) continue;
        const endState = finishTurnHybrid(next, seat, move, turnNet, weights, setupSubPicker, policyNet);
        const base = evaluate(endState, seat, weights).total;
        rolled.push({ move, action: move, converts: false, endState, base, anchor: base });
    }
    if (state.pending.length === 0 && state.turn?.seat === seat && !state.turn.mainActionDone) {
        for (const { plan, ready } of convertPlans(state, seat, moves)) {
            const next = tryApply(ready, seat, plan.action);
            if (next === null) continue;
            const endState = finishTurnHybrid(next, seat, plan.action, turnNet, weights, setupSubPicker, policyNet);
            const base = evaluate(endState, seat, weights).total;
            rolled.push({ move: plan.steps[0], action: plan.action, converts: true, endState, base, anchor: base });
        }
    }
    if (rolled.length === 0) return { candidates: [], bestAnchor: -Infinity, hasPol: false };

    const isOffTurnLeech = state.pending[0]?.kind === "leech";
    // 外部价值头优先；λ 统一取决策起点 state，避免轮末 pass 后 endState 跨轮导致 λ 跳变的虚假 pass 加分
    const lamExtNow = extValue !== null && !isOffTurnLeech ? extValue.weight(state) : 0;
    const hasExt = extValue !== null && lamExtNow > 0;
    const lamTdNow = !hasExt && tdValue !== null && !isOffTurnLeech ? tdValueBlendWeight(state, tdValue.blend) : 0;
    const hasTd = tdValue !== null && lamTdNow > 0;
    const hasRes = !hasExt && !hasTd && turnNet !== null && roundResidualScale(state.round) > 0;
    const hasPol = policyNet !== null && !(hasExt && extValue!.policyOnMainActions === false);

    if (!hasExt && !hasTd && !hasRes && !hasPol) {
        let best = -Infinity;
        for (const r of rolled) if (r.base > best) best = r.base;
        return { candidates: rolled, bestAnchor: best, hasPol: false };
    }

    const rerankCap = hasExt || hasTd ? MAX_TD_RERANK : (hasPol ? MAX_POLICY_RERANK : MAX_NEURAL_RERANK);
    let toScore = rolled;
    if (rolled.length > rerankCap + 2) {
        const sorted = [...rolled].sort((a, b) => b.base - a.base);
        const picked = new Set<RolledHybridCandidate>();
        for (let i = 0; i < sorted.length && picked.size < rerankCap; i++) {
            picked.add(sorted[i]);
        }
        for (const item of sorted) {
            // AoI 价值头模式下，升航行/改造轨与 pass 一样始终进入精排（AI+ 粗排常低估长线升轨，BGA 高手升轨有相当比例落在前 8 名之外）
            if (item.action.t === "pass" || (hasExt && item.action.t === "advanceTrack")) picked.add(item);
        }
        toScore = Array.from(picked);
    }

    let bestAnchor = -Infinity;
    for (const item of toScore) {
        let anchor = item.base;
        if (hasExt) {
            const extRel = extValue!.relative(item.endState, seat);
            if (extRel !== null && Number.isFinite(extRel)) {
                anchor = lamExtNow >= 1 ? extRel : (1 - lamExtNow) * item.base + lamExtNow * extRel;
            }
        } else if (hasTd) {
            const tdRel = evaluateTdEnsembleRelative(item.endState, seat, tdValue!);
            if (Number.isFinite(tdRel)) {
                anchor = lamTdNow >= 1 ? tdRel : (1 - lamTdNow) * item.base + lamTdNow * tdRel;
            }
        } else if (hasRes && item.endState.phase !== "ended") {
            const alphaEnd = confidenceAlpha(item.endState);
            const betaEnd = roundResidualScale(item.endState.round);
            if (alphaEnd > 0 && betaEnd > 0) {
                const rawRes = turnNet!.forward(extractCommonFeatures(item.endState, seat, scratchCommon))[0];
                const clamped = !Number.isFinite(rawRes)
                    ? 0
                    : rawRes < -RESIDUAL_CLAMP ? -RESIDUAL_CLAMP : rawRes > RESIDUAL_CLAMP ? RESIDUAL_CLAMP : rawRes;
                anchor += alphaEnd * betaEnd * clamped;
            }
        }
        item.anchor = anchor;
        if (anchor > bestAnchor) bestAnchor = anchor;
    }
    return { candidates: toScore, bestAnchor, hasPol };
}

export function scoreTurnHybrid(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: ((s: GameState, seat: Seat, moves: readonly Move[], random: () => number) => Move | null) | null,
    policyNet: CompiledMlp | null = null,
    tdValue: CompiledTdValueEnsemble | null = null,
    extValue: ExternalValueHead | null = null,
): TurnScored[] {
    const { candidates: toScore, bestAnchor, hasPol } = rollAndAnchorTurnCandidates(
        state, seat, moves, turnNet, weights, setupSubPicker, policyNet, tdValue, extValue,
    );
    if (toScore.length === 0) return [];

    if (!hasPol) {
        return toScore.map((item) => ({
            move: item.move,
            action: item.action,
            converts: item.converts,
            value: item.anchor,
        }));
    }

    const polScale = tdValue?.blend.policyScale ?? 1.0;
    const alphaNow = confidenceAlpha(state) * polScale;
    if (alphaNow <= 0) {
        return toScore.map((item) => ({
            move: item.move,
            action: item.action,
            converts: item.converts,
            value: item.anchor,
        }));
    }
    const snap = capturePolicyStartSnapshot(state, seat);
    return toScore.map((item) => {
        const rawPol = policyNet!.forward(
            extractPolicyFeatures(state, snap, item.action, item.endState, item.converts, item.anchor - bestAnchor, scratchPolicy),
        )[0];
        const pol = !Number.isFinite(rawPol)
            ? 0
            : rawPol < -POLICY_CLAMP ? -POLICY_CLAMP : rawPol > POLICY_CLAMP ? POLICY_CLAMP : rawPol;
        return {
            move: item.move,
            action: item.action,
            converts: item.converts,
            value: item.anchor + alphaNow * pol,
        };
    });
}

export function lastRoundCleanupHybrid(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    turnNet: CompiledResidualMlp | null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    tdValue: CompiledTdValueEnsemble | null = null,
    extValue: ExternalValueHead | null = null,
): Move | null {
    if (state.round !== LAST_ROUND) return null;
    const fixedLam = tdValue !== null ? tdValueBlendWeight(state, tdValue.blend) : undefined;
    const lamExt = extValue !== null ? extValue.weight(state) : 0;
    const valueOf = (s: GameState): number => {
        if (lamExt > 0) {
            const base = evaluate(s, seat, weights).total;
            const rel = extValue!.relative(s, seat);
            if (rel !== null && Number.isFinite(rel)) return lamExt >= 1 ? rel : (1 - lamExt) * base + lamExt * rel;
            return base;
        }
        return evaluateHybrid(s, seat, turnNet, weights, tdValue, fixedLam);
    };
    const now = valueOf(state);
    let best: { move: Move; value: number } | null = null;
    for (const m of moves) {
        if (m.t !== "convert" && m.t !== "sacrificePower") continue;
        const next = tryApply(state, seat, m);
        if (next === null) continue;
        const value = valueOf(next);
        if (value > now + 1e-6 && (best === null || value > best.value)) best = { move: m, value };
    }
    return best?.move ?? null;
}

// ---------------- 默认权重包懒加载与优雅回退 ----------------

let cachedDefaultBundle: CompiledNeuralBundle | null | undefined = undefined;
let warnedMissingWeights = false;

export function defaultWeightsPath(): string {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(here, "../weights/bgaNeural.json");
}

export function loadNeuralBundleFromFile(filePath: string): CompiledNeuralBundle | null {
    try {
        if (!fs.existsSync(filePath)) return null;
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed = JSON.parse(raw) as NeuralBundleSpec;
        return compileNeuralBundle(parsed);
    } catch (e) {
        console.warn(`[AI Pro] 加载神经网络权重失败 (${filePath})，自动回退至 AI+ 基线:`, e);
        return null;
    }
}

export function getDefaultNeuralBundle(): CompiledNeuralBundle | null {
    if (cachedDefaultBundle !== undefined) return cachedDefaultBundle;
    const p = defaultWeightsPath();
    cachedDefaultBundle = loadNeuralBundleFromFile(p);
    if (cachedDefaultBundle === null && !warnedMissingWeights) {
        warnedMissingWeights = true;
    }
    return cachedDefaultBundle;
}

/** 供测试或热更新重置默认权重缓存 */
export function resetDefaultNeuralBundleCache(): void {
    cachedDefaultBundle = undefined;
}

export { pickBestTurn };
