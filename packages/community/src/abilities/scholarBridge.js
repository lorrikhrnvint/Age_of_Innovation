// @ts-check
// 原子能力：主行动（每轮可多次）：付 1 学者建 1 座桥（源自水行族 DIY）。

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    return {
        key: "scholarBridge",
        label: "主行动（每轮可多次）：付 1 学者建 1 座桥",
        from: "水行族（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: ["主行动（每轮可多次）：付 1 学者建 1 座桥（照常规建桥规则架，从自己手上的 3 座木桥里拿）。"],
                actions: {
                    waterfolkBridge: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if ((p.scholars ?? 0) < 1) return null;
                            if ((p.bridges ?? 0) < 1) return null;
                            if (kit.engine.bridgeOptions(state, seat).length === 0) return null;
                            return { label: "付 1 学者建 1 座桥", main: true };
                        },
                        apply(state, seat) {
                            const paid = kit.pay(state, seat, { scholars: 1 });
                            if (paid === null) return { state, events: [] };
                            /** @type {import("@aoi/engine/aoi").Decision} */
                            const ask = { id: `brick-${state.version}-waterfolkBridge`, seat, kind: "bridge" };
                            return { state: { ...paid.state, pending: [ask, ...paid.state.pending] }, events: paid.events };
                        },
                    },
                },
            };
        },
    };
}
