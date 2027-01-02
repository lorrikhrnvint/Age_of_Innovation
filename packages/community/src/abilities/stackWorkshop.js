// @ts-check
// 能力文件：小人族——改造并建造时的一个选项：在自己只有 1 座建筑的那一格再盖 1 座工坊，得 1 本任选颜色的书。
//  - 不是单独的特殊行动、不另外占主行动：走"改造（并建造）"这一个主行动（引擎的 terraformAndBuild + stack），
//    所以船只殖民（退 1 艘帆船抵掉工坊花费）时也能这么盖。
//  - 盖完这一格就有两座（HexState.second，和改造家拆出来的一样）：这一格永久不能再升级、再拆、再盖第三座，
//    但两座在组城、按建筑数计分、终局连片时各算 1 座，吸能时这一格还是算一块地（能量值取两座的和）。
//  - 工坊的钱照付（1 工具、2 金币）；退一艘帆船抵费时不用付。
/** @typedef {import("./kit.js").Kit} Kit */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    return {
        key: "stackWorkshop",
        label: "改造并建造时可以选：在自己只有 1 座建筑的那一格再盖 1 座工坊，得 1 本书（这一格以后不能升级）",
        from: "小人族（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    "改造并建造（占主行动）时可以挑自己只有 1 座建筑的那一格，再放 1 座工坊：工坊的钱照付；旁边有帆船时也可以退 1 艘抵费（殖民）。",
                    "这么做时得 1 本任选颜色的书。",
                    "盖过的这一格永久不能再升级（也不能拆开、不能再盖第三座）。",
                    "两座各算 1 座建筑（组城、按建筑数计分、终局连片都算两座）；吸能时这一格算一块地。",
                ],
                secondWorkshop: true,
                afterMove(state, seat, step) {
                    // 只在"自己刚把工坊盖成某格的第二座"这一刻给书
                    if (step.actor !== seat) return { state, events: [] };
                    const hit = step.events.some((e) => e.type === "built" && e.seat === seat && e.second === true && e.structure === "workshop");
                    if (!hit) return { state, events: [] };
                    return kit.give(state, seat, { books: 1 }, `brick-${state.version}-stackWorkshop`);
                },
            };
        },
    };
}
