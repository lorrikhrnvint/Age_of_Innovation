// 模板：每轮一次的特殊行动
// 我想做：派系板上的那个八边形——每轮能点一次的行动。例子：每轮一次，得到几个金币和几点能量
// 会用到：actions（行动菜单里多一个按钮）、kit.special（记着这一轮点过没有）
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的；actions 里的名字（roundGift）也换成你的 key
//   2. apply 里 give 的东西换成你要给的
//   3. 想让它不算主行动（做完还能做别的主行动）：表单里勾上“不算主行动”就行，代码不用改
// 一个派系只能有一项占八边形的能力（usesSpecial 那一行说的就是这个）

export default function ability(kit) {
    return {
        key: "roundGift",
        label: "派系特殊行动（每轮一次）：得到金币和能量",
        from: "模板",
        // action 是“行动”那一类
        category: "action",
        params: [
            { key: "coins", label: "得几个金币", kind: "int", min: 0, max: 5, default: 3 },
            { key: "power", label: "得几点能量", kind: "int", min: 0, max: 6, default: 2 },
            // 勾选框
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
        ],
        // 这一项单独的要求：不满足就返回一句话，表单上会显示出来
        check: (p) => (Number(p.coins) === 0 && Number(p.power) === 0 ? "金币和能量至少要得一样" : null),
        // 占派系板上的八边形
        usesSpecial: () => true,
        brick(params) {
            const gain = { coins: Number(params.coins), power: Number(params.power) };
            const main = params.free !== true;
            const what = kit.effect.describeGain(gain);
            return {
                // kit.special.head 写出开头“派系特殊行动（每轮一次）”
                lines: [`${kit.special.head(main)}：得到 ${what}`],
                // 每轮开始把“点过了”清掉、玩家卡片上显示还能不能用：这一行照抄
                ...kit.special.common,
                actions: {
                    roundGift: {
                        // 现在能不能做：这一轮点过了就返回 null（按钮不出现）；能做就返回按钮上的字、算不算主行动
                        list: (state, seat) => (kit.special.used(state.players[seat]) ? null : { label: `派系特殊行动：得到 ${what}`, main }),
                        // 做：先记上“这一轮点过了”，再给东西
                        apply: (state, seat) => kit.give(kit.special.mark(state, seat, true), seat, gain, `brick-${state.version}-roundGift`),
                    },
                },
            };
        },
    };
}
