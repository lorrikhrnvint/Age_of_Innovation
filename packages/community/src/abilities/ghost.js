// @ts-check
// 能力文件：幽灵族（DIY）。
//  - 起始：1 经济学（banking）+ 1 医学（medicine），写在派系记录里
//  - 技能 A（被动，失去后再也不生效）：
//      · 在版图边缘的地形格建自己颜色的工坊不付铲子，并且不会把这格改成自己的原生地形
//      · 版图边缘地形格上的自己颜色工坊不能升级成行会（白色建筑照常付铲子、照常改地形）
//  - 技能 B（一次性）：自己建出第 3 个学校时（白色学校也算），立刻把自己版图边缘地形格上的
//    自己颜色工坊全部收回规划板，每收回 1 个得 1 金币，然后失去技能 A。
//    收完以后一座拿过片的城：剩下的还连成一簇就无事发生；分成 2 簇以上就排一条 ghostSettle 决策，
//    挑一簇留在这座城里，其余的脱开城市（清掉城市编号、交给引擎重新过组城判定，够条件就能拿新片）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/** 自己的数据记在玩家身上的这个名字下面：{ schools: 已经建出几个学校, lost: 技能 A 还在不在 } */
const KEY = "ghost";
/** 建出几个学校触发技能 B */
const SCHOOLS = 3;
/** 收走工坊把一座拿过片的城打散成好几簇时，挑一簇留在这座城里的专属决策 */
const SETTLE = "ghostSettle";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * 记下来的进度（老存档没有就当还没建学校、技能 A 还在）
     * @param {PlayerState} player
     * @returns {{ schools: number, lost: boolean }} */
    function dataOf(player) {
        const raw = kit.ext.get(player, KEY);
        if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) return { schools: 0, lost: false };
        const it = /** @type {{ schools?: unknown, lost?: unknown }} */ (raw);
        return {
            schools: typeof it.schools === "number" && Number.isFinite(it.schools) ? it.schools : 0,
            lost: it.lost === true,
        };
    }

    /**
     * 这格在版图边缘、而且是地形格（不是河流格）
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {boolean} */
    function edgeLand(state, hex) {
        const h = state.hexes[hex];
        if (h === undefined) return false;
        if (engine.isRiverHex(state, hex)) return false;
        return engine.isEdgeHex(engine.geometryOf(state), hex);
    }

    /**
     * 这一格上 seat 自己颜色的工坊（不算白色的、不算一格两座里的第二座）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {boolean} */
    function ownWorkshop(state, seat, hex) {
        const s = state.hexes[hex]?.structure;
        return s !== null && s !== undefined && s.owner === seat && s.neutral !== true && s.type === "workshop";
    }

    /**
     * 这一步里自己建出了几个学校：升级成学校（自己颜色）和直接摆出来的学校（白色也算）
     * @param {GameEvent[]} events
     * @param {Seat} seat
     * @returns {number} */
    function schoolsIn(events, seat) {
        return events.filter((e) => (e.type === "upgraded" && e.seat === seat && e.to === "school")
            || (e.type === "built" && e.seat === seat && e.structure === "school")).length;
    }

    /**
     * 把自己版图边缘地形格上的工坊全部收回规划板：每收回 1 个得 1 金币
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {{ state: GameState, events: GameEvent[], hexes: HexId[], asks: import("@aoi/engine/aoi").Decision[] }} */
    function returnEdgeWorkshops(state, seat) {
        const hexes = { ...state.hexes };
        /** @type {HexId[]} */
        const gone = [];
        /** 真正不再属于自己城市成员的格子（整格空了或只剩别人/外派工坊） */
        /** @type {HexId[]} */
        const leftCity = [];
        /** 一共收回几个工坊（一格两座的算两个） */
        let count = 0;
        for (const id of Object.keys(hexes).sort()) {
            if (!edgeLand(state, id)) continue;
            const h = hexes[id];
            const main = ownWorkshop(state, seat, id) && h.structure?.outpost !== true;
            const second = h.second !== undefined && h.second.owner === seat && h.second.neutral !== true && h.second.outpost !== true && h.second.type === "workshop";
            if (!main && !second) continue;
            gone.push(id);
            if (main && second) {
                // 一格两座、都是自家工坊：两个都收回去
                count += 2;
                hexes[id] = { ...h, structure: null, second: undefined };
                leftCity.push(id);
            } else if (main) {
                // 只有第一座是自家工坊：第二座留着，但要顶到第一座的位置上（不然版图上会剩一座"第二座"）
                count += 1;
                // 第二座是探险家的外派工坊时也照这个办法顶上（它自带 outpost 标记，还是不进城市）
                const after = h.second === undefined ? { ...h, structure: null } : { ...engine.removeMain(h), second: undefined };
                hexes[id] = after;
                if (after.structure === null || after.structure.owner !== seat || after.structure.outpost === true) leftCity.push(id);
            } else {
                count += 1;
                hexes[id] = { ...h, second: undefined };
            }
        }
        if (count === 0) return { state, events: [], hexes: [], asks: [] };

        // 收回去的工坊脱离了原来的城市：只处理自己的城市，先从城市里去掉真正离城的格子
        /** @type {import("@aoi/engine/aoi").GameEvent[]} */
        const notes = [];
        /** @type {import("@aoi/engine/aoi").Decision[]} */
        const asks = [];
        let cities = state.cities;
        for (const c of state.cities) {
            if (c.owner !== seat || !c.hexes.some((id) => leftCity.includes(id))) continue;
            const rest = c.hexes.filter((id) => !leftCity.includes(id));
            if (rest.length === 0) {
                cities = cities.filter((x) => x.id !== c.id);
                continue;
            }
            cities = cities.map((x) => (x.id === c.id ? { ...x, hexes: rest } : x));
            // 没拿过城市奖励片的城：剩下的仍算这座城；拿过片的城要看剩下的是不是还连在一起
            if (c.tile === null) continue;
            const clusters = engine.splitLandGroups({ ...state, hexes }, seat, rest);
            if (clusters.length > 1) {
                // 分成 2 簇以上：挑一簇算在这座城的范围里，其余的脱开城市（以后可以自己重新建城）
                asks.push({
                    id: `brick-${state.version}-${seat}-ghost-settle-${c.id}`, seat, kind: "faction", key: SETTLE,
                    data: { cityId: c.id, clusters },
                });
            } else {
                // 只剩一簇：无事发生，这座城照旧留着那块城市奖励片
                notes.push({ type: "faction", seat, text: `幽灵族：${rest.join("、")} 还是连在一起的一簇，${c.id} 号城照旧` });
            }
        }
        /** @type {GameState} */
        let next = { ...state, hexes, cities };
        next = {
            ...next,
            players: next.players.map((p) => (p.seat === seat
                ? {
                    ...p,
                    coins: p.coins + count,
                    buildingsLeft: { ...p.buildingsLeft, workshop: (p.buildingsLeft.workshop ?? 0) + count },
                }
                : p)),
        };
        /** @type {GameEvent[]} */
        const events = [
            { type: "faction", seat, text: `幽灵族：把版图边缘地形格上的 ${count} 个工坊收回规划板（${gone.join("、")}），得 ${count} 金币，失去技能 A` },
            ...notes,
        ];
        if (asks.length > 0) {
            const final = syncStackedCities(next, seat);
            return { state: { ...final, pending: [...asks, ...final.pending] }, events, hexes: gone, asks };
        }
        const settled = engine.updateCities(next, seat);
        events.push(...settled.events);
        const final = syncStackedCities(settled.state, seat);
        return { state: final, events, hexes: gone, asks };
    }

    /**
     * 一格两座的格子上（排除外派工坊），两座建筑的城市编号必须一样（引擎的检查项）；收走工坊、重新整理城市以后可能对不上，这里对齐一下
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {GameState} */
    function syncStackedCities(state, seat) {
        /** @type {Record<HexId, import("@aoi/engine/aoi").HexState> | null} */
        let hexes = null;
        for (const [id, h] of Object.entries(state.hexes)) {
            if (h.second === undefined || h.structure === null || h.structure === undefined) continue;
            if (h.second.outpost === true || h.structure.owner !== seat || h.second.owner !== seat) continue;
            if (h.second.city === h.structure.city) continue;
            const city = h.structure.city ?? h.second.city;
            if (hexes === null) hexes = { ...state.hexes };
            hexes[id] = { ...h, structure: { ...h.structure, city }, second: { ...h.second, city } };
        }
        return hexes === null ? state : { ...state, hexes };
    }

    return {
        key: "ghost",
        label: "起始 1 经济学 1 医学；技能 A：版图边缘地形格建自己颜色的工坊不付铲子也不改地形、边缘地形格上的自家工坊不能升成行会；技能 B（一次性）：建出第 3 个学校时把边缘地形格上的自家工坊全部收回，每个 1 金币，然后失去技能 A",
        from: "幽灵族（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "起始：1 经济学学科、1 医学学科。",
                    "技能 A：你在版图边缘的地形格建造自己颜色的工坊时，不用付铲子，也不用把这格改成你的原生地形。",
                    "技能 A：版图边缘地形格上的自己颜色工坊不能升级成行会（建其他白色建筑照常付铲子、照常改造成对应地形）。",
                    `技能 B（一次性）：当你建出 ${SCHOOLS} 个学校时（白色学校也算），立刻把你版图边缘地形格上的所有自己颜色工坊收回规划板，每收回 1 个得 1 金币，然后失去技能 A。`,
                    "技能 B 收回工坊时：一座已经拿过城市奖励片的城市里剩下的建筑还是连在一起的一簇，就无事发生（这座城照旧留着那片城市奖励片）；分成 2 簇以上时，挑一簇算在这座城的范围里，其余的聚落脱开城市、以后可以自己重新建城。",
                ],
                // 收走工坊把拿过片的城打散成 2 簇以上：挑一簇留在这座城里，其余脱开城市（以后可以重新建城）
                decisions: {
                    [SETTLE]: {
                        title: "幽灵族：挑一簇算在这座城的范围里（其余脱开城市，以后可以重新建城）",
                        choices(state, seat, decision) {
                            if (decision.key !== SETTLE) return [];
                            const data = /** @type {{ cityId?: number; clusters?: HexId[][] }} */ (decision.data || {});
                            const clusters = data.clusters || [];
                            if (clusters.length < 2) return [];
                            return clusters.map((c, i) => ({
                                value: { cluster: i },
                                label: `${c.join("、")}：算作 ${data.cityId} 号城的范围（其余移出，可以重新建城）`,
                            }));
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== SETTLE) return { state, events: [] };
                            const data = /** @type {{ cityId?: number; clusters?: HexId[][] }} */ (decision.data || {});
                            const clusters = data.clusters || [];
                            const pick = /** @type {{ cluster?: number }} */ (value || {}).cluster;
                            const keep = typeof pick === "number" ? clusters[pick] : undefined;
                            if (keep === undefined) return { state, events: [] };
                            const out = clusters.filter((_, i) => i !== pick).flat();
                            const hexes = { ...state.hexes };
                            for (const hex of out) {
                                const h = hexes[hex];
                                if (h === undefined) continue;
                                hexes[hex] = {
                                    ...h,
                                    structure: h.structure === null ? null : { ...h.structure, city: null },
                                    ...(h.second === undefined ? {} : { second: { ...h.second, city: null } }),
                                };
                            }
                            const cities = state.cities.map((c) => (c.id === data.cityId ? { ...c, hexes: [...keep] } : c));
                            // 脱开的部分照常整理城市（如果本座位还有别的 ghostSettle 等着选，等全部选完再统一重整）
                            const more = state.pending.some((d) => d.kind === "faction" && d.key === SETTLE && d.seat === seat);
                            const base = { ...state, hexes, cities };
                            const settled = more ? { state: base, events: [] } : engine.updateCities(base, seat);
                            return {
                                state: syncStackedCities(settled.state, seat),
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `幽灵族：${keep.join("、")} 算作 ${data.cityId} 号城的范围，${out.join("、")} 脱开城市` }),
                                    ...settled.events,
                                ],
                            };
                        },
                    },
                },
                // 技能 A 的两条：边缘地形格建工坊免铲子、边缘地形格上的自家工坊不能升行会
                modify: {
                    buildSpadeDiscount(base, ctx) {
                        if (!ctx.build) return base;
                        if (dataOf(ctx.player).lost) return base;
                        if (!edgeLand(ctx.state, ctx.hex)) return base;
                        // 改造要几把铲子就免几把：0 把铲子就能建，地形也不变（afterMove 里把那一步的改地形还原）
                        const distance = engine.terrainDistance(ctx.state.hexes[ctx.hex].terrain, ctx.player.homeTerrain);
                        return Math.max(base, distance);
                    },
                    canUpgrade(base, ctx) {
                        if (!base) return base;
                        if (ctx.from !== "workshop" || ctx.to !== "guild") return base;
                        if (dataOf(ctx.player).lost) return base;
                        if (!ownWorkshop(ctx.state, ctx.player.seat, ctx.hex)) return base;
                        if (!edgeLand(ctx.state, ctx.hex)) return base;
                        return false;
                    },
                },
                status(player) {
                    const data = dataOf(player);
                    return [
                        { label: "技能 A", value: data.lost ? "已经失去（技能 B 用过了）" : "还在" },
                        { label: `建出的学校（${SCHOOLS} 个触发技能 B）`, value: data.lost ? "已经触发过了" : `${Math.min(data.schools, SCHOOLS)} / ${SCHOOLS}` },
                    ];
                },
                // 走完一步以后：边缘免费建工坊把那一步改的地形还原；建出第 3 个学校时触发技能 B
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    let next = state;
                    // 技能 A：版图边缘地形格上建工坊是免铲子的，引擎照规矩把这格改成了原生地形，这里还原回去
                    if (!dataOf(next.players[seat]).lost) {
                        const built = /** @type {Extract<GameEvent, { type: "built" }>[]} */ (step.events.filter(
                            (e) => e.type === "built" && e.seat === seat && e.structure === "workshop"));
                        const changed = /** @type {Extract<GameEvent, { type: "terraformed" }>[]} */ (step.events.filter(
                            (e) => e.type === "terraformed" && e.seat === seat));
                        for (const b of built) {
                            if (!edgeLand(next, b.hex)) continue;
                            // 白色中立工坊照常付铲子、照常改地形，不还原
                            if (!ownWorkshop(next, seat, b.hex)) continue;
                            const back = changed.find((e) => e.hex === b.hex);
                            if (back === undefined) continue;
                            if (next.hexes[b.hex].terrain === back.to) {
                                next = { ...next, hexes: { ...next.hexes, [b.hex]: { ...next.hexes[b.hex], terrain: back.from } } };
                            }
                        }
                    }
                    // 技能 B：累计学校数，到 3 个立刻回收边缘地形格上的自家工坊
                    const made = schoolsIn(step.events, seat);
                    if (made > 0) {
                        const data = dataOf(next.players[seat]);
                        const total = data.schools + made;
                        next = kit.ext.set(next, seat, KEY, { schools: total, lost: data.lost });
                        if (!data.lost && total >= SCHOOLS) {
                            const back = returnEdgeWorkshops(next, seat);
                            next = back.state;
                            events.push(...back.events);
                            next = kit.ext.set(next, seat, KEY, { schools: total, lost: true });
                            events.push({ type: "faction", seat, text: "幽灵族：技能 B 用过了，技能 A 从这以后不再生效" });
                        }
                    }
                    return { state: next, events };
                },
            };
        },
    };
}


