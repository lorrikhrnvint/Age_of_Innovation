// @ts-check
// 原子能力：派系特殊行动（八边形每轮一次，占主行动）：花 1 或 2 本书放能量豆到相邻河流格，连接两岸陆地与城市区域（源自武僧 DIY）。
// 数据存在 ext.monkBeans，与前端地图叠层共用同一键。
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const BEANS_KEY = "monkBeans";
const BEAN_NEXT = "monkBeanNext";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {{ hex: HexId; book?: Discipline }[]}
     */
    const monkBeansOf = (state, seat) => {
        const geo = engine.geometryOf(state);
        /** @type {{ hex: HexId; book?: Discipline }[]} */
        const out = [];
        const seen = new Set();
        const stored = kit.ext.get(state.players[seat], BEANS_KEY);
        if (Array.isArray(stored)) {
            for (const entry of stored) {
                if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
                const e = /** @type {Record<string, unknown>} */ (entry);
                if (typeof e.hex !== "string" || geo.byId[e.hex]?.river !== true || seen.has(e.hex)) continue;
                seen.add(e.hex);
                const book = typeof e.book === "string" ? /** @type {Discipline} */ (e.book) : undefined;
                out.push({ hex: e.hex, ...(book === undefined ? {} : { book }) });
            }
        }
        for (const b of state.beans ?? []) {
            if (b.seat !== seat || geo.byId[b.hex]?.river !== true || seen.has(b.hex)) continue;
            seen.add(b.hex);
            out.push({ hex: b.hex, ...(b.book === undefined ? {} : { book: b.book }) });
        }
        return out;
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {import("@aoi/engine/aoi").MapGeometry} geo
     * @returns {import("@aoi/engine/aoi").Bridge[]}
     */
    const monkBeanLinks = (state, seat, geo) => {
        const riverSet = new Set(monkBeansOf(state, seat).map((b) => b.hex));
        if (riverSet.size === 0) return [];
        const seen = new Set();
        /** @type {import("@aoi/engine/aoi").Bridge[]} */
        const out = [];
        const pairSeen = new Set();
        for (const start of riverSet) {
            if (seen.has(start)) continue;
            const queue = [start];
            seen.add(start);
            /** @type {Set<HexId>} */
            const lands = new Set();
            for (let i = 0; i < queue.length; i += 1) {
                const cur = queue[i];
                for (const near of engine.neighbors(geo, cur)) {
                    if (geo.byId[near]?.river === true) {
                        if (riverSet.has(near) && !seen.has(near)) {
                            seen.add(near);
                            queue.push(near);
                        }
                    } else if (state.hexes[near] !== undefined) {
                        lands.add(near);
                    }
                }
            }
            const list = [...lands].sort();
            for (let i = 0; i < list.length; i += 1) {
                for (let j = i + 1; j < list.length; j += 1) {
                    const key = `${list[i]}-${list[j]}`;
                    if (pairSeen.has(key)) continue;
                    pairSeen.add(key);
                    out.push({ owner: seat, a: list[i], b: list[j], virtual: true });
                }
            }
        }
        return out;
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    const canPlaceBean = (state, seat, hex) => {
        const geo = engine.geometryOf(state);
        if (geo.byId[hex] === undefined || geo.byId[hex].river !== true) return false;
        const ownRivers = new Set(monkBeansOf(state, seat).map((b) => b.hex));
        if (ownRivers.has(hex)) return false;
        for (const near of engine.neighbors(geo, hex)) {
            if (ownRivers.has(near)) return true;
            if (state.hexes[near] === undefined) continue;
            if (state.hexes[near].structure?.owner === seat) return true;
        }
        return false;
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     */
    const beanSpots = (state, seat) => engine.geometryOf(state).hexes
        .filter((h) => h.river)
        .map((h) => h.id)
        .sort()
        .filter((hex) => canPlaceBean(state, seat, hex));

    /** @param {PlayerState} player */
    const booksOf = (player) => engine.DISCIPLINES
        .map((color) => ({ color, count: player.books[color] ?? 0 }))
        .filter((b) => b.count > 0);

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} n
     */
    const payBooks = (state, seat, n) => {
        /** @type {Partial<Record<Discipline, number>>} */
        const books = {};
        /** @type {Discipline[]} */
        const colors = [];
        let left = n;
        for (const b of booksOf(state.players[seat])) {
            if (left <= 0) break;
            const take = Math.min(left, b.count);
            books[b.color] = take;
            for (let i = 0; i < take; i += 1) colors.push(b.color);
            left -= take;
        }
        if (left > 0) return null;
        const applied = kit.pay(state, seat, { books });
        return applied === null ? null : { applied, colors };
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     */
    const mergeOwnCities = (state, seat) => {
        const own = state.cities.filter((c) => c.owner === seat);
        if (own.length < 2) return state;
        const geo = engine.geometryOf(state);
        const links = monkBeanLinks(state, seat, geo);
        if (links.length === 0) return state;
        const owner = new Map();
        for (const c of own) for (const hex of c.hexes) owner.set(hex, c.id);
        /** @type {Map<number, number>} */
        const parent = new Map(own.map((c) => [c.id, c.id]));
        /** @param {number} x @returns {number} */
        const find = (x) => {
            const up = parent.get(x);
            return up === undefined || up === x ? x : find(up);
        };
        for (const link of links) {
            const a = owner.get(link.a);
            const b = owner.get(link.b);
            if (a === undefined || b === undefined || a === b) continue;
            const ra = find(a);
            const rb = find(b);
            if (ra === rb) continue;
            parent.set(Math.max(ra, rb), Math.min(ra, rb));
        }
        let hexes = state.hexes;
        let cities = state.cities;
        let joined = false;
        for (const c of own) {
            const keep = find(c.id);
            if (keep === c.id) continue;
            joined = true;
            for (const hex of c.hexes) {
                const h = hexes[hex];
                if (h === undefined || h.structure === null) continue;
                hexes = {
                    ...hexes,
                    [hex]: {
                        ...h,
                        structure: { ...h.structure, city: keep },
                        ...(h.second === undefined || h.second.outpost === true ? {} : { second: { ...h.second, city: keep } }),
                    },
                };
            }
            cities = cities.filter((x) => x.id !== c.id)
                .map((x) => (x.id === keep ? { ...x, hexes: [...x.hexes, ...c.hexes].sort() } : x));
        }
        return joined ? { ...state, hexes, cities } : state;
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {Discipline | undefined} book
     */
    const putBean = (state, seat, hex, book) => {
        const list = [...monkBeansOf(state, seat), { hex, ...(book === undefined ? {} : { book }) }];
        const withBean = kit.ext.set(state, seat, BEANS_KEY, list);
        /** @type {GameEvent[]} */
        const events = [{ type: "faction", seat, text: `在河流格 ${hex} 上放 1 颗能量豆` }];
        const merged = engine.updateCities(withBean, seat);
        const joined = mergeOwnCities(merged.state, seat);
        if (joined !== merged.state) events.push({ type: "faction", seat, text: "能量豆把两片建筑连起来，并成一片城市区域" });
        return { state: joined, events: [...events, ...merged.events] };
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    const spotsAfterFirst = (state, seat, hex) => {
        const list = [...monkBeansOf(state, seat), { hex }];
        return beanSpots(kit.ext.set(state, seat, BEANS_KEY, list), seat);
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Discipline | undefined} book
     */
    const queueSecondBean = (state, seat, book) => {
        const spots = beanSpots(state, seat);
        if (spots.length === 0) return state;
        /** @type {import("@aoi/engine/aoi").FactionDecision} */
        const ask = {
            id: `brick-${state.version}-${BEAN_NEXT}`, seat, kind: "faction", key: BEAN_NEXT,
            ...(book === undefined ? {} : { data: { book } }),
        };
        return { ...state, pending: [ask, ...state.pending] };
    };

    return {
        key: "riverBeans",
        label: "派系特殊行动（八边形每轮一次，占主行动）：花 1~2 本书在相邻河流格放能量豆，连起两岸陆地与城市区域",
        from: "武僧（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    `${kit.special.head(true)}：花 1 本或 2 本书，把等量能量豆放在与自己建筑或已有能量豆相邻的河流格上。`,
                    "有豆的河流格使四周陆地对自己视为直接相邻，豆连起来的区域算 1 片城市区域；豆不算建筑、不算能量值。",
                ],
                ...kit.special.common,
                spot: { x: 0.126, y: 0.829, d: 0.195 },
                modify: {
                    virtualBridges(base, { state, seat, geo }) {
                        const links = monkBeanLinks(state, seat, geo);
                        return links.length === 0 ? base : [...base, ...links];
                    },
                },
                actions: {
                    monkBean: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const spots = beanSpots(state, seat);
                            if (spots.length === 0) return null;
                            const total = booksOf(state.players[seat]).reduce((n, b) => n + b.count, 0);
                            if (total < 1) return null;
                            /** @type {import("@aoi/engine/aoi").FactionActionOption[]} */
                            const options = [];
                            for (const hex of spots) {
                                options.push({ args: { hex, count: 1 }, label: `${hex}：花 1 本书，放 1 颗能量豆`, hex });
                                if (total >= 2 && spotsAfterFirst(state, seat, hex).length > 0) {
                                    options.push({ args: { hex, count: 2 }, label: `${hex}：花 2 本书，放 2 颗能量豆`, hex });
                                }
                            }
                            return { label: "花书放能量豆", main: true, options };
                        },
                        apply(state, seat, args) {
                            const asked = /** @type {{ hex?: string; count?: number }} */ (args || {});
                            const hex = typeof asked.hex === "string" ? asked.hex : "";
                            const count = asked.count === 2 ? 2 : 1;
                            const p = state.players[seat];
                            if (kit.special.used(p)) return { state, events: [] };
                            if (!canPlaceBean(state, seat, hex)) return { state, events: [] };
                            if (count === 2 && spotsAfterFirst(state, seat, hex).length === 0) return { state, events: [] };
                            const paid = payBooks(state, seat, count);
                            if (paid === null) return { state, events: [] };
                            /** @type {GameEvent[]} */
                            const events = [...paid.applied.events];
                            let next = kit.special.mark(paid.applied.state, seat, true);
                            const first = putBean(next, seat, hex, paid.colors[0]);
                            next = first.state;
                            events.push(...first.events);
                            if (count === 2) next = queueSecondBean(next, seat, paid.colors[1]);
                            return { state: next, events };
                        },
                    },
                },
                decisions: {
                    [BEAN_NEXT]: {
                        title: "第 2 颗能量豆放在哪一格河上",
                        choices(state, seat) {
                            return beanSpots(state, seat).map((hex) => ({ value: hex, label: `${hex}：放第 2 颗能量豆` }));
                        },
                        apply(state, seat, decision, value) {
                            if (typeof value !== "string") return { state, events: [] };
                            const rest = { ...state, pending: state.pending.filter((d) => d.id !== decision.id) };
                            if (!canPlaceBean(rest, seat, value)) return { state: rest, events: [] };
                            const data = /** @type {{ book?: Discipline } | undefined} */ (decision.data);
                            return putBean(rest, seat, value, data === undefined ? undefined : data.book);
                        },
                    },
                },
                status() {
                    return [{ label: "河流能量豆", value: "在版图上看（放在河流格上）" }];
                },
            };
        },
    };
}
