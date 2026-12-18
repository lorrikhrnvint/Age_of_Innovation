// 派系的"建筑能量值合计每到 N 的倍数"（派系数值表的 milestone，猫人族、蜥蜴、城市规划师 pyc）：
//  - 合计：版图上自己的所有建筑（中立的也算）的能量值，附楼 +1（city.ts 的 structurePower，和组城、吸能用的同一个数）
//  - 第一次到达或越过 N、2N、3N……各给一次；一步跨过好几个就给好几次。合计变少（降级）再升回来，不重复给
//  - 奖励和"组成城市时"同一组（faction.ts 的 factionReward），资源马上加，要选的排在队列最前面，和这个人别的决定并列
// applyMove 收尾时查一次（和未来人的 30 / 40 分同一个位置）。开局摆放时、游戏结束以后不查
import { structurePower } from "./city.js";
import { factionOf, factionReward } from "./faction.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import type { Decision, GameEvent, GameState, Seat } from "./types.js";

/** 版图上 seat 自己的建筑（中立的也算）能量值合计，附楼 +1。拆过的格子两座都算 */
export function buildingPowerTotal(state: GameState, seat: Seat): number {
    let total = 0;
    for (const h of Object.values(state.hexes)) {
        if (h.structure === null || h.structure.owner !== seat) continue;
        for (const s of structuresOn(h)) total += structurePower(s, state);
    }
    return total;
}

/** 派系数值表里没有 milestone 的玩家什么都不做（官方、强化包、DIY@洛瑞 的派系都没有） */
export function milestones(state: GameState): Applied {
    if (state.phase === "setup" || state.phase === "ended") return { state, events: [] };
    let next = state;
    const events: GameEvent[] = [];
    for (const p of state.players) {
        const def = factionOf(state, p.seat).milestone;
        if (def === undefined || def.every <= 0) continue;
        const reached = Math.floor(buildingPowerTotal(state, p.seat) / def.every);
        const done = p.milestones ?? 0;
        if (reached <= done) continue;
        let player = p;
        const decisions: Decision[] = [];
        for (let k = done + 1; k <= reached; k++) {
            events.push({ type: "milestone", seat: p.seat, value: k * def.every });
            const reward = factionReward(player, def.reward, `faction-${state.version}-milestone-${k}`);
            player = reward.player;
            events.push(...reward.events);
            decisions.push(...reward.decisions);
        }
        player = { ...player, milestones: reached };
        next = {
            ...next,
            players: next.players.map((q) => (q.seat === p.seat ? player : q)),
            pending: [...decisions, ...next.pending],
        };
    }
    return { state: next, events };
}
