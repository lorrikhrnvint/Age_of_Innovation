// @ts-check
// 能力文件：人鱼族（DIY）。
//  - 开局：1 级航海科技（航行轨前进 1 格，照常拿那一格的奖励）。2 法律学学科写在派系记录里
//  - 技能：原先"组成城市拿 1 片城市奖励片"的规则对人鱼族无效（cityTileOnCity 改成不给）；
//    改成看自己在版图上的建筑能量之和：每满 7 点（7、14、21……）拿 1 片城市奖励片，与占几格、几座城无关
//  - 建出宫殿板块 8 的宫殿以后：门槛从 7 变成 6（6、12、18……），已经该拿的片数补足
//    （比较"手上已有的城市奖励片数"和"建筑能量之和 ÷ 门槛"，差几片就补几片）
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 建筑能量之和、按哪个门槛算，记在玩家身上 */
const KEY = "merfolk";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const engine = kit.engine;
    /** 平常每满几点建筑能量拿 1 片城市奖励片 */
    const THRESHOLD = 7;
    /** 建出宫殿板块 8 的宫殿以后 */
    const PALACE_THRESHOLD = 6;

    /**
     * seat 在版图上的建筑能量之和（拆过的格子两座都算，附楼 +1，白色中立建筑也算自己的）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {number}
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

    /**
     * 现在按几算：建出宫殿板块 8 的宫殿以后是 6，平常是 7（支持女帝第二块宫殿板块）
     * @param {PlayerState} player
     * @returns {number}
     */
    const thresholdOf = (player) => (engine.palaceTilesOf(player).includes(8) ? PALACE_THRESHOLD : THRESHOLD);

    /**
     * 记在玩家身上的那一份（没有就是 undefined）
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

    /**
     * 场上还能拿的城市奖励片
     * @param {GameState} state
     * @returns {import("@aoi/engine/aoi").CityTileId[]}
     */
    const tileOptions = (state) => engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
    /**
     * 场上城市奖励片总余量（避免一次排出的决策数超过剩余总张数导致卡死）
     * @param {GameState} state
     * @returns {number}
     */
    const totalTilesLeft = (state) => engine.ALL_CITY_TILE_IDS.reduce((n, t) => n + Math.max(0, state.board.cityTilesLeft[t] ?? 0), 0);

    /**
     * 已经该拿几片（建筑能量之和 ÷ 门槛，往下取整）
     * @param {number} sum
     * @param {number} threshold
     */
    const targetOf = (sum, threshold) => Math.floor(sum / threshold);

    return {
        key: "merfolk",
        label: "开局多加 1 级航海科技；不按城市拿城市奖励片，改成版图上建筑能量每满 7 点拿 1 片（建出宫殿板块 8 的宫殿后改成每 6 点，缺少的补足）",
        from: "人鱼族（DIY）",
        category: "opening",
        legacy: true,
        params: [],
        brick() {
            return {
                lines: [
                    "开局：1 级航海科技（航行轨前进 1 格，照常拿那一格的奖励）。2 法律学写在派系记录里，不用另外写。",
                    "原先“组成城市拿 1 片城市奖励片”对人鱼族无效：组成城市不再给城市奖励片。",
                    "改成看自己在版图上的建筑能量之和：每满 7 点（7、14、21、28、35、42、49……）拿 1 片城市奖励片，和占几格、几座城市无关。",
                    "建出宫殿板块 8 的宫殿以后改成每满 6 点（6、12、18、24、30、36、42……）拿 1 片；这时按 6 点重算，已经该拿而没拿的补足。",
                ],
                // 开局：航行轨前进 1 格（照常拿奖励，奖励里有任选颜色的书就排一个选颜色的决策）
                setupDone(state, seat) {
                    const stepped = engine.advanceTrackFree(state, seat, "sailing", 1, `brick-${state.version}-merfolk-sailing`);
                    return stepped.state;
                },
                // 组成城市不给城市奖励片
                modify: {
                    cityTileOnCity() {
                        return false;
                    },
                },
                // 自己动过以后看一眼建筑能量之和：该拿几片、手上（和队列里）已经几片，差的补成决策
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    const p = state.players[seat];
                    const sum = sumPower(state, seat);
                    const threshold = thresholdOf(p);
                    const next = kit.ext.set(state, seat, KEY, { sum, threshold });
                    // 已经拿了多少片：手上的 + 队列里还没选的；受限于场上剩余总片数避免软锁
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
                        events.push({ type: "faction", seat, text: `人鱼族：版图上建筑能量 ${sum}，场上没有城市奖励片可拿了` });
                        return { state: next, events };
                    }
                    /** @type {Decision[]} */
                    const decisions = [];
                    for (let i = 0; i < need; i += 1) {
                        decisions.push({ id: `brick-${state.version}-${seat}-merfolk-${i}`, seat, kind: "cityTile", cityId: -1, options });
                    }
                    events.push({
                        type: "faction", seat,
                        text: `人鱼族：版图上建筑能量 ${sum}，每 ${threshold} 点 1 片城市奖励片，可以拿 ${need} 片`,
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
