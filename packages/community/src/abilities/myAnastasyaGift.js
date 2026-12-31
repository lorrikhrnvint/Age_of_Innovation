// 派系特殊行动（八边形，每轮一次，主行动）：在地图上点亮自己能放附楼的建筑，直接点格子放附楼，按建筑类型获得奖励；每次放附楼还能额外给金币、工具、学者、能量、书、学科等级、附楼、解锁、分数（数值都能在表单里改）
export default function ability(kit) {
    return {
        key: "myAnastasyaGift",
        label: "每轮一次主行动：点亮自己能放附楼的建筑，点一下格子就放附楼，按建筑类型获得奖励",
        from: "自创",
        category: "action",
        // 可调的数值：每种建筑放附楼后给什么（默认值就是原版），以及每次放附楼统一额外给什么（默认都不给）
        params: [
            { key: "workshopTools", label: "工坊放附楼后给几个工具", kind: "int", min: 0, max: 5, default: 1 },
            { key: "guildCoins", label: "行会放附楼后给几个金币", kind: "int", min: 0, max: 10, default: 3 },
            { key: "schoolScholars", label: "学校放附楼后给几个学者", kind: "int", min: 0, max: 5, default: 1 },
            { key: "palaceSpades", label: "宫殿放附楼后给几把免费铲子", kind: "int", min: 0, max: 5, default: 2 },
            { key: "universityScholars", label: "大学放附楼后给几个学者", kind: "int", min: 0, max: 5, default: 1 },
            { key: "universityScience", label: "大学放附楼后选一门学科前进几级", kind: "int", min: 0, max: 5, default: 2 },
            { key: "towerCoins", label: "塔放附楼后给几个金币", kind: "int", min: 0, max: 10, default: 4 },
            { key: "towerPower", label: "塔放附楼后给几个能量", kind: "int", min: 0, max: 10, default: 4 },
            { key: "monumentVp", label: "纪念碑放附楼后给几分", kind: "int", min: 0, max: 30, default: 14 },
            { key: "coins", label: "每次放附楼额外给几个金币", kind: "int", min: 0, max: 10, default: 0 },
            { key: "tools", label: "每次放附楼额外给几个工具", kind: "int", min: 0, max: 5, default: 0 },
            { key: "scholars", label: "每次放附楼额外给几个学者", kind: "int", min: 0, max: 5, default: 0 },
            { key: "power", label: "每次放附楼额外给几点能量", kind: "int", min: 0, max: 10, default: 0 },
            { key: "books", label: "每次放附楼额外给几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "science", label: "每次放附楼额外选一门学科前进几级", kind: "int", min: 0, max: 6, default: 0 },
            { key: "annexes", label: "每次放附楼额外给几个附楼", kind: "int", min: 0, max: 3, default: 0 },
            { key: "unlocks", label: "每次放附楼额外给几个解锁（要开扩展）", kind: "int", min: 0, max: 2, default: 0 },
            { key: "vp", label: "每次放附楼额外给几分", kind: "int", min: 0, max: 10, default: 0 },
        ],
        usesSpecial: () => true,
        brick(params) {
            const WT = Number(params.workshopTools);
            const GC = Number(params.guildCoins);
            const SS = Number(params.schoolScholars);
            const PS = Number(params.palaceSpades);
            const US = Number(params.universityScholars);
            const UL = Number(params.universityScience);
            const TC = Number(params.towerCoins);
            const TP = Number(params.towerPower);
            const MV = Number(params.monumentVp);
            const COINS = Number(params.coins);
            const TOOLS = Number(params.tools);
            const SCHOLARS = Number(params.scholars);
            const POWER = Number(params.power);
            const BOOKS = Number(params.books);
            const SCIENCE = Number(params.science);
            const ANNEXES = Number(params.annexes);
            const UNLOCKS = Number(params.unlocks);
            const VP = Number(params.vp);

            // 每次放附楼统一额外给的奖励：拼成一份效果（全填 0 时是空效果，give 什么都不做）
            const extraEffect = () => {
                const gain = {};
                if (COINS > 0) gain.coins = COINS;
                if (TOOLS > 0) gain.tools = TOOLS;
                if (SCHOLARS > 0) gain.scholars = SCHOLARS;
                if (POWER > 0) gain.power = POWER;
                if (BOOKS > 0) gain.books = BOOKS;
                if (VP > 0) gain.vp = VP;
                if (UNLOCKS > 0) gain.unlocks = UNLOCKS;
                return { gain, annexes: ANNEXES, levels: 0, oneLevels: SCIENCE, spades: 0, competency: "none" };
            };
            // 统一额外奖励写成一句话（只列填了大于 0 的）
            const extraParts = [];
            if (COINS > 0) extraParts.push(`${COINS} 金币`);
            if (TOOLS > 0) extraParts.push(`${TOOLS} 工具`);
            if (SCHOLARS > 0) extraParts.push(`${SCHOLARS} 学者`);
            if (POWER > 0) extraParts.push(`${POWER} 能量`);
            if (BOOKS > 0) extraParts.push(`${BOOKS} 本任选颜色的书`);
            if (VP > 0) extraParts.push(`${VP} 分`);
            if (UNLOCKS > 0) extraParts.push(`${UNLOCKS} 个解锁`);
            if (SCIENCE > 0) extraParts.push(`选一门学科前进 ${SCIENCE} 级`);
            if (ANNEXES > 0) extraParts.push(`${ANNEXES} 个附楼`);
            const EXTRA = extraParts.join("、");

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
            // 奖励照填的数拼出来；填 0 的那几样不给
            const REWARDS = {
                workshop: { give: WT > 0 ? { tools: WT } : null, text: WT > 0 ? `${WT} 工具` : "无奖励" },
                guild: { give: GC > 0 ? { coins: GC } : null, text: GC > 0 ? `${GC} 金币` : "无奖励" },
                school: { give: SS > 0 ? { scholars: SS } : null, text: SS > 0 ? `${SS} 学者` : "无奖励" },
                palace: { spades: PS > 0 ? PS : 0, text: PS > 0 ? `${PS} 把铲子` : "无奖励" },
                shipyard: { spades: PS > 0 ? PS : 0, text: PS > 0 ? `${PS} 把铲子` : "无奖励" },
                university: {
                    give: US > 0 ? { scholars: US } : null,
                    science: UL > 0 ? UL : 0,
                    text: [US > 0 ? `${US} 学者` : "", UL > 0 ? `选一门学科前进 ${UL} 级` : ""].filter((s) => s !== "").join("，并") || "无奖励",
                },
                tower: {
                    give: TC > 0 || TP > 0 ? { ...(TC > 0 ? { coins: TC } : {}), ...(TP > 0 ? { power: TP } : {}) } : null,
                    text: [TC > 0 ? `${TC} 金币` : "", TP > 0 ? `${TP} 能量` : ""].filter((s) => s !== "").join("和") || "无奖励",
                },
                monument: { give: MV > 0 ? { vp: MV } : null, text: MV > 0 ? `${MV} 分` : "无奖励" },
            };
            const SUMMARY = Object.keys(NAMES).map((type) => `${NAMES[type]}：${REWARDS[type].text}`).join("；");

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

            const lines = [
                `${kit.special.head(true)}：放置 1 个附楼到自己的一个建筑上（自己的中立建筑也算；附楼由能力自带，不扣手上的附楼），然后按建筑类型获得奖励。`,
                SUMMARY,
            ];
            if (EXTRA !== "") lines.push(`每次放附楼还会统一额外得到：${EXTRA}（填 0 的不给）。`);

            return {
                lines,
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
                            // 每次放附楼的统一额外奖励（金币、工具、学者、能量、书、学科等级、附楼、解锁、分数）
                            if (EXTRA !== "") {
                                const given = kit.effect.give(next, seat, extraEffect(), `brick-${state.version}-myAnnexGiftExtra`);
                                next = given.state;
                                events.push(...given.events);
                            }

                            events.push({ type: "faction", seat, text: `放置附楼（${name}）：获得 ${reward.text}${EXTRA === "" ? "" : `，并额外获得 ${EXTRA}`}` });
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
