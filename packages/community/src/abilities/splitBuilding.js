// @ts-check
// 能力文件：主行动——把自己的一座非中立建筑拆成两座，两座留在同一格。
// 改造家（《DIY种族202612》第 1 页"改造家"；每处不确定的规则都按"秋源 12-17 / 12-18 定的"处理）：
//  - 宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊
//  - 两座在同一格（HexState.second），这一格永久不能再拆分、升级、降级
//  - 两座各算 1 座建筑（组城、按建筑数算分、终局连片都算两座）；吸能时这一格算一块地
//  - 拆分算 2 次建造行动（12-30 定的，和双筑人一样）：发两条"建成"事件，邻居可以吸 2 次能量
//  - 大学拆出学校时排"选能力板块"（和升级成学校一样）
//  - 规划板上没有要拆出来的建筑时不能拆；拆掉的建筑放回规划板

/** @typedef {import("@aoi/engine/aoi").BuildingType} BuildingType */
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
     * 一种建筑拆成哪两座。键是拆之前的那种建筑；值里写在前面的总是能量值高的那座
     * @type {Partial<Record<StructureType, readonly [BuildingType, BuildingType]>>}
     */
    const SPLITS = {
        palace: ["guild", "guild"],
        university: ["school", "workshop"],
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
        shipyard: "船厂", // 船扩：改造家不拆船厂（SPLITS 里没有这一项）
    };

    /**
     * 规划板上还有没有这两座。两座可能是同一种，所以要各自数够
     * @param {GameState} state
     * @param {Seat} seat
     * @param {BuildingType} a
     * @param {BuildingType} b
     */
    const hasSupply = (state, seat, a, b) => {
        const left = state.players[seat].buildingsLeft;
        return a === b ? left[a] >= 2 : left[a] >= 1 && left[b] >= 1;
    };

    /**
     * 这一格能不能拆：自己的、不是中立的、在拆分表里、还没拆过、规划板上有两座
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {readonly [BuildingType, BuildingType] | null}
     */
    const splitPair = (state, seat, hex) => {
        const h = state.hexes[hex];
        if (h === undefined || h.structure === null || h.second !== undefined) return null;
        const s = h.structure;
        if (s.owner !== seat || s.neutral) return null;
        const pair = SPLITS[s.type];
        if (pair === undefined) return null;
        return hasSupply(state, seat, pair[0], pair[1]) ? pair : null;
    };

    /**
     * 现在可以拆的格子，按格子编号排
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    const splittableHexes = (state, seat) =>
        Object.keys(state.hexes).filter((hex) => splitPair(state, seat, hex) !== null).sort();

    return {
        key: "splitBuilding",
        label: "主行动：把你的一座宫殿/大学/学校/行会拆成两座留在同一格（宫殿→2 行会、大学→学校+工坊、学校→行会+工坊、行会→2 工坊）",
        from: "改造家（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "主行动：把你的一座宫殿/大学/学校/行会拆成两座，两座留在同一格",
                    "宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊",
                    "拆过的格子永久不能再拆分、升级、降级",
                    "拆分算 2 次建造行动：邻居可以吸 2 次能量；大学拆成学校时拿一块能力板块",
                    "两座各算 1 座建筑（组城、按建筑数算分、终局连片都算两座）；吸能时这一格算一块地",
                ],
                actions: {
                    split: {
                        list: (state, seat) => {
                            const options = splittableHexes(state, seat).map((hex) => {
                                const from = /** @type {BuildingType} */ (state.hexes[hex].structure?.type);
                                const [a, b] = /** @type {readonly [BuildingType, BuildingType]} */ (SPLITS[from]);
                                return { args: { hex }, label: `${hex}：${NAME[from]} → ${NAME[a]} + ${NAME[b]}`, hex };
                            });
                            return options.length === 0 ? null : { label: "拆开一座建筑", main: true, options };
                        },
                        apply: (state, seat, args) => {
                            const hex = String(/** @type {{ hex: string }} */ (args).hex);
                            const pair = splitPair(state, seat, hex);
                            if (pair === null) throw new Error(`这一格不能拆：${hex}`);
                            const [a, b] = pair;
                            const h = state.hexes[hex];
                            const current = /** @type {Structure} */ (h.structure);
                            // splitPair 成立就说明这座一定在拆分表里，也就是这 5 种建筑之一
                            const from = /** @type {BuildingType} */ (current.type);
                            const p = state.players[seat];
                            // 旧建筑回规划板，两座新的从规划板上拿走（两座可能是同一种，要分两次减）
                            const buildingsLeft = { ...p.buildingsLeft };
                            buildingsLeft[from] += 1;
                            buildingsLeft[a] -= 1;
                            buildingsLeft[b] -= 1;
                            /** @type {Structure} */
                            const first = { ...current, type: a, city: current.city };
                            /** @type {Structure} */
                            const second = { owner: seat, type: b, neutral: false, annex: false, city: current.city };
                            const turn = state.turn === null ? null : { ...state.turn, builtHexes: [...state.turn.builtHexes, hex, hex] };
                            /** @type {GameState} */
                            const next = {
                                ...state,
                                hexes: { ...state.hexes, [hex]: { ...h, structure: first, second } },
                                players: state.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft } : q)),
                                turn,
                            };
                            // 拆分算 2 次建造（12-30 定的）：发两条"建成"事件、建造记录也记两次，邻居可以吸 2 次能量；
                            // 组城靠这些事件重算这一格，两座都会一起归进城市
                            /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                            const events = [
                                { type: "built", seat, hex, structure: a },
                                { type: "built", seat, hex, structure: b },
                                { type: "faction", seat, text: `在 ${hex} 拆开${NAME[from]} → ${NAME[a]} + ${NAME[b]}` },
                            ];
                            // 大学拆出学校：和升级成学校一样，选一张能力板块（插在队列最前面，马上选）
                            if (a === "school" || b === "school") {
                                const options = competencyOptions(next, seat);
                                if (options.length === 0) return { state: next, events };
                                /** @type {GameState["pending"][number]} */
                                const decision = { id: `competency-${state.version}`, seat, kind: "competency", options };
                                return { state: { ...next, pending: [decision, ...next.pending] }, events };
                            }
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
