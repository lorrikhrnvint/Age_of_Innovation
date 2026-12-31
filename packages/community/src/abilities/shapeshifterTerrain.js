// @ts-check
// 原子能力：派系特殊行动（八边形每轮一次，占主行动）：付 3 能量改变自己的原生地形（不能选其他玩家在用的），地形环上的塔跟着挪（源自变形怪 DIY）。
// 每轮收入 2 能量 2 金币已拆出并改用标准 income 积木。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Terrain} Terrain */

const COST = 3;
const MARK = "shapeshifter";

const TERRAIN_NAME = /** @type {Record<Terrain, string>} */ ({
    desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊", forest: "森林", mountain: "山脉", wasteland: "荒地",
});

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {Terrain[]}
     */
    const optionsOf = (state, seat) => {
        const mine = state.players[seat].homeTerrain;
        const others = state.players.filter((p) => p.seat !== seat).map((p) => p.homeTerrain);
        return kit.engine.TERRAIN_WHEEL.filter((t) => t !== mine && !others.includes(t));
    };

    return {
        key: "shapeshifterTerrain",
        label: "派系特殊行动（八边形每轮一次，占主行动）：付 3 能量改变自己的原生地形（不能选别人正在用的）",
        from: "变形怪（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    `${kit.special.head(true)}：付 ${COST} 能量改变自己的原生地形（不能选别的玩家已经在用的原生地形）。`,
                    "地形环上的塔标记跟着挪到新的原生地形那一格；以后的建造、改造都按新的原生地形算。",
                ],
                ...kit.special.common,
                spot: { x: 0.125, y: 0.760, d: 0.196 },
                setupDone(state, seat) {
                    return kit.ext.set(state, seat, MARK, { terrain: state.players[seat].homeTerrain });
                },
                status(player) {
                    const stored = kit.ext.get(player, MARK);
                    const raw = stored !== null && typeof stored === "object" && !Array.isArray(stored)
                        ? /** @type {{ terrain?: unknown }} */ (stored).terrain : undefined;
                    const terrain = typeof raw === "string" ? /** @type {Terrain} */ (raw) : player.homeTerrain;
                    return [
                        { label: "派系特殊行动", value: kit.special.used(player) ? "这一轮用过了" : "这一轮还能用" },
                        { label: "原生地形", value: TERRAIN_NAME[terrain] ?? terrain },
                    ];
                },
                actions: {
                    shapeshifterTerrain: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const options = optionsOf(state, seat);
                            if (options.length === 0) return null;
                            if (kit.engine.payResources(state.players[seat], { power: COST }) === null) return null;
                            const now = TERRAIN_NAME[state.players[seat].homeTerrain];
                            return {
                                label: `付 ${COST} 能量改变原生地形（一大轮 1 次）`,
                                main: true,
                                options: options.map((terrain) => ({ args: { terrain }, label: `${now} → ${TERRAIN_NAME[terrain]}` })),
                            };
                        },
                        apply(state, seat, args) {
                            if (kit.special.used(state.players[seat])) return { state, events: [] };
                            const asked = /** @type {{ terrain?: unknown }} */ (args || {});
                            const terrain = typeof asked.terrain === "string" ? /** @type {Terrain} */ (asked.terrain) : null;
                            if (terrain === null || !optionsOf(state, seat).includes(terrain)) return { state, events: [] };
                            const paid = kit.pay(state, seat, { power: COST });
                            if (paid === null) return { state, events: [] };
                            const before = paid.state.players[seat].homeTerrain;
                            const changed = {
                                ...paid.state,
                                players: paid.state.players.map((p) => (p.seat === seat ? { ...p, homeTerrain: terrain } : p)),
                            };
                            const marked = kit.ext.set(kit.special.mark(changed, seat, true), seat, MARK, { terrain });
                            return {
                                state: marked,
                                events: [
                                    ...paid.events,
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `付 ${COST} 能量，原生地形 ${TERRAIN_NAME[before]} → ${TERRAIN_NAME[terrain]}` }),
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
