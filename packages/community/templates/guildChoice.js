// 模板：让玩家从几样里选
// 我想做：发生某件事以后，弹出一个选择让玩家自己挑。例子：每把一座工坊升成行会时，2 金币和 3 能量里挑一样
// 会用到：afterMove、decisions（专属决定：标题、选项、选了以后做什么）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的；决定的名字（guildChoicePick）换成“你的 key + Pick”，两处要一样
//   2. filter 里那一行换成你要等的事
//   3. choices 里换成你的选项（value 是给代码看的记号，label 是按钮上的字）；apply 里照 value 给东西

export default function ability(kit) {
    return {
        key: "guildChoice",
        label: "每把一座工坊升成行会时，2 金币和 3 能量里挑一样",
        from: "模板",
        category: "build",
        // 没有要填的数
        params: [],
        brick() {
            return {
                lines: ["每把一座工坊升成行会时，从两样里挑一样：2 金币，或者 3 能量"],
                afterMove(state, seat, step) {
                    const times = step.events.filter((e) => e.type === "upgraded" && e.seat === seat && e.to === "guild").length;
                    if (times === 0) return { state, events: [] };
                    // 排决定：往 state.pending（等着回应的决定）最前面放。kind 固定写 "faction"，key 是下面 decisions 里的名字
                    const asks = [];
                    for (let i = 0; i < times; i++) asks.push({ id: `brick-${state.version}-guildChoice-${i}`, seat, kind: "faction", key: "guildChoicePick" });
                    return { state: { ...state, pending: [...asks, ...state.pending] }, events: [] };
                },
                decisions: {
                    guildChoicePick: {
                        // 决定面板上的标题（最多 80 个字）
                        title: "升成了行会：挑一样",
                        // 现在能选哪几样
                        choices: () => [{ value: "coins", label: "2 金币" }, { value: "power", label: "3 能量" }],
                        // 选了以后：value 是选的那一样的 value
                        apply: (state, seat, decision, value) =>
                            kit.give(state, seat, value === "coins" ? { coins: 2 } : { power: 3 }, `${decision.id}-gain`),
                    },
                },
            };
        },
    };
}
