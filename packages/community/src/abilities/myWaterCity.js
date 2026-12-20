// 水上之城（芙宁娜）：在海边（挨着河流格）建造或升级自己的建筑时，得纯水之源；另外还能额外给金币、工具、学者、能量、书、学科等级、附楼、解锁、分数（数值都能在表单里改）
export default function ability(kit) {
    return {
        key: "myWaterCity",
        label: "在水边（挨着河流格）建造或升级时，得纯水之源（无上限）",
        from: "芙宁娜",
        category: "build",
        // 可调的数值：每次得到几个纯水之源（默认 1），以及每次额外给什么（默认都不给）
        params: [
            { key: "water", label: "每次在水边建造/升级得到几个纯水之源", kind: "int", min: 1, max: 10, default: 1 },
            { key: "coins", label: "每次额外给几个金币", kind: "int", min: 0, max: 10, default: 0 },
            { key: "tools", label: "每次额外给几个工具", kind: "int", min: 0, max: 5, default: 0 },
            { key: "scholars", label: "每次额外给几个学者", kind: "int", min: 0, max: 5, default: 0 },
            { key: "power", label: "每次额外给几点能量", kind: "int", min: 0, max: 10, default: 0 },
            { key: "books", label: "每次额外给几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "science", label: "每次额外选一门学科前进几级", kind: "int", min: 0, max: 6, default: 0 },
            { key: "annexes", label: "每次额外给几个附楼", kind: "int", min: 0, max: 3, default: 0 },
            { key: "unlocks", label: "每次额外给几个解锁（要开扩展）", kind: "int", min: 0, max: 2, default: 0 },
            { key: "vp", label: "每次额外给几分", kind: "int", min: 0, max: 10, default: 0 },
        ],
        brick(params) {
            const WATER_GAIN = Number(params.water);
            const COINS = Number(params.coins);
            const TOOLS = Number(params.tools);
            const SCHOLARS = Number(params.scholars);
            const POWER = Number(params.power);
            const BOOKS = Number(params.books);
            const SCIENCE = Number(params.science);
            const ANNEXES = Number(params.annexes);
            const UNLOCKS = Number(params.unlocks);
            const VP = Number(params.vp);

            // 额外奖励按倍数 mult 拼成一份效果：资源、附楼、一门学科前进几级（全填 0 时是空效果，give 什么都不做）
            const extraEffect = (mult) => {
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
            // 额外奖励写成一句话（只列填了大于 0 的）
            const extraText = (mult) => {
                const parts = [];
                if (COINS > 0) parts.push(`${COINS * mult} 金币`);
                if (TOOLS > 0) parts.push(`${TOOLS * mult} 工具`);
                if (SCHOLARS > 0) parts.push(`${SCHOLARS * mult} 学者`);
                if (POWER > 0) parts.push(`${POWER * mult} 能量`);
                if (BOOKS > 0) parts.push(`${BOOKS * mult} 本任选颜色的书`);
                if (VP > 0) parts.push(`${VP * mult} 分`);
                if (UNLOCKS > 0) parts.push(`${UNLOCKS * mult} 个解锁`);
                if (SCIENCE > 0) parts.push(`选一门学科前进 ${SCIENCE * mult} 级`);
                if (ANNEXES > 0) parts.push(`${ANNEXES * mult} 个附楼`);
                return parts.join("、");
            };
            const EXTRA = extraText(1);

            // 纯水之源：引擎里没有这个资源，记在玩家身上（歌剧演出的文件里用同一个名字读、扣它）
            const WATER = "myWaterCityWater";
            const waterOf = (player) => Number(kit.ext.get(player, WATER) ?? 0);

            // 格子挨着河流格吗（只按地图相邻算，不算桥）
            const isRiverside = (state, hex) => {
                const geo = kit.engine.geometryOf(state);
                const around = kit.engine.neighbors(geo, hex);
                for (let i = 0; i < around.length; i += 1) {
                    const info = geo.byId[around[i]];
                    if (info && info.river === true) return true;
                }
                return false;
            };

            const lines = [
                `在水边（挨着河流格的陆地格）建造或升级自己的建筑时，每建/升 1 次得 ${WATER_GAIN} 个纯水之源。`,
                "纯水之源没有上限，记在你的玩家信息里，每轮结束不消失；开局摆放的工坊不算。",
            ];
            if (EXTRA !== "") lines.push(`每次还会额外得到：${EXTRA}（填 0 的不给）。`);

            return {
                lines,
                status(player) {
                    return [{ label: "纯水之源", value: `${waterOf(player)} 个` }];
                },
                afterMove(state, seat, step) {
                    // 开局摆放的工坊不算
                    const move = step.move;
                    if (move && move.t === "decide") {
                        const id = String(move.id ?? "");
                        if (id.startsWith("initialWorkshop-") || id.startsWith("setup-")) return { state, events: [] };
                    }
                    // 这一步里，自己在水边建造、升级了几次
                    let times = 0;
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.seat !== seat) continue;
                        if (e.type !== "built" && e.type !== "upgraded") continue;
                        if (isRiverside(state, e.hex)) times += 1;
                    }
                    if (times === 0) return { state, events: [] };
                    const gained = times * WATER_GAIN;
                    const water = waterOf(state.players[seat]) + gained;
                    let next = kit.ext.set(state, seat, WATER, water);
                    const events = [];
                    const extra = extraText(times);
                    if (extra !== "") {
                        const given = kit.effect.give(next, seat, extraEffect(times), `brick-${state.version}-myWaterCityExtra`);
                        next = given.state;
                        events.push(...given.events);
                    }
                    events.push({
                        type: "faction",
                        seat,
                        text: `水上之城：在水边建造/升级 ${times} 次，得 ${gained} 个纯水之源${extra === "" ? "" : `，额外得 ${extra}`}（现在 ${water} 个）`,
                    });
                    return { state: next, events };
                },
            };
        },
    };
}
