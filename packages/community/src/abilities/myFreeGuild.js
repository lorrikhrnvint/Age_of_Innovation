// 派系特殊行动（八边形，每轮一次，主行动）：免费把自己的一座工坊升成行会
export default function ability(kit) {
    return {
        key: "myFreeGuild",
        label: "每轮一次主行动：免费把自己的一座工坊升成行会",
        from: "自创",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            // 八边形特殊行动默认算主行动
            const MAIN = true;
            // 引擎用 player.specialsUsed 记这一轮用过的特殊行动；来源写 "faction" 就是派系板上的八边形。
            // 记在这里引擎的“用解锁拿掉叉”（unlock.ts）才认得这个叉；每轮结束引擎会自动清空它
            const SOURCE = "faction";
            const isUsed = (player) => (player.specialsUsed ?? []).includes(SOURCE);
            const markUsed = (state, seat) => ({
                ...state,
                players: state.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p)),
            });
            return {
                lines: [
                    `${kit.special.head(MAIN)}：免费把自己的一座工坊升成行会。`,
                    "行会从规划板上拿、工坊放回规划板；算建了一座行会（邻居吸能、行动计分、组城都照常）。规划板上没有行会，或者没有能升的工坊时不能用；弹出选择时也可以放弃。",
                ],
                status(player) {
                    return [{ label: "派系特殊行动", value: isUsed(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                actions: {
                    myFreeGuildUpgrade: {
                        list(state, seat) {
                            if (isUsed(state.players[seat])) return null;
                            // 引擎现成的查询：规划板上还有行会，并且有自己的、非中立的、没拆过的工坊
                            if (kit.engine.upgradeWorkshopOptions(state, seat).length === 0) return null;
                            return { label: "免费升一座行会", main: MAIN };
                        },
                        apply(state, seat) {
                            if (isUsed(state.players[seat])) return { state, events: [] };
                            if (kit.engine.upgradeWorkshopOptions(state, seat).length === 0) return { state, events: [] };
                            // 先记上这一轮的特殊行动已用（写进引擎的 specialsUsed，解锁系统才认得这个叉），再排引擎现成的“免费升行会”决定，让玩家选哪座工坊
                            const marked = markUsed(state, seat);
                            const ask = {
                                id: `brick-${state.version}-myFreeGuild`,
                                seat,
                                kind: "upgradeWorkshop",
                            };
                            return { state: { ...marked, pending: [ask, ...marked.pending] }, events: [] };
                        },
                    },
                },
            };
        },
    };
}
