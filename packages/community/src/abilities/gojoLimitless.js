// @ts-check
// 被动能力-无下限（五条悟）：
// 你放置的建筑物无法为其他人带来魔力，你也无法从其他人放置的建筑物获取魔力收益（没有吸魔环节）。

/**
 * @param {import("./kit.js").Kit} _kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(_kit) {
    return {
        key: "gojoLimitless",
        label: "无下限：你放置或升级的建筑不会为其他人带来吸魔，你也无法从其他人放置或升级的建筑获取吸魔收益",
        from: "五条悟",
        category: "power",
        params: [],
        brick() {
            return {
                lines: [
                    "被动能力·无下限：你放置或升级的建筑物无法为其他人带来魔力，你也无法从其他人放置或升级的建筑物获取魔力收益（没有吸魔环节）。",
                ],
                modify: {
                    leechDisabled: () => ({ give: true, receive: true }),
                },
            };
        },
    };
}
