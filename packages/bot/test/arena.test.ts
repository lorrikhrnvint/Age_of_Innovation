// 评测台自己的测试：配对、下结论、算局数、随机数。都是纯计算，不真打对局
import { describe, expect, it } from "vitest";
import {
    hashSeed, lineupsFor, randomFrom, reportOf, seedOutcome, seedsNeeded, streamFor, summarize, winShareOf,
    DEFAULT_CONFIG, type GameResult, type MatchConfig, type SeedRecord,
} from "../src/index.ts";

const game = (scores: number[]): GameResult => ({ scores, factions: [], steps: 100 });

describe("配对", () => {
    it("2 人局：2 局，A、B 各坐一次 0 号", () => {
        expect(lineupsFor(2)).toEqual([["A", "B"], ["B", "A"]]);
    });

    it("4 人局：8 局；每种电脑坐每个座位的次数一样多", () => {
        const lineups = lineupsFor(4);
        expect(lineups).toHaveLength(8);
        for (let seat = 0; seat < 4; seat++) {
            const a = lineups.filter((l) => l[seat] === "A").length;
            expect(a).toBe(4);
        }
        // 前 4 局是 A 一个对 3 个 B，A 依次坐 0~3 号
        lineups.slice(0, 4).forEach((l, s) => {
            expect(l.filter((x) => x === "A")).toHaveLength(1);
            expect(l[s]).toBe("A");
        });
        lineups.slice(4).forEach((l) => expect(l.filter((x) => x === "B")).toHaveLength(1));
    });

    it("占第一名的份额：并列第一的平分", () => {
        expect(winShareOf(["A", "B", "B", "B"], [80, 70, 60, 50])).toBe(1);
        expect(winShareOf(["A", "B", "B", "B"], [80, 80, 60, 50])).toBe(0.5);
        expect(winShareOf(["B", "A", "A", "A"], [80, 80, 80, 50])).toBe(2 / 3);
        expect(winShareOf(["A", "B"], [50, 60])).toBe(0);
    });

    it("2 人局一个种子：分差、份额", () => {
        const o = seedOutcome(7, lineupsFor(2), [game([80, 70]), game([60, 75])])!;
        // 第 1 局 A 80 B 70；第 2 局 B 60 A 75
        expect(o.margin).toBe((10 + 15) / 2);
        expect(o.winShareA).toBe(1);
        expect(o.soloWinA).toBe(1);
        expect(o.scoreA).toBe(77.5);
        expect(o.scoreB).toBe(65);
    });

    it("4 人局一个种子：A 一个的局算 A − B 的平均；B 一个的局算 A 的平均 − B", () => {
        const lineups = lineupsFor(4);
        const results = lineups.map((l) => game(l.map((s) => (s === "A" ? 70 : 60))));
        const o = seedOutcome(1, lineups, results)!;
        expect(o.margin).toBe(10);
        // A 一个时 A 第一（份额 1）；B 一个时第一名是 3 个 A 并列（份额 1）
        expect(o.winShareA).toBe(1);
        expect(o.soloWinA).toBe(1);
    });

    it("一样强（分数只看座位、不看是谁）：分差是 0，份额是 0.5", () => {
        const lineups = lineupsFor(4);
        const results = lineups.map(() => game([90, 80, 70, 60]));
        const o = seedOutcome(1, lineups, results)!;
        expect(o.margin).toBeCloseTo(0, 10);
        expect(o.winShareA).toBeCloseTo(0.5, 10);
        expect(o.soloWinA).toBeCloseTo(0.25, 10);
    });

    it("有一局出错，这个种子不算", () => {
        const bad: GameResult = { scores: null, factions: [], steps: 5, error: "第 5 步：出错了" };
        expect(seedOutcome(1, lineupsFor(2), [game([1, 2]), bad])).toBeNull();
    });
});

describe("下结论", () => {
    it("均值、标准差、区间", () => {
        const s = summarize([1, 2, 3, 4, 5]);
        expect(s.mean).toBe(3);
        expect(s.sd).toBeCloseTo(Math.sqrt(2.5), 10);
        expect(s.se).toBeCloseTo(Math.sqrt(2.5) / Math.sqrt(5), 10);
        expect(s.high - s.low).toBeCloseTo(2 * 1.96 * s.se, 10);
    });

    it("区间整个在 0 上面是更强，整个在下面是更弱，跨过 0 是没定论", () => {
        const around = (center: number) => Array.from({ length: 100 }, (_, i) => center + (i % 2 === 0 ? 1 : -1));
        expect(summarize(around(3)).verdict).toBe("更强");
        expect(summarize(around(-3)).verdict).toBe("更弱");
        expect(summarize(around(0.05)).verdict).toBe("没定论");
    });

    it("份额和 0.5 比", () => {
        const xs = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 0.62 : 0.58));
        expect(summarize(xs, 0.5).verdict).toBe("更强");
        expect(summarize(xs, 0.7).verdict).toBe("更弱");
    });

    it("少于 30 个种子不下结论", () => {
        expect(summarize(Array.from({ length: 29 }, () => 5 + Math.random())).verdict).toBe("没定论");
    });

    it("要几个种子：标准差 10、想分辨 2 分，要 (2.8 × 10 ÷ 2)² ≈ 197 个", () => {
        expect(seedsNeeded(10, 2)).toBe(197);
        expect(seedsNeeded(10, 5)).toBe(32);
    });
});

describe("随机数", () => {
    it("同一串名字，同一串随机数", () => {
        const a = streamFor(3, "game", 0, 1);
        const b = streamFor(3, "game", 0, 1);
        for (let i = 0; i < 20; i++) expect(a()).toBe(b());
    });

    it("名字不一样，随机数不一样；都在 [0, 1) 里", () => {
        expect(hashSeed(3, "game", 0, 1)).not.toBe(hashSeed(3, "game", 1, 1));
        const r = randomFrom(hashSeed("x"));
        for (let i = 0; i < 1000; i++) {
            const x = r();
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThan(1);
        }
    });
});

describe("报告", () => {
    it("写得出来，结论在里面", () => {
        const config: MatchConfig = { ...DEFAULT_CONFIG, a: "random", b: "random", players: 2, seeds: 40 };
        const records: SeedRecord[] = Array.from({ length: 40 }, (_, i) => ({
            seed: i + 1, ms: 1000, results: [game([80 + (i % 3), 70]), game([60, 75 + (i % 2)])],
        }));
        const text = reportOf(config, records);
        expect(text).toContain("**更强**");
        expect(text).toContain("| 局数 | 80（每个种子 2 局，换座位） |");
        expect(text).not.toContain("出错的局 |\n## ");
    });
});
