export default function ability(kit) {
    return {
        key: "mySchoolToWorkshop",
        label: "派系特殊行动（每轮一次，不算主行动）：把自己的一座学校降级为工坊，换 1 把免费铲子（铲完可以建工坊）+ 航行轨前进 1 级，或者换 2 工具 + 1 个附楼",
        from: "自创",
        category: "action",
        // 一个参数都不填
        params: [],
        usesSpecial: () => true,
        brick() {
            // 不算主行动：换来的铲子单独用，用完还能照常做主行动
            const MAIN = false;
            const SPADE_STEPS = 1;
            const TRACK_STEPS = 1;
            const TOOLS = 2;
            const ANNEXES = 1;
            // 这一格上的建筑是不是自己的学校（拆过的格子两座挤一格，不动它）
            const isOwnSchool = (state, seat, hex) => {
                const h = state.hexes[hex];
                if (h === undefined) return false;
                if (h.second !== undefined && h.second !== null) return false;
                const s = h.structure;
                return s !== null && s !== undefined && s.owner === seat && s.neutral !== true && s.type === "school";
            };
            // 现在能降的学校：自己的学校，而且规划板上还有工坊可以拿
            const schoolsOf = (state, seat) => {
                if (state.players[seat].buildingsLeft.workshop <= 0) return [];
                return kit.engine.structuresOf(state, seat).filter((hex) => isOwnSchool(state, seat, hex)).sort();
            };
            return {
                lines: [
                    `${kit.special.head(MAIN)}：把自己的一座学校降级成工坊（学校回规划板、工坊从规划板拿走，格子上的附楼保留），然后二选一：`,
                    `① 1 把免费铲子（铲完可以顺手建一座工坊）＋ 航行轨前进 ${TRACK_STEPS} 级（照拿那一格的奖励）；② ${TOOLS} 工具 ＋ ${ANNEXES} 个附楼（附楼进手上，以后自己用主行动放到建筑上）`,
                ],
                ...kit.special.common,
                actions: {
                    mySchoolToWorkshop: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const schools = schoolsOf(state, seat);
                            if (schools.length === 0) return null;
                            const options = [];
                            for (let i = 0; i < schools.length; i += 1) {
                                const hex = schools[i];
                                options.push({ args: { hex, reward: "spade" }, label: `格子 ${hex}：换 1 铲子 + 航行轨 1 级` });
                                options.push({ args: { hex, reward: "tools" }, label: `格子 ${hex}：换 ${TOOLS} 工具 + ${ANNEXES} 附楼` });
                            }
                            return { label: `降一座学校换奖励`, main: MAIN, options };
                        },
                        apply(state, seat, args) {
                            const hex = args && typeof args.hex === "string" ? args.hex : "";
                            const reward = args && args.reward === "tools" ? "tools" : "spade";
                            if (!isOwnSchool(state, seat, hex)) return { state, events: [] };
                            const p = state.players[seat];
                            if (p.buildingsLeft.workshop <= 0) return { state, events: [] };
                            if (kit.special.used(p)) return { state, events: [] };
                            const h = state.hexes[hex];
                            // 降级：这一格的建筑换成工坊（附楼、城市都不动），学校回规划板、工坊从规划板拿走
                            const lowered = {
                                ...state,
                                hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure, type: "workshop" } } },
                                players: state.players.map((q) => (q.seat === seat
                                    ? { ...q, buildingsLeft: { ...q.buildingsLeft, school: q.buildingsLeft.school + 1, workshop: q.buildingsLeft.workshop - 1 } }
                                    : q)),
                                turn: state.turn !== null && state.turn.seat === seat
                                    ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
                                    : state.turn,
                            };
                            const marked = kit.special.mark(lowered, seat, true);
                            const events = [{ type: "downgraded", seat, hex, from: "school", to: "workshop" }];
                            if (reward === "spade") {
                                // 航行轨先前进（那一格的奖励照拿），再排“免费铲子”的决策
                                const tracked = kit.engine.advanceTrackFree(marked, seat, "sailing", TRACK_STEPS, `brick-${state.version}-mySchoolToWorkshopTrack`);
                                const ask = { id: `brick-${state.version}-mySchoolToWorkshopSpade`, seat, kind: "spades", spades: SPADE_STEPS, canBuild: true };
                                return {
                                    state: { ...tracked.state, pending: [ask, ...tracked.state.pending] },
                                    events: [
                                        ...events,
                                        ...tracked.events,
                                        { type: "faction", seat, text: `学校 ${hex} 降成工坊：得 ${SPADE_STEPS} 把免费铲子，航行轨前进 ${TRACK_STEPS} 级` },
                                    ],
                                };
                            }
                            // 2 工具 ＋ 1 附楼：工具走 kit.give，附楼直接加在玩家身上（引擎没有“给附楼”的接口）
                            const given = kit.give(marked, seat, { tools: TOOLS }, `brick-${state.version}-mySchoolToWorkshopTools`);
                            const withAnnex = {
                                ...given.state,
                                players: given.state.players.map((q) => (q.seat === seat ? { ...q, annexes: q.annexes + ANNEXES } : q)),
                            };
                            return {
                                state: withAnnex,
                                events: [
                                    ...events,
                                    ...given.events,
                                    { type: "faction", seat, text: `学校 ${hex} 降成工坊：得 ${TOOLS} 工具、${ANNEXES} 个附楼` },
                                ],
                            };
                        },
                    },
                },
            };
        },
    };
}