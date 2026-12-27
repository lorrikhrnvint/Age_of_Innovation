// 特征提取器与置信度门控单测（Step 2 验收准则 ① & ②）：
//  1. 2/3/4/5 人、小地图、扩展、DIY 平衡/板块/派系、民间派系下提取 267d / 180d / 68d 特征无 NaN、无越界
//  2. 官方专属 ID 条件掩码：被 DIY 改动 / 扩展新增 / 民间派系在官方位严格置 0 并激活 unknown 位，未改动官方项仍为 1
//  3. 已 pass 玩家活跃手牌资源显式解耦归零，且 α(s) 在非主配置下自动切换为 0.65
import { COMMUNITY_FACTIONS, registerCommunity } from "@aoi/community";
import {
    FACTION_IDS, applyMove, createGame, diyFactionsOf, getLegalMoves, pickRandomMove,
    type FactionId, type GameState, type SetupOptions,
} from "@aoi/engine/aoi";
import { describe, expect, it } from "vitest";
import {
    COMMON_FEATURE_DIM, DRAFT_FEATURE_DIM, PLACE_FEATURE_DIM, POLICY_FEATURE_DIM,
    capturePolicyStartSnapshot, confidenceAlpha, evaluateRelativeAll, extractCommonFeatures,
    extractCommonFeaturesAllSeats, extractDraftFeatures, extractPlaceFeatures, extractPlacementTarget,
    extractPolicyFeatures, isOfficialUnmodifiedBookAction, isOfficialUnmodifiedBonusTile,
    isOfficialUnmodifiedCompetency, isOfficialUnmodifiedFaction, isOfficialUnmodifiedInnovation,
    isOfficialUnmodifiedPalace,
} from "../src/features/index.ts";
import { evaluateRelativeFast } from "../src/model/neuralEval.ts";
import { OFFICIAL_ENHANCED_TUNED, setupModeOf, streamFor } from "../src/index.ts";

registerCommunity();
const communityIds = COMMUNITY_FACTIONS.map((m) => m.def.id as FactionId);

function assertCleanVector(vec: Float32Array, expectedDim: number): void {
    expect(vec.length).toBe(expectedDim);
    for (let i = 0; i < vec.length; i++) {
        expect(Number.isFinite(vec[i])).toBe(true);
        expect(vec[i]).toBeGreaterThanOrEqual(-10);
        expect(vec[i]).toBeLessThanOrEqual(10);
    }
}

function advanceToActionsAndSample(options: SetupOptions, seed = 101): GameState {
    let state = createGame(options, `feat-${seed}`);
    const random = streamFor(seed, "feat");
    let guard = 0;
    while (state.phase !== "ended" && guard++ < 400) {
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const legal = getLegalMoves(state, seat);

        // 在 setup 阶段顺便抽检 DraftNet 与 PlacementNet 特征
        for (const m of legal.slice(0, 4)) {
            if (m.t === "decide" && (m.choice.kind === "draftPick" || m.choice.kind === "pickSet" || m.choice.kind === "palaceTile")) {
                assertCleanVector(extractDraftFeatures(state, seat, m), DRAFT_FEATURE_DIM);
            }
            if (extractPlacementTarget(state, seat, m) !== null) {
                assertCleanVector(extractPlaceFeatures(state, seat, m), PLACE_FEATURE_DIM);
            }
        }

        if (state.phase === "actions" && state.round >= 2 && state.pending.length === 0) {
            break;
        }
        state = applyMove(state, seat, pickRandomMove(state, legal, random)).state;
    }
    return state;
}

describe("多配置特征提取完整性（零 NaN、零越界、维度恒定）", () => {
    const pyc = diyFactionsOf({ luorui: false, pyc: true });
    const both = diyFactionsOf({ luorui: true, pyc: true });
    const keepOfficial = Math.max(0, 7 - communityIds.length);

    const configs: Array<{ label: string; alpha: number; options: SetupOptions }> = [
        {
            label: "标准 4 人主配置（轮抽）",
            alpha: 1.0,
            options: { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("draft"), enhanced: true },
        },
        {
            label: "标准 4 人主配置（固定组合）",
            alpha: 1.0,
            options: { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true },
        },
        {
            label: "2 人局小地图 aoi-small",
            alpha: 0.65,
            options: { mapId: "aoi-small", playerCount: 2, setupMode: setupModeOf("sets"), enhanced: true },
        },
        {
            label: "3 人局",
            alpha: 0.65,
            options: { mapId: "aoi-base", playerCount: 3, setupMode: setupModeOf("draft"), enhanced: true },
        },
        {
            label: "5 人局 + 扩展",
            alpha: 0.65,
            options: { mapId: "aoi-base", playerCount: 5, setupMode: setupModeOf("draftAll"), enhanced: true, expansion: true },
        },
        {
            label: "4 人 DIY@洛瑞 + DIY@pyc + 扩展",
            alpha: 0.65,
            options: {
                mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("draft"), enhanced: true,
                expansion: true, diyBalance: true, diyTiles: true, ...(both ? { diyFactions: both } : {}),
            },
        },
        {
            label: "4 人 DIY@pyc 单独开启",
            alpha: 0.65,
            options: {
                mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true,
                ...(pyc ? { diyFactions: pyc } : {}),
            },
        },
        {
            label: "4 人民间派系混合局",
            alpha: 0.65,
            options: {
                mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true,
                communityFactions: communityIds, excludedFactions: FACTION_IDS.slice(keepOfficial),
            },
        },
    ];

    for (const cfg of configs) {
        it(`${cfg.label} -> 267d/180d/68d 全部有限且 α=${cfg.alpha}`, () => {
            const st = advanceToActionsAndSample(cfg.options, 202);
            expect(confidenceAlpha(st)).toBeCloseTo(cfg.alpha, 5);
            const allSeats = extractCommonFeaturesAllSeats(st);
            expect(allSeats).toHaveLength(st.players.length);
            for (const p of st.players) {
                const common = extractCommonFeatures(st, p.seat);
                assertCleanVector(common, COMMON_FEATURE_DIM);
                expect(Array.from(allSeats[p.seat])).toEqual(Array.from(common));
            }
            const activeSeat = st.turn!.seat;
            const snap = capturePolicyStartSnapshot(st, activeSeat);
            for (const m of getLegalMoves(st, activeSeat).slice(0, 5)) {
                const next = applyMove(st, activeSeat, m).state;
                assertCleanVector(extractPolicyFeatures(st, snap, m, next, false, -1.5), POLICY_FEATURE_DIM);
            }
            // 同时校验快速相对估值与逐座相对估值完全一致
            const relAll = evaluateRelativeAll(st, OFFICIAL_ENHANCED_TUNED);
            for (const p of st.players) {
                expect(evaluateRelativeFast(st, p.seat, OFFICIAL_ENHANCED_TUNED)).toBeCloseTo(relAll[p.seat], 8);
            }
        });
    }
});

describe("官方专属 ID 条件掩码与已 pass 手牌解耦", () => {
    it("仅当官方基础项在本局未被 DIY 修改时返回 true，改动项与民间/扩展项严格返回 false", () => {
        const cleanOpt: SetupOptions = { mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("draft"), enhanced: true };
        const diyOpt: SetupOptions = { ...cleanOpt, diyBalance: true, diyTiles: true };

        // 基础未改动局：12 官方派系皆为 true，民间派系为 false
        expect(isOfficialUnmodifiedFaction("philosophers", cleanOpt)).toBe(true);
        expect(isOfficialUnmodifiedFaction("u-bison" as FactionId, cleanOpt)).toBe(false);

        // 开启 diyBalance 后：被 DIY_FACTIONS 修改的 navigators 变为 false，未修改的 inventors 仍保持 true
        expect(isOfficialUnmodifiedFaction("navigators", diyOpt)).toBe(false);
        expect(isOfficialUnmodifiedFaction("inventors", diyOpt)).toBe(true);
        // 创新板：INNOVATIONS_BASE 中数值被 DIY 改动的 guild 变 false，同样被 DIY 改过的 colleges 也是 false；
        // 两版数值一样的 libraries 仍为 true
        expect(isOfficialUnmodifiedInnovation("colleges", diyOpt)).toBe(false);
        expect(isOfficialUnmodifiedInnovation("guild", diyOpt)).toBe(false);
        expect(isOfficialUnmodifiedInnovation("libraries", diyOpt)).toBe(true);
        // 只开 DIY@pyc（diyBalance 没开）：学院也算改过
        expect(isOfficialUnmodifiedInnovation("colleges", { ...cleanOpt, diyFactions: { omar: "pyc" } })).toBe(false);

        // 扩展板块 ID 始终为 false
        expect(isOfficialUnmodifiedPalace(18 as never, cleanOpt)).toBe(false);
        expect(isOfficialUnmodifiedCompetency("exp_dummy" as never, cleanOpt)).toBe(false);
        expect(isOfficialUnmodifiedBonusTile("exp_bonus" as never, cleanOpt)).toBe(false);
        expect(isOfficialUnmodifiedBookAction("exp_book" as never, cleanOpt)).toBe(false);
    });

    it("民间派系在 Block 4 官方派系 one-hot 的 12 位全为 0，unknown 标志位为 1", () => {
        const keepOfficial = Math.max(0, 7 - communityIds.length);
        const st = advanceToActionsAndSample({
            mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true,
            communityFactions: communityIds, excludedFactions: FACTION_IDS.slice(keepOfficial),
        }, 7);

        const commPlayer = st.players.find((p) => communityIds.includes(p.faction));
        expect(commPlayer).toBeDefined();
        const feats = extractCommonFeatures(st, commPlayer!.seat);
        // Block 1 (36) + Block 2 (65) + Block 3 (44) = 偏移 145 处为本方派系 12 + 1 unknown 位
        const facSlice = feats.slice(145, 145 + 12);
        const unknownFlag = feats[145 + 12];
        expect(Array.from(facSlice).every((v) => v === 0)).toBe(true);
        expect(unknownFlag).toBe(1);
    });

    it("玩家 passed=true 时，活跃手牌资源特征显式归零，仅保留终局 5:1 折分特征", () => {
        const st = advanceToActionsAndSample({
            mapId: "aoi-base", playerCount: 4, setupMode: setupModeOf("sets"), enhanced: true,
        }, 19);
        const richActive: GameState = {
            ...st,
            players: st.players.map((p, idx) =>
                idx === 0 ? { ...p, passed: false, coins: 15, tools: 8, scholars: 3 } : p,
            ),
        };
        const richPassed: GameState = {
            ...richActive,
            players: richActive.players.map((p, idx) => (idx === 0 ? { ...p, passed: true } : p)),
        };

        const fActive = extractCommonFeatures(richActive, 0);
        const fPassed = extractCommonFeatures(richPassed, 0);

        // Block 2 起始于索引 36：[36]=relScore, [37]=vp, [38]=coins*active, [39]=tools*active, [40]=scholars*active
        expect(fActive[38]).toBeCloseTo(1.0, 5);
        expect(fActive[39]).toBeCloseTo(0.8, 5);
        expect(fActive[40]).toBeCloseTo(0.75, 5);

        expect(fPassed[38]).toBe(0);
        expect(fPassed[39]).toBe(0);
        expect(fPassed[40]).toBe(0);
        // [50]=endgameResVp / 6 在 pass 前后仍保留终局 5:1 折算值
        expect(fPassed[50]).toBeGreaterThan(0);
        expect(fPassed[50]).toBeCloseTo(fActive[50], 5);
    });
});
