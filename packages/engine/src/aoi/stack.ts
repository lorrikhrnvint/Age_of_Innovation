// 一格两座建筑（改造家，出自《DIY种族》）：拆出来的那座存在 HexState.second 里。
// 这一格算"拆过了"：以后永久不能拆分、升级、降级（秋源 12-17 定的），但两座在组城、计分、
// 终局连片的时候各算 1 座；吸能的时候这一格还是算一块地（能量值取两座的和）。
// 平常没有第二座，这些函数返回的东西和一个建筑的单格完全一样。
import type { GameState, HexState, Seat, Structure } from "./types.js";

/** 这一格上的所有建筑：平常 1 座（或者 0 座），拆过的 2 座；河格/缺失格安全返回空数组。前面的永远是 structure */
export function structuresOn(h: HexState | undefined): Structure[] {
    if (h === undefined || h.structure === null) return [];
    return h.second === undefined ? [h.structure] : [h.structure, h.second];
}

/** 这一格上属于某位玩家的建筑（外派工坊坐第二座时只归探险家自己，不算在原主人头上） */
export function ownStructuresOn(h: HexState, seat: Seat): Structure[] {
    return structuresOn(h).filter((s) => s.owner === seat);
}

/** 这一格上属于某位玩家的建筑座数 */
export function ownBuildingCount(h: HexState, seat: Seat): number {
    let n = 0;
    if (h.structure?.owner === seat) n += 1;
    if (h.second?.owner === seat) n += 1;
    return n;
}

/** 版图上属于某位玩家的所有建筑（包含坐在别人格子第二座上的外派工坊） */
export function allOwnStructures(state: GameState, seat: Seat): { hex: string; structure: Structure }[] {
    const out: { hex: string; structure: Structure }[] = [];
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.structure?.owner === seat) out.push({ hex, structure: h.structure });
        if (h.second?.owner === seat) out.push({ hex, structure: h.second });
    }
    return out;
}

/** 这一格拆过了：两座建筑，永久不能再拆分/升级/降级 */
export function isStacked(h: HexState): boolean {
    return h.second !== undefined;
}

/** 这一格的主建筑能不能按常规单座升级/降级（没拆过，或第二座只是外派工坊；主建筑本身不是外派工坊） */
export function canSingleUpgradeHex(h: HexState): boolean {
    if (h.structure === null || isOutpost(h.structure)) return false;
    return !isStacked(h) || hasOutpost(h);
}

/** 这一格上算几座建筑（终局连片、组城座数用它）：拆过的算 2 */
export function buildingsOn(h: HexState): number {
    return h.second === undefined ? (h.structure === null ? 0 : 1) : 2;
}

/** 这一格上的第二座是探险家的外派工坊（主人和主建筑不是同一个人，不跟着主建筑进城市） */
export function isOutpost(s: Structure | undefined): boolean {
    return s !== undefined && s.outpost === true;
}

/** 这一格上有探险家的外派工坊 */
export function hasOutpost(h: HexState): boolean {
    return isOutpost(h.second);
}

/**
 * 把这一格的主建筑拿走以后的样子。外派工坊会被顶到主建筑的位置上（否则这一格会剩下一座"第二座"）。
 * 改造家拆出来的两座由调用方自己处理
 */
export function removeMain(h: HexState): HexState {
    if (h.structure === null) return h;
    if (!isOutpost(h.second)) return { ...h, structure: null };
    // 外派工坊顶上来以后还是外派工坊（outpost 标记留着：照样不进城市、不能升级）
    return { ...h, structure: h.second!, second: undefined };
}
