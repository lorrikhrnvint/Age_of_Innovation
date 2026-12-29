// @ts-check
// 主行动：虚式：茈（五条悟）
// 每轮限一次，牺牲任意颗位于三级区域的魔力豆，其余玩家扣除等量数量的分数（最低到 0 不可为负）。
// 若本轮已使用「领域展开：无量空处」，本技能变为无法使用。

/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PowerBowls} PowerBowls */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const USED_KEY = "gojoPurpleUsed";
    const DOMAIN_LOCK_KEY = "gojoDomainUsed";

    return {
        key: "gojoPurple",
        label: "主行动·虚式：茈（每轮一次）：牺牲任意颗三级魔力池的魔力豆，其余玩家各扣等量分（最低至 0）",
        from: "五条悟",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "主行动·虚式：茈（每轮限一次）：牺牲任意颗位于三级区域的魔力豆（永久移出游戏），其余玩家各自扣除等量数量的分数（最低到 0，不可为负）。",
                ],
                roundStart(state, seat) {
                    return { state: kit.ext.set(state, seat, USED_KEY, false), events: [] };
                },
                status(player) {
                    if (kit.ext.get(player, DOMAIN_LOCK_KEY) === true) {
                        return [{ label: "虚式·茈", value: "无量空处已展开，本轮不可用" }];
                    }
                    return [{ label: "虚式·茈", value: kit.ext.get(player, USED_KEY) === true ? "本轮已用" : "可用" }];
                },
                actions: {
                    gojoPurple: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (kit.ext.get(p, USED_KEY) === true) return null;
                            if (kit.ext.get(p, DOMAIN_LOCK_KEY) === true) return null;
                            if (p.power[2] < 1) return null;
                            return { label: "虚式·茈（牺牲三级魔力豆扣其余玩家分）", main: true };
                        },
                        apply(state, seat) {
                            const next = kit.ext.set(state, seat, USED_KEY, true);
                            /** @type {GameState["pending"][number]} */
                            const ask = { id: `brick-${state.version}-gojoPurplePick`, seat, kind: "faction", key: "gojoPurplePick" };
                            return {
                                state: { ...next, pending: [ask, ...next.pending] },
                                events: [],
                            };
                        },
                    },
                },
                decisions: {
                    gojoPurplePick: {
                        title: "虚式·茈：选择牺牲几颗三级魔力池的魔力豆",
                        choices(state, seat) {
                            const max = state.players[seat].power[2];
                            const out = [];
                            for (let k = 1; k <= max; k += 1) {
                                out.push({ value: k, label: `牺牲 ${k} 颗（其余玩家各扣 ${k} 分）` });
                            }
                            return out;
                        },
                        apply(state, seat, _decision, value) {
                            const k = typeof value === "number" && Number.isInteger(value) ? value : 0;
                            const p = state.players[seat];
                            if (k < 1 || k > p.power[2]) return { state, events: [] };
                            /** @type {GameEvent[]} */
                            const events = [];
                            const players = state.players.map((q) => {
                                if (q.seat === seat) {
                                    /** @type {PowerBowls} */
                                    const bowls = [q.power[0], q.power[1], q.power[2] - k];
                                    return { ...q, power: bowls };
                                }
                                const loss = Math.min(q.vp, k);
                                if (loss > 0) {
                                    events.push({ type: "resources", seat: q.seat, delta: { vp: -loss }, reason: "faction" });
                                }
                                return { ...q, vp: q.vp - loss };
                            });
                            events.push({
                                type: "faction",
                                seat,
                                text: `虚式·茈：牺牲 ${k} 颗三级魔力豆，其余玩家各扣除至多 ${k} 分（最低扣至 0）`,
                            });
                            return {
                                state: { ...state, players },
                                events,
                            };
                        },
                    },
                },
            };
        },
    };
}
