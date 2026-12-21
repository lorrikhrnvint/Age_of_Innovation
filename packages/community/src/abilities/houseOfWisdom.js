// 每当你建成大学时，额外拿能力板块（默认 1 块）；金币、工具、学者、能量、书、学科等级、附楼、解锁、分数也能在表单里改（默认 0 不给）
export default function ability(kit) {
    return {
        key: "houseOfWisdom",
        label: "每当你建造大学时，额外获得 1 块能力板块",
        from: "纳西妲",
        category: "build",
        // 可调的数值：每建成 1 座大学额外拿几块能力板块（默认 1），以及统一留的九样额外奖励（默认都不给）
        params: [
            { key: "competency", label: "每建成 1 座大学额外拿几块能力板块（0 是不拿）", kind: "int", min: 0, max: 5, default: 1 },
            { key: "coins", label: "每建成 1 座大学额外给几个金币", kind: "int", min: 0, max: 10, default: 0 },
            { key: "tools", label: "每建成 1 座大学额外给几个工具", kind: "int", min: 0, max: 5, default: 0 },
            { key: "scholars", label: "每建成 1 座大学额外给几个学者", kind: "int", min: 0, max: 5, default: 0 },
            { key: "power", label: "每建成 1 座大学额外给几点能量", kind: "int", min: 0, max: 10, default: 0 },
            { key: "books", label: "每建成 1 座大学额外给几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "science", label: "每建成 1 座大学额外选一门学科前进几级", kind: "int", min: 0, max: 6, default: 0 },
            { key: "annexes", label: "每建成 1 座大学额外给几个附楼", kind: "int", min: 0, max: 3, default: 0 },
            { key: "unlocks", label: "每建成 1 座大学额外给几个解锁（要开扩展）", kind: "int", min: 0, max: 2, default: 0 },
            { key: "vp", label: "每建成 1 座大学额外给几分", kind: "int", min: 0, max: 10, default: 0 },
        ],
        check: (p) => (
            ["competency", "coins", "tools", "scholars", "power", "books", "science", "annexes", "unlocks", "vp"]
                .some((k) => Number(p[k] ?? 0) > 0)
                ? null
                : "能力板块和九样奖励（金币、工具、学者、能量、书、学科等级、附楼、解锁、分数）至少填 1 样"
        ),
        brick(params) {
            const COMPETENCY = Number(params.competency);
            const COINS = Number(params.coins);
            const TOOLS = Number(params.tools);
            const SCHOLARS = Number(params.scholars);
            const POWER = Number(params.power);
            const BOOKS = Number(params.books);
            const SCIENCE = Number(params.science);
            const ANNEXES = Number(params.annexes);
            const UNLOCKS = Number(params.unlocks);
            const VP = Number(params.vp);

            // 九样额外奖励按座数 n 拼成一份效果（全填 0 时是空效果，give 什么都不做）
            const extraEffect = (n) => {
                const gain = {};
                if (COINS > 0) gain.coins = COINS * n;
                if (TOOLS > 0) gain.tools = TOOLS * n;
                if (SCHOLARS > 0) gain.scholars = SCHOLARS * n;
                if (POWER > 0) gain.power = POWER * n;
                if (BOOKS > 0) gain.books = BOOKS * n;
                if (VP > 0) gain.vp = VP * n;
                if (UNLOCKS > 0) gain.unlocks = UNLOCKS * n;
                return { gain, annexes: ANNEXES * n, levels: 0, oneLevels: SCIENCE * n, spades: 0, competency: "none" };
            };
            // 额外奖励写成一句话（按座数 n，只列填了大于 0 的）
            const extraText = (n) => {
                const parts = [];
                if (COINS > 0) parts.push(`${COINS * n} 金币`);
                if (TOOLS > 0) parts.push(`${TOOLS * n} 工具`);
                if (SCHOLARS > 0) parts.push(`${SCHOLARS * n} 学者`);
                if (POWER > 0) parts.push(`${POWER * n} 能量`);
                if (BOOKS > 0) parts.push(`${BOOKS * n} 本任选颜色的书`);
                if (VP > 0) parts.push(`${VP * n} 分`);
                if (UNLOCKS > 0) parts.push(`${UNLOCKS * n} 个解锁`);
                if (SCIENCE > 0) parts.push(`选一门学科前进 ${SCIENCE * n} 级`);
                if (ANNEXES > 0) parts.push(`${ANNEXES * n} 个附楼`);
                return parts.join("、");
            };

            const lines = [];
            if (COMPETENCY > 0) {
                lines.push(`每当你建成 1 座大学（把学校升级成大学，或建出大学——包括创新板块放的中立大学；开局摆放不算），额外拿 ${COMPETENCY} 块能力板块。`);
                lines.push("额外拿的板块和正常拿的一样：按它在展示区的位置拿书和学科等级；展示区里没有能拿的板块时就不给。");
            }
            const EXTRA = extraText(1);
            if (EXTRA !== "") lines.push(`每建成 1 座大学还会额外得到：${EXTRA}。`);

            return {
                lines,
                afterMove(state, seat, step) {
                    // 只在行动阶段算：开局摆放、收入、轮末放下的大学不算
                    if (state.phase !== "actions") return { state, events: [] };
                    // 这一步里，seat 建成了几座大学：升级成大学（upgraded to university），或建出大学（built structure university，含创新板块放的中立大学）
                    let n = 0;
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.seat !== seat) continue;
                        if (e.type === "upgraded" && e.to === "university") n += 1;
                        else if (e.type === "built" && e.structure === "university") n += 1;
                    }
                    if (n === 0) return { state, events: [] };

                    let next = state;
                    const out = [];
                    // 九样额外奖励（每座大学一份，n 座就是 n 份）
                    if (!kit.effect.isEmpty(extraEffect(n))) {
                        const given = kit.effect.give(next, seat, extraEffect(n), `brick-${state.version}-houseOfWisdom-${seat}-${n}-gain`);
                        next = given.state;
                        out.push(...given.events);
                    }
                    // 能力板块：每座大学 COMPETENCY 块，一块排一个“选能力板块”决定；展示区没得拿了就不给（和正常拿板块一样）
                    let tiles = 0;
                    if (COMPETENCY > 0 && kit.engine.competencyOptions(next, seat).length > 0) {
                        const total = COMPETENCY * n;
                        for (let k = 0; k < total; k += 1) {
                            const given = kit.effect.give(
                                next, seat,
                                { gain: {}, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "take" },
                                `brick-${state.version}-houseOfWisdom-${seat}-${n}-comp-${k}`,
                            );
                            next = given.state;
                            out.push(...given.events);
                            tiles += 1;
                        }
                    }
                    const got = [];
                    if (tiles > 0) got.push(`${tiles} 块能力板块`);
                    const extra = extraText(n);
                    if (extra !== "") got.push(extra);
                    if (got.length > 0) {
                        out.push({ type: "faction", seat, text: `大学建成：额外得 ${got.join("、")}` });
                    } else if (COMPETENCY > 0) {
                        out.push({ type: "faction", seat, text: "大学建成：展示区里已经没有能拿的能力板块了，这次没拿到" });
                    }
                    return { state: next, events: out };
                },
            };
        },
    };
}
