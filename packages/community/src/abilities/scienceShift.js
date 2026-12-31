// @ts-check
// 能力文件：派系特殊行动（每轮一次）：降几格学科，再升同样多格到别的学科。
// 伪装者（《DIY种族202612_1.pdf》第 4 页）：可下降任意学科 1~4 格，然后提升任意的不同学科 1~4 格，
// 同一学科在此特殊行动中不能升降同时进行。板上的图标：−1 ≠ +1，Max. 4。秋源 12-15 定的读法：
//  - 降几格就升几格；先降，再升；升的学科不能是这一次降过的
//  - 先降：一格一格选降哪一门，至少 1 格、最多 max 格，可以分在几门学科上，降够了选"不降了"
//  - 再升：一格一格选，只能升这一次没降过的学科；可以选"不升了"，剩下的格数作废
//  - 规则没拦着的都让做（秋源 12-15）：降了以后没有学科升得动（白降）也让降；四门都降过也行，那就没有能升的了。
//    没降过的学科都升不动时不问升哪一门，日志里写作废了几格
//  - 占派系板上的八边形：每轮一次，默认算主行动
// 做法：行动本身降第一格；后面每一格是一个专属决定（先是"降哪一门"，然后是"升哪一门"），进度记在决定的 data 里。

/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/**
 * 决定的 data。lowered：这一次降过哪几门；n：降的决定里是已经降了几格，升的决定里是还要升几格
 * @typedef {{ lowered: Discipline[], n: number }} Progress
 */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { DISCIPLINES, advanceScience } = kit.engine;
    const { lower, canRise, label } = kit.science;
    const DOWN = "scienceShiftDown";
    const UP = "scienceShiftUp";
    /** @param {import("@aoi/engine/aoi").FactionDecision} d @returns {Progress} */
    const progressOf = (d) => /** @type {Progress} */ (/** @type {unknown} */ (d.data));
    return {
        key: "scienceShift",
        label: "派系特殊行动（每轮一次）：降几格学科，再升同样多格到别的学科（降过的学科不能升）",
        from: "伪装者（DIY）",
        category: "science",
        params: [
            { key: "max", label: "一次最多降几格", kind: "int", min: 1, max: 6, default: 4 },
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
        ],
        usesSpecial: () => true,
        brick(params) {
            const max = Number(params.max);
            const main = params.free !== true;

            /**
             * 没降过的学科里，现在升得动的
             * @param {GameState} state @param {Seat} seat @param {Discipline[]} lowered
             */
            const risable = (state, seat, lowered) => DISCIPLINES.filter((d) => !lowered.includes(d) && canRise(state, seat, d));
            /**
             * 现在还能降哪几门：有级可降的都行
             * @param {GameState} state @param {Seat} seat
             */
            const lowerable = (state, seat) => DISCIPLINES.filter((d) => state.players[seat].science[d] >= 1);
            /**
             * 在队列最前面排一个决定
             * @param {GameState} state @param {Seat} seat @param {string} key @param {Progress} data
             * @returns {GameState}
             */
            const ask = (state, seat, key, data) => ({
                ...state,
                pending: [{ id: `brick-${state.version}-${key}`, seat, kind: "faction", key, data: { lowered: data.lowered, n: data.n } }, ...state.pending],
            });
            /**
             * 降完了，去升 count 格
             * @param {GameState} state @param {Seat} seat @param {Discipline[]} lowered @param {number} count
             * @returns {Applied}
             */
            const startUp = (state, seat, lowered, count) => (risable(state, seat, lowered).length > 0
                ? { state: ask(state, seat, UP, { lowered, n: count }), events: [] }
                : { state, events: [{ type: "faction", seat, text: `${lowered.length >= DISCIPLINES.length ? "四门学科都降过了" : "没降过的学科都升不动"}，${count} 格作废` }] });
            /**
             * 刚降了一格（一共降了 count 格）：还能降就接着问降哪一门，不能降了就去升
             * @param {GameState} state @param {Seat} seat @param {Discipline[]} lowered @param {number} count
             * @returns {Applied}
             */
            const afterDown = (state, seat, lowered, count) => (count < max && lowerable(state, seat).length > 0
                ? { state: ask(state, seat, DOWN, { lowered, n: count }), events: [] }
                : startUp(state, seat, lowered, count));

            return {
                // 最多 1 格时不写成"1~1 格"、也没有"分在几门学科上"这回事（12-16：检查时列出来的文案里看到的）
                lines: [max === 1
                    ? `${kit.special.head(main)}：先把一门学科降 1 格，再把另一门学科升 1 格（可以不升）`
                    : `${kit.special.head(main)}：先把学科降 1~${max} 格（可以分在几门学科上），再把这一次没降过的学科升同样多格（可以少升）`],
                // 伪装者角色卡上的橙色八边形位置（老版 617×413 卡按派系板 900×610 换算）
                spot: { x: 0.1218, y: 0.547, d: 0.222 },
                ...kit.special.common,
                actions: {
                    scienceShift: {
                        list: (state, seat) => {
                            if (kit.special.used(state.players[seat])) return null;
                            const options = lowerable(state, seat);
                            if (options.length === 0) return null;
                            return {
                                // 行动菜单上每种选法写成"派系特殊行动：银行 −1，接着再降或升别的"（和御灵者的"银行 −1，法律 +3"一个样子；写短一点，按钮窄）
                                label: "派系特殊行动",
                                main,
                                options: options.map((d) => ({ args: d, label: `${label[d]} −1，接着再降或升别的` })),
                            };
                        },
                        apply: (state, seat, args) => {
                            const d = /** @type {Discipline} */ (args);
                            const lowered = lower(kit.special.mark(state, seat, true), seat, d, 1);
                            const then = afterDown(lowered.state, seat, [d], 1);
                            return { state: then.state, events: [...lowered.events, ...then.events] };
                        },
                    },
                },
                decisions: {
                    [DOWN]: {
                        // 降了几格只写在最后一个选项上，不在每个选项后面都写一遍
                        title: `再降哪一门学科（一次最多降 ${max} 格；降几格就升几格，降过的学科不能升）`,
                        choices: (state, seat, decision) => {
                            const { lowered, n } = progressOf(decision);
                            return [
                                ...lowerable(state, seat).map((d) => ({ value: d, label: `${label[d]} −1` })),
                                { value: "stop", label: `不降了：已经降了 ${n} 格，去升 ${n} 格` },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const { lowered, n } = progressOf(decision);
                            if (value === "stop") return startUp(state, seat, lowered, n);
                            const d = /** @type {Discipline} */ (value);
                            const result = lower(state, seat, d, 1);
                            const then = afterDown(result.state, seat, lowered.includes(d) ? lowered : [...lowered, d], n + 1);
                            return { state: then.state, events: [...result.events, ...then.events] };
                        },
                    },
                    [UP]: {
                        title: "升哪一门学科（这一次降过的学科不能升）",
                        choices: (state, seat, decision) => {
                            const { lowered, n } = progressOf(decision);
                            return [
                                ...risable(state, seat, lowered).map((d) => ({ value: d, label: `${label[d]} +1` })),
                                { value: "stop", label: `不升了（剩下 ${n} 格作废）` },
                            ];
                        },
                        apply: (state, seat, decision, value) => {
                            const { lowered, n } = progressOf(decision);
                            if (value === "stop") return { state, events: [{ type: "faction", seat, text: `不升了，剩下 ${n} 格作废` }] };
                            const result = advanceScience(state, seat, /** @type {Discipline} */ (value), 1);
                            const left = n - 1;
                            if (left === 0) return result;
                            if (risable(result.state, seat, lowered).length === 0) {
                                return { state: result.state, events: [...result.events, { type: "faction", seat, text: `没降过的学科都升不动，剩下 ${left} 格作废` }] };
                            }
                            return { state: ask(result.state, seat, UP, { lowered, n: left }), events: result.events };
                        },
                    },
                },
            };
        },
    };
}
