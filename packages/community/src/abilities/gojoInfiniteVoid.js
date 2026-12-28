// @ts-check
// 主行动：领域展开：无量空处（五条悟）
// 每轮限一次，指定你的一个建筑物或中立建筑，本轮内其周围一格的空闲土地无法被改造或新增建筑物
// （放置工坊或其他中立建筑物，包括附楼。不影响建筑升级、放置桥梁）。
// 如果你本轮使用了该技能，则其他主动技能（苍、赫、茈）变为无法使用。

/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const USED_KEY = "gojoDomainUsed";
    const HEX_KEY = "gojoDomainHex";

    /**
     * 自己所有带建筑（含中立建筑）的格子
     * @param {GameState} state
     * @param {Seat} seat
     */
    const ownHexes = (state, seat) =>
        Object.keys(state.hexes)
            .sort()
            .filter((hex) => kit.engine.structuresOn(state.hexes[hex]).some((s) => s.owner === seat));

    /**
     * 指定建筑格周围一格的陆地格
     * @param {GameState} state
     * @param {HexId} centerHex
     */
    const aroundLand = (state, centerHex) => {
        if (!(centerHex in state.hexes)) return [];
        const geo = kit.engine.geometryOf(state);
        return kit.engine.neighbors(geo, centerHex).filter((id) => id in state.hexes).sort();
    };

    return {
        key: "gojoInfiniteVoid",
        label: "主行动·领域展开：无量空处（每轮一次）：指定一座建筑，本轮封锁周围一格改造/新建/附楼，并禁用本轮其他主动技能",
        from: "五条悟",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "主行动·领域展开：无量空处（每轮限一次）：指定你的一个建筑物或中立建筑，本轮内其周围一格的空闲土地无法被改造或新增建筑物（放置工坊或其他中立建筑物，包括附楼；不影响建筑升级与放置桥梁）。若你本轮使用了该技能，则其他主动技能（术式顺转-苍、术式逆转-赫、虚式：茈）变为无法使用。",
                ],
                roundStart(state, seat) {
                    let next = kit.ext.set(state, seat, USED_KEY, false);
                    next = kit.ext.set(next, seat, HEX_KEY, null);
                    return { state: next, events: [] };
                },
                modify: {
                    lockedHexes(base, { state, player }) {
                        const center = kit.ext.get(player, HEX_KEY);
                        if (typeof center !== "string" || !(center in state.hexes)) return base;
                        const locked = aroundLand(state, center);
                        return locked.length === 0 ? base : [...base, ...locked];
                    },
                },
                status(player) {
                    const center = kit.ext.get(player, HEX_KEY);
                    if (typeof center === "string") {
                        return [{ label: "领域展开·无量空处", value: `已以 ${center} 展开（本轮封锁周围一格）` }];
                    }
                    return [{ label: "领域展开·无量空处", value: kit.ext.get(player, USED_KEY) === true ? "本轮已用" : "可用" }];
                },
                actions: {
                    gojoInfiniteVoid: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (kit.ext.get(p, USED_KEY) === true) return null;
                            if (ownHexes(state, seat).length === 0) return null;
                            return { label: "领域展开·无量空处（封锁周围一格）", main: true };
                        },
                        apply(state, seat) {
                            const next = kit.ext.set(state, seat, USED_KEY, true);
                            /** @type {GameState["pending"][number]} */
                            const ask = { id: `brick-${state.version}-gojoInfiniteVoidPick`, seat, kind: "faction", key: "gojoInfiniteVoidPick" };
                            return {
                                state: { ...next, pending: [ask, ...next.pending] },
                                events: [],
                            };
                        },
                    },
                },
                decisions: {
                    gojoInfiniteVoidPick: {
                        title: "领域展开·无量空处：指定你的一座建筑以封锁其周围一格",
                        choices(state, seat) {
                            return ownHexes(state, seat).map((hex) => {
                                const adj = aroundLand(state, hex);
                                return {
                                    value: hex,
                                    hex,
                                    label: adj.length > 0 ? `封锁周围 ${adj.length} 格（${adj.join("、")}）` : "周围无陆地格",
                                };
                            });
                        },
                        apply(state, seat, _decision, value) {
                            const hex = typeof value === "string" ? value : "";
                            if (!(hex in state.hexes)) return { state, events: [] };
                            const adj = aroundLand(state, hex);
                            const next = kit.ext.set(state, seat, HEX_KEY, hex);
                            return {
                                state: next,
                                events: [
                                    {
                                        type: "faction",
                                        seat,
                                        text: adj.length > 0
                                            ? `领域展开·无量空处（中心 ${hex}）：本轮封锁 ${adj.join("、")}，无法改造、新增建筑或放置附楼，且本轮其他主动技能不可用`
                                            : `领域展开·无量空处（中心 ${hex}）：本轮其他主动技能不可用`,
                                    },
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
