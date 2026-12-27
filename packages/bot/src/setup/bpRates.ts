// 把 BP 数据变成"每个选项用来比的胜率"（M9-4）。
// 出场少的不能直接信（出场 17 次、拿第一 41% 的多半是运气），往平均值拉一拉：
//   用来比的胜率 =（拿第 1 的局数 + 平均胜率 × 50）÷（出场数 + 50）
// 意思是先给每个选项记 50 局平均水平的战绩，再加上它真实的战绩。出场几百次的几乎不变，出场很少的会被拉回平均附近。
// 平均胜率是 4 人局的 1/4。数据里没有的选项（扩展、DIY、民间派系、17 号宫殿板块）就当平均水平
import type { BonusTileId, DraftItem, FactionId, PalaceTileId, PlanningId } from "@aoi/engine/aoi";
import { BP_BONUS_TILE, BP_FACTION, BP_PLANNING, bpPalaceTile, type BpData } from "./bpData.js";

/** 先记几局平均水平的战绩 */
export const PRIOR_GAMES = 50;
/** 平均水平：4 人局拿第一的比例 */
export const PRIOR_RATE = 0.25;

/** 往平均值拉一拉以后的胜率 */
export function shrunkRate(win: number, count: number): number {
    return (win * count + PRIOR_RATE * PRIOR_GAMES) / (count + PRIOR_GAMES);
}

export interface BpTable {
    planning: ReadonlyMap<PlanningId, number>;
    /** 拿掉了某种颜色时，各颜色的胜率：planningWithout.get(拿掉的).get(颜色) */
    planningWithout: ReadonlyMap<PlanningId, ReadonlyMap<PlanningId, number>>;
    faction: ReadonlyMap<FactionId, number>;
    bonusTile: ReadonlyMap<BonusTileId, number>;
    palaceTile: ReadonlyMap<PalaceTileId, number>;
}

/** 对不上引擎编号的名字（月海以后加了新选项、改了名字）会被跳过，列在 unknown 里 */
export function buildBpTable(data: BpData): { table: BpTable; unknown: string[] } {
    const unknown: string[] = [];
    function fill<K>(items: readonly { key: string; count: number; win: number }[], idOf: (key: string) => K | null | undefined): Map<K, number> {
        const out = new Map<K, number>();
        for (const it of items) {
            const id = idOf(it.key);
            if (id === null || id === undefined) unknown.push(it.key);
            else out.set(id, shrunkRate(it.win, it.count));
        }
        return out;
    }
    const planningWithout = new Map<PlanningId, Map<PlanningId, number>>();
    for (const [banned, row] of Object.entries(data.colorWithout)) {
        const b = BP_PLANNING[banned];
        if (b === undefined) { unknown.push(banned); continue; }
        planningWithout.set(b, fill(Object.entries(row).map(([key, v]) => ({ key, ...v })), (k) => BP_PLANNING[k]));
    }
    const table: BpTable = {
        planning: fill(data.cats.color, (k) => BP_PLANNING[k]),
        planningWithout,
        faction: fill(data.cats.race, (k) => BP_FACTION[k]),
        bonusTile: fill(data.cats.bon, (k) => BP_BONUS_TILE[k]),
        palaceTile: fill(data.cats.palace, bpPalaceTile),
    };
    return { table, unknown: [...new Set(unknown)] };
}

/** 一样东西用来比的胜率。banned：这一局拿掉的规划板（普通轮抽才有），规划板就按"缺这一色"那张表 */
export function rateOf(table: BpTable, item: DraftItem, banned: PlanningId | null = null): number {
    switch (item.category) {
        case "planning": {
            const without = banned === null ? undefined : table.planningWithout.get(banned)?.get(item.id);
            return without ?? table.planning.get(item.id) ?? PRIOR_RATE;
        }
        case "faction": return table.faction.get(item.id) ?? PRIOR_RATE;
        case "bonusTile": return table.bonusTile.get(item.id) ?? PRIOR_RATE;
        case "palaceTile": return table.palaceTile.get(item.id) ?? PRIOR_RATE;
        // 船厂技能板块（船扩）：BP 表里没有这类的胜率，按先验处理（不偏不倚，谁便宜谁先拿）
        case "shipSkill": return PRIOR_RATE;
    }
}
