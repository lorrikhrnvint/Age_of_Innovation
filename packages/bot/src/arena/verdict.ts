// 下结论：更强、更弱、没定论。
// 每个种子算出一个数（比如"A 比 B 平均多几分"），看这些数的平均值离"一样强"有多远、抖得多厉害。
// 用的是 95% 的置信区间（confidence interval）：区间整个在"一样强"的上面就是更强，整个在下面就是更弱，跨过去就是没定论。

export type Verdict = "更强" | "更弱" | "没定论";

export interface Summary {
    /** 几个种子 */
    n: number;
    mean: number;
    /** 每个种子的数抖得多厉害（标准差） */
    sd: number;
    /** 平均值的误差（标准误 = 标准差 ÷ √n） */
    se: number;
    /** 95% 置信区间 */
    low: number;
    high: number;
    verdict: Verdict;
}

/** 95% 置信区间用的倍数 */
export const Z95 = 1.96;
/** 想分辨出差别时，有 80% 的把握分辨出来（检验力，power）用的倍数 */
export const Z80 = 0.8416;
/** 种子少于这么多不下结论：太少的时候区间算得不准 */
export const MIN_SEEDS = 30;

/** null 当成"一样强"时的值：分差是 0，A 占第一名的份额是 0.5 */
export function summarize(values: readonly number[], nullValue = 0): Summary {
    const n = values.length;
    const mean = n === 0 ? 0 : values.reduce((a, b) => a + b, 0) / n;
    const sd = n < 2 ? 0 : Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
    const se = n === 0 ? 0 : sd / Math.sqrt(n);
    const low = mean - Z95 * se;
    const high = mean + Z95 * se;
    let verdict: Verdict = "没定论";
    if (n >= MIN_SEEDS && se > 0) {
        if (low > nullValue) verdict = "更强";
        else if (high < nullValue) verdict = "更弱";
    }
    return { n, mean, sd, se, low, high, verdict };
}

/** 想分辨出 delta 这么大的差别（有 80% 的把握），要几个种子。sd 是每个种子的数的标准差 */
export function seedsNeeded(sd: number, delta: number): number {
    return Math.ceil(((Z95 + Z80) * sd / delta) ** 2);
}
