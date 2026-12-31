// @ts-check
// 能力文件：占卜师（DIY）。
// 起始 1 经济学 1 法律学学科、4 点能量（记录里填）。
// 特殊行动（占主行动，一大轮里可以做好几次）：把个人供应区里的 1 个学者放到版图上一格
//   可以抵达的、不是自己原生地形的空格上；按这一格改造成自己原生地形要用的铲数付能量（1 铲 2 能量）。
// 新的一个大轮开始时：学者所在的那一格直接变成自己的原生地形（不花铲、不花能量）。
// 自己在这一格建了工坊：学者回到手上（能再用）；别人在这一格建了工坊：学者回到自己的供应区。
// 格子上的学者记在 state.hexes[hex].seer（引擎的学者总数会数它）；玩家身上另记一份格号，只为玩家卡片上显示。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */

/** 玩家身上记的那份格号 */
const LIST = "divinerSeer";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 每 1 把铲子要付几点能量 */
    const POWER_PER_SPADE = 2;
    /** 开局直接放进碗 III 的能量（起始 4 点） */
    const START_POWER = 4;
    /** 七种地形在界面上的名字 */
    const TERRAIN_NAME = {
        desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊", forest: "森林", mountain: "山脉", wasteland: "荒地",
    };
    /** 建筑的中文名（写提示用） */
    /** @type {Record<string, string>} */
    const STRUCTURE_NAME = {
        workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿",
        shipyard: "船厂", tower: "塔楼", monument: "丰碑",
    };

    /**
     * seat 放在版图上的学者在哪几格（照格号排；优先读 ext.divinerSeer，兼容旧存档 hex.seer）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    const seersOf = (state, seat) => {
        /** @type {Set<HexId>} */
        const out = new Set();
        const stored = kit.ext.get(state.players[seat], LIST);
        if (Array.isArray(stored)) {
            for (const hex of stored) if (typeof hex === "string") out.add(hex);
        }
        for (const hex of Object.keys(state.hexes)) {
            if (state.hexes[hex].seer === seat) out.add(hex);
        }
        return [...out].sort();
    };

    /**
     * 这一格上有没有任何人的占卜师学者（新存档查全员 ext.divinerSeer，旧存档查 hex.seer）
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {boolean}
     */
    const anySeerOn = (state, hex) => {
        if (state.hexes[hex]?.seer !== undefined) return true;
        return state.players.some((p) => {
            const stored = kit.ext.get(p, LIST);
            return Array.isArray(stored) && stored.includes(hex);
        });
    };

    /**
     * 更新玩家 ext.divinerSeer（不再写 hex.seer；移除时顺手清掉旧存档遗留的 hex.seer）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId[]} add
     * @param {HexId[]} remove
     */
    const withSeers = (state, seat, add = [], remove = []) => {
        const cur = new Set(seersOf(state, seat));
        for (const hex of remove) cur.delete(hex);
        for (const hex of add) cur.add(hex);
        const list = [...cur].sort();
        let hexes = state.hexes;
        let touched = false;
        for (const hex of remove) {
            if (hexes[hex]?.seer !== seat) continue;
            if (!touched) {
                hexes = { ...state.hexes };
                touched = true;
            }
            const { seer: _seer, ...rest } = hexes[hex];
            hexes[hex] = rest;
        }
        return kit.ext.set(touched ? { ...state, hexes } : state, seat, LIST, list);
    };

    /**
     * 这一格能不能放学者：能就返回要付几点能量，不能返回 null
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {number | null}
     */
    const costOf = (state, seat, hex) => {
        const h = state.hexes[hex];
        if (h === undefined) return null;
        if (h.structure !== null) return null;
        if (anySeerOn(state, hex) || h.chrono !== undefined || h.travel !== undefined) return null;
        if (kit.engine.isHexLocked(state, hex)) return null;
        const home = state.players[seat].homeTerrain;
        if (h.terrain === home) return null; // 已经是自己的原生地形
        if (!kit.engine.isInReach(state, seat, hex) && !kit.engine.shipReachSet(state, seat).has(hex)) return null;
        return kit.engine.terrainDistance(h.terrain, home) * POWER_PER_SPADE;
    };

    return {
        key: "divinerSeer",
        label: "特殊行动（占主行动，一大轮可多次）：把供应区 1 个学者放到可抵达的非原生空格，按改造成自己原生地形的铲数付能量（1 铲 2 能量）；新大轮开始时那格变成你的原生地形；自己在那格建工坊拿回学者，别人建则回你的供应区",
        from: "占卜师（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "开局 1 经济学、1 法律学学科，另有 4 点能量。",
                    "特殊行动（占主行动，一大轮里可以做好几次）：把个人供应区的 1 个学者放到版图上一格可以抵达的、不是自己原生地形的空格上。",
                    `同时按这一格改造成自己原生地形要用的铲数付能量：每 1 铲 ${POWER_PER_SPADE} 点能量。`,
                    "新的一个大轮开始时：放着的学者所在的那一格直接变成自己的原生地形。",
                    "自己在这一格建了工坊：这个学者回到手上；别人在这一格建了工坊：这个学者回到自己的供应区。",
                    "这一格被任何人（中立建筑也算）建上建筑、或者被放了时间旅行板块 / 标记：学者也回到自己的供应区。",
                ],
                modify: {
                    extraScholars(base, { state, player }) {
                        const list = seersOf(state, player.seat);
                        const legacy = list.filter((hex) => state.hexes[hex]?.seer === player.seat).length;
                        return base + (list.length - legacy);
                    },
                },
                // 开局：起始 4 点能量（直接进碗 III；走"获得能量"会先挪进碗 II，那样一点都用不了）
                setupDone(state, seat) {
                    const p = state.players[seat];
                    /** @type {[number, number, number]} */
                    const power = [p.power[0], p.power[1], p.power[2] + START_POWER];
                    return { ...state, players: state.players.map((q) => (q.seat === seat ? { ...q, power } : q)) };
                },
                // 新的大轮开始（发收入之前）：学者所在的格子变成自己的原生地形（被锁定的地形格跳过）
                roundStart(state, seat) {
                    const home = state.players[seat].homeTerrain;
                    const changed = seersOf(state, seat).filter((hex) => state.hexes[hex].terrain !== home && !kit.engine.isHexLocked(state, hex));
                    if (changed.length === 0) return { state, events: [] };
                    const hexes = { ...state.hexes };
                    for (const hex of changed) hexes[hex] = { ...hexes[hex], terrain: home };
                    return {
                        state: { ...state, hexes },
                        events: [{
                            type: "faction", seat,
                            text: `占卜师：学者所在的 ${changed.join("、")} 变成你的原生地形（${TERRAIN_NAME[home]}）`,
                        }],
                    };
                },
                // 谁在这一格动手都要管（不按 step.actor 过滤）：
                //  - 自己在这格建工坊：学者回到手上
                //  - 别人在这格建了任何建筑、谁在这格放了中立建筑、这格被放了时间旅行板块 / 标记：学者回到自己的供应区
                afterMove(state, seat, step) {
                    const mine = seersOf(state, seat);
                    if (mine.length === 0) return { state, events: [] };
                    /** @type {HexId[]} */
                    const own = [];
                    /** @type {Map<HexId, string>} */
                    const back = new Map();
                    for (const e of step.events) {
                        if (e.type === "built") {
                            if (!mine.includes(e.hex)) continue;
                            const s = state.hexes[e.hex]?.structure;
                            const neutral = s?.neutral === true;
                            if (!neutral && e.seat === seat && e.structure === "workshop") {
                                own.push(e.hex);
                                continue;
                            }
                            back.set(e.hex, neutral
                                ? "中立建筑"
                                : `${e.seat === seat ? "你" : "别人"}建了${STRUCTURE_NAME[e.structure] ?? e.structure}`);
                            continue;
                        }
                        if (e.type === "chronoPlaced" || e.type === "travelMarkPlaced") {
                            if (!mine.includes(e.hex)) continue;
                            back.set(e.hex, e.type === "chronoPlaced" ? "时间旅行板块" : "时间旅行标记");
                        }
                    }
                    // 一格两座（改造家、双筑人）会连报两次 built，同一格只算一次，不然学者会凭空多出来
                    const ownUnique = [...new Set(own)];
                    for (const hex of ownUnique) back.delete(hex);
                    // 兜底：若其他派系通过移动建筑（如时间行者）等无标准 built 事件的路径占据了学者格，也立刻把学者退回供应区
                    for (const hex of mine) {
                        if (ownUnique.includes(hex) || back.has(hex)) continue;
                        const h = state.hexes[hex];
                        if (h === undefined) continue;
                        if (h.structure !== null) back.set(hex, STRUCTURE_NAME[h.structure.type] ?? h.structure.type);
                        else if (h.chrono !== undefined) back.set(hex, "时间旅行板块");
                        else if (h.travel !== undefined) back.set(hex, "时间旅行标记");
                    }
                    if (ownUnique.length === 0 && back.size === 0) return { state, events: [] };
                    let next = withSeers(state, seat, [], [...ownUnique, ...back.keys()]);
                    const player = next.players[seat];
                    next = {
                        ...next,
                        players: next.players.map((q) => (q.seat === seat ? {
                            ...player,
                            scholars: player.scholars + ownUnique.length,
                            scholarsInSupply: player.scholarsInSupply + back.size,
                        } : q)),
                    };
                    /** @type {GameEvent[]} */
                    const events = [];
                    if (ownUnique.length > 0) events.push({ type: "faction", seat, text: `占卜师：你在 ${ownUnique.join("、")} 建了工坊，学者回到手上` });
                    for (const [hex, why] of back) {
                        events.push({ type: "faction", seat, text: `占卜师：${hex} 上放了${why}，学者回到你的供应区` });
                    }
                    return { state: next, events };
                },
                actions: {
                    divinerSeer: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (p.scholarsInSupply < 1) return null; // 供应区里没有学者
                            /** @type {import("@aoi/engine/aoi").FactionActionOption[]} */
                            const options = [];
                            for (const hex of Object.keys(state.hexes).sort()) {
                                const cost = costOf(state, seat, hex);
                                if (cost === null) continue;
                                if (kit.pay(state, seat, { power: cost }) === null) continue; // 能量不够
                                const from = state.hexes[hex].terrain;
                                const spades = cost / POWER_PER_SPADE;
                                options.push({
                                    args: { hex }, hex,
                                    label: `放 1 个学者到 ${hex}（${TERRAIN_NAME[from]}→${TERRAIN_NAME[p.homeTerrain]}，${spades} 铲：${cost} 能量）`,
                                });
                            }
                            if (options.length === 0) return null;
                            return {
                                label: "把 1 个学者放到版图上（按铲数付能量，新大轮开始时那格变成你的原生地形）",
                                main: true,
                                options,
                            };
                        },
                        apply(state, seat, args) {
                            const asked = /** @type {{ hex?: unknown }} */ (args || {});
                            const hex = typeof asked.hex === "string" ? /** @type {HexId} */ (asked.hex) : null;
                            if (hex === null) return { state, events: [] };
                            const p = state.players[seat];
                            if (p.scholarsInSupply < 1) return { state, events: [] };
                            const cost = costOf(state, seat, hex);
                            if (cost === null) return { state, events: [] };
                            const paid = kit.pay(state, seat, { power: cost });
                            if (paid === null) return { state, events: [] };
                            let next = withSeers(paid.state, seat, [hex], []);
                            const after = next.players[seat];
                            next = {
                                ...next,
                                players: next.players.map((q) => (q.seat === seat ? { ...q, scholarsInSupply: after.scholarsInSupply - 1 } : q)),
                            };
                            const from = state.hexes[hex].terrain;
                            return {
                                state: next,
                                events: [
                                    ...paid.events,
                                    {
                                        type: "faction", seat,
                                        text: `占卜师：学者放到 ${hex}（${TERRAIN_NAME[from]}，付 ${cost} 能量）；新的大轮开始时这格变成 ${TERRAIN_NAME[p.homeTerrain]}`,
                                    },
                                ],
                            };
                        },
                    },
                },
                status(player) {
                    const stored = kit.ext.get(player, LIST);
                    const list = Array.isArray(stored) ? stored.filter((hex) => typeof hex === "string") : [];
                    return [{
                        label: "版图上的学者",
                        value: list.length === 0 ? "没有（用特殊行动放）" : list.join("、"),
                    }];
                },
            };
        },
    };
}
