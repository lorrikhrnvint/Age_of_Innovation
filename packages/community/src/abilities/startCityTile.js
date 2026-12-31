// @ts-check
// 开局积木：开局摆放结束后自选获得 1 块城市奖励片（源自游侠 DIY）。
// 走引擎标准的 cityTile 决策（cityId: -1 表示非地图城市），若同时拥有“拿城市片免费建工坊”等触发器也会正常联动。

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    return {
        key: "startCityTile",
        label: "开局摆放结束后，自选获得 1 块城市奖励片",
        from: "游侠（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: ["开局摆放结束后，自选获得 1 块城市奖励片。"],
                setupDone(state, seat) {
                    const options = kit.engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
                    if (options.length === 0) return state;
                    /** @type {import("@aoi/engine/aoi").Decision} */
                    const decision = { id: `brick-${state.version}-${seat}-startCityTile`, seat, kind: "cityTile", cityId: -1, options };
                    return { ...state, pending: [decision, ...state.pending] };
                },
            };
        },
    };
}
