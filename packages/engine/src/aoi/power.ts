import { modified } from "./extension.js";
import type { PlayerState, PowerBowls } from "./types.js";

/** 最多还能获得多少能量：碗 I 每个指示物能走 2 步，碗 II 每个能走 1 步 */
export function powerCapacity(bowls: PowerBowls): number {
    return bowls[0] * 2 + bowls[1];
}

/** 获得 n 点能量：先把碗 I 移到碗 II；碗 I 空了再把碗 II 移到碗 III */
export function gainPower(bowls: PowerBowls, n: number): { bowls: PowerBowls; gained: number } {
    let [b1, b2, b3] = bowls;
    let gained = 0;
    while (gained < n) {
        if (b1 > 0) { b1--; b2++; }
        else if (b2 > 0) { b2--; b3++; }
        else break;
        gained++;
    }
    return { bowls: [b1, b2, b3], gained };
}

/** 花费 n 点能量：只能从碗 III 花，花掉的回到碗 I。不够时返回 null */
export function spendPower(bowls: PowerBowls, n: number): PowerBowls | null {
    const [b1, b2, b3] = bowls;
    if (b3 < n) return null;
    return [b1 + n, b2, b3 - n];
}

/** 牺牲能量 times 次：每次碗 II 里 1 个移出游戏、1 个移到碗 III。碗 II 不够时返回 null */
export function sacrificePower(bowls: PowerBowls, times: number): PowerBowls | null {
    const [b1, b2, b3] = bowls;
    if (b2 < times * 2) return null;
    return [b1, b2 - times * 2, b3 + times];
}

// ---------- 派系能改的四个地方 ----------
// 默认就是上面三样。派系里有"一颗顶几点"的特殊指示物（利爪族那颗白色能量豆）时，
// 靠 Modifiers 的 powerAvailable / powerSpend / powerSacrifice / powerGained 改，
// 这里把"改"这一步套上去，出来的结果和原来一模一样

/** 这位玩家碗 III 里的能量现在能当几点用（默认：碗 III 的指示物数） */
export function powerAvailable(p: PlayerState): number {
    return modified("powerAvailable", p, p.power[2], { player: p });
}

/** 付 n 点能量：付不起返回 null，付得起返回付完以后的这位玩家 */
export function payPower(p: PlayerState, n: number): PlayerState | null {
    if (n <= 0) return p;
    const paid = spendPower(p.power, n);
    return modified("powerSpend", p, paid === null ? null : { ...p, power: paid }, { player: p, amount: n });
}

/** 牺牲能量 times 次：牺牲不起返回 null，牺牲得起返回牺牲以后的这位玩家 */
export function sacrificePowerFor(p: PlayerState, times: number): PlayerState | null {
    if (times <= 0) return p;
    const bowls = sacrificePower(p.power, times);
    return modified("powerSacrifice", p, bowls === null ? null : { ...p, power: bowls }, { player: p, times });
}

/** 获得 amount 点能量：照能量碗的规矩流过以后，再问派系要不要动自己身上的记录 */
export function gainPowerFor(p: PlayerState, amount: number): PlayerState {
    if (amount <= 0) return p;
    const moved = { ...p, power: gainPower(p.power, amount).bowls };
    return modified("powerGained", p, moved, { player: p, amount });
}

/**
 * 吸能：邻居建造时，你相邻建筑的能量值合计为 offered。
 * 规则：要么全拿要么不拿，拿 N 点付 N-1 分；
 *  a. 碗不够装时，能拿多少拿多少，按实际拿到的付分；
 *  b. 分数不够付时，分数扣到 0 为止，拿到的能量 = 扣掉的分 + 1。
 * 一点能量都拿不到时返回 null（不发起吸能）。
 */
export function leechOffer(
    offered: number,
    bowls: PowerBowls,
    vp: number,
    discount = 0,
): { power: number; vpCost: number } | null {
    let power = Math.min(offered, powerCapacity(bowls)); // 例外 a
    if (power <= 0) return null;
    let vpCost = Math.max(0, power - 1 - discount);
    if (vpCost > vp) {                                    // 例外 b
        vpCost = vp;
        power = Math.min(power, vp + 1 + discount);
    }
    return { power, vpCost };
}