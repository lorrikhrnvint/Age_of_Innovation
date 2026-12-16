// 模板：能反复做的自由行动（付什么换什么）
// 我想做：自己定一种资源转换，不算主行动，一回合里能做好几次。例子：付 2 能量换 1 工具（官方是 3 能量换 1 工具）
// 会用到：actions、付资源（kit.pay）、kit.ext（记这一轮做了几次）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的；actions 里的名字（powerToTool）和 COUNT 里的名字也换成你的 key
//   2. 付什么：两处 kit.pay 里的 { power } 换成你的，比如 { coins: 3 }、{ scholars: 1 }（付书要写颜色：{ books: { law: 1 } }）
//   3. 换什么：kit.give 里的 { tools: 1 } 换成你的
// 自由行动一定要有“每轮最多几次”：开了“无视资源”的电脑付东西不花钱，没有次数限制它会一直点

export default function ability(kit) {
    return {
        key: "powerToTool",
        label: "自由行动：付能量换 1 工具",
        from: "模板",
        category: "action",
        params: [
            { key: "power", label: "付几点能量", kind: "int", min: 1, max: 3, default: 2 },
            { key: "perRound", label: "每轮最多几次", kind: "int", min: 1, max: 5, default: 2 },
        ],
        brick(params) {
            const power = Number(params.power);
            const perRound = Number(params.perRound);
            // 这一轮做了几次，记在玩家身上。名字用自己的 key 开头，免得和别的能力撞上
            const COUNT = "powerToToolCount";
            const countOf = (player) => Number(kit.ext.get(player, COUNT) ?? 0);
            return {
                lines: [`自由行动（每轮最多 ${perRound} 次）：付 ${power} 能量换 1 工具`],
                // 每轮开始把次数清零
                roundStart: (state, seat) => (countOf(state.players[seat]) > 0 ? { state: kit.ext.set(state, seat, COUNT, 0), events: [] } : { state, events: [] }),
                // 玩家卡片上的一行
                status: (player) => [{ label: "能量换工具", value: `这一轮还能换 ${Math.max(0, perRound - countOf(player))} 次` }],
                actions: {
                    powerToTool: {
                        list(state, seat) {
                            const player = state.players[seat];
                            // 次数用完了、付不起：都不能做
                            if (countOf(player) >= perRound) return null;
                            if (kit.pay(state, seat, { power }) === null) return null;
                            // main: false 是自由行动
                            return { label: `付 ${power} 能量换 1 工具`, main: false };
                        },
                        apply(state, seat) {
                            // 付：kit.pay 返回 { state, events }，是付完以后的局面，和日志里“付了什么”的那一条
                            const paid = kit.pay(state, seat, { power });
                            // 次数 +1：从付完以后的局面（paid.state）接着改
                            const counted = kit.ext.set(paid.state, seat, COUNT, countOf(paid.state.players[seat]) + 1);
                            // 给
                            const given = kit.give(counted, seat, { tools: 1 }, `brick-${state.version}-powerToTool`);
                            // 局面用最后一步的；日志把付的、给的接起来
                            return { state: given.state, events: [...paid.events, ...given.events] };
                        },
                    },
                },
            };
        },
    };
}
