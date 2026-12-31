// 能力文件：小人族——特殊行动：在自己只有 1 座建筑的那一格再盖 1 座工坊，得 1 本任选颜色的书。
//  - 盖完这一格就有两座（HexState.second，和改造家拆出来的一样）：这一格永久不能再升级、再拆、再盖第三座，
//    但两座在组城、按建筑数计分、终局连片时各算 1 座，吸能时这一格还是算一块地（能量值取两座的和）。
//  - 占当回合的主行动；一个大轮里能换到自己下几个回合就做几次（不是每轮一次的那种八边形）。
//  - 工坊从规划板上拿，不花钱；盖完照常算建造（邻居吸能、可能组成城市）。
export default function ability(kit) {
    return {
        key: "stackWorkshop",
        label: "特殊行动：在自己只有 1 座建筑的那一格再盖 1 座工坊，得 1 本书（这一格以后不能升级）",
        from: "小人族（DIY）",
        category: "action",
        params: [],
        brick() {
            const NAME = "stackWorkshop";

            /** 能再盖一座的格子：自己的一格、只有 1 座建筑、还没拆过、规划板上还有工坊 */
            const targets = (state, seat) => {
                const p = state.players[seat];
                if (Number(p.buildingsLeft.workshop ?? 0) < 1) return [];
                return Object.keys(state.hexes)
                    .filter((hex) => {
                        const h = state.hexes[hex];
                        // 一格两座（拆过、或者已经盖过）的不行；被封锁或被地质学家等限制建造的格不行
                        if (h.structure === null || h.second !== undefined) return false;
                        if (kit.engine.isHexLocked(state, hex)) return false;
                        if (!kit.engine.canBuildHere(state, p, hex, "workshop")) return false;
                        const s = h.structure;
                        return s.owner === seat && s.neutral !== true && s.outpost !== true;
                    })
                    .sort();
            };

            return {
                lines: [
                    "特殊行动：在自己只有 1 座建筑的那一格再盖 1 座工坊，得 1 本任选颜色的书。",
                    "盖过的这一格永久不能再升级（也不能拆开、不能再盖第三座）。",
                    "两座各算 1 座建筑（组城、按建筑数计分、终局连片都算两座）；吸能时这一格算一块地。",
                    "占当回合的主行动；一个大轮里轮到自己几个回合就能做几次。",
                ],
                actions: {
                    [NAME]: {
                        list(state, seat) {
                            const options = targets(state, seat).map((hex) => ({
                                args: { hex }, label: `${hex}：再盖 1 座工坊（得 1 书）`, hex,
                            }));
                            return options.length === 0 ? null : { label: "同一格再盖 1 座工坊（得 1 书）", main: true, options };
                        },
                        apply(state, seat, args) {
                            const hex = String(args.hex);
                            if (!targets(state, seat).includes(hex)) throw new Error(`这一格不能盖第二座：${hex}`);
                            const h = state.hexes[hex];
                            const p = state.players[seat];
                            const second = { owner: seat, type: "workshop", neutral: false, annex: false, city: h.structure.city };
                            const turn = state.turn === null ? null : { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] };
                            const built = {
                                ...state,
                                hexes: { ...state.hexes, [hex]: { ...h, second } },
                                players: state.players.map((q) => (q.seat === seat
                                    ? { ...q, buildingsLeft: { ...q.buildingsLeft, workshop: q.buildingsLeft.workshop - 1 } }
                                    : q)),
                                turn,
                            };
                            // 得 1 本任选颜色的书：kit.give 会排一个选颜色的决定
                            const given = kit.give(built, seat, { books: 1 }, `brick-${state.version}-stackWorkshop-${seat}`);
                            return {
                                state: given.state,
                                events: [
                                    // 算一次建造：组城靠这条事件重算这一格，两座一起归进城市；吸能只记这一格一次
                                    { type: "built", seat, hex, structure: "workshop" },
                                    ...given.events,
                                    { type: "faction", seat, text: `在 ${hex} 再盖了一座工坊（这一格以后不能升级），得 1 本书` },
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}
