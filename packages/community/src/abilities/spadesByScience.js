// @ts-check
// 能力文件：买铲子时，除了付工具，还可以降学科来买。
// 元素法师（《DIY种族202612_1.pdf》第 4 页）：你可以下降 1 个学科的 3 级来获得 1 铲。
// 秋源 12-15 定的意思：在购买铲子时，除了花工具购买，还可以降 3 级学科购买。引擎里能花工具买铲子的地方有两处，两处都能用学科付：
//  ① 改造并建造（主行动）。多一个行动"用学科买铲子再改造"：选降哪一门，买 1 把；可以接着再买，一次最多 3 把（一格最多差 3 把）；
//     买够了就照常选格子改造。买来的铲子交给引擎现成的"用免费铲子改造"：还缺的铲子照常付工具，改成家园地形以后可以建工坊，
//     多出来的可以用在别的格子上。也就是一次改造里，学科和工具可以混着付
//  ② 手上有行动阶段的免费铲子、还没开始用时（能量行动、书本行动、特殊行动给的铲子，原来缺的可以付工具补）：
//     在那次"用免费铲子"前面排一个决定"要不要降学科再买几把"，买了就把铲子数加上去，最多再买 3 把，可以不买。
//     开局、轮末奖励的铲子本来就不能花工具补，所以也不问
//  - 不占派系板上的八边形，一轮里不限做几次（①每次是一个主行动）
// 做法：②是每一步做完看队列里有没有这样的铲子决定（afterMove）。问过的决定记在玩家身上，不重复问；
// 玩家可以不理这个决定、直接去用铲子，那样这个决定下一步就自己撤掉。

/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { DISCIPLINES } = kit.engine;
    const { lower, label } = kit.science;
    /** 一次最多买几把（一格最多差 3 把） */
    const MAX = 3;
    /** ①接着再买的决定；②"要不要再买几把"的决定 */
    const BUY = "spadesByScienceBuy";
    const MORE = "spadesByScienceMore";
    /** 记在玩家身上：问过（或者自己排出来）的铲子决定的编号，每轮开始清掉 */
    const ASKED = "spadesByScienceAsked";
    /** @param {import("@aoi/engine/aoi").PlayerState} player @returns {string[]} */
    const askedOf = (player) => {
        const list = kit.ext.get(player, ASKED);
        return Array.isArray(list) ? /** @type {string[]} */ (list) : [];
    };
    /** @param {GameState} state @param {Seat} seat @param {string} id */
    const markAsked = (state, seat, id) => kit.ext.set(state, seat, ASKED, [...askedOf(state.players[seat]), id]);
    /** @param {import("@aoi/engine/aoi").FactionDecision} d */
    const dataOf = (d) => /** @type {{ bought: number, target?: string }} */ (/** @type {unknown} */ (d.data));
    /** 日志里的一行：①每买一把写一句（②写的是"多买了 1 把"） @param {Seat} seat @returns {import("@aoi/engine/aoi").GameEvent} */
    const BOUGHT = (seat) => ({ type: "faction", seat, text: "用学科买了 1 把铲子" });
    /** 还没开始用的、行动阶段的免费铲子（缺的可以买的那种） @param {Decision} d @param {Seat} seat */
    const fresh = (d, seat) => d.kind === "spades" && d.seat === seat && d.canBuild && d.firstHex === undefined;
    return {
        key: "spadesByScience",
        label: "买铲子时，除了付工具，还可以降学科来买",
        from: "元素法师（DIY）",
        category: "science",
        params: [{ key: "levels", label: "每把降几级学科", kind: "int", min: 1, max: 6, default: 3 }],
        brick(params) {
            const levels = Number(params.levels);
            /** 现在够降的学科 @param {GameState} state @param {Seat} seat */
            const payable = (state, seat) => DISCIPLINES.filter((d) => state.players[seat].science[d] >= levels);

            /**
             * ①买够了：排一个"用 n 把免费铲子"的决定（引擎现成的），记上它不用再问
             * @param {GameState} state @param {Seat} seat @param {number} n
             * @returns {GameState}
             */
            const finish = (state, seat, n) => {
                const id = `brick-${state.version}-spadesByScience`;
                return markAsked({ ...state, pending: [{ id, seat, kind: "spades", spades: n, canBuild: true }, ...state.pending] }, seat, id);
            };
            /**
             * ①买了第 bought 把以后：还能买就问要不要再买，不然去改造
             * @param {GameState} state @param {Seat} seat @param {number} bought
             * @returns {GameState}
             */
            const afterBuy = (state, seat, bought) => (bought < MAX && payable(state, seat).length > 0
                ? { ...state, pending: [{ id: `brick-${state.version}-${BUY}`, seat, kind: "faction", key: BUY, data: { bought } }, ...state.pending] }
                : finish(state, seat, bought));
            /**
             * ②在编号是 target 的铲子决定前面排一个"要不要再买"
             * @param {GameState} state @param {Seat} seat @param {string} target @param {number} bought
             * @returns {GameState}
             */
            const askMore = (state, seat, target, bought) => {
                const at = state.pending.findIndex((d) => d.id === target);
                if (at < 0) return state;
                /** @type {Decision} */
                // 一步里可能同时排出好几个铲子决定（工坊位的、组城的……），每个前面各问一次：编号里带上目标的编号，免得重
                const more = { id: `brick-${state.version}-${MORE}-${target}`, seat, kind: "faction", key: MORE, data: { target, bought } };
                return { ...state, pending: [...state.pending.slice(0, at), more, ...state.pending.slice(at)] };
            };

            return {
                lines: [
                    `买铲子时，除了付工具，还可以降学科来买：每降 ${levels} 级学科 1 把。改造并建造时做行动“用学科买铲子再改造”（一次最多 ${MAX} 把，还缺的照常付工具）；`
                    + "手上有行动阶段的免费铲子时，也可以先降学科再买几把加上",
                ],
                roundStart: (state, seat) => (askedOf(state.players[seat]).length > 0 ? { state: kit.ext.set(state, seat, ASKED, []), events: [] } : { state, events: [] }),
                actions: {
                    spadesByScience: {
                        list: (state, seat) => {
                            const options = payable(state, seat);
                            if (options.length === 0) return null;
                            // 行动菜单上每种选法写成"用学科买铲子再改造：降银行 3 级"（写短一点，按钮窄）
                            return { label: "用学科买铲子再改造", main: true, options: options.map((d) => ({ args: d, label: `降${label[d]} ${levels} 级` })) };
                        },
                        apply: (state, seat, args) => {
                            const lowered = lower(state, seat, /** @type {Discipline} */ (args), levels);
                            return { state: afterBuy(lowered.state, seat, 1), events: [...lowered.events, BOUGHT(seat)] };
                        },
                    },
                },
                afterMove: (state, seat) => {
                    // 目标没了（直接去用铲子了）或者已经开始用了的"要不要再买"：撤掉
                    const stale = (/** @type {Decision} */ d) => d.kind === "faction" && d.seat === seat && d.key === MORE
                        && !state.pending.some((t) => t.id === dataOf(d).target && fresh(t, seat));
                    let next = state.pending.some(stale) ? { ...state, pending: state.pending.filter((d) => !stale(d)) } : state;
                    // 自己回合里、还没问过的免费铲子：够降就问一句。不在自己回合里的铲子引擎会改成只能改造（不能买），不问
                    if (next.phase !== "actions" || next.turn?.seat !== seat || payable(next, seat).length === 0) return { state: next, events: [] };
                    for (const d of next.pending) {
                        if (!fresh(d, seat) || askedOf(next.players[seat]).includes(d.id)) continue;
                        next = markAsked(askMore(next, seat, d.id, 0), seat, d.id);
                    }
                    return { state: next, events: [] };
                },
                decisions: {
                    [BUY]: {
                        // 买了几把只写在最后一个选项上，不在每个选项后面都写一遍
                        title: `用学科买铲子：要不要再买一把（一次最多 ${MAX} 把）`,
                        choices: (state, seat, decision) => {
                            const { bought } = dataOf(decision);
                            return [
                                ...payable(state, seat).map((d) => ({ value: d, label: `降${label[d]} ${levels} 级，再买 1 把` })),
                                { value: "stop", label: `不买了，用这 ${bought} 把铲子去改造` },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const { bought } = dataOf(decision);
                            if (value === "stop") return { state: finish(state, seat, bought), events: [] };
                            const lowered = lower(state, seat, /** @type {Discipline} */ (value), levels);
                            return { state: afterBuy(lowered.state, seat, bought + 1), events: [...lowered.events, BOUGHT(seat)] };
                        },
                    },
                    [MORE]: {
                        title: `用免费铲子之前：要不要降学科再买几把（最多 ${MAX} 把）`,
                        choices: (state, seat, decision) => {
                            const { target, bought } = dataOf(decision);
                            const there = state.pending.some((d) => d.id === target && fresh(d, seat));
                            return [
                                ...(there ? payable(state, seat).map((d) => ({ value: d, label: `降${label[d]} ${levels} 级，多 1 把铲子` })) : []),
                                { value: "stop", label: bought > 0 ? `不再买了（已经多买了 ${bought} 把）` : "不用学科买" },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const { target, bought } = dataOf(decision);
                            if (value === "stop" || target === undefined) return { state, events: [] };
                            const lowered = lower(state, seat, /** @type {Discipline} */ (value), levels);
                            /** @type {GameState} */
                            const added = { ...lowered.state, pending: lowered.state.pending.map((d) => (d.id === target && d.kind === "spades" ? { ...d, spades: d.spades + 1 } : d)) };
                            const again = bought + 1 < MAX && payable(added, seat).length > 0 ? askMore(added, seat, target, bought + 1) : added;
                            return { state: again, events: [...lowered.events, { type: "faction", seat, text: "用学科多买了 1 把铲子" }] };
                        },
                    },
                },
            };
        },
    };
}
