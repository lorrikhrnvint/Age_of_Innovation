// @ts-check
// 能力文件：熊猫人（DIY）。
//  - 开局：2 本任选颜色的书（写在派系记录里）；开局摆放结束时，额外抽 1 块"带中立建筑"的创新板块摆到创新版图上方
//    抽的范围：宫殿、工坊、学院 / 学校、大学、纪念碑、行会 + 船扩的船坞（开船扩才有）+ 拆城扩的灯塔（开拆城才有）；
//    只从"本局没出现过的"里抽，一块都没有就忽略这条（12-30 的口径）
//  - 这块的费用固定 5 本任选颜色的书（不按规划板加书），所有玩家都能研发（引擎里就是展示区上多一格）
//  - 技能 1：熊猫人研发"带中立建筑"的创新板块时，没建出宫殿也不用另付 5 金币；另外得 2 把铲子 + 1 本书
//  - 技能 2：每次 pass，自己在版图上有几座中立建筑，就得几分、几次"任选一门学科前进 1 级"
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").InnovationId} InnovationId */

/** 会带来中立建筑的创新板块（熊猫人抽的那一块从这些里面挑） */
const NEUTRAL_TILES = ["palace", "workshop", "school", "university", "monument", "guild"];
/** 船扩的船坞（开船扩才在牌池里） */
const SHIP_NEUTRAL = "dockyard";
/** 拆城与重建扩的灯塔（开拆城才在牌池里） */
const REBUILD_NEUTRAL = "lighthouse";
/** 额外那一块的费用：5 本任选颜色的书 */
const EXTRA_BOOKS = 5;

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    /**
     * 这块创新板块在版图上会给一座中立建筑（照引擎的创新板块定义算，避免和扩展池脱节）
     * @param {string} tile
     * @param {import("@aoi/engine/aoi").SetupOptions} [options]
     */
    const isNeutralTile = (tile, options) => {
        const def = engine.innovationDef(/** @type {InnovationId} */ (tile), options ?? {});
        return def.neutral !== undefined || def.place?.neutral === true;
    };

    /**
     * 本局还没出现、这一局又用得上的"带中立建筑"的板块
     * @param {GameState} state
     * @returns {InnovationId[]}
     */
    function poolOf(state) {
        const shown = new Set(state.board.innovationDisplay.map((s) => String(s.tile)));
        return engine.availableInnovations(state.options, state.contractVersion)
            .filter((tile) => !shown.has(tile) && isNeutralTile(tile, state.options));
    }

    /**
     * seat 在版图上有几座中立建筑（自己压在格子上的那些，拆过的一格两座都算）
     * @param {GameState} state
     * @param {Seat} seat
     */
    function neutralCount(state, seat) {
        return engine.structuresOf(state, seat)
            .flatMap((hex) => engine.structuresOn(state.hexes[hex]))
            .filter((s) => s.neutral === true && s.owner === seat).length;
    }

    return {
        key: "panda",
        label: "开局 2 本书；开局多摆 1 块带中立建筑的创新板块（费用 5 本书，所有玩家都能研发）；研发带中立建筑的创新板块不付 5 金币、另得 2 铲 1 书；每次 pass 每座中立建筑 1 分 + 1 次任选学科前进 1 级",
        from: "熊猫人（DIY）",
        category: "opening",
        legacy: true,
        params: [],
        brick() {
            return {
                lines: [
                    "开局：2 本任选颜色的书。",
                    "开局摆放结束时，额外抽 1 块带中立建筑的创新板块摆在创新版图上方（宫殿、工坊、学校、大学、纪念碑、行会；开船扩还有船坞，开拆城与重建还有灯塔）。只从本局没出现过的里面抽，一块都没有就不摆。",
                    `这块创新板块的研发费用是 ${EXTRA_BOOKS} 本任选颜色的书（不按规划板那一格加书），所有玩家都可以研发。`,
                    "技能：你研发带中立建筑的创新板块时，没建出宫殿也不用另付 5 金币；另外得 2 把铲子和 1 本任选颜色的书（2 把铲子的使用顺序自己定）。",
                    "技能：每次 pass，你在版图上每有 1 座中立建筑，就得 1 分、1 次任选一门学科前进 1 级。",
                ],
                // 开局摆放结束：把额外那一块摆出来
                setupDone(state, seat) {
                    const pool = poolOf(state);
                    if (pool.length === 0) return state;
                    const [index, rng] = engine.randomInt(state.rng, pool.length);
                    const tile = pool[index];
                    return {
                        ...state,
                        rng,
                        board: {
                            ...state.board,
                            innovationDisplay: [
                                ...state.board.innovationDisplay,
                                { tile, books: { gray: EXTRA_BOOKS }, takenBy: null, extra: true },
                            ],
                        },
                    };
                },
                // 研发带中立建筑的创新板块不用另付 5 金币（书照常按这一格写的付）
                modify: {
                    innovationCost(base, ctx) {
                        if (!isNeutralTile(ctx.space.tile)) return base;
                        return { books: base.books, coins: 0 };
                    },
                },
                // 走完一步以后：研发了带中立建筑的板块 → 2 铲 1 书；自己 pass → 每座中立建筑 1 分 + 1 次任选学科
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameEvent[]} */
                    const events = [];
                    let next = state;
                    const bought = /** @type {{ tile: string } | undefined} */ (step.events.find(
                        (e) => e.type === "tileTaken" && e.kind === "innovation" && e.seat === seat && isNeutralTile(e.tile, next.options),
                    ));
                    if (bought !== undefined) {
                        const given = kit.give(next, seat, { books: 1 }, `brick-${next.version}-panda-book`);
                        next = given.state;
                        events.push(...given.events);
                        /** @type {import("@aoi/engine/aoi").Decision} */
                        const ask = {
                            id: `brick-${next.version}-panda-spades`, seat, kind: "spades", spades: 2, canBuild: true,
                        };
                        next = { ...next, pending: [ask, ...next.pending] };
                        events.push({
                            type: "faction", seat,
                            text: `熊猫人：研发了带中立建筑的创新板块「${bought.tile}」，不付 5 金币，另得 2 把铲子和 1 本书`,
                        });
                    }
                    if (step.events.some((e) => e.type === "passed" && e.seat === seat)) {
                        const n = neutralCount(next, seat);
                        if (n > 0) {
                            const given = kit.give(next, seat, { vp: n }, `brick-${next.version}-panda-pass`);
                            next = given.state;
                            events.push(...given.events);
                            /** @type {import("@aoi/engine/aoi").Decision[]} */
                            const asks = [];
                            for (let i = 0; i < n; i++) {
                                asks.push({ id: `pass-${next.version}-panda-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
                            }
                            next = { ...next, pending: [...asks, ...next.pending] };
                            events.push({
                                type: "faction", seat,
                                text: `熊猫人：pass，版图上 ${n} 座中立建筑 → ${n} 分、${n} 次任选学科前进 1 级`,
                            });
                        }
                    }
                    return { state: next, events };
                },
            };
        },
    };
}
