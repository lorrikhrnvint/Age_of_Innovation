// @ts-check
// 原子能力：每次 pass 时，版图上自己的每座中立建筑同时得 1 分 + 1 次任选学科前进 1 级（源自熊猫人 DIY）。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    /**
     * @param {GameState} state
     * @param {Seat} seat
     */
    const neutralCount = (state, seat) => engine.structuresOf(state, seat)
        .flatMap((hex) => engine.structuresOn(state.hexes[hex]))
        .filter((s) => s.neutral === true && s.owner === seat).length;

    return {
        key: "passPerNeutralGain",
        label: "每次 pass 时，版图上自己的每座中立建筑得 1 分并任选一门学科前进 1 级",
        from: "熊猫人（DIY）",
        category: "pass",
        params: [],
        brick() {
            return {
                lines: ["每次 pass，你在版图上每有 1 座中立建筑，就得 1 分并任选一门学科前进 1 级。"],
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    if (!step.events.some((e) => e.type === "passed" && e.seat === seat)) return { state, events: [] };
                    const n = neutralCount(state, seat);
                    if (n <= 0) return { state, events: [] };
                    const given = kit.give(state, seat, { vp: n }, `brick-${state.version}-panda-pass`);
                    /** @type {import("@aoi/engine/aoi").Decision[]} */
                    const asks = [];
                    for (let i = 0; i < n; i += 1) {
                        asks.push({ id: `pass-${given.state.version}-panda-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
                    }
                    return {
                        state: { ...given.state, pending: [...asks, ...given.state.pending] },
                        events: [
                            ...given.events,
                            /** @type {GameEvent} */
                            ({ type: "faction", seat, text: `pass：版图上 ${n} 座中立建筑 → ${n} 分、${n} 次任选学科前进 1 级` }),
                        ],
                    };
                },
            };
        },
    };
}
