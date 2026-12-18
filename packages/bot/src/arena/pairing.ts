// 配对：同一个种子，两种电脑换座位各打几局，把开局的运气抵掉。
//  - 2 人局：2 局，A 坐 0 号、B 坐 0 号各一局
//  - 3 人及以上：2 × 人数局。A 一个对一群 B，A 轮流坐每个座位；再反过来 B 一个对一群 A
// 这样每种电脑坐每个座位的次数一样多，两种电脑一样强时，A 的平均分 − B 的平均分 期望是 0
import type { GameResult } from "./playGame.js";

export type Side = "A" | "B";

/** 每一局每个座位坐的是哪一边 */
export function lineupsFor(playerCount: number): Side[][] {
    if (playerCount === 2) return [["A", "B"], ["B", "A"]];
    const solo = (one: Side, rest: Side) => Array.from({ length: playerCount }, (_, s) =>
        Array.from({ length: playerCount }, (_, seat) => (seat === s ? one : rest)));
    return [...solo("A", "B"), ...solo("B", "A")];
}

/** 一个种子的结果（从 A 的角度看） */
export interface SeedOutcome {
    seed: number;
    /** 每一局"A 的平均分 − B 的平均分"，再对这个种子的几局取平均。两种电脑一样强时期望是 0 */
    margin: number;
    /** 每一局 A 占了第一名的多少（并列第一的平分），取平均。两种电脑一样强时期望是 0.5 */
    winShareA: number;
    /** 3 人及以上：A 一个对一群 B 的那几局，A 拿第一的比例（一样强时是 1 / 人数）。2 人局和 winShareA 一样 */
    soloWinA: number;
    /** 这个种子 A、B 各自的平均分 */
    scoreA: number;
    scoreB: number;
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** 一局里 A 占了第一名的多少：并列第一的几个座位平分 */
export function winShareOf(sides: readonly Side[], scores: readonly number[]): number {
    const top = Math.max(...scores);
    const firsts = sides.filter((_, seat) => scores[seat] === top);
    return firsts.filter((s) => s === "A").length / firsts.length;
}

/** 一个种子的几局算成一个结果。有一局出错就返回 null（这个种子不算，另外数出错的局数） */
export function seedOutcome(seed: number, lineups: readonly Side[][], results: readonly GameResult[]): SeedOutcome | null {
    if (results.length !== lineups.length || results.some((r) => r.scores === null)) return null;
    const margins: number[] = [];
    const shares: number[] = [];
    const a: number[] = [];
    const b: number[] = [];
    lineups.forEach((sides, i) => {
        const scores = results[i].scores!;
        const sa = scores.filter((_, seat) => sides[seat] === "A");
        const sb = scores.filter((_, seat) => sides[seat] === "B");
        margins.push(mean(sa) - mean(sb));
        shares.push(winShareOf(sides, scores));
        a.push(...sa);
        b.push(...sb);
    });
    const n = lineups[0].length;
    const solo = n === 2 ? shares : shares.slice(0, n);
    return { seed, margin: mean(margins), winShareA: mean(shares), soloWinA: mean(solo), scoreA: mean(a), scoreB: mean(b) };
}
