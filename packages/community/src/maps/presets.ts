// 精选河道骨架模板库（对齐 BGA IKM tm-mapgen 的内置河道思路，专为大创 9×13 与 9×10 画布设计）。
// 每个模板中 '#' 代表陆地，'~' 代表河流，'.' 代表版图外留空。
// 所有模板均严格满足：单一连通河网（REQ3）、每格河道度数 ∈ [1,3]（REQ2）、无微小孤岛、健康架桥数。
import { MAPS, type HexId } from "@aoi/engine/aoi";
import type { MapSize } from "./types.js";

export interface RiverPreset {
    id: string;
    name: string;
    size: MapSize;
    description: string;
    rows: readonly string[];
    canals?: readonly [HexId, HexId][];
}

const officialMask = (id: "aoi-base" | "aoi-small"): string[] =>
    MAPS[id].rows.map((r) => r.replace(/[^.~]/g, "#"));

/** odd-r 网格在奇数行（9 行）下上下翻转保持行奇偶不变，因此南北镜像是严格保拓扑同构的 */
const mirrorV = (rows: readonly string[]): string[] =>
    [...rows].reverse();

const BASE_OFFICIAL = officialMask("aoi-base");
const SMALL_OFFICIAL = officialMask("aoi-small");

export const RIVER_PRESETS: readonly RiverPreset[] = [
    // ---------- 标准大地图（9×13） ----------
    {
        id: "base-official",
        name: "官方原版河道",
        size: "base",
        description: "沿用大创造时代 3~5 人官方版图河道与运河（81 陆 / 36 河，6 块大陆，31 处架桥点）",
        rows: BASE_OFFICIAL,
        canals: MAPS["aoi-base"].canals,
    },
    {
        id: "base-mirror-v",
        name: "倒影大陆（南北翻转）",
        size: "base",
        description: "官方黄金河道的严格保拓扑南北翻转版，岸线与方向焕然一新（81 陆 / 36 河，31 处架桥点）",
        rows: mirrorV(BASE_OFFICIAL),
        canals: [["D10", "F10"]],
    },
    {
        id: "base-six-islands",
        name: "六岛纵横",
        size: "base",
        description: "纵横交错的 6 块均衡大陆与清晰干流支网（81 陆 / 36 河，31 处架桥点）",
        rows: [
            "###~#########",
            "~##~########~",
            "#~##~##~~~~~~",
            "#~~~##~##~###",
            "####~~~######",
            "###~##~#~~###",
            "###~###~~#~~#",
            "#~~####~###~#",
            "#~#####~####~",
        ],
    },
    {
        id: "base-five-basins",
        name: "五洲流域",
        size: "base",
        description: "主河迂回环绕 5 块中等大陆，河岸线绵长、架桥点密集（79 陆 / 38 河，32 处架桥点）",
        rows: [
            "#~####~~~#~##",
            "#~~##~###~###",
            "#~####~#~~##~",
            "#~~##~#~##~~#",
            "###~##~~##~##",
            "###~~~###~###",
            "######~~~~###",
            "#####~#######",
            "######~~~~~##",
        ],
    },
    {
        id: "base-twin-channels",
        name: "双渠海峡",
        size: "base",
        description: "两条南北长河构成大块连绵大陆与密集跨河通道，适合强陆地扩张与架桥（83 陆 / 34 河，32 处架桥点）",
        rows: [
            "####~~#######",
            "###~#~~~~####",
            "###~#~###~###",
            "##~##~#~~####",
            "###~#~#~#~###",
            "##~##~~#~####",
            "##~#~##~#~###",
            "#~##~~~#~####",
            "#~#######~~##",
        ],
    },

    // ---------- 小地图（9×10 去 E1/G1） ----------
    {
        id: "small-official",
        name: "官方小地图河道",
        size: "small",
        description: "沿用大创造时代 1~3 人官方小地图河道（59 陆 / 29 河，4 块大陆，17 处架桥点）",
        rows: SMALL_OFFICIAL,
    },
    {
        id: "small-emerald-arch",
        name: "北拱河谷（小）",
        size: "small",
        description: "一条贯通西东的拱形干流搭配三座南部小岛，架桥路线丰富（61 陆 / 27 河，23 处架桥点）",
        rows: [
            "##~~~~####",
            "#~###~####",
            "#~########",
            "#~~####~##",
            ".~#~###~##",
            "###~#~~###",
            ".###~~#~~#",
            "#~~~##~###",
            "~~####~###",
        ],
    },
    {
        id: "small-four-straits",
        name: "四海峡湾（小）",
        size: "small",
        description: "四块紧凑岛屿间遍布高频跨河架桥点，双人/三人对抗激烈（62 陆 / 26 河，25 处架桥点）",
        rows: [
            "####~#####",
            "####~#####",
            "##~##~~###",
            "##~#~#~~##",
            ".##~#~####",
            "###~#~~###",
            ".~~~#~#~##",
            "###~~##~~#",
            "#####~~##~",
        ],
    },
    {
        id: "small-ring-isles",
        name: "环流群岛（小）",
        size: "small",
        description: "北部拱形河道贯通四岛，航行与船扩路线四通八达（60 陆 / 28 河，23 处架桥点）",
        rows: [
            "###~~~~###",
            "#~~###~#~#",
            "#~##~~#~~#",
            "#~~~#~~###",
            ".~##~#####",
            "~###~~~###",
            ".~##~#####",
            "####~#####",
            "####~#####",
        ],
    },
    {
        id: "small-grand-bend",
        name: "大弯水道（小）",
        size: "small",
        description: "宽阔南北两大陆与东岸岛屿隔河相望，连片与航行兼顾（58 陆 / 30 河，22 处架桥点）",
        rows: [
            "~~~~~#####",
            "####~###~#",
            "#####~#~~#",
            "####~#~###",
            ".####~~#~#",
            "###~~##~##",
            ".##~#~##~#",
            "#~~#~##~##",
            "~~###~~~##",
        ],
    },
];

export function presetsForSize(size: MapSize): RiverPreset[] {
    return RIVER_PRESETS.filter((p) => p.size === size);
}

export function riverPresetById(id: string): RiverPreset | undefined {
    return RIVER_PRESETS.find((p) => p.id === id);
}
