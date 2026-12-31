// @ts-check
// 能力文件：蝶精灵（DIY）——特殊升级路线。
//  - 工坊只能升学校（不能升行会）
//  - 学校只能升行会（不能升大学）
//  - 行会除了宫殿、船厂，还能升大学
//  - 中立建筑照引擎的规矩不能升；费用照规划板上印的（进大学 5 本书之类都不变）
// 开局两座行会（代替两座工坊）是派系记录里的开局变体 guildStart，不在这个文件里
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").BuildingType} BuildingType */
/** @typedef {import("@aoi/engine/aoi").StructureType} StructureType */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 这条路线上这一格能不能升成 to
     * @param {GameState} state
     * @param {HexId} hex
     * @param {StructureType} from
     * @param {BuildingType} to
     * @returns {boolean}
     */
    const route = (state, hex, from, to) => {
        // 中立建筑、探险家外派工坊不能升（和引擎本来的规矩一样）
        const s = state.hexes[hex]?.structure;
        if (s === null || s === undefined || s.neutral === true || s.outpost === true) return false;
        if (from === "workshop") return to === "school";
        if (from === "school") return to === "guild";
        if (from === "guild") return to === "university" || to === "palace" || to === "shipyard";
        return false;
    };

    return {
        key: "butterflyElf",
        label: "升级路线特殊：工坊只升学校、学校只升行会、行会可以升大学（宫殿、船厂照旧）",
        from: "蝶精灵（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "升级路线和别的派系不一样：",
                    "工坊只能升学校（升不了行会）；学校只能升行会（升不了大学）；行会除了宫殿、船厂，还能升大学。",
                    "费用照规划板上印的，没有变；中立建筑照旧不能升。",
                ],
                modify: {
                    canUpgrade: (base, { state, hex, from, to }) => route(state, hex, /** @type {StructureType} */ (from), /** @type {BuildingType} */ (to)),
                },
            };
        },
    };
}
