// 模板：记一个数
// 我想做：数着某件事发生了几次，到了数就给东西。例子：每升级 3 次建筑得 1 个学者
// 会用到：kit.ext（在玩家身上记自己的数据）、status（玩家卡片上显示一行）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的；COUNT 里的名字换成你的 key 开头
//   2. filter 里那一行换成你要数的事
//   3. kit.give 里换成到数以后要给的东西
// 数据只能记在玩家身上（kit.ext），不能记在文件里的变量上：存档重放、撤销都靠它

export default function ability(kit) {
    return {
        key: "upgradeCounter",
        label: "每升级几次建筑，得 1 个学者",
        from: "模板",
        category: "build",
        params: [{ key: "every", label: "每升级几次", kind: "int", min: 2, max: 5, default: 3 }],
        brick(params) {
            const every = Number(params.every);
            const COUNT = "upgradeCounterCount";
            // 读：还没记过的时候是 undefined，当成 0
            const countOf = (player) => Number(kit.ext.get(player, COUNT) ?? 0);
            return {
                lines: [`每升级 ${every} 次建筑，得 1 个学者`],
                // 玩家卡片上的一行
                status: (player) => [{ label: "升级次数", value: `${countOf(player) % every} / ${every}` }],
                afterMove(state, seat, step) {
                    const times = step.events.filter((e) => e.type === "upgraded" && e.seat === seat).length;
                    if (times === 0) return { state, events: [] };
                    const before = countOf(state.players[seat]);
                    const after = before + times;
                    // 写：kit.ext.set 返回新的局面
                    const next = kit.ext.set(state, seat, COUNT, after);
                    // 这一步里跨过了几个“every 的倍数”
                    const rewards = Math.floor(after / every) - Math.floor(before / every);
                    if (rewards === 0) return { state: next, events: [] };
                    return kit.give(next, seat, { scholars: rewards }, `brick-${state.version}-upgradeCounter`);
                },
            };
        },
    };
}
