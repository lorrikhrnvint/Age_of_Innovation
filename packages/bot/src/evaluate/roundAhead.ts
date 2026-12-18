// 以后几轮的回合计分（左半边）：留着的机会值几分。
// 这一轮的计分做了马上就得分（在"已经到手的"里）；以后几轮的，看 1 个回合看不到。
// 所以给"到那一轮还能做几次被计分的行动"估个数，乘上每次的分：
//  - 下一轮升学校得 4 分，手上留着 2 座行会，就值 2 × 4 分；这一轮把行会升成学校，这个数就少了，它会掂量要不要留到下一轮
//  - 下一轮建工坊得分，规划板上还剩工坊，就有这份分；行会、学校的机会也会让它提前把下面一级建好
// 机会只看"建筑和手上的东西够不够做"，不看到时候资源够不够、做不做得过来，所以每轮最多算 CAP 次；
// 越往后的轮越说不准，每远一轮打一次折（DECAY）。
// 只在差别会因走法不同而变的几种行动上算：铲子、拿城市板块、拿创新板块这几种"到时候能做几次"和现在怎么走关系不大，不算
import {
    FINAL_ROUND_SCORES, ROUND_SCORE_TILES, trackRewards,
    type GameState, type PlayerState, type ScoreAction, type Seat, type StructureType,
} from "@aoi/engine/aoi";

/** 一轮里一种行动最多算几次 */
export const CAP = 2;
/** 每远一轮打的折：下一轮 1，再下一轮 0.5，再往后 0.25 … */
export const DECAY = 0.5;
const LAST_ROUND = 6;

/** seat 地图上自己的某种建筑几座（中立建筑不能升级，不算） */
function ownCount(state: GameState, seat: Seat, type: StructureType): number {
    let n = 0;
    for (const h of Object.values(state.hexes)) {
        const s = h.structure;
        if (s !== null && s.owner === seat && s.type === type && s.neutral !== true) n++;
    }
    return n;
}

/** 到那一轮，这种行动还有几次机会（不超过 CAP）。不算的行动返回 0 */
export function chances(state: GameState, seat: Seat, action: ScoreAction): number {
    const p: PlayerState = state.players[seat];
    const left = p.buildingsLeft;
    let n: number;
    switch (action) {
        case "workshop":
        case "riverWorkshop":
        case "borderWorkshop":
            n = left.workshop;
            break;
        case "guild":
            n = Math.min(ownCount(state, seat, "workshop"), left.guild);
            break;
        case "school":
            n = Math.min(ownCount(state, seat, "guild"), left.school);
            break;
        case "bigBuilding":
            n = Math.min(ownCount(state, seat, "school"), left.university)
                + (left.palace > 0 && ownCount(state, seat, "guild") > 0 ? 1 : 0);
            break;
        case "scholar":
        case "level":
            n = p.scholars;
            break;
        case "track":
            n = Math.max(0, trackRewards(p, "sailing").length - 1 - p.sailing) + Math.max(0, trackRewards(p, "terraforming").length - 1 - p.terraforming);
            break;
        default:
            return 0;
    }
    return Math.max(0, Math.min(CAP, n));
}

/**
 * 这一轮刚开始、还没人做过行动：这一轮的计分也还是"以后的"。
 * 一轮最后一个 pass 的人结束回合时，引擎直接进到下一轮；不这样算，那一步会凭空少掉下一轮的这份分，像是在罚最后一个 pass
 */
export function roundNotStarted(state: GameState): boolean {
    return state.phase === "actions" && state.turn !== null && !state.turn.mainActionDone
        && state.turn.seat === state.turnOrder[0] && state.players.every((p) => !p.passed);
}

/** 以后几轮的回合计分能拿的分，按 DECAY 打过折，还没乘权重 */
export function futureRoundVp(state: GameState, seat: Seat): number {
    if (state.phase === "ended") return 0;
    const from = Math.max(1, roundNotStarted(state) ? state.round : state.round + 1);
    let total = 0;
    for (let r = from; r <= LAST_ROUND; r++) {
        const id = state.board.roundScores[r - 1];
        if (id === undefined) continue;
        const factor = DECAY ** (r - from);
        const tile = ROUND_SCORE_TILES[id];
        let vp = tile.vp * chances(state, seat, tile.action);
        if (r === LAST_ROUND) {
            const final = FINAL_ROUND_SCORES[state.board.finalRoundScore];
            if (final !== undefined) vp += final.vp * chances(state, seat, final.action);
        }
        total += vp * factor;
    }
    return total;
}
