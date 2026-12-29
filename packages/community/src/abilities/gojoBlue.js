// @ts-check
// 主行动：术式顺转-苍（五条悟）
// 每轮限一次，指定你的一个建筑物或你的中立建筑，吸取该建筑周围其他玩家的建筑等级魔力值总和的魔力。
// 若本轮已使用「领域展开：无量空处」，本技能变为无法使用。

/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const USED_KEY = "gojoBlueUsed";
    const DOMAIN_LOCK_KEY = "gojoDomainUsed";

    /**
     * 计算某格子周围（共享边或桥梁相邻）其他玩家的建筑魔力值总和
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} centerHex
     */
    const enemyPowerAround = (state, seat, centerHex) => {
        const geo = kit.engine.geometryOf(state);
        let total = 0;
        for (const [id, h] of Object.entries(state.hexes)) {
            if (id === centerHex) continue;
            if (!kit.engine.isAdjacent(geo, state.bridges, centerHex, id)) continue;
            for (const s of kit.engine.structuresOn(h)) {
                if (s.owner !== seat) total += kit.engine.structurePower(s, state);
            }
        }
        return total;
    };

    /**
     * 找到自己所有周围有其他玩家建筑（魔力值 > 0）的建筑格（含中立建筑）
     * @param {GameState} state
     * @param {Seat} seat
     */
    const targetHexes = (state, seat) => {
        /** @type {{ hex: HexId; raw: number; gained: number }[]} */
        const out = [];
        const cap = kit.engine.powerCapacity(state.players[seat].power);
        if (cap <= 0) return out;
        for (const hex of Object.keys(state.hexes).sort()) {
            const own = kit.engine.structuresOn(state.hexes[hex]).some((s) => s.owner === seat);
            if (!own) continue;
            const raw = enemyPowerAround(state, seat, hex);
            if (raw <= 0) continue;
            out.push({ hex, raw, gained: Math.min(raw, cap) });
        }
        return out;
    };

    return {
        key: "gojoBlue",
        label: "主行动·术式顺转-苍（每轮一次）：指定你的一座建筑或中立建筑，吸取其周围其他玩家建筑魔力值总和的魔力",
        from: "五条悟",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "主行动·术式顺转-苍（每轮限一次）：指定你的一个建筑物或中立建筑，吸取该建筑周围其他玩家的建筑等级魔力值总和的魔力。",
                ],
                roundStart(state, seat) {
                    return { state: kit.ext.set(state, seat, USED_KEY, false), events: [] };
                },
                status(player) {
                    if (kit.ext.get(player, DOMAIN_LOCK_KEY) === true) {
                        return [{ label: "术式顺转·苍", value: "无量空处已展开，本轮不可用" }];
                    }
                    return [{ label: "术式顺转·苍", value: kit.ext.get(player, USED_KEY) === true ? "本轮已用" : "可用" }];
                },
                actions: {
                    gojoBlue: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (kit.ext.get(p, USED_KEY) === true) return null;
                            if (kit.ext.get(p, DOMAIN_LOCK_KEY) === true) return null;
                            if (targetHexes(state, seat).length === 0) return null;
                            return { label: "术式顺转·苍（吸取周围敌方建筑魔力）", main: true };
                        },
                        apply(state, seat) {
                            const next = kit.ext.set(state, seat, USED_KEY, true);
                            /** @type {GameState["pending"][number]} */
                            const ask = { id: `brick-${state.version}-gojoBluePick`, seat, kind: "faction", key: "gojoBluePick" };
                            return {
                                state: { ...next, pending: [ask, ...next.pending] },
                                events: [],
                            };
                        },
                    },
                },
                decisions: {
                    gojoBluePick: {
                        title: "术式顺转·苍：指定你的一座建筑吸取周围其他玩家的魔力",
                        choices(state, seat) {
                            return targetHexes(state, seat).map(({ hex, raw, gained }) => ({
                                value: hex,
                                hex,
                                label: gained < raw ? `吸取 ${gained} 点魔力（周围敌方 ${raw} 点）` : `吸取 ${gained} 点魔力`,
                            }));
                        },
                        apply(state, seat, _decision, value) {
                            const hex = typeof value === "string" ? value : "";
                            const raw = enemyPowerAround(state, seat, hex);
                            if (raw <= 0) return { state, events: [] };
                            const p = state.players[seat];
                            const { bowls, gained } = kit.engine.gainPower(p.power, raw);
                            const next = {
                                ...state,
                                players: state.players.map((q) => (q.seat === seat ? { ...q, power: bowls } : q)),
                            };
                            return {
                                state: next,
                                events: [
                                    ...(gained > 0 ? [{ type: /** @type {const} */ ("resources"), seat, delta: { power: gained }, reason: /** @type {const} */ ("faction") }] : []),
                                    { type: "faction", seat, text: `术式顺转·苍（${hex}）：周围敌方建筑魔力总和 ${raw}，实际吸取 ${gained} 点魔力` },
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
