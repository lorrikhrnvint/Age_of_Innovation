// 能拿来对打的电脑，按名字登记。以后每做出一个新版本就在这里加一行，旧的留着当对手
import { randomPlayer, type Player } from "./player.js";

export const PLAYERS: Readonly<Record<string, Player>> = {
    [randomPlayer.name]: randomPlayer,
};

/** 按名字取；没有这个名字就抛错，错误信息里列出有哪些 */
export function playerByName(name: string): Player {
    const player = PLAYERS[name];
    if (player === undefined) throw new Error(`没有叫 ${name} 的电脑。有这些：${Object.keys(PLAYERS).join("、")}`);
    return player;
}
