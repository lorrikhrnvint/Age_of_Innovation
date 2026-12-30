// @ts-check
// 能力文件：博物学家（DIY）。
//  - 开局：1 门任意学科 +1 级、另 1 门任意学科 +1 级（记录里把"开局学科选择"设成 2 次，开局资源留空）
//  - 开局设置时，从"本局没出现"的回合奖励板块里抽 1 块，放在角色板旁边，一起归博物学家。
//    记在玩家身上的 ext.naturalist.tile 里
//  - 每轮 pass 时：手上 2 片板块交换掉、再拿 2 片新的（连同上面积攒的金币）。
//    引擎的 pass 自己换掉 1 片（把旧片放回场上、从场上拿 1 片），这里补另一片：
//    先结算角色板旁边那一小片板块的 pass 奖励，把它放回场上，再排一个"从场上挑 1 片"的决策
//    第 1 轮 pass 也一样：开局那片 + 这一轮引擎换来的 1 片算手牌，pass 以后手上就是 2 片
//  - 每轮结算科学奖励时，对应学科视为减少 2 级计算（不会算成负的）
/** @typedef {import("@aoi/engine/aoi").BonusTileId} BonusTileId */
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 角色板旁边那片板块记在玩家身上的哪个 key（值是 { tile: 板块 id 或 null }） */
const KEY = "naturalist";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 回合奖励板块的中文简称（只用在玩家卡片和日志上） */
    const NAME = {
        riverWorkshop: "河边工坊", scholarSend: "派学者", guildBuild: "建行会", bigBuildingsPass: "大建筑",
        spadeAction: "铲子", bridgeAction: "建桥", levelAction: "学科", schoolsPass: "学校",
        power4coins2: "能量和金币", coins6: "6 金币",
        timeTravelAction: "时间旅行", bridgePass: "桥", workshopPass: "工坊",
        tradeMarkScholar: "跳过信仰+船", competencyBook: "能力板块得书", guildTools: "行会得工人",
        tradeMarkScore: "贸易标记得分", coloniseScore: "殖民得分", cityShip: "城市得船", shipMoveBonus: "船只+移动",
        rebuildGuildScore: "行会得分", rebuildBigBooks: "大建得书", rebuildSailingPass: "航行等级分",
        rebuildCityScore: "建城得分", rebuildSettlementPass: "聚落得分", rebuildPublicBean: "公共行动得豆",
        rebuildInnovationDiscount: "创新少书",
    };

    /**
     * 板块的中文名字（不认识就报 id）
     * @param {BonusTileId | null} id
     * @returns {string}
     */
    const nameOf = (id) => (id === null ? "无" : (NAME[/** @type {keyof typeof NAME} */ (id)] ?? id));

    /**
     * 角色板旁边那片板块是哪个（没有就是 null）
     * @param {PlayerState} player
     * @returns {BonusTileId | null}
     */
    const extraOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
        const tile = /** @type {Record<string, unknown>} */ (raw).tile;
        return typeof tile === "string" ? /** @type {BonusTileId} */ (tile) : null;
    };

    /**
     * 记下角色板旁边那片板块（null = 现在手上没有）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {BonusTileId | null} tile
     * @returns {GameState}
     */
    const setExtra = (state, seat, tile) => kit.ext.set(state, seat, KEY, { tile });

    /**
     * 这一局还没出现过的回合奖励板块：版图上摆着的、别人已经拿到手上的都不算。
     * 没被选中的固定组合、轮抽里没人要的那些本来就不在本局里，可以拿来用。
     * 开了哪个扩展就只从那几个扩展的池子里算
     * @param {GameState} state
     * @returns {BonusTileId[]}
     */
    const unusedTiles = (state) => {
        /** @type {BonusTileId[]} */
        const pool = [...kit.engine.BONUS_TILE_IDS];
        if (kit.engine.expansionOf(state)) pool.push(...kit.engine.EXPANSION_BONUS_TILE_IDS);
        if (kit.engine.shipsOf(state)) pool.push(...kit.engine.SHIP_BONUS_TILE_IDS);
        if (kit.engine.rebuildEnabled(state.options)) pool.push(...kit.engine.REBUILD_BONUS_TILE_IDS);
        /** @type {Set<string>} */
        const used = new Set();
        for (const t of state.board.bonusTiles) used.add(t.id);
        const draft = state.board.draft;
        if (draft !== null) for (const pick of draft.picks) if (pick.bonusTile !== null) used.add(pick.bonusTile);
        for (const q of state.players) {
            if (q.bonusTile !== null) used.add(q.bonusTile);
            const extra = extraOf(q);
            if (extra !== null) used.add(extra);
        }
        return pool.filter((id) => !used.has(id));
    };

    return {
        key: "naturalist",
        label: "开局多拿 1 块本局没出现的回合奖励板块；每轮 pass 时 2 片换 2 片（两片的 pass 奖励都结算）；结算科学奖励时对应学科视为少 2 级",
        from: "博物学家（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: [
                    "开局：1 门任意学科前进 1 级、另 1 门任意学科前进 1 级（在角色记录里把“开局学科选择”设成 2 次，开局资源不用填）。",
                    "开局设置时，从本局没出现的回合奖励板块里抽 1 块放在角色板旁边，和角色一起归你（玩家卡片上会看到是哪一块）。",
                    "每轮 pass 时：交换掉手上 2 块回合奖励板块，再拿 2 块新的（连同上面积攒的金币）。两块的 pass 奖励都结算。",
                    "第 1 轮 pass 也一样：开局那块 + 这一轮正常换来的那块，pass 以后手上就是 2 块。第 6 轮 pass 不换，只结算。",
                    "每轮结算科学奖励时，回合计分板块指定的那门学科视为少 2 级（等级不会算成负的）。",
                ],
                // 开局：从本局没出现的板块里抽 1 块放角色板旁边
                setupDone(state, seat) {
                    const free = unusedTiles(state);
                    const pick = free[0];
                    if (pick === undefined) return state;
                    return setExtra(state, seat, pick);
                },
                // pass 以后补上另一半：结算角色板旁边那块板块的 pass 奖励、放回场上，再挑 1 块新的
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    if (!step.events.some((e) => e.type === "passed" && e.seat === seat)) return { state, events: [] };
                    const extra = extraOf(state.players[seat]);
                    if (extra === null) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @type {Decision[]} */
                    const pending = [];
                    // 1. 角色板旁边那块板块的 pass 奖励（和引擎给手上那块结算的是同一份算法）
                    const settled = kit.engine.bonusTilePassRewards(state, seat, extra, `brick-${state.version}-naturalist-pass`);
                    let next = /** @type {GameState} */ ({
                        ...state,
                        players: state.players.map((q) => (q.seat === seat ? settled.player : q)),
                    });
                    events.push(...settled.events);
                    pending.push(...settled.decisions);
                    // 板块上的"每几个贸易标记前进几级"（船扩）也一起算
                    const marks = kit.engine.bonusTileDef(extra, state.options).passTradeMarks;
                    if (marks !== undefined) {
                        const levels = Math.floor(kit.engine.tradeMarksOnBoard(next, seat) / marks.per) * marks.levels;
                        for (let i = 0; i < levels; i += 1) {
                            pending.push({ id: `brick-${state.version}-naturalist-marks-${i}`, seat, kind: "scienceLevels", levels: 1 });
                        }
                    }
                    events.push({ type: "faction", seat, text: `博物学家：「${nameOf(extra)}」的 pass 奖励一起结算` });
                    // 2. 第 6 轮不换板块：这片就留在角色板旁边，游戏结束
                    if (state.round >= kit.engine.LAST_ROUND) {
                        return { state: next, events };
                    }
                    // 3. 把手上的旧片放回场上（金币已经拿走了），排一个"从场上挑 1 片"的决策
                    next = {
                        ...next,
                        board: { ...next.board, bonusTiles: [...next.board.bonusTiles, { id: extra, coins: 0 }] },
                    };
                    next = setExtra(next, seat, null);
                    if (next.board.bonusTiles.length > 0) {
                        pending.push({ id: `brick-${state.version}-naturalist-take`, seat, kind: "faction", key: "naturalistTake" });
                        events.push({ type: "faction", seat, text: `博物学家：第二片板块放回场上，还要从场上再换 1 片` });
                    }
                    return { state: { ...next, pending: [...next.pending, ...pending] }, events };
                },
                // 轮末科学奖励：这门学科少 2 级算
                modify: {
                    scienceBonusLevels(base) {
                        return base - 2;
                    },
                },
                status(player) {
                    const extra = extraOf(player);
                    return [
                        { label: "角色板旁边的回合奖励板块", value: nameOf(extra) },
                        { label: "手上两块板块", value: `${nameOf(player.bonusTile)}${extra === null ? "" : `、${nameOf(extra)}`}` },
                        { label: "科学奖励", value: "回合计分板块指定的学科视为少 2 级" },
                    ];
                },
                decisions: {
                    naturalistTake: {
                        title: "博物学家：从场上挑 1 块回合奖励板块（上面积攒的金币一起拿走）",
                        choices(state, seat) {
                            return state.board.bonusTiles.map((t) => ({
                                value: { tile: t.id },
                                label: `「${nameOf(t.id)}」${t.coins > 0 ? `（+${t.coins} 金币）` : ""}`,
                            }));
                        },
                        apply(state, seat, decision, value) {
                            const pick = value !== null && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
                            const tile = pick.tile;
                            if (typeof tile !== "string") return { state, events: [] };
                            const found = state.board.bonusTiles.find((t) => t.id === tile);
                            if (found === undefined) return { state, events: [] };
                            let next = /** @type {GameState} */ ({
                                ...state,
                                board: { ...state.board, bonusTiles: state.board.bonusTiles.filter((t) => t.id !== tile) },
                            });
                            /** @type {GameEvent[]} */
                            const events = [{ type: "tileTaken", seat, tile: found.id, kind: "bonus" }];
                            if (found.coins > 0) {
                                next = {
                                    ...next,
                                    players: next.players.map((q) => (q.seat === seat ? { ...q, coins: q.coins + found.coins } : q)),
                                };
                                events.push({ type: "resources", seat, delta: { coins: found.coins }, reason: "bonusTile" });
                            }
                            next = setExtra(next, seat, found.id);
                            events.push({ type: "faction", seat, text: `博物学家：拿到「${nameOf(found.id)}」放在角色板旁边` });
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
