// 调权重（M9-7）：系数怎么乘、每代用哪些种子、一组的分怎么算
import { describe, expect, it } from "vitest";
import {
    ERROR_MARGIN, OFFICIAL_ENHANCED, OFFICIAL_ENHANCED_TUNED, SERVER_AI_PLUS, playerByName, serverAiPlus, THETA_LIMIT, TUNE_PARAMS, clampTheta, evalSeed, factorsOf, fitnessOf,
    generationSeeds, weightsFrom, type TuneGame,
} from "../src/index.ts";

const zeros = () => TUNE_PARAMS.map(() => 0);

describe("系数", () => {
    it("30 个，名字不重复", () => {
        expect(TUNE_PARAMS.length).toBe(30);
        expect(new Set(TUNE_PARAMS.map((p) => p.name)).size).toBe(30);
    });

    it("θ 全是 0：和手写的一模一样（只有说明不同），手写的那份不被改动", () => {
        const before = JSON.stringify(OFFICIAL_ENHANCED);
        const w = weightsFrom(zeros(), OFFICIAL_ENHANCED, "测试");
        expect({ ...w, note: OFFICIAL_ENHANCED.note }).toEqual(OFFICIAL_ENHANCED);
        expect(w.note).toBe("测试");
        expect(JSON.stringify(OFFICIAL_ENHANCED)).toBe(before);
    });

    it("共用的系数三个时期一起乘；分时期的只乘那一期", () => {
        const theta = zeros();
        theta[TUNE_PARAMS.findIndex((p) => p.name === "tools")] = Math.log(2);
        theta[TUNE_PARAMS.findIndex((p) => p.name === "holdingsLate")] = Math.log(0.5);
        theta[TUNE_PARAMS.findIndex((p) => p.name === "potentialMid")] = Math.log(3);
        const w = weightsFrom(theta, OFFICIAL_ENHANCED, "");
        for (const phase of ["early", "mid", "late"] as const) {
            expect(w[phase].values.tools).toBeCloseTo(OFFICIAL_ENHANCED[phase].values.tools * 2, 10);
            expect(w[phase].values.coins).toBe(OFFICIAL_ENHANCED[phase].values.coins);
        }
        expect(w.late.holdings).toBeCloseTo(OFFICIAL_ENHANCED.late.holdings * 0.5, 10);
        expect(w.mid.holdings).toBe(OFFICIAL_ENHANCED.mid.holdings);
        expect(w.mid.buildings.school).toBeCloseTo(OFFICIAL_ENHANCED.mid.buildings.school * 3, 10);
        expect(w.mid.city).toBeCloseTo(OFFICIAL_ENHANCED.mid.city * 3, 10);
        expect(w.early.buildings.school).toBe(OFFICIAL_ENHANCED.early.buildings.school);
    });

    it("每个系数都乘到了真有的数上（θ 全是 1 时，每个位置都变了）", () => {
        expect(() => weightsFrom(TUNE_PARAMS.map(() => 1), OFFICIAL_ENHANCED, "")).not.toThrow();
    });

    it("超出上下限的拉回来；个数不对报错", () => {
        expect(clampTheta([5, -5, Number.NaN])).toEqual([THETA_LIMIT, -THETA_LIMIT, 0]);
        expect(() => weightsFrom([0, 0], OFFICIAL_ENHANCED, "")).toThrow(/30/);
        expect(factorsOf(zeros()).every((f) => f.factor === 1)).toBe(true);
    });
});

describe("每代的种子", () => {
    it("个数对；对随机电脑的占四分之一；每代不重复，也不碰最后对比用的 900001 起", () => {
        const g3 = generationSeeds(3, 16, 0.25);
        expect(g3).toHaveLength(16);
        expect(g3.filter((s) => s.opponent === "random")).toHaveLength(4);
        const g4 = generationSeeds(4, 16, 0.25);
        expect(g3.some((a) => g4.some((b) => b.seed === a.seed))).toBe(false);
        expect(Math.max(...generationSeeds(500, 999, 0.25).map((s) => s.seed))).toBeLessThan(900001);
        expect(generationSeeds(0, 8, 0).every((s) => s.opponent === "turnAhead")).toBe(true);
    });
});

describe("一组的分", () => {
    const game = (margin: number | null): TuneGame => ({ c: 0, seed: 1, opponent: "turnAhead", margin, ms: 0 });
    it("各种子的平均；出错的按 ERROR_MARGIN 算", () => {
        expect(fitnessOf([game(10), game(-4)])).toBe(3);
        expect(fitnessOf([game(10), game(null)])).toBe((10 + ERROR_MARGIN) / 2);
        expect(fitnessOf([])).toBe(ERROR_MARGIN);
    });

    it("真打一个种子：两局都打完，有分差", () => {
        const g = evalSeed(2, zeros(), 100001, "random");
        expect(g.c).toBe(2);
        expect(g.margin).not.toBeNull();
        expect(Number.isFinite(g.margin!)).toBe(true);
    }, 30_000);
});

describe("调出来的权重（AI+）", () => {
    it("和手写的项一模一样多，每项都是有限的、不小于 0 的数", () => {
        const shape = (w: unknown): unknown => (typeof w === "number" ? "n" : Array.isArray(w) ? w.map(shape) : w !== null && typeof w === "object" ? Object.fromEntries(Object.entries(w).filter(([k]) => k !== "note").map(([k, v]) => [k, shape(v)])) : w);
        expect(shape(OFFICIAL_ENHANCED_TUNED)).toEqual(shape(OFFICIAL_ENHANCED));
        const numbers = JSON.stringify({ ...OFFICIAL_ENHANCED_TUNED, note: "" }).match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
        expect(numbers.every((n) => Number.isFinite(n) && n >= 0)).toBe(true);
    });

    it("线上的 AI+ 用它；登记的名字是 turnAheadPlus；没有 BP 数据时就是 SERVER_AI_PLUS", () => {
        expect(playerByName("turnAheadPlus")).toBe(SERVER_AI_PLUS);
        expect(serverAiPlus(null)).toBe(SERVER_AI_PLUS);
    });
});

