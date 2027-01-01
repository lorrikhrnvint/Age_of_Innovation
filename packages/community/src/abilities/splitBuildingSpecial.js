// @ts-check
// 能力文件：特别版改造家的"拆开一座建筑"（《大创造时代》DIY 民间派系的可选能力，不替换原版 splitBuilding）。
//  - 只有一条路：派系特殊行动（八边形，一轮一次，算 1 次主行动，做完放 X 片）——
//    把某一格里的 1 座建筑拆成 2 座，两座都留在这一格里；这一格有两座建筑以后就不能再拆。
//    宫殿 → 2 行会；船厂 → 2 行会（码头标记留在原地）；大学 → 1 学校 1 行会；学校 → 1 行会 1 工坊；行会 → 2 工坊
//  - 配套规则照原版改造家：拆掉的回规划板、两座从规划板拿走（要够数）；这一格永久不能再升级、降级；
//    算 2 次建造（发两条建成事件，邻居可以吸 2 次能量）；拆出学校时排"选能力板块"；附楼不算建筑
//  - 八边形热区与改造家卡面同一位置（左上角那个橙色八边形）
/** @typedef {import("@aoi/engine/aoi").BuildingType} BuildingType */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */
/** @typedef {import("@aoi/engine/aoi").StructureType} StructureType */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { competencyOptions } = kit.engine;

    /** 键是拆之前的建筑，值里写在前面的是能量值高的那座 @type {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>} */
    const SPLITS = {
        palace: ["guild", "guild"],
        shipyard: ["guild", "guild"],
        university: ["school", "guild"],
        school: ["guild", "workshop"],
        guild: ["workshop", "workshop"],
    };

    /** @type {Record<BuildingType, string>} */
    const NAME = {
        workshop: "工坊",
        guild: "行会",
        school: "学校",
        university: "大学",
        palace: "宫殿",
        shipyard: "船厂",
    };

    /**
     * 建筑种类的中文名（StructureType 比 BuildingType 宽，取不到就退回原字符串）
     * @param {StructureType} type
     */
    function nameOf(type) {
        return NAME[/** @type {BuildingType} */ (type)] ?? type;
    }

    /**
     * 规划板上还有没有这两座（两座可能是同一种，各自要数够）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {BuildingType} a
     * @param {BuildingType} b
     */
    function hasSupply(state, seat, a, b) {
        const left = state.players[seat].buildingsLeft;
        return a === b ? left[a] >= 2 : left[a] >= 1 && left[b] >= 1;
    }

    /**
     * 这一格能不能拆：只有一座（附楼不算建筑）、是自己的、不是中立的、在拆分表里、规划板上有两座
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {{ from: StructureType; pair: readonly [BuildingType, BuildingType] } | null}
     */
    function splitAt(state, seat, hex) {
        const h = state.hexes[hex];
        if (h === undefined || h.structure === null || h.second !== undefined) return null;
        const s = h.structure;
        if (s.owner !== seat || s.neutral || s.annex) return null;
        const pair = SPLITS[s.type];
        if (pair === undefined) return null;
        return hasSupply(state, seat, pair[0], pair[1]) ? { from: s.type, pair } : null;
    }

    /**
     * 真的拆：旧建筑回规划板、两座从规划板拿走，两座写在同一格，发两条"建成"事件
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {{ from: StructureType; pair: readonly [BuildingType, BuildingType] }} spot
     */
    function split(state, seat, hex, spot) {
        const [a, b] = spot.pair;
        const h = state.hexes[hex];
        const current = /** @type {Structure} */ (h.structure);
        const p = state.players[seat];
        const buildingsLeft = { ...p.buildingsLeft };
        buildingsLeft[/** @type {BuildingType} */ (spot.from)] += 1;
        buildingsLeft[a] -= 1;
        buildingsLeft[b] -= 1;
        /** @type {Structure} */
        const first = { ...current, type: a, city: current.city };
        /** @type {Structure} */
        const second = { owner: seat, type: b, neutral: false, annex: false, city: current.city };
        const turn = state.turn === null ? null : { ...state.turn, builtHexes: [...state.turn.builtHexes, hex, hex] };
        /** @type {GameState} */
        let next = {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, structure: first, second } },
            players: state.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft } : q)),
            turn,
        };
        /** @type {GameEvent[]} */
        const events = [
            { type: "built", seat, hex, structure: a },
            { type: "built", seat, hex, structure: b },
            {
                type: "faction",
                seat,
                text: `在 ${hex} 拆开${nameOf(spot.from)} → ${NAME[a]} + ${NAME[b]}`
                    + (spot.from === "shipyard" ? "（码头标记留在原地）" : ""),
            },
        ];
        // 拆出学校：和升级成学校一样，选一张能力板块（插在队列最前面，马上选）
        if (a === "school" || b === "school") {
            const options = competencyOptions(next, seat);
            if (options.length > 0) {
                /** @type {GameState["pending"][number]} */
                const decision = { id: `competency-${state.version}`, seat, kind: "competency", options };
                next = { ...next, pending: [decision, ...next.pending] };
            }
        }
        return { state: next, events };
    }

    return {
        key: "splitBuildingSpecial",
        label: "特别版改造家：派系特殊行动（八边形，一轮一次，算 1 次主行动）把一格里的 1 座建筑拆成 2 座——宫殿→2 行会、船厂→2 行会（保留码头）、大学→1 学校 1 行会、学校→1 行会 1 工坊、行会→2 工坊",
        from: "改造家（DIY·特别版）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                // 八边形热区：和改造家卡面同一处（左上角橙色八边形）
                spot: { x: 0.135, y: 0.287, d: 0.187 },
                lines: [
                    "派系特殊行动（一轮一次，算 1 次主行动，做完放 X 片）：把一格里的 1 座建筑拆成 2 座，两座都留在这一格",
                    "宫殿 → 2 行会；船厂 → 2 行会（码头标记留在原地）；大学 → 1 学校 1 行会；学校 → 1 行会 1 工坊；行会 → 2 工坊",
                    "这一格有两座建筑以后就不能再拆；拆过的格子永久不能再升级、降级",
                    "拆分算 2 次建造行动：邻居可以吸 2 次能量；拆出学校时拿一块能力板块",
                    "两座各算 1 座建筑（组城、按建筑数算分、终局连片都算两座）；吸能时这一格算一块地",
                ],
                ...kit.special.common,
                status(player) {
                    return [{ label: "派系特殊行动", value: kit.special.used(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                actions: {
                    splitBuildingRite: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            if (kit.special.used(state.players[seat])) return null;
                            const options = Object.keys(state.hexes).sort().flatMap((hex) => {
                                const found = splitAt(state, seat, hex);
                                if (found === null) return [];
                                const [a, b] = found.pair;
                                return [{ args: { hex }, label: `${hex}：${nameOf(found.from)} → ${NAME[a]} + ${NAME[b]}`, hex }];
                            });
                            return options.length === 0 ? null : { label: "拆开一座建筑", main: true, options };
                        },
                        apply(state, seat, args) {
                            const p = state.players[seat];
                            if (kit.special.used(p)) return { state, events: [] };
                            const hex = String(/** @type {{ hex: string }} */ (args).hex);
                            const found = splitAt(state, seat, hex);
                            if (found === null) throw new Error(`这一格不能拆：${hex}`);
                            const done = split(state, seat, hex, found);
                            return { state: kit.special.mark(done.state, seat, true), events: done.events };
                        },
                    },
                },
            };
        },
    };
}
