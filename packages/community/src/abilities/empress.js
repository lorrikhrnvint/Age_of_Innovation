// @ts-check
// 能力文件：女帝（DIY）。
//  - 开局：2 医学写在派系记录里；轮抽的这一局里宫殿板块这一类多摆 1 块（palaceDraftExtra），
//    所有人抽完以后、开局摆放（放初始工坊）之前，女帝从剩下的宫殿板块里再挑 1 块（压在自己角色板左下角，第二块宫殿板块）
//  - 技能：建出自己的宫殿以后，两块宫殿板块的效果一起生效（一次性奖励、收入、特殊行动、pass、行动得分、组城条件……），
//    这些由引擎照 palaceTilesOf 处理；这个文件只负责"再挑 1 块"和玩家卡片上的两行
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家身上：第二块宫殿板块 { tile: PalaceTileId } */
const KEY = "empress";
/** 再挑一块宫殿板块的专属决策（名字只在这里写一次） */
const PICK = "empressPick";

/** 官方 1~20 号宫殿板块的简短中文名（与前端 labels.ts 对齐；DIY 宫殿直接读 palaceModule(tile).text.name） */
/** @type {Record<number, string>} */
const OFFICIAL_PALACE_NAME = {
    1: "2工具", 2: "2铲建房", 3: "学校变行会", 4: "工坊升行会", 5: "免费能力",
    6: "学科+2", 7: "pass学校分", 8: "6能组城", 9: "飞行", 10: "12能2书",
    11: "免费城市", 12: "工坊+2分", 13: "行会+3分", 14: "跨河组城", 15: "2铲2桥2书",
    16: "任意放行会", 17: "10分", 18: "学科每级1分", 19: "pass城市分", 20: "1学者学科+4",
};
/** @type {Record<number, string>} */
const OFFICIAL_PALACE_NAME_DIY = {
    2: "2铲/航行+1", 6: "学科+3", 15: "3铲2桥2书",
};

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * 宫殿板块中文名：DIY 宫殿取模块登记名，官方 1~20 号取对应简短中文名
     * @param {number} tile
     * @param {boolean} [diyTiles]
     * @returns {string}
     */
    const tileName = (tile, diyTiles = false) =>
        kit.engine.palaceModule(tile)?.text.name
        ?? (diyTiles ? OFFICIAL_PALACE_NAME_DIY[tile] : undefined)
        ?? OFFICIAL_PALACE_NAME[tile]
        ?? `宫殿板块 #${tile}`;
    /**
     * 记在玩家身上的第二块宫殿板块（优先读 ext.empress.tile，兼容旧存档 player.secondPalaceTile）
     * @param {PlayerState} player
     * @returns {import("@aoi/engine/aoi").PalaceTileId | null}
     */
    const secondOf = (player) => {
        const stored = kit.ext.get(player, KEY);
        if (stored !== null && typeof stored === "object" && !Array.isArray(stored)) {
            const tile = /** @type {Record<string, unknown>} */ (stored).tile;
            if (typeof tile === "number") return tile;
        }
        return player.secondPalaceTile ?? null;
    };

    /**
     * 轮抽剩下、还没人拿的宫殿板块（固定组合开局没有轮抽池，是空的）
     * @param {GameState} state
     * @returns {number[]}
     */
    const leftoverPalaces = (state) => {
        const draft = state.board.draft;
        return draft === null || draft === undefined ? [] : [...draft.palaceTile];
    };

    /**
     * 把挑中的那一块从轮抽剩下的宫殿板块里拿走
     * @param {GameState} state
     * @param {number} tile
     * @returns {GameState}
     */
    const takeFromPool = (state, tile) => {
        const draft = state.board.draft;
        if (draft === null || draft === undefined) return state;
        return { ...state, board: { ...state.board, draft: { ...draft, palaceTile: draft.palaceTile.filter((t) => t !== tile) } } };
    };

    return {
        key: "empress",
        label: "开局轮抽的宫殿板块多摆 1 块，开局摆放之前从剩下的里再挑 1 块（建出宫殿后两块一起生效）",
        from: "女帝（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: [
                    "开局：轮抽的这一局里宫殿板块多摆 1 块，所有人抽完以后、开局摆放（放初始工坊）之前，从剩下的宫殿板块里再挑 1 块，压在自己角色板左下角。",
                    "建出自己的宫殿以后，两块宫殿板块的效果一起生效：一次性奖励、特殊能力（点第二块上的橙色八边形）、收入、pass 得分、行动得分、组城条件等都算。",
                    "第二块宫殿板块的特殊行动也只在宫殿建好以后才能做；两块各占一次主行动、各在本轮记一次。",
                ],
                // 轮抽时宫殿板块多摆 1 块（通用引擎钩子 draftExtra）
                draftExtra: { palaceTile: 1 },
                modify: {
                    extraPalaceTiles(base, { player }) {
                        const tile = secondOf(player);
                        return tile === null || base.includes(tile) ? base : [...base, tile];
                    },
                },
                // 开局摆放开始前（放第一座初始工坊之前）：从剩下的宫殿板块里再挑 1 块
                setupBefore(state, seat) {
                    if (secondOf(state.players[seat]) !== null) return state;
                    if (leftoverPalaces(state).length === 0) return state;
                    /** @type {Decision} */
                    const ask = { id: `brick-${state.version}-${seat}-${PICK}`, seat, kind: "faction", key: PICK };
                    return { ...state, pending: [ask, ...state.pending] };
                },
                decisions: {
                    [PICK]: {
                        title: "女帝：从剩下的宫殿板块里再拿 1 块（宫殿建好以后它的效果也生效）",
                        choices(state, seat) {
                            if (secondOf(state.players[seat]) !== null) return [];
                            const left = leftoverPalaces(state);
                            if (left.length === 0) return [{ value: -1, label: "没有剩余宫殿板块，跳过" }];
                            const diy = state.options.diyTiles === true;
                            return left.map((tile) => ({ value: tile, label: tileName(tile, diy) }));
                        },
                        apply(state, seat, _decision, value) {
                            if (typeof value !== "number" || value < 0 || !leftoverPalaces(state).includes(value)) return { state, events: [] };
                            let next = kit.ext.set(state, seat, KEY, { tile: value });
                            next = takeFromPool(next, value);
                            return {
                                state: next,
                                events: [{ type: "faction", seat, text: `女帝：再拿 1 块宫殿板块（${tileName(value, state.options.diyTiles === true)}），压在角色板左下角` }],
                            };
                        },
                    },
                },
                status(player) {
                    const built = player.buildingsLeft.palace === 0;
                    const second = secondOf(player);
                    return [
                        {
                            label: "第二块宫殿板块",
                            value: second === null
                                ? "还没有（固定组合开局没有轮抽池，暂时拿不到第二块）"
                                : `${tileName(second)}${built ? "（已生效，和自己的宫殿板块一起）" : "（宫殿还没建好，建好以后才生效）"}`,
                        },
                        {
                            label: "宫殿",
                            value: built ? "已建好：两块宫殿板块的效果都在算" : "还没建好",
                        },
                    ];
                },
            };
        },
    };
}
