// @ts-check
// 原子能力：研发带中立建筑的创新板块时不用另付 5 金币，另得 2 把铲子和 1 本任选颜色的书（源自熊猫人 DIY）。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").InnovationId} InnovationId */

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

    return {
        key: "neutralInnovationBonus",
        label: "研发带中立建筑的创新板块时，没建出宫殿也不用另付 5 金币，另得 2 把铲子和 1 本任选颜色的书",
        from: "熊猫人（DIY）",
        category: "science",
        params: [],
        brick() {
            return {
                lines: [
                    "研发带中立建筑的创新板块时，没建出宫殿也不用另付 5 金币；另外得 2 把铲子和 1 本任选颜色的书（2 把铲子的使用顺序自定）。",
                ],
                modify: {
                    innovationCost(base, ctx) {
                        if (!isNeutralTile(ctx.space.tile)) return base;
                        return { books: base.books, coins: 0 };
                    },
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    const bought = /** @type {{ tile: string } | undefined} */ (step.events.find(
                        (e) => e.type === "tileTaken" && e.kind === "innovation" && e.seat === seat && isNeutralTile(e.tile, state.options),
                    ));
                    if (bought === undefined) return { state, events: [] };
                    const given = kit.give(state, seat, { books: 1 }, `brick-${state.version}-panda-book`);
                    /** @type {import("@aoi/engine/aoi").Decision} */
                    const ask = { id: `brick-${given.state.version}-panda-spades`, seat, kind: "spades", spades: 2, canBuild: true };
                    return {
                        state: { ...given.state, pending: [ask, ...given.state.pending] },
                        events: [
                            ...given.events,
                            /** @type {GameEvent} */
                            ({ type: "faction", seat, text: `研发了带中立建筑的创新板块「${bought.tile}」，不付 5 金币，另得 2 把铲子和 1 本书` }),
                        ],
                    };
                },
            };
        },
    };
}
