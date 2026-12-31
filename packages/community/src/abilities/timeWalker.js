// @ts-check
// 能力文件：时空行者（DIY）。
//  - 开局：2 经济学写在派系记录里
//  - 派系特殊行动（橙色八边形：一大轮 1 次、占一次主行动、做完盖叉）：
//    把自己版图上的一座建筑搬到任意一格空置的原生地形格（不限可达、不花工具金币，建筑原样搬过去）。
//    搬建筑不算建造行动：别的玩家不会吸到能量，也不留下建造记录。
//  - 城市：从"已经拿过城市奖励片"的城市搬走一座建筑以后——
//    · 剩下的分成 2 块以上：可以挑其中一块移出城市（移除的部分以后可以参与新的城市奖励片）
//    · 只剩 1 块：这一块脱开原来那片城市奖励片，交给引擎重新过一遍组城判定，够条件就当场再排一次选片
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/** 八边形在引擎 specialsUsed 里记的来源：写 "faction" 引擎的界面才认这个叉 */
const SOURCE = "faction";
/** 说搬哪一座的专属行动 */
const PICK = "timeWalkerPick";
/** 挑搬到哪一格的专属决策 */
const TARGET = "timeWalkerTarget";
/** 一块城里分成好几块时，挑一块移出城市的专属决策 */
const SPLIT = "timeWalkerSplit";

/** 建筑的中文名（八边形的说明里用） */
const STRUCTURE_NAME = /** @type {Record<string, string>} */ ({
    workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿",
});

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 这一轮的八边形用过了没有（引擎每轮结束会清空 specialsUsed）
     * @param {PlayerState} p */
    const isUsed = (p) => (p.specialsUsed ?? []).includes(SOURCE);

    /** 能搬的：自己版图上的建筑（塔楼不算建筑、一格两座的格子上分不清搬哪座，都不列）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]} */
    const movable = (state, seat) => Object.keys(state.hexes).sort().filter((id) => {
        const h = state.hexes[id];
        if (h.structure === null || h.structure.owner !== seat || h.structure.neutral === true) return false;
        if (h.structure.type === "tower") return false;
        return h.second === undefined;
    });

    /** 能搬到哪：空置的、自己原生地形的格子（不管离得多远）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} from
     * @returns {HexId[]} */
    const spotsOf = (state, seat, from) => Object.keys(state.hexes).sort().filter((id) => id !== from
        && state.hexes[id].structure === null && state.hexes[id].terrain === state.players[seat].homeTerrain);

    /** 把一格上的城市标记清掉（建筑留着）
     * @param {GameState} state
     * @param {HexId[]} ids
     */
    const unmark = (state, ids) => {
        const hexes = { ...state.hexes };
        for (const id of ids) {
            const h = hexes[id];
            if (h === undefined || h.structure === null) continue;
            hexes[id] = { ...h, structure: { ...h.structure, city: null } };
        }
        return hexes;
    };

    return {
        key: "timeWalker",
        label: "八边形特殊行动一大轮 1 次、占主行动、做完盖叉：把自己的一座建筑搬到任意一格空置的原生地形上（不算建造、别人不吸能量）",
        from: "时空行者（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "开局：2 经济学。",
                    `${kit.special.head(true)}：把自己版图上的一座建筑搬到任意一格空置的原生地形格上。不限可达范围、不花工具金币，建筑原样搬过去。`,
                    "搬建筑不算建造行动：别的玩家不会因此吸到能量，也不留下建造记录。",
                    "从已经拿过城市奖励片的城市搬走一座建筑以后：剩下的分成 2 块以上时，可以挑其中一块移出城市（移除的部分以后可以参与新的城市奖励片）；只剩 1 块时，这一块脱开原来那片城市奖励片、重新过一遍组城判定，够条件就当场再选一片。",
                ],
                status(player) {
                    return [{ label: "派系特殊行动", value: isUsed(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                actions: {
                    // 八边形（一大轮 1 次、占主行动、做完盖叉）：搬自己的一座建筑到一格原生地形上
                    timeWalkerMove: {
                        list(state, seat) {
                            if (isUsed(state.players[seat])) return null;
                            const froms = movable(state, seat).filter((from) => spotsOf(state, seat, from).length > 0);
                            if (froms.length === 0) return null;
                            return {
                                label: "搬自己的一座建筑到一格原生地形上（一大轮 1 次）",
                                main: true,
                                options: froms.map((hex) => ({ args: { from: hex }, label: `${hex} 上的${STRUCTURE_NAME[state.hexes[hex].structure?.type ?? ""] ?? "建筑"}`, hex })),
                            };
                        },
                        apply(state, seat, args) {
                            if (isUsed(state.players[seat])) return { state, events: [] };
                            const from = String((/** @type {{ from?: unknown }} */ (args || {})).from ?? "");
                            if (!movable(state, seat).includes(from)) return { state, events: [] };
                            if (spotsOf(state, seat, from).length === 0) return { state, events: [] };
                            /** @type {import("@aoi/engine/aoi").Decision} */
                            const ask = {
                                id: `timewalker-target-${seat}-${state.version}`, seat, kind: "faction", key: TARGET,
                                data: { from },
                            };
                            return { state: { ...state, pending: [ask, ...state.pending] }, events: [] };
                        },
                    },
                },
                decisions: {
                    // 搬哪座说好了：挑搬到哪一格
                    [TARGET]: {
                        title: "时空行者：挑一格空置的原生地形，把建筑搬过去",
                        choices(state, seat, decision) {
                            if (decision.key !== TARGET) return [];
                            const from = String((/** @type {{ from?: unknown }} */ (decision.data || {})).from ?? "");
                            return spotsOf(state, seat, from).map((hex) => ({ value: { to: hex }, label: `${hex}：搬到这里`, hex }));
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== TARGET) return { state, events: [] };
                            const from = String((/** @type {{ from?: unknown }} */ (decision.data || {})).from ?? "");
                            const to = String((/** @type {{ to?: unknown }} */ (value || {})).to ?? "");
                            if (!movable(state, seat).includes(from)) return { state, events: [] };
                            if (!spotsOf(state, seat, from).includes(to)) return { state, events: [] };
                            return moveBuilding(state, seat, from, to);
                        },
                    },
                    // 从拿过片的城里搬走以后，剩下的分成好几块：挑一块移出城市（也可以不移除）
                    [SPLIT]: {
                        title: "时空行者：挑一块移出这座城（移除的部分以后可以参与新的城市奖励片）",
                        choices(state, seat, decision) {
                            if (decision.key !== SPLIT) return [];
                            const clusters = /** @type {HexId[][]} */ (/** @type {{ clusters?: HexId[][] }} */ (decision.data || {}).clusters || []);
                            if (clusters.length < 2) return [];
                            return [
                                ...clusters.map((c, i) => ({ value: { cluster: i }, label: `${c.join("、")}：移出这座城` })),
                                { value: { cluster: -1 }, label: "这次不移除" },
                            ];
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== SPLIT) return { state, events: [] };
                            const data = /** @type {{ cityId?: number; clusters?: HexId[][] }} */ (decision.data || {});
                            const clusters = data.clusters || [];
                            const pick = /** @type {{ cluster?: number }} */ (value || {}).cluster;
                            const gone = typeof pick === "number" ? clusters[pick] : undefined;
                            if (gone === undefined) return { state, events: [] };
                            const hexes = unmark(state, gone);
                            const cities = state.cities.map((c) => (c.id === data.cityId ? { ...c, hexes: c.hexes.filter((id) => !gone.includes(id)) } : c));
                            // 移出来的部分照常整理城市：够组城条件的话，当场就能拿新的城市奖励片
                            const settled = kit.engine.updateCities({ ...state, hexes, cities }, seat);
                            return {
                                state: settled.state,
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `时空行者：${gone.join("、")} 移出城市（${data.cityId} 号城）` }),
                                    ...settled.events,
                                ],
                            };
                        },
                    },
                },
            };
        },
    };

    /**
     * 把 from 上的建筑搬到 to：清掉起点、在终点摆上同一座建筑，再照规则整理城市
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} from
     * @param {HexId} to
     * @returns {import("@aoi/engine/aoi").Applied}
     */
    function moveBuilding(state, seat, from, to) {
        const origin = state.hexes[from];
        const building = /** @type {Structure} */ (origin.structure);
        const hexes = { ...state.hexes, [from]: { ...origin, structure: null } };
        hexes[to] = { ...hexes[to], structure: { ...building, city: null } };
        let cities = state.cities;
        /** @type {{ id: string; seat: Seat; kind: "faction"; key: string; data: import("@aoi/engine/aoi").Json } | null} */
        let ask = null;
        const city = typeof building.city === "number" ? cities.find((c) => c.id === building.city) : undefined;
        if (city !== undefined) {
            const rest = city.hexes.filter((id) => id !== from);
            if (rest.length === 0) {
                cities = cities.filter((c) => c.id !== city.id);
            } else if (city.tile !== null) {
                // 拿过片的城：搬走这一座以后看看剩下的分成了几块（按搬完以后的局面算）
                const clusters = kit.engine.splitLandGroups({ ...state, hexes, cities }, seat, rest);
                if (clusters.length > 1) {
                    cities = cities.map((c) => (c.id === city.id ? { ...c, hexes: rest } : c));
                    ask = { id: `timewalker-split-${seat}-${state.version}`, seat, kind: "faction", key: SPLIT, data: { cityId: city.id, clusters } };
                } else {
                    // 只剩一块：这块脱开原来那片城市奖励片，交给引擎重新过一遍组城判定
                    cities = cities.filter((c) => c.id !== city.id);
                    const unmarked = unmark({ ...state, hexes }, rest);
                    const settled = kit.engine.updateCities({ ...state, hexes: unmarked, cities }, seat);
                    const players = settled.state.players.map((p) => (p.seat === seat
                        ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p));
                    return {
                        state: { ...settled.state, players },
                        events: [
                            /** @type {GameEvent} */
                            ({ type: "faction", seat, text: `时空行者：${STRUCTURE_NAME[building.type] ?? building.type} 从 ${from} 搬到 ${to}（不算建造，别人不吸能量）` }),
                            /** @type {GameEvent} */
                            ({ type: "faction", seat, text: `时空行者：${rest.join("、")} 只剩一块，脱开原来那片城市奖励片，重新过一遍组城判定` }),
                            ...settled.events,
                        ],
                    };
                }
            } else {
                cities = cities.map((c) => (c.id === city.id ? { ...c, hexes: rest } : c));
            }
        }
        const settled = kit.engine.updateCities({ ...state, hexes, cities }, seat);
        const players = settled.state.players.map((p) => (p.seat === seat
            ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p));
        const next = { ...settled.state, players, pending: ask === null ? settled.state.pending : [ask, ...settled.state.pending] };
        return {
            state: next,
            events: [
                /** @type {GameEvent} */
                ({ type: "faction", seat, text: `时空行者：${STRUCTURE_NAME[building.type] ?? building.type} 从 ${from} 搬到 ${to}（不算建造，别人不吸能量）` }),
                ...settled.events,
            ],
        };
    }
}
