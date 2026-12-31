// @ts-check
// 能力文件：水行族（DIY）。
//  - 特殊行动（占主行动，一个大轮里轮到自己几个回合就能做几次）：付 1 学者建 1 座桥。
//  - 派系特殊行动（八边形，每轮一次，占主行动）：把自己的一座木桥拆回供应堆；如果这座桥正撑着一座已经拿过
//    城市奖励片的城市，必须挑这座城里的一个聚落（直接相邻的建筑群）把它移出城市，移出来的部分以后可以
//    参与新的城市奖励片（这种时候没有"不动城市结构"这一项）。
//  - 被动：铲并建造工坊时，连着需要铲的那一格的每座自己的桥（白桥也算）各少 1 把铲（最多减到 0 把）。
// 桥、拆桥、组城都走引擎现成的：建桥排引擎的 bridge 决策，拆桥只改 state.bridges 和自己手上的数，
// 移出聚落以后调 engine.updateCities 整理城市（够条件当场就能组新城市、拿新的城市奖励片）。
/** @typedef {import("@aoi/engine/aoi").Bridge} Bridge */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 八边形在引擎 specialsUsed 里记的来源：写 "faction" 引擎的界面才认这个叉，解锁也能拿掉它 */
    const SOURCE = "faction";

    /** 这一轮的八边形用过了没有
     * @param {PlayerState} p */
    function used(p) {
        return (p.specialsUsed ?? []).includes(SOURCE);
    }

    /** 自己的木头桥（白桥是老桥给的中立桥，不占名额、也不还回去）
     * @param {GameState} state
     * @param {Seat} seat */
    function myBridges(state, seat) {
        return state.bridges.filter((b) => b.owner === seat && b.neutral !== true);
    }

    /** 这几格按剩下的桥连成的几组（拆掉一座桥以后，城市会被分成好几块）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId[]} hexes */
    function splitGroups(state, seat, hexes) {
        const geo = kit.engine.geometryOf(state);
        const bridges = state.bridges.filter((b) => b.owner === seat);
        return kit.engine.groupHexes(hexes, (x, y) => kit.engine.isAdjacent(geo, bridges, x, y));
    }

    /** 拆掉一座桥：从版图上拿走、还自己 1 座、记上这一轮八边形用过了
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} a
     * @param {HexId} b */
    function removeBridge(state, seat, a, b) {
        const index = state.bridges.findIndex((br) => br.owner === seat && br.neutral !== true
            && ((br.a === a && br.b === b) || (br.a === b && br.b === a)));
        if (index < 0) throw new Error(`没有这座桥：${a} ↔ ${b}`);
        return {
            ...state,
            bridges: state.bridges.filter((_, i) => i !== index),
            players: state.players.map((p) => (p.seat === seat
                ? { ...p, bridges: p.bridges + 1, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] }
                : p)),
        };
    }

    return {
        key: "waterfolk",
        label: "特殊行动：付 1 学者建 1 座桥（占主行动，一大轮里可多次）；八边形每轮一次：把自己的一座木桥拆回供应堆（撑着已拿片城市时必须把一个聚落移出城市）；连着这一格的每座自己的桥让铲并建造少 1 铲",
        from: "水行族（DIY）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "特殊行动（占主行动，一个大轮里轮到自己几个回合就能做几次）：付 1 学者建 1 座桥。桥照引擎的建桥规则架，从自己那 3 座里拿。",
                    "派系特殊行动（每轮一次，占主行动）：把自己的一座木桥拆回供应堆。如果这座桥正撑着一座已经拿过城市奖励片的城市，就要挑这座城里的一个聚落（直接相邻的建筑群）移出城市；移出来的部分以后可以参与新的城市奖励片。移完之后原来那座城只剩一块聚落的话，这一块也脱开原来的城市奖励片、重新过一遍组城判定（够条件就当场再选一片）。",
                    "被动：铲并建造工坊时，连着这一格的每座自己的桥（白桥也算）各少 1 把铲（最多减到 0 把）。",
                ],
                // 被动：连着这一格的每座自己的桥各减 1 把铲（白桥也算；宫殿板块那一层减免先算，这里往上加）
                modify: {
                    buildSpadeDiscount: (base, ctx) => {
                        if (!ctx.build) return base;
                        const count = ctx.state.bridges.filter((b) => b.owner === ctx.player.seat
                            && (b.a === ctx.hex || b.b === ctx.hex)).length;
                        return base + count;
                    },
                },
                status(player) {
                    return [{ label: "派系特殊行动", value: used(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                actions: {
                    // 付 1 学者建 1 座桥：占主行动，一大轮里能做多次
                    waterfolkBridge: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if ((p.scholars ?? 0) < 1) return null;
                            if ((p.bridges ?? 0) < 1) return null; // 手上没有桥可架
                            if (kit.engine.bridgeOptions(state, seat).length === 0) return null; // 哪里都架不上
                            return { label: "付 1 学者建 1 座桥", main: true };
                        },
                        apply(state, seat) {
                            const paid = kit.pay(state, seat, { scholars: 1 });
                            if (paid === null) return { state, events: [] };
                            /** @type {import("@aoi/engine/aoi").Decision} */
                            const ask = { id: `brick-${state.version}-waterfolkBridge`, seat, kind: "bridge" };
                            return { state: { ...paid.state, pending: [ask, ...paid.state.pending] }, events: paid.events };
                        },
                    },
                    // 八边形（每轮一次）：把自己的一座桥拆回供应堆，城中那座可以移出一个聚落
                    waterfolkReturnBridge: {
                        list(state, seat) {
                            if (used(state.players[seat])) return null;
                            const bridges = myBridges(state, seat);
                            if (bridges.length === 0) return null;
                            return {
                                label: "拆回自己的一座桥", main: true,
                                options: bridges.map((br) => ({ args: { a: br.a, b: br.b }, label: `${br.a} ↔ ${br.b}`, hex: br.a })),
                            };
                        },
                        apply(state, seat, args) {
                            const a = String(/** @type {{ a: string, b: string }} */ (args).a);
                            const b = String(/** @type {{ a: string, b: string }} */ (args).b);
                            const next = removeBridge(state, seat, a, b);
                            /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                            const events = [{ type: "faction", seat, text: `把自己的桥 ${a} ↔ ${b} 拆回供应堆` }];
                            // 这座桥正撑着自己的一座已经拿过城市奖励片的城市，并且拆掉以后城市分成不止一块
                            const city = next.cities.find((c) => c.owner === seat && c.tile !== null && c.hexes.includes(a) && c.hexes.includes(b));
                            if (city === undefined) return { state: next, events };
                            const clusters = splitGroups(next, seat, city.hexes);
                            if (clusters.length < 2) return { state: next, events };
                            /** @type {import("@aoi/engine/aoi").Decision} */
                            const ask = {
                                id: `brick-${state.version}-waterfolkSettle`, seat, kind: "faction", key: "waterfolkSettle",
                                data: { cityId: city.id, clusters },
                            };
                            return { state: { ...next, pending: [ask, ...next.pending] }, events };
                        },
                    },
                },
                decisions: {
                    // 拆掉城中的桥以后：挑哪个聚落移出城市（也可以不动城市结构）
                    waterfolkSettle: {
                        title: "挑一个聚落移出这座城市（也可以不动）",
                        choices(state, seat, decision) {
                            if (decision.key !== "waterfolkSettle") return [];
                            const clusters = /** @type {import("@aoi/engine/aoi").HexId[][]} */ (
                                /** @type {{ clusters?: import("@aoi/engine/aoi").HexId[][] }} */ (decision.data || {}).clusters || []);
                            // 拆的是撑着已拿片城市的那座桥：必须挑一个聚落移出城市，没有"不动"这一项
                            return clusters.map((c, i) => ({ value: { cluster: i }, label: `${c.join("、")}：移出这座城市` }));
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== "waterfolkSettle") return { state, events: [] };
                            const data = /** @type {{ cityId: number, clusters: import("@aoi/engine/aoi").HexId[][] }} */ (decision.data || {});
                            const clusters = data.clusters || [];
                            const asked = /** @type {{ cluster?: number }} */ (value || {});
                            const pick = typeof asked.cluster === "number" ? asked.cluster : -1;
                            const gone = clusters[pick];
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
                            const cities = state.cities.map((c) => (c.id === data.cityId ? { ...c, hexes: c.hexes.filter((id) => !gone.includes(id)) } : c));
                            // 移走以后原来那座城只剩一个聚落（或一格都不剩）：这一块脱开原来那片城市奖励片，
                            // 交给引擎重新过一遍组城判定（够条件就当场再选一片，不够就只是一座普通建筑）
                            const rest = (state.cities.find((c) => c.id === data.cityId)?.hexes ?? []).filter((id) => !gone.includes(id));
                            const left = splitGroups(state, seat, rest);
                            if (left.length <= 1) {
                                const hexes2 = { ...hexes };
                                for (const id of rest) {
                                    const h = hexes2[id];
                                    if (h === undefined) continue;
                                    hexes2[id] = {
                                        ...h,
                                        structure: h.structure === null || h.structure === undefined ? h.structure ?? null : { ...h.structure, city: null },
                                        ...(h.second === undefined ? {} : { second: { ...h.second, city: null } }),
                                    };
                                }
                                const settled = kit.engine.updateCities({
                                    ...state,
                                    hexes: hexes2,
                                    cities: state.cities.filter((c) => c.id !== data.cityId),
                                }, seat);
                                return {
                                    state: settled.state,
                                    events: [
                                        { type: "faction", seat, text: `${gone.join("、")} 移出城市（${data.cityId} 号城）` },
                                        { type: "faction", seat, text: "原城只剩这一块聚落，脱开原来的城市奖励片，重新过组城判定" },
                                        ...settled.events,
                                    ],
                                };
                            }
                            // 移出来的部分照常整理城市：够组城条件的话，当场就能参与新的城市奖励片
                            const settled = kit.engine.updateCities({ ...state, hexes, cities }, seat);
                            return {
                                state: settled.state,
                                events: [
                                    { type: "faction", seat, text: `${gone.join("、")} 移出城市（${data.cityId} 号城）` },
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
