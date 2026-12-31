// @ts-check
// 原子能力：不按常规建城拿城市奖励片，仅主城建筑能量每满 7 点拿 1 片并按 7/14/21/28/35 解锁五档奖励（宫殿板块 8 建成后每 6 点；源自武僧 DIY）。
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const KEY = "monk";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    const THRESHOLD = 7;
    const PALACE_THRESHOLD = 6;
    const TIERS = [7, 14, 21, 28, 35];
    const PALACE_TIERS = [6, 12, 18, 24, 30];
    const TIER_LABEL = ["1 本任选颜色的书", "1 块能力板块", "1 块能力板块", "5 分", "5 分"];

    /** @param {PlayerState} player */
    const thresholdOf = (player) => (engine.palaceTilesOf(player).includes(8) ? PALACE_THRESHOLD : THRESHOLD);
    /** @param {PlayerState} player */
    const tierStops = (player) => (thresholdOf(player) === PALACE_THRESHOLD ? PALACE_TIERS : TIERS);

    /**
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
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number | undefined} lockId
     */
    const mainCityOf = (state, seat, lockId) => {
        /** @param {import("@aoi/engine/aoi").City} city */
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

    /** @param {GameState} state */
    const tileOptions = (state) => engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
    /** @param {GameState} state */
    const totalTilesLeft = (state) => engine.ALL_CITY_TILE_IDS.reduce((n, t) => n + Math.max(0, state.board.cityTilesLeft[t] ?? 0), 0);

    return {
        key: "monkMainCity",
        label: "仅最大主城可拿城市奖励片：主城能量每满 7 点拿 1 片并按 7/14/21/28/35 给五档奖励（宫殿 8 后每 6 点）",
        from: "武僧（DIY）",
        category: "city",
        params: [],
        brick() {
            return {
                lines: [
                    "原先“组成城市拿 1 片城市奖励片”对你无效：只有一座主城（能量之和最大的那片，并列取先建成的）允许拿城市奖励片。",
                    `主城建筑能量每满 ${THRESHOLD} 点拿 1 片，并按能量和解锁五档奖励：${TIERS.map((n, i) => `${n} → ${TIER_LABEL[i]}`).join("；")}。`,
                    `建出宫殿板块 8 的宫殿后，拿片和五档门槛均改为每 ${PALACE_THRESHOLD} 点（6/12/18/24/30），缺少的片与档位立刻补足。`,
                ],
                modify: {
                    cityTileOnCity() {
                        return false;
                    },
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    let next = state;
                    const p = next.players[seat];
                    const threshold = thresholdOf(p);
                    const rec = recordOf(p);
                    const city = mainCityOf(next, seat, rec === undefined ? undefined : rec.cityId);
                    const sum = city === null ? 0 : city.sum;
                    const cityId = city === null ? (rec === undefined ? undefined : rec.cityId) : city.cityId;
                    const granted = rec === undefined ? 0 : rec.tiers;
                    next = kit.ext.set(next, seat, KEY, { sum, threshold, tiers: granted, ...(cityId === undefined ? {} : { cityId }) });

                    const waiting = next.pending.filter((d) => d.kind === "cityTile" && d.seat === seat && d.cityId === -1).length;
                    const have = next.players[seat].cityTiles.length + waiting;
                    const want = Math.floor(sum / threshold) - have;
                    const totalLeft = Math.max(0, totalTilesLeft(next) - waiting);
                    const need = Math.min(want, totalLeft);
                    if (want > 0) {
                        const options = tileOptions(next);
                        if (options.length === 0 || need <= 0) {
                            events.push({ type: "faction", seat, text: `主城能量 ${sum}，场上没有城市奖励片可拿了` });
                        } else {
                            /** @type {Decision[]} */
                            const decisions = [];
                            for (let i = 0; i < need; i += 1) {
                                decisions.push({ id: `brick-${state.version}-${seat}-monk-${i}`, seat, kind: "cityTile", cityId: -1, options });
                            }
                            next = { ...next, pending: [...decisions, ...next.pending] };
                            events.push({
                                type: "faction", seat,
                                text: `主城能量 ${sum}，每 ${threshold} 点 1 片城市奖励片，可以拿 ${need} 片`,
                            });
                        }
                    }

                    const stops = tierStops(next.players[seat]);
                    let tiers = granted;
                    while (tiers < stops.length && sum >= stops[tiers]) {
                        const index = tiers;
                        tiers += 1;
                        next = kit.ext.set(next, seat, KEY, { sum, threshold, tiers, ...(cityId === undefined ? {} : { cityId }) });
                        events.push({
                            type: "faction", seat,
                            text: `主城能量 ${sum}，第 ${index + 1} 档（${stops[index]}）奖励 ${TIER_LABEL[index]}`,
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
                                events.push({ type: "faction", seat, text: "没有能拿的能力板块了" });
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
                status(player) {
                    const rec = recordOf(player);
                    const stops = tierStops(player);
                    if (rec === undefined) return [{ label: "主城建筑能量之和", value: "开局还没算过" }];
                    const target = Math.floor(rec.sum / rec.threshold);
                    const have = player.cityTiles.length;
                    const nextStop = rec.tiers < stops.length ? stops[rec.tiers] : null;
                    return [
                        { label: "主城建筑能量之和", value: `${rec.sum}（每 ${rec.threshold} 点 1 片城市奖励片）${rec.cityId === undefined ? "" : `；只算第 ${rec.cityId} 号城市`}` },
                        {
                            label: "城市奖励片（按主城能量算）",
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
