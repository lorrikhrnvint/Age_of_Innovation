// 派系特殊行动（八边形，每轮一次，主行动）：在家园地形的空格上免费建 1 座工坊，不受航行范围限制
export default function ability(kit) {
    return {
        key: "myHomeWorkshop",
        label: "每轮一次主行动：在一个空的家园地形格上免费建 1 座工坊，不用在航行范围内",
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
            // 地图上还有没有空的、合法的自己家园地形格
            const hasHomeSpot = (state, seat) => {
                const player = state.players[seat];
                const home = player.homeTerrain;
                for (const hex of Object.keys(state.hexes)) {
                    const cell = state.hexes[hex];
                    if (cell.terrain !== home) continue;
                    if (kit.engine.occupiedError(state, seat, hex) !== null) continue;
                    if (!kit.engine.canBuildHere(state, player, hex, "workshop")) continue;
                    return true;
                }
                return false;
            };
            // 规划板上还有工坊，并且有空的自己的家园地形格
            const canBuild = (state, seat) => {
                const player = state.players[seat];
                if (Number(player.buildingsLeft?.workshop ?? 0) < 1) return false;
                return hasHomeSpot(state, seat);
            };
            return {
                lines: [
                    `${kit.special.head(MAIN)}：在一个空的、自己的家园地形格上免费建 1 座工坊，不需要在航行范围内。`,
                    "工坊从规划板上拿；这次建造照常算建造（邻居吸能、行动计分、组城都照常）。玩家也可以选择不建。",
                ],
                ...kit.special.common,
                actions: {
                    myHomeWorkshopPlace: {
                        list(state, seat) {
                            if (kit.special.used(state.players[seat])) return null;
                            if (!canBuild(state, seat)) return null;
                            return { label: "免费建工坊", main: MAIN };
                        },
                        apply(state, seat) {
                            if (kit.special.used(state.players[seat])) return { state, events: [] };
                            if (!canBuild(state, seat)) return { state, events: [] };
                            // 先记上这一轮的特殊行动已用（写进引擎的 specialsUsed，解锁系统才认得这个叉），再排引擎现成的“放建筑”决定，让玩家选家园地形空格
                            const marked = kit.special.mark(state, seat, true);
                            const ask = {
                                id: `brick-${state.version}-myHomeWorkshop`,
                                seat,
                                kind: "placeBuilding",
                                structure: "workshop",
                            };
                            return { state: { ...marked, pending: [ask, ...marked.pending] }, events: [] };
                        },
                    },
                },
            };
        },
    };
}
