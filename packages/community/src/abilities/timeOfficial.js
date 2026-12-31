// @ts-check
// 能力文件：时序官（DIY）。
//  - 开局：1 经济学（banking）+ 1 医学（medicine），2 个时间标记（记在玩家 ext 里，上限 2）
//  - 花 1 个行动（占主行动）得 1 个时间标记，上限 2
//  - 花 1 个时间标记：这一回合可以连着做 2 个行动（原本只能做 1 个）
//  - 连着做完 2 个行动，按这 2 个行动合起来做了什么给奖励（每条只给一次）：
//      · 建了 2 座工坊 → 2 金币
//      · 升级了 2 次建筑 → 4 能量
//      · 升级了 2 次航海轨 / 改造轨 → 3 级学科（3 次单级，随便分给哪几门）
//      · 做了 2 个能量行动 / 书本行动 → 2 分
//      · 派了 2 次学者 → 1 工具
//    复合行动算两样都做了（书本 / 能量行动里顺带建工坊、升建筑、升轨的，既算那个行动也算建造 / 升级 / 升轨）；
//    一次性的奖励不算行动（涡流的蒸汽动力、海城宫殿给的轨道提升都不给 3 学科）；中间夹着的自动结算不打断这一对行动
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家 ext 里：时间标记有几个、这一轮连续行动还剩几个、已经给过哪几条奖励 */
const MARK = "timeOfficial";
/** 时间标记上限 */
const TOKEN_MAX = 2;
/** 一次连续行动做几个 */
const PAIR = 2;

/** 连续行动里攒的数：这两条合起来够不够换成奖励 */
const EMPTY_DOUBLE = {
    left: PAIR, workshops: 0, upgrades: 0, tracks: 0, bookPower: 0, scholars: 0,
    paid: { coins: false, power: false, science: false, vp: false, tools: false },
    /** 已经算过的那一步（applyMove 的版本号），同一步的几个口子只算一次 */
    mark: -1,
};

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 玩家身上的记录：时间标记几个、连续行动的状态
     * @param {PlayerState} p
     * @returns {{ tokens: number; double: (typeof EMPTY_DOUBLE | null) }}
     */
    function dataOf(p) {
        const raw = kit.ext.get(p, MARK);
        const obj = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
        const tokensRaw = Number(obj.tokens ?? 0);
        const tokens = Number.isInteger(tokensRaw) ? Math.max(0, Math.min(TOKEN_MAX, tokensRaw)) : 0;
        const d = obj.double;
        const valid = d !== null && typeof d === "object" && !Array.isArray(d);
        const one = valid ? /** @type {Record<string, unknown>} */ (d) : {};
        const pd = /** @type {Record<string, unknown>} */ (one.paid ?? {});
        const double = valid
            ? {
                left: Number(one.left ?? 0),
                workshops: Number(one.workshops ?? 0),
                upgrades: Number(one.upgrades ?? 0),
                tracks: Number(one.tracks ?? 0),
                bookPower: Number(one.bookPower ?? 0),
                scholars: Number(one.scholars ?? 0),
                paid: {
                    coins: pd.coins === true,
                    power: pd.power === true,
                    science: pd.science === true,
                    vp: pd.vp === true,
                    tools: pd.tools === true,
                },
                mark: Number(one.mark ?? -1),
            }
            : null;
        return { tokens, double };
    }

    /**
     * 写回记录
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} tokens
     * @param {typeof EMPTY_DOUBLE | null} double
     */
    function withData(state, seat, tokens, double) {
        return kit.ext.set(state, seat, MARK, {
            tokens: Math.max(0, Math.min(TOKEN_MAX, tokens)),
            double: double === null ? null : JSON.parse(JSON.stringify(double)),
        });
    }

    /**
     * 这一步算哪几样（书本 / 能量行动算 1 个"书 / 魔力行动"；顺带的建造、升级、升轨也算）
     * 非铲子的一次性奖励（涡流的蒸汽动力、海城宫殿那种）走的是别的指令，那些步里的轨事件不算
     * @param {GameState} state
     * @param {Seat} seat
     * @param {{ move: import("@aoi/engine/aoi").Move; events: GameEvent[] }} step
     */
    function stepKinds(state, seat, step) {
        const mine = step.events.filter((e) => ("seat" in e) && e.seat === seat);
        const workshops = mine.filter((e) => e.type === "built" && e.structure === "workshop").length;
        const upgrades = mine.filter((e) => e.type === "upgraded").length;
        const scholars = mine.filter((e) => e.type === "scholarSent").length;
        const move = step.move.t;
        const bookPower = move === "bookAction" || move === "powerAction" ? 1 : 0;
        // 升轨：自己动手升（advanceTrack）才算；书本 / 能量行动里顺带升的（含拆城扩 #21 经 trackStep 决策执行的升轨）也算（复合行动）
        const directTrack = move === "advanceTrack" ? 1 : 0;
        const trackDecision = move === "decide" && step.move.choice.kind === "trackStep";
        const trackEvents = (bookPower > 0 || trackDecision) ? mine.filter((e) => e.type === "track").length : 0;
        return { workshops, upgrades, scholars, bookPower, tracks: directTrack + trackEvents };
    }

    /** 这一步是不是用掉了这回合的主行动（引擎做完主行动会记上 mainActionDone）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {boolean}
     */
    function usedMainAction(state, seat) {
        const turn = state.turn;
        return turn !== null && turn.seat === seat && turn.mainActionDone === true;
    }

    /**
     * 连续行动的两个都做完了：按攒下的数把奖励发掉（每条只发一次）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {typeof EMPTY_DOUBLE} d
     * @returns {{ state: GameState; events: GameEvent[]; double: typeof EMPTY_DOUBLE }}
     */
    function award(state, seat, d) {
        let next = state;
        /** @type {GameEvent[]} */
        const events = [];
        const paid = { ...d.paid };
        /**
         * 发一份资源
         * @param {"coins" | "power" | "vp" | "tools"} key
         * @param {Parameters<typeof kit.give>[2]} gain
         * @param {string} text
         */
        const give = (key, gain, text) => {
            if (paid[key]) return;
            paid[key] = true;
            const gave = kit.give(next, seat, gain, `brick-${state.version}-timeofficial-${key}`);
            next = gave.state;
            events.push(...gave.events);
            events.push(/** @type {GameEvent} */ ({ type: "faction", seat, text }));
        };
        if (d.workshops >= PAIR) give("coins", { coins: 2 }, "时序官：连续 2 个行动建了 2 座工坊，得 2 金币");
        if (d.upgrades >= PAIR) give("power", { power: 4 }, "时序官：连续 2 个行动升级了 2 次建筑，得 4 能量");
        if (d.bookPower >= PAIR) give("vp", { vp: 2 }, "时序官：连续 2 个行动都是能量行动 / 书本行动，得 2 分");
        if (d.scholars >= PAIR) give("tools", { tools: 1 }, "时序官：连续 2 个行动派了 2 次学者，得 1 工具");
        if (d.tracks >= PAIR && !paid.science) {
            paid.science = true;
            /** @type {import("@aoi/engine/aoi").Decision[]} */
            const asks = Array.from({ length: 3 }, (_, i) => ({
                id: `brick-${state.version}-timeofficial-science-${i}`, seat, kind: /** @type {const} */ ("scienceLevels"), levels: 1,
            }));
            next = { ...next, pending: [...asks, ...next.pending] };
            events.push(
                /** @type {GameEvent} */
                ({ type: "faction", seat, text: "时序官：连续 2 个行动升级了 2 次航海 / 改造轨，学科前进 3 级（逐级挑学科）" }),
            );
        }
        return { state: next, events, double: { ...d, paid } };
    }

    return {
        key: "timeOfficial",
        label: "起始 1 经济学 1 医学 + 2 个时间标记（上限 2）；花 1 个行动得 1 个时间标记；花 1 个时间标记这回合连着做 2 个行动，做完按这两步做了什么给奖励",
        from: "时序官（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "开局：1 经济学学科、1 医学学科；2 个时间标记（上限 2 个）。",
                    "花 1 个行动：得 1 个时间标记（最多 2 个）。",
                    `花 1 个时间标记：这一回合可以连着做 ${PAIR} 个行动（平常只能做 1 个）。`,
                    `连着做完这 ${PAIR} 个行动，按这两步合起来做了什么给奖励（每条只给一次）：建了 2 座工坊得 2 金币；升级了 2 次建筑得 4 能量；升级了 2 次航海轨 / 改造轨得 3 级学科；做了 2 个能量行动或书本行动得 2 分；派了 2 次学者得 1 工具。`,
                    "通过书本 / 能量行动顺带建工坊、升建筑、升轨的算复合行动：那一步既算一个书本 / 能量行动，也算建造 / 升级 / 升轨。",
                    "不是自己动手升轨的一次性奖励不算行动（涡流的蒸汽动力、海城宫殿给的轨道提升都不给 3 学科）；两步中间夹着的自动结算（先升出城、拿城市片得资源再升）不打断这一对行动。",
                ],
                // 开局摆放结束：先给 2 个时间标记（记录里没有就写 2）
                setupDone(state, seat) {
                    const p = state.players[seat];
                    const now = dataOf(p);
                    return withData(state, seat, now.tokens > 0 ? now.tokens : TOKEN_MAX, now.double);
                },
                status(player) {
                    const now = dataOf(player);
                    const rows = [
                        { label: "时间标记", value: `${now.tokens} / ${TOKEN_MAX}` },
                    ];
                    if (now.double !== null) {
                        rows.push({
                            label: "连续行动",
                            value: now.double.left > 0
                                ? `花过 1 个时间标记：这回合还能做 ${now.double.left} 个行动（已做 ${PAIR - now.double.left} / ${PAIR}）`
                                : `这回合的 ${PAIR} 个行动做完了，奖励已结算`,
                        });
                    }
                    return rows;
                },
                actions: {
                    // 花 1 个行动得 1 个时间标记（上限 2）
                    timeOfficialToken: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            const now = dataOf(state.players[seat]);
                            if (now.tokens >= TOKEN_MAX) return null;
                            return { label: `花 1 个行动：得 1 个时间标记（现在 ${now.tokens} / ${TOKEN_MAX}）`, main: true };
                        },
                        apply(state, seat) {
                            const p = state.players[seat];
                            const now = dataOf(p);
                            if (now.tokens >= TOKEN_MAX) return { state, events: [] };
                            const next = withData(state, seat, now.tokens + 1, now.double);
                            return {
                                state: next,
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `时序官：花 1 个行动，得 1 个时间标记（${now.tokens + 1} / ${TOKEN_MAX}）` }),
                                ],
                            };
                        },
                    },
                    // 花 1 个时间标记：这一回合可以连着做 2 个行动
                    timeOfficialDouble: {
                        list(state, seat) {
                            if (state.phase !== "actions" || state.turn?.seat !== seat) return null;
                            const p = state.players[seat];
                            const now = dataOf(p);
                            if (now.double !== null) return null;
                            if (state.turn.mainActionDone) return null;
                            if (now.tokens < 1) return null;
                            return { label: `花 1 个时间标记：这一回合连着做 ${PAIR} 个行动`, main: false };
                        },
                        apply(state, seat) {
                            const p = state.players[seat];
                            const now = dataOf(p);
                            if (now.double !== null || state.turn === null || state.turn.mainActionDone || now.tokens < 1) {
                                return { state, events: [] };
                            }
                            const next = withData(state, seat, now.tokens - 1, { ...EMPTY_DOUBLE });
                            return {
                                state: next,
                                events: [
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `时序官：花 1 个时间标记，这回合连着做 ${PAIR} 个行动（时间标记剩 ${now.tokens - 1}）` }),
                                ],
                            };
                        },
                    },
                },
                // 每一步做完：记进连续行动，两个行动做完以后结算奖励
                afterMove(state, seat, step) {
                    const p = state.players[seat];
                    if (p === undefined) return { state, events: [] };
                    const now = dataOf(p);
                    const d = now.double;
                    // 回合已经交出去了（含其余玩家均已 pass、endTurn 后下一回合仍轮到自己时）：没用掉的连续行动作废（时间标记已经花掉了）
                    if (d !== null && ((step.actor === seat && step.move.t === "endTurn") || state.turn === null || state.turn.seat !== seat)) {
                        return { state: withData(state, seat, now.tokens, null), events: [] };
                    }
                    if (d === null) return { state, events: [] };
                    // 这一位这一轮已经 pass 了：连续行动到此为止。pass 之后不能因为"放开主行动"又轮到他
                    // （不然他能再 pass 一次，下一轮的行动顺序里就会出现同一个座位两次）
                    if (p.passed === true) return { state: withData(state, seat, now.tokens, null), events: [] };
                    if (step.actor !== seat) return { state, events: [] };
                    if (d.mark === state.version) return { state, events: [] };

                    // 这一步用掉了一个主行动：连续行动剩几个就减几个；还剩就放开主行动，好接着做第二个
                    let next = state;
                    let moved = d;
                    let released = false;
                    if (d.left > 0 && usedMainAction(state, seat)) {
                        const kinds = stepKinds(state, seat, step);
                        moved = {
                            ...d,
                            left: d.left - 1,
                            workshops: d.workshops + kinds.workshops,
                            upgrades: d.upgrades + kinds.upgrades,
                            tracks: d.tracks + kinds.tracks,
                            bookPower: d.bookPower + kinds.bookPower,
                            scholars: d.scholars + kinds.scholars,
                        };
                        if (moved.left > 0 && state.turn !== null) {
                            // 放开主行动：这一回合还能再做 1 个（第 2 个）
                            next = { ...next, turn: { ...state.turn, mainActionDone: false } };
                            released = true;
                        }
                    } else {
                        // 两个行动都做完了以后跟着做的决策（例如免费铲子建工坊）：也算进这一对行动里
                        const kinds = stepKinds(state, seat, step);
                        if (kinds.workshops + kinds.upgrades + kinds.tracks + kinds.scholars > 0) {
                            moved = {
                                ...d,
                                workshops: d.workshops + kinds.workshops,
                                upgrades: d.upgrades + kinds.upgrades,
                                tracks: d.tracks + kinds.tracks,
                                scholars: d.scholars + kinds.scholars,
                            };
                        }
                    }
                    moved = { ...moved, mark: state.version };
                    /** @type {GameEvent[]} */
                    const events = [];
                    // 两个行动都做完了才结算（只做 1 个就交回合的话什么都不给）
                    if (moved.left === 0) {
                        const done = award(next, seat, moved);
                        next = done.state;
                        moved = done.double;
                        events.push(...done.events);
                    } else if (released) {
                        events.push(
                            /** @type {GameEvent} */
                            ({ type: "faction", seat, text: `时序官：第 ${PAIR - moved.left} 个行动做完了，还能再做 ${moved.left} 个` }),
                        );
                    }
                    return { state: withData(next, seat, now.tokens, moved), events };
                },
            };
        },
    };
}
