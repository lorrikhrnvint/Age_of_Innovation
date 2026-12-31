// @ts-check
// 能力文件：魔术师（DIY）——一大轮一次的技能（卡上左上角那一组：四色圆里的"1"、手掌、圆圈箭头"1x"）。
//  - 每大轮一次：任选 1 门学科前进 1 级
//  - 不占主行动、不盖橙色八边形的叉（卡上没有八边形），所以列在"自由行动"里
//  - 新的一个大轮开始时清掉"用过了"
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */

/** 这一大轮用过了没有 */
const USED = "magicianLevelUsed";

/** 四门学科（引擎的键，说明里的名字从 kit.science.label 拿） */
const DISCIPLINES = /** @type {const} */ (["banking", "law", "engineering", "medicine"]);

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 这一大轮用过了没有
     * @param {PlayerState} player
     * @returns {boolean}
     */
    const usedOf = (player) => kit.ext.get(player, USED) === true;

    return {
        key: "magicianLevel",
        label: "一大轮一次（不占主行动）：任选 1 门学科前进 1 级",
        from: "魔术师（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "一大轮一次的技能（不占主行动，用掉了不会盖橙色八边形的叉）：任选 1 门学科前进 1 级。",
                    "新的一个大轮开始时恢复。",
                ],
                // 新的大轮：清掉"用过了"
                roundStart(state, seat) {
                    return { state: kit.ext.set(state, seat, USED, false), events: [] };
                },
                // 每大轮第一次可以点：列出还能升的学科，点哪门哪门 +1 级
                actions: {
                    magicianLevel: {
                        list(state, seat) {
                            if (usedOf(state.players[seat])) return null;
                            // 只列还能升的：四门都到顶时这一项就不出现（不然会点出一个什么都没变的死循环）
                            const options = DISCIPLINES
                                .filter((discipline) => kit.science.canRise(state, seat, discipline))
                                .map((discipline) => ({ args: { discipline }, label: `${kit.science.label[discipline]} +1 级` }));
                            if (options.length === 0) return null;
                            return {
                                label: "魔术师：任选 1 门学科 +1 级（这一大轮一次，不占主行动）",
                                main: false,
                                options,
                            };
                        },
                        apply(state, seat, args) {
                            const asked = /** @type {{ discipline?: unknown }} */ (args || {});
                            const discipline = DISCIPLINES.find((d) => d === asked.discipline);
                            if (discipline === undefined) return { state, events: [] };
                            if (usedOf(state.players[seat])) return { state, events: [] };
                            if (!kit.science.canRise(state, seat, discipline)) return { state, events: [] };
                            const advanced = kit.engine.advanceScience(state, seat, /** @type {Discipline} */ (discipline), 1);
                            if (advanced.state === state) {
                                // 这门已经到顶了：不记"用过了"，让玩家换一门点
                                return { state, events: [] };
                            }
                            const next = kit.ext.set(advanced.state, seat, USED, true);
                            return {
                                state: next,
                                events: [
                                    ...advanced.events,
                                    { type: "faction", seat, text: `魔术师：${kit.science.label[discipline]} +1 级（这一大轮的技能已用）` },
                                ],
                            };
                        },
                    },
                },
                status(player) {
                    return [{ label: "本轮技能", value: usedOf(player) ? "已用（任选 1 门学科 +1 级）" : "可用：任选 1 门学科 +1 级" }];
                },
            };
        },
    };
}
