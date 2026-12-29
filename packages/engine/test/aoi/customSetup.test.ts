// 自主开局设置（88 版起）：轮抽 / 选组合前由房主设置回合计分板、创新板块、能力板块、书本行动
import { describe, expect, it } from "vitest";
import {
    applyMove, availableBonusTiles, availableBookActions, availableCompetencies, availableFinalRoundScores,
    availableInnovations, availableRoundScores, availableSecondFinalScores, createGame,
    defaultCustomBonusTilesChoice, defaultCustomSetupChoice, getLegalMoves, invariantErrors, validateMove,
    type BonusTileId, type CustomSetupChoice,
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

    it("轮抽模式下开启自主设置，所有玩家轮抽完成后房主可自主设置剩余回合奖励板", () => {
        let state = createGame({
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake" },
            expansion: true,
            ships: false,
            customSetup: true,
            customSetupSeat: 1,
        }, "custom-bonus-seed-1");

        // 1. 先完成自主开局设置
        state = applyMove(state, 1, { t: "decide", id: "customSetup", choice: defaultCustomSetupChoice(state) }).state;
        expect(state.pending[0]?.kind).toBe("draftPick");

        // 2. 所有玩家走完整个轮抽
        while (state.pending[0]?.kind === "draftPick") {
            const d = state.pending[0];
            const moves = getLegalMoves(state, d.seat);
            state = applyMove(state, d.seat, moves[0]).state;
        }

        // 3. 轮抽完成后，房主（座位 1）收到自主设置剩余回合奖励板决策
        const d = state.pending[0];
        expect(d?.kind).toBe("customBonusTiles");
        if (d?.kind !== "customBonusTiles") throw new Error("expected customBonusTiles");
        expect(d.seat).toBe(1);
        expect(d.count).toBe(3);

        const picked = new Set(state.players.map((p) => p.bonusTile));
        const allPool = availableBonusTiles(state.options);
        expect(d.options).toEqual(allPool.filter((id) => !picked.has(id)));

        // 非房主不能回应；重复或已被玩家拿走的板块会被拦截
        const def = defaultCustomBonusTilesChoice(state);
        expect(validateMove(state, 0, { t: "decide", id: d.id, choice: def })).toBe("not-your-decision");
        expect(validateMove(state, 1, { t: "decide", id: d.id, choice: { kind: "customBonusTiles", bonusTiles: [d.options[0], d.options[0], d.options[1]] } })).toBe("invalid-choice");
        const takenTile = state.players[0].bonusTile as BonusTileId;
        expect(validateMove(state, 1, { t: "decide", id: d.id, choice: { kind: "customBonusTiles", bonusTiles: [takenTile, d.options[0], d.options[1]] } })).toBe("invalid-choice");

        // 房主自主挑选 3 块不同的剩余回合奖励板
        const chosen: BonusTileId[] = [d.options[d.options.length - 1], d.options[d.options.length - 2], d.options[d.options.length - 3]];
        expect(validateMove(state, 1, { t: "decide", id: d.id, choice: { kind: "customBonusTiles", bonusTiles: chosen } })).toBeNull();

        const applied = applyMove(state, 1, { t: "decide", id: d.id, choice: { kind: "customBonusTiles", bonusTiles: chosen } });
        expect(applied.events).toContainEqual({ type: "customBonusTilesApplied", seat: 1, bonusTiles: chosen });
        expect(applied.state.board.bonusTiles).toEqual(chosen.map((id) => ({ id, coins: 1 })));
        expect(applied.state.pending[0]?.kind).not.toBe("customBonusTiles");
        expect(invariantErrors(applied.state)).toEqual([]);
    });

    it("88 版老存档开启自主设置时，轮抽完成后保持旧行为不插入 customBonusTiles", () => {
        let state = createGame({
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake" },
            customSetup: true,
            customSetupSeat: 0,
        }, "custom-bonus-legacy-88", 88);

        state = applyMove(state, 0, { t: "decide", id: "customSetup", choice: defaultCustomSetupChoice(state) }).state;
        while (state.pending[0]?.kind === "draftPick") {
            const d = state.pending[0];
            state = applyMove(state, d.seat, getLegalMoves(state, d.seat)[0]).state;
        }
        expect(state.pending[0]?.kind).not.toBe("customBonusTiles");
    });
});
