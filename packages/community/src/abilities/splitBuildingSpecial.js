// @ts-check
// 能力文件：特别版改造家的"拆开一座建筑"（DIY 民间派系的可选能力，不替换原版 splitBuilding）。
//  - 主行动：和原版一样——宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊
//  - 派系特殊行动（每轮一次，占派系板上的八边形）：拆两样原版拆不了的
//      · 船厂 → 2 行会（码头标记留在原地，照旧算这块建筑下面的码头）
//      · 大学 → 1 学校 1 行会（原版是 1 学校 1 工坊）
//  - 其余规则和原版一致：两座留在同一格；这一格永久不能再拆分、升级、降级；拆掉的建筑回规划板、
//    两座从规划板上拿走（要够数）；拆分算 2 次建造（发两条建成事件，邻居可以吸 2 次能量）；
//    两座各算 1 座建筑；拆出学校时排"选能力板块"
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

    /**
     * 主行动能拆的几种：键是拆之前的建筑，值里写在前面的是能量值高的那座
     * @type {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>}
     */
    const SPLITS = {
        palace: ["guild", "guild"],
        university: ["school", "workshop"],
        school: ["guild", "workshop"],
        guild: ["workshop", "workshop"],
    };

    /**
     * 八边形特殊行动额外能拆的两种（大学换成拆出行会；船厂原版拆不了）
     * @type {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>}
     */
    const RITE = {
        shipyard: ["guild", "guild"],
        university: ["school", "guild"],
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
     * 这一格能不能拆：自己的、不是中立的、在 table 里、还没拆过、规划板上有两座
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>} table
     * @returns {{ from: StructureType; pair: readonly [BuildingType, BuildingType] } | null}
     */
    function splitAt(state, seat, hex, table) {
        const h = state.hexes[hex];
        if (h === undefined || h.structure === null || h.second !== undefined) return null;
        const s = h.structure;
        if (s.owner !== seat || s.neutral) return null;
        const pair = table[s.type];
        if (pair === undefined) return null;
        return hasSupply(state, seat, pair[0], pair[1]) ? { from: s.type, pair } : null;
    }

    /**
     * 现在能拆的格子（按编号排）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>} table
     * @returns {{ hex: HexId; from: StructureType; pair: readonly [BuildingType, BuildingType] }[]}
     */
    function splittable(state, seat, table) {
        return Object.keys(state.hexes).sort().flatMap((hex) => {
            const found = splitAt(state, seat, hex, table);
            return found === null ? [] : [{ hex, ...found }];
        });
    }

    /**
     * 真的拆：旧建筑回规划板、两座从规划板拿走，两座写在同一格，发两条"建成"事件
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {{ from: StructureType; pair: readonly [BuildingType, BuildingType] }} spot
     * @param {string} why 事件里写在后面的一句话（"主行动" / "派系特殊行动"）
     */
    function split(state, seat, hex, spot, why) {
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
                text: `${why}：在 ${hex} 拆开${NAME[/** @type {BuildingType} */ (spot.from)]} → ${NAME[a]} + ${NAME[b]}`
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
        label: "特别版改造家：主行动拆宫殿/大学/学校/行会成为两座（同原版）；派系特殊行动（每轮一次）拆 船厂→2 行会（保留码头标记）、大学→1 学校 1 行会",
        from: "改造家（DIY·特别版）",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [
                    "主行动：把你的一座宫殿/大学/学校/行会拆成两座，两座留在同一格",
                    "宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊",
                    "派系特殊行动（每轮一次，占八边形）：船厂 → 2 行会（码头标记留在原地）；大学 → 1 学校 1 行会",
                    "拆过的格子永久不能再拆分、升级、降级",
                    "拆分算 2 次建造行动：邻居可以吸 2 次能量；拆出学校时拿一块能力板块",
                    "两座各算 1 座建筑（组城、按建筑数算分、终局连片都算两座）；吸能时这一格算一块地",
                ],
                ...kit.special.common,
                status(player) {
                    return [{ label: "派系特殊行动", value: kit.special.used(player) ? "这一轮用过了" : "这一轮还能用（拆船厂 / 大学）" }];
                },
                actions: {
                    // 主行动：和原版一样的那几种
                    splitBuilding: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            if (state.turn.mainActionDone) return null;
                            const options = splittable(state, seat, SPLITS).map(({ hex, from, pair }) => ({
                                args: { hex }, label: `${hex}：${nameOf(from)} → ${NAME[pair[0]]} + ${NAME[pair[1]]}`, hex,
                            }));
                            return options.length === 0 ? null : { label: "拆开一座建筑", main: true, options };
                        },
                        apply(state, seat, args) {
                            const hex = String(/** @type {{ hex: string }} */ (args).hex);
                            const spot = splitAt(state, seat, hex, SPLITS);
                            if (spot === null) throw new Error(`这一格不能拆：${hex}`);
                            return split(state, seat, hex, spot, "改造家");
                        },
                    },
                    // 派系特殊行动（每轮一次）：拆船厂（保留码头标记）或把大学拆成 1 学校 1 行会
                    splitBuildingRite: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            if (kit.special.used(state.players[seat])) return null;
                            const options = splittable(state, seat, RITE).map(({ hex, from, pair }) => ({
                                args: { hex }, label: `${hex}：${nameOf(from)} → ${NAME[pair[0]]} + ${NAME[pair[1]]}`, hex,
                            }));
                            return options.length === 0
                                ? null
                                : { label: "派系特殊行动：拆开一座船厂或大学", main: true, options };
                        },
                        apply(state, seat, args) {
                            const p = state.players[seat];
                            if (kit.special.used(p)) return { state, events: [] };
                            const hex = String(/** @type {{ hex: string }} */ (args).hex);
                            const spot = splitAt(state, seat, hex, RITE);
                            if (spot === null) throw new Error(`这一格不能拆：${hex}`);
                            const done = split(state, seat, hex, spot, "改造家（特别版）特殊行动");
                            return { state: kit.special.mark(done.state, seat, true), events: done.events };
                        },
                    },
                },
            };
        },
    };
}
