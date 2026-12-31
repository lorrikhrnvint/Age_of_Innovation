// @ts-check
// 原子能力：不按组成城市拿城市奖励片，改成版图上自己建筑能量之和每满 7 点拿 1 片（宫殿板块 8 建成后每 6 点并补足；源自人鱼族 DIY）。
// 开局航行轨前进 1 级已拆为独立开局积木 startTrack。
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

const KEY = "merfolk";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    const THRESHOLD = 7;
    const PALACE_THRESHOLD = 6;

    /**
     * @param {GameState} state
     * @param {Seat} seat
     */
    const sumPower = (state, seat) => {
        let sum = 0;
        for (const hex of Object.keys(state.hexes)) {
            for (const s of engine.structuresOn(state.hexes[hex])) {
                if (s.owner === seat) sum += engine.structurePower(s, state);
            }
        }
        return sum;
    };

    /** @param {PlayerState} player */
    const thresholdOf = (player) => (engine.palaceTilesOf(player).includes(8) ? PALACE_THRESHOLD : THRESHOLD);

    /**
     * @param {PlayerState} player
     * @returns {{ sum: number; threshold: number } | undefined}
     */
    const recordOf = (player) => {
        const raw = kit.ext.get(player, KEY);
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
        const rec = /** @type {Record<string, unknown>} */ (raw);
        if (typeof rec.sum !== "number" || typeof rec.threshold !== "number") return undefined;
        return { sum: rec.sum, threshold: rec.threshold };
    };

    /** @param {GameState} state */
    const tileOptions = (state) => engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
    /** @param {GameState} state */
    const totalTilesLeft = (state) => engine.ALL_CITY_TILE_IDS.reduce((n, t) => n + Math.max(0, state.board.cityTilesLeft[t] ?? 0), 0);
    /**
     * @param {number} sum
     * @param {number} threshold
     */
    const targetOf = (sum, threshold) => Math.floor(sum / threshold);

    return {
        key: "merfolkCity",
        label: "不按城市拿城市奖励片，改为版图上建筑能量之和每满 7 点拿 1 片（宫殿板块 8 建成后每 6 点并补足）",
        from: "人鱼族（DIY）",
        category: "city",
        params: [],
        brick() {
            return {
                lines: [
                    "原先“组成城市拿 1 片城市奖励片”对你无效：组成城市不再给城市奖励片。",
                    "改成看自己在版图上的建筑能量之和：每满 7 点（7、14、21……）拿 1 片城市奖励片，与占几格、几座城市无关。",
                    "建出宫殿板块 8 的宫殿后改成每满 6 点（6、12、18……）拿 1 片，并补足之前按 6 点应拿的片数。",
                ],
                modify: {
                    cityTileOnCity() {
                        return false;
                    },
                },
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    const p = state.players[seat];
                    const sum = sumPower(state, seat);
                    const threshold = thresholdOf(p);
                    const next = kit.ext.set(state, seat, KEY, { sum, threshold });
                    const waiting = next.pending.filter((d) => d.kind === "cityTile" && d.seat === seat && d.cityId === -1).length;
                    const have = p.cityTiles.length + waiting;
                    const want = targetOf(sum, threshold) - have;
                    if (want <= 0) return { state: next, events: [] };
                    const options = tileOptions(next);
                    const totalLeft = Math.max(0, totalTilesLeft(next) - waiting);
                    const need = Math.min(want, totalLeft);
                    /** @type {GameEvent[]} */
                    const events = [];
                    if (options.length === 0 || need <= 0) {
                        events.push({ type: "faction", seat, text: `版图上建筑能量 ${sum}，场上没有城市奖励片可拿了` });
                        return { state: next, events };
                    }
                    /** @type {Decision[]} */
                    const decisions = [];
                    for (let i = 0; i < need; i += 1) {
                        decisions.push({ id: `brick-${state.version}-${seat}-merfolk-${i}`, seat, kind: "cityTile", cityId: -1, options });
                    }
                    events.push({
                        type: "faction", seat,
                        text: `版图上建筑能量 ${sum}，每 ${threshold} 点 1 片城市奖励片，可以拿 ${need} 片`,
                    });
                    return { state: { ...next, pending: [...decisions, ...next.pending] }, events };
                },
                status(player) {
                    const rec = recordOf(player);
                    if (rec === undefined) return [{ label: "版图上建筑能量之和", value: "开局还没算过" }];
                    const target = targetOf(rec.sum, rec.threshold);
                    const have = player.cityTiles.length;
                    return [
                        { label: "版图上建筑能量之和", value: `${rec.sum}（每 ${rec.threshold} 点 1 片城市奖励片）` },
                        {
                            label: "城市奖励片（按能量算）",
                            value: `应得 ${target} 片，已拿 ${have} 片${target > have ? `，还差 ${target - have} 片` : ""}`,
                        },
                    ];
                },
            };
        },
    };
}
