// 双人局：桌上多一个不行动的中立派系（规则书"双人游戏"）。
//  - 开局：它在每门学科放 1 个学者（占一个升 2 级的学者格）；
//    学科标记从 2 级开始，再按第 1~5 轮回合计分板块右半边的科学奖励往上走：
//    板块上印着几个学科图标（"每 3 级法律"就是 3 个法律图标），那门学科就走几级，不需要城市钥匙。
//    回合计分板块开局就全部翻开了，所以开局就能算好，之后不再变。
//    第 1~5 轮同一门学科的科学奖励最多 2 块，最多走到 2 + 4 + 3 = 9 级，碰不到 12 级。
//  - 区域计分板块：4 块里随机抽 1 块背面朝上放着，第 6 轮开始时翻开（round.ts）。
//  - 终局计分时它和两个人一起排名区域和学科，自己不得分（final.ts）。
import { DISCIPLINES, LAST_ROUND, NEUTRAL_SCHOLAR_SPACE, NEUTRAL_START_LEVEL, SCIENCE_MAX } from "./constants.js";
import { ROUND_SCORE_TILES } from "./content/roundScores.js";
import type { Discipline, NeutralFaction, RoundScoreId, ScholarSpaceOwner } from "./types.js";

/** 开局摆好中立派系：area 是抽到的区域计分板块上的数字，roundScores 是第 1~6 轮的回合计分板块 */
export function neutralFaction(area: number, roundScores: readonly RoundScoreId[]): NeutralFaction {
    const science = Object.fromEntries(DISCIPLINES.map((d) => [d, NEUTRAL_START_LEVEL])) as Record<Discipline, number>;
    for (const id of roundScores.slice(0, LAST_ROUND - 1)) {
        const { discipline, per } = ROUND_SCORE_TILES[id].science;
        science[discipline] = Math.min(SCIENCE_MAX, science[discipline] + per);
    }
    return { area, science };
}

/** 开局的学者格：都空着；双人局每门学科的第 NEUTRAL_SCHOLAR_SPACE 格放中立派系的学者 */
export function startingScholarSpaces(twoPlayer: boolean): Record<Discipline, ScholarSpaceOwner[]> {
    return Object.fromEntries(DISCIPLINES.map((d) => [
        d,
        [null, null, null, null].map((_, i): ScholarSpaceOwner => (twoPlayer && i === NEUTRAL_SCHOLAR_SPACE ? "neutral" : null)),
    ])) as Record<Discipline, ScholarSpaceOwner[]>;
}