// 自动吸能：玩家在账户里设了（accounts/prefs.ts 的 AutoLeech），轮到他回应吸能时房间替他回应（GameRoom.scheduleBot）。
// 替他走的就是一条普通的指令（回应吸能：吸 / 不吸），和他自己点的一样存档、广播、能重放。
import { LAST_ROUND, decisionRun, type Decision, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import type { AutoLeech } from "../accounts/prefs.js";

/**
 * 这一个吸能按设置该怎么回应：true 吸，false 不吸，null 留给他自己点。
 *  - 关着（upTo 0）：都留给他
 *  - 能拿的点数不超过 upTo：吸
 *  - 超过的，或者第 6 轮他已经 pass 了（lastRound 开着时）：按 over，问他或者不吸
 * 决策里的点数已经按他现在的能量碗和分数算过（碗装不下、分不够付的都算进去了），付的分是点数减 1
 */
export function autoLeechChoice(setting: AutoLeech, leech: { power: number }, state: GameState, seat: Seat): boolean | null {
    if (setting.upTo <= 0) return null;
    const passedInLastRound = setting.lastRound && state.round >= LAST_ROUND && state.players[seat]?.passed === true;
    if (leech.power <= setting.upTo && !passedInLastRound) return true;
    return setting.over === "decline" ? false : null;
}

/**
 * 现在要不要替谁回应吸能：返回替他走的那一步；不用是 null。
 * 只看队列最前面的那个决定（decisionRun 的第一个）：不是吸能、或者要他自己点，就停下等他。
 * 同一个人连着几个吸能时也不跳过前面那个、先回应后面的（免得先吸了小的把碗占满，后面大的吸不了）；
 * 他回应了前面那个，后面的再按设置来。
 * settingOf：这个座位的设置；电脑、没登录的座位给 null
 */
export function autoLeechMove(state: GameState, settingOf: (seat: Seat) => AutoLeech | null): { seat: Seat; move: Move } | null {
    if (state.phase === "ended") return null;
    const first: Decision | undefined = decisionRun(state)[0];
    if (first === undefined || first.kind !== "leech") return null;
    const setting = settingOf(first.seat);
    if (setting === null) return null;
    const accept = autoLeechChoice(setting, first, state, first.seat);
    if (accept === null) return null;
    return { seat: first.seat, move: { t: "decide", id: first.id, choice: { kind: "leech", accept } } };
}
