export default function ability(kit) {
    return {
        key: "myMadScientist",
        label: "升航行轨只要 2 金币 1 学者、升改造轨只要 2 金币 1 工具 1 学者（棕色地形照旧 1 金币 1 工具 1 学者）；派系特殊行动（每轮一次，算主行动）：把同一条轨一次降 2 级，换一座工坊免费升行会，或者一门学科前进 4 级",
        from: "科学狂人（DIY）",
        category: "action",
        // 一个参数都不填：数都写在下面，验证、试跑时只会出现这一种版本
        params: [],
        usesSpecial: () => true,
        brick() {
            // 升轨的金币：科学狂人自己只要 2；棕色地形的改造轨照它自己的 1
            const SAIL_COINS = 2;
            const SPADE_COINS = 2;
            const BROWN = "plains";
            // 一次必须降几级、换学科时前进几级
            const DOWN = 2;
            const LEVELS = 4;
            const TRACK_NAME = { sailing: "航行轨", terraforming: "改造轨" };
            const isBrown = (player) => player.planning === BROWN;
            // 这条轨降完最低能到几级：航行轨在湖泊上起点是 1，别的规划板起点是 0；改造轨都是 0
            const floorOf = (player, track) => {
                if (track !== "sailing") return 0;
                const board = kit.engine.PLANNING_DISPLAYS[player.planning];
                return board === undefined ? 0 : board.startSailing;
            };
            // 这条轨现在够不够降 2 级
            const canLower = (player, track) => player[track] - DOWN >= floorOf(player, track);
            // 现在能不能把一座工坊免费升成行会：自己要有一座工坊，规划板上还要有行会
            const canGuild = (state, seat) => kit.engine.upgradeWorkshopOptions(state, seat).length > 0;
            // 还有没有升得动的学科
            const canScience = (state, seat) => {
                const p = state.players[seat];
                const list = kit.engine.DISCIPLINES;
                for (let i = 0; i < list.length; i += 1) {
                    if (p.science[list[i]] < kit.engine.SCIENCE_MAX) return true;
                }
                return false;
            };
            // 现在能做的选法：哪条轨 + 换哪一样
            const optionsOf = (state, seat) => {
                const p = state.players[seat];
                const out = [];
                const tracks = ["sailing", "terraforming"];
                for (let i = 0; i < tracks.length; i += 1) {
                    const track = tracks[i];
                    if (!canLower(p, track)) continue;
                    const from = `${TRACK_NAME[track]} ${p[track]} → ${p[track] - DOWN}`;
                    if (canGuild(state, seat)) out.push({ args: { track, reward: "guild" }, label: `${from}：一座工坊免费升行会` });
                    if (canScience(state, seat)) out.push({ args: { track, reward: "science" }, label: `${from}：一门学科前进 ${LEVELS} 级` });
                }
                return out;
            };
            return {
                lines: [
                    `升航行轨只要 ${SAIL_COINS} 金币 1 学者；升改造轨只要 ${SPADE_COINS} 金币 1 工具 1 学者。棕色地形例外：升改造轨还是 1 金币 1 工具 1 学者`,
                    `${kit.special.head(true)}：把同一条轨一次降 ${DOWN} 级（两条轨各降 1 级不算，只降 1 级也不算；湖泊的航行轨最低到 1 级，别的规划板降到 0），换一座工坊免费升成行会，或者一门学科前进 ${LEVELS} 级`,
                ],
                ...kit.special.common,
                modify: {
                    // 引擎问“升这一格要付什么”，这里只改金币，工具和学者照规划板上印的
                    trackCost: (base, ctx) => {
                        // 棕色地形：铲子那条轨照它自己的 1 金币 1 工具 1 学者，这项能力不往上加、也不往下减
                        if (ctx.track === "terraforming" && isBrown(ctx.player)) return { ...base, coins: 1, tools: 1, scholars: 1 };
                        return { ...base, coins: ctx.track === "sailing" ? SAIL_COINS : SPADE_COINS };
                    },
                },
                actions: {
                    myMadScientistExchange: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            const options = optionsOf(state, seat);
                            if (options.length === 0) return null;
                            return { label: `降 ${DOWN} 级科技换奖励`, main: true, options };
                        },
                        apply(state, seat, args) {
                            const track = args && args.track === "terraforming" ? "terraforming" : "sailing";
                            const reward = args && args.reward === "guild" ? "guild" : "science";
                            const p = state.players[seat];
                            if (!canLower(p, track)) return { state, events: [] };
                            if (reward === "guild" && !canGuild(state, seat)) return { state, events: [] };
                            const level = p[track] - DOWN;
                            // 降级：把这条轨上的标记往回挪。换一份新的玩家、新的局面，不就地改
                            const lowered = {
                                ...state,
                                players: state.players.map((q) => (q.seat === seat ? { ...q, [track]: level } : q)),
                            };
                            const marked = kit.special.mark(lowered, seat, true);
                            // 排引擎现成的决定：挑一座工坊免费升成行会（也可以不升），或者挑一门学科前进
                            const ask = reward === "guild"
                                ? { id: `brick-${state.version}-myMadScientistGuild`, seat, kind: "upgradeWorkshop" }
                                : { id: `brick-${state.version}-myMadScientistScience`, seat, kind: "scienceLevels", levels: LEVELS };
                            const text = reward === "guild"
                                ? `${TRACK_NAME[track]} 从 ${p[track]} 级降到 ${level} 级：换一座工坊免费升成行会`
                                : `${TRACK_NAME[track]} 从 ${p[track]} 级降到 ${level} 级：换一门学科前进 ${LEVELS} 级`;
                            return {
                                state: { ...marked, pending: [ask, ...marked.pending] },
                                events: [{ type: "faction", seat, text }],
                            };
                        },
                    },
                },
            };
        },
    };
}