// 模板：某件事发生以后给东西
// 我想做：每当发生某件事（建了什么、升了什么、组了城……）就得到一些东西。例子：每建成一座学校得几分
// 会用到：afterMove（每走完一步引擎来问一次）、step.events（这一步里发生的事）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的
//   2. filter 里那一行换成你要等的事。一步里会发生哪些事、各带什么：看“写法说明 → 查表”
//   3. kit.give 里的 { vp: … } 换成你要给的东西，比如 { coins: 2, tools: 1 }

export default function ability(kit) {
    return {
        key: "schoolVp",
        label: "每建成一座学校得几分",
        from: "模板",
        category: "build",
        params: [{ key: "vp", label: "得几分", kind: "int", min: 1, max: 4, default: 2 }],
        brick(params) {
            const vp = Number(params.vp);
            return {
                lines: [`每建成一座学校得 ${vp} 分`],
                // 任何人每走完一步，引擎都来问一次。seat 是有这项能力的人；step.events 是这一步里发生的事
                afterMove(state, seat, step) {
                    // 这一步里，自己把建筑升成学校了几次
                    const times = step.events.filter((e) => e.type === "upgraded" && e.seat === seat && e.to === "school").length;
                    // 没有：局面原样返回，没有要写进日志的事
                    if (times === 0) return { state, events: [] };
                    // 有：给分。kit.give(局面, 给谁, 一份资源, 编号)：一份资源写成 { coins: 2, vp: 1 } 这样，books: 1 是一本任选颜色的书；
                    // 最后那个字符串是这次给东西的编号，照这个样子写就行。它返回 { state, events }，可以直接 return
                    return kit.give(state, seat, { vp: vp * times }, `brick-${state.version}-schoolVp`);
                },
            };
        },
    };
}
