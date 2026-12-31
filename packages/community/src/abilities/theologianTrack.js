// @ts-check
// 原子能力：神学家分区轨道（源自神学家 DIY）。
// 开局 1 学者 1 本书已迁至标准开局资源 record.start；这里仅负责 A~F 分区标记的摆放与行动阶段花费学者/书的边界奖励。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const ZONE = "theologianZone";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const LETTER = ["A", "B", "C", "D", "E", "F"];
    const BOUNDARY = ["1 金币", "3 能量", "1 工具", "任选学科前进 1 级", "1 金币"];

    /**
     * @param {PlayerState} player
     * @returns {number | undefined}
     */
    const zoneOf = (player) => {
        const raw = kit.ext.get(player, ZONE);
        return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 5 ? raw : undefined;
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} zone
     */
    const setZone = (state, seat, zone) => kit.ext.set(state, seat, ZONE, zone);

    return {
        key: "theologianTrack",
        label: "A~F 分区轨道：初始选 A 或 F 放标记，行动阶段每花 1 学者下移 1 格、每花 1 本书上移 1 格，跨边界立刻拿奖",
        from: "神学家（DIY）",
        category: "science",
        params: [],
        brick() {
            return {
                lines: [
                    "开局把 1 个标记（魔力豆）放到角色板的 A 分区或 F 分区（从上到下共 A、B、C、D、E、F 六区）。",
                    "行动阶段里：每花掉 1 个学者标记下移 1 格、每花掉 1 本书上移 1 格（到头不动也不拿奖）。",
                    "每跨过一道分区边界立刻拿奖励：A↔B 1 金币；B↔C 3 能量；C↔D 1 工具；D↔E 任选学科 +1 级；E↔F 1 金币。",
                ],
                setupDone(state, seat) {
                    /** @type {import("@aoi/engine/aoi").Decision} */
                    const decision = { id: `brick-${state.version}-theologian-start`, seat, kind: "faction", key: "theologianStart" };
                    return { ...state, pending: [...state.pending, decision] };
                },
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
                        const scholars = e.delta.scholars ?? 0;
                        if (scholars < 0) moveDown(-scholars);
                        const books = e.delta.books;
                        let spent = 0;
                        if (typeof books === "number" && books < 0) spent = -books;
                        else if (books !== null && typeof books === "object") {
                            for (const n of Object.values(books)) if (typeof n === "number" && n < 0) spent += -n;
                        }
                        if (spent > 0) moveUp(spent);
                    }
                    if (step.actor === seat) {
                        if (step.move.t === "convert" && step.move.conversion === "scholarToTool") moveDown(step.move.times);
                        else if (step.move.t === "convert" && step.move.conversion === "bookToCoin") moveUp(step.move.times);
                        else if (step.move.t === "powerAction" && step.move.id === "rebuildCompetency6") moveDown(1);
                    }
                    if (borders.length === 0) return { state, events: [] };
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
                    let next = setZone(state, seat, zone);
                    const events = /** @type {GameEvent[]} */ ([{
                        type: "faction", seat,
                        text: `分区轨道：标记 ${LETTER[start]} → ${LETTER[zone]}（跨 ${borders.length} 道边界）`,
                    }]);
                    if (coins + power + tools > 0) {
                        const given = kit.give(next, seat, { coins, power, tools }, `brick-${state.version}-theologian-gain`);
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
                        events.push({ type: "faction", seat, text: `分区轨道：学科奖励 ${levels} 次（每次任选一门前进 1 级）` });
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
                                { value: { zone: 0 }, label: "A 分区（最上面）：花学者往下走，花书往上走不动" },
                                { value: { zone: 5 }, label: "F 分区（最下面）：花书往上走，花学者往下走不动" },
                            ];
                        },
                        apply(state, seat, _decision, value) {
                            const pick = value !== null && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
                            const zone = pick.zone;
                            if (zone !== 0 && zone !== 5) return { state, events: [] };
                            return {
                                state: setZone(state, seat, zone),
                                events: /** @type {GameEvent[]} */ ([{
                                    type: "faction", seat, text: `分区轨道：标记放在 ${LETTER[zone]} 分区`,
                                }]),
                            };
                        },
                    },
                },
            };
        },
    };
}
