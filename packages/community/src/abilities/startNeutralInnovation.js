// @ts-check
// 开局积木：开局摆放结束时，额外抽 1 块本局未出现的“带中立建筑”创新板块摆在创新版图上方（源自熊猫人 DIY）。
// 这块创新板块的研发费用固定为 5 本任选颜色的书，所有玩家都可以研发。
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").InnovationId} InnovationId */

const EXTRA_BOOKS = 5;

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * @param {string} tile
     * @param {import("@aoi/engine/aoi").SetupOptions} [options]
     */
    const isNeutralTile = (tile, options) => {
        const def = engine.innovationDef(/** @type {InnovationId} */ (tile), options ?? {});
        return def.neutral !== undefined || def.place?.neutral === true;
    };

    /**
     * @param {GameState} state
     * @returns {InnovationId[]}
     */
    function poolOf(state) {
        const shown = new Set(state.board.innovationDisplay.map((s) => String(s.tile)));
        return engine.availableInnovations(state.options, state.contractVersion)
            .filter((tile) => !shown.has(tile) && isNeutralTile(tile, state.options));
    }

    return {
        key: "startNeutralInnovation",
        label: "开局多摆 1 块带中立建筑的创新板块（费用 5 本任选颜色的书，所有玩家都能研发）",
        from: "熊猫人（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: [
                    "开局摆放结束时，额外抽 1 块本局没出现过的带中立建筑创新板块摆在创新版图上方（宫殿、工坊、学校、大学、纪念碑、行会；开船扩含船坞，开拆城与重建含灯塔；若一块都没有就不摆）。",
                    `这块创新板块的研发费用固定为 ${EXTRA_BOOKS} 本任选颜色的书（不按规划板加书），所有玩家都可以研发。`,
                ],
                setupDone(state) {
                    const pool = poolOf(state);
                    if (pool.length === 0) return state;
                    const [index, rng] = engine.randomInt(state.rng, pool.length);
                    const tile = pool[index];
                    return {
                        ...state,
                        rng,
                        board: {
                            ...state.board,
                            innovationDisplay: [
                                ...state.board.innovationDisplay,
                                { tile, books: { gray: EXTRA_BOOKS }, takenBy: null, extra: true },
                            ],
                        },
                    };
                },
            };
        },
    };
}
