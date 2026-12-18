// 评估函数的权重（weights）：每样东西值几分。按前、中、后期分三套。
// 一开始是手写的（src/weights/officialEnhanced.json），M9-7 起换成调出来的。

/** 一份资源值几分。收入、手上的资源、拿到的东西都用它折成分 */
export interface ResourceValues {
    coins: number;
    tools: number;
    scholars: number;
    /** 一本书（不分颜色） */
    books: number;
    vp: number;
    /** 一把铲子（科学奖励、收入里给的） */
    spades: number;
    /** 获得 1 点能量（按能量碗规则流动，不是 1 个指示物） */
    powerGain: number;
    /** 解锁（过去与未来扩展） */
    unlocks: number;
}

/** 一个时期的权重 */
export interface PhaseWeights {
    /** 资源值几分 */
    values: ResourceValues;
    /** 手上的能量指示物：碗 I、II、III 里每个值几分 */
    powerBowls: [number, number, number];
    /** 手上的资源（金币、工具、学者、书、能量）按 values 折完以后再乘这个数。后期资源越来越不值钱 */
    holdings: number;

    // ---------- 每轮都会再来的（长期）：每样都已经乘了"还剩几次" ----------
    /** 每轮的收入（规划板、派系板、能力板块、创新板块、宫殿板块、学科 9 级） */
    income: number;
    /** 每轮能用一次的特殊行动（派系、宫殿板块、能力板块、创新板块），每次值几分 */
    special: number;
    /** pass 时给的分（宫殿板块、创新板块、能力板块） */
    passVp: number;
    /** 每轮结束的学科奖励（回合计分板块右半边） */
    scienceBonus: number;
    /** 收入阶段前进的学科等级，每级值几分 */
    incomeLevel: number;

    // ---------- 潜力 ----------
    /** 地图上自己的每种建筑每座值几分（收入另算；这里是它对区域、城市、以后升级的用处）。中立建筑按它的种类算 */
    buildings: Record<"workshop" | "guild" | "school" | "university" | "palace", number>;
    /** 航行轨、改造轨每级值几分 */
    sailing: number;
    terraforming: number;
    /** 学科每级值几分（终局学科排名的分已经在"已经到手的"里） */
    scienceLevel: number;
    /** 城市钥匙每把值几分 */
    key: number;
    /** 离下一座城市的进度（0～1）乘这个数 */
    city: number;
    /** 以后几轮的回合计分（左半边）：到那一轮还能做几次被计分的行动 × 每次的分，乘这个数（M9-7，roundAhead.ts） */
    futureRounds: number;
    /** 这一轮还剩的回合计分：剩下的回合还能做几次被计分的行动 × 每次的分，乘这个数（expansion.ts） */
    thisRound: number;
    /** 最大一片每座值几分（终局区域计分按名次给，名次没变时这一项让多连一座也有分） */
    area: number;
    /** 接下来建几座工坊要花的改造工具，按工具的价折成分以后乘这个数，从分里减掉（推改造轨、航行轨省下的按实际算） */
    expansion: number;

    // ---------- 和别人比 ----------
    /** 减去"别人现在结束能拿的分"的平均数乘这个数：让它少给别人送分 */
    relative: number;
}

export interface Weights {
    /** 这份权重是怎么来的（手写 / 哪天调的、调的配置、评测结果） */
    note: string;
    /** 前期（第 1、2 轮，以及开局）、中期（第 3、4 轮）、后期（第 5、6 轮） */
    early: PhaseWeights;
    mid: PhaseWeights;
    late: PhaseWeights;
}

/** 第几轮用哪一套 */
export function phaseWeights(w: Weights, round: number): PhaseWeights {
    if (round <= 2) return w.early;
    if (round <= 4) return w.mid;
    return w.late;
}
