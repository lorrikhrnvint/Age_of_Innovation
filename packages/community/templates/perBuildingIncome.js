// 模板：表单里能填好几样的
// 我想做：同一项能力让做派系的人在表单里自己选、自己填。例子：每轮开始，版图上自己的每座（选一种建筑）得到（填一份资源）
// 会用到：params 的四种写法（下拉框 pick、一份资源 bundle、整数 int、勾选 bool）、check、数版图上的建筑
//
// 怎么改成你自己的：
//   1. key、label、from、lines 换成你的
//   2. params 里留下你要的几种，名字（key）和表单上的字（label）换成你的
//   3. brick 里用 params.名字 取出填的值
// 参数的名字和范围定了以后不要改小：别人存好的派系是照原来的填的

export default function ability(kit) {
    const NAME = { workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿" };

    return {
        key: "perBuildingIncome",
        label: "每轮开始，版图上自己的每座……得到",
        from: "模板",
        category: "income",
        params: [
            // 下拉框：options 里 value 是给代码看的记号，label 是表单上的字；default 是默认选哪个
            {
                key: "type", label: "数哪种建筑", kind: "pick", default: "university",
                options: Object.entries(NAME).map(([value, label]) => ({ value, label })),
            },
            // 一份资源：max 写每样最多能填几个（没写的那几样不让填）
            { key: "gain", label: "每座得到", kind: "bundle", max: { coins: 3, tools: 2, power: 4, vp: 2 } },
            // 整数
            { key: "most", label: "最多算几座", kind: "int", min: 1, max: 4, default: 4 },
            // 勾选
            { key: "neutral", label: "中立建筑也算", kind: "bool" },
        ],
        // 一份资源默认是空的：一样都没填的不让存
        check: (p) => (Object.keys(p.gain).length === 0 ? "“每座得到”至少要填一样" : null),
        brick(params) {
            const type = String(params.type);
            const gain = params.gain;
            const most = Number(params.most);
            const neutral = params.neutral === true;
            return {
                lines: [`每轮开始，版图上自己的每座${NAME[type]}${neutral ? "（中立的也算）" : ""}得到 ${kit.effect.describeGain(gain)}，最多算 ${most} 座`],
                roundStart(state, seat) {
                    // structuresOf：这位玩家所有建筑所在的格子。state.hexes[格子].structure 是那座建筑（type 种类、neutral 是不是中立的）
                    const count = kit.engine.structuresOf(state, seat).filter((hex) => {
                        const s = state.hexes[hex].structure;
                        return s.type === type && (neutral || !s.neutral);
                    }).length;
                    const n = Math.min(count, most);
                    if (n === 0) return { state, events: [] };
                    // 每样乘上座数
                    const total = {};
                    for (const [k, v] of Object.entries(gain)) total[k] = v * n;
                    return kit.give(state, seat, total, `brick-${state.version}-perBuildingIncome`);
                },
            };
        },
    };
}
