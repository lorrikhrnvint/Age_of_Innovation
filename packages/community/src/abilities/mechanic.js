// @ts-check
// 能力文件：机械师（DIY）。
//  - 开局：1 经济学 1 工程学、1 工具写在派系记录里；开局变体 lateWorkshop（蛇形顺序里少放 1 座工坊，所有人放完以后放）；
//    开局摆放结束时挑一格河流格放 1 座塔（这一项在这里排一个专属决策）
//  - 技能：收入 2 金币 2 能量（每轮发收入之前给，和治安官的"山脉豆"一样用 roundStart）
//  - 特殊行动（派系板上的橙色八边形：一大轮限做 1 次、做完在八边形上盖叉，同时占掉这次主行动）：
//    把河流格上的塔沿河流移动至多 3 格（过不了船扩的运河），只能停在空置的河流格；移塔不算建造，别人不会因为移塔吸到能量；塔不阻碍航行和船只停留
//  - 塔算城市建设里的一格建筑、2 点能量值（引擎 city.ts 的 towerView 把它临时补进河流格）；
//    从"已经拿过城市奖励片"的城市把塔移走时，挑这个城市里的一个聚落移出城市，
//    移出来的部分以后可以参与新的城市奖励片（照水行族拆桥的写法）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 塔一次最多走几格 */
const STEPS = 3;
/** 开局放塔 / 移塔后的专属决策（名字只在这里写一次） */
const TOWER = "mechanicTower";
/** 移塔以后"挑一个聚落移出城市"的专属决策 */
const SETTLE = "mechanicSettle";
/** 引擎用 player.specialsUsed 记这一轮用过的特殊行动；来源写 "faction" 就是派系板上的八边形。每轮结束引擎会自动清空它 */
const SOURCE = "faction";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * 这一轮的特殊行动用过了没有（引擎每轮结束清空 specialsUsed）
     * @param {import("@aoi/engine/aoi").PlayerState} player
     */
    const isUsed = (player) => (player.specialsUsed ?? []).includes(SOURCE);
    /**
     * 记上：这一轮的特殊行动用过了
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {GameState}
     */
    const markUsed = (state, seat) => ({
        ...state,
        players: state.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p)),
    });

    /**
     * 把塔从原来的河流格挪到 to：城市那边照规则处理，然后照常整理这座城市
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} to
     * @returns {import("@aoi/engine/aoi").Applied}
     */
    function moveTower(state, seat, to) {
        const from = engine.towerHexOf(state, seat);
        if (from === undefined || from === to) return { state, events: [] };
        if (!engine.towerMoveSpots(state, seat, STEPS).includes(to)) return { state, events: [] };
        const towers = (state.towers ?? []).map((t) => (t.seat === seat ? { ...t, hex: to } : t));
        // 塔原来在那座城（自己的、编号记在 cities[].hexes 里）：先把它从城里拿出来
        const city = state.cities.find((c) => c.owner === seat && c.hexes.includes(from));
        let cities = state.cities;
        let hexes = state.hexes;
        /** @type {GameEvent[]} */
        const events = [
            /** @type {GameEvent} */
            ({ type: "faction", seat, text: `机械师：把河流塔从 ${from} 移到 ${to}` }),
        ];
        /** @type {{ id: string; seat: Seat; kind: "faction"; key: string; data: import("@aoi/engine/aoi").Json } | null} */
        let ask = null;
        if (city !== undefined) {
            const rest = city.hexes.filter((id) => id !== from);
            if (rest.length === 0) {
                cities = cities.filter((c) => c.id !== city.id);
            } else if (city.tile !== null) {
                // 已经拿过城市奖励片的城：塔一走，城里可能分成好几块，挑一个聚落移出城市
                const clusters = engine.splitLandGroups({ ...state, towers, hexes, cities }, seat, rest);
                if (clusters.length > 1) {
                    cities = cities.map((c) => (c.id === city.id ? { ...c, hexes: rest } : c));
                    ask = {
                        id: `mechanic-settle-${seat}-${state.version}`, seat, kind: "faction", key: SETTLE,
                        data: { cityId: city.id, clusters },
                    };
                } else {
                    // 只剩一块：这一块脱开原来那片城市奖励片，交给引擎重新过一遍组城判定（够条件就当场再选一片）
                    cities = cities.filter((c) => c.id !== city.id);
                    hexes = { ...hexes };
                    for (const id of rest) {
                        const h = hexes[id];
                        if (h === undefined || h.structure === null) continue;
                        // 一格两座的格子：两座的城市编号要一起清（引擎的检查项要求两座同属一座城）
                        hexes[id] = {
                            ...h,
                            structure: { ...h.structure, city: null },
                            ...(h.second === undefined ? {} : { second: { ...h.second, city: null } }),
                        };
                    }
                    events.push(
                        /** @type {GameEvent} */
                        ({ type: "faction", seat, text: `机械师：${rest.join("、")} 只剩一块，脱开原来那片城市奖励片，重新过一遍组城判定` }),
                    );
                }
            } else {
                cities = cities.map((c) => (c.id === city.id ? { ...c, hexes: rest } : c));
            }
        }
        const settled = engine.updateCities({ ...state, towers, hexes, cities }, seat);
        events.push(...settled.events);
        const next = ask === null ? settled.state : { ...settled.state, pending: [ask, ...settled.state.pending] };
        return { state: next, events };
    }

    return {
        key: "mechanic",
        label: "开局少放 1 座工坊、在河流格上放 1 座塔；收入 2 金币 2 能量；八边形特殊行动一大轮 1 次、占主行动、做完盖叉：塔沿河流移动至多 3 格（过不了运河）",
        from: "机械师（DIY）",
        category: "city",
        params: [],
        brick() {
            return {
                lines: [
                    "开局：蛇形顺序里少放 1 座工坊，所有人放完以后放这 1 座；再挑 1 格河流格放 1 座塔（塔只是标记，不占建筑位）",
                    "收入：每轮另外得到 2 金币、2 点能量",
                    `特殊行动（派系板上的橙色八边形，一大轮 1 次、占一次主行动、做完盖叉）：把河流格上的塔沿河流（不算运河）移动至多 ${STEPS} 格，只能停在空置的河流格`,
                    "移塔不算建造行动：别人不会因为移塔吸到能量；塔不阻碍航行、也不阻碍任何人的船只停留",
                    "塔算城市建设里的一格建筑、2 点能量值（所以塔也算组城要求的那 4 座之一）",
                    "从已经拿过城市奖励片的城市把塔移走时：剩下的分成 2 块以上，挑这个城市里的一个聚落移出城市（移出来的建筑以后可以参与新的城市奖励片）；只剩 1 块时，这一块脱开原来那片城市奖励片、重新过一遍组城判定，够条件就当场再选一片",
                ],
                // 开局摆放结束：挑一格河流格放塔（排一个专属决策，回应完才开始第 1 轮收入）
                setupDone(state, seat) {
                    if (engine.riverHexes(state).length === 0) return state;
                    return {
                        ...state,
                        pending: [
                            ...state.pending,
                            /** @type {import("@aoi/engine/aoi").Decision} */
                            ({ id: `mechanic-tower-${seat}-${state.version}`, seat, kind: "faction", key: TOWER }),
                        ],
                    };
                },
                // 收入：2 金币 2 能量（每轮发收入之前给）
                roundStart(state, seat) {
                    return kit.give(state, seat, { coins: 2, power: 2 }, `brick-${state.version}-mechanic-income`);
                },
                status(player) {
                    return [{ label: "派系特殊行动", value: isUsed(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                decisions: {
                    // 开局：挑一格河流格放塔
                    [TOWER]: {
                        title: "机械师：挑一格河流格放塔",
                        choices(state, seat, decision) {
                            if (decision.key !== TOWER) return [];
                            return engine.riverHexes(state).map((hex) => ({ value: { hex }, label: `${hex}：在这里放塔`, hex }));
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== TOWER) return { state, events: [] };
                            const hex = String((/** @type {{ hex?: unknown }} */ (value || {})).hex ?? "");
                            if (!engine.isRiverHex(state, hex)) return { state, events: [] };
                            if ((state.towers ?? []).some((t) => t.seat === seat)) return { state, events: [] };
                            const towers = [...(state.towers ?? []), { seat, hex }];
                            const settled = engine.updateCities({ ...state, towers }, seat);
                            return {
                                state: settled.state,
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `机械师：把塔放在河流格 ${hex} 上` }),
                                    ...settled.events,
                                ],
                            };
                        },
                    },
                    // 移塔以后：挑一个聚落移出城市（也可以不移除）
                    [SETTLE]: {
                        title: "机械师：挑一个聚落移出这座城市",
                        choices(state, seat, decision) {
                            if (decision.key !== SETTLE) return [];
                            const clusters = /** @type {HexId[][]} */ (
                                /** @type {{ clusters?: HexId[][] }} */ (decision.data || {}).clusters || []);
                            if (clusters.length < 2) return [];
                            return [
                                ...clusters.map((c, i) => ({ value: { cluster: i }, label: `${c.join("、")}：移出这座城市` })),
                                { value: { cluster: -1 }, label: "这次不移除" },
                            ];
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== SETTLE) return { state, events: [] };
                            const data = /** @type {{ cityId?: number; clusters?: HexId[][] }} */ (decision.data || {});
                            const clusters = data.clusters || [];
                            const pick = /** @type {{ cluster?: number }} */ (value || {}).cluster;
                            const gone = typeof pick === "number" ? clusters[pick] : undefined;
                            if (gone === undefined) return { state, events: [] };
                            const hexes = { ...state.hexes };
                            for (const hex of gone) {
                                const h = hexes[hex];
                                if (h === undefined) continue;
                                hexes[hex] = {
                                    ...h,
                                    structure: h.structure === null ? null : { ...h.structure, city: null },
                                    ...(h.second === undefined ? {} : { second: { ...h.second, city: null } }),
                                };
                            }
                            const cities = state.cities.map((c) => (c.id === data.cityId
                                ? { ...c, hexes: c.hexes.filter((id) => !gone.includes(id)) }
                                : c));
                            // 移出来的部分照常整理城市：够组城条件的话，当场就能参与新的城市奖励片
                            const settled = engine.updateCities({ ...state, hexes, cities }, seat);
                            return {
                                state: settled.state,
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `机械师：${gone.join("、")} 移出城市（${data.cityId} 号城）` }),
                                    ...settled.events,
                                ],
                            };
                        },
                    },
                },
                // 特殊行动（派系板上的橙色八边形：一大轮 1 次、占一次主行动、做完盖叉）：移动河流格上的塔至多 3 格（不做建造、不吸能、过不了运河）
                actions: {
                    mechanicTowerMove: {
                        list(state, seat) {
                            if (isUsed(state.players[seat])) return null;
                            const spots = engine.towerMoveSpots(state, seat, STEPS);
                            if (spots.length === 0) return null;
                            return {
                                label: `移动河流塔（一大轮 1 次，至多 ${STEPS} 格）`,
                                main: true,
                                options: spots.map((hex) => ({ args: { hex }, label: hex, hex })),
                            };
                        },
                        apply(state, seat, args) {
                            if (isUsed(state.players[seat])) return { state, events: [] };
                            const hex = String((/** @type {{ hex?: unknown }} */ (args || {})).hex ?? "");
                            const spots = engine.towerMoveSpots(state, seat, STEPS);
                            if (!spots.includes(hex)) return { state, events: [] };
                            return moveTower(markUsed(state, seat), seat, hex);
                        },
                    },
                },
            };
        },
    };
}
