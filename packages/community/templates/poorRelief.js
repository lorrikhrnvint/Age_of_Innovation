// 模板：每轮开始给东西
// 我想做：每一轮开始时看一眼自己的情况，符合条件就得到东西。例子：金币不多于几个时，补几个金币
// 会用到：roundStart（每轮开始、发收入之前）、读玩家身上的数（state.players[seat]）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的
//   2. if 那一行换成你的条件。玩家身上有哪些数：看“写法说明 → 查表”
//   3. kit.give 里换成你要给的东西

export default function ability(kit) {
    return {
        key: "poorRelief",
        label: "每轮开始，金币不多于几个时得到金币",
        from: "模板",
        // income 是“收入时”
        category: "income",
        // 两个整数
        params: [
            { key: "atMost", label: "金币不多于几个时", kind: "int", min: 0, max: 5, default: 2 },
            { key: "coins", label: "得几个金币", kind: "int", min: 1, max: 5, default: 3 },
        ],
        brick(params) {
            const atMost = Number(params.atMost);
            const coins = Number(params.coins);
            return {
                lines: [`每轮开始，金币不多于 ${atMost} 个时得 ${coins} 金币`],
                // 每轮开始、发收入之前，引擎来问一次
                roundStart(state, seat) {
                    // 这位玩家现在的样子：player.coins 金币、player.tools 工具、player.vp 分……
                    const player = state.players[seat];
                    if (player.coins > atMost) return { state, events: [] };
                    return kit.give(state, seat, { coins }, `brick-${state.version}-poorRelief`);
                },
            };
        },
    };
}
