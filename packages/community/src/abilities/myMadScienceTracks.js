// 科学狂人：升轨便宜 + 一个“算主行动、但每轮不限次数”的特殊行动
// 规矩都照了：不引用别的文件（只用传进来的 kit）；结果只由局面决定；自己的数据不落在文件里的变量上；
// 局面不就地改，都是拼出新的返回。没有参数，所以没有要填的表单项。
export default function ability(kit) {
    return {
        key: "myMadScienceTracks",
        label: "升航行轨只要 2 金币 1 学者、升改造轨只要 2 金币 1 工具 1 学者（棕色地形照旧）；派系特殊行动（算主行动、每轮不限次数）：把同一条轨一次降 2 级，换一座工坊免费升成行会，或者一门学科前进 4 级",
        from: "科学狂人（DIY种族202612）",
        category: "track",
        params: [],
        brick() {
            // 一次降几级
            const DOWN = 2;
            // 一门学科一次前进几级
            const LEVELS = 4;
            const NAME = { sailing: "航行轨", terraforming: "改造轨" };

            // 一条轨的起点：湖泊的航行轨从 1 级开始，别的规划板、改造轨都从 0 级开始
            const startOf = (player, track) => (track === "sailing" && player.planning === "lake" ? 1 : 0);

            // 这条轨现在能不能一次降 2 级（降完可以正好停在起点那格）
            const canLower = (state, seat, track) => {
                const player = state.players[seat];
                return player[track] - DOWN >= startOf(player, track);
            };

            // 现在还能不能给工坊升行会：要有一座自己的工坊，规划板上还要有行会
            const canGuild = (state, seat) => kit.engine.upgradeWorkshopOptions(state, seat).length > 0;

            // 还有没有升得动的学科
            const canScience = (state, seat) => {
                const player = state.players[seat];
                return kit.engine.DISCIPLINES.some((d) => player.science[d] < kit.engine.scienceCap(state, seat, d));
            };

            // 现在能列出来的选法：哪条轨 + 换哪一样
            const options = (state, seat) => {
                const out = [];
                for (const track of ["sailing", "terraforming"]) {
                    if (!canLower(state, seat, track)) continue;
                    const level = state.players[seat][track];
                    const from = `${NAME[track]} ${level} → ${level - DOWN}`;
                    if (canGuild(state, seat)) {
                        out.push({ args: { track, reward: "guild" }, label: `${from}：一座工坊免费升成行会` });
                    }
                    if (canScience(state, seat)) {
                        out.push({ args: { track, reward: "science" }, label: `${from}：任选一门学科前进 ${LEVELS} 级` });
                    }
                }
                return out;
            };

            return {
                lines: [
                    "升航行轨只要 2 金币 1 学者；升改造轨只要 2 金币 1 工具 1 学者（棕色地形照旧 1 金币 1 工具 1 学者）",
                    `派系特殊行动（算主行动，但每轮不限次数）：把同一条轨一次降 ${DOWN} 级（两条轨各降 1 级不算），换一座工坊免费升成行会，或者任选一门学科前进 ${LEVELS} 级`,
                    "这个行动算主行动：做了它这一回合就不能再做别的主行动；只要那条轨还够降，同一回合可以接着做",
                    `降 ${DOWN} 级要那条轨够：湖泊的航行轨起点是 1（要 3 级才能降到 1 级），别的规划板航行轨起点是 0（2 级降到 0 级），改造轨降到 0 级`,
                ],
                modify: {
                    // 升轨的金币：平常 2；棕色地形（平原）的改造轨照它自己印的 1，工具和学者照规划板上印的
                    trackCost: (base, ctx) => {
                        const brown = ctx.track === "terraforming" && ctx.player.planning === "plains";
                        return { ...base, coins: brown ? 1 : 2 };
                    },
                },
                actions: {
                    myMadScienceExchange: {
                        list(state, seat) {
                            const list = options(state, seat);
                            if (list.length === 0) return null;
                            // main 是 true：算主行动；repeatable 是“这个主行动这一回合还能接着做”
                            return { label: `降 ${DOWN} 级科技换奖励`, main: true, repeatable: true, options: list };
                        },
                        apply(state, seat, args) {
                            const track = args.track;
                            const reward = args.reward;
                            const player = state.players[seat];
                            if (!canLower(state, seat, track)) throw new Error(`这条轨降不了 ${DOWN} 级：${NAME[track]}现在只有 ${player[track]} 级`);
                            const to = player[track] - DOWN;
                            // 降级：只是把这条轨上的标记往回挪，不退款、不再拿轨道格子上的奖励
                            const lowered = {
                                ...state,
                                players: state.players.map((q) => (q.seat === seat ? { ...q, [track]: to } : q)),
                            };
                            const events = [{ type: "faction", seat, text: `${NAME[track]} 从 ${player[track]} 级降到 ${to} 级` }];
                            const id = `brick-${state.version}-myMadScienceExchange`;
                            if (reward === "guild") {
                                if (!canGuild(state, seat)) throw new Error("没有能升成行会的工坊");
                                // 排“免费把一座工坊升成行会”的决策，玩家自己挑哪一格、也可以不升
                                return { state: { ...lowered, pending: [{ id, seat, kind: "upgradeWorkshop" }, ...lowered.pending] }, events };
                            }
                            if (reward !== "science") throw new Error(`不认识的换法 ${String(reward)}`);
                            // 排“选一门学科前进 4 级”的决策
                            return { state: { ...lowered, pending: [{ id: `${id}-science`, seat, kind: "scienceLevels", levels: LEVELS }, ...lowered.pending] }, events };
                        },
                    },
                },
            };
        },
    };
}