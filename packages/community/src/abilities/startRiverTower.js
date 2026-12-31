// @ts-check
// 开局积木：开局摆放结束后，挑 1 格空河流格放 1 座河流塔（源自机械师 DIY）。
//  - 塔算 1 座建筑、2 点能量值（参与组城），相邻陆地视为彼此直接相邻且可作可达起点与陆桥锚点；不阻碍航行与停船
//  - 数据存在 ext.mechanicTower，与“沿河移塔”能力（riverTowerMove）和前端版图叠加层共用同一个键
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const TOWER_KEY = "mechanicTower";
const TOWER = "mechanicTower";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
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
     * @param {GameState} state
     * @param {Seat} seat
     */
    const towerHexOf = (state, seat) => allTowers(state).find((t) => t.seat === seat)?.hex;

    /**
     * @param {GameState} state
     * @param {HexId} hex
     */
    const towersOn = (state, hex) => allTowers(state).filter((t) => t.hex === hex).map((t) => t.seat);

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {import("@aoi/engine/aoi").MapGeometry} [geo]
     */
    function towerNeighbors(state, seat, geo) {
        const hex = towerHexOf(state, seat);
        if (hex === undefined) return [];
        const g = geo ?? engine.geometryOf(state);
        return engine.neighbors(g, hex).filter((n) => g.byId[n] !== undefined && g.byId[n].river !== true).sort();
    }

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {import("@aoi/engine/aoi").MapGeometry} geo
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
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    function setTowerHex(state, seat, hex) {
        let next = state;
        if (state.towers?.some((t) => t.seat === seat)) {
            const rest = state.towers.filter((t) => t.seat !== seat);
            next = { ...state, towers: rest.length > 0 ? rest : undefined };
        }
        return kit.ext.set(next, seat, TOWER_KEY, hex);
    }

    return {
        key: "startRiverTower",
        label: "开局摆放结束后，挑 1 格空河流格放 1 座河流塔（算 2 点能量并连通相邻陆地，不阻碍航行与停船）",
        from: "机械师（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: [
                    "开局摆放结束后，挑 1 格空河流格放 1 座河流塔（塔不占建筑位，也不阻碍航行和任何人的船只停留）。",
                    "河流塔算城市建设里的 1 格建筑、2 点能量值；与塔相邻的陆地格视为可达起点并彼此直接相邻，且可从这些陆地格架出陆桥。",
                ],
                modify: {
                    reachOrigins(base, { state, player }) {
                        const hex = towerHexOf(state, player.seat);
                        if (hex === undefined || base.includes(hex) || !engine.isRiverHex(state, hex)) return base;
                        return [...base, hex];
                    },
                    virtualBridges(base, { state, seat, geo }) {
                        return [...base, ...towerLinks(state, seat, geo)];
                    },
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
                decisions: {
                    [TOWER]: {
                        title: "挑一格河流格放河流塔",
                        choices(state, _seat, decision) {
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
                                    ({ type: "faction", seat, text: `把河流塔放在河流格 ${hex} 上` }),
                                    ...settled.events,
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
