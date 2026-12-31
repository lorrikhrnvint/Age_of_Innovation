// @ts-check
// 能力文件：神学家（DIY）。
//  - 开局：1 个学者、1 本任选颜色的书（记录里可以把这几样留空，这里直接给）；把 1 个标记放到角色板的 A 分区或 F 分区
//  - 被动：行动阶段里，每花掉 1 个学者，标记往下（A→F 方向）移 1 格；每花掉 1 本书，标记往上（F→A 方向）移 1 格。
//    到头了（A 再往上、F 再往下）就不动，也不给奖励
//  - 每跨过一格边界，立刻拿那道边界印的奖励（双向都算）：
//      A↔B：1 金币；B↔C：3 能量；C↔D：1 工具；D↔E：任选一门学科前进 1 级；E↔F：1 金币
//  - 标记的位置记在玩家身上（ext 的 theologianZone，0=A … 5=F），玩家卡片上把 6 个分区都列出来、标出标记在哪
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").BookColor} BookColor */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 标记位置记在玩家身上的哪个 key（0 = A 分区，5 = F 分区） */
const ZONE = "theologianZone";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 6 个分区的名字，A 在最上面 */
    const LETTER = ["A", "B", "C", "D", "E", "F"];
    /** 每道边界印的奖励写成卡片上的一句话（第 i 道在 A 分区往下数第 i 格和第 i+1 格之间） */
    const BOUNDARY = ["1 金币", "3 能量", "1 工具", "任选学科前进 1 级", "1 金币"];

    /**
     * 这个玩家身上的标记在第几分区（没有记过就是 undefined）
     * @param {PlayerState} player
     * @returns {number | undefined}
     */
    const zoneOf = (player) => {
        const raw = kit.ext.get(player, ZONE);
        return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 5 ? raw : undefined;
    };

    /**
     * 把标记改到第几格
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} zone
     * @returns {GameState}
     */
    const setZone = (state, seat, zone) => kit.ext.set(state, seat, ZONE, zone);

    /**
     * 这一批移动走完以后，标记一共跨了哪几道边界（每跨一次算一次奖励）
     * @param {number} from
     * @param {number} to
     * @returns {number[]} 边界下标（0..4），跨了几次就有几个
     */
    const crossings = (from, to) => {
        /** @type {number[]} */
        const out = [];
        const step = to > from ? 1 : -1;
        for (let z = from; z !== to; z += step) out.push(Math.min(z, z + step));
        return out;
    };

    return {
        key: "theologian",
        label: "开局 1 学者 1 本书并选 A 或 F 放标记；行动阶段每花 1 学者标记下移 1 格、每花 1 本书上移 1 格，每跨一道分区边界立刻拿那道边界的奖励",
        from: "神学家（DIY）",
        category: "opening",
        legacy: true,
        params: [],
        brick() {
            return {
                lines: [
                    "开局 1 个学者、1 本任选颜色的书（放在角色记录的开局资源里也行，二选一，不要两边都加）。",
                    "开局把 1 个标记（魔力豆）放到角色板的分区上：A 分区或 F 分区，自己挑。6 个分区从上到下是 A、B、C、D、E、F。",
                    "行动阶段里：每花掉 1 个学者，标记往下移 1 格；每花掉 1 本书，标记往上移 1 格。到 A 再往上、到 F 再往下就不动，也就没有奖励。",
                    "每跨过一道分区边界，立刻拿那道边界上的奖励（往上、往下都一样）：",
                    "A↔B：1 金币；B↔C：3 能量；C↔D：1 工具；D↔E：任选一门学科前进 1 级；E↔F：1 金币",
                ],
                // 开局：给 1 学者 1 本任选颜色的书，再排一个"标记放 A 还是 F"的决策
                setupDone(state, seat) {
                    const p = state.players[seat];
                    // 学者从个人供应区拿（供应区不够就拿几个算几个）
                    const gained = kit.engine.gainResources(p, { scholars: 1, books: { gray: 1 } });
                    /** @type {import("@aoi/engine/aoi").Decision[]} */
                    const decisions = [];
                    if (gained.bookChoices > 0) {
                        decisions.push({ id: `brick-${state.version}-theologian-book`, seat, kind: "bookColor", count: gained.bookChoices });
                    }
                    decisions.push({ id: `brick-${state.version}-theologian-start`, seat, kind: "faction", key: "theologianStart" });
                    return {
                        ...state,
                        players: state.players.map((q) => (q.seat === seat ? gained.player : q)),
                        pending: [...state.pending, ...decisions],
                    };
                },
                // 谁花东西都看（仅行动阶段）：这一步里自己花掉了几个学者、几本书，标记就移几格，跨一道边界给一次奖励
                afterMove(state, seat, step) {
                    if (state.phase !== "actions") return { state, events: [] };
                    const start = zoneOf(state.players[seat]);
                    if (start === undefined) return { state, events: [] };
                    /** @type {number[]} */
                    const borders = [];
                    let zone = start;
                    /** @param {number} n */
                    const moveDown = (n) => {
                        for (let i = 0; i < n; i += 1) {
                            if (zone >= 5) break;
                            borders.push(Math.min(zone, zone + 1));
                            zone += 1;
                        }
                    };
                    /** @param {number} n */
                    const moveUp = (n) => {
                        for (let i = 0; i < n; i += 1) {
                            if (zone <= 0) break;
                            borders.push(Math.min(zone, zone - 1));
                            zone -= 1;
                        }
                    };
                    for (const e of step.events) {
                        if (e.type !== "resources" || e.seat !== seat) continue;
                        // 花掉几个学者：往下（A→F）移几格
                        const scholars = e.delta.scholars ?? 0;
                        if (scholars < 0) moveDown(-scholars);
                        // 花掉几本书：往上（F→A）移几格。只累加负数（避免同一条事件既有拿书又有花书时抵消）
                        const books = e.delta.books;
                        let spent = 0;
                        if (typeof books === "number" && books < 0) spent = -books;
                        else if (books !== null && typeof books === "object") {
                            for (const n of Object.values(books)) if (typeof n === "number" && n < 0) spent += -n;
                        }
                        if (spent > 0) moveUp(spent);
                    }
                    // 自由转换（学者换工具、书换金币）与拆城扩 6 能量+1 学者拿能力板块不发负数 resources 事件，这里按指令补齐
                    if (step.actor === seat) {
                        if (step.move.t === "convert" && step.move.conversion === "scholarToTool") moveDown(step.move.times);
                        else if (step.move.t === "convert" && step.move.conversion === "bookToCoin") moveUp(step.move.times);
                        else if (step.move.t === "powerAction" && step.move.id === "rebuildCompetency6") moveDown(1);
                    }
                    if (borders.length === 0) return { state, events: [] };
                    // 统计奖励：金币、能量、工具马上给；学科每跨一道就排一个"任选一门前进 1 级"的决策
                    let coins = 0;
                    let power = 0;
                    let tools = 0;
                    let levels = 0;
                    for (const b of borders) {
                        if (b === 0 || b === 4) coins += 1;
                        else if (b === 1) power += 3;
                        else if (b === 2) tools += 1;
                        else levels += 1;
                    }
                    /** @type {GameState} */
                    let next = setZone(state, seat, zone);
                    const events = /** @type {GameEvent[]} */ ([{
                        type: "faction", seat,
                        text: `神学家：标记 ${LETTER[start]} → ${LETTER[zone]}（跨 ${borders.length} 道边界）`,
                    }]);
                    const gain = { coins, power, tools };
                    if (coins + power + tools > 0) {
                        const given = kit.give(next, seat, gain, `brick-${state.version}-theologian-gain`);
                        next = given.state;
                        events.push(...given.events);
                    }
                    if (levels > 0) {
                        /** @type {import("@aoi/engine/aoi").Decision[]} */
                        const decisions = [];
                        for (let i = 0; i < levels; i += 1) {
                            decisions.push({ id: `brick-${state.version}-theologian-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
                        }
                        next = { ...next, pending: [...decisions, ...next.pending] };
                        events.push({ type: "faction", seat, text: `神学家：学科奖励 ${levels} 次（每次任选一门前进 1 级）` });
                    }
                    return { state: next, events };
                },
                status(player) {
                    const zone = zoneOf(player);
                    const ladder = LETTER.map((letter, i) => {
                        const tick = i === zone ? "▶" : "";
                        const tail = i === zone ? "◀" : "";
                        const reward = i < BOUNDARY.length ? ` ${BOUNDARY[i]}` : "";
                        return `${tick}${letter}${tail}${reward}`;
                    }).join("｜");
                    return [
                        { label: "角色板分区（A 到 F）", value: ladder },
                        {
                            label: "标记位置",
                            value: zone === undefined ? "开局还没选 A 或 F" : `${LETTER[zone]} 分区${zone === 5 ? "（最下面）" : zone === 0 ? "（最上面）" : ""}`,
                        },
                    ];
                },
                decisions: {
                    theologianStart: {
                        title: "开局：把标记放到角色板的哪个分区？（A 最上面，F 最下面）",
                        choices() {
                            return [
                                { value: { zone: 0 }, label: "A 分区（最上面）：以后每花 1 本书就是往上走不动，花学者往下走" },
                                { value: { zone: 5 }, label: "F 分区（最下面）：以后每花 1 个学者走不动，花书往上走" },
                            ];
                        },
                        apply(state, seat, decision, value) {
                            const pick = value !== null && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
                            const zone = pick.zone;
                            if (zone !== 0 && zone !== 5) return { state, events: [] };
                            return {
                                state: setZone(state, seat, zone),
                                events: /** @type {GameEvent[]} */ ([{
                                    type: "faction", seat, text: `神学家：标记放在 ${LETTER[zone]} 分区`,
                                }]),
                            };
                        },
                    },
                },
            };
        },
    };
}
