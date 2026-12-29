// @ts-check
// 主行动：术式逆转-赫（五条悟）
// 每轮限一次，将自己的魔力池顺时针转（2→3，3→1，1→2）或逆时针转（2→1，1→3，3→2）：
// 如果三级魔力池因此增加则扣除增加的魔力数量的分数，如果因此减少则加上对应魔力数量的分数。
// 若本轮已使用「领域展开：无量空处」，本技能变为无法使用。

/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PowerBowls} PowerBowls */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const USED_KEY = "gojoRedUsed";
    const DOMAIN_LOCK_KEY = "gojoDomainUsed";

    /**
     * 计算两种旋转的结果与合法性（三级池增加需扣分，分数不足则不可选该方向）
     * @param {GameState} state
     * @param {Seat} seat
     */
    const rotationOptions = (state, seat) => {
        const p = state.players[seat];
        const [b1, b2, b3] = p.power;
        /** @type {{ dir: "cw" | "ccw"; name: string; bowls: PowerBowls; delta: number }[]} */
        const candidates = [
            // 顺时针：1→2，2→3，3→1
            { dir: "cw", name: "顺时针（1→2，2→3，3→1）", bowls: [b3, b1, b2], delta: b2 - b3 },
            // 逆时针：2→1，1→3，3→2
            { dir: "ccw", name: "逆时针（2→1，1→3，3→2）", bowls: [b2, b3, b1], delta: b1 - b3 },
        ];
        return candidates.filter((c) => c.delta <= p.vp);
    };

    /**
     * @param {number} delta
     */
    const vpText = (delta) => (delta > 0 ? `扣 ${delta} 分` : delta < 0 ? `加 ${-delta} 分` : "分数不变");

    return {
        key: "gojoRed",
        label: "主行动·术式逆转-赫（每轮一次）：顺时针或逆时针旋转魔力池，三级池增加扣等量分、减少加等量分",
        from: "五条悟",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "主行动·术式逆转-赫（每轮限一次）：将自己的魔力池顺时针转（2→3，3→1，1→2）或逆时针转（2→1，1→3，3→2）。若三级魔力池因此增加则扣除增加数量的分数，若因此减少则加上对应数量的分数。",
                ],
                roundStart(state, seat) {
                    return { state: kit.ext.set(state, seat, USED_KEY, false), events: [] };
                },
                status(player) {
                    if (kit.ext.get(player, DOMAIN_LOCK_KEY) === true) {
                        return [{ label: "术式逆转·赫", value: "无量空处已展开，本轮不可用" }];
                    }
                    return [{ label: "术式逆转·赫", value: kit.ext.get(player, USED_KEY) === true ? "本轮已用" : "可用" }];
                },
                actions: {
                    gojoRed: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (kit.ext.get(p, USED_KEY) === true) return null;
                            if (kit.ext.get(p, DOMAIN_LOCK_KEY) === true) return null;
                            if (rotationOptions(state, seat).length === 0) return null;
                            return { label: "术式逆转·赫（旋转魔力池）", main: true };
                        },
                        apply(state, seat) {
                            const next = kit.ext.set(state, seat, USED_KEY, true);
                            /** @type {GameState["pending"][number]} */
                            const ask = { id: `brick-${state.version}-gojoRedPick`, seat, kind: "faction", key: "gojoRedPick" };
                            return {
                                state: { ...next, pending: [ask, ...next.pending] },
                                events: [],
                            };
                        },
                    },
                },
                decisions: {
                    gojoRedPick: {
                        title: "术式逆转·赫：选择魔力池旋转方向",
                        choices(state, seat) {
                            const b3 = state.players[seat].power[2];
                            return rotationOptions(state, seat).map((c) => ({
                                value: c.dir,
                                label: `${c.name}：三级池 ${b3}→${c.bowls[2]}，${vpText(c.delta)}`,
                            }));
                        },
                        apply(state, seat, _decision, value) {
                            const picked = rotationOptions(state, seat).find((c) => c.dir === value);
                            if (picked === undefined) return { state, events: [] };
                            const p = state.players[seat];
                            const vpDelta = -picked.delta;
                            const next = {
                                ...state,
                                players: state.players.map((q) => (
                                    q.seat === seat ? { ...q, power: picked.bowls, vp: q.vp + vpDelta } : q
                                )),
                            };
                            return {
                                state: next,
                                events: [
                                    ...(vpDelta !== 0 ? [{ type: /** @type {const} */ ("resources"), seat, delta: { vp: vpDelta }, reason: /** @type {const} */ ("faction") }] : []),
                                    {
                                        type: "faction",
                                        seat,
                                        text: `术式逆转·赫：${picked.name}，魔力池 [${p.power.join("/")}]→[${picked.bowls.join("/")}]，${vpText(picked.delta)}`,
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
