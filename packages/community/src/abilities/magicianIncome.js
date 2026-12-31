// @ts-check
// 能力文件：魔术师（DIY）——没有初始学科。
//  - 收入：任选 1 门学科前进 1 级
//  - 这一大轮的行动阶段按「收入里拿到过的学科」拿一项持续效果。收入只拿到一门学科就自动生效；
//    拿到好几门（能力板块、回合奖励板块、桥、宫殿板块这些也给学科）时，轮到自己行动的时候挑一项生效：
//      经济学：拿能力板块时，多 1 本该板块那一列学科的书 + 该学科再进 1 级
//      法律学：建临河工坊时得 2 分 1 金币
//      工程学：每用 1 把铲子得 1 能量 2 金币
//      医学：做公共能量行动时少花 1 能量、得 2 分
//  - 效果只管这一整个大轮：新的大轮开始时清掉，收入里重新选。挑完以后效果写进对话（派系事件）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */

/** 这一大轮收入选的学科（只前进 1 级那一步）：{ round, discipline } */
const PICK = "magicianIncomePick";
/** 这一大轮收入之前的学科等级快照：{ round, levels, gained? }。用来算"收入里到底涨了哪几门" */
const SNAP = "magicianIncomeSnap";
/** 这一大轮生效的持续效果：{ round, discipline } */
const EFFECT = "magicianIncomeEffect";
/** 收入时选学科的专属决策 */
const DECISION = "magicianIncome";
/** 收入拿到好几门学科时，挑一项效果的专属决策 */
const QUESTION = "magicianIncomeEffect";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 四门学科各自的效果（学科名用引擎的键） */
    /** @type {{ discipline: Discipline; name: string; short: string }[]} */
    const EFFECTS = [
        { discipline: "banking", name: "经济学", short: "拿能力板块时多 1 本该板块那一列学科的书，那门学科再多 1 级" },
        { discipline: "law", name: "法律学", short: "建临河工坊时得 2 分 1 金币" },
        { discipline: "engineering", name: "工程学", short: "每用 1 把铲子得 1 能量 2 金币" },
        { discipline: "medicine", name: "医学", short: "做公共能量行动时少花 1 能量，并得 2 分" },
    ];
    /** 学科的中文名（经济学用引擎的 label 也行，这里照原来说的写死一份，免得两处不一致） */
    const NAME = /** @type {Record<string, string>} */ ({ banking: "经济学", law: "法律学", engineering: "工程学", medicine: "医学" });
    /** 快照和效果记在哪一轮 */
    /** @param {unknown} stored @returns {number | null} */
    const roundOf = (stored) => {
        if (stored === null || typeof stored !== "object" || Array.isArray(stored)) return null;
        const round = Number(/** @type {{ round?: unknown }} */ (stored).round);
        return Number.isFinite(round) ? round : null;
    };

    /**
     * 这一大轮生效的效果是哪门学科（没选、或者还是上一轮的，都返回 null）
     * @param {GameState} state
     * @param {PlayerState} player
     * @returns {string | null}
     */
    const effectOf = (state, player) => {
        const stored = kit.ext.get(player, EFFECT);
        if (roundOf(stored) !== state.round) return null;
        const discipline = /** @type {{ discipline?: unknown }} */ (stored).discipline;
        return typeof discipline === "string" ? discipline : null;
    };

    /**
     * 收入之前记下的学科等级（这一大轮的）
     * @param {GameState} state
     * @param {PlayerState} player
     * @returns {Record<string, number> | null}
     */
    const snapOf = (state, player) => {
        const stored = kit.ext.get(player, SNAP);
        if (roundOf(stored) !== state.round) return null;
        const levels = /** @type {{ levels?: unknown }} */ (stored).levels;
        if (levels === null || typeof levels !== "object" || Array.isArray(levels)) return null;
        return /** @type {Record<string, number>} */ (levels);
    };

    /**
     * 这一轮收入里涨过的学科（若进入行动阶段时已冻结列表则直接用冻结值，防止行动阶段涨学科误算进收入）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {Discipline[]}
     */
    const gainedOf = (state, seat) => {
        const stored = kit.ext.get(state.players[seat], SNAP);
        if (roundOf(stored) === state.round) {
            const frozen = /** @type {{ gained?: unknown }} */ (stored).gained;
            if (Array.isArray(frozen)) return /** @type {Discipline[]} */ (frozen);
        }
        const snap = snapOf(state, state.players[seat]);
        if (snap === null) return [];
        const science = state.players[seat].science;
        return EFFECTS
            .map((e) => e.discipline)
            .filter((discipline) => (science[discipline] ?? 0) > (snap[discipline] ?? 0));
    };

    /**
     * 记上这一大轮的效果
     * @param {GameState} state
     * @param {Seat} seat
     * @param {string} discipline
     */
    const withEffect = (state, seat, discipline) => kit.ext.set(state, seat, EFFECT, { round: state.round, discipline });

    /**
     * 记上这一大轮收入选的学科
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
        label: "没有初始学科。收入任选 1 门学科 +1 级；这一大轮的行动阶段按收入里拿到的学科取一项效果（拿到几门就挑一门）",
        from: "魔术师（DIY）",
        category: "income",
        params: [],
        brick() {
            return {
                lines: [
                    "没有初始学科。",
                    "收入：任选 1 门学科前进 1 级。",
                    "这一大轮的行动阶段，按这轮收入里拿到过的学科拿一项持续效果：",
                    "经济学：拿能力板块时，多 1 本该板块那一列学科的书，那门学科再多进 1 级。",
                    "法律学：建临河工坊时得 2 分 1 金币。",
                    "工程学：每用 1 把铲子得 1 能量 2 金币。",
                    "医学：做公共能量行动时少花 1 能量，并得 2 分。",
                    "收入只拿到一门学科就自动生效；拿到好几门时，轮到自己行动的时候挑一项——挑完会写进对话。",
                    "效果只管这一整个大轮，新的大轮开始时清掉、收入里重新选。",
                ],
                // 每轮开始（发收入之前）：记下学科等级快照，排一个"收入选哪门学科"的决策
                roundStart(state, seat) {
                    const p = state.players[seat];
                    /** @type {Record<string, number>} */
                    const levels = {};
                    for (const e of EFFECTS) levels[e.discipline] = p.science[e.discipline] ?? 0;
                    let next = kit.ext.set(state, seat, SNAP, { round: state.round, levels });
                    next = kit.ext.set(next, seat, EFFECT, null);
                    next = withPick(next, seat, null);
                    // 四门都到顶（升不动）时不排这个决策
                    const options = EFFECTS.filter((e) => kit.science.canRise(next, seat, e.discipline));
                    if (options.length === 0) return { state: next, events: [] };
                    return {
                        state: {
                            ...next,
                            pending: [{
                                id: `brick-${state.version}-r${state.round}-magician-${seat}`,
                                seat, kind: "faction", key: DECISION, data: { round: state.round },
                            }, ...next.pending],
                        },
                        events: [],
                    };
                },
                decisions: {
                    [DECISION]: {
                        title: "收入：任选 1 门学科前进 1 级",
                        choices(state, seat) {
                            const options = EFFECTS
                                .filter((e) => kit.science.canRise(state, seat, e.discipline))
                                .map((e) => ({ value: { discipline: e.discipline }, label: `${e.name} +1 级（这一大轮可以按它拿效果：${e.short}）` }));
                            if (options.length > 0) return options;
                            // 排决策时还升得动、到回应的时候别人占了 12 级：给一项"升不动"，不然这项决策一项都没有、局就卡住了
                            return [{ value: { skip: true }, label: "这一轮哪一门都升不动了（+1 级拿不到，收入照拿）" }];
                        },
                        apply(state, seat, decision, value) {
                            const asked = /** @type {{ discipline?: unknown; skip?: unknown }} */ (value ?? {});
                            if (asked.skip === true) {
                                return { state: withPick(state, seat, null), events: [{ type: "faction", seat, text: "魔术师：这一轮四门都升不动，+1 级没拿到" }] };
                            }
                            const effect = EFFECTS.find((e) => e.discipline === asked.discipline);
                            if (effect === undefined) throw new Error("要挑一门学科");
                            const advanced = kit.engine.advanceScience(state, seat, effect.discipline, 1);
                            const next = withPick(advanced.state, seat, effect.discipline);
                            return {
                                state: next,
                                events: [
                                    ...advanced.events,
                                    { type: "faction", seat, text: `魔术师：收入${effect.name} +1 级` },
                                ],
                            };
                        },
                    },
                    [QUESTION]: {
                        title: "这一轮收入拿到了好几门学科：挑一项作为这一大轮的持续效果",
                        choices(state, seat, decision) {
                            // 选项就在排决策时算好，写进 data 里：不靠快照重算，免得局面往后走了以后选项变空
                            const stored = /** @type {{ gained?: unknown }} */ (decision.data || {}).gained;
                            const gained = Array.isArray(stored) ? /** @type {string[]} */ (stored) : gainedOf(state, seat);
                            return gained
                                .map((discipline) => EFFECTS.find((e) => e.discipline === discipline))
                                .filter((e) => e !== undefined)
                                .map((e) => ({ value: { discipline: e.discipline }, label: `${e.name}：${e.short}` }));
                        },
                        apply(state, seat, decision, value) {
                            const asked = /** @type {{ discipline?: unknown }} */ (value ?? {});
                            const stored = /** @type {{ gained?: unknown }} */ (decision.data || {}).gained;
                            const gained = Array.isArray(stored) ? /** @type {string[]} */ (stored) : gainedOf(state, seat);
                            const effect = EFFECTS.find((e) => e.discipline === asked.discipline);
                            if (effect === undefined || !gained.includes(effect.discipline)) throw new Error("只能挑这轮收入里拿到的学科");
                            return {
                                state: withEffect(state, seat, effect.discipline),
                                events: [{ type: "faction", seat, text: `魔术师：这一大轮的持续效果——${effect.name}：${effect.short}` }],
                            };
                        },
                    },
                },
                afterMove(state, seat, step) {
                    /** @type {GameState} */
                    let next = state;
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @param {Applied} result */
                    const merge = (result) => {
                        next = result.state;
                        events.push(...result.events);
                    };
                    const effect = effectOf(next, next.players[seat]);
                    if (step.actor === seat && effect !== null) {
                        // 经济学：拿能力板块时多 1 本该板块那一列学科的书 + 该学科 1 级
                        if (effect === "banking") {
                            for (const e of step.events) {
                                if (e.type !== "tileTaken" || e.kind !== "competency" || e.seat !== seat) continue;
                                const at = kit.engine.competencyPosition(next, /** @type {import("@aoi/engine/aoi").CompetencyId} */ (e.tile));
                                merge(giveBook(next, seat, at.discipline));
                                merge(kit.engine.advanceScience(next, seat, at.discipline, 1));
                                events.push({ type: "faction", seat, text: `魔术师（经济学）：多 1 本${NAME[at.discipline] ?? at.discipline}的书，那门学科再多 1 级` });
                            }
                        }
                        // 法律学：建临河工坊得 2 分 1 金币
                        if (effect === "law") {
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
                        if (effect === "engineering") {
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
                    }
                    // 收入结算完进入行动阶段、还没定效果：按"这轮收入拿到过的学科"立刻定下来（0 门则记 "none"，1 门立刻生效，2 门以上冻结收入列表并轮到自己时发问）
                    const nowEffect = effectOf(next, next.players[seat]);
                    if (nowEffect === null && next.phase === "actions") {
                        const gained = gainedOf(next, seat);
                        if (gained.length === 0) {
                            next = withEffect(next, seat, "none");
                        } else if (gained.length === 1) {
                            const only = EFFECTS.find((e) => e.discipline === gained[0]);
                            if (only !== undefined) {
                                next = withEffect(next, seat, only.discipline);
                                events.push({ type: "faction", seat, text: `魔术师：这一大轮的持续效果——${only.name}：${only.short}` });
                            }
                        } else {
                            // 刚进行动阶段时先冻结收入涨过的学科列表，避免行动阶段里涨学科被误混入
                            const snap = snapOf(next, next.players[seat]);
                            const rawSnap = kit.ext.get(next.players[seat], SNAP);
                            if (snap !== null && (rawSnap === null || typeof rawSnap !== "object" || Array.isArray(rawSnap) || !Array.isArray(/** @type {{ gained?: unknown }} */ (rawSnap).gained))) {
                                next = kit.ext.set(next, seat, SNAP, { round: next.round, levels: snap, gained });
                            }
                            if (next.turn?.seat === seat) {
                                const asking = next.pending.some((d) => d.kind === "faction" && d.key === QUESTION && d.seat === seat);
                                if (!asking) {
                                    next = {
                                        ...next,
                                        pending: [{
                                            id: `brick-${next.version}-magicianEffect-${seat}`,
                                            seat, kind: "faction", key: QUESTION, data: { round: next.round, gained },
                                        }, ...next.pending],
                                    };
                                }
                            }
                        }
                    }
                    return { state: next, events };
                },
                modify: {
                    // 医学：做公共能量行动少花 1 能量，并得 2 分（别的派系没有一点效果时不加）
                    powerActionCost: (base, ctx) => (effectOf(ctx.state, ctx.player) === "medicine"
                        ? { power: Math.max(0, base.power - 1), vp: base.vp + 2 }
                        : base),
                },
                status(player) {
                    const picked = kit.ext.get(player, PICK);
                    const discipline = picked !== null && typeof picked === "object" && !Array.isArray(picked)
                        ? /** @type {{ discipline?: unknown }} */ (picked).discipline : null;
                    const effectStored = kit.ext.get(player, EFFECT);
                    const effectDiscipline = effectStored !== null && typeof effectStored === "object" && !Array.isArray(effectStored)
                        ? /** @type {{ discipline?: unknown }} */ (effectStored).discipline : null;
                    const effect = EFFECTS.find((e) => e.discipline === effectDiscipline);
                    return [
                        { label: "本轮收入学科", value: typeof discipline === "string" ? `${NAME[discipline] ?? discipline} +1 级` : "还没选（收入时选）" },
                        { label: "本轮持续效果", value: effect === undefined ? "还没定（收入结算完、轮到自己时定）" : `${effect.name}：${effect.short}` },
                    ];
                },
            };
        },
    };
}
