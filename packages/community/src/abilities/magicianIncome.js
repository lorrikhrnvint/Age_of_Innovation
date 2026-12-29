// @ts-check
// 能力文件：魔术师（DIY）——没有初始学科。
// 收入：任选 1 门学科前进 1 级；这一大轮的行动阶段按选的学科拿一个持续效果：
//  - 经济学：拿能力板块时，多 1 本该板块那一列学科的书 + 该学科 1 级
//  - 法律学：建临河工坊时得 2 分 1 金币
//  - 工程学：每用 1 把铲子得 1 能量 2 金币
//  - 医学：做公共能量行动少花 1 能量，并得 2 分
// 效果只管这一整个大轮：新的大轮开始时清掉，收入里重新选。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */

/** 这一大轮选了哪门学科：{ round, discipline } */
const PICK = "magicianIncomePick";
/** 收入时选学科的专属决策 */
const DECISION = "magicianIncome";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 四门学科各自的效果（学科名用引擎的键） */
    /** @type {{ discipline: Discipline; name: string; short: string }[]} */
    const EFFECTS = [
        { discipline: "banking", name: "经济学", short: "拿能力板块时多 1 本该学科的书 + 该学科 1 级" },
        { discipline: "law", name: "法律学", short: "建临河工坊时得 2 分 1 金币" },
        { discipline: "engineering", name: "工程学", short: "每用 1 把铲子得 1 能量 2 金币" },
        { discipline: "medicine", name: "医学", short: "做公共能量行动少花 1 能量、得 2 分" },
    ];

    /**
     * 这一大轮选的学科（没选、或者还是上一轮的，都返回 null）
     * @param {GameState} state
     * @param {PlayerState} player
     * @returns {string | null}
     */
    const pickOf = (state, player) => {
        const stored = kit.ext.get(player, PICK);
        if (stored === null || typeof stored !== "object" || Array.isArray(stored)) return null;
        const round = Number(/** @type {{ round?: unknown }} */ (stored).round);
        const discipline = /** @type {{ discipline?: unknown }} */ (stored).discipline;
        if (round !== state.round) return null; // 上一轮的选法已经过期
        return typeof discipline === "string" ? discipline : null;
    };

    /**
     * 记上这一大轮选的学科
     * @param {GameState} state
     * @param {Seat} seat
     * @param {string | null} discipline
     */
    const withPick = (state, seat, discipline) => kit.ext.set(state, seat, PICK, { round: state.round, discipline });

    /**
     * 给 seat 1 本某门学科的书（颜色是定死的，不是任选）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {string} discipline
     */
    const giveBook = (state, seat, discipline) => {
        const p = state.players[seat];
        const gained = kit.engine.gainResources(p, { books: { [discipline]: 1 } });
        return {
            state: { ...state, players: state.players.map((q) => (q.seat === seat ? gained.player : q)) },
            events: /** @type {GameEvent[]} */ ([{ type: "resources", seat, delta: { books: { [discipline]: 1 } }, reason: "faction" }]),
        };
    };

    return {
        key: "magicianIncome",
        label: "没有初始学科。收入任选 1 门学科 +1 级，这一大轮：经济学＝拿能力板块多 1 本该学科书 + 1 级；法律学＝临河工坊 2 分 1 金币；工程学＝1 铲 1 能量 2 金币；医学＝公共能量行动少花 1 能量、2 分",
        from: "魔术师（DIY）",
        category: "income",
        params: [],
        brick() {
            return {
                lines: [
                    "没有初始学科。",
                    "收入：任选 1 门学科前进 1 级，并决定这一大轮的效果（按选的那门学科）：",
                    "经济学：拿能力板块时，多 1 本该板块那一列学科的书，那门学科再多进 1 级。",
                    "法律学：建临河工坊时得 2 分 1 金币。",
                    "工程学：每用 1 把铲子得 1 能量 2 金币。",
                    "医学：做公共能量行动时少花 1 能量，并得 2 分。",
                    "效果只管这一整个大轮，新的大轮开始时清掉、收入里重新选。",
                ],
                // 每轮开始（发收入之前）：清掉上一轮的，排一个"收入选哪门学科"的决策
                roundStart(state, seat) {
                    const cleared = withPick(state, seat, null);
                    return {
                        state: {
                            ...cleared,
                            pending: [{
                                id: `brick-${state.version}-r${state.round}-magician-${seat}`,
                                seat, kind: "faction", key: DECISION, data: { round: state.round },
                            }, ...cleared.pending],
                        },
                        events: [],
                    };
                },
                decisions: {
                    [DECISION]: {
                        title: "收入：任选 1 门学科前进 1 级（这一大轮按它拿效果）",
                        choices() {
                            return EFFECTS.map((e) => ({ value: { discipline: e.discipline }, label: `${e.name} +1 级：${e.short}` }));
                        },
                        apply(state, seat, decision, value) {
                            const asked = /** @type {{ discipline?: unknown }} */ (value ?? {});
                            const effect = EFFECTS.find((e) => e.discipline === asked.discipline);
                            if (effect === undefined) throw new Error("要挑一门学科");
                            const advanced = kit.engine.advanceScience(state, seat, effect.discipline, 1);
                            const next = withPick(advanced.state, seat, effect.discipline);
                            return {
                                state: next,
                                events: [
                                    ...advanced.events,
                                    { type: "faction", seat, text: `魔术师：收入选${effect.name}，这一大轮——${effect.short}` },
                                ],
                            };
                        },
                    },
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    const pick = pickOf(state, state.players[seat]);
                    if (pick === null) return { state, events: [] };
                    /** @type {GameState} */
                    let next = state;
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @param {Applied} result */
                    const merge = (result) => {
                        next = result.state;
                        events.push(...result.events);
                    };
                    // 经济学：拿能力板块时多 1 本该板块那一列学科的书 + 该学科 1 级
                    if (pick === "banking") {
                        for (const e of step.events) {
                            if (e.type !== "tileTaken" || e.kind !== "competency" || e.seat !== seat) continue;
                            const at = kit.engine.competencyPosition(next, /** @type {import("@aoi/engine/aoi").CompetencyId} */ (e.tile));
                            const book = giveBook(next, seat, at.discipline);
                            merge(book);
                            const levels = kit.engine.advanceScience(next, seat, at.discipline, 1);
                            merge(levels);
                            events.push({ type: "faction", seat, text: `魔术师（经济学）：多 1 本${at.discipline === "banking" ? "经济学" : kit.science.label[at.discipline]}的书，那门学科再多 1 级` });
                        }
                    }
                    // 法律学：建临河工坊得 2 分 1 金币
                    if (pick === "law") {
                        const geo = kit.engine.geometryOf(next);
                        let riverside = 0;
                        for (const e of step.events) {
                            if (e.type !== "built" || e.seat !== seat || e.structure !== "workshop") continue;
                            if (kit.engine.isRiverside(geo, e.hex)) riverside += 1;
                        }
                        if (riverside > 0) {
                            merge(kit.give(next, seat, { vp: 2 * riverside, coins: riverside }, `brick-${state.version}-magicianRiver`));
                            events.push({ type: "faction", seat, text: `魔术师（法律学）：临河工坊 ${riverside} 座，得 ${2 * riverside} 分 ${riverside} 金币` });
                        }
                    }
                    // 工程学：每用 1 把铲子得 1 能量 2 金币
                    if (pick === "engineering") {
                        let spades = 0;
                        for (const e of step.events) {
                            if (e.type !== "terraformed" || e.seat !== seat) continue;
                            spades += e.spades ?? kit.engine.terrainDistance(e.from, e.to);
                        }
                        if (spades > 0) {
                            merge(kit.give(next, seat, { power: spades, coins: 2 * spades }, `brick-${state.version}-magicianSpade`));
                            events.push({ type: "faction", seat, text: `魔术师（工程学）：用了 ${spades} 把铲子，得 ${spades} 能量 ${2 * spades} 金币` });
                        }
                    }
                    return { state: next, events };
                },
                modify: {
                    // 医学：做公共能量行动少花 1 能量，并得 2 分（别的派系没有一点效果时不加）
                    powerActionCost: (base, ctx) => (pickOf(ctx.state, ctx.player) === "medicine"
                        ? { power: Math.max(0, base.power - 1), vp: base.vp + 2 }
                        : base),
                },
                status(player) {
                    const stored = kit.ext.get(player, PICK);
                    const discipline = stored !== null && typeof stored === "object" && !Array.isArray(stored)
                        ? /** @type {{ discipline?: unknown }} */ (stored).discipline : null;
                    const effect = EFFECTS.find((e) => e.discipline === discipline);
                    return [{ label: "本轮学科", value: effect === undefined ? "还没选（收入时选）" : `${effect.name}：${effect.short}` }];
                },
            };
        },
    };
}
