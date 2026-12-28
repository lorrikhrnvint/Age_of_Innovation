// 自主开局设置（88 版起）：轮抽 / 选组合前由房主设置回合计分板、创新板块、能力板块、书本行动
import { describe, expect, it } from "vitest";
import {
    applyMove, availableBookActions, availableCompetencies, availableFinalRoundScores,
    availableInnovations, availableRoundScores, availableSecondFinalScores, createGame,
    defaultCustomSetupChoice, getLegalMoves, invariantErrors, validateMove,
    type CustomSetupChoice,
} from "../../src/aoi/index.ts";

describe("自主开局设置（customSetup）", () => {
    it("开启自主设置后，在轮抽前先由指定房主座位完成设置，再进入轮抽", () => {
        const state = createGame({
            playerCount: 3,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake" },
            expansion: true,
            ships: true,
            secondFinalScore: true,
            customSetup: true,
            customSetupSeat: 2,
        }, "custom-setup-seed-1");

        expect(state.phase).toBe("setup");
        expect(state.pending).toEqual([{ id: "customSetup", seat: 2, kind: "customSetup" }]);
        // 其他座位不能回应
        const fallback = defaultCustomSetupChoice(state);
        expect(validateMove(state, 0, { t: "decide", id: "customSetup", choice: fallback })).toBe("not-your-decision");
        expect(getLegalMoves(state, 2)).toHaveLength(1);

        const roundPool = availableRoundScores(state.options);
        const finalPool = availableFinalRoundScores(state.options);
        const secondPool = availableSecondFinalScores(state.options);
        const innovPool = availableInnovations(state.options);
        const compPool = availableCompetencies(state.options);
        const bookPool = availableBookActions(state.options);

        // 构造一套与默认不同的合法配置
        const custom: CustomSetupChoice = {
            kind: "customSetup",
            roundScores: [
                "spadeEngineering", // R1
                "workshopLaw",      // R2
                "guildMedicine",    // R3
                "schoolBanking",    // R4
                "bigMedicine",      // R5
                "innovationLaw",    // R6 (action: innovation)
            ],
            finalRoundScore: "tradeMark", // 与 innovation 不冲突
            secondFinalScore: secondPool[2],
            innovations: innovPool.slice(0, 8), // 3 人局 8 格
            competencies: compPool.slice(0, 12),
            extraCompetencies: compPool.slice(12, 16),
            bookActions: ["power5", "levels2", "shipMove2"],
        };
        expect(roundPool.length).toBe(16);
        expect(finalPool.length).toBe(5);
        expect(bookPool.length).toBe(12);
        expect(validateMove(state, 2, { t: "decide", id: "customSetup", choice: custom })).toBeNull();

        const applied = applyMove(state, 2, { t: "decide", id: "customSetup", choice: custom });
        const next = applied.state;
        expect(applied.events).toContainEqual({ type: "customSetupApplied", seat: 2 });
        expect(next.board.roundScores).toEqual(custom.roundScores);
        expect(next.board.finalRoundScore).toBe("tradeMark");
        expect(next.board.secondFinalScore).toBe(secondPool[2]);
        expect(next.board.innovationDisplay.map((s) => s.tile)).toEqual(custom.innovations);
        expect(next.board.competencyGrid.banking).toEqual(custom.competencies.slice(0, 3));
        expect(next.board.extraCompetencySlots?.map((s) => s.tile)).toEqual(custom.extraCompetencies);
        expect(next.board.bookActions).toEqual(custom.bookActions);
        // 紧接着进入轮抽
        expect(next.pending[0]?.kind).toBe("draftPick");
        expect(invariantErrors(next)).toEqual([]);
    });

    it("非法配置会被 validateMove 拦截（铲子板放第 5/6 轮、同学科超过 2 块、终局冲突、书本行动互斥）", () => {
        const state = createGame({
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "sets" },
            expansion: true,
            ships: true,
            customSetup: true,
            customSetupSeat: 0,
        }, "custom-setup-seed-2");
        const base = defaultCustomSetupChoice(state);

        // 铲子板放到第 5 轮
        const badSpade: CustomSetupChoice = {
            ...base,
            roundScores: ["workshopLaw", "guildMedicine", "schoolBanking", "bigMedicine", "spadeEngineering", "innovationLaw"],
            finalRoundScore: "guild",
        };
        expect(validateMove(state, 0, { t: "decide", id: "customSetup", choice: badSpade })).toBe("invalid-choice");

        // 终局计分板与第 6 轮行动冲突（均为 workshop）
        const badFinal: CustomSetupChoice = {
            ...base,
            roundScores: ["spadeEngineering", "guildLaw", "guildMedicine", "schoolBanking", "bigMedicine", "workshopBanking"],
            finalRoundScore: "borderWorkshop",
        };
        expect(validateMove(state, 0, { t: "decide", id: "customSetup", choice: badFinal })).toBe("invalid-choice");

        // 书本行动互斥：tradeMarkVp 与 guildVp 同时选
        const badBooks: CustomSetupChoice = {
            ...base,
            bookActions: ["tradeMarkVp", "guildVp", "power5"],
        };
        expect(validateMove(state, 0, { t: "decide", id: "customSetup", choice: badBooks })).toBe("invalid-choice");

        // 2 人局修改回合计分板时同步重算中立派系学科等级
        const valid2p: CustomSetupChoice = {
            ...base,
            roundScores: ["spadeEngineering", "workshopLaw", "guildLaw", "schoolBanking", "bigMedicine", "innovationLaw"],
            finalRoundScore: "guild",
        };
        const after = applyMove(state, 0, { t: "decide", id: "customSetup", choice: valid2p }).state;
        // R1~R5: eng +1, law +3, law +3, bank +1, med +2（基础均为 2）
        expect(after.board.neutral?.science).toEqual({
            banking: 3,
            law: 8,
            engineering: 3,
            medicine: 4,
        });
        expect(after.pending[0]?.kind).toBe("pickSet");
    });
});
