// @ts-check
// 原子能力：派系特殊行动（八边形每轮一次，占主行动）：把河流塔沿河流移动至多 3 格（过不了运河；源自机械师 DIY）。
// 配合开局积木 startRiverTower 使用（共用 ext.mechanicTower）；从已拿片城市移走塔导致城市分裂时，选一簇保留在城内。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const TOWER_KEY = "mechanicTower";
const STEPS = 3;
const SETTLE = "mechanicSettle";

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
    function riverNeighbors(state, hex) {
        const geo = engine.geometryOf(state);
        return engine.neighbors(geo, hex).filter((n) => geo.byId[n]?.river === true);
    }

    /**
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

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} to
     * @returns {import("@aoi/engine/aoi").Applied}
     */
    function moveTower(state, seat, to) {
        const from = towerHexOf(state, seat);
        if (from === undefined || from === to) return { state, events: [] };
        if (!towerMoveSpots(state, seat, STEPS).includes(to)) return { state, events: [] };
        const city = state.cities.find((c) => c.owner === seat && c.hexes.includes(from));
        let next = setTowerHex(state, seat, to);
        /** @type {GameEvent[]} */
        const events = [{ type: "faction", seat, text: `把河流塔从 ${from} 移到 ${to}` }];
        if (city !== undefined) {
            const rest = city.hexes.filter((id) => id !== from);
            const detached = kit.city.detach(next, seat, city, rest, {
                decisionKey: SETTLE, decisionId: `mechanic-settle-${seat}-${state.version}`, prefix: "河流塔：",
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
        key: "riverTowerMove",
        label: "派系特殊行动（八边形每轮一次，占主行动）：把河流塔沿河流移动至多 3 格（过不了运河）",
        from: "机械师（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    `${kit.special.head(true)}：把河流格上的塔沿河流（不算运河）移动至多 ${STEPS} 格，只能停在空置的河流格；移塔不算建造，别人不吸能。`,
                    "从已拿过城市奖励片的城市移走塔导致剩余建筑分成多簇时，挑一簇留在原城内，其余脱开城市可重新组城。",
                ],
                ...kit.special.common,
                spot: { x: 0.128, y: 0.776, d: 0.194 },
                decisions: {
                    [SETTLE]: kit.city.settleDecision(SETTLE, "河流塔："),
                },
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
