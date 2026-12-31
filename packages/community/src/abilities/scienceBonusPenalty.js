// @ts-check
// 原子能力：轮末结算科学奖励时，回合计分板块指定的学科等级视为少 N 级（最低 0 级；源自博物学家 DIY）。

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    void kit;
    return {
        key: "scienceBonusPenalty",
        label: "轮末学科奖励时，对应学科等级视为少 N 级（最低 0 级）",
        from: "博物学家（DIY）",
        category: "pass",
        params: [{ key: "levels", label: "少算几级", kind: "int", min: 1, max: 4, default: 2 }],
        brick(params) {
            const levels = Math.max(1, Math.min(4, Number(params.levels ?? 2)));
            return {
                lines: [`每轮结算科学奖励时，回合计分板块指定的那门学科视为少 ${levels} 级（最低按 0 级算）。`],
                modify: {
                    scienceBonusLevels(base) {
                        return base - levels;
                    },
                },
                status() {
                    return [{ label: "科学奖励", value: `回合计分板块指定的学科视为少 ${levels} 级` }];
                },
            };
        },
    };
}
