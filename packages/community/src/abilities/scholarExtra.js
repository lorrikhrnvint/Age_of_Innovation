// @ts-check
// 能力文件：派学者时，那门学科多前进几级。
// 元素法师、元素祭司（《DIY种族202612_1.pdf》第 4 页）：每次通过放置学者提升学科轨道时，可额外提升 1 级对应学科。
//  - 用的是引擎留的口子 scholarLevels（M7-1）：派学者前进几级，引擎算出来以后交给派系改
//  - 把学者退回供应区（任选学科 +1 级）的那一种也加（秋源 12-15 定的）
//  - 超过上限的照常作废

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    return {
        key: "scholarExtra",
        label: "派学者时，那门学科多前进几级（把学者退回供应区的那一种也加）",
        from: "元素法师、元素祭司（DIY）",
        category: "science",
        params: [{ key: "levels", label: "多几级", kind: "int", min: 1, max: 2, default: 1 }],
        brick(params) {
            const n = Number(params.levels);
            return {
                lines: [`派学者时，那门学科多前进 ${n} 级（把学者退回供应区的那一种也加）`],
                modify: { scholarLevels: (base) => base + n },
            };
        },
    };
}
