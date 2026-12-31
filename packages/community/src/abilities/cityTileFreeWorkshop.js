// @ts-check
// 原子能力：每获得一块城市奖励片，当场免费在任意一个空的原生地格放 1 座工坊（源自游侠 DIY）。
// 开局拿 1 块城市奖励片已拆为独立开局积木 startCityTile；两者配合时开局拿片也会正常触发。
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const DECISION = "cityTileFreeWorkshop";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    const spots = (state, seat) => {
        const p = state.players[seat];
        if (Number(p.buildingsLeft.workshop ?? 0) < 1) return [];
        return Object.keys(state.hexes)
            .filter((hex) => {
                const h = state.hexes[hex];
                if (h.terrain !== p.homeTerrain) return false;
                if (kit.engine.occupiedError(state, seat, hex) !== null) return false;
                return kit.engine.canBuildHere(state, p, hex, "workshop");
            })
            .sort();
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {HexId} hex
     */
    const place = (state, seat, hex) => {
        const h = state.hexes[hex];
        /** @type {import("@aoi/engine/aoi").Structure} */
        const structure = { owner: seat, type: "workshop", neutral: false, annex: false, city: null };
        const turn = state.turn !== null && state.turn.seat === seat
            ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
            : state.turn;
        return {
            state: {
                ...state,
                hexes: { ...state.hexes, [hex]: { ...h, structure } },
                players: state.players.map((q) => (q.seat === seat
                    ? { ...q, buildingsLeft: { ...q.buildingsLeft, workshop: q.buildingsLeft.workshop - 1 } }
                    : q)),
                turn,
            },
            events: [/** @type {import("@aoi/engine/aoi").GameEvent} */ ({ type: "built", seat, hex, structure: "workshop" })],
        };
    };

    /**
     * @param {GameState} state
     * @param {Seat} seat
     * @param {boolean} late
     * @param {number} [index]
     * @returns {GameState}
     */
    const queue = (state, seat, late, index = 0) => {
        const suffix = index === 0 ? "" : `-${index}`;
        /** @type {Decision} */
        const decision = {
            id: `brick-${state.version}-${seat}-${DECISION}-${late ? "after" : "now"}${suffix}`,
            seat, kind: "faction", key: DECISION, data: { late },
        };
        return {
            ...state,
            pending: late ? [...state.pending, decision] : [decision, ...state.pending],
        };
    };

    return {
        key: "cityTileFreeWorkshop",
        label: "每获得一块城市奖励片：当场免费在任意一个空的原生地放 1 座工坊（可先放或先结算片资源）",
        from: "游侠（DIY）",
        category: "city",
        params: [],
        brick() {
            return {
                lines: [
                    "每当你获得一块城市奖励片，可以当场免费在游戏版图上任意一个空的原生地格上放 1 座工坊。",
                    "先放工坊还是先结算城市奖励片的资源（如铲子、书），由你当场决定；本次放弃则不再保留。",
                    "放工坊不用在可达范围内、不用改造、不花钱；从规划板上拿，照常算建造（邻居吸能、行动计分、可能组成城市）。",
                ],
                afterMove(state, seat, step) {
                    let taken = 0;
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.type === "tileTaken" && e.kind === "city" && e.seat === seat) taken += 1;
                    }
                    if (taken === 0) return { state, events: [] };
                    const events = [/** @type {import("@aoi/engine/aoi").GameEvent} */ ({
                        type: "faction", seat,
                        text: `拿到 ${taken} 块城市奖励片，可以当场免费放 ${taken} 座工坊（在空的原生地上）`,
                    })];
                    if (spots(state, seat).length === 0) return { state, events };
                    let next = state;
                    for (let i = 0; i < taken; i += 1) next = queue(next, seat, false, i);
                    return { state: next, events };
                },
                decisions: {
                    [DECISION]: {
                        title: "免费在一个空的原生地上放一座工坊（只能现在放）",
                        choices(state, seat, decision) {
                            const late = decision.data !== null && typeof decision.data === "object"
                                && !Array.isArray(decision.data)
                                && (/** @type {Record<string, unknown>} */ (decision.data)).late === true;
                            const hexes = spots(state, seat);
                            /** @type {import("@aoi/engine/aoi").FactionChoice[]} */
                            const list = hexes.map((hex) => ({ value: { hex }, label: `${hex}：放 1 座工坊`, hex }));
                            if (!late) list.push({ value: { later: true }, label: "先结算片的资源，再放工坊" });
                            list.push({ value: { skip: true }, label: "这次不放了" });
                            return list;
                        },
                        apply(state, seat, _decision, value) {
                            if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("要挑一个选项");
                            const pick = /** @type {Record<string, unknown>} */ (value);
                            if (pick.later === true) {
                                return {
                                    state: queue(state, seat, true),
                                    events: [{ type: "faction", seat, text: "先结算城市奖励片的资源，再放免费工坊" }],
                                };
                            }
                            if (pick.skip === true) {
                                return { state, events: [{ type: "faction", seat, text: "这次不放免费工坊" }] };
                            }
                            const hex = String(pick.hex ?? "");
                            if (!spots(state, seat).includes(hex)) throw new Error(`这一格不能放工坊：${hex}`);
                            const placed = place(state, seat, hex);
                            return {
                                state: placed.state,
                                events: [...placed.events, { type: "faction", seat, text: `免费在 ${hex} 放了一座工坊` }],
                            };
                        },
                    },
                },
            };
        },
    };
}
