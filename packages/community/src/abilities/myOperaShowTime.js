// 歌剧演出（芙宁娜）：每轮一次主行动，付纯水之源，二选一：免费把一座行会升成学校 / 把一座学校降成工坊换奖励（花费和奖励都能在表单里改：铲子、金币、工具、学者、能量、书、学科等级、附楼、解锁、分数）
export default function ability(kit) {
    return {
        key: "myOperaShowTime",
        label: "每轮一次主行动：付纯水之源，免费把一座行会升成学校，或把一座学校降成工坊换奖励",
        from: "芙宁娜",
        category: "action",
        // 可调的数值：花费和降级奖励（默认值就是原版：付 3 纯水之源，换 1 铲子、1 工具、2 金币；其余默认 0 不给）
        params: [
            { key: "cost", label: "每次演出付几个纯水之源", kind: "int", min: 1, max: 10, default: 3 },
            { key: "spades", label: "学校降成工坊给几把免费铲子", kind: "int", min: 0, max: 3, default: 1 },
            { key: "coins", label: "学校降成工坊给几个金币", kind: "int", min: 0, max: 10, default: 2 },
            { key: "tools", label: "学校降成工坊给几个工具", kind: "int", min: 0, max: 5, default: 1 },
            { key: "scholars", label: "学校降成工坊给几个学者", kind: "int", min: 0, max: 5, default: 0 },
            { key: "power", label: "学校降成工坊给几点能量", kind: "int", min: 0, max: 10, default: 0 },
            { key: "books", label: "学校降成工坊给几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "science", label: "学校降成工坊选一门学科前进几级", kind: "int", min: 0, max: 6, default: 0 },
            { key: "annexes", label: "学校降成工坊给几个附楼", kind: "int", min: 0, max: 3, default: 0 },
            { key: "unlocks", label: "学校降成工坊给几个解锁（要开扩展）", kind: "int", min: 0, max: 2, default: 0 },
            { key: "vp", label: "学校降成工坊给几分", kind: "int", min: 0, max: 10, default: 0 },
        ],
        usesSpecial: () => true,
        brick(params) {
            // 八边形特殊行动默认算主行动
            const MAIN = true;
            const COST = Number(params.cost);
            const SPADE_GAIN = Number(params.spades);
            const COINS = Number(params.coins);
            const TOOLS = Number(params.tools);
            const SCHOLARS = Number(params.scholars);
            const POWER = Number(params.power);
            const BOOKS = Number(params.books);
            const SCIENCE = Number(params.science);
            const ANNEXES = Number(params.annexes);
            const UNLOCKS = Number(params.unlocks);
            const VP = Number(params.vp);

            // 降级奖励按倍数 mult 拼成一份效果：资源、附楼、一门学科前进几级（全填 0 时是空效果，give 什么都不做）
            const rewardEffect = (mult) => {
                const gain = {};
                if (COINS > 0) gain.coins = COINS * mult;
                if (TOOLS > 0) gain.tools = TOOLS * mult;
                if (SCHOLARS > 0) gain.scholars = SCHOLARS * mult;
                if (POWER > 0) gain.power = POWER * mult;
                if (BOOKS > 0) gain.books = BOOKS * mult;
                if (VP > 0) gain.vp = VP * mult;
                if (UNLOCKS > 0) gain.unlocks = UNLOCKS * mult;
                return { gain, annexes: ANNEXES * mult, levels: 0, oneLevels: SCIENCE * mult, spades: 0, competency: "none" };
            };
            // 降级奖励写成一句话，只列填了大于 0 的几样
            const rewardParts = [];
            if (SPADE_GAIN > 0) rewardParts.push(`${SPADE_GAIN} 把免费铲子`);
            if (COINS > 0) rewardParts.push(`${COINS} 金币`);
            if (TOOLS > 0) rewardParts.push(`${TOOLS} 工具`);
            if (SCHOLARS > 0) rewardParts.push(`${SCHOLARS} 学者`);
            if (POWER > 0) rewardParts.push(`${POWER} 能量`);
            if (BOOKS > 0) rewardParts.push(`${BOOKS} 本任选颜色的书`);
            if (VP > 0) rewardParts.push(`${VP} 分`);
            if (UNLOCKS > 0) rewardParts.push(`${UNLOCKS} 个解锁`);
            if (SCIENCE > 0) rewardParts.push(`选一门学科前进 ${SCIENCE} 级`);
            if (ANNEXES > 0) rewardParts.push(`${ANNEXES} 个附楼`);
            const REWARD_TEXT = rewardParts.length > 0 ? rewardParts.join("、") : "没有额外奖励";
            // 纯水之源和 myWaterCity 共用同一个计数（由水上之城给），所以名字沿用 myWaterCity 开头
            const WATER = "myWaterCityWater";
            // 引擎用 player.specialsUsed 记这一轮用过的特殊行动；"faction" 是派系板上的八边形，解锁系统认得它
            const SOURCE = "faction";
            const waterOf = (player) => Number(kit.ext.get(player, WATER) ?? 0);
            const isUsed = (player) => (player.specialsUsed ?? []).includes(SOURCE);
            const markUsed = (state, seat) => ({
                ...state,
                players: state.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [...(p.specialsUsed ?? []), SOURCE] } : p)),
            });

            // 自己的、非中立的、可单座升/降的某种建筑所在格子
            const ownBuildings = (state, seat, type) => {
                const out = [];
                const ids = Object.keys(state.hexes).sort();
                for (let i = 0; i < ids.length; i += 1) {
                    const hex = ids[i];
                    const cell = state.hexes[hex];
                    const s = cell.structure;
                    if (!s || s.owner !== seat || s.neutral === true || s.type !== type) continue;
                    if (!kit.engine.canSingleUpgradeHex(cell)) continue;
                    out.push(hex);
                }
                return out;
            };
            // 能升成学校的行会（规划板上还要有学校，且通过 canUpgrade 修正钩子）
            const upgradeSpots = (state, seat) => {
                const p = state.players[seat];
                if (Number(p.buildingsLeft?.school ?? 0) < 1) return [];
                return ownBuildings(state, seat, "guild").filter((hex) =>
                    kit.engine.modified("canUpgrade", p, true, { state, player: p, hex, from: "guild", to: "school" }));
            };
            // 能降成工坊的学校（规划板上还要有工坊）
            const downgradeSpots = (state, seat) => {
                if (Number(state.players[seat].buildingsLeft?.workshop ?? 0) < 1) return [];
                return ownBuildings(state, seat, "school");
            };
            const canDo = (state, seat) => upgradeSpots(state, seat).length > 0 || downgradeSpots(state, seat).length > 0;

            // 选法写成 "up:格子" / "down:格子"
            const parseChoice = (args) => {
                const text = typeof args === "string" ? args : "";
                if (text.startsWith("up:")) return { mode: "up", hex: text.slice(3) };
                if (text.startsWith("down:")) return { mode: "down", hex: text.slice(5) };
                return null;
            };
            const canUse = (state, seat, mode, hex) => {
                if (mode === "up") return upgradeSpots(state, seat).includes(hex);
                if (mode === "down") return downgradeSpots(state, seat).includes(hex);
                return false;
            };

            // 真正做效果（纯水之源已经扣过、已用已经记上）
            const resolve = (state, seat, mode, hex) => {
                const cell = state.hexes[hex];
                const s = cell ? cell.structure : null;
                if (!s || s.owner !== seat || s.neutral === true) return { state, events: [] };
                if (!kit.engine.canSingleUpgradeHex(cell)) return { state, events: [] };
                const p = state.players[seat];

                if (mode === "up") {
                    // 行会 → 学校（免费）：照普通升级的做法，不扣费用
                    if (s.type !== "guild") return { state, events: [] };
                    if (Number(p.buildingsLeft?.school ?? 0) < 1) return { state, events: [] };
                    if (!kit.engine.modified("canUpgrade", p, true, { state, player: p, hex, from: "guild", to: "school" })) {
                        return { state, events: [] };
                    }
                    let next = {
                        ...state,
                        hexes: { ...state.hexes, [hex]: { ...cell, structure: { ...s, type: "school" } } },
                        players: state.players.map((q) => (q.seat === seat
                            ? { ...q, buildingsLeft: { ...q.buildingsLeft, school: q.buildingsLeft.school - 1, guild: q.buildingsLeft.guild + 1 } }
                            : q)),
                        turn: state.turn !== null && state.turn.seat === seat
                            ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
                            : state.turn,
                    };
                    const events = [{ type: "upgraded", seat, hex, from: "guild", to: "school" }];
                    // 升成学校照常选一块能力板块（和普通升级一样）
                    const options = kit.engine.competencyOptions(next, seat);
                    if (options.length > 0) {
                        const ask = { id: `brick-${state.version}-myOperaShowCompetency`, seat, kind: "competency", options };
                        next = { ...next, pending: [ask, ...next.pending] };
                    }
                    events.push({ type: "faction", seat, text: `歌剧演出：行会 ${hex} 免费升成学校` });
                    return { state: next, events };
                }

                // 学校 → 工坊：学校回规划板、工坊从规划板拿，然后给奖励
                if (s.type !== "school") return { state, events: [] };
                if (Number(p.buildingsLeft?.workshop ?? 0) < 1) return { state, events: [] };
                let next = {
                    ...state,
                    hexes: { ...state.hexes, [hex]: { ...cell, structure: { ...s, type: "workshop" } } },
                    players: state.players.map((q) => (q.seat === seat
                        ? { ...q, buildingsLeft: { ...q.buildingsLeft, workshop: q.buildingsLeft.workshop - 1, school: q.buildingsLeft.school + 1 } }
                        : q)),
                };
                const events = [{ type: "downgraded", seat, hex, from: "school", to: "workshop" }];
                // 奖励走 kit.effect.give：资源马上加；书排选颜色决定，学科前进排学科决定，附楼加到手上（全填 0 时什么都不做）
                const given = kit.effect.give(next, seat, rewardEffect(1), `brick-${state.version}-myOperaShowGain`);
                next = given.state;
                events.push(...given.events);
                // 免费铲子排成引擎现成的决定（铲完可以接着建工坊）
                if (SPADE_GAIN > 0) {
                    const ask = { id: `brick-${state.version}-myOperaShowSpade`, seat, kind: "spades", spades: SPADE_GAIN, canBuild: true };
                    next = { ...next, pending: [ask, ...next.pending] };
                }
                events.push({ type: "faction", seat, text: `歌剧演出：学校 ${hex} 降成工坊，得 ${REWARD_TEXT}` });
                return { state: next, events };
            };

            return {
                lines: [
                    `${kit.special.head(MAIN)}：支付 ${COST} 个纯水之源，二选一：`,
                    `① 免费把自己的一座行会升成学校（照常选一块能力板块；行会回规划板、学校从规划板拿）；② 把自己的一座学校降成工坊（学校回规划板、工坊从规划板拿），得 ${REWARD_TEXT}${SPADE_GAIN > 0 ? "（铲子用完可以接着建工坊）" : ""}。`,
                    `行动栏点「派系行动」后，地图会点亮所有能升的行会和能降的学校；直接点格子就扣 ${COST} 个纯水之源并执行。纯水之源不够、本轮已用过、或者两样都做不了时不会出现。`,
                ],
                status(player) {
                    return [
                        { label: "派系特殊行动", value: isUsed(player) ? "这一轮用过了" : "这一轮还能用" },
                        { label: "纯水之源", value: `${waterOf(player)} 个` },
                    ];
                },
                actions: {
                    myOperaShow: {
                        list(state, seat) {
                            const player = state.players[seat];
                            if (isUsed(player)) return null;
                            if (waterOf(player) < COST) return null;
                            if (!canDo(state, seat)) return null;
                            const options = [];
                            const up = upgradeSpots(state, seat);
                            for (let i = 0; i < up.length; i += 1) {
                                const hex = up[i];
                                options.push({ args: `up:${hex}`, label: "把行会升成学校", hex });
                            }
                            const down = downgradeSpots(state, seat);
                            for (let i = 0; i < down.length; i += 1) {
                                const hex = down[i];
                                options.push({ args: `down:${hex}`, label: `把学校降成工坊（换 ${REWARD_TEXT}）`, hex });
                            }
                            // 每个可放的格子一条选法并带上 hex：行动栏点「派系行动」后地图点亮这些格子，点格子直接做
                            return { label: `歌剧演出（付 ${COST} 纯水之源）`, main: MAIN, options };
                        },
                        apply(state, seat, args) {
                            const player = state.players[seat];
                            if (isUsed(player)) return { state, events: [] };
                            if (waterOf(player) < COST) return { state, events: [] };
                            if (!canDo(state, seat)) return { state, events: [] };
                            const picked = parseChoice(args);
                            if (picked !== null && !canUse(state, seat, picked.mode, picked.hex)) return { state, events: [] };
                            // 先记上这一轮的特殊行动已用，再扣纯水之源
                            let next = markUsed(state, seat);
                            const left = waterOf(next.players[seat]) - COST;
                            next = kit.ext.set(next, seat, WATER, left);
                            const events = [{ type: "faction", seat, text: `歌剧演出：支付 ${COST} 个纯水之源（还剩 ${left} 个）` }];
                            if (picked !== null) {
                                // 点格子/点选项直接执行
                                const done = resolve(next, seat, picked.mode, picked.hex);
                                return { state: done.state, events: [...events, ...done.events] };
                            }
                            // 没有指明格子（兜底）：弹决定面板让玩家选做哪一项、对哪座建筑
                            const ask = { id: `brick-${state.version}-myOperaShowPick`, seat, kind: "faction", key: "myOperaShowPick" };
                            return {
                                state: { ...next, pending: [ask, ...next.pending] },
                                events,
                            };
                        },
                    },
                },
                decisions: {
                    myOperaShowPick: {
                        title: "歌剧演出：选一项",
                        choices(state, seat) {
                            const choices = [];
                            const up = upgradeSpots(state, seat);
                            for (let i = 0; i < up.length; i += 1) {
                                choices.push({ value: `up:${up[i]}`, label: `把行会升成学校（${up[i]}）` });
                            }
                            const down = downgradeSpots(state, seat);
                            for (let i = 0; i < down.length; i += 1) {
                                choices.push({ value: `down:${down[i]}`, label: `把学校降成工坊，换 ${REWARD_TEXT}（${down[i]}）` });
                            }
                            if (choices.length === 0) choices.push({ value: "none", label: "没有可选的" });
                            return choices;
                        },
                        apply(state, seat, decision, value) {
                            const picked = parseChoice(value);
                            if (picked === null) return { state, events: [] };
                            if (!canUse(state, seat, picked.mode, picked.hex)) return { state, events: [] };
                            return resolve(state, seat, picked.mode, picked.hex);
                        },
                    },
                },
            };
        },
    };
}
