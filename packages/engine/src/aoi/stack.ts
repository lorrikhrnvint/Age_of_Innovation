// 一格两座建筑（改造家，出自《DIY种族》）：拆出来的那座存在 HexState.second 里。
// 这一格算"拆过了"：以后永久不能拆分、升级、降级（秋源 12-17 定的），但两座在组城、计分、
// 终局连片的时候各算 1 座；吸能的时候这一格还是算一块地（能量值取两座的和）。
// 平常没有第二座，这些函数返回的东西和一个建筑的单格完全一样。
import type { HexState, Structure } from "./types.js";

/** 这一格上的所有建筑：平常 1 座（或者 0 座），拆过的 2 座。前面的永远是 structure */
export function structuresOn(h: HexState): Structure[] {
    if (h.structure === null) return [];
    return h.second === undefined ? [h.structure] : [h.structure, h.second];
}

/** 这一格拆过了：两座建筑，永久不能再拆分/升级/降级 */
export function isStacked(h: HexState): boolean {
    return h.second !== undefined;
}

/** 这一格上算几座建筑（终局连片、组城座数用它）：拆过的算 2 */
export function buildingsOn(h: HexState): number {
    return h.second === undefined ? (h.structure === null ? 0 : 1) : 2;
}
