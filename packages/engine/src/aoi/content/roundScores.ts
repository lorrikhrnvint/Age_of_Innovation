// 回合计分板块：基础 12 块 + 船扩 4 块 = 16 块。每局随机选 6 个，第 1~6 轮各用一个。
//  - 左半边：这一轮每做一次某种行动，马上得几分（只在行动阶段算）
//  - 右半边：这一轮结束时的科学奖励：某门学科每有 per 级，拿一份 reward（第 6 轮没有）
// 来源：规则书附录 IX，和 Images 里的 105~116 号图核对过。
// 船扩：bigMedicine / bigBanking 这两块"建宫殿或大学 5 分"换成新版牌面（图上多了个船锚）。
//       船厂（含白色/中立船厂）从此统一算作"建大建筑一次"，这两块里建船厂同样 +5 分。
import type { Discipline, FinalRoundScoreId, ResourceBundle, RoundScoreId, SecondFinalScoreId } from "../types.js";
/**
 * 能得分的行动。回合计分板块、回合奖励板块（以后还有能力板块、创新板块）都用这些名字：
  *  - workshop：建工坊；riverWorkshop：在河边建工坊；borderWorkshop：在版图边缘建工坊
 *  - guild / school：建行会 / 学校；bigBuilding：建大建筑（宫殿、大学、船厂，白色/中立的也算）
 *  - spade：每用 1 把铲子（改造一步）
 *  - level：学科每前进 1 级
 *  - scholar：派学者（包括退回学者）
 *  - city：拿城市板块；innovation：拿创新板块
 *  - track：推进航行轨或改造轨
 *  - colonise：殖民（退一艘与工坊所在格紧邻的船，代替付 1 工具 2 金币）
 *  - tradeMark：放置贸易标记（船停在别人建筑上，换成自己的贸易标记）
 */
export type ScoreAction =
    | "workshop" | "riverWorkshop" | "borderWorkshop" | "guild" | "school" | "bigBuilding"
    | "spade" | "level" | "scholar" | "city" | "innovation" | "track"
    | "colonise" | "tradeMark";

export interface RoundScoreDef {
    id: RoundScoreId;
    /** 左半边：这一轮每做一次 action 得 vp 分 */
    action: ScoreAction;
    vp: number;
    /** 右半边：轮末 discipline 每 per 级拿一份 reward。reward 里的 spades 是免费铲子，books 里的 gray 是任选颜色的书。
     *  船扩的 4 块还可能有：ships（每 per 级拿几艘帆船，照通常的帆船放置规则下水）、
     *  sailing（每 per 级免费前进几格航行轨，照常拿格子奖励） */
    science: { discipline: Discipline; per: number; reward: ResourceBundle; ships?: number; sailing?: number };
}

export const ROUND_SCORE_TILES: Record<RoundScoreId, RoundScoreDef> = {
    workshopLaw: {
        id: "workshopLaw", action: "workshop", vp: 2,
        science: { discipline: "law", per: 3, reward: { scholars: 1 } },
    },
    workshopBanking: {
        id: "workshopBanking", action: "workshop", vp: 2,
        science: { discipline: "banking", per: 3, reward: { power: 4 } },
    },
    guildLaw: {
        id: "guildLaw", action: "guild", vp: 3,
        science: { discipline: "law", per: 3, reward: { books: { gray: 1 } } },
    },
    guildMedicine: {
        id: "guildMedicine", action: "guild", vp: 3,
        science: { discipline: "medicine", per: 4, reward: { spades: 1 } },
    },
    schoolBanking: {
        id: "schoolBanking", action: "school", vp: 4,
        science: { discipline: "banking", per: 1, reward: { coins: 1 } },
    },
    bigMedicine: {
        id: "bigMedicine", action: "bigBuilding", vp: 5,
        science: { discipline: "medicine", per: 2, reward: { tools: 1 } },
    },
    bigBanking: {
        id: "bigBanking", action: "bigBuilding", vp: 5,
        science: { discipline: "banking", per: 2, reward: { tools: 1 } },
    },
    spadeEngineering: {
        id: "spadeEngineering", action: "spade", vp: 2,
        science: { discipline: "engineering", per: 1, reward: { coins: 1 } },
    },
    levelMedicine: {
        id: "levelMedicine", action: "level", vp: 1,
        science: { discipline: "medicine", per: 3, reward: { books: { gray: 1 } } },
    },
    cityEngineering: {
        id: "cityEngineering", action: "city", vp: 5,
        science: { discipline: "engineering", per: 4, reward: { spades: 1 } },
    },
    trackEngineering: {
        id: "trackEngineering", action: "track", vp: 3,
        science: { discipline: "engineering", per: 3, reward: { scholars: 1 } },
    },
    innovationLaw: {
        id: "innovationLaw", action: "innovation", vp: 5,
        science: { discipline: "law", per: 2, reward: { power: 3 } },
    },
    // ---- 船扩加的 4 块（新牌面都带船锚） ----
    // 左：这一轮每做一次殖民（退一艘船抵 1 工具 2 金币）+3 分；右：医学每 4 级 1 艘帆船
    coloniseMedicine: {
        id: "coloniseMedicine", action: "colonise", vp: 3,
        science: { discipline: "medicine", per: 4, reward: {}, ships: 1 },
    },
    // 左：每次放置贸易标记得 2 分；右：工程每 6 级免费提升 1 级航行（照常拿新格子的奖励）
    tradeMarkEngineering: {
        id: "tradeMarkEngineering", action: "tradeMark", vp: 2,
        science: { discipline: "engineering", per: 6, reward: {}, sailing: 1 },
    },
    // 左：每拿 1 个城市奖励片 +5 分；右：法律每 4 级 1 艘帆船
    cityLaw: {
        id: "cityLaw", action: "city", vp: 5,
        science: { discipline: "law", per: 4, reward: {}, ships: 1 },
    },
    // 左：每次放置贸易标记得 2 分；右：经济学每 6 级 1 个解锁（用船扩就默认开着过去与未来扩展）
    tradeMarkBanking: {
        id: "tradeMarkBanking", action: "tradeMark", vp: 2,
        science: { discipline: "banking", per: 6, reward: { unlocks: 1 } },
    },
    // 84~85 版曾额外放入池子的 6 经济学 1 航行（86 版起移出新局池子与图鉴，仅保留定义供老存档重放）
    tradeMarkBankingSailing: {
        id: "tradeMarkBankingSailing", action: "tradeMark", vp: 2,
        science: { discipline: "banking", per: 6, reward: {}, sailing: 1 },
    },
};

/** 基础那 12 块（74 版以前池子里的全部）：重放 73 版及更早的存档时照旧只洗这 12 块 */
export const ROUND_SCORE_IDS_BASE: RoundScoreId[] = [
    "workshopLaw", "workshopBanking", "guildLaw", "guildMedicine", "schoolBanking", "bigMedicine",
    "bigBanking", "spadeEngineering", "levelMedicine", "cityEngineering", "trackEngineering", "innovationLaw",
];

/** 船扩 75~83 版与 86 版起的 4 块规则书新板 */
export const ROUND_SCORE_IDS_SHIP: RoundScoreId[] = [
    "coloniseMedicine", "tradeMarkEngineering", "cityLaw", "tradeMarkBanking",
];

/** 船扩 75~83 版旧常量别名（与当前 4 块一致） */
export const ROUND_SCORE_IDS_SHIP_LEGACY: RoundScoreId[] = ROUND_SCORE_IDS_SHIP;

/** 船扩 84~85 版老存档用的 5 块（额外包含 tradeMarkBankingSailing） */
export const ROUND_SCORE_IDS_SHIP_V84: RoundScoreId[] = [
    ...ROUND_SCORE_IDS_SHIP, "tradeMarkBankingSailing",
];

/** 当前正式使用的全部 16 块回合计分板块（基础 12 + 船扩 4） */
export const ROUND_SCORE_IDS: RoundScoreId[] = [...ROUND_SCORE_IDS_BASE, ...ROUND_SCORE_IDS_SHIP];

/** 船扩可选的 6 张第 2 终局计分板（第二大链，18 / 12 / 6 分） */
export const SECOND_FINAL_SCORE_IDS: readonly SecondFinalScoreId[] = [
    "edge", "clusters", "largestCluster", "maxDistance", "bigBuildingDistance", "tradeMarks",
];

/**
 * 开局摆回合计分板块：从洗好的 shuffled 里，依次给第 6、5、4、3、2、1 轮挑第一块能放的：
 *  - "每用 1 把铲子 2 分"那块不能放在第 5、6 轮
 *  - 第 1~5 轮里，同一门学科的科学奖励最多 2 块，也就是同一门学科的科学奖励绝不可能在这 5 轮里出现 3 次
 *    （第 6 轮的右半边被终局板块盖住，不算）
 * 返回第 1~6 轮的板块
 */
export function pickRoundScores(shuffled: readonly RoundScoreId[]): RoundScoreId[] {
    const rounds: (RoundScoreId | null)[] = [null, null, null, null, null, null]; // rounds[r - 1] 是第 r 轮的板块
    const rest = [...shuffled];
    for (let round = 6; round >= 1; round--) {
        // 池子里每门学科 4 块、前 5 轮最多放 2 块，剩下的永远够挑；万一 shuffle 里全是同一门学科，也别开不了局
        const i = Math.max(0, rest.findIndex((id) => fitsRound(id, round, rounds)));
        rounds[round - 1] = rest[i];
        rest.splice(i, 1);
    }
    return rounds as RoundScoreId[];
}

/** id 能不能放在第 round 轮（rounds 里是已经摆好的，没摆的是 null） */
export function fitsRound(id: RoundScoreId, round: number, rounds: readonly (RoundScoreId | null)[]): boolean {
    const tile = ROUND_SCORE_TILES[id];
    if (round >= 5 && tile.action === "spade") return false;
    if (round <= 5) {
        const discipline = tile.science.discipline;
        const same = rounds.slice(0, 5).filter((other, idx) => idx !== round - 1 && other !== null && ROUND_SCORE_TILES[other].science.discipline === discipline);
        if (same.length >= 2) return false;
    }
    return true;
}

/** 一组 6 轮的回合计分板块是否符合开局摆放规则（互不重复、铲子板不在第 5/6 轮、第 1~5 轮同学科最多 2 块） */
export function isValidRoundScores(rounds: readonly RoundScoreId[]): boolean {
    if (rounds.length !== 6 || new Set(rounds).size !== 6) return false;
    for (let r = 1; r <= 6; r++) {
        if (!fitsRound(rounds[r - 1], r, rounds)) return false;
    }
    return true;
}

/** 终局回合计分板块：第 6 轮里每做一次 action 得 vp 分（和第 6 轮的回合计分板块一起算） */
export interface FinalRoundScoreDef {
    id: FinalRoundScoreId;
    action: ScoreAction;
    vp: number;
}

export const FINAL_ROUND_SCORES: Record<FinalRoundScoreId, FinalRoundScoreDef> = {
    guild: { id: "guild", action: "guild", vp: 3 },
    borderWorkshop: { id: "borderWorkshop", action: "borderWorkshop", vp: 3 },
    school: { id: "school", action: "school", vp: 4 },
    workshop: { id: "workshop", action: "workshop", vp: 2 },
    // 船扩规则书加入的 1 块
    tradeMark: { id: "tradeMark", action: "tradeMark", vp: 2 },
    // 76~83 版曾放入池子的第 2 块（84 版起移出新局池子与图鉴，仅保留定义供老存档重放）
    bigBuilding: { id: "bigBuilding", action: "bigBuilding", vp: 5 },
};

/** 基础那 4 块终局板块（75 版以前池子里的全部）：重放 75 版及更早的存档时照旧只洗这 4 块 */
export const FINAL_ROUND_SCORE_IDS_BASE: FinalRoundScoreId[] = ["guild", "borderWorkshop", "school", "workshop"];

/** 76~83 版老存档用的船扩终局板块（2 块） */
export const FINAL_ROUND_SCORE_IDS_SHIP_LEGACY: FinalRoundScoreId[] = ["tradeMark", "bigBuilding"];

/** 船扩规则书的 1 块终局板块（84 版起和上面 4 块一起洗，共 5 块挑 1 块盖在第 6 轮上） */
export const FINAL_ROUND_SCORE_IDS_SHIP: FinalRoundScoreId[] = ["tradeMark"];

/** 当前正式使用的全部 5 块终局回合计分板块（基础 4 + 船扩 1） */
export const FINAL_ROUND_SCORE_IDS: FinalRoundScoreId[] = [...FINAL_ROUND_SCORE_IDS_BASE, ...FINAL_ROUND_SCORE_IDS_SHIP];

/**
 * 终局板块不能压在哪几种左半边行动上（这一轮左半边和它撞同一种行动，等于同一次行动被算两遍）：
 *  - 建工坊 2 分 / 版图边缘建工坊 3 分：这两种都是"建工坊"，互相排斥
 *  - 放置贸易标记 2 分：排斥"放置贸易标记"和"殖民"（殖民也是退一艘船抵掉工坊的花费，同一套船扩行动）
 *  - 建大建筑 5 分：排斥"建大建筑"
 */
export const FINAL_ROUND_SCORE_CONFLICTS: Record<FinalRoundScoreId, readonly ScoreAction[]> = {
    guild: ["guild"],
    borderWorkshop: ["workshop", "borderWorkshop"],
    school: ["school"],
    workshop: ["workshop", "borderWorkshop"],
    tradeMark: ["tradeMark", "colonise"],
    bigBuilding: ["bigBuilding"],
};

/**
 * 开局摆终局回合计分板块：从洗好的 shuffled 里挑第一块"和这一轮（第 6 轮）的左半边不撞行动"的。
 * 6 块里任何一块撞上的都最多 2 块，所以一定挑得到（实在挑不到就退回第一块，不让开局开不了）
 */
export function pickFinalRoundScore(shuffled: readonly FinalRoundScoreId[], round6: RoundScoreId): FinalRoundScoreId {
    const taken = ROUND_SCORE_TILES[round6].action;
    return shuffled.find((id) => !FINAL_ROUND_SCORE_CONFLICTS[id].includes(taken)) ?? shuffled[0];
}