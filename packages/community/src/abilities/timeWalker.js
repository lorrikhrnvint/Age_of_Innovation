// @ts-check
// 能力文件：时空行者（DIY）。
//  - 开局：2 经济学写在派系记录里
//  - 派系特殊行动（橙色八边形：一大轮 1 次、占一次主行动、做完盖叉）：
//    把自己版图上的一座建筑搬到任意一格空置的原生地形格（不限可达、不花工具金币，建筑原样搬过去）。
//    搬建筑不算建造行动：别的玩家不会吸到能量，也不留下建造记录。
//  - 城市：从"已经拿过城市奖励片"的城市搬走一座建筑以后——
//    · 剩下的还是连在一起的一簇：无事发生，这座城照旧留着那片城市奖励片
//    · 剩下的分成 2 簇以上：挑一簇算在这座城的范围里，其余的聚落脱开城市（清掉城市编号、交给引擎
//      重新过组城判定，够条件就能拿新的城市奖励片）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/** 挑搬到哪一格的专属决策 */
const TARGET = "timeWalkerTarget";
/** 一块城里挑一簇留在这座城里的专属决策 */
const SPLIT = "timeWalkerSplit";

/** 建筑的中文名（八边形的说明里用） */
const STRUCTURE_NAME = /** @type {Record<string, string>} */ ({
    workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿", shipyard: "船厂",
});

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 能搬的：自己版图上的建筑（塔楼不算建筑、一格两座的格子上分不清搬哪座，都不列）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]} */
    const movable = (state, seat) => Object.keys(state.hexes).sort().filter((id) => {
        const h = state.hexes[id];
        if (h.structure === null || h.structure.owner !== seat || h.structure.neutral === true || h.structure.outpost === true) return false;
        if (h.structure.type === "tower") return false;
        return h.second === undefined;
    });

    /** 能搬到哪：空置的、自己原生地形的格子（不能落到别人的时间旅行板块/被封锁的格；船厂只能搬到沿河格）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} from
     * @returns {HexId[]} */
    const spotsOf = (state, seat, from) => {
        const isShipyard = state.hexes[from]?.structure?.type === "shipyard";
        return Object.keys(state.hexes).sort().filter((id) => id !== from
            && state.hexes[id].terrain === state.players[seat].homeTerrain
            && kit.engine.occupiedError(state, seat, id) === null
            && (!isShipyard || kit.engine.isCoastal(state, id)));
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
                    "从已经拿过城市奖励片的城市搬走一座建筑以后：剩下的还是连在一起的一簇就无事发生（这座城照旧留着那片城市奖励片）；分成 2 簇以上时，挑一簇算在这座城的范围里，其余的聚落脱开城市、以后可以自己重新建城（够条件当场就能拿新的城市奖励片）。",
                ],
                ...kit.special.common,
                // 派系板左栏中下橙色八边形（750 × 508 角色卡上量得）
                spot: { x: 0.127, y: 0.560, d: 0.195 },
                actions: {
                    // 八边形（一大轮 1 次、占主行动、做完盖叉）：搬自己的一座建筑到一格原生地形上
                    timeWalkerMove: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const froms = movable(state, seat).filter((from) => spotsOf(state, seat, from).length > 0);
                            if (froms.length === 0) return null;
                            return {
                                label: "搬自己的一座建筑到一格原生地形上（一大轮 1 次）",
                                main: true,
                                options: froms.map((hex) => ({ args: { from: hex }, label: `${hex} 上的${STRUCTURE_NAME[state.hexes[hex].structure?.type ?? ""] ?? "建筑"}`, hex })),
                            };
                        },
                        apply(state, seat, args) {
                            if (kit.special.used(state.players[seat])) return { state, events: [] };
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
                    // 从拿过片的城里搬走以后，剩下的分成好几块：挑一簇算在这座城的范围里（其余脱开城市，可以重新建城）
                    [SPLIT]: kit.city.settleDecision(SPLIT, "时空行者："),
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
        const marks = origin.marks;
        const hexes = {
            ...state.hexes,
            [from]: { ...origin, structure: null, marks: undefined },
            [to]: { ...state.hexes[to], structure: { ...building, city: null }, ...(marks !== undefined && marks.length > 0 ? { marks } : {}) },
        };
        let next = kit.special.mark({ ...state, hexes }, seat, true);
        /** @type {GameEvent[]} */
        const events = [
            /** @type {GameEvent} */
            ({ type: "faction", seat, text: `时空行者：${STRUCTURE_NAME[building.type] ?? building.type} 从 ${from} 搬到 ${to}（不算建造，别人不吸能量）` }),
        ];
        const city = typeof building.city === "number" ? next.cities.find((c) => c.id === building.city) : undefined;
        if (city !== undefined) {
            const rest = city.hexes.filter((id) => id !== from);
            const detached = kit.city.detach(next, seat, city, rest, {
                decisionKey: SPLIT, decisionId: `timewalker-split-${seat}-${state.version}`, prefix: "时空行者：",
            });
            next = detached.state;
            events.push(...detached.events);
            // 若要排 timeWalkerSplit，推迟到挑完簇以后再 updateCities，避免落点 to 提前被吸进旧城再被覆盖
            if (detached.ask !== null) {
                return { state: { ...next, pending: [detached.ask, ...next.pending] }, events };
            }
        }
        const settled = kit.engine.updateCities(next, seat);
        return { state: settled.state, events: [...events, ...settled.events] };
    }
}
