// @ts-check
// 能力文件：变形怪（DIY）。
//  - 开局：1 经济学 1 法律学写在派系记录里；地形环上自己原生地形那一格放 1 座塔（只是标记，前端画在规划板的地形环上）
//  - 收入：每轮另外得到 2 能量 2 金币（和机械师一样，在发收入之前给）
//  - 派系特殊行动（橙色八边形：一大轮 1 次、占一次主行动、做完盖叉）：
//    付 3 能量改变自己的原生地形，新的原生地形不能是别的玩家已经在用的原生地形；
//    地形环上的塔跟着挪到新的原生地形那一格；以后的建造、改造都按新的原生地形算（引擎各处读的都是 player.homeTerrain）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Terrain} Terrain */

/** 改一次原生地形要付几点能量 */
const COST = 3;
/** 记在玩家 ext 里：自己现在的原生地形（前端照这个在地形环上画塔） */
const MARK = "shapeshifter";

/** 地形的中文名（照中文版配件） */
const TERRAIN_NAME = /** @type {Record<Terrain, string>} */ ({
    desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊", forest: "森林", mountain: "山脉", wasteland: "荒地",
});

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 能改成哪几种原生地形：除了自己现在这种，也不能是别的玩家已经在用的
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {Terrain[]} */
    const optionsOf = (state, seat) => {
        const mine = state.players[seat].homeTerrain;
        const others = state.players.filter((p) => p.seat !== seat).map((p) => p.homeTerrain);
        return kit.engine.TERRAIN_WHEEL.filter((t) => t !== mine && !others.includes(t));
    };

    return {
        key: "shapeshifter",
        label: "收入 2 能量 2 金币；八边形特殊行动一大轮 1 次、占主行动、做完盖叉：付 3 能量改变自己的原生地形（不能选别的玩家在用的），地形环上的塔跟着挪",
        from: "变形怪（DIY）",
        category: "action",
        legacy: true,
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "开局：1 经济学、1 法律学；地形环上自己原生地形那一格放 1 座塔（只是标记，不表示版图上的东西）。",
                    "收入：每轮另外得到 2 点能量、2 金币。",
                    `${kit.special.head(true)}：付 ${COST} 能量改变自己的原生地形。新的原生地形不能是别的玩家已经在用的原生地形。`,
                    "地形环上的塔跟着挪到新的原生地形那一格；以后的建造、改造都按新的原生地形算。",
                ],
                ...kit.special.common,
                // 派系板左下角橙色八边形（750 × 508 角色卡上量得）
                spot: { x: 0.125, y: 0.760, d: 0.196 },
                // 开局摆放结束：记上现在的原生地形（前端照这个在地形环上画塔）
                setupDone(state, seat) {
                    return kit.ext.set(state, seat, MARK, { terrain: state.players[seat].homeTerrain });
                },
                // 收入：2 点能量、2 金币（同时清掉派系特殊行动标记，兼容直接调 roundStart 的测试）
                roundStart(state, seat) {
                    const cleared = kit.special.used(state.players[seat]) ? kit.special.mark(state, seat, false) : state;
                    return kit.give(cleared, seat, { coins: 2, power: 2 }, `brick-${state.version}-shapeshifter-income`);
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
                    // 八边形（一大轮 1 次、占主行动、做完盖叉）：付 3 能量换一种原生地形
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
                                    ({ type: "faction", seat, text: `变形怪：付 ${COST} 能量，原生地形 ${TERRAIN_NAME[before]} → ${TERRAIN_NAME[terrain]}` }),
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
