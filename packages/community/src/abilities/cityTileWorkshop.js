// 能力文件：游侠——每获得一块城市奖励片（城市板块），当场可以免费在任意一个空的原生地放 1 座工坊。
//  - 顺序自由：拿片的那一刻先弹一次"放不放"。当场放就是"先放工坊、再结算片的资源"；
//    挑"先结算片的资源"就把这次放工坊排到片的效果（铲子、书……）后面，等片结算完再放。
//  - 只能在拿片的这一刻放：没有"留着下次再放"的按钮，这次选了不放就没了。
//  - 开局也拿 1 块城市奖励片（参数 startTile），那片同样触发一次技能。
//  - 放工坊的规矩和宫殿板块 16 放行会、蜥蜴组城放工坊一样：空的原生地格、不用在可达范围内、不花钱；
//    从规划板上拿，照常算建造（邻居吸能、行动计分、可能组成城市）。
export default function ability(kit) {
    return {
        key: "cityTileWorkshop",
        label: "每获得一块城市奖励片：当场免费在任意一个空的原生地放 1 座工坊（可以先放工坊，也可以先结算片的资源再放）",
        from: "游侠（DIY）",
        category: "city",
        legacy: true,
        params: [{ key: "startTile", label: "开局也拿 1 块城市奖励片（游侠）", kind: "bool" }],
        brick(params) {
            const START_TILE = params.startTile === true;
            const DECISION = "cityTileWorkshop";

            // 能放工坊的格子：空的、自己的家园地形。规划板上没有工坊时一个都没有
            const spots = (state, seat) => {
                const p = state.players[seat];
                if (Number(p.buildingsLeft.workshop ?? 0) < 1) return [];
                return Object.keys(state.hexes)
                    .filter((hex) => {
                        const h = state.hexes[hex];
                        if (h.terrain !== p.homeTerrain) return false;
                        // 有建筑（含拆过的格子）、有别人放的时间旅行标记、被地质学家等限制建造都不行
                        if (kit.engine.occupiedError(state, seat, hex) !== null) return false;
                        return kit.engine.canBuildHere(state, p, hex, "workshop");
                    })
                    .sort();
            };

            // 放一座工坊：算建造，记进这一回合建过的格子（回合结束邻居吸能）
            const place = (state, seat, hex) => {
                const p = state.players[seat];
                const h = state.hexes[hex];
                const structure = { owner: seat, type: "workshop", neutral: false, annex: false, city: null };
                const turn = state.turn !== null && state.turn.seat === seat
                    ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
                    : state.turn;
                return {
                    state: {
                        ...state,
                        hexes: { ...state.hexes, [hex]: { ...h, structure } },
                        players: state.players.map((q) => (q.seat === seat
                            ? { ...q, buildingsLeft: { ...q.buildingsLeft, workshop: q.buildingsLeft.workshop - 1 } }
                            : q)),
                        turn,
                    },
                    events: [{ type: "built", seat, hex, structure: "workshop" }],
                };
            };

            // 排这次的决定。late=true：放在队尾，等片自己的效果（铲子、选颜色）先结算完
            const queue = (state, seat, late, index = 0) => {
                const suffix = index === 0 ? "" : `-${index}`;
                const decision = {
                    id: `brick-${state.version}-${seat}-cityTileWorkshop-${late ? "after" : "now"}${suffix}`,
                    seat, kind: "faction", key: DECISION, data: { late },
                };
                return {
                    ...state,
                    pending: late ? [...state.pending, decision] : [decision, ...state.pending],
                };
            };

            return {
                lines: [
                    "每当你获得一块城市奖励片，可以当场免费在游戏版图上任意一个空的原生地格上放 1 座工坊。",
                    "先放工坊、还是先结算城市奖励片的资源（比如两把铲子），你自己挑：拿片时先弹一次，当场放就是先放工坊；挑“先结算片的资源”就等片结算完再放。",
                    "只能在拿片的这一刻放：这次不放了，这一次技能就没了（不能留到自己的回合再放）。",
                    "放工坊不用在可达范围内、不用改造、不花钱；从规划板上拿，照常算建造（邻居吸能、行动计分、可能组成城市）。",
                    ...(START_TILE ? ["开局也拿 1 块城市奖励片（自己挑），那片同样触发这次免费工坊。"] : []),
                ],
                ...(START_TILE ? {
                    setupDone(state, seat) {
                        // 开局拿 1 块城市奖励片：照引擎的"选城市板块"决策排一次（cityId 写 -1：地图上没有这座城市）
                        const options = kit.engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
                        if (options.length === 0) return state;
                        const decision = { id: `brick-${state.version}-${seat}-cityTileStart`, seat, kind: "cityTile", cityId: -1, options };
                        return { ...state, pending: [decision, ...state.pending] };
                    },
                } : {}),
                afterMove(state, seat, step) {
                    // 这一步里自己拿了几块城市奖励片（选城市板块会产生 tileTaken 事件，kind 是 city）
                    let taken = 0;
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.type === "tileTaken" && e.kind === "city" && e.seat === seat) taken += 1;
                    }
                    if (taken === 0) return { state, events: [] };
                    const events = [{ type: "faction", seat, text: `游侠：拿到 ${taken} 块城市奖励片，可以当场免费放 ${taken} 座工坊（在空的原生地上）` }];
                    // 规划板上没有工坊、或者没有空的原生地：放不了，一次都不排
                    if (spots(state, seat).length === 0) return { state, events };
                    let next = state;
                    for (let i = 0; i < taken; i += 1) next = queue(next, seat, false, i);
                    return { state: next, events };
                },
                decisions: {
                    [DECISION]: {
                        title: "技能：免费在一个空的原生地上放一座工坊（只能现在放）",
                        choices(state, seat, decision) {
                            const late = decision.data !== null && typeof decision.data === "object" && decision.data.late === true;
                            const hexes = spots(state, seat);
                            const list = hexes.map((hex) => ({ value: { hex }, label: `${hex}：放 1 座工坊`, hex }));
                            // 还在拿片的这一刻：可以先结算片的资源再放
                            if (!late) list.push({ value: { later: true }, label: "先结算片的资源，再放工坊" });
                            list.push({ value: { skip: true }, label: "这次不放了" });
                            return list;
                        },
                        apply(state, seat, decision, value) {
                            if (value === null || typeof value !== "object") throw new Error("要挑一个选项");
                            if (value.later === true) {
                                // 片的效果（铲子、选颜色）先结算，放工坊排到队尾
                                return {
                                    state: queue(state, seat, true),
                                    events: [{ type: "faction", seat, text: "游侠：先结算城市奖励片的资源，再把工坊放下去" }],
                                };
                            }
                            if (value.skip === true) {
                                return { state, events: [{ type: "faction", seat, text: "游侠：这次不放工坊，这一次技能就没了" }] };
                            }
                            const hex = String(value.hex);
                            if (!spots(state, seat).includes(hex)) throw new Error(`这一格不能放工坊：${hex}`);
                            const placed = place(state, seat, hex);
                            return {
                                state: placed.state,
                                events: [...placed.events, { type: "faction", seat, text: `游侠：免费在 ${hex} 放了一座工坊` }],
                            };
                        },
                    },
                },
            };
        },
    };
}
