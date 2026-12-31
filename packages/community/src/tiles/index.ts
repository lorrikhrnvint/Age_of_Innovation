// 社区扩展板块总入口（按板块类别分文件：创新板块、能力板块、回合奖励板块、书本行动、能量行动）。
import {
    registerBonusTile, registerBookAction, registerCompetency, registerInnovation, registerPowerAction,
} from "@aoi/engine/aoi";
import { REBUILD_BONUS_TILES } from "./bonusTiles.js";
import { REBUILD_BOOK_ACTIONS } from "./bookActions.js";
import { REBUILD_COMPETENCIES } from "./competencies.js";
import { REBUILD_INNOVATIONS } from "./innovations.js";
import { REBUILD_POWER_ACTION_MODULES } from "./powerActions.js";

/** 把拆城与重建扩展的全部 5 类板块登记进引擎（可重复调用，幂等） */
export function registerRebuildTiles(): void {
    for (const mod of REBUILD_INNOVATIONS) registerInnovation(mod.id, mod);
    for (const mod of REBUILD_COMPETENCIES) registerCompetency(mod.id, mod);
    for (const mod of REBUILD_BONUS_TILES) registerBonusTile(mod.id, mod);
    for (const mod of REBUILD_BOOK_ACTIONS) registerBookAction(mod.id, mod);
    for (const mod of REBUILD_POWER_ACTION_MODULES) registerPowerAction(mod.id, mod);
}

export * from "./innovations.js";
export * from "./competencies.js";
export * from "./bonusTiles.js";
export * from "./bookActions.js";
export * from "./powerActions.js";
