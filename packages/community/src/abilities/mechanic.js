// @ts-check
// 能力文件：机械师（DIY）。
//  - 开局：1 经济学 1 工程学、1 工具写在派系记录里；开局变体 lateWorkshop（蛇形顺序里少放 1 座工坊，所有人放完以后放）；
//    开局摆放结束时挑一格河流格放 1 座塔（这一项在这里排一个专属决策）
//  - 技能：收入 2 金币 2 能量（每轮发收入之前给，和治安官的"山脉豆"一样用 roundStart）
//  - 特殊行动（派系板上的橙色八边形：一大轮限做 1 次、做完在八边形上盖叉，同时占掉这次主行动）：
//    把河流格上的塔沿河流移动至多 3 格（过不了船扩的运河），只能停在空置的河流格；移塔不算建造，别人不会因为移塔吸到能量；塔不阻碍航行和船只停留
//  - 塔算城市建设里的一格建筑、2 点能量值（通过 modify.virtualCityHexes 临时补进河流格）；
//    从"已经拿过城市奖励片"的城市把塔移走时，挑这个城市里的一个聚落移出城市，
//    移出来的部分以后可以参与新的城市奖励片（照水行族拆桥的写法）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家身上：河流塔所在格 */
const TOWER_KEY = "mechanicTower";
/** 塔一次最多走几格 */
const STEPS = 3;
/** 开局放塔 / 移塔后的专属决策（名字只在这里写一次） */
const TOWER = "mechanicTower";
/** 移塔以后"挑一个聚落移出城市"的专属决策 */
const SETTLE = "mechanicSettle";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * 场上所有河流塔（先读各玩家 ext.mechanicTower，兼容旧存档 state.towers）
     * @param {GameState} state
     * @returns {{ seat: Seat; hex: HexId }[]}
     */
    function allTowers(state) {
        /** @type {{ seat: Seat; hex: HexId }[]} */
        const out = [];
        /** @type {Set<Seat>} */
        const seats = new Set();
        for (const p of state.players) {
            const raw = kit.ext.get(p, TOWER_KEY);
            if (typeof raw === "string" && raw.length > 0) {
                seats.add(p.seat);
                out.push({ seat: p.seat, hex: raw });
            }
        }
        for (const t of state.towers ?? []) {
            if (seats.has(t.seat)) continue;
            seats.add(t.seat);
            out.push({ seat: t.seat, hex: t.hex });
        }
        return out;
    }

    /**
     * 某位玩家的河流塔落在哪一格
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId | undefined}
     */
    function towerHexOf(state, seat) {
        return allTowers(state).find((t) => t.seat === seat)?.hex;
    }

    /**
     * 某一河流格上放着哪几位玩家的塔
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {Seat[]}
     */
    function towersOn(state, hex) {
        return allTowers(state).filter((t) => t.hex === hex).map((t) => t.seat);
    }

    /**
     * 和塔相邻的陆地地形格（与河流格里的塔相邻的地形也视为与机械师直接相邻）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {import("@aoi/engine/aoi").MapGeometry} [geo]
     * @returns {HexId[]}
     */
    function towerNeighbors(state, seat, geo) {
        const hex = towerHexOf(state, seat);
        if (hex === undefined) return [];
        const g = geo ?? engine.geometryOf(state);
        return engine.neighbors(g, hex).filter((n) => g.byId[n] !== undefined && g.byId[n].river !== true).sort();
    }

    /**
     * 塔连出来的虚拟桥：塔旁边那几格陆地彼此视为直接相邻（不算座数、不算能量值，只用来问相邻）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {import("@aoi/engine/aoi").MapGeometry} geo
     * @returns {import("@aoi/engine/aoi").Bridge[]}
     */
    function towerLinks(state, seat, geo) {
        const land = towerNeighbors(state, seat, geo);
        /** @type {import("@aoi/engine/aoi").Bridge[]} */
        const out = [];
        for (let i = 0; i < land.length; i += 1) {
            for (let j = i + 1; j < land.length; j += 1) out.push({ owner: seat, a: land[i], b: land[j], virtual: true });
        }
        return out;
    }

    /**
     * 某格河流沿河流直接相邻的河流格（不过运河）
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {HexId[]}
     */
    function riverNeighbors(state, hex) {
        const geo = engine.geometryOf(state);
        return engine.neighbors(geo, hex).filter((n) => geo.byId[n]?.river === true);
    }

    /**
     * 把塔沿河流最多走 maxSteps 格能停的空置河流格
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} maxSteps
     * @returns {HexId[]}
     */
    function towerMoveSpots(state, seat, maxSteps) {
        const from = towerHexOf(state, seat);
        if (from === undefined) return [];
        const occupied = new Set(allTowers(state).map((t) => t.hex));
        /** @type {Map<HexId, number>} */
        const dist = new Map([[from, 0]]);
        const queue = [from];
        for (let i = 0; i < queue.length; i += 1) {
            const cur = queue[i];
            const d = dist.get(cur) ?? 0;
            if (d >= maxSteps) continue;
            for (const next of riverNeighbors(state, cur)) {
                if (dist.has(next)) continue;
                dist.set(next, d + 1);
                queue.push(next);
            }
        }
        return [...dist.keys()].filter((hex) => hex !== from && !occupied.has(hex)).sort();
    }

    /**
     * 把 seat 的河流塔写到 ext.mechanicTower（顺手清掉旧存档里该座位的 state.towers）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {GameState}
     */
    function setTowerHex(state, seat, hex) {
        let next = state;
        if (state.towers?.some((t) => t.seat === seat)) {
            const rest = state.towers.filter((t) => t.seat !== seat);
            next = { ...state, towers: rest.length > 0 ? rest : undefined };
        }
        return kit.ext.set(next, seat, TOWER_KEY, hex);
    }

    /**
     * 把塔从原来的河流格挪到 to：城市那边照规则处理，然后照常整理这座城市
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} to
     * @returns {import("@aoi/engine/aoi").Applied}
     */
    function moveTower(state, seat, to) {
        const from = towerHexOf(state, seat);
        if (from === undefined || from === to) return { state, events: [] };
        if (!towerMoveSpots(state, seat, STEPS).includes(to)) return { state, events: [] };
        // 塔原来在那座城（自己的、编号记在 cities[].hexes 里）：先把它从城里拿出来
        const city = state.cities.find((c) => c.owner === seat && c.hexes.includes(from));
        /** @type {GameState} */
        let next = setTowerHex(state, seat, to);
        /** @type {GameEvent[]} */
        const events = [
            /** @type {GameEvent} */
            ({ type: "faction", seat, text: `机械师：把河流塔从 ${from} 移到 ${to}` }),
        ];
        if (city !== undefined) {
            const rest = city.hexes.filter((id) => id !== from);
            const detached = kit.city.detach(next, seat, city, rest, {
                decisionKey: SETTLE, decisionId: `mechanic-settle-${seat}-${state.version}`, prefix: "机械师：",
            });
            next = detached.state;
            events.push(...detached.events);
            if (detached.ask !== null) {
                return { state: { ...next, pending: [detached.ask, ...next.pending] }, events };
            }
        }
        const settled = engine.updateCities(next, seat);
        events.push(...settled.events);
        return { state: settled.state, events };
    }

    return {
        key: "mechanic",
        label: "开局少放 1 座工坊、在河流格上放 1 座塔；收入 2 金币 2 能量；八边形特殊行动一大轮 1 次、占主行动、做完盖叉：塔沿河流移动至多 3 格（过不了运河）",
        from: "机械师（DIY）",
        category: "city",
        legacy: true,
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "开局：蛇形顺序里少放 1 座工坊，所有人放完以后放这 1 座；再挑 1 格河流格放 1 座塔（塔只是标记，不占建筑位）",
                    "收入：每轮另外得到 2 金币、2 点能量",
                    `特殊行动（派系板上的橙色八边形，一大轮 1 次、占一次主行动、做完盖叉）：把河流格上的塔沿河流（不算运河）移动至多 ${STEPS} 格，只能停在空置的河流格`,
                    "移塔不算建造行动：别人不会因为移塔吸到能量；塔不阻碍航行、也不阻碍任何人的船只停留",
                    "塔算城市建设里的一格建筑、2 点能量值（所以塔也算组城要求的那 4 座之一）",
                    "从已经拿过城市奖励片的城市把塔移走时：剩下的还是连在一起的一簇就无事发生，这座城照旧留着那块城市奖励片；剩下的分成 2 簇以上时，挑一簇算在这座城的范围里，其余的聚落脱开城市、以后可以自己重新建城",
                ],
                ...kit.special.common,
                // 派系板左下角橙色八边形（750 × 508 角色卡上量得）
                spot: { x: 0.128, y: 0.776, d: 0.194 },
                // 河流塔作为虚拟城市格（2 点能量值）接入引擎通用城市判定
                modify: {
                    // 塔所在那一格也算可达范围的起点（塔旁边的地形格都够得着）
                    reachOrigins(base, { state, player }) {
                        const hex = towerHexOf(state, player.seat);
                        if (hex === undefined || base.includes(hex) || !engine.isRiverHex(state, hex)) return base;
                        return [...base, hex];
                    },
                    // 与塔相邻的地形格彼此视为直接相邻（虚拟桥：不算座数、不算能量值）
                    virtualBridges(base, { state, seat, geo }) {
                        return [...base, ...towerLinks(state, seat, geo)];
                    },
                    // 陆桥（船扩 / 拆城扩的 4 能量建桥）可以从塔旁边那几格陆地架出去；付工具建的桥不算
                    bridgeAnchors(base, { state, player, geo, overLand, tool }) {
                        if (tool === true || overLand !== true) return base;
                        const out = towerNeighbors(state, player.seat, geo).filter((hex) => !base.includes(hex));
                        return out.length === 0 ? base : [...base, ...out];
                    },
                    virtualCityHexes(base, { state, seat, cities }) {
                        const hex = towerHexOf(state, seat);
                        if (hex === undefined || base[hex] !== undefined || !engine.isRiverHex(state, hex)) return base;
                        const city = cities.find((c) => c.owner === seat && c.hexes.includes(hex));
                        return {
                            ...base,
                            [hex]: {
                                terrain: state.players[seat].homeTerrain,
                                structure: {
                                    owner: seat,
                                    type: "tower",
                                    neutral: false,
                                    annex: false,
                                    city: city === undefined ? null : city.id,
                                },
                            },
                        };
                    },
                },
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
                // 收入：2 金币 2 能量（每轮发收入之前给；同时清掉派系特殊行动标记，兼容直接调 roundStart 的测试）
                roundStart(state, seat) {
                    const cleared = kit.special.used(state.players[seat]) ? kit.special.mark(state, seat, false) : state;
                    return kit.give(cleared, seat, { coins: 2, power: 2 }, `brick-${state.version}-${seat}-mechanic-income`);
                },
                decisions: {
                    // 开局：挑一格河流格放塔
                    [TOWER]: {
                        title: "机械师：挑一格河流格放塔",
                        choices(state, seat, decision) {
                            if (decision.key !== TOWER) return [];
                            const free = engine.riverHexes(state).filter((hex) => towersOn(state, hex).length === 0);
                            const list = free.length > 0 ? free : engine.riverHexes(state);
                            return list.map((hex) => ({ value: { hex }, label: `${hex}：在这里放塔`, hex }));
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== TOWER) return { state, events: [] };
                            const hex = String((/** @type {{ hex?: unknown }} */ (value || {})).hex ?? "");
                            if (!engine.isRiverHex(state, hex)) return { state, events: [] };
                            if (towerHexOf(state, seat) !== undefined) return { state, events: [] };
                            if (towersOn(state, hex).length > 0 && engine.riverHexes(state).some((h) => towersOn(state, h).length === 0)) {
                                return { state, events: [] };
                            }
                            const settled = engine.updateCities(setTowerHex(state, seat, hex), seat);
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
                    // 移塔以后：挑一簇算在这座城的范围里（其余的脱开城市，可以重新建城）
                    [SETTLE]: kit.city.settleDecision(SETTLE, "机械师："),
                },
                // 特殊行动（派系板上的橙色八边形：一大轮 1 次、占一次主行动、做完盖叉）：移动河流格上的塔至多 3 格（不做建造、不吸能、过不了运河）
                actions: {
                    mechanicTowerMove: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const spots = towerMoveSpots(state, seat, STEPS);
                            if (spots.length === 0) return null;
                            return {
                                label: `移动河流塔（一大轮 1 次，至多 ${STEPS} 格）`,
                                main: true,
                                options: spots.map((hex) => ({ args: { hex }, label: hex, hex })),
                            };
                        },
                        apply(state, seat, args) {
                            if (kit.special.used(state.players[seat])) return { state, events: [] };
                            const hex = String((/** @type {{ hex?: unknown }} */ (args || {})).hex ?? "");
                            const spots = towerMoveSpots(state, seat, STEPS);
                            if (!spots.includes(hex)) return { state, events: [] };
                            return moveTower(kit.special.mark(state, seat, true), seat, hex);
                        },
                    },
                },
            };
        },
    };
}
