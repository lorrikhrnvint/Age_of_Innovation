// 学科下降（M7-5，家族 A：御灵者、伪装者、元素法师、元素祭司、咒语师）。
// 引擎只有"学科前进"（science.ts 的 advanceScience），没有往下降的：这一段写在这个包里，引擎不动。
// 能力文件不直接引用这里，从工具箱拿（kit.science）。
//
// 引擎里和学科等级有关的东西，降下来以后各是什么样：
//  - 城市钥匙：占没占是照等级现算的（8 级以上的学科每门占一把），降到 7 级以下那把钥匙自己就空出来了
//  - 9 级的收入、轮末学科奖励、终局学科排名：都照结算那一刻的等级算
//  - 每门学科 12 级是谁（board.level12）：这是记下来的一个数。升到 12 级时引擎记上，降下来时要在这里清掉，
//    不然别人永远上不了 12 级。所以降级只走 lowerScience 这一个函数，别的地方不要自己改等级
import {
    SCIENCE_MAX, SCIENCE_POWER, scienceCap,
    type Applied, type Discipline, type GameState, type Seat,
} from "@aoi/engine/aoi";

/** 四门学科的名字 */
export const DISCIPLINE_LABEL: Record<Discipline, string> = { banking: "银行", law: "法律", engineering: "工程", medicine: "医学" };

/**
 * 在一门学科上降 levels 级，最低降到 0 级（不够降的降到 0 为止）。
 * 从 12 级降下来：这门学科 12 级的位置空出来。出一条学科事件（from 比 to 大）；一级都没降时什么都不出。
 * 不给也不扣能量：下降越过能量格给不给能量是另一项能力的事（crossedDown）
 */
export function lowerScience(state: GameState, seat: Seat, discipline: Discipline, levels: number): Applied {
    const p = state.players[seat];
    const from = p.science[discipline];
    const to = Math.max(0, from - levels);
    if (to >= from) return { state, events: [] };
    const freed = from === SCIENCE_MAX && state.board.level12[discipline] === seat;
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? { ...q, science: { ...q.science, [discipline]: to } } : q)),
            board: freed ? { ...state.board, level12: { ...state.board.level12, [discipline]: null } } : state.board,
        },
        events: [{ type: "science", seat, discipline, from, to }],
    };
}

/** 学科板上有能量格的几级，从低到高（3、5、7、12） */
const POWER_LEVELS: readonly number[] = Object.keys(SCIENCE_POWER).map(Number).sort((a, b) => a - b);

/** 从 from 级降到 to 级，往下越过了哪几个能量格：原来在那一级或更高、现在在它下面（6 → 3 只越过 5 级那一格） */
export function crossedDown(from: number, to: number): number[] {
    return POWER_LEVELS.filter((level) => from >= level && to < level);
}

/** 这门学科现在还升得动吗（钥匙、12 级有人、已经到顶都算在内） */
export function canRise(state: GameState, seat: Seat, discipline: Discipline): boolean {
    return scienceCap(state, seat, discipline) > state.players[seat].science[discipline];
}
