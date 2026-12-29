// @ts-check
// 能力文件：赏金猎人（DIY）。
//  - 开局 1 枚赏金标记（用 X 标记表示，数量显示在玩家卡片上）
//  - 持续效果：每拿到 1 块能力板块，得 1 枚赏金标记
//  - 快速行动（不占主行动，一回合同一项只能开一次，开了这一大轮里一直有效）：
//      花 1 枚标记，本轮里三选一：每建 1 座工坊得 2 金币 / 每建 1 座行会得 1 工具 /
//      每次放学者升学科多升 1 级（常驻学者、退回供应区让任选学科前进的都算）
//  - 每一项在一个大轮里最多花 1 枚（三项可以同时开着）；新的一个大轮开始时清空
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */

/** 赏金标记数记在玩家身上的这个 key */
const MARKERS = "bountyHunterMarkers";
/** 这一大轮已经开着的效果记在这里（每项一个布尔） */
const ACTIVE = "bountyHunterActive";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 三项效果：开一次要 1 枚标记，管这一整个大轮 */
    const EFFECTS = [
        { what: "workshopCoins", text: "每建 1 座工坊得 2 金币", long: "本轮每建 1 座工坊（含免费建的、白色工坊）得 2 金币" },
        { what: "guildTools", text: "每建 1 座行会得 1 工具", long: "本轮每建 1 座行会（含升级成的、学校变回行会的）得 1 工具" },
        { what: "scholarLevel", text: "放学者升学科多升 1 级", long: "本轮每次放学者升学科，多升 1 级（放到学者格、退回供应区任选学科都算）" },
    ];
    /** 一块能力板块给几枚 */
    const PER_COMPETENCY = 1;
    /** 开局给几枚 */
    const START_MARKERS = 1;
    /** 开一项要花几枚 */
    const COST = 1;

    /**
     * 现在有几枚赏金标记
     * @param {PlayerState} player
     * @returns {number}
     */
    const markersOf = (player) => {
        const n = kit.ext.get(player, MARKERS);
        return typeof n === "number" && n > 0 ? Math.floor(n) : 0;
    };

    /**
     * 这一大轮开着的效果
     * @param {PlayerState} player
     * @returns {Record<string, boolean>}
     */
    const activeOf = (player) => {
        const raw = kit.ext.get(player, ACTIVE);
        /** @type {Record<string, boolean>} */
        const out = {};
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
        for (const [key, on] of Object.entries(raw)) if (on === true) out[key] = true;
        return out;
    };

    /**
     * 把标记数改成 n
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} n
     */
    const withMarkers = (state, seat, n) => kit.ext.set(state, seat, MARKERS, Math.max(0, n));

    /**
     * 记上这一大轮开了哪一项
     * @param {GameState} state
     * @param {Seat} seat
     * @param {string[]} keys
     */
    const withActive = (state, seat, keys) => {
        /** @type {Record<string, boolean>} */
        const next = {};
        for (const key of keys) next[key] = true;
        return kit.ext.set(state, seat, ACTIVE, next);
    };

    return {
        key: "bountyHunter",
        label: "开局 1 枚赏金标记；每拿 1 块能力板块得 1 枚；快速行动花 1 枚，本轮里：每建工坊得 2 金币 / 每建行会得 1 工具 / 放学者升学科多升 1 级（每项每大轮最多 1 枚）",
        from: "赏金猎人（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "开局有 1 枚赏金标记（X）。每拿到 1 块能力板块，得 1 枚",
                    `快速行动（不占主行动，一回合同一项只能开一次）：花 ${COST} 枚赏金标记，本轮里三选一——`,
                    "① 每建 1 座工坊得 2 金币；② 每建 1 座行会得 1 工具；③ 每次放学者升学科，多升 1 级",
                    "每一项在一个大轮里最多花 1 枚，三项可以同时开着；新的一个大轮开始时全部清空",
                ],
                // 开局：1 枚标记
                setupDone(state, seat) {
                    return withMarkers(state, seat, START_MARKERS);
                },
                status(player) {
                    const markers = markersOf(player);
                    const active = activeOf(player);
                    const on = EFFECTS.filter((e) => active[e.what] === true).map((e) => e.text);
                    return [
                        { label: "赏金标记", value: `${markers} 枚（X）` },
                        { label: "本轮已开", value: on.length === 0 ? "还没开（花 1 枚标记开一项）" : on.join("；") },
                    ];
                },
                // 新的一大轮：开着的效果全部清空
                roundStart(state, seat) {
                    return { state: kit.ext.set(state, seat, ACTIVE, {}), events: [] };
                },
                modify: {
                    // ③ 放学者升学科多升 1 级（常驻学者、退回供应区都走这一处）
                    scholarLevels: (base, ctx) => (activeOf(ctx.player).scholarLevel === true ? base + 1 : base),
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameState} */
                    let next = state;
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @param {Applied} result */
                    const merge = (result) => {
                        next = result.state;
                        events.push(...result.events);
                    };
                    // 拿到能力板块：得 1 枚
                    let gained = 0;
                    for (const e of step.events) {
                        if (e.type === "tileTaken" && e.kind === "competency" && e.seat === seat) gained += PER_COMPETENCY;
                    }
                    if (gained > 0) {
                        next = withMarkers(next, seat, markersOf(next.players[seat]) + gained);
                        events.push({ type: "faction", seat, text: `拿到能力板块：得 ${gained} 枚赏金标记` });
                    }
                    // ① 建工坊得 2 金币；② 建行会得 1 工具（升级成的行会、学校变回行会也算，照回合计分板块的算法）
                    const active = activeOf(next.players[seat]);
                    let coins = 0;
                    let tools = 0;
                    for (const e of step.events) {
                        if (e.type === "built" && e.seat === seat && e.structure === "workshop" && active.workshopCoins === true) coins += 2;
                        if (active.guildTools !== true) continue;
                        if (e.type === "built" && e.seat === seat && e.structure === "guild") tools += 1;
                        else if ((e.type === "upgraded" || e.type === "downgraded") && e.seat === seat && e.to === "guild") tools += 1;
                    }
                    if (coins > 0) {
                        merge(kit.give(next, seat, { coins }, `brick-${state.version}-bountyCoins`));
                        events.push({ type: "faction", seat, text: `建工坊：赏金 +${coins} 金币` });
                    }
                    if (tools > 0) {
                        merge(kit.give(next, seat, { tools }, `brick-${state.version}-bountyTools`));
                        events.push({ type: "faction", seat, text: `建行会：赏金 +${tools} 工具` });
                    }
                    return { state: next, events };
                },
                actions: {
                    bountySpend: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (markersOf(p) < COST) return null;
                            const active = activeOf(p);
                            /** @type {import("@aoi/engine/aoi").FactionActionOption[]} */
                            const options = [];
                            for (const effect of EFFECTS) {
                                if (active[effect.what] === true) continue; // 这一大轮已经开过这一项
                                options.push({ args: { what: effect.what }, label: `花 ${COST} 枚赏金标记：${effect.long}` });
                            }
                            if (options.length === 0) return null;
                            return { label: "花 1 枚赏金标记，开一项本轮一直有效的赏金", main: false, options };
                        },
                        apply(state, seat, args) {
                            const asked = /** @type {{ what?: string }} */ (args || {});
                            const p = state.players[seat];
                            if (markersOf(p) < COST) return { state, events: [] };
                            const effect = EFFECTS.find((e) => e.what === asked.what);
                            if (effect === undefined) return { state, events: [] };
                            const active = activeOf(p);
                            if (active[effect.what] === true) return { state, events: [] };
                            /** @type {GameState} */
                            let next = withMarkers(state, seat, markersOf(state.players[seat]) - COST);
                            next = withActive(next, seat, [...Object.keys(active), effect.what]);
                            return {
                                state: next,
                                events: [{
                                    type: "faction", seat,
                                    text: `花 ${COST} 枚赏金标记：${effect.long}（这一大轮有效）`,
                                }],
                            };
                        },
                    },
                },
            };
        },
    };
}
