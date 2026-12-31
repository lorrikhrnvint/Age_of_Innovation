// @ts-check
// 能力文件：派系特殊行动（每轮一次）：一门学科降几级，另一门升几级。
// 御灵者（《DIY种族202612_1.pdf》第 4 页）：降低任意学科 1 级，提升另一不同的学科 3 级。
//  - 降的那门要够降；升的那门不能是同一门。升的时候照常受钥匙、12 级的限制，多出来的作废
//  - 升的那门一级都升不动（没有钥匙卡在 7 级、12 级有人）也让做：照样降，升的那几级作废（秋源 12-15：规则允许）。
//    这种选法在按钮上写明"升不动"，日志里写作废了几级
//  - 占派系板上的八边形：每轮一次，默认算主行动

/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { DISCIPLINES, advanceScience } = kit.engine;
    const { lower, canRise, label } = kit.science;
    return {
        key: "scienceSwap",
        label: "派系特殊行动（每轮一次）：一门学科降几级，另一门升几级",
        from: "御灵者（DIY）",
        category: "science",
        params: [
            { key: "down", label: "降几级", kind: "int", min: 1, max: 3, default: 1 },
            { key: "up", label: "升几级", kind: "int", min: 1, max: 6, default: 3 },
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
        ],
        usesSpecial: () => true,
        brick(params) {
            const down = Number(params.down);
            const up = Number(params.up);
            const main = params.free !== true;
            /**
             * 现在能选的降法升法：降的那门够降，升的是另一门。stuck：降完以后升的那门一级都升不动
             * @param {import("@aoi/engine/aoi").GameState} state
             * @param {import("@aoi/engine/aoi").Seat} seat
             * @returns {{ down: Discipline, up: Discipline, stuck: boolean }[]}
             */
            const pairs = (state, seat) => {
                const out = [];
                for (const d of DISCIPLINES) {
                    if (state.players[seat].science[d] < down) continue;
                    // 降了以后再看另一门升不升得动：降到 7 级以下会空出一把钥匙，从 12 级降下来会空出 12 级的位置
                    const lowered = lower(state, seat, d, down).state;
                    for (const u of DISCIPLINES) if (u !== d) out.push({ down: d, up: u, stuck: !canRise(lowered, seat, u) });
                }
                return out;
            };
            return {
                lines: [`${kit.special.head(main)}：一门学科降 ${down} 级，另一门学科升 ${up} 级`],
                // 御灵者角色卡上的橙色八边形位置（老版 617×413 卡按派系板 900×610 换算）
                spot: { x: 0.1226, y: 0.366, d: 0.206 },
                ...kit.special.common,
                actions: {
                    scienceSwap: {
                        list: (state, seat) => {
                            if (kit.special.used(state.players[seat])) return null;
                            const options = pairs(state, seat);
                            if (options.length === 0) return null;
                            return {
                                // 行动菜单上每种选法写成"派系特殊行动：银行 −1，法律 +3"
                                label: "派系特殊行动",
                                main,
                                options: options.map((o) => ({
                                    args: { down: o.down, up: o.up },
                                    label: `${label[o.down]} −${down}，${label[o.up]} +${up}${o.stuck ? "（升不动，作废）" : ""}`,
                                })),
                            };
                        },
                        apply: (state, seat, args) => {
                            const pick = /** @type {{ down: Discipline, up: Discipline }} */ (args);
                            const lowered = lower(state, seat, pick.down, down);
                            const raised = advanceScience(lowered.state, seat, pick.up, up);
                            // 升了几级：超过上限（不含正在等 scienceKey 确认是否用钥匙的级数）的作废，日志里写一句
                            const beforeUp = lowered.state.players[seat].science[pick.up];
                            const possible = Math.min(beforeUp + up, kit.engine.scienceCap(lowered.state, seat, pick.up)) - beforeUp;
                            /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                            const lost = possible >= up ? [] : [{
                                type: "faction", seat,
                                text: possible === 0 ? `${label[pick.up]}升不动，${up} 级作废` : `${label[pick.up]}只升了 ${possible} 级，${up - possible} 级作废`,
                            }];
                            return { state: kit.special.mark(raised.state, seat, true), events: [...lowered.events, ...raised.events, ...lost] };
                        },
                    },
                },
            };
        },
    };
}
