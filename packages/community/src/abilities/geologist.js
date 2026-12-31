// @ts-check
// 能力文件：地质学家（DIY）。
//  - 起始：2 工程学（engineering），1 个 X 片放在地形环上自己的原生地形那一格（只是标记，前端画在规划板的地形环上）
//  - 技能 A：任何时候都不能用工具换铲子（金币买铲子那条路不看这个）
//  - 技能 B：每当因为别的原因获得铲子，铲子不拿，改成在地形环上放 1 个 X 片，或者移除地形环上的 1 个 X 片。
//    放的时候只能放在和环上已有 X 片相邻种类的地形上（地形环 7 种地形转一圈，相邻就是环上隔 1 格）；
//    环上一个 X 片都没有时，只能放在自己的原生地形上。有几把铲子就问几次
//  - 技能 C：地形环上放了 7 个 X 片，立刻把这 7 个全拿走（环清空，之后环空的规则重新来）
//  - 技能 D：只能在与地形环上某个 X 片相邻种类的地形上建工坊；这样建的工坊不用铲子；
//    建完以后在"建工坊那一格原来的地形"（地形环上对应的那一格）上放 1 个 X 片
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Terrain} Terrain */

/** 记在玩家 ext 里：地形环上有哪几种地形摆了 X 片 */
const MARK = "geologist";
/** 拿铲子换成放 / 取 X 片的决策名字 */
const PICK = "geologistX";
/** 环上放满几个就全拿走（技能 C） */
const FULL = 7;

/** 地形的中文名（照中文版配件） */
const TERRAIN_NAME = /** @type {Record<Terrain, string>} */ ({
    desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊", forest: "森林", mountain: "山脉", wasteland: "荒地",
});

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    const wheel = engine.TERRAIN_WHEEL;

    /** 地形环上转一圈的相邻：隔 1 格就是相邻（红与黄、灰相邻……7 种地形首尾相连）
     * @param {Terrain} a
     * @param {Terrain} b */
    const near = (a, b) => engine.terrainDistance(a, b) === 1;

    /** 这位玩家地形环上的 X 片（按放上去的顺序，一种地形最多 1 片）
     * @param {PlayerState} p
     * @returns {Terrain[]} */
    function ringOf(p) {
        const raw = kit.ext.get(p, MARK);
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
        const list = /** @type {{ ring?: unknown }} */ (raw).ring;
        if (!Array.isArray(list)) return [];
        const out = /** @type {Terrain[]} */ ([]);
        for (const one of list) {
            if (typeof one !== "string") continue;
            const terrain = /** @type {Terrain} */ (one);
            if (!wheel.includes(terrain) || out.includes(terrain)) continue;
            out.push(terrain);
        }
        return out;
    }

    /** 记下地形环上的 X 片
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Terrain[]} ring */
    function withRing(state, seat, ring) {
        return kit.ext.set(state, seat, MARK, { ring });
    }

    /** 现在能建工坊的地形种类：和环上某个 X 片相邻的都算（技能 D 的前半句）
     * @param {PlayerState} p
     * @returns {Terrain[]} */
    function buildTerrains(p) {
        const ring = ringOf(p);
        return wheel.filter((t) => ring.some((one) => near(one, t)));
    }

    /** 现在能往上放 X 片的地形种类（技能 B）：环空着时只能放自己的原生地形，否则只能放和已有 X 片相邻的
     * @param {PlayerState} p
     * @returns {Terrain[]} */
    function placeTerrains(p) {
        const ring = ringOf(p);
        if (ring.length === 0) return [p.homeTerrain];
        return buildTerrains(p).filter((t) => !ring.includes(t));
    }

    /** 往环上加 1 个 X 片（技能 D 建完工坊时自动加，不管相邻）；满了 7 个就全拿走（技能 C）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Terrain} terrain
     * @returns {{ state: GameState; events: GameEvent[] }} */
    function addX(state, seat, terrain) {
        const ring = ringOf(state.players[seat]);
        if (ring.includes(terrain)) return { state, events: [] };
        if (ring.length + 1 >= FULL) {
            return {
                state: withRing(state, seat, []),
                events: [
                    /** @type {GameEvent} */
                    ({ type: "faction", seat, text: `地质学家：地形环上的 X 片放满了 ${FULL} 个，整圈拿走（${[...ring, terrain].map((t) => TERRAIN_NAME[t]).join("、")}）` }),
                ],
            };
        }
        return {
            state: withRing(state, seat, [...ring, terrain]),
            events: [
                /** @type {GameEvent} */
                ({ type: "faction", seat, text: `地质学家：地形环上的${TERRAIN_NAME[terrain]}放了一个 X 片` }),
            ],
        };
    }

    /** 把一把 / 几把铲子换成放 / 取 X 片的决策。from 是换掉的那条铲子决策的编号，接着同一个编号往下问也行（编号不会撞）
     * @param {Seat} seat
     * @param {number} left
     * @param {string} from
     * @returns {import("@aoi/engine/aoi").Decision} */
    function askFor(seat, left, from) {
        return { id: `brick-${from}-geologist-x`, seat, kind: "faction", key: PICK, data: { left } };
    }

    return {
        key: "geologist",
        label: "起始 2 工程学 + 地形环上原生地形放 1 个 X 片；不能用工具换铲子；拿到的铲子改成在地形环上放 / 取 X 片；只能在和 X 片相邻种类的地形上建工坊，不用铲子",
        from: "地质学家（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "起始：2 工程学学科；地形环上自己的原生地形那一格放 1 个 X 片（只是标记，不表示版图上的东西）。",
                    "技能 A：任何时候都不能用工具换铲子（金币买铲子不受影响）。",
                    `技能 B：每当你因为别的原因获得铲子，改为在地形环上放 1 个 X 片，或者拿走地形环上的 1 个 X 片（几个铲子问几次）。放的时候只能放在和环上已有 X 片相邻种类的地形上（地形环转一圈的相邻）；环上一个都没有时，只能放在自己的原生地形上。`,
                    `技能 C：地形环上摆满 ${FULL} 个 X 片，立刻把这 ${FULL} 个全拿走。`,
                    "技能 D：你只能在与地形环上某个 X 片相邻种类的地形上建工坊，这样建的工坊不用铲子；建完以后，在建工坊那一格原来的地形上放 1 个 X 片。",
                ],
                // 开局摆放结束：地形环上自己的原生地形先摆 1 个 X 片
                setupDone(state, seat) {
                    const p = state.players[seat];
                    return withRing(state, seat, [p.homeTerrain]);
                },
                // 技能 A：工具永远换不成铲子
                modify: {
                    toolSpades(base) {
                        return base ? false : base;
                    },
                    // 技能 D：工坊只能建在和 X 片相邻种类的地形上
                    canBuild(base, ctx) {
                        if (!base) return base;
                        if (ctx.type !== "workshop") return base;
                        const hex = ctx.state.hexes[ctx.hex];
                        if (hex === undefined) return false;
                        return buildTerrains(ctx.player).includes(hex.terrain);
                    },
                    // 技能 D：这样建的工坊不用铲子
                    buildSpadeDiscount(base, ctx) {
                        if (!ctx.build) return base;
                        const hex = ctx.state.hexes[ctx.hex];
                        if (hex === undefined) return base;
                        if (!buildTerrains(ctx.player).includes(hex.terrain)) return base;
                        return Math.max(base, engine.terrainDistance(hex.terrain, ctx.player.homeTerrain));
                    },
                },
                // 技能 B：拿到的铲子不拿，换成放 / 取 X 片
                spadeInstead(state, seat, decision) {
                    if (decision.kind !== "spades" || decision.spades <= 0) return null;
                    return askFor(seat, decision.spades, decision.id);
                },
                // 技能 D：建出一座工坊以后，在建的那一格原来的地形上放 1 个 X 片（开局摆放和开局双工坊不算）
                afterMove(state, seat, step) {
                    if (state.phase !== "actions") return { state, events: [] };
                    if (step.actor !== seat) return { state, events: [] };
                    const built = step.events.filter((e) => e.type === "built" && e.seat === seat && e.structure === "workshop");
                    if (built.length === 0) return { state, events: [] };
                    let next = state;
                    /** @type {GameEvent[]} */
                    const events = [];
                    for (const one of built) {
                        if (one.type !== "built") continue;
                        // 建的那一格：改造过就用改造前的地形（terraformed 的 from），没改造就用现在的地形
                        const moved = step.events.find((e) => e.type === "terraformed" && e.seat === seat && e.hex === one.hex);
                        const terrain = moved !== undefined && moved.type === "terraformed"
                            ? moved.from
                            : next.hexes[one.hex]?.terrain;
                        if (terrain === undefined) continue;
                        const made = addX(next, seat, terrain);
                        next = made.state;
                        events.push(...made.events);
                    }
                    return { state: next, events };
                },
                status(player) {
                    const ring = ringOf(player);
                    return [
                        { label: "地形环上的 X 片", value: ring.length === 0 ? "没有" : `${ring.map((t) => TERRAIN_NAME[t]).join("、")}（${ring.length} 个）` },
                        { label: "能建工坊的地形", value: buildTerrains(player).map((t) => TERRAIN_NAME[t]).join("、") || "没有" },
                    ];
                },
                decisions: {
                    [PICK]: {
                        title: "地质学家：拿到铲子——在地形环上放 1 个 X 片，或者拿走 1 个",
                        choices(state, seat, decision) {
                            if (decision.key !== PICK) return [];
                            const p = state.players[seat];
                            const ring = ringOf(p);
                            /** @type {import("@aoi/engine/aoi").FactionChoice[]} */
                            const out = [];
                            for (const terrain of placeTerrains(p)) {
                                const next = ring.find((one) => near(one, terrain));
                                out.push({
                                    value: { op: "place", terrain },
                                    label: next === undefined
                                        ? `放在${TERRAIN_NAME[terrain]}上（环上还没有 X 片）`
                                        : `放在${TERRAIN_NAME[terrain]}上（挨着${TERRAIN_NAME[next]}）`,
                                });
                            }
                            for (const terrain of ring) out.push({ value: { op: "remove", terrain }, label: `拿走${TERRAIN_NAME[terrain]}上的 X 片` });
                            return out;
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== PICK) return { state, events: [] };
                            const asked = /** @type {{ op?: unknown; terrain?: unknown }} */ (value || {});
                            const terrain = typeof asked.terrain === "string" ? /** @type {Terrain} */ (asked.terrain) : null;
                            if (terrain === null) return { state, events: [] };
                            const p = state.players[seat];
                            const ring = ringOf(p);
                            /** @type {GameEvent[]} */
                            const events = [];
                            let next = state;
                            if (asked.op === "place") {
                                if (!placeTerrains(p).includes(terrain)) return { state, events: [] };
                                const made = addX(next, seat, terrain);
                                next = made.state;
                                events.push(...made.events);
                            } else if (asked.op === "remove") {
                                if (!ring.includes(terrain)) return { state, events: [] };
                                next = withRing(next, seat, ring.filter((one) => one !== terrain));
                                events.push(
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `地质学家：拿走地形环上${TERRAIN_NAME[terrain]}的 X 片` }),
                                );
                            } else {
                                return { state, events: [] };
                            }
                            // 还有铲子没换：接着问
                            const left = Number((/** @type {{ left?: unknown }} */ (decision.data || {})).left ?? 0);
                            if (Number.isInteger(left) && left > 1) {
                                return { state: { ...next, pending: [askFor(seat, left - 1, decision.id), ...next.pending] }, events };
                            }
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
