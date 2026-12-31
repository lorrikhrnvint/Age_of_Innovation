// @ts-check
// 能力文件：探险家（DIY）。
//  - 起始：1 经济学（banking）+ 1 工程学（engineering），写在派系记录里
//  - 技能（建工坊时触发，可选）：每次自己建出一座工坊，可以再放 1 座自己颜色的"外派工坊"，放在：
//      · 和自己的一座建筑直接相邻（桥也算相邻：引擎统一的相邻口径）
//      · 这一格已经有其他玩家的一座建筑（白色中立建筑不算"其他玩家"）
//      · 这一格上没有自己颜色的工坊
//      · 这一格还不是一格两座（改造家、双筑人、小人族堆出来的两座格子不能再放）
//      · 地形格（河流格不行）
//    外派工坊不付铲子、不改造地形，照工坊的钱付（1 工具、2 金币）。它坐在别人建筑的同一格里
//    （HexState.second，结构上带 outpost 标记）：
//      · 不能升级，也不影响那一格上别人那座主建筑照常升级
//      · 永远不进城市（city 恒为 null）；也不算自己版图的可达起点，不能拿来组城
//      · 照常算 1 座建筑、照常有能量值：吸能时同一格的建筑能量值合起来算一块地（引擎的默认口径，
//        "当你或其他玩家通过建筑获得魔力时，在同一个格上的建筑会一并计入魔力值计算"）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/** 放外派工坊的决策名字 */
const PICK = "explorerOutpost";
/** 外派工坊要付的钱（铲子不付，地形也不改） */
const COST = { tools: 1, coins: 2 };

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;

    /**
     * 这一格上的这座建筑是不是 seat 的外派工坊（主座、第二座都看：别人那座主建筑被拿走以后它会被顶上去）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    function ownOutpost(state, seat, hex) {
        const h = state.hexes[hex];
        if (h === undefined) return false;
        const all = /** @type {(Structure | null | undefined)[]} */ ([h.structure, h.second]);
        return all.some((s) => s !== null && s !== undefined && s.outpost === true && s.owner === seat);
    }

    /**
     * 这一格上有没有 seat 的工坊（外派的或者普通的）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    function ownWorkshopThere(state, seat, hex) {
        const h = state.hexes[hex];
        if (h === undefined) return false;
        const all = /** @type {(Structure | null | undefined)[]} */ ([h.structure, h.second]);
        return all.some((s) => s !== null && s !== undefined && s.owner === seat && s.type === "workshop");
    }

    /**
     * 这一格能不能放外派工坊
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    function canPlace(state, seat, hex) {
        if (engine.isRiverHex(state, hex)) return false;
        if (engine.isHexLocked(state, hex)) return false;
        const h = state.hexes[hex];
        if (h === undefined || h.structure === null) return false;
        // 这一格得是别人的建筑：不是自己的、也不是白色中立
        if (h.structure.owner === seat) return false;
        if (h.structure.neutral === true) return false;
        // 已经没有两座、也没有自己颜色的工坊
        if (h.second !== undefined) return false;
        if (ownWorkshopThere(state, seat, hex)) return false;
        // 和自己的一座非外派建筑直接相邻
        const geo = engine.geometryOf(state);
        return Object.keys(state.hexes).some((id) => {
            const s = state.hexes[id].structure;
            return s !== null && s.owner === seat && s.outpost !== true && engine.isAdjacent(geo, state.bridges, hex, id);
        });
    }

    /**
     * 现在能放外派工坊的所有格子
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    function spotsOf(state, seat) {
        return Object.keys(state.hexes).sort().filter((hex) => canPlace(state, seat, hex));
    }

    return {
        key: "explorer",
        label: "起始 1 经济学 1 工程学；建工坊时可以再在「和自己建筑相邻、已有其他玩家一座建筑、没有自己工坊、也不是一格两座」的地形格上放 1 个自己颜色的外派工坊（不付铲子，付 1 工具 2 金币；之后这座工坊不能升级、也不进城市）",
        from: "探险家（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "起始：1 经济学学科、1 工程学学科。",
                    "技能：每当你建出 1 座工坊，你可以再在自己的一座建筑直接相邻、已经有其他玩家一座建筑、没有自己工坊、也不是一格两座的地形格上，放 1 个自己颜色的工坊（外派工坊）。",
                    `外派工坊不付铲子、也不改这一格的地形，照工坊的钱付（1 工具、2 金币）。`,
                    "外派工坊以后不能升级，但不影响这一格上别人那座建筑照常升级。",
                    "外派工坊照常算 1 座建筑、照常有能量值；吸能时同一格的建筑能量值合起来算一块地（你或别人通过建筑拿能量都是这么算）。",
                ],
                // 外派工坊不能升级（这一格上是自己的外派工坊时拦住升级；别人的建筑照常升）
                modify: {
                    canUpgrade(base, ctx) {
                        if (!base) return base;
                        if (ownOutpost(ctx.state, ctx.player.seat, ctx.hex)) return false;
                        return base;
                    },
                },
                status() {
                    return [{ label: "外派工坊", value: "放的时候付 1 工具 2 金币：不能升级、不进城市、照常算建筑和能量值" }];
                },
                // 建出一座工坊以后：问要不要在这一格的邻居里再放一个外派工坊（开局摆放不触发）
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    if (state.phase === "setup") return { state, events: [] };
                    const built = step.events.filter((e) => e.type === "built" && e.seat === seat && e.structure === "workshop");
                    if (built.length === 0) return { state, events: [] };
                    const p = state.players[seat];
                    const count = Math.min(built.length, p.buildingsLeft.workshop ?? 0);
                    if (count <= 0) return { state, events: [] };
                    if (spotsOf(state, seat).length === 0) return { state, events: [] };
                    // 钱不够就干脆不问（付得起才列出来）
                    if (kit.pay(state, seat, COST) === null) return { state, events: [] };
                    /** @type {import("@aoi/engine/aoi").Decision[]} */
                    const asks = Array.from({ length: count }, (_, i) => ({
                        id: `explorer-${seat}-${state.version}-${i}`, seat, kind: "faction", key: PICK, data: {},
                    }));
                    return { state: { ...state, pending: [...asks, ...state.pending] }, events: [] };
                },
                decisions: {
                    // 建完工坊以后：挑一格放外派工坊，或者这次不放
                    [PICK]: {
                        title: "探险家：要不要在别人建筑那一格再放一个自己的工坊（不付铲子，付 1 工具 2 金币）",
                        choices(state, seat, decision) {
                            if (decision.key !== PICK) return [];
                            const p = state.players[seat];
                            const canPay = (p.buildingsLeft.workshop ?? 0) >= 1 && kit.pay(state, seat, COST) !== null;
                            const spots = canPay ? spotsOf(state, seat) : [];
                            return [
                                ...spots.map((hex) => ({ value: { hex }, label: `${hex}：在那里放一个工坊`, hex })),
                                { value: { hex: "" }, label: "这次不放" },
                            ];
                        },
                        apply(state, seat, decision, value) {
                            if (decision.key !== PICK) return { state, events: [] };
                            const hex = String((/** @type {{ hex?: unknown }} */ (value || {})).hex ?? "");
                            if (hex === "") return { state, events: [] };
                            if (!spotsOf(state, seat).includes(hex)) return { state, events: [] };
                            const paid = kit.pay(state, seat, COST);
                            if (paid === null) return { state, events: [] };
                            const next = paid.state;
                            const p = next.players[seat];
                            // 规划板上得真的还有一座工坊（问完到答之间可能被别的决策拿走了，不能凭空造一座出来）
                            if ((p.buildingsLeft.workshop ?? 0) < 1) return { state, events: [] };
                            const h = next.hexes[hex];
                            /** @type {Structure} */
                            const outpost = { owner: seat, type: "workshop", neutral: false, annex: false, city: null, outpost: true };
                            const hexes = { ...next.hexes, [hex]: { ...h, second: outpost } };
                            const player = { ...p, buildingsLeft: { ...p.buildingsLeft, workshop: p.buildingsLeft.workshop - 1 } };
                            const turn = next.turn;
                            return {
                                state: {
                                    ...next,
                                    hexes,
                                    players: next.players.map((q) => (q.seat === seat ? player : q)),
                                    // 照建造算：这一格记进本回合的建造记录（回合结束时邻居可以照常吸能）
                                    ...(turn !== null && turn.seat === seat ? { turn: { ...turn, builtHexes: [...turn.builtHexes, hex] } } : {}),
                                },
                                events: [
                                    ...paid.events,
                                    /** @type {GameEvent} */
                                    ({ type: "faction", seat, text: `探险家：在 ${hex} 上放了一个外派工坊（不付铲子，以后不能升级）` }),
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
