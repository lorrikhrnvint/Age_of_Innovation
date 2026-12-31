// @ts-check
// 能力文件：章鱼人（DIY）。
// 特殊行动（占主行动，一个大轮里轮到自己几个回合就能做几次）：花 1 能量，把自己的一座行会降级成工坊，然后二选一：
//  - 拿 1 把铲子，并且免费建 1 座工坊（工坊不花钱；那 1 把铲子照引擎的免费铲子规则用：改到家园地形，不够的铲子按改造等级付工具）
//  - 把另一座自己的行会免费升成学校（不花钱，照常拿能力板块）
// 降级：行会回规划板、工坊从规划板拿一座；这一步的格子记进 builtHexes（回合结束邻居照常吸能，算建造行动）；
// 降级不整理城市——已经建好的城市不受影响（引擎只在 built / upgraded 等事件后整理，降级不发那种事件）
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").HexId} HexId */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Structure} Structure */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 花多少能量 */
    const POWER = 1;

    /**
     * 自己版图上能降级的行会（自己的、不是中立的、没拆过）
     * @param {GameState} state
     * @param {Seat} seat
     * @returns {HexId[]}
     */
    function guildsOf(state, seat) {
        /** @type {HexId[]} */
        const out = [];
        for (const hex of Object.keys(state.hexes).sort()) {
            const h = state.hexes[hex];
            const s = h.structure;
            if (s === null || s.owner !== seat || s.neutral || s.type !== "guild") continue;
            if (!kit.engine.canSingleUpgradeHex(h)) continue; // 拆过的格子永久不能升级、降级（带外派工坊的单主建筑照常可降）
            out.push(hex);
        }
        return out;
    }

    /** 现在有没有能量可花（走 kit.pay 统一口径，兼容无视资源的电脑）
     * @param {GameState} state
     * @param {Seat} seat */
    const hasPower = (state, seat) => kit.pay(state, seat, { power: POWER }) !== null;

    return {
        key: "octopus",
        label: "特殊行动（占主行动，一大轮里可多次）：花 1 能量，把自己的一座行会降成工坊，然后拿 1 铲并免费建 1 座工坊，或者把另一座行会免费升成学校；降级算建造、不影响已建城市",
        from: "章鱼人（DIY）",
        category: "action",
        params: [],
        brick() {
            return {
                lines: [
                    `特殊行动（占主行动，一个大轮里轮到自己几个回合就能做几次）：花 ${POWER} 能量，把自己的一座行会降级成工坊`,
                    "降级以后二选一：拿 1 把铲子并免费建 1 座工坊（工坊不花钱，那 1 把铲子按免费铲子规则改到家园地形）；或者把另一座自己的行会免费升成学校（不花钱，照常拿能力板块）",
                    "降级算建造行动：这一格这一回合建过（回合结束邻居照常吸能）；行会回规划板、工坊从规划板拿",
                    "降级不整理城市：已经建好的城市照旧，格子不会掉出城市",
                    "拆过的格子（一格两座）不能降级",
                ],
                status(player) {
                    return [{
                        label: "章鱼人特殊行动",
                        value: (player.power[2] ?? 0) >= POWER ? `能量够（花 ${POWER}）` : "没有碗 III 的能量，做不了",
                    }];
                },
                actions: {
                    octopusDowngrade: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (!hasPower(state, seat)) return null;
                            const guilds = guildsOf(state, seat);
                            if (guilds.length === 0) return null;
                            /** @type {import("@aoi/engine/aoi").FactionActionOption[]} */
                            const options = [];
                            const workshopLeft = p.buildingsLeft.workshop ?? 0;
                            const schoolLeft = p.buildingsLeft.school ?? 0;
                            for (const down of guilds) {
                                // 降级要拿 1 座工坊出来，免费的工坊还要再拿 1 座：规划板上得剩 2 座才列这条
                                if (workshopLeft >= 2) {
                                    options.push({
                                        args: { down, up: null },
                                        label: `${down}：行会降为工坊，然后 1 铲 + 免费建 1 座工坊`,
                                        hex: down,
                                    });
                                }
                                // 降级这一步本身就要从规划板拿 1 座工坊出来：规划板上一座都没有时这条也列不出来
                                if (schoolLeft < 1 || workshopLeft < 1) continue;
                                for (const up of guilds) {
                                    if (up === down) continue;
                                    if (!kit.engine.modified("canUpgrade", p, true, { state, player: p, hex: up, from: "guild", to: "school" })) continue;
                                    options.push({
                                        args: { down, up },
                                        label: `${down}：行会降为工坊；${up}：行会免费升成学校`,
                                        hex: down,
                                    });
                                }
                            }
                            if (options.length === 0) return null;
                            return { label: "行会降级换建造 / 升级", main: true, options };
                        },
                        apply(state, seat, args) {
                            const asked = /** @type {{ down?: string, up?: string | null }} */ (args || {});
                            const down = typeof asked.down === "string" ? asked.down : "";
                            const up = typeof asked.up === "string" ? asked.up : null;
                            const p = state.players[seat];
                            if (!hasPower(state, seat)) return { state, events: [] };
                            const guilds = guildsOf(state, seat);
                            if (!guilds.includes(down)) return { state, events: [] };
                            if (up !== null && (up === down || !guilds.includes(up))) return { state, events: [] };
                            if (up !== null && !kit.engine.modified("canUpgrade", p, true, { state, player: p, hex: up, from: "guild", to: "school" })) {
                                return { state, events: [] };
                            }
                            if (up !== null && (p.buildingsLeft.school ?? 0) < 1) return { state, events: [] };
                            // 降级要从规划板拿 1 座工坊；选免费工坊那条路一共要 2 座
                            if ((p.buildingsLeft.workshop ?? 0) < (up === null ? 2 : 1)) return { state, events: [] };
                            const paid = kit.pay(state, seat, { power: POWER });
                            if (paid === null) return { state, events: [] };
                            /** @type {GameState} */
                            let next = paid.state;
                            /** @type {GameEvent[]} */
                            const events = [...paid.events];

                            // 行会 → 工坊：建筑换掉、行会回规划板、工坊从规划板拿、这一格算这一回合建过
                            const h = next.hexes[down];
                            const guild = /** @type {Structure} */ (h.structure);
                            const buildingsLeft = { ...next.players[seat].buildingsLeft };
                            buildingsLeft.guild += 1;
                            buildingsLeft.workshop -= 1;
                            next = {
                                ...next,
                                hexes: { ...next.hexes, [down]: { ...h, structure: { ...guild, type: "workshop" } } },
                                players: next.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft } : q)),
                                turn: next.turn === null
                                    ? null
                                    : { ...next.turn, builtHexes: [...next.turn.builtHexes, down] },
                            };
                            // 不发 built 事件：降级不整理城市（已经建好的城市不受影响）
                            events.push({ type: "downgraded", seat, hex: down, from: "guild", to: "workshop" });
                            events.push({ type: "faction", seat, text: `${down} 的行会降级为工坊` });

                            if (up === null) {
                                // 1 把铲子 + 免费建 1 座工坊（工坊不花钱；铲子按免费铲子规则用）
                                /** @type {GameState["pending"]} */
                                const spades = [{
                                    id: `brick-${state.version}-octopusSpades`, seat,
                                    kind: "spades", spades: 1, canBuild: true, freeWorkshop: true,
                                }];
                                next = { ...next, pending: [...spades, ...next.pending] };
                                return { state: next, events };
                            }

                            // 另一座行会免费升学校：行会回规划板、学校从规划板拿
                            const uh = next.hexes[up];
                            const other = /** @type {Structure} */ (uh.structure);
                            const after = { ...next.players[seat].buildingsLeft };
                            after.guild += 1;
                            after.school -= 1;
                            next = {
                                ...next,
                                hexes: { ...next.hexes, [up]: { ...uh, structure: { ...other, type: "school" } } },
                                players: next.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft: after } : q)),
                                // 另一座行会升学校也是建造行动，记进 builtHexes 让周围邻居回合结束照常吸能
                                turn: next.turn === null
                                    ? null
                                    : { ...next.turn, builtHexes: [...next.turn.builtHexes, up] },
                            };
                            // 升级是正经升级：发 upgraded 事件（组城照常整理），升成学校照常选能力板块
                            events.push({ type: "upgraded", seat, hex: up, from: "guild", to: "school" });
                            events.push({ type: "faction", seat, text: `${up} 的行会免费升成学校` });
                            const options = kit.engine.competencyOptions(next, seat);
                            if (options.length > 0) {
                                /** @type {GameState["pending"]} */
                                const competency = [{ id: `brick-${state.version}-octopusCompetency`, seat, kind: "competency", options }];
                                next = { ...next, pending: [...competency, ...next.pending] };
                            }
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}

