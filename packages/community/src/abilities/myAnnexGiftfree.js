// 派系特殊行动（八边形，每轮一次，主行动）：在地图上点亮自己能放附楼的建筑，直接点格子放附楼，按建筑类型获得奖励
export default function ability(kit) {
    return {
        key: "myAnnexGiftfree",
        label: "每轮一次主行动：点亮自己能放附楼的建筑，点一下格子就放附楼，按建筑类型获得奖励",
        from: "自创",
        category: "action",
        params: [],
        usesSpecial: () => true,
        brick() {
            const NAMES = {
                workshop: "工坊",
                guild: "行会",
                school: "学校",
                university: "大学",
                palace: "宫殿",
                shipyard: "船厂",
                tower: "塔",
                monument: "纪念碑",
            };
            const REWARDS = {
                workshop: { give: { tools: 1 }, text: "1 工具" },
                guild: { give: { coins: 3 }, text: "3 金币" },
                school: { give: { scholars: 1 }, text: "1 学者" },
                palace: { spades: 2, text: "2 把铲子" },
                shipyard: { spades: 2, text: "2 把铲子" },
                university: { give: { scholars: 1 }, science: 2, text: "1 学者，并选一门学科前进 2 级" },
                tower: { give: { coins: 4, power: 4 }, text: "4 金币和 4 能量" },
                monument: { give: { vp: 14 }, text: "14 分" },
            };

            // 引擎用 player.specialsUsed 记这一轮用过的特殊行动；来源写 "faction" 就是派系板上的八边形。
            // 记在这里引擎的“用解锁拿掉叉”（unlock.ts）才认得这个叉；每轮结束引擎会自动清空它
            const SOURCE = "faction";
            const isUsed = (player) => (player.specialsUsed ?? []).includes(SOURCE);
            const markUsed = (state, seat) => ({
                ...state,
                players: state.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p)),
            });

            // 能放附楼的格子：owner 是自己的非外派建筑（中立建筑也算），还没有附楼，且该格未被封锁
            const openSpots = (state, seat) => {
                const spots = [];
                for (const hex of Object.keys(state.hexes)) {
                    const s = state.hexes[hex].structure;
                    if (!s || s.owner !== seat || s.outpost === true || s.annex) continue;
                    if (kit.engine.isHexLocked(state, hex)) continue;
                    if (!REWARDS[s.type]) continue;
                    spots.push(hex);
                }
                return spots;
            };

            return {
                lines: [
                    `${kit.special.head(true)}：放置 1 个附楼到自己的一个建筑上（自己的中立建筑也算；附楼由能力自带，不扣手上的附楼），然后按建筑类型获得奖励。`,
                    "工坊：1 工具；行会：3 金币；学校：1 学者；宫殿：2 把铲子；大学：1 学者并让一门学科前进 2 级；塔：4 金币和 4 能量；纪念碑：14 分。",
                ],
                status(player) {
                    return [{ label: "派系特殊行动", value: isUsed(player) ? "这一轮用过了" : "这一轮还能用" }];
                },
                actions: {
                    myAnnexGiftPlace: {
                        list(state, seat) {
                            if (isUsed(state.players[seat])) return null;
                            const spots = openSpots(state, seat);
                            if (spots.length === 0) return null;
                            const options = [];
                            for (let i = 0; i < spots.length; i += 1) {
                                const hex = spots[i];
                                const s = state.hexes[hex].structure;
                                const name = NAMES[s.type] || "建筑";
                                const reward = REWARDS[s.type];
                                options.push({ args: hex, label: `${name} → ${reward.text}`, hex });
                            }
                            // 每个格子一种选法，带上 hex：行动栏点「派系行动」后地图会点亮这些格子，点格子直接做
                            return { label: "放置附楼（每轮一次）", main: true, options };
                        },
                        apply(state, seat, args) {
                            const hex = typeof args === "string" ? args : "";
                            const cell = state.hexes[hex];
                            const s = cell ? cell.structure : null;
                            if (!s || s.owner !== seat || s.outpost === true || s.annex) return { state, events: [] };
                            if (kit.engine.isHexLocked(state, hex)) return { state, events: [] };
                            if (isUsed(state.players[seat])) return { state, events: [] };
                            const reward = REWARDS[s.type];
                            if (!reward) return { state, events: [] };
                            const name = NAMES[s.type] || s.type;

                            // 放附楼：能力自带附楼，不扣玩家手上的附楼，只给这座建筑打上附楼标记
                            let next = {
                                ...state,
                                hexes: {
                                    ...state.hexes,
                                    [hex]: { ...cell, structure: { ...s, annex: true } },
                                },
                            };
                            // 记上这一轮的特殊行动已用（写进引擎的 specialsUsed，解锁系统才认得这个叉）
                            next = markUsed(next, seat);
                            const events = [{ type: "annexPlaced", seat, hex }];

                            // 发奖励
                            if (reward.give) {
                                const given = kit.give(next, seat, reward.give, `brick-${state.version}-myAnnexGiftReward`);
                                next = given.state;
                                events.push(...given.events);
                            }
                            if (reward.spades) {
                                const ask = {
                                    id: `brick-${state.version}-myAnnexGiftSpades`,
                                    seat,
                                    kind: "spades",
                                    spades: reward.spades,
                                    canBuild: true,
                                };
                                next = { ...next, pending: [ask, ...next.pending] };
                            }
                            if (reward.science) {
                                const ask = {
                                    id: `brick-${state.version}-myAnnexGiftScience`,
                                    seat,
                                    kind: "scienceLevels",
                                    levels: reward.science,
                                };
                                next = { ...next, pending: [ask, ...next.pending] };
                            }

                            events.push({ type: "faction", seat, text: `放置附楼（${name}）：获得 ${reward.text}` });
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
