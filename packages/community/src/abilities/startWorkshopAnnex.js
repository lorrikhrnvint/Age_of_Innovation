// @ts-check
// 开局积木：开局摆放的两座初始工坊各自直接带 1 个侧楼（不消耗手上附楼名额；源自双子精灵 DIY）。
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    void kit;
    return {
        key: "startWorkshopAnnex",
        label: "开局摆放的两座初始工坊各自直接带 1 个侧楼（不花附楼名额）",
        from: "双子精灵（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: ["开局摆放的两座初始工坊各自直接带 1 个侧楼（已放好，不消耗手上附楼名额）。"],
                setupDone(state, seat) {
                    /** @type {HexId[]} */
                    const own = Object.keys(state.hexes).sort().filter((id) => {
                        const s = state.hexes[id].structure;
                        return s !== null && s !== undefined && s.owner === seat && s.neutral !== true
                            && s.type === "workshop" && s.annex !== true;
                    }).slice(0, 2);
                    if (own.length === 0) return state;
                    const hexes = { ...state.hexes };
                    for (const id of own) {
                        const h = hexes[id];
                        hexes[id] = { ...h, structure: { ...(/** @type {Structure} */ (h.structure)), annex: true } };
                    }
                    return { ...state, hexes };
                },
            };
        },
    };
}
