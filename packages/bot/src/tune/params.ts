// 调权重（M9-7）要调哪些数。
// 不直接调 87 个权重（前、中、后期各 29 个），而是在手写权重上乘系数：
//  - 29 个"共用"系数：每样东西一个，三个时期一起乘。手写权重里"前期贵、后期便宜"的形状保留
//  - 4 个"分时期"系数：中期、后期的手上资源（holdings）各一个；中期、后期的潜力（建筑、轨道、学科、钥匙、城市）各一个
// 一共 33 个。系数写成 e 的 θ 次方：θ = 0 就是手写的，θ = 0.7 是乘 2，θ = −0.7 是除以 2。
// 不调的：分（vp，它是单位，固定 1）、解锁（主配置没开扩展，用不上）、碗 I 的能量（手写的是 0，乘多少都是 0）
import type { Weights } from "../evaluate/weights.js";

type Phase = "early" | "mid" | "late";
const PHASES: readonly Phase[] = ["early", "mid", "late"];

/** 一个系数乘到哪些位置上：[时期, 路径] */
type Target = [Phase, readonly (string | number)[]];

export interface TuneParam {
    /** 名字（日志、结果表里用） */
    name: string;
    /** 说明 */
    label: string;
    targets: readonly Target[];
    /** 初值是拍脑袋定的（新加的特征）：一开始试的范围放宽到 3 倍（tune.py 的 CMA_stds） */
    wide?: true;
}

/** θ 的上下限：最多乘 e^1.6 ≈ 5 倍、除以 5 倍 */
export const THETA_LIMIT = 1.6;

const everyPhase = (...path: (string | number)[]): Target[] => PHASES.map((p) => [p, path]);

const POTENTIAL_PATHS: readonly (string | number)[][] = [
    ["buildings", "workshop"], ["buildings", "guild"], ["buildings", "school"], ["buildings", "university"], ["buildings", "palace"],
    ["sailing"], ["terraforming"], ["scienceLevel"], ["key"], ["city"],
];

export const TUNE_PARAMS: readonly TuneParam[] = [
    { name: "coins", label: "金币", targets: everyPhase("values", "coins") },
    { name: "tools", label: "工具", targets: everyPhase("values", "tools") },
    { name: "scholars", label: "学者", targets: everyPhase("values", "scholars") },
    { name: "books", label: "书", targets: everyPhase("values", "books") },
    { name: "spades", label: "铲子", targets: everyPhase("values", "spades") },
    { name: "powerGain", label: "获得能量", targets: everyPhase("values", "powerGain") },
    { name: "bowl2", label: "碗 II 的能量", targets: everyPhase("powerBowls", 1) },
    { name: "bowl3", label: "碗 III 的能量", targets: everyPhase("powerBowls", 2) },
    { name: "holdings", label: "手上的资源（三个时期一起）", targets: everyPhase("holdings") },
    { name: "income", label: "每轮的收入", targets: everyPhase("income") },
    { name: "special", label: "每轮的特殊行动", targets: everyPhase("special") },
    { name: "passVp", label: "pass 时给的分", targets: everyPhase("passVp") },
    { name: "scienceBonus", label: "每轮结束的学科奖励", targets: everyPhase("scienceBonus") },
    { name: "incomeLevel", label: "收入阶段前进的学科等级", targets: everyPhase("incomeLevel") },
    { name: "workshop", label: "工坊", targets: everyPhase("buildings", "workshop") },
    { name: "guild", label: "行会", targets: everyPhase("buildings", "guild") },
    { name: "school", label: "学校", targets: everyPhase("buildings", "school") },
    { name: "university", label: "大学", targets: everyPhase("buildings", "university") },
    { name: "palace", label: "宫殿", targets: everyPhase("buildings", "palace") },
    { name: "sailing", label: "航行轨每级", targets: everyPhase("sailing") },
    { name: "terraforming", label: "改造轨每级", targets: everyPhase("terraforming") },
    { name: "scienceLevel", label: "学科每级", targets: everyPhase("scienceLevel") },
    { name: "key", label: "城市钥匙", targets: everyPhase("key") },
    { name: "city", label: "离下一座城市的进度", targets: everyPhase("city") },
    { name: "relative", label: "减去别人的分", targets: everyPhase("relative") },
    { name: "futureRounds", label: "以后几轮的回合计分", targets: everyPhase("futureRounds") },
    { name: "thisRound", label: "这一轮还剩的回合计分", targets: everyPhase("thisRound"), wide: true },
    { name: "area", label: "最大一片每座", targets: everyPhase("area"), wide: true },
    { name: "expansion", label: "接下来建工坊要花的改造", targets: everyPhase("expansion"), wide: true },
    { name: "holdingsMid", label: "中期手上的资源（再乘）", targets: [["mid", ["holdings"]]] },
    { name: "holdingsLate", label: "后期手上的资源（再乘）", targets: [["late", ["holdings"]]] },
    { name: "potentialMid", label: "中期的潜力：建筑、轨道、学科、钥匙、城市（再乘）", targets: POTENTIAL_PATHS.map((p): Target => ["mid", p]) },
    { name: "potentialLate", label: "后期的潜力（再乘）", targets: POTENTIAL_PATHS.map((p): Target => ["late", p]) },
];

/** 把 θ 限在上下限里 */
export function clampTheta(theta: readonly number[]): number[] {
    return theta.map((t) => Math.max(-THETA_LIMIT, Math.min(THETA_LIMIT, Number.isFinite(t) ? t : 0)));
}

/** 在 base 上按 θ 乘系数，得到一份新权重（base 不变）。base 里是 0 的项乘多少都是 0 */
export function weightsFrom(theta: readonly number[], base: Weights, note: string): Weights {
    if (theta.length !== TUNE_PARAMS.length) throw new Error(`θ 应该有 ${TUNE_PARAMS.length} 个数，给了 ${theta.length} 个`);
    const w = structuredClone(base) as Weights;
    w.note = note;
    clampTheta(theta).forEach((t, i) => {
        const factor = Math.exp(t);
        for (const [phase, path] of TUNE_PARAMS[i].targets) {
            let obj = w[phase] as unknown as Record<string | number, unknown>;
            for (const key of path.slice(0, -1)) obj = obj[key] as Record<string | number, unknown>;
            const last = path[path.length - 1];
            if (typeof obj[last] !== "number") throw new Error(`权重里没有 ${phase}.${path.join(".")}`);
            obj[last] = (obj[last] as number) * factor;
        }
    });
    return w;
}

/** 两份权重逐项比（结果表里用）：每个系数是多少倍 */
export function factorsOf(theta: readonly number[]): { name: string; label: string; factor: number }[] {
    return clampTheta(theta).map((t, i) => ({ name: TUNE_PARAMS[i].name, label: TUNE_PARAMS[i].label, factor: Math.exp(t) }));
}
