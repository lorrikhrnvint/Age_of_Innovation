// @ts-check
// 开局积木：开局多拿 1 块本局未出现的回合奖励板块，每轮 pass 时 2 片换 2 片（两片的效果与 pass 奖励均生效；源自博物学家 DIY）。
// 独立于“科学奖励少算 N 级”（scienceBonusPenalty），两者可自由拆分组合。
/** @typedef {import("@aoi/engine/aoi").BonusTileId} BonusTileId */
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const KEY = "naturalist";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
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
     * @param {BonusTileId | null} id
     * @returns {string}
     */
    const nameOf = (id) => (id === null ? "无" : (NAME[/** @type {keyof typeof NAME} */ (id)] ?? id));

    /**
     * @param {PlayerState} player
     * @returns {Record<string, unknown>}
     */
    const rawOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
    };

    /**
     * @param {PlayerState} player
     * @returns {BonusTileId | null}
     */
    const extraOf = (player) => {
        const tile = rawOf(player).tile;
        return typeof tile === "string" ? /** @type {BonusTileId} */ (tile) : null;
    };

    /**
     * @param {PlayerState} player
     * @returns {BonusTileId | null}
     */
    const heldOf = (player) => {
        const tile = rawOf(player).held;
        return typeof tile === "string" ? /** @type {BonusTileId} */ (tile) : null;
    };

    /**
     * @param {PlayerState} player
     * @returns {string[]}
     */
    const blockedOf = (player) => {
        const raw = rawOf(player).blocked;
        return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Record<string, unknown>} patch
     */
    const setRaw = (state, seat, patch) =>
        kit.ext.set(state, seat, KEY, /** @type {import("@aoi/engine/aoi").Json} */ ({ ...rawOf(state.players[seat]), ...patch }));

    /**
     * @param {GameState} state
     * @returns {BonusTileId[]}
     */
    const tilePool = (state) => {
        /** @type {BonusTileId[]} */
        const pool = [...kit.engine.BONUS_TILE_IDS];
        if (kit.engine.expansionOf(state)) pool.push(...kit.engine.EXPANSION_BONUS_TILE_IDS);
        if (kit.engine.shipsOf(state)) pool.push(...kit.engine.SHIP_BONUS_TILE_IDS);
        if (kit.engine.rebuildEnabled(state.options)) pool.push(...kit.engine.registeredBonusTiles("rebuild"));
        return pool;
    };

    /**
     * @param {GameState} state
     * @returns {BonusTileId[]}
     */
    const unusedTiles = (state) => {
        const pool = tilePool(state);
        /** @type {Set<string>} */
        const used = new Set();
        for (const t of state.board.bonusTiles) used.add(t.id);
        for (const id of state.board.bonusTilesShown ?? []) used.add(id);
        const draft = state.board.draft;
        if (draft !== null) {
            for (const pick of draft.picks) if (pick.bonusTile !== null) used.add(pick.bonusTile);
            for (const id of draft.bonusTile) used.add(id);
            // Ban & pick 时预留的那块（博物学家旁边）
            if (typeof draft.besideBonusTile === "string") used.add(draft.besideBonusTile);
        }
        for (const q of state.players) {
            if (q.bonusTile !== null) used.add(q.bonusTile);
            const extra = extraOf(q);
            if (extra !== null) used.add(extra);
        }
        return pool.filter((id) => !used.has(id));
    };

    return {
        key: "extraBonusTile",
        label: "开局多拿 1 块本局没出现的回合奖励板块；每轮 pass 时 2 片换 2 片（两片的效果与 pass 奖励均生效）",
        from: "博物学家（DIY）",
        category: "opening",
        params: [],
        brick() {
            return {
                lines: [
                    "开局设置时，从本局没出现的回合奖励板块里抽 1 块放在角色板旁边，与手上的回合奖励板块同时生效（全摆轮抽时随机抽 1 块）。",
                    "轮抽开局（Ban & pick）时，这块在挑派系那一刻就抽好、摆在轮抽的回合奖励板块那一栏末尾（和其他板块隔开一段，别人拿不走）。",
                    "每轮 pass 时：两块回合奖励板块的 pass 奖励一起结算，再将两块旧板放回场上换取 2 块新板（刚放回的两块不能选；第 6 轮只结算不换）。",
                ],
                besideBonusTile: true,
                setupDone(state, seat) {
                    // 轮抽开局时，这块在 Ban & pick 就抽好、放在一边了（引擎记在 board.draft.besideBonusTile）
                    const draft = state.board.draft;
                    const reserved = draft === null ? undefined : draft.besideBonusTile;
                    if (typeof reserved === "string") {
                        return setRaw(state, seat, { tile: reserved, held: state.players[seat].bonusTile, blocked: [] });
                    }
                    const free = unusedTiles(state);
                    const pool = free.length > 0 ? free : tilePool(state);
                    if (pool.length === 0) return state;
                    const [index, rng] = kit.engine.randomInt(state.rng, pool.length);
                    return setRaw({ ...state, rng }, seat, { tile: pool[index], held: state.players[seat].bonusTile, blocked: [] });
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    const passed = step.events.some((e) => e.type === "passed" && e.seat === seat);
                    if (!passed) {
                        const swapped = step.events.some((e) => e.type === "tileTaken" && e.seat === seat && e.kind === "bonus")
                            && state.players[seat].bonusTile !== heldOf(state.players[seat]);
                        if (swapped) return { state: setRaw(state, seat, { held: state.players[seat].bonusTile }), events: [] };
                        return { state, events: [] };
                    }
                    const extra = extraOf(state.players[seat]);
                    if (extra === null) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    /** @type {Decision[]} */
                    const pending = [];
                    const settled = kit.engine.bonusTilePassRewards(state, seat, extra, `pass-${state.version}-naturalist`);
                    let next = /** @type {GameState} */ ({
                        ...state,
                        players: state.players.map((q) => (q.seat === seat ? settled.player : q)),
                    });
                    events.push(...settled.events);
                    pending.push(...settled.decisions);
                    events.push({ type: "faction", seat, text: `双回合奖励板：「${nameOf(extra)}」的 pass 奖励一起结算` });
                    if (state.round >= kit.engine.LAST_ROUND) {
                        const updated = setRaw(next, seat, { held: next.players[seat].bonusTile });
                        return { state: pending.length === 0 ? updated : { ...updated, pending: [...updated.pending, ...pending] }, events };
                    }
                    const held = heldOf(state.players[seat]);
                    /** @type {string[]} */
                    const blocked = [];
                    if (held !== null) blocked.push(held);
                    blocked.push(extra);
                    const board = [...next.board.bonusTiles, { id: extra, coins: 0 }];
                    const selectable = board.filter((t) => !blocked.some((id) => id === t.id));
                    if (selectable.length === 0) {
                        events.push({ type: "faction", seat, text: "双回合奖励板：场上没有别的板块可换，角色板旁边那块留在手上" });
                        const updated = setRaw(next, seat, { held: next.players[seat].bonusTile });
                        return {
                            state: pending.length === 0 ? updated : { ...updated, pending: [...updated.pending, ...pending] },
                            events,
                        };
                    }
                    next = { ...next, board: { ...next.board, bonusTiles: board } };
                    next = setRaw(next, seat, { tile: null, held: next.players[seat].bonusTile, blocked });
                    pending.push({ id: `brick-${state.version}-naturalist-take`, seat, kind: "faction", key: "naturalistTake" });
                    events.push({ type: "faction", seat, text: "双回合奖励板：两块旧板放回场上，再从场上换 1 块" });
                    return { state: { ...next, pending: [...next.pending, ...pending] }, events };
                },
                modify: {
                    extraBonusTiles(base, { player }) {
                        const tile = extraOf(player);
                        return tile === null ? base : [...base, tile];
                    },
                },
                status(player) {
                    const extra = extraOf(player);
                    return [
                        { label: "角色板旁边的回合奖励板块", value: nameOf(extra) },
                        { label: "手上两块板块", value: `${nameOf(player.bonusTile)}${extra === null ? "" : `、${nameOf(extra)}`}` },
                    ];
                },
                decisions: {
                    naturalistTake: {
                        title: "从场上挑 1 块回合奖励板块（刚放回的两块不在里面；板上金币一起拿走）",
                        choices(state, seat) {
                            const blocked = blockedOf(state.players[seat]);
                            return state.board.bonusTiles
                                .filter((t) => !blocked.some((id) => id === t.id))
                                .map((t) => ({
                                    value: { tile: t.id },
                                    label: `「${nameOf(t.id)}」${t.coins > 0 ? `（+${t.coins} 金币）` : ""}`,
                                }));
                        },
                        apply(state, seat, _decision, value) {
                            const pick = value !== null && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
                            const tile = pick.tile;
                            if (typeof tile !== "string") return { state, events: [] };
                            const idx = state.board.bonusTiles.findIndex((t) => t.id === tile);
                            if (idx < 0) return { state, events: [] };
                            const found = state.board.bonusTiles[idx];
                            const restBoard = [...state.board.bonusTiles.slice(0, idx), ...state.board.bonusTiles.slice(idx + 1)];
                            let next = /** @type {GameState} */ ({
                                ...state,
                                board: { ...state.board, bonusTiles: restBoard },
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
                            next = setRaw(next, seat, { tile: found.id, held: next.players[seat].bonusTile, blocked: [] });
                            events.push({ type: "faction", seat, text: `双回合奖励板：拿到「${nameOf(found.id)}」放在角色板旁边` });
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
