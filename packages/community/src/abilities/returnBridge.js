// @ts-check
// 原子能力：派系特殊行动（八边形每轮一次，占主行动）：把自己的一座木桥拆回供应堆（源自水行族 DIY）。
// 若拆掉的桥撑着已拿过城市奖励片的城市导致分裂，选一簇保留在原城，其余聚落脱城可重新建城。
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * @param {GameState} state
     * @param {Seat} seat
     */
    function myBridges(state, seat) {
        return state.bridges.filter((b) => b.owner === seat && b.neutral !== true);
    }

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} a
     * @param {HexId} b
     */
    function removeBridge(state, seat, a, b) {
        const index = state.bridges.findIndex((br) => br.owner === seat && br.neutral !== true
            && ((br.a === a && br.b === b) || (br.a === b && br.b === a)));
        if (index < 0) throw new Error(`没有这座桥：${a} ↔ ${b}`);
        const removed = {
            ...state,
            bridges: state.bridges.filter((_, i) => i !== index),
            players: state.players.map((p) => (p.seat === seat ? { ...p, bridges: p.bridges + 1 } : p)),
        };
        return kit.special.mark(removed, seat, true);
    }

    return {
        key: "returnBridge",
        label: "派系特殊行动（八边形每轮一次，占主行动）：把自己的一座木桥拆回供应堆（撑着已拿片城市时选聚落脱城）",
        from: "水行族（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    `${kit.special.head(true)}：把自己的一座木桥拆回供应堆。若这座桥撑着已拿过城市奖励片的城市导致聚落分裂，挑一簇留在原城内，其余脱开城市可重新建城。`,
                ],
                ...kit.special.common,
                spot: { x: 0.127, y: 0.814, d: 0.187 },
                actions: {
                    waterfolkReturnBridge: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const bridges = myBridges(state, seat);
                            if (bridges.length === 0) return null;
                            return {
                                label: "拆回自己的一座桥", main: true,
                                options: bridges.map((br) => ({ args: { a: br.a, b: br.b }, label: `${br.a} ↔ ${br.b}`, hex: br.a })),
                            };
                        },
                        apply(state, seat, args) {
                            const a = String(/** @type {{ a: string; b: string }} */ (args).a);
                            const b = String(/** @type {{ a: string; b: string }} */ (args).b);
                            const next = removeBridge(state, seat, a, b);
                            /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                            const events = [{ type: "faction", seat, text: `把自己的桥 ${a} ↔ ${b} 拆回供应堆` }];
                            const city = next.cities.find((c) => c.owner === seat && c.tile !== null && c.hexes.includes(a) && c.hexes.includes(b));
                            if (city === undefined) return { state: next, events };
                            const detached = kit.city.detach(next, seat, city, city.hexes, {
                                decisionKey: "waterfolkSettle", decisionId: `brick-${state.version}-waterfolkSettle`,
                            });
                            if (detached.ask === null) return { state: next, events };
                            return { state: { ...detached.state, pending: [detached.ask, ...detached.state.pending] }, events };
                        },
                    },
                },
                decisions: {
                    waterfolkSettle: kit.city.settleDecision("waterfolkSettle"),
                },
            };
        },
    };
}
