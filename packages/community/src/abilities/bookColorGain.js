// @ts-check
// 能力文件：做书本行动、研发创新板块时，每花一本书按颜色得到。
// 咒语师（《DIY种族202612_1.pdf》第 8 页）：当你执行书行动或获取创新板时，每花费 1 本对应颜色的书，额外获得以下资源：
// 黄书 2 元；蓝书 4 魔；棕书 降低任意学科 1 级再提升任一学科 2 级（升降的学科可以相同也可以不同）；白书 2 分。快速兑换行动书换钱无效。
//  - 四种颜色各填一份：一份资源；任选一门学科降几级；再任选一门学科升几级
//  - 花几本给几份。只看书本行动（bookAction）和研发创新板块（developInnovation）这两种指令里付的书；把书换成金币不算
//  - "降几级再升几级"一份一份做：先问降哪一门（可以选"这一份不要"），再问升哪一门（可以就是刚降的那一门；升不动的也能选，作废；可以不升）。
//    没有够降的学科，这一份就不给
// 做法：每一步做完看是不是自己做了这两种指令（afterMove）；资源当场给，要选学科的排成专属决定，没做完的几份记在决定的 data 里。

/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/**
 * 一份"降几级再升几级"：[降几级, 升几级]
 * @typedef {[number, number]} Job
 */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { DISCIPLINES, advanceScience, gainResources } = kit.engine;
    const { lower, canRise, label } = kit.science;
    /** 四种书：颜色和学科是对应的 */
    const BOOK_NAME = /** @type {const} */ ({ banking: "银行书", law: "法律书", engineering: "工程书", medicine: "医学书" });
    /** 每花一本书给的资源，每样最多几个 */
    const GAIN_MAX = { coins: 4, tools: 2, power: 6, vp: 3 };
    const DOWN = "bookColorDown";
    const UP = "bookColorUp";
    /** @param {import("@aoi/engine/aoi").FactionDecision} d @returns {Job[]} */
    const jobsOf = (d) => /** @type {{ jobs: Job[] }} */ (/** @type {unknown} */ (d.data)).jobs;
    /** 写在"不要 / 不升了"后面：这一份后面还排着几份（花了好几本书的时候） @param {Job[]} jobs */
    const more = (jobs) => (jobs.length > 1 ? `（后面还有 ${jobs.length - 1} 份）` : "");
    return {
        key: "bookColorGain",
        label: "做书本行动、研发创新板块时，每花一本书按颜色得到",
        from: "咒语师（DIY）",
        category: "science",
        params: DISCIPLINES.flatMap((color) => /** @type {import("./kit.js").ParamSpec[]} */ ([
            { key: `${color}Gain`, label: `每花一本${BOOK_NAME[color]}：得到`, kind: "bundle", max: GAIN_MAX },
            { key: `${color}Down`, label: `每花一本${BOOK_NAME[color]}：任选一门学科降几级`, kind: "int", min: 0, max: 2, default: 0 },
            { key: `${color}Up`, label: `每花一本${BOOK_NAME[color]}：再任选一门学科升几级`, kind: "int", min: 0, max: 4, default: 0 },
        ])),
        check: (p) => (DISCIPLINES.some((c) => Object.keys(/** @type {object} */ (p[`${c}Gain`] ?? {})).length > 0 || Number(p[`${c}Down`]) > 0 || Number(p[`${c}Up`]) > 0)
            ? null : "四种颜色至少有一种要填东西"),
        groups: { keys: DISCIPLINES.map((c) => [`${c}Gain`, `${c}Down`, `${c}Up`]), shown: DISCIPLINES.length },
        brick(params) {
            const rows = DISCIPLINES.map((color) => ({
                color,
                gain: /** @type {import("./kit.js").RecordBundle} */ (params[`${color}Gain`] ?? {}),
                down: Number(params[`${color}Down`] ?? 0),
                up: Number(params[`${color}Up`] ?? 0),
            }));
            /** @param {typeof rows[number]} row */
            const describe = (row) => [
                ...(Object.keys(row.gain).length > 0 ? [`得 ${kit.effect.describeGain(row.gain)}`] : []),
                ...(row.down > 0 ? [`任选一门学科降 ${row.down} 级`] : []),
                ...(row.up > 0 ? [`${row.down > 0 ? "再" : ""}任选一门学科升 ${row.up} 级`] : []),
            ].join("、");
            const filled = rows.filter((row) => describe(row) !== "");

            /**
             * 在队列最前面排一个决定，没做完的几份带在 data 里
             * @param {GameState} state @param {Seat} seat @param {string} key @param {Job[]} jobs
             * @returns {GameState}
             */
            const ask = (state, seat, key, jobs) => ({
                ...state,
                pending: [{ id: `brick-${state.version}-${key}`, seat, kind: "faction", key, data: { jobs } }, ...state.pending],
            });
            /**
             * 做下一份（jobs 的第一份）：要降就问降哪一门，不用降就问升哪一门
             * @param {GameState} state @param {Seat} seat @param {Job[]} jobs
             * @returns {Applied}
             */
            const next = (state, seat, jobs) => {
                if (jobs.length === 0) return { state, events: [] };
                const [down, up] = jobs[0];
                if (down === 0) return { state: ask(state, seat, UP, jobs), events: [] };
                if (DISCIPLINES.some((d) => state.players[seat].science[d] >= down)) return { state: ask(state, seat, DOWN, jobs), events: [] };
                // 没有够降的学科：这一份不给，做下一份
                const rest = next(state, seat, jobs.slice(1));
                return { state: rest.state, events: [{ type: "faction", seat, text: `没有能降 ${down} 级的学科，这一份（降 ${down} 级${up > 0 ? `再升 ${up} 级` : ""}）不给` }, ...rest.events] };
            };
            /**
             * 两段接起来
             * @param {Applied} first @param {(state: GameState) => Applied} then
             * @returns {Applied}
             */
            const chain = (first, then) => {
                const second = then(first.state);
                return { state: second.state, events: [...first.events, ...second.events] };
            };

            return {
                lines: [`做书本行动、研发创新板块时，每花一本书：${filled.map((row) => `${BOOK_NAME[row.color]}${describe(row)}`).join("；")}`],
                afterMove: (state, seat, step) => {
                    if (step.actor !== seat || (step.move.t !== "bookAction" && step.move.t !== "developInnovation")) return { state, events: [] };
                    const paid = step.move.books;
                    let player = state.players[seat];
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @type {Job[]} */
                    const jobs = [];
                    for (const row of rows) {
                        const count = paid[row.color] ?? 0;
                        if (count === 0 || describe(row) === "") continue;
                        if (Object.keys(row.gain).length > 0) {
                            /** @type {import("@aoi/engine/aoi").ResourceBundle} */
                            const bundle = {};
                            for (const [key, n] of Object.entries(row.gain)) bundle[/** @type {"coins" | "tools" | "power" | "vp"} */ (key)] = Number(n) * count;
                            player = gainResources(player, bundle).player;
                            events.push({ type: "faction", seat, text: `花了 ${count} 本${BOOK_NAME[row.color]}` });
                            events.push({ type: "resources", seat, delta: bundle, reason: "faction" });
                        }
                        if (row.down > 0 || row.up > 0) for (let i = 0; i < count; i++) jobs.push([row.down, row.up]);
                    }
                    const given = { ...state, players: state.players.map((p) => (p.seat === seat ? player : p)) };
                    return chain({ state: given, events }, (s) => next(s, seat, jobs));
                },
                decisions: {
                    [DOWN]: {
                        title: "花了书：任选一门学科降级（接着任选一门升级）",
                        choices: (state, seat, decision) => {
                            const jobs = jobsOf(decision);
                            const [down, up] = jobs[0];
                            return [
                                ...DISCIPLINES.filter((d) => state.players[seat].science[d] >= down)
                                    .map((d) => ({ value: d, label: `${label[d]} −${down}${up > 0 ? `，接着任选一门 +${up}` : ""}` })),
                                { value: "skip", label: `这一份不要${more(jobs)}` },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const jobs = jobsOf(decision);
                            if (value === "skip") return next(state, seat, jobs.slice(1));
                            const lowered = lower(state, seat, /** @type {Discipline} */ (value), jobs[0][0]);
                            // 降完了：这一份还要升就问升哪一门（把"降几级"记成 0），不然做下一份
                            return chain(lowered, (s) => next(s, seat, jobs[0][1] > 0 ? [[0, jobs[0][1]], ...jobs.slice(1)] : jobs.slice(1)));
                        },
                    },
                    [UP]: {
                        title: "花了书：任选一门学科升级",
                        choices: (state, seat, decision) => {
                            const jobs = jobsOf(decision);
                            const up = jobs[0][1];
                            return [
                                ...DISCIPLINES.map((d) => ({ value: d, label: `${label[d]} +${up}${canRise(state, seat, d) ? "" : "（升不动，作废）"}` })),
                                { value: "skip", label: `不升了${more(jobs)}` },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const jobs = jobsOf(decision);
                            const up = jobs[0][1];
                            if (value === "skip") return next(state, seat, jobs.slice(1));
                            const d = /** @type {Discipline} */ (value);
                            const raised = advanceScience(state, seat, d, up);
                            const got = raised.state.players[seat].science[d] - state.players[seat].science[d];
                            /** @type {GameEvent[]} */
                            const lost = got >= up ? [] : [{ type: "faction", seat, text: got === 0 ? `${label[d]}升不动，${up} 级作废` : `${label[d]}只升了 ${got} 级，${up - got} 级作废` }];
                            return chain({ state: raised.state, events: [...raised.events, ...lost] }, (s) => next(s, seat, jobs.slice(1)));
                        },
                    },
                },
            };
        },
    };
}
