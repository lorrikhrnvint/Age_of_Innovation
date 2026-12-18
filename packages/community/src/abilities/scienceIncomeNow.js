// @ts-check
// 能力文件：学科升到 9 级时，当场拿一次那门学科的收入。
// 御灵者（《DIY种族202612_1.pdf》第 4 页）：每当你因提升学科而到达第 9 级时，立即获得对应收入的奖励 1 次。
//  - 从 9 级以下升到 9 级或更高（比如 7 → 10）都算；不管是怎么升上去的；降下去再升上来还给
//  - 拿的是学科板上印的 9 级收入（引擎的 SCIENCE_INCOME）
//  - 收入阶段里才升到 9 级的，引擎本来就会当场补一次那一轮的收入，那种情况不再多给

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { SCIENCE_INCOME, SCIENCE_INCOME_LEVEL, gainResources } = kit.engine;
    return {
        key: "scienceIncomeNow",
        label: `学科升到 ${SCIENCE_INCOME_LEVEL} 级时，当场拿一次那门学科的收入（银行 3 金币、法律 6 能量、工程 1 工具、医学 3 分）`,
        from: "御灵者（DIY）",
        category: "science",
        params: [],
        brick() {
            return {
                lines: [`学科升到 ${SCIENCE_INCOME_LEVEL} 级时，当场拿一次那门学科的收入（银行 3 金币、法律 6 能量、工程 1 工具、医学 3 分）`],
                afterMove: (state, seat, step) => {
                    let player = state.players[seat];
                    /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                    const events = [];
                    step.events.forEach((e, i) => {
                        if (e.type !== "science" || e.seat !== seat || e.from >= SCIENCE_INCOME_LEVEL || e.to < SCIENCE_INCOME_LEVEL) return;
                        // 引擎补过了没有：这次前进后面（下一次学科前进之前）跟着一条"学科收入"
                        for (let j = i + 1; j < step.events.length && step.events[j].type !== "science"; j++) {
                            const next = step.events[j];
                            if (next.type === "resources" && next.seat === seat && next.reason === "scienceIncome") return;
                        }
                        const income = SCIENCE_INCOME[e.discipline];
                        player = gainResources(player, income).player;
                        events.push({ type: "faction", seat, text: `${kit.science.label[e.discipline]}升到 ${SCIENCE_INCOME_LEVEL} 级，当场拿一次收入` });
                        events.push({ type: "resources", seat, delta: income, reason: "faction" });
                    });
                    if (events.length === 0) return { state, events };
                    return { state: { ...state, players: state.players.map((p) => (p.seat === seat ? player : p)) }, events };
                },
            };
        },
    };
}
