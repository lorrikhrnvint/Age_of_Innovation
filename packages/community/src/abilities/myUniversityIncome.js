// 收入时，按数量：每轮开始发收入之前，版图上自己的每座大学得到奖励（第 1 轮也给；金币、工具、学者、能量、书、学科等级、附楼、解锁、分数都能在表单里改，默认每座 1 学者 1 工具）
export default function ability(kit) {
    return {
        key: "myUniversityIncome",
        label: "收入时，按数量：版图上自己的每个大学得到学者和工具",
        from: "纳西妲",
        category: "income",
        // 可调的数值：每座大学给什么（默认学者、工具各 1，和原版一样；其余默认 0 不给）
        params: [
            { key: "coins", label: "每座大学给几个金币", kind: "int", min: 0, max: 10, default: 0 },
            { key: "tools", label: "每座大学给几个工具", kind: "int", min: 0, max: 5, default: 1 },
            { key: "scholars", label: "每座大学给几个学者", kind: "int", min: 0, max: 5, default: 1 },
            { key: "power", label: "每座大学给几点能量", kind: "int", min: 0, max: 10, default: 0 },
            { key: "books", label: "每座大学给几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "science", label: "每座大学选一门学科前进几级", kind: "int", min: 0, max: 6, default: 0 },
            { key: "annexes", label: "每座大学给几个附楼", kind: "int", min: 0, max: 3, default: 0 },
            { key: "unlocks", label: "每座大学给几个解锁（要开扩展）", kind: "int", min: 0, max: 2, default: 0 },
            { key: "vp", label: "每座大学给几分", kind: "int", min: 0, max: 10, default: 0 },
        ],
        check: (p) => (
            ["coins", "tools", "scholars", "power", "books", "science", "annexes", "unlocks", "vp"]
                .some((k) => Number(p[k] ?? 0) > 0)
                ? null
                : "九样奖励（金币、工具、学者、能量、书、学科等级、附楼、解锁、分数）至少填 1 样"
        ),
        brick(params) {
            const COINS = Number(params.coins);
            const TOOLS = Number(params.tools);
            const SCHOLARS = Number(params.scholars);
            const POWER = Number(params.power);
            const BOOKS = Number(params.books);
            const SCIENCE = Number(params.science);
            const ANNEXES = Number(params.annexes);
            const UNLOCKS = Number(params.unlocks);
            const VP = Number(params.vp);

            // 每座大学的奖励按座数 n 拼成一份效果：资源、附楼、一门学科前进几级（全填 0 时是空效果，give 什么都不做）
            const rewardEffect = (n) => {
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
            // 奖励写成一句话（按座数 n，只列填了大于 0 的）
            const rewardText = (n) => {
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

            // 版图上自己的大学有几座（拆过的格子两座挤一格时两座都算；中立的大学不算）
            const universitiesOf = (state, seat) => Object.values(state.hexes)
                .flatMap((h) => kit.engine.structuresOn(h))
                .filter((s) => s.owner === seat && s.type === "university" && s.neutral !== true).length;

            return {
                lines: [
                    `每轮收入时：版图上自己的每座大学得到 ${rewardText(1)}（有几座给几份；第 1 轮也给）。`,
                    "“下一轮收入”的预览里没算这一项，实际发收入时会加上。",
                ],
                roundStart(state, seat) {
                    const n = universitiesOf(state, seat);
                    if (n === 0) return { state, events: [] };
                    // 编号带上轮数和座位，免得一桌有好几个人有这项能力时编号撞上
                    const given = kit.effect.give(state, seat, rewardEffect(n), `brick-${state.version}-r${state.round}-myUniversityIncome-${seat}`);
                    return {
                        state: given.state,
                        events: [
                            ...given.events,
                            { type: "faction", seat, text: `大学收入：版图上有 ${n} 座大学，得 ${rewardText(n)}` },
                        ],
                    };
                },
            };
        },
    };
}
