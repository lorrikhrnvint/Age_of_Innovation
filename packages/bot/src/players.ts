// 能拿来对打的电脑，按名字登记。以后每做出一个新版本就在这里加一行，旧的留着当对手
import { randomPlayer, type Player } from "./player.js";
import { onePlyPlayer } from "./search/onePly.js";
import { turnAheadPlayer } from "./search/turnAhead.js";
import { bpPicker } from "./setup/bpPick.js";
import type { BpTable } from "./setup/bpRates.js";
import { OFFICIAL_ENHANCED, OFFICIAL_ENHANCED_TUNED } from "./weights/index.js";

/** M9-2：看 1 步、手写权重。开局阶段随机挑 */
export const onePlyV1 = onePlyPlayer("onePly", "看 1 步的 AI 电脑，手写权重（M9-2），开局随机选", OFFICIAL_ENHANCED);

/** M9-4：看 1 步，开局按 BP 数据选。要先有 BP 数据（table），所以不是常量 */
export function onePlyBp(table: BpTable): Player {
    return onePlyPlayer("onePlyBp", "看 1 步的 AI 电脑，开局按 BP 数据选胜率高的（M9-4）", OFFICIAL_ENHANCED, bpPicker(table));
}

/** M9-6：每个候选走到回合结束再打分；资源差一点的主行动配最省的转换补上。开局随机挑 */
export const turnAheadV1 = turnAheadPlayer("turnAhead", "看完整个回合的 AI 电脑，缺什么补什么（M9-6），开局随机选", OFFICIAL_ENHANCED);

/** M9-6，开局按 BP 数据选 */
export function turnAheadBp(table: BpTable): Player {
    return turnAheadPlayer("turnAheadBp", "看完整个回合的 AI 电脑，缺什么补什么，开局按 BP 数据选（M9-6）", OFFICIAL_ENHANCED, bpPicker(table));
}

/** M9-7：看完整个回合，权重是调出来的。开局随机挑。线上叫 AI+ */
export const turnAheadPlusV1 = turnAheadPlayer("turnAheadPlus", "看完整个回合的 AI 电脑，调出来的权重（M9-7），开局随机选", OFFICIAL_ENHANCED_TUNED);

/** M9-7，开局按 BP 数据选 */
export function turnAheadPlusBp(table: BpTable): Player {
    return turnAheadPlayer("turnAheadPlusBp", "看完整个回合的 AI 电脑，调出来的权重，开局按 BP 数据选（M9-7）", OFFICIAL_ENHANCED_TUNED, bpPicker(table));
}

/** 线上房间里的 AI 电脑用哪一个（不管开局，speed.ts 量速度用它）。换成更强的版本改这里和 serverAi */
export const SERVER_AI: Player = turnAheadV1;
/** 线上房间里的 AI+ 用哪一个（M9-7）。speed.ts --ai turnAheadPlus 量它 */
export const SERVER_AI_PLUS: Player = turnAheadPlusV1;

/** 线上房间里的 AI 电脑：有 BP 数据就开局按 BP 选，没有就随机选（M9-4）。M9-6 起换成看完整个回合的 */
export function serverAi(table: BpTable | null): Player {
    return table === null ? SERVER_AI : turnAheadBp(table);
}

/** 线上房间里的 AI+（M9-7）：和 AI 电脑一样，只是权重换成调出来的 */
export function serverAiPlus(table: BpTable | null): Player {
    return table === null ? SERVER_AI_PLUS : turnAheadPlusBp(table);
}

const registry = new Map<string, Player>([
    [randomPlayer.name, randomPlayer],
    [onePlyV1.name, onePlyV1],
    [turnAheadV1.name, turnAheadV1],
    [turnAheadPlusV1.name, turnAheadPlusV1],
]);

/** 现在能拿来对打的电脑 */
export const PLAYERS: ReadonlyMap<string, Player> = registry;

/** 登记一个电脑（评测脚本读到 BP 数据以后登记 onePlyBp）。同名的换掉 */
export function registerPlayer(player: Player): void {
    registry.set(player.name, player);
}

/** 按名字取；没有这个名字就抛错，错误信息里列出有哪些 */
export function playerByName(name: string): Player {
    const player = registry.get(name);
    if (player === undefined) throw new Error(`没有叫 ${name} 的电脑。有这些：${[...registry.keys()].join("、")}`);
    return player;
}
