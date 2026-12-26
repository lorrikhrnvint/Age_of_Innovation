// DraftNet + PlacementNet 开局与建筑落位决策器：
//  1. 接管开局轮抽 (draftPick)、固定组合选组 (pickSet) 与建宫殿选板块 (palaceTile)
//  2. 接管初始建筑落位 (initialWorkshop / setup placeBuilding) 以及局中免费放建筑 (placeBuilding)
//  3. 权重缺失时：选组/轮抽平滑回退到现有 bpPicker(bpTable)；初始落位回退到轻量几何启发式（临河+邻接吸能+双工坊分路）
import type { GameState, Move, Seat } from "@aoi/engine/aoi";
import { confidenceAlpha } from "../features/commonFeatures.js";
import { DRAFT_FEATURE_DIM, extractDraftFeatures } from "../features/draftFeatures.js";
import { PLACE_FEATURE_DIM, extractPlaceFeatures, extractPlacementTarget } from "../features/placeFeatures.js";
import { bpPicker, type SetupPicker } from "../setup/bpPick.js";
import type { BpTable } from "../setup/bpRates.js";
import type { CompiledNeuralBundle } from "./nnMath.js";

const scratchDraft = new Float32Array(DRAFT_FEATURE_DIM);
const scratchPlace = new Float32Array(PLACE_FEATURE_DIM);

type DecideMove = Extract<Move, { t: "decide" }>;

function filterDecides(moves: readonly Move[], kind: string): DecideMove[] {
    return moves.filter((m): m is DecideMove => m.t === "decide" && m.choice.kind === kind);
}

function pickTopScored<T>(items: readonly T[], scoreFn: (item: T) => number, random: () => number): T {
    let bestScore = -Infinity;
    const scores = new Float64Array(items.length);
    for (let i = 0; i < items.length; i++) {
        const s = scoreFn(items[i]);
        const val = Number.isFinite(s) ? s : -1e9;
        scores[i] = val;
        if (val > bestScore) bestScore = val;
    }
    const tied: T[] = [];
    for (let i = 0; i < items.length; i++) {
        if (scores[i] >= bestScore - 1e-6) tied.push(items[i]);
    }
    return tied[Math.floor(random() * tied.length)];
}

/** 当未加载 PlacementNet 权重时的地图无关几何启发式兜底（优于纯随机落位） */
export function heuristicPlacementScore(state: GameState, seat: Seat, move: Move): number {
    const f = extractPlaceFeatures(state, seat, move, scratchPlace);
    // 利用 placeFeatures 已标准化的关键几何分量：
    // f[10]=riverside, f[15]=reach1, f[19]=empty1, f[28]=0铲邻格, f[29]=1铲邻格, f[32]=nearest3Spades,
    // f[38]=netNewReach1（双工坊分路扩张净增量）, f[40]=adjOppCount, f[41]=hasAdjOpp, f[47]=完全孤立惩罚, f[48]=航海家临河契合
    const riverside = f[10];
    const reach1 = f[15];
    const empty1 = f[19];
    const easyNeighbors = f[28] * 1.2 + f[29] * 0.8;
    const spadeBurden = f[32];
    const netNewReach1 = f[38];
    const hasAdjOpp = f[41];
    const adjOppDensity = f[40];
    const isolated = f[47];
    const riverSynergy = f[48];

    return (
        riverside * 1.4 +
        riverSynergy * 2.5 +
        reach1 * 2.0 +
        empty1 * 1.8 +
        easyNeighbors * 1.5 -
        spadeBurden * 1.6 +
        netNewReach1 * 2.6 +
        hasAdjOpp * 2.2 +
        adjOppDensity * 0.6 -
        isolated * 2.0
    );
}

/**
 * 仅接管开局阶段初始建筑落位（initialWorkshop / setup placeBuilding）的 PlacementNet 决策器：
 *  - 标准 4 人主配置 (α=1.0) 且已加载权重时直接用 PlacementNet 打分
 *  - 其他人数 / 地图 / 扩展 / DIY / 民间派系 / 电脑开关按 α 与地图无关几何启发式融合
 *  - 权重未加载时平滑回退到几何启发式
 *  - 非 setup 阶段或非落位决策返回 null
 */
export function createPlacementPicker(
    getBundle: () => CompiledNeuralBundle | null,
): SetupPicker {
    return (state: GameState, seat: Seat, moves: readonly Move[], random: () => number): Move | null => {
        if (state.phase !== "setup") return null;
        const placeMoves = moves.filter((m) => extractPlacementTarget(state, seat, m) !== null);
        if (placeMoves.length === 0) return null;
        if (placeMoves.length === 1) return placeMoves[0];
        const bundle = getBundle();
        const alpha = confidenceAlpha(state);
        const placeNet = bundle?.placementNet ?? null;
        if (placeNet !== null) {
            return pickTopScored(
                placeMoves,
                (m) => {
                    const nnScore = placeNet.forward(extractPlaceFeatures(state, seat, m, scratchPlace))[0];
                    return alpha >= 0.99 ? nnScore : alpha * nnScore + (1 - alpha) * heuristicPlacementScore(state, seat, m);
                },
                random,
            );
        }
        return pickTopScored(placeMoves, (m) => heuristicPlacementScore(state, seat, m), random);
    };
}

/**
 * 构造 AI Pro 的全流程开局与落位选择器：
 *  - draftPick / pickSet / palaceTile：优先用 DraftNet（非主配置下与 BP 胜率加权融合），无权重时回退 bpPicker
 *  - initialWorkshop / placeBuilding：优先用 PlacementNet，无权重时回退几何启发式
 */
export function createNeuralSetupPicker(
    getBundle: () => CompiledNeuralBundle | null,
    bpTable: BpTable | null = null,
): SetupPicker {
    const fallbackBp = bpTable ? bpPicker(bpTable) : null;

    return (state: GameState, seat: Seat, moves: readonly Move[], random: () => number): Move | null => {
        const bundle = getBundle();
        const alpha = confidenceAlpha(state);

        // 1. 初始工坊 / 灯塔 / 僧侣大学 / 局中免费放建筑
        //    - setup 阶段：所有配置均由 PlacementNet（或几何启发式兜底）接管
        //    - actions 阶段：仅在标准 4 人主配置 (α=1.0) 且已加载权重时由 PlacementNet 直接落位；
        //      非主配置（2/3/5 人、扩展、DIY）交回回合搜索 applyMove + evaluate 精确算账
        const placeMoves = moves.filter((m) => extractPlacementTarget(state, seat, m) !== null);
        if (placeMoves.length > 0) {
            if (placeMoves.length === 1) return placeMoves[0];
            const placeNet = bundle?.placementNet ?? null;
            if (state.phase !== "setup" && (placeNet === null || alpha < 0.99)) {
                return null;
            }
            if (placeNet !== null) {
                return pickTopScored(
                    placeMoves,
                    (m) => {
                        const nnScore = placeNet.forward(extractPlaceFeatures(state, seat, m, scratchPlace))[0];
                        return alpha >= 0.99 ? nnScore : alpha * nnScore + (1 - alpha) * heuristicPlacementScore(state, seat, m);
                    },
                    random,
                );
            }
            return pickTopScored(placeMoves, (m) => heuristicPlacementScore(state, seat, m), random);
        }

        // 2. 轮抽 / 固定组合 / 选宫殿板块
        //    - setup 阶段：DraftNet（或 BP 胜率表兜底）全权接管
        //    - actions 阶段（建宫殿选 palaceTile）：仅在标准 4 人主配置 (α=1.0) 且有 DraftNet 时接管；
        //      非主配置（如 2 人局或 DIY 改版宫殿板）交回回合搜索 applyMove + evaluate 按实际面板效果挑最优
        const rawDraftPicks = filterDecides(moves, "draftPick");
        // DraftNet 只在基础 4 类（规划板/派系/奖励板块/宫殿板块）上训练过；船扩轮抽多出的 shipSkill 留到 4 类都拿完后再挑
        const coreDraftPicks = rawDraftPicks.filter(
            (m) => m.choice.kind === "draftPick" && m.choice.item.category !== "shipSkill",
        );
        const draftMoves = [
            ...(coreDraftPicks.length > 0 ? coreDraftPicks : rawDraftPicks),
            ...filterDecides(moves, "pickSet"),
            ...filterDecides(moves, "palaceTile"),
        ];
        if (draftMoves.length > 0) {
            if (draftMoves.length === 1) return draftMoves[0];
            const draftNet = bundle?.draftNet ?? null;
            if (state.phase !== "setup" && (draftNet === null || alpha < 0.99)) {
                return null;
            }
            if (draftNet !== null) {
                const bpPickMove = alpha < 0.99 && fallbackBp ? fallbackBp(state, seat, moves, random) : null;
                return pickTopScored(
                    draftMoves,
                    (m) => {
                        const nnScore = draftNet.forward(extractDraftFeatures(state, seat, m, scratchDraft))[0];
                        const bpBonus = bpPickMove === m ? 1.5 * (1 - alpha) : 0;
                        return alpha * nnScore + bpBonus;
                    },
                    random,
                );
            }
            if (fallbackBp !== null) {
                return fallbackBp(state, seat, moves, random);
            }
        }

        return null;
    };
}
