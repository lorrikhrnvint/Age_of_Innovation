export default function ability(kit) {
    return {
        key: "myDemonClan",
        label: "派系特殊行动（占一个主行动，一轮里能做多次）：把自己的一座学校降级为工坊，换 1 把免费铲子（铲完可以建工坊）+ 航行轨前进 1 级，或者换 2 工具 + 1 个附楼",
        from: "自创",
        category: "action",
        // 一个参数都不填
        params: [],
        brick() {
            // 占一个主行动：引擎看 list() 交出去的 main，为 true 就把 turn.mainActionDone 记上，
            // 这一回合就不能再做主行动了；下一回合（同一个大轮里）还能再做一次。
            const MAIN = true;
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
                    `派系特殊行动（占一个主行动，一轮里能做多次）：把自己的一座学校降级成工坊（学校回规划板、工坊从规划板拿走，格子上的附楼保留），然后二选一：`,
                    `① 1 把免费铲子（铲完可以顺手建一座工坊）＋ 航行轨前进 ${TRACK_STEPS} 级（照拿那一格的奖励）；② ${TOOLS} 工具 ＋ ${ANNEXES} 个附楼（附楼进手上，以后自己用主行动放到建筑上）`,
                ],
                actions: {
                    mySchoolToWorkshop: {
                        list(state, seat) {
                            const schools = schoolsOf(state, seat);
                            if (schools.length === 0) return null;
                            const options = [];
                            for (let i = 0; i < schools.length; i += 1) {
                                const hex = schools[i];
                                options.push({ args: { hex, reward: "spade" }, label: `格子 ${hex}：换 1 铲子 + 航行轨 1 级` });
                                options.push({ args: { hex, reward: "tools" }, label: `格子 ${hex}：换 ${TOOLS} 工具 + ${ANNEXES} 附楼` });
                            }
                            return { label: `降一座学校换奖励（v3）`, main: MAIN, options };
                        },
                        apply(state, seat, args) {
                            const hex = args && typeof args.hex === "string" ? args.hex : "";
                            const reward = args && args.reward === "tools" ? "tools" : "spade";
                            if (!isOwnSchool(state, seat, hex)) return { state, events: [] };
                            const p = state.players[seat];
                            if (p.buildingsLeft.workshop <= 0) return { state, events: [] };
                            const h = state.hexes[hex];
                            // 降级：这一格的建筑换成工坊（附楼、城市都不动），学校回规划板、工坊从规划板拿走
                            const lowered = {
                                ...state,
                                hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure, type: "workshop" } } },
                                players: state.players.map((q) => (q.seat === seat
                                    ? { ...q, buildingsLeft: { ...q.buildingsLeft, school: q.buildingsLeft.school + 1, workshop: q.buildingsLeft.workshop - 1 } }
                                    : q)),
                            };
                            // 建筑变了，城市重算一遍（能量够了没、还连不连得起来）。引擎只在建造 / 升级 / 建桥 / 放附楼以后自动重算，降级不在里面
                            const settled = kit.engine.updateCities(lowered, seat);
                            const events = [{ type: "downgraded", seat, hex, from: "school", to: "workshop" }];
                            if (reward === "spade") {
                                // 航行轨先前进（那一格的奖励照拿），再排“免费铲子”的决策
                                const tracked = kit.engine.advanceTrackFree(settled.state, seat, "sailing", TRACK_STEPS, `brick-${state.version}-mySchoolToWorkshopTrack`);
                                const ask = { id: `brick-${state.version}-mySchoolToWorkshopSpade`, seat, kind: "spades", spades: SPADE_STEPS, canBuild: true };
                                return {
                                    state: { ...tracked.state, pending: [ask, ...tracked.state.pending] },
                                    events: [
                                        ...events,
                                        ...settled.events,
                                        ...tracked.events,
                                        { type: "faction", seat, text: `学校 ${hex} 降成工坊：得 ${SPADE_STEPS} 把免费铲子，航行轨前进 ${TRACK_STEPS} 级` },
                                    ],
                                };
                            }
                            // 2 工具 ＋ 1 附楼：工具走 kit.give，附楼直接加在玩家身上（引擎没有“给附楼”的接口）
                            const given = kit.give(settled.state, seat, { tools: TOOLS }, `brick-${state.version}-mySchoolToWorkshopTools`);
                            const withAnnex = {
                                ...given.state,
                                players: given.state.players.map((q) => (q.seat === seat ? { ...q, annexes: q.annexes + ANNEXES } : q)),
                            };
                            return {
                                state: withAnnex,
                                events: [
                                    ...events,
                                    ...settled.events,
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
