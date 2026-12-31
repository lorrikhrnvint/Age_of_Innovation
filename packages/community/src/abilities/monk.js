// @ts-check
// 能力文件：武僧（DIY）。
//  - 开局：不按蛇形顺序放工坊，所有人放完以后放 1 座大学（开局变体 lateUniversity，不在这个文件里）；
//    1 法律学 + 1 医学写在派系记录里，1 本任选颜色的书也写在记录里
//  - 技能：原先"组成城市拿 1 片城市奖励片"的规则对武僧无效；只有一座城市（自己的城市里建筑能量之和最大的那一片）
//    允许拿城市奖励片：这片城市的建筑能量之和每满 7 点（7、14、21……）拿 1 片，与占几格无关
//  - 同一片城市还按"建筑能量之和到了几"给五档额外奖励：7 → 1 本任选颜色的书；14、21 → 各 1 块能力板块；28、35 → 各 5 分
//  - 建出宫殿板块 8 的宫殿以后：拿片和五档的门槛都换成 6、12、18、24、30，已经该拿而没拿的补足
//  - 特殊行动（每轮一次，占主行动）：花 1 本或 2 本书，从公共供应堆拿同样数量的能量豆，放在与自己建筑直接相邻的河流格上，
//    或者与之前放的能量豆直接相邻的河流格上。有豆的河流格让它四周的陆地格对自己"视为直接相邻"，
//    豆连起来的区域算 1 片城市区域；豆本身不算建筑、不算能量值，终局可达计分还是从建筑出发
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Json} Json */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家身上：门槛、这片城市的能量和、已经发到第几档 */
const KEY = "monk";
/** 记在玩家身上：河流格上的能量豆 { hex, book? }[] */
const BEANS_KEY = "monkBeans";
/** 花 2 本书时"第 2 颗豆放哪一格"的决策（名字只在这里写一次） */
const BEAN_NEXT = "monkBeanNext";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    /** 平常每满几点城市能量拿 1 片城市奖励片 */
    const THRESHOLD = 7;
    /** 建出宫殿板块 8 的宫殿以后 */
    const PALACE_THRESHOLD = 6;
    /** 五档奖励：门槛（平常），和对齐的奖励；建宫殿板块 8 的宫殿以后换成每 6 点一档（6、12、18、24、30） */
    const TIERS = [7, 14, 21, 28, 35];
    const PALACE_TIERS = [6, 12, 18, 24, 30];
    const TIER_LABEL = ["1 本任选颜色的书", "1 块能力板块", "1 块能力板块", "5 分", "5 分"];

    /**
     * 现在按几算：建出宫殿板块 8 的宫殿以后是 6，平常是 7（支持女帝第二块宫殿板块）
     * @param {PlayerState} player
     * @returns {number}
     */
    const thresholdOf = (player) => (engine.palaceTilesOf(player).includes(8) ? PALACE_THRESHOLD : THRESHOLD);

    /**
     * 五档的门槛：平常 7、14、21、28、35；建宫殿板块 8 的宫殿以后 6、12、18、24、30
     * @param {PlayerState} player
     * @returns {number[]}
     */
    const tierStops = (player) => (thresholdOf(player) === PALACE_THRESHOLD ? PALACE_TIERS : TIERS);

    /**
     * 记在玩家身上的那一份（没有就是 undefined）。cityId 是第一次发片时锁定的那片"主城"
     * @param {PlayerState} player
     * @returns {{ sum: number; threshold: number; tiers: number; cityId?: number } | undefined}
     */
    const recordOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
        const rec = /** @type {Record<string, unknown>} */ (raw);
        if (typeof rec.sum !== "number" || typeof rec.threshold !== "number" || typeof rec.tiers !== "number") return undefined;
        return { sum: rec.sum, threshold: rec.threshold, tiers: rec.tiers, ...(typeof rec.cityId === "number" ? { cityId: rec.cityId } : {}) };
    };

    /**
     * 自己的"主城"：只有它允许拿城市奖励片、算五档奖励。
     * lockId 是第一次发片时锁定的那片城市：它还在就只用它（后来别的城长得更大也不算）；
     * 还没锁（第一回算）、或者锁定那座已经不在了（被并进别的城）时，取建筑能量之和最大的一座（一样大取编号小的）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number | undefined} lockId
     * @returns {{ cityId: number; sum: number } | null}
     */
    const mainCityOf = (state, seat, lockId) => {
        /**
         * 一座城里自己建筑的能量和（只算落在这一片里的那些建筑）
         * @param {import("@aoi/engine/aoi").City} city
         * @returns {number}
         */
        const sumOf = (city) => {
            let sum = 0;
            for (const hex of city.hexes) {
                for (const s of engine.structuresOn(state.hexes[hex])) {
                    if (s.city === city.id) sum += engine.structurePower(s, state);
                }
            }
            return sum;
        };
        const own = state.cities.filter((c) => c.owner === seat).sort((a, b) => a.id - b.id);
        if (lockId !== undefined) {
            const locked = own.find((c) => c.id === lockId);
            if (locked !== undefined) return { cityId: locked.id, sum: sumOf(locked) };
        }
        /** @type {{ cityId: number; sum: number } | null} */
        let best = null;
        for (const city of own) {
            const sum = sumOf(city);
            if (best === null || sum > best.sum) best = { cityId: city.id, sum };
        }
        return best;
    };

    /**
     * 场上还能拿的城市奖励片
     * @param {GameState} state
     * @returns {import("@aoi/engine/aoi").CityTileId[]}
     */
    const tileOptions = (state) => engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
    /**
     * 场上城市奖励片总余量（避免一次排出的决策数超过剩余总张数导致卡死）
     * @param {GameState} state
     * @returns {number}
     */
    const totalTilesLeft = (state) => engine.ALL_CITY_TILE_IDS.reduce((n, t) => n + Math.max(0, state.board.cityTilesLeft[t] ?? 0), 0);

    // ---------- 能量豆 ----------

    /**
     * seat 放在河流格上的所有能量豆（先读 ext.monkBeans，兼容旧存档 state.beans）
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
     * 把 seat 放在河流格上的能量豆转成引擎通用的虚拟桥（连成一片的豆把两岸陆地两两连通）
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
     * 能不能把豆放在这格河上：得是河流格、自己没在这格放过豆，
     * 而且这格河和自己的建筑直接相邻（几何相邻，不隔着河），或者和已经有自己豆的河流格直接相邻
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    const canPlaceBean = (state, seat, hex) => {
        const geo = engine.geometryOf(state);
        if (geo.byId[hex] === undefined || geo.byId[hex].river !== true) return false; // 河流格才放（河流格不在 hexes 里）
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
     * 现在能把豆放在哪几格河上（从自己的建筑旁边起，接着豆连出去）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    const beanSpots = (state, seat) => engine.geometryOf(state).hexes
        .filter((h) => h.river)
        .map((h) => h.id)
        .sort()
        .filter((hex) => canPlaceBean(state, seat, hex));

    /**
     * 玩家手上有几种颜色的书（书要写明颜色付，付哪本对效果没影响，按学科顺序拿最前面的）
     * @param {PlayerState} player
     * @returns {{ color: Discipline; count: number }[]}
     */
    const booksOf = (player) => engine.DISCIPLINES
        .map((color) => ({ color, count: player.books[color] ?? 0 }))
        .filter((b) => b.count > 0);

    /**
     * 付 n 本书：按学科顺序一本一本地拿（书付哪个颜色对效果没影响）。
     * 返回付完以后的局面，和实际付掉的每一本书的颜色（放豆时把它记在豆上，前端画成对应颜色的书）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} n
     * @returns {{ applied: import("@aoi/engine/aoi").Applied; colors: Discipline[] } | null}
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
     * 豆把两座自己的城市连起来以后并成一座：留下编号小的那座，另一座格子上的建筑都改成它的编号，
     * 格子并过去、原来的城市从列表里去掉（引擎的 updateCities 只把"还没进城的建筑"并进已有的城，不处理两座城并成一座）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {GameState}
     */
    const mergeOwnCities = (state, seat) => {
        const own = state.cities.filter((c) => c.owner === seat);
        if (own.length < 2) return state;
        const geo = engine.geometryOf(state);
        const links = monkBeanLinks(state, seat, geo);
        if (links.length === 0) return state;
        /** 城市编号 → 这一格属于哪座城（自己所有建筑的格子，拆过的格子两座同城） */
        const owner = new Map();
        for (const c of own) for (const hex of c.hexes) owner.set(hex, c.id);
        /** @type {Map<number, number>} */
        const parent = new Map(own.map((c) => [c.id, c.id]));
        /**
         * @param {number} x
         * @returns {number}
         */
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
     * 在一格河上放一颗豆，然后整理城市（豆把两岸连起来，可能并成一座城市）。
     * book 是这颗豆花掉的那本书的颜色（前端画成河上的一本对应颜色的书）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {Discipline | undefined} book
     * @returns {import("@aoi/engine/aoi").Applied}
     */
    const putBean = (state, seat, hex, book) => {
        const list = [...monkBeansOf(state, seat), { hex, ...(book === undefined ? {} : { book }) }];
        const withBean = kit.ext.set(state, seat, BEANS_KEY, list);
        /** @type {GameEvent[]} */
        const events = [{ type: "faction", seat, text: `武僧：在河流格 ${hex} 上放 1 颗能量豆` }];
        const merged = engine.updateCities(withBean, seat);
        const joined = mergeOwnCities(merged.state, seat);
        if (joined !== merged.state) events.push({ type: "faction", seat, text: "武僧：豆把两片建筑连起来，并成一片城市区域" });
        return { state: joined, events: [...events, ...merged.events] };
    };

    /**
     * 先把豆放上去（不整理城市），看还能接着放哪几格：花 2 本书时第 2 颗得有地方放
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {HexId[]}
     */
    const spotsAfterFirst = (state, seat, hex) => {
        const list = [...monkBeansOf(state, seat), { hex }];
        return beanSpots(kit.ext.set(state, seat, BEANS_KEY, list), seat);
    };

    /**
     * 排一个"放第 2 颗豆"的决策（花 2 本书时用）：第 2 本书的颜色写在决策的 data 里
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Discipline | undefined} book
     * @returns {GameState}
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
        key: "monk",
        label: "特殊行动（每轮一次）：花书放能量豆到自己建筑或豆旁的河流格；不按城拿城市奖励片，改成最大那座城市每满 7 点能量拿 1 片，并按 7/14/21/28/35 给五档奖励（宫殿板块 8 建成后改成 6/12/18/24/30）",
        from: "武僧（DIY）",
        category: "action",
        legacy: true,
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "开局：不按蛇形顺序放工坊，所有人放完以后放 1 座大学（开局变体 lateUniversity）；1 法律学、1 医学、1 本任选颜色的书写在派系记录里。",
                    "原先“组成城市拿 1 片城市奖励片”对武僧无效：组成城市不再给城市奖励片。",
                    `只有一座城市允许拿城市奖励片（自己建筑能量之和最大的那一片，一样大时取先建成的）：这片城市的建筑能量之和每满 ${THRESHOLD} 点（7、14、21……）拿 1 片，与占几格无关。`,
                    `同一片城市还按能量之和给五档奖励：${TIERS.map((n, i) => `${n} → ${TIER_LABEL[i]}`).join("；")}。`,
                    `建出宫殿板块 8 的宫殿以后：拿片和五档的门槛都换成每 ${PALACE_THRESHOLD} 点（6、12、18、24、30），已经该拿而没拿的城市奖励片补足。`,
                    `${kit.special.head(true)}：花 1 本或 2 本书，从公共供应堆拿同样数量的能量豆，放在与自己建筑直接相邻的河流格上，或者与之前放的能量豆直接相邻的河流格上。`,
                    "有豆的河流格让它四周的陆地格对自己“视为直接相邻”，豆连起来的区域算 1 片城市区域；豆不算建筑、不算能量值，终局可达范围计分还是从建筑出发。",
                ],
                ...kit.special.common,
                // 派系板左下角橙色八边形（750 × 508 角色卡上量得）
                spot: { x: 0.126, y: 0.829, d: 0.195 },
                // 组成城市不给城市奖励片（改成按这片城市的能量和给）；河流能量豆通过 virtualBridges 接入连通性
                modify: {
                    cityTileOnCity() {
                        return false;
                    },
                    virtualBridges(base, { state, seat, geo }) {
                        const links = monkBeanLinks(state, seat, geo);
                        return links.length === 0 ? base : [...base, ...links];
                    },
                },
                // 自己动过以后看一眼：这片城市该拿几片、五档发到第几档，没给的一起补上
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    let next = state;

                    const p = next.players[seat];
                    const threshold = thresholdOf(p);
                    const rec = recordOf(p);
                    // 主城：第一次发片时锁定，之后只用它（那片城被并进别的城了才重选）
                    const city = mainCityOf(next, seat, rec === undefined ? undefined : rec.cityId);
                    const sum = city === null ? 0 : city.sum;
                    const cityId = city === null ? (rec === undefined ? undefined : rec.cityId) : city.cityId;
                    const granted = rec === undefined ? 0 : rec.tiers;
                    // 先把门槛、能量和、锁定的城市记下来（门槛换成 6 的那一瞬间，档位从 0 重新按新门槛算，已经发过的档不重复发）
                    next = kit.ext.set(next, seat, KEY, { sum, threshold, tiers: granted, ...(cityId === undefined ? {} : { cityId }) });

                    // 1. 城市奖励片：能量和 ÷ 门槛，往下取整；手上（和队列里）已经几片，差的补成决策（受场上剩余片数上限约束）
                    const waiting = next.pending.filter((d) => d.kind === "cityTile" && d.seat === seat && d.cityId === -1).length;
                    const have = next.players[seat].cityTiles.length + waiting;
                    const want = Math.floor(sum / threshold) - have;
                    const totalLeft = Math.max(0, totalTilesLeft(next) - waiting);
                    const need = Math.min(want, totalLeft);
                    if (want > 0) {
                        const options = tileOptions(next);
                        if (options.length === 0 || need <= 0) {
                            events.push({ type: "faction", seat, text: `武僧：这片城市能量 ${sum}，场上没有城市奖励片可拿了` });
                        } else {
                            /** @type {Decision[]} */
                            const decisions = [];
                            for (let i = 0; i < need; i += 1) {
                                decisions.push({ id: `brick-${state.version}-${seat}-monk-${i}`, seat, kind: "cityTile", cityId: -1, options });
                            }
                            next = { ...next, pending: [...decisions, ...next.pending] };
                            events.push({
                                type: "faction", seat,
                                text: `武僧：这片城市能量 ${sum}，每 ${threshold} 点 1 片城市奖励片，可以拿 ${need} 片`,
                            });
                        }
                    }

                    // 2. 五档奖励：能量和到了第几档就发到第几档（建宫殿板块 8 的宫殿以后门槛降 1，按新门槛重算）
                    const stops = tierStops(next.players[seat]);
                    let tiers = granted;
                    while (tiers < stops.length && sum >= stops[tiers]) {
                        const index = tiers;
                        tiers += 1;
                        next = kit.ext.set(next, seat, KEY, { sum, threshold, tiers, ...(cityId === undefined ? {} : { cityId }) });
                        events.push({
                            type: "faction", seat,
                            text: `武僧：这片城市能量 ${sum}，第 ${index + 1} 档（${stops[index]}）奖励 ${TIER_LABEL[index]}`,
                        });
                        if (index === 0) {
                            const given = kit.give(next, seat, { books: 1 }, `brick-${state.version}-monk-tier${index}`);
                            next = given.state;
                            events.push(...given.events);
                        } else if (index === 1 || index === 2) {
                            const options = engine.competencyOptions(next, seat);
                            if (options.length > 0) {
                                /** @type {Decision} */
                                const competency = { id: `brick-${state.version}-monk-tier${index}`, seat, kind: "competency", options };
                                next = { ...next, pending: [competency, ...next.pending] };
                            } else {
                                events.push({ type: "faction", seat, text: "武僧：没有能拿的能力板块了" });
                            }
                        } else {
                            next = {
                                ...next,
                                players: next.players.map((q) => (q.seat === seat ? { ...q, vp: q.vp + 5 } : q)),
                            };
                            events.push({ type: "resources", seat, delta: { vp: 5 }, reason: "faction" });
                        }
                    }

                    return { state: next, events };
                },
                // 花书放豆：1 本放 1 颗，2 本放 2 颗（第 2 颗接着挑）
                actions: {
                    monkBean: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const spots = beanSpots(state, seat);
                            if (spots.length === 0) return null;
                            const books = booksOf(state.players[seat]);
                            const total = books.reduce((n, b) => n + b.count, 0);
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
                    // 花 2 本书时第 2 颗豆放哪一格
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
                status(player) {
                    const rec = recordOf(player);
                    const stops = tierStops(player);
                    if (rec === undefined) {
                        return [
                            { label: "这片城市的建筑能量之和", value: "开局还没算过" },
                            { label: "能量豆", value: "在版图上看（放在河流格上）" },
                        ];
                    }
                    const target = Math.floor(rec.sum / rec.threshold);
                    const have = player.cityTiles.length;
                    const nextStop = rec.tiers < stops.length ? stops[rec.tiers] : null;
                    return [
                        { label: "这片城市的建筑能量之和", value: `${rec.sum}（每 ${rec.threshold} 点 1 片城市奖励片）${rec.cityId === undefined ? "" : `；只算第 ${rec.cityId} 号城市`}` },
                        {
                            label: "城市奖励片（按城市能量算）",
                            value: `应得 ${target} 片，已拿 ${have} 片${target > have ? `，还差 ${target - have} 片` : ""}`,
                        },
                        {
                            label: "五档奖励",
                            value: rec.tiers === 0
                                ? `还没到第 1 档（${stops[0]}）`
                                : `已发 ${rec.tiers} 档${nextStop === null ? "（五档都拿到了）" : `，下一档 ${nextStop}`}`,
                        },
                    ];
                },
            };
        },
    };
}
