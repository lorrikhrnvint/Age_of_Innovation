// 能拿来对打的电脑，按名字登记。以后每做出一个新版本就在这里加一行，旧的留着当对手
import { randomPlayer, type Player } from "./player.js";
import { onePlyPlayer } from "./search/onePly.js";
import { OFFICIAL_ENHANCED } from "./weights/index.js";

/** M9-2：看 1 步、手写权重 */
export const onePlyV1 = onePlyPlayer("onePly", "看 1 步的 AI 电脑，手写权重（M9-2）", OFFICIAL_ENHANCED);

/** 线上房间里的 AI 电脑用哪一个（后端的 GameRoom 用它）。换成更强的版本只改这一行 */
export const SERVER_AI: Player = onePlyV1;

export const PLAYERS: Readonly<Record<string, Player>> = {
    [randomPlayer.name]: randomPlayer,
    [onePlyV1.name]: onePlyV1,
};

/** 按名字取；没有这个名字就抛错，错误信息里列出有哪些 */
export function playerByName(name: string): Player {
    const player = PLAYERS[name];
    if (player === undefined) throw new Error(`没有叫 ${name} 的电脑。有这些：${Object.keys(PLAYERS).join("、")}`);
    return player;
}
