// @ts-check
// 原子能力：双子标记格收入叠加判定（源自双子精灵 DIY）。
// 开局两座工坊自带侧楼已拆为开局积木 startWorkshopAnnex；基础每轮 2 能量收入改用标准 income 积木。
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

const KEY = "twinElf";
const AT_LEAST_GUILD = ["guild", "school", "university", "palace", "shipyard"];
const AT_LEAST_SCHOOL = ["school", "university"];

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * @param {PlayerState} player
     * @returns {HexId[]}
     */
    const hexesOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
        const list = (/** @type {{ hexes?: unknown }} */ (raw)).hexes;
        if (!Array.isArray(list)) return [];
        return list.filter((/** @type {unknown} */ id) => typeof id === "string").map((/** @type {unknown} */ id) => String(id));
    };

    /**
     * @param {GameState} state
     * @param {HexId} hex
     * @returns {Structure | null}
     */
    const buildingOf = (state, hex) => state.hexes[hex]?.structure ?? null;

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     * @param {string[]} list
     */
    const atLeast = (state, seat, hex, list) => {
        const s = buildingOf(state, hex);
        return s !== null && s.owner === seat && list.includes(s.type);
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    const tiled = (state, seat, hex) => {
        const s = buildingOf(state, hex);
        if (s === null || s.owner !== seat || typeof s.city !== "number") return false;
        const city = state.cities.find((c) => c.id === s.city);
        return city !== undefined && city.tile !== null;
    };

    return {
        key: "twinElfIncome",
        label: "双子标记格收入叠加：开局两座工坊格各放标记豆，两格都到行会 +2 工具、都到学校同门学科 +2 级、都拿城市片 +4 分",
        from: "双子精灵（DIY）",
        category: "income",
        params: [],
        brick() {
            return {
                lines: [
                    "开局两座初始工坊所在的格子各放 1 颗能量豆当作双子标记（豆子跟着格子走）。",
                    "每轮收入叠加判定：两格建筑都至少到行会形态（行会/学校/宫殿/大学/船厂）→ +2 工具；都至少到学校形态（学校/大学）→ 同一门学科前进 2 级；都拿到城市奖励片 → +4 分。",
                ],
                setupDone(state, seat) {
                    /** @type {HexId[]} */
                    const own = Object.keys(state.hexes).sort().filter((id) => {
                        const s = state.hexes[id].structure;
                        return s !== null && s !== undefined && s.owner === seat && s.neutral !== true && s.type === "workshop";
                    }).slice(0, 2);
                    if (own.length === 0) return state;
                    return kit.ext.set(state, seat, KEY, { hexes: own });
                },
                status(player) {
                    const own = hexesOf(player);
                    return [{ label: "双子标记格", value: own.length === 0 ? "开局摆放中" : own.join("、") }];
                },
                roundStart(state, seat) {
                    /** @type {Applied} */
                    let out = { state, events: [] };
                    /** @param {Applied} applied */
                    const add = (applied) => {
                        out = { state: applied.state, events: [...out.events, ...applied.events] };
                    };
                    /** @type {GameEvent[]} */
                    const notes = [];
                    const own = hexesOf(out.state.players[seat]);
                    if (own.length < 2) return out;
                    if (own.every((hex) => atLeast(out.state, seat, hex, AT_LEAST_GUILD))) {
                        add(kit.give(out.state, seat, { tools: 2 }, `brick-${state.version}-${seat}-twinElf-tools`));
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子标记格都到了行会形态，收入 +2 工具" }));
                    }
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
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子标记格都到了学校形态，收入里同一门学科前进 2 级" }));
                    }
                    if (own.every((hex) => tiled(out.state, seat, hex))) {
                        add(kit.give(out.state, seat, { vp: 4 }, `brick-${state.version}-${seat}-twinElf-vp`));
                        notes.push(/** @type {GameEvent} */ ({ type: "faction", seat, text: "双子标记格都拿到了城市奖励片，收入 +4 分" }));
                    }
                    return { state: out.state, events: [...out.events, ...notes] };
                },
            };
        },
    };
}
