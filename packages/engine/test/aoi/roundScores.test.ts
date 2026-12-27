import { describe, it, expect } from "vitest";
import {
    CITY_TILE_IDS, DISCIPLINES, FINAL_ROUND_SCORE_CONFLICTS, FINAL_ROUND_SCORE_IDS, FINAL_ROUND_SCORES, ROUND_SCORE_IDS,
    ROUND_SCORE_TILES, createGame, pickFinalRoundScore, pickRoundScores, seedFromString, shuffle,
    type RoundScoreId,
} from "../../src/aoi/index.ts";

/** 第 1~5 轮里，每门学科的科学奖励出现了几次 */
function disciplineCounts(rounds: RoundScoreId[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const id of rounds.slice(0, 5)) {
        const d = ROUND_SCORE_TILES[id].science.discipline;
        counts[d] = (counts[d] ?? 0) + 1;
    }
    return counts;
}

describe("回合计分板块的数据", () => {
    it("16 块（基础 12 + 船扩规则书 4 块，不再抽 tradeMarkBankingSailing），编号和 id 一致", () => {
        expect(ROUND_SCORE_IDS).toHaveLength(16);
        expect(ROUND_SCORE_IDS).not.toContain("tradeMarkBankingSailing");
        for (const id of ROUND_SCORE_IDS) expect(ROUND_SCORE_TILES[id].id).toBe(id);
    });
    it("每门学科的科学奖励都是 4 块", () => {
        for (const d of DISCIPLINES) {
            expect(ROUND_SCORE_IDS.filter((id) => ROUND_SCORE_TILES[id].science.discipline === d)).toHaveLength(4);
        }
    });
    it("船扩那 4 块（含老存档保留的 tradeMarkBankingSailing）：左半边的行动、分数，右半边给的是帆船 / 解锁 / 航海等级", () => {
        expect(ROUND_SCORE_TILES.coloniseMedicine).toEqual({
            id: "coloniseMedicine", action: "colonise", vp: 3,
            science: { discipline: "medicine", per: 4, reward: {}, ships: 1 },
        });
        expect(ROUND_SCORE_TILES.tradeMarkEngineering.science).toEqual({ discipline: "engineering", per: 6, reward: {}, sailing: 1 });
        expect(ROUND_SCORE_TILES.cityLaw).toEqual({
            id: "cityLaw", action: "city", vp: 5,
            science: { discipline: "law", per: 4, reward: {}, ships: 1 },
        });
        expect(ROUND_SCORE_TILES.tradeMarkBanking).toEqual({
            id: "tradeMarkBanking", action: "tradeMark", vp: 2,
            science: { discipline: "banking", per: 6, reward: { unlocks: 1 } },
        });
        expect(ROUND_SCORE_TILES.tradeMarkBankingSailing).toEqual({
            id: "tradeMarkBankingSailing", action: "tradeMark", vp: 2,
            science: { discipline: "banking", per: 6, reward: {}, sailing: 1 },
        });
    });
    it("核对几块：建学校 4 分、银行每 1 级 1 金币；拿城市板块 5 分、工程每 4 级 1 铲", () => {
        expect(ROUND_SCORE_TILES.schoolBanking).toEqual({
            id: "schoolBanking", action: "school", vp: 4,
            science: { discipline: "banking", per: 1, reward: { coins: 1 } },
        });
        expect(ROUND_SCORE_TILES.cityEngineering.science).toEqual({ discipline: "engineering", per: 4, reward: { spades: 1 } });
    });
});

describe("开局摆回合计分板块", () => {
    it("没有限制要遵守时：洗好的前 6 块从第 6 轮往下摆", () => {
        const shuffled: RoundScoreId[] = [
            "workshopLaw", "workshopBanking", "guildMedicine", "trackEngineering", "schoolBanking", "levelMedicine",
            "guildLaw", "bigMedicine", "bigBanking", "spadeEngineering", "cityEngineering", "innovationLaw",
        ];
        expect(pickRoundScores(shuffled)).toEqual([
            "levelMedicine", "schoolBanking", "trackEngineering", "guildMedicine", "workshopBanking", "workshopLaw",
        ]);
    });
    it("铲子那块先翻出来：跳过第 6、5 轮，放在第 4 轮", () => {
        const shuffled: RoundScoreId[] = [
            "spadeEngineering", "workshopLaw", "workshopBanking", "guildMedicine", "trackEngineering", "schoolBanking",
            "levelMedicine", "guildLaw", "bigMedicine", "bigBanking", "cityEngineering", "innovationLaw",
        ];
        const rounds = pickRoundScores(shuffled);
        expect(rounds[5]).toBe("workshopLaw");
        expect(rounds[4]).toBe("workshopBanking");
        expect(rounds[3]).toBe("spadeEngineering");
    });
    it("第 1~5 轮已经有 2 块法律：第 3 块法律跳过，换下一块", () => {
        const shuffled: RoundScoreId[] = [
            "workshopBanking", "workshopLaw", "guildLaw", "innovationLaw", "guildMedicine", "trackEngineering",
            "schoolBanking", "levelMedicine", "bigMedicine", "bigBanking", "spadeEngineering", "cityEngineering",
        ];
        expect(pickRoundScores(shuffled)).toEqual([
            "schoolBanking", "trackEngineering", "guildMedicine", "guildLaw", "workshopLaw", "workshopBanking",
        ]);
    });
    it("第 6 轮的科学奖励被盖住，不算：3 块法律可以都上场", () => {
        const shuffled: RoundScoreId[] = [
            "workshopLaw", "guildLaw", "innovationLaw", "workshopBanking", "guildMedicine", "trackEngineering",
            "schoolBanking", "levelMedicine", "bigMedicine", "bigBanking", "spadeEngineering", "cityEngineering",
        ];
        expect(pickRoundScores(shuffled)).toEqual([
            "trackEngineering", "guildMedicine", "workshopBanking", "innovationLaw", "guildLaw", "workshopLaw",
        ]);
    });
    it("随便开 200 局：第 1~5 轮同一门学科的科学奖励绝不超过 2 块（不会出现 3 次）；铲子那块不在第 5、6 轮；6 块都不一样", () => {
        for (let i = 0; i < 200; i++) {
            const game = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, `rs-${i}`);
            const rounds = game.board.roundScores;
            expect(new Set(rounds).size).toBe(6);
            expect(rounds.slice(4)).not.toContain("spadeEngineering");
            for (const n of Object.values(disciplineCounts(rounds))) expect(n).toBeLessThanOrEqual(2);
        }
    });
    it("拿 16 块硬洗 2000 次：每次都能摆满 6 轮，且每门学科在前 5 轮最多 2 块", () => {
        for (let i = 0; i < 2000; i++) {
            const shuffled = shuffle([...ROUND_SCORE_IDS], seedFromString(`pick-${i}`))[0];
            const rounds = pickRoundScores(shuffled);
            expect(rounds).toHaveLength(6);
            expect(rounds.every((id) => id !== undefined)).toBe(true);
            expect(new Set(rounds).size).toBe(6);
            for (const n of Object.values(disciplineCounts(rounds))) expect(n).toBeLessThanOrEqual(2);
        }
    });
});

describe("最终轮次计分板块", () => {
    it("5 块（基础 4 + 船扩规则书 1 块 tradeMark）：新局不抽 bigBuilding", () => {
        expect(FINAL_ROUND_SCORE_IDS).toHaveLength(5);
        expect(FINAL_ROUND_SCORE_IDS).not.toContain("bigBuilding");
        expect(FINAL_ROUND_SCORES.tradeMark).toEqual({ id: "tradeMark", action: "tradeMark", vp: 2 });
        expect(FINAL_ROUND_SCORES.bigBuilding).toEqual({ id: "bigBuilding", action: "bigBuilding", vp: 5 });
    });
    it("不能和第 6 轮的左半边撞行动：贸易标记那块还排斥殖民，大建筑那块排斥大建筑", () => {
        // 第 6 轮是"每放置 1 个贸易标记 2 分"：跳过 tradeMark 这块
        expect(pickFinalRoundScore(["tradeMark", "guild"], "tradeMarkBanking")).toBe("guild");
        // 第 6 轮是"殖民 3 分"：tradeMark 那块也得跳过
        expect(pickFinalRoundScore(["tradeMark", "school"], "coloniseMedicine")).toBe("school");
        // 第 6 轮是"建大建筑 5 分"：跳过 bigBuilding
        expect(pickFinalRoundScore(["bigBuilding", "workshop"], "bigMedicine")).toBe("workshop");
        // 工坊和版图边缘建工坊互相排斥（和以前一样）
        expect(pickFinalRoundScore(["borderWorkshop", "school"], "workshopLaw")).toBe("school");
        expect(pickFinalRoundScore(["workshop", "school"], "cityEngineering")).toBe("workshop");
        // 不撞的时候按洗好的顺序取第一块
        expect(pickFinalRoundScore(["tradeMark", "bigBuilding"], "cityEngineering")).toBe("tradeMark");
    });
    it("随便开 400 局：终局板块一定不和第 6 轮撞，也不会开不了局", () => {
        for (let i = 0; i < 400; i++) {
            const game = createGame({ playerCount: i % 4 === 0 ? 4 : 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, `fr-${i}`);
            const round6 = game.board.roundScores[5];
            const final = game.board.finalRoundScore;
            expect(FINAL_ROUND_SCORES[final]).toBeDefined();
            expect(FINAL_ROUND_SCORE_CONFLICTS[final]).not.toContain(ROUND_SCORE_TILES[round6].action);
        }
    });
});

describe("开局的城市板块", () => {    it("7 种，每种 3 张", () => {
        const game = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" } }, "city");
        expect(Object.keys(game.board.cityTilesLeft).sort()).toEqual([...CITY_TILE_IDS].sort());
        for (const id of CITY_TILE_IDS) expect(game.board.cityTilesLeft[id]).toBe(3);
    });
});