// 主行动"推进航行轨 / 改造轨"：付规划板上印的费用，轨道前进一格，拿新格子上的奖励。
// 航行等级越高，隔着河能够到的地方越远；改造等级越高，每把铲子要的工具越少。
import { PLANNING_DISPLAYS } from "./content/planning.js";
import { modified } from "./extension.js";
import { palaceModified } from "./palaceExtension.js";
import { gainResources, negateBundle, payResources } from "./resources.js";
import { checkMainAction, type Applied } from "./turn.js";
import type { Decision, GameEvent, GameState, Move, PlayerState, ResourceBundle, RuleError, Seat } from "./types.js";

/** 两条轨道："sailing"（航行）或 "terraforming"（改造） */
export type Track = Extract<Move, { t: "advanceTrack" }>["track"];

/** 前进一格的费用 */
export function trackCost(p: PlayerState, track: Track): ResourceBundle {
    const display = PLANNING_DISPLAYS[p.planning];
    const base = track === "sailing" ? display.sailingCost : display.terraformingCost;
    return modified("trackCost", p, base, { player: p, track }); // 登记的派系（M7-1）可以改
}

/** 每一格的奖励，下标 = 等级 */
export function trackRewards(p: PlayerState, track: Track): ResourceBundle[] {
    const display = PLANNING_DISPLAYS[p.planning];
    const base = track === "sailing" ? display.sailingRewards : display.terraformingRewards;
    return palaceModified("trackRewards", p, base, { player: p, track });
}

export function validateAdvanceTrack(state: GameState, seat: Seat, track: Track): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (track !== "sailing" && track !== "terraforming") return "bad-move";
    const p = state.players[seat];
    if (p[track] >= trackRewards(p, track).length - 1) return "limit-reached";
    if (payResources(p, trackCost(p, track)) === null) return "insufficient-resources";
    return null;
}

/** 推进轨道。奖励里有任选颜色的书时，排进选书颜色的决策。调用前先用 validateAdvanceTrack 检查 */
export function applyAdvanceTrack(state: GameState, seat: Seat, track: Track): Applied {
    const p = state.players[seat];
    const cost = trackCost(p, track);
    const level = p[track] + 1;
    const reward = trackRewards(p, track)[level];
    const paid: PlayerState = { ...payResources(p, cost)!, [track]: level };
    const { player, bookChoices } = gainResources(paid, reward);

    const pending: Decision[] = [...state.pending];
    if (bookChoices > 0) pending.push({ id: `track-${state.version}`, seat, kind: "bookColor", count: bookChoices });
        const events: GameEvent[] = [
        { type: "track", seat, track, from: p[track], to: level },
        { type: "resources", seat, delta: negateBundle(cost), reason: "advanceTrack" },
    ];
    if (Object.keys(reward).length > 0) events.push({ type: "resources", seat, delta: reward, reason: "trackReward" });
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending,
            turn: { ...state.turn!, mainActionDone: true },
        },
        events,
    };
}

/**
 * 轨道免费前进 steps 格（到顶了就停），每一格照常拿奖励（宫殿板块 14）。
 * 奖励里有任选颜色的书时，选颜色的决策（编号 id）插在队列最前面
 */
export function advanceTrackFree(state: GameState, seat: Seat, track: Track, steps: number, id: string): Applied {
    const p = state.players[seat];
    const rewards = trackRewards(p, track);
    const to = Math.min(p[track] + steps, rewards.length - 1);
    if (to === p[track]) return { state, events: [] };
    let player: PlayerState = { ...p, [track]: to };
    let books = 0;
    const events: GameEvent[] = [{ type: "track", seat, track, from: p[track], to }];
    for (let level = p[track] + 1; level <= to; level++) {
        const gained = gainResources(player, rewards[level]);
        player = gained.player;
        books += gained.bookChoices;
        if (Object.keys(rewards[level]).length > 0) events.push({ type: "resources", seat, delta: rewards[level], reason: "trackReward" });
    }
    const pending: Decision[] = books > 0 ? [{ id, seat, kind: "bookColor", count: books }, ...state.pending] : state.pending;
    return { state: { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)), pending }, events };
}