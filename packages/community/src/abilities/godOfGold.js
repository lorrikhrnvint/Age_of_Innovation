// 黄金之神：每当你支付金币时，获得 1 金币（每付一次得 1 个，不管这次付了几枚）；金币数量可在表单里改（默认 1），不再给其他额外奖励
export default function ability(kit) {
    return {
        key: "godOfGold",
        label: "每当你支付金币时，获得 1 金币",
        from: "钟离",
        category: "action",
        // 可调的数值：每次支付金币后得几个金币（默认 1）
        params: [
            { key: "coins", label: "每次支付金币后得几个金币", kind: "int", min: 1, max: 10, default: 1 },
        ],
        check: (p) => (
            Number(p.coins ?? 0) > 0
                ? null
                : "每次支付金币后得几个金币至少填 1"
        ),
        brick(params) {
            // 记录里的参数可能是空的或旧版的：没写或写坏了就用默认值 1
            const num = (value, fallback) => {
                const n = Number(value);
                return value !== undefined && value !== null && value !== "" && Number.isFinite(n) ? n : fallback;
            };
            const COINS = num(params.coins, 1);

            // 奖励写成一句话（按支付次数 n）
            const rewardText = (n) => `${COINS * n} 金币`;

            const lines = [
                `每当你支付金币时（任何要花金币的场合：建造、升级、改造地形、研发创新板块、用金币做能量行动、升轨道、派系行动或其他能力的金币花费等），每付一次得 ${COINS} 金币。`,
                "一次支付不管付了几枚金币都只算一次；返的金币是付完以后才到手，要先付得起才付得了。",
            ];

            return {
                lines,
                afterMove(state, seat, step) {
                    // 开了"无视资源"的电脑没真的付钱（引擎最后会把那几条花费从事件里去掉），不算支付
                    const player = state.players[seat];
                    if (player === undefined || player.free?.resources === true) return { state, events: [] };
                    // 这一步里，seat 付了几次金币：每有一条金币减少的资源事件算一次支付
                    let times = 0;
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.type !== "resources" || e.seat !== seat) continue;
                        if (Number(e.delta?.coins ?? 0) < 0) times += 1;
                    }
                    if (times === 0) return { state, events: [] };

                    const given = kit.effect.give(
                        state,
                        seat,
                        { gain: { coins: COINS * times }, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "none" },
                        `brick-${state.version}-godOfGold-${seat}`,
                    );
                    return {
                        state: given.state,
                        events: [
                            ...given.events,
                            { type: "faction", seat, text: `黄金之神：支付金币 ${times} 次，得 ${rewardText(times)}` },
                        ],
                    };
                },
            };
        },
    };
}
