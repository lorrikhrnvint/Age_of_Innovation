// @ts-check
// 能力文件：利爪族（DIY）。
//  - 开局：1 工程学（engineering）学科 + 1 医学（medicine）学科；12 颗能量豆里有 1 颗是白色的，开局放在碗 I
//  - 白豆在碗 III 时，花 1 颗（它自己）算 3 点能量
//  - 获得能量时，白豆优先往前走：在碗 I 就往碗 II 走，在碗 II 就往碗 III 走，走到碗 III 就不动了
//  - 牺牲能量时，白豆也优先往碗 III 走；白豆永远不会被牺牲掉（移出游戏的那颗一定是普通豆）
//  - 派系特殊行动（每轮一次，占派系板上的八边形）：直接得 1 颗能量豆放进碗 III（不是碗 I），并再做一个主行动
//
// 记在玩家 ext 里的只有一个数：白豆现在在哪个碗（1、2、3）。能量碗本身还是引擎的计数，
// 白豆的"身份"只在这里；付能量、牺牲能量、获得能量这三处由引擎的
// Modifiers.powerAvailable / powerSpend / powerSacrifice / powerGained 问过来
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家 ext 里：白色能量豆在哪个碗（1 = 碗 I，2 = 碗 II，3 = 碗 III） */
const WHITE = "clawWhite";
/** 白豆在碗 III 时一颗顶几点能量 */
const WHITE_WORTH = 3;

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 白豆现在在哪个碗（没记过就是碗 I：开局的状态）
     * @param {PlayerState} p
     * @returns {1 | 2 | 3}
     */
    function bowlOf(p) {
        const raw = kit.ext.get(p, WHITE);
        const n = Number(raw ?? 1);
        return n === 2 ? 2 : n === 3 ? 3 : 1;
    }

    /**
     * 把白豆挪到某个碗
     * @param {PlayerState} p
     * @param {1 | 2 | 3} bowl
     * @returns {PlayerState}
     */
    function withBowl(p, bowl) {
        return { ...p, ext: { ...(p.ext ?? {}), [WHITE]: bowl } };
    }

    return {
        key: "clawWhiteBean",
        label: "起始 1 颗白色能量豆（碗 I，在碗 III 时算 3 点能量、获得与牺牲时优先前进、永不被牺牲）；派系特殊行动：得 1 颗能量豆直接进碗 III（不是碗 I）并再做一个主行动",
        from: "利爪族（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "开局：白色能量豆是额外的一颗（不占 12 颗），放在碗 I。",
                    `白豆在碗 III 时，花掉它算 ${WHITE_WORTH} 点能量（普通豆还是 1 颗算 1 点）；付得起的时候先用普通豆，白豆留着。`,
                    "获得能量时白豆优先往前走：在碗 I 就先进碗 II，在碗 II 就先进碗 III；走到碗 III 就不再动。",
                    "牺牲能量时白豆也优先往碗 III 走；白豆永远不会被牺牲（移出游戏的一定是普通豆）。",
                    "派系特殊行动（每轮一次，占派系板上的八边形）：从池外拿 1 颗能量豆直接放进碗 III，并再做一个主行动。",
                ],
                ...kit.special.common,
                // 角色卡（异蛇.png 750×508）左上的橙色八边形：中心约 (110, 175)，直径约 170
                spot: { x: 0.147, y: 0.345, d: 0.227 },
                status(player) {
                    const bowl = bowlOf(player);
                    const label = bowl === 1 ? "碗 I" : bowl === 2 ? "碗 II" : "碗 III";
                    return [{ label: "白色能量豆", value: bowl === 3 ? `${label}（花掉它算 ${WHITE_WORTH} 点能量）` : label }];
                },
                modify: {
                    // 碗 III 里能当几点用：白豆在碗 III 时多算 2 点（它自己那 1 颗也在 base 里）
                    powerAvailable(base, { player }) {
                        return bowlOf(player) === 3 ? base + (WHITE_WORTH - 1) : base;
                    },
                    // 付能量：普通豆够付就照常规付（留着白豆）；不够付、而白豆在碗 III 且这次要付 3 点以上，就用白豆抵 3 点
                    powerSpend(base, { player, amount }) {
                        if (base !== null) return base;
                        if (amount < WHITE_WORTH || bowlOf(player) !== 3) return null;
                        const [b1, b2, b3] = player.power;
                        // 白豆 1 颗抵 amount 点，多出来的那几点不用另付豆：一共从碗 III 拿走 amount - 2 颗
                        const used = amount - (WHITE_WORTH - 1);
                        if (b3 < used) return null;
                        // 花掉的豆回碗 I（白豆回碗 I 以后就又是普通的一颗，等下次获得能量再往前走）
                        return withBowl({ ...player, power: [b1 + used, b2, b3 - used] }, 1);
                    },
                    // 牺牲能量：照常规牺牲，但白豆在碗 II 时优先挪到碗 III（移出游戏的那颗是普通豆，白豆不参与）
                    powerSacrifice(base, { player }) {
                        if (base === null) return null;
                        return bowlOf(player) === 2 ? withBowl(base, 3) : base;
                    },
                    // 获得能量：白豆优先往前走，走到碗 III 为止
                    powerGained(base, { player, amount }) {
                        const bowl = bowlOf(player);
                        if (bowl >= 3 || amount <= 0) return base;
                        return withBowl(base, /** @type {1 | 2 | 3} */ (Math.min(3, bowl + amount)));
                    },
                },
                actions: {
                    // 派系特殊行动：得 1 颗能量豆直接进碗 III，并再做一个主行动（每轮一次，占八边形）
                    clawRite: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            if (kit.special.used(state.players[seat])) return null;
                            return { label: "派系特殊行动：从池外拿 1 颗能量豆放进碗 III，并再做一个主行动", main: false };
                        },
                        apply(state, seat) {
                            const p = state.players[seat];
                            if (kit.special.used(p)) return { state, events: [] };
                            const [b1, b2, b3] = p.power;
                            // 池外拿 1 颗，放进碗 III（不是碗 I；不占供应堆的 12 颗，多了就是多一颗）
                            const power = [b1, b2, b3 + 1];
                            let next = /** @type {GameState} */ ({
                                ...state,
                                players: state.players.map((q) => (q.seat === seat ? { ...q, power } : q)),
                            });
                            next = kit.special.mark(next, seat, true);
                            // 再做一个主行动：把主行动放开（这一轮里八边形只会被记上一次，不会反复放开）
                            if (next.turn !== null) next = { ...next, turn: { ...next.turn, mainActionDone: false } };
                            /** @type {GameEvent[]} */
                            const events = [
                                /** @type {GameEvent} */
                                ({ type: "faction", seat, text: "利爪族：从池外拿 1 颗能量豆放进碗 III，并再做一个主行动" }),
                            ];
                            return { state: next, events };
                        },
                    },
                },
                // 开局摆放结束：白豆从供应堆外多拿 1 颗（13 颗里有一颗是白的），放在碗 I
                setupDone(state, seat) {
                    const p = state.players[seat];
                    if (p === undefined || kit.ext.get(p, WHITE) !== undefined) return state;
                    const [b1, b2, b3] = p.power;
                    const added = /** @type {GameState} */ ({
                        ...state,
                        players: state.players.map((q) => (q.seat === seat ? { ...q, power: [b1 + 1, b2, b3] } : q)),
                    });
                    return kit.ext.set(added, seat, WHITE, 1);
                },
            };
        },
    };
}
