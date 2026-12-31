// @ts-check
// 能力文件：双子精灵（DIY）。
//  - 开局：两个工坊各自直接带 1 个侧楼（已放好，不花附楼名额）；这 2 座工坊所在的格子各放 1 颗自己的能量豆（作标记，跟着格子走）
//  - 收入：叠加四项
//      · 每轮 2 点能量
//      · 两颗豆所在的格子上，建筑都到了"行会形态"（至少是行会 / 学校 / 宫殿 / 大学 / 船厂）→ 另外 2 工具
//      · 两颗豆所在的格子上，建筑都到了"学校形态"（至少是学校 / 大学）→ 另外让同一门学科前进 2 级
//      · 两颗豆所在的格子上的建筑都拿到了城市奖励片 → 另外 4 分
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/** 自己的数据记在玩家身上的这个名字下面：两颗豆在哪两格 */
const KEY = "twinElf";
/** 到了行会形态的建筑（至少是行会） */
const AT_LEAST_GUILD = ["guild", "school", "university", "palace", "shipyard"];
/** 到了学校形态的建筑（至少是学校） */
const AT_LEAST_SCHOOL = ["school", "university"];

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 记下来的那两格（老存档没有就当没摆过）
     * @param {PlayerState} player
     * @returns {HexId[]} */
    const hexesOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
        const list = (/** @type {{ hexes?: unknown }} */ (raw)).hexes;
        if (!Array.isArray(list)) return [];
        return list.filter((/** @type {unknown} */ id) => typeof id === "string").map((/** @type {unknown} */ id) => String(id));
    };

    /**
     * 这一格现在的主建筑（没有就是 null）
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {Structure | null} */
    const buildingOf = (state, hex) => state.hexes[hex]?.structure ?? null;

    /**
     * 这一格上的建筑够不够"至少是这种"（必须是 seat 自己的建筑）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {string[]} list
     * @returns {boolean} */
    const atLeast = (state, seat, hex, list) => {
        const s = buildingOf(state, hex);
        return s !== null && s.owner === seat && list.includes(s.type);
    };

    /**
     * 这一格的建筑拿到了城市奖励片没有（必须是 seat 自己的建筑）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @returns {boolean} */
    const tiled = (state, seat, hex) => {
        const s = buildingOf(state, hex);
        if (s === null || s.owner !== seat || typeof s.city !== "number") return false;
        const city = state.cities.find((c) => c.id === s.city);
        return city !== undefined && city.tile !== null;
    };

    return {
        key: "twinElf",
        label: "开局两座工坊各带 1 个侧楼、各放 1 颗豆；收入叠加：2 能量，两格都到行会 +2 工具，都到学校同一门学科 +2 级，都拿到城市奖励片 +4 分",
        from: "双子精灵（DIY）",
        category: "income",
        params: [],
        brick() {
            return {
                lines: [
                    "开局：两个工坊各自直接带 1 个侧楼（已经放好了）；这 2 座工坊所在的格子各放 1 颗能量豆当作标记（豆子跟着格子走）",
                    "收入：每轮另外得到 2 点能量",
                    "收入：这两颗豆所在的格子上，建筑都到了行会形态（至少是行会、学校、宫殿、大学、船厂）→ 另外得到 2 工具",
                    "收入：这两颗豆所在的格子上，建筑都到了学校形态（至少是学校、大学）→ 另外让同一门学科前进 2 级",
                    "收入：这两颗豆所在格子上的建筑都拿到了城市奖励片 → 另外得到 4 分",
                    "上面四项同时判定、同时结算",
                ],
                // 开局摆放结束：给两座工坊挂上侧楼、在它们的格子上放豆
                setupDone(state, seat) {
                    /** @type {HexId[]} */
                    const own = Object.keys(state.hexes).sort().filter((id) => {
                        const s = state.hexes[id].structure;
                        return s !== null && s !== undefined && s.owner === seat && s.neutral !== true
                            && s.type === "workshop" && s.annex !== true;
                    }).slice(0, 2);
                    if (own.length === 0) return state;
                    const hexes = { ...state.hexes };
                    for (const id of own) {
                        const h = hexes[id];
                        hexes[id] = { ...h, structure: { ...(/** @type {Structure} */ (h.structure)), annex: true } };
                    }
                    const beans = [...(state.beans ?? []), ...own.map((hex) => ({ seat, hex }))];
                    return kit.ext.set({ ...state, hexes, beans }, seat, KEY, { hexes: own });
                },
                status(player) {
                    const own = hexesOf(player);
                    return [{ label: "双子标记格", value: own.length === 0 ? "开局摆放中" : own.join("、") }];
                },
                // 收入：四项叠加
                roundStart(state, seat) {
                    /** @type {Applied} */
                    let out = { state, events: [] };
                    /** @param {Applied} applied */
                    const add = (applied) => {
                        out = { state: applied.state, events: [...out.events, ...applied.events] };
                    };
                    /** @type {GameEvent[]} */
                    const notes = [];
                    // 每轮 2 点能量（发收入之前给，和机械师一样）
                    add(kit.give(out.state, seat, { power: 2 }, `brick-${state.version}-${seat}-twinElf-power`));
                    const own = hexesOf(out.state.players[seat]);
                    if (own.length < 2) return { state: out.state, events: [...out.events, ...notes] };
                    // 行会形态：两格上的建筑都至少是行会 / 学校 / 宫殿 / 大学 / 船厂
                    if (own.every((hex) => atLeast(out.state, seat, hex, AT_LEAST_GUILD))) {
                        add(kit.give(out.state, seat, { tools: 2 }, `brick-${state.version}-${seat}-twinElf-tools`));
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子精灵：两格都到了行会形态，收入 +2 工具" }));
                    }
                    // 学校形态：两格上的建筑都至少是学校 / 大学 → 同一门学科前进 2 级（一条决策，不是两条 1 级）
                    if (own.every((hex) => atLeast(out.state, seat, hex, AT_LEAST_SCHOOL))) {
                        out = {
                            state: {
                                ...out.state,
                                pending: [
                                    { id: `brick-${state.version}-${seat}-twinElf-levels`, seat, kind: "scienceLevels", levels: 2 },
                                    ...out.state.pending,
                                ],
                            },
                            events: out.events,
                        };
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子精灵：两格都到了学校形态，收入里同一门学科前进 2 级" }));
                    }
                    // 城市奖励片：两格上的建筑都拿到了城市奖励片 → 4 分
                    if (own.every((hex) => tiled(out.state, seat, hex))) {
                        add(kit.give(out.state, seat, { vp: 4 }, `brick-${state.version}-${seat}-twinElf-vp`));
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子精灵：两格都拿到了城市奖励片，收入 +4 分" }));
                    }
                    return { state: out.state, events: [...out.events, ...notes] };
                },
            };
        },
    };
}
