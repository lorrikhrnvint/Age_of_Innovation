// 模板：改一个数
// 我想做：某个数字和别人不一样。例子：把工坊升成行会时少付几个金币
// 会用到：modify（引擎算出一个数以后交给你改）
//
// 怎么改成你自己的：
//   1. key 换成你起的名字（小写字母开头，只用字母和数字）。定了以后不能改
//   2. label、from、lines 里的字换成你的能力
//   3. modify 里那一行换成你要改的数。能改哪些数：看“写法说明 → 查表”

export default function ability(kit) {
    return {
        // 名字
        key: "guildDiscount",
        // 派系工坊表单里的那句话
        label: "把工坊升成行会时少付几个金币",
        // 出自哪个派系（给人看的，随便写）
        from: "模板",
        // 表单里放在哪一类。build 是“改造、建造、升级时”
        category: "build",
        // 表单里让人填的数。这里是一个整数：最少 1，最多 3，默认 2
        params: [{ key: "coins", label: "少付几个金币", kind: "int", min: 1, max: 3, default: 2 }],
        // 照表单里填的数生成这项能力
        brick(params) {
            const n = Number(params.coins);
            return {
                // 能力说明：派系板上看到的那句话
                lines: [`把工坊升成行会时少付 ${n} 个金币`],
                modify: {
                    // base 是引擎算出来的费用，比如 { tools: 2, coins: 6 }；ctx.to 是升成什么建筑。返回改过的费用
                    upgradeCost: (base, ctx) => (ctx.to === "guild" ? { ...base, coins: Math.max(0, (base.coins ?? 0) - n) } : base),
                },
            };
        },
    };
}
