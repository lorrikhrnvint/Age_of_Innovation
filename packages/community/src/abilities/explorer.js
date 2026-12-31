// @ts-check
// 能力文件：探险家（DIY）。
//  - 起始：1 经济学（banking）+ 1 工程学（engineering），写在派系记录里
//  - 技能（建工坊时选择，不是额外再建一个）：建工坊时可以不建在自己的地形上，改成挑一格
//      · 和自己的一座建筑直接相邻（桥也算相邻：引擎统一的相邻口径）
//      · 这一格已经有其他玩家的一座建筑（别人摆的白色建筑也算；自己摆的白色建筑不算）
//      · 这一格上没有自己颜色的工坊，也还不是一格两座
//      · 地形格（河流格不行），并且够得着
//    在那里把自己的工坊当成这一格的第二座建筑放上去（HexState.second，结构上带 outpost 标记）：
//      · 不付铲子、也不改这一格的地形（地还是别人的地形），照建工坊的钱付（1 工具、2 金币）
//      · 这一座以后不能升级，但不影响这一格上别人那座主建筑照常升级
//      · 永远不进城市（city 恒为 null）；也不算自己版图的可达起点，不能拿来组城
//      · 照常算 1 座建筑、照常有能量值：吸能时同一格的建筑能量值合起来算一块地（引擎的默认口径，
//        "当你或其他玩家通过建筑获得魔力时，在同一个格上的建筑会一并计入魔力值计算"）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * 这一格上的这座建筑是不是 seat 的外派工坊（主座、第二座都看：别人那座主建筑被拿走以后它会被顶上去）
     * @param {GameState} state @param {Seat} seat @param {HexId} hex
     */
    function ownOutpost(state, seat, hex) {
        const h = state.hexes[hex];
        if (h === undefined) return false;
        const all = /** @type {(Structure | null | undefined)[]} */ ([h.structure, h.second]);
        return all.some((s) => s !== null && s !== undefined && s.outpost === true && s.owner === seat);
    }

    return {
        key: "explorer",
        label: "起始 1 经济学 1 工程学；建工坊时可以选择不建在自己地形上，改成建在「和自己建筑相邻、已有其他玩家一座建筑、没有自己工坊、也不是一格两座」的地形格上（不付铲子，付 1 工具 2 金币；之后不能升级、也不进城市）",
        from: "探险家（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "起始：1 经济学学科、1 工程学学科。",
                    "技能：建工坊时你可以选择这样建——挑一格和自己的一座建筑直接相邻、已经有其他玩家一座建筑（别人摆的白色建筑也算）、还没有自己工坊、也不是一格两座的地形格，把自己的工坊当成这一格的第二座建筑放上去（外派工坊）。",
                    "以此法建造的工坊不付铲子、也不改这一格的地形，照工坊的钱付（1 工具、2 金币）。",
                    "外派工坊以后不能升级，但不影响这一格上别人那座建筑照常升级。",
                    "外派工坊不进城市，也不算自己的可达起点；但它照常算 1 座建筑、照常有能量值，吸能时同一格的建筑能量值合起来算一块地。",
                ],
                // 引擎照这个开关在"建工坊"里列出这些格子（terraformAndBuild 的 outpost）
                outpostBuild: true,
                // 外派工坊不能升级（这一格上是自己的外派工坊、而它已经顶到主座时拦住升级；别人的建筑照常升）
                modify: {
                    canUpgrade(base, ctx) {
                        if (!base) return base;
                        if (ownOutpost(ctx.state, ctx.player.seat, ctx.hex)) return false;
                        return base;
                    },
                },
                status() {
                    return [{ label: "外派工坊", value: "建的时候付 1 工具 2 金币：不能升级、不进城市、照常算建筑和能量值" }];
                },
            };
        },
    };
}
