// "一个会走棋的东西"的统一写法。随机电脑、以后的 AI 电脑都包成这个，评测时按名字取。
import { pickRandomMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";

export interface Player {
    /** 名字：评测报告、命令行参数里用的就是它 */
    readonly name: string;
    /** 一句话说明，命令行列出可选的电脑时显示 */
    readonly description: string;
    /** 为 true 时该电脑自行决策开局建筑落位（initialWorkshop / setup placeBuilding），不由房主或随机代摆 */
    readonly placesOwnSetup?: boolean;
    /**
     * 挑一步。
     * state 是公开的局面（toPublicState 处理过的，和真人看到的一样）；
     * moves 是引擎给的、seat 现在能走的全部指令（getLegalMoves），不是空的。返回其中的一条；
     * random 是这个座位自己的随机数，要随机的地方只能用它，不能用 Math.random，否则结果不能重现
     */
    pick(state: GameState, seat: Seat, moves: Move[], random: () => number): Move;
}

/** 随机电脑：就是现在线上的那个（引擎的 pickRandomMove） */
export const randomPlayer: Player = {
    name: "random",
    description: "随机电脑（引擎的 pickRandomMove，线上现在用的那个）",
    pick: (state, _seat, moves, random) => pickRandomMove(state, moves, random),
};
