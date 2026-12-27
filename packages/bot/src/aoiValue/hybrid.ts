// 第二、三层适配：AoI-Value 相对分差 + AI+ evaluate 加权融合搜索，以及 DraftNet + PlacementNet 开局接管
// 特性：
//  1. 开局与落位：全权委托给 NN-bot 分支的 createNeuralSetupPicker（DraftNet + PlacementNet，placesOwnSetup: true）
//  2. 4 人标准局融合：V_hybrid = (1 - λ(r)) * E_AI+ + λ(r) * (S_me - γ_opp * mean(S_opp))，前期兼顾 AI+ 基建节奏，中后期放大 AoI-Value 终局视野
//  3. 扩展 / DIY / 民间派系 4 人局融合：自动下调 λ_variant，由引擎动态算账的 E_AI+ 兜底新机制，同时保留 AoI-Value 地图与学科大局观
//  4. 非 4 人局 / 小地图 / 终局边界：终局直接按真实 finalScores 结算，非 4p/aoi-small 平滑退回 AI+ 绝不崩溃
import { LAST_ROUND, getLegalMoves, pickRandomMove, resourceValue, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { evaluate, scoresNow } from "../evaluate/evaluate.js";
import type { Weights } from "../evaluate/weights.js";
import { confidenceAlpha } from "../features/commonFeatures.js";
import { createNeuralSetupPicker, getDefaultNeuralBundle, type CompiledNeuralBundle } from "../model/index.js";
import type { Player } from "../player.js";
import { convertPlans } from "../search/convertPlan.js";
import { FREE, MAX_TURN_STEPS, endsTurn, myMove, tryApply } from "../search/turn.js";
import { pickBestTurn, type TurnScored } from "../search/turnAhead.js";
import type { SetupPicker } from "../setup/bpPick.js";
import type { BpTable } from "../setup/bpRates.js";
import { OFFICIAL_ENHANCED_TUNED } from "../weights/index.js";
import defaultBlendRaw from "../weights/aoiValueBlend.json" with { type: "json" };
import {
    fastForwardToActionsPhase, projectPassedToNextRound, settlePendingOpponentLeeches, toAoiValueBoard,
} from "./adapter.js";
import { encodeAoiValue, encodeAoiValueAllSeats } from "./encode.js";
import { getDefaultAoiValueModels, predictAoiValue, type CompiledAoiValueModel } from "./predict.js";
import { isWastedShipMove, patchAssetValue } from "./shipsValue.js";

/** AoI-Value 与 AI+ 融合评估的标量超参数 */
export interface AoiValueBlendParams {
    /** 标准 4 人基础/强化包局的中间轮次（第 3~4 轮）融合权重 λ_base ∈ [0, 1]（0 = 纯 AI+，1 = 纯 AoI-Value） */
    readonly baseLambda: number;
    /** 前后期轮次斜率 δ_late：第 1~2 轮取 λ_base - δ_late，第 5~6 轮取 λ_base + δ_late（裁剪至 [0, 1]） */
    readonly lateSlope: number;
    /** 4 人局对手预测分牵制权重 γ_opp ∈ [0, 1]：V_aoi = S_me - γ_opp * mean(S_opp) */
    readonly oppWeight: number;
    /** 开启扩展 / DIY / 民间派系的 4 人局相对于标准局的降权比例 variantScale ∈ [0, 1] */
    readonly variantScale: number;
    /**
     * true 时为完全原汁原味的纯 AoI-Value 模式（λ ≡ 1）：
     *  - 不修改任何编码特征（raw: true）
     *  - 不做 AI+ Top-K 粗排截断，所有合法回合终点全部直接用 AoI-Value 评估
     *  - 吸能决策与变体 4 人局同样保持 λ = 1，直接用原始 predictAoiValue 输出估值
     */
    readonly pureRaw?: boolean;
    /**
     * 船扩补丁（2026-12-26）：网络只认 392 维基础特征，看不见帆船 / 贸易标记 / 箱子 / 船厂，
     * 所以开了船扩的局额外加一个显式的船扩增量 Δ（见 shipsValue.ts，1 艘船 = 4.5 分），
     * 同时挡掉"地图上一艘船都没有还去点船只移动"这种白扔主行动的走法。
     * 默认关，只有 nnBaseShips 这个电脑开着。
     */
    readonly shipPatch?: boolean;
}

export const DEFAULT_AOI_VALUE_BLEND: AoiValueBlendParams = {
    baseLambda: defaultBlendRaw.baseLambda,
    lateSlope: defaultBlendRaw.lateSlope,
    oppWeight: defaultBlendRaw.oppWeight,
    variantScale: defaultBlendRaw.variantScale,
};

/** 完全原汁原味的纯 AoI-Value 参数（baseLambda = 1，无 AI+ 融合、无特征干预、无对手扣减） */
export const PURE_AOI_VALUE_BLEND: AoiValueBlendParams = {
    baseLambda: 1.0,
    lateSlope: 0.0,
    oppWeight: 0.0,
    variantScale: 1.0,
    pureRaw: true,
};

/** 4 人局对手预测分折减系数 */
export const AOI_VALUE_OPP_WEIGHT = DEFAULT_AOI_VALUE_BLEND.oppWeight;

function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 计算 AoI-Value 在当前局面下的融合权重 λ(state) ∈ [0, 1]：
 *  - 支持 2~5 人局以及 aoi-base / aoi-small 地图；不支持的地图或非法座位数返回 0（退回 AI+）
 *  - 标准 4 人基础/强化包局（confidenceAlpha === 1.0）：按 baseLambda ± lateSlope 分轮次取值
 *  - 2~3 人 / 5 人局或开启扩展 / DIY / 民间派系（confidenceAlpha < 1.0）：乘 variantScale 降权（pureRaw 模式下恒为 1）
 */
export function aoiValueBlendWeight(
    state: GameState,
    params: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
): number {
    const supportedMap = state.options.mapId === "aoi-base" || state.options.mapId === "aoi-small";
    if (state.players.length < 2 || state.players.length > 5 || !supportedMap) return 0;
    if (params.pureRaw === true) return 1;
    const rawRound =
        state.round <= 2 ? params.baseLambda - params.lateSlope :
        state.round <= 4 ? params.baseLambda :
        params.baseLambda + params.lateSlope;
    const baseByRound = clamp01(rawRound);
    const isStandard = confidenceAlpha(state) >= 0.99;
    return isStandard ? baseByRound : clamp01(baseByRound * params.variantScale);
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
 * 计算 AoI-Value 四座位预测分及 seat 的相对预测分（oppWeight=0 时仅编码并预测 seat 本人，省 3/4 耗时）；无法编码时返回 null。
 *
 * 已 pass 座位分布对齐（消除同轮 p.passed=true OOD 幻觉与 pass 分双计）：
 *  - scienceBonus / income 过渡阶段：先快进到下一轮 actions 起点（或终局 ended）
 *  - 未 pass 座位：直接在当前轮次 actions 盘面上按 AoI-Value 评估
 *  - 第 1~5 轮已 pass 座位：在该座位已锁定下一轮顺位与新奖励板的前提下，投影到下一轮收入后的 actions 起点评估（贴合 2.2x 轮首训练分布）
 *  - 第 6 轮已 pass 座位：本局已无任何后续行动、收入或科学奖励，直接取 scoresNow 精确终局分（与第 4 人 pass 进入 ended 完全连续）
 */
export function evaluateAoiValueRelative(
    state: GameState,
    seat: Seat,
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    oppWeight = DEFAULT_AOI_VALUE_BLEND.oppWeight,
    rawEncoding = false,
): number | null {
    if (state.phase === "ended") {
        return relativeFinalScore(state, seat, oppWeight);
    }
    let cur = (state.phase === "scienceBonus" || state.phase === "income")
        ? fastForwardToActionsPhase(state)
        : state;
    if (cur.phase === "ended") {
        return relativeFinalScore(cur, seat, oppWeight);
    }
    const n = cur.players.length;
    const supportedMap = cur.options.mapId === "aoi-base" || cur.options.mapId === "aoi-small";
    if (n < 2 || n > 5 || !supportedMap || cur.phase !== "actions") {
        return null;
    }
    // 开启对手牵制权重（oppWeight > 0）时，先模拟结算挂在 pending 里的对手付费吸能，避免对送能代价失明
    if (oppWeight > 0 && cur.pending.length > 0 && cur.pending[0].kind === "leech" && cur.pending[0].seat !== seat) {
        cur = settlePendingOpponentLeeches(cur, seat);
    }

    const boardOpts = rawEncoding ? { raw: true } : undefined;
    try {
        if (oppWeight === 0) {
            if (!cur.players[seat].passed) {
                const board = toAoiValueBoard(cur, boardOpts);
                if (board === null) return null;
                const pred = predictAoiValue(encodeAoiValue(board, seat), models);
                return Number.isFinite(pred) ? pred : null;
            }
            if (cur.round >= LAST_ROUND) {
                const scores = scoresNow(cur);
                return scores.length === n ? (scores[seat] ?? null) : null;
            }
            const projBoard = toAoiValueBoard(projectPassedToNextRound(cur), boardOpts);
            if (projBoard === null) return null;
            const pred = predictAoiValue(encodeAoiValue(projBoard, seat), models);
            return Number.isFinite(pred) ? pred : null;
        }

        const anyActive = cur.players.some((p) => !p.passed);
        const anyPassed = cur.players.some((p) => p.passed);

        let activeEnc: ReturnType<typeof encodeAoiValueAllSeats> | null = null;
        if (anyActive) {
            const board = toAoiValueBoard(cur, boardOpts);
            if (board === null) return null;
            activeEnc = encodeAoiValueAllSeats(board);
        }

        let projEnc: ReturnType<typeof encodeAoiValueAllSeats> | null = null;
        let r6Scores: number[] | null = null;
        if (anyPassed) {
            if (cur.round < LAST_ROUND) {
                const projBoard = toAoiValueBoard(projectPassedToNextRound(cur), boardOpts);
                if (projBoard === null) return null;
                projEnc = encodeAoiValueAllSeats(projBoard);
            } else {
                r6Scores = scoresNow(cur);
                if (r6Scores.length !== n) return null;
            }
        }

        let myPred = 0;
        let oppSum = 0;
        for (let i = 0; i < n; i++) {
            const p = cur.players[i].passed
                ? (cur.round < LAST_ROUND ? predictAoiValue(projEnc![i], models) : r6Scores![i])
                : predictAoiValue(activeEnc![i], models);
            if (!Number.isFinite(p)) return null;
            if (i === seat) myPred = p;
            else oppSum += p;
        }
        return myPred - oppWeight * (oppSum / (n - 1));
    } catch {
        return null;
    }
}

/**
 * 融合评估函数：
 *   V_hybrid(s, seat) = (1 - λ(s)) * E_AI+(s, seat) + λ(s) * V_AoIValue(s, seat)
 * 两者均以「预期终局 VP」为量纲，1 分对 1 分直接线性对齐。
 * 开了船扩补丁（shipPatch）时再加 Δship（网络看不见的船 / 标记 / 箱 / 船厂，见 shipsValue.ts）。
 */
export function evaluateAoiValueHybrid(
    state: GameState,
    seat: Seat,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
): number {
    const lam = aoiValueBlendWeight(state, blend);
    const shipBonus = blend.shipPatch === true ? patchAssetValue(state, seat) : 0;
    if (lam >= 1) {
        const aoiOnly = evaluateAoiValueRelative(state, seat, models, blend.oppWeight, blend.pureRaw === true);
        if (aoiOnly !== null && Number.isFinite(aoiOnly)) return aoiOnly + shipBonus;
    }
    const aiPlus = evaluate(state, seat, weights).total;
    if (lam <= 0) return aiPlus + shipBonus;
    const aoiRel = evaluateAoiValueRelative(state, seat, models, blend.oppWeight, blend.pureRaw === true);
    if (aoiRel === null || !Number.isFinite(aoiRel)) return aiPlus + shipBonus;
    return (1 - lam) * aiPlus + lam * aoiRel + shipBonus;
}

const DET_ZERO = () => 0;

/** 从当前动作继续推演到本回合结束：pureRaw (NN-Base) 模式下连回合中途子决策也 100% 由原始 AoI-Value 打分挑选，零 AI+ 介入 */
export function finishTurnForAoiValue(
    state: GameState,
    seat: Seat,
    last: Move,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: SetupPicker | null,
    models?: readonly [CompiledAoiValueModel, CompiledAoiValueModel],
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
): GameState {
    const isPureRaw = blend.pureRaw === true;
    let s = state;
    let move = last;
    // 同一回合船只移动推演中记住每艘船已经踩过的格子，防止在两格河之间来回震荡烧光碗 III 能量
    const visitedShipHex = new Set<string>();
    const recordShips = (st: GameState) => {
        if (st.turn?.shipMoveActive !== true) return;
        for (const [k, hex] of Object.entries(st.players[seat]?.shipPos ?? {})) visitedShipHex.add(`${k}:${hex}`);
    };
    recordShips(s);
    for (let step = 0; step < MAX_TURN_STEPS && !endsTurn(move) && myMove(s, seat); step++) {
        recordShips(s);
        const rawNonFree = getLegalMoves(s, seat).filter((m) => !FREE.includes(m.t));
        const nonFree = rawNonFree.filter((m) => !(m.t === "shipMove" && visitedShipHex.has(`${m.ship}:${m.to}`)));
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
        let best: { state: GameState; move: Move; value: number } | null = null;
        for (const m of nonFree) {
            const next = tryApply(s, seat, m);
            if (next === null) continue;
            const value = isPureRaw
                ? evaluateAoiValueHybrid(next, seat, weights, models ?? getDefaultAoiValueModels(), blend)
                : evaluate(next, seat, weights).total;
            if (best === null || value > best.value) best = { state: next, move: m, value };
        }
        if (best === null) break;
        s = best.state;
        move = best.move;
        if (move.t === "shipMove") visitedShipHex.add(`${move.ship}:${move.to}`);
    }
    return s;
}

/**
 * 精排候选上限：原 Top-8 粗排会切掉约 40% 的 AoI-Value 首选走法，
 * 放宽至 64 后常规回合（通常 15~50 候选）全部直通 AoI-Value 精排，仅在极端高分支回合保护线上单步时延。
 */
export const MAX_AOI_VALUE_RERANK = 64;

/** 极端高分支回合被粗排保护时仍强制保送进入 AoI-Value 精排的关键战略行动类型 */
const ALWAYS_RERANK_ACTIONS = new Set<Move["t"]>(["pass", "advanceTrack", "developInnovation", "bookAction", "specialAction"]);

/** 对当前座位的所有合法候选（含 convertPlan 最省转换方案）推演到回合末，统一按决策起点 λ 做 AoI-Value 四座融合精排 */
export function scoreTurnAoiValue(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    setupSubPicker?: SetupPicker | null,
    models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
): TurnScored[] {
    interface Rolled {
        move: Move;
        action: Move;
        converts: boolean;
        endState: GameState;
        base: number;
    }
    const rolled: Rolled[] = [];
    const isPureRaw = blend.pureRaw === true;
    const raw = moves.filter((m) => !FREE.includes(m.t));
    // 船扩补丁第一层：地图上一艘自己的船都没有时点「船只移动」只是白扔主行动，直接不进候选
    const filtered = blend.shipPatch === true
        ? raw.filter((m) => !isWastedShipMove(state, seat, m))
        : raw;
    const candidates = filtered.length > 0 ? filtered : raw;
    for (const move of candidates.length > 0 ? candidates : moves) {
        const next = tryApply(state, seat, move);
        if (next === null) continue;
        const endState = finishTurnForAoiValue(next, seat, move, weights, setupSubPicker, models, blend);
        const base = isPureRaw ? 0 : evaluate(endState, seat, weights).total;
        rolled.push({ move, action: move, converts: false, endState, base });
    }
    if (state.pending.length === 0 && state.turn?.seat === seat && !state.turn.mainActionDone) {
        for (const { plan, ready } of convertPlans(state, seat, moves)) {
            const next = tryApply(ready, seat, plan.action);
            if (next === null) continue;
            const endState = finishTurnForAoiValue(next, seat, plan.action, weights, setupSubPicker, models, blend);
            const base = isPureRaw ? 0 : evaluate(endState, seat, weights).total;
            rolled.push({ move: plan.steps[0], action: plan.action, converts: true, endState, base });
        }
    }
    if (rolled.length === 0) return [];

    // λ 统一取决策起点 state，避免第 2/4 轮最后一人 pass 跨轮后 endState.round 递增导致 λ 凭空 +lateSlope 的虚假偏置；
    // 本座吸能决策同样接入 AoI-Value 融合评估（第 1~5 轮已 pass 会投影至下轮起点，第 6 轮已 pass 精确按终局 5:1 算分）
    const lamNow = aoiValueBlendWeight(state, blend);
    const patchOn = blend.shipPatch === true;
    if (lamNow <= 0) {
        return rolled.map((r) => ({
            move: r.move,
            action: r.action,
            converts: r.converts,
            value: (isPureRaw ? evaluate(r.endState, seat, weights).total : r.base)
                + (patchOn ? patchAssetValue(r.endState, seat) : 0),
        }));
    }

    let pool = rolled;
    if (!isPureRaw && rolled.length > MAX_AOI_VALUE_RERANK) {
        const sorted = [...rolled].sort((a, b) => b.base - a.base);
        const picked = new Set<Rolled>();
        for (let i = 0; i < sorted.length && picked.size < MAX_AOI_VALUE_RERANK; i++) {
            picked.add(sorted[i]);
        }
        for (const item of sorted) {
            if (ALWAYS_RERANK_ACTIONS.has(item.action.t)) picked.add(item);
        }
        pool = [...picked];
    }

    return pool.map((item) => {
        const aoiRel = evaluateAoiValueRelative(item.endState, seat, models, blend.oppWeight, isPureRaw);
        const extra = patchOn ? patchAssetValue(item.endState, seat) : 0;
        if (aoiRel === null || !Number.isFinite(aoiRel)) {
            const fallback = isPureRaw ? evaluate(item.endState, seat, weights).total : item.base;
            return { move: item.move, action: item.action, converts: item.converts, value: fallback + extra };
        }
        const value = (lamNow >= 1 ? aoiRel : (1 - lamNow) * item.base + lamNow * aoiRel) + extra;
        return { move: item.move, action: item.action, converts: item.converts, value };
    });
}

/** 第 6 轮临 pass 前精确终局估值：已得 VP + 区域/学科排名 + 连续化 5:1 剩余资源值 */
function lastRoundCleanupValue(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    const baseFinal = scoresNow(state)[seat] ?? p.vp;
    if (p.free?.resources === true) return baseFinal;
    const resVal = resourceValue(p);
    return baseFinal - Math.floor(resVal / 5) + resVal / 5;
}

/**
 * 第 6 轮准备 pass 前的收官清理：按精确 5:1 终局资源价值判断是否做爆能/转换，
 * 只接受严格提升终局分或剩余资源总值的操作（如碗 II 爆进碗 III），拒绝 scholarToTool / power3ToTool 等零收益或倒赔转换。
 */
export function lastRoundCleanupAoiValue(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    _weights: Weights = OFFICIAL_ENHANCED_TUNED,
    _models: readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels(),
    _blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
): Move | null {
    if (state.round !== LAST_ROUND) return null;
    const now = lastRoundCleanupValue(state, seat);
    let best: { move: Move; value: number } | null = null;
    for (const m of moves) {
        if (m.t !== "convert" && m.t !== "sacrificePower") continue;
        const next = tryApply(state, seat, m);
        if (next === null) continue;
        const value = lastRoundCleanupValue(next, seat);
        if (value > now + 1e-6 && (best === null || value > best.value)) best = { move: m, value };
    }
    return best?.move ?? null;
}

/**
 * 构造 NN 玩家（AoI-Value 价值网络 + AI+ 融合搜索 + DraftNet/PlacementNet 全流程开局与初始建筑摆放）
 */
export function createAoiValuePlayer(
    name: string,
    description: string,
    getBundle: () => CompiledNeuralBundle | null = getDefaultNeuralBundle,
    bpTable: BpTable | null = null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
    getModels: () => readonly [CompiledAoiValueModel, CompiledAoiValueModel] = getDefaultAoiValueModels,
): Player {
    const setup = createNeuralSetupPicker(getBundle, bpTable);
    return {
        name,
        description,
        placesOwnSetup: true,
        pick(state, seat, moves, random) {
            if (moves.length <= 1) return moves[0];
            const chosen = setup(state, seat, moves, random);
            if (chosen !== null && chosen !== undefined) return chosen;
            if (state.phase === "setup") return pickRandomMove(state, moves, random);
            const models = getModels();
            const scored = scoreTurnAoiValue(state, seat, moves, weights, setup, models, blend);
            if (scored.length === 0) return moves[Math.floor(random() * moves.length)];
            const picked = pickBestTurn(scored, random);
            if (picked.action.t === "pass") {
                return lastRoundCleanupAoiValue(state, seat, moves, weights, models, blend) ?? picked.move;
            }
            return picked.move;
        },
    };
}
