// @ts-check
// 能力文件：女巫（DIY）。
//  - 升级建筑时，可以（也可以不发动）把换下来的那座建筑放到自己的角色板上，而不是回规划板的建槽位。
//    放在角色板上的建筑不能再建出去，但它占的那一格规划板照旧算空着的（收入和以前一样）。
//  - 快速行动（不占主行动）：角色板上的建筑攒到 4 座时，立刻把这 4 座放回规划板对应的槽位，
//    并按这 4 座建筑的能量等级之和拿 1 个奖励（可以选低一档的）：
//      4 -> 1 本书；5 -> 某 1 门学科 +3 级（同一门）；6 -> 空降 1 座工坊到任意 1 格原生地形；7 以上 -> 1 张城市奖励片
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */
/** @typedef {import("@aoi/engine/aoi").BuildingType} BuildingType */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/** 记在玩家身上：角色板上暂存的建筑计数 { stashed: Partial<Record<BuildingType, number>> } */
const EXT_KEY = "witchBoard";
/** 专属决策的 key：要不要放到角色板上 */
const CHOOSE = "witchBoardChoose";
/** 专属决策的 key：4 座换 1 个奖励 */
const REWARD = "witchBoardReward";
/** 角色板上最多放几座（放满就立刻结算） */
const FULL = 4;

/** 建筑的中文名 */
/** @type {Record<string, string>} */
const NAME = {
    workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿", shipyard: "船厂",
};
/** 升级时会被换下来的几种（中立塔、丰碑不会）；角色板上放的只能是这几种 */
const FROM = ["workshop", "guild", "school"];

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 每种建筑的能量等级（引擎里印在建筑上的那个数） */
    /** @type {Record<string, number>} */
    const LEVEL = { workshop: 1, guild: 2, school: 2, university: 3, palace: 3, shipyard: 3 };

    /**
     * 角色板上按建筑种类的计数（新存档读 ext.witchBoard.stashed，兼容旧存档 player.stashed）
     * @param {PlayerState} player
     * @returns {Partial<Record<BuildingType, number>>}
     */
    function stashRecordOf(player) {
        const stored = kit.ext.get(player, EXT_KEY);
        if (stored !== null && typeof stored === "object" && !Array.isArray(stored)) {
            const raw = /** @type {Record<string, unknown>} */ (stored).stashed;
            if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
                /** @type {Partial<Record<BuildingType, number>>} */
                const out = {};
                for (const one of FROM) {
                    const key = /** @type {BuildingType} */ (one);
                    const n = Number(/** @type {Record<string, unknown>} */ (raw)[one] ?? 0);
                    if (Number.isInteger(n) && n > 0) out[key] = n;
                }
                return out;
            }
        }
        return player.stashed ? { ...player.stashed } : {};
    }

    /**
     * 角色板上放着哪几座（按种类重复，顺序无所谓）
     * @param {PlayerState} player
     * @returns {string[]}
     */
    function stashOf(player) {
        /** @type {string[]} */
        const out = [];
        const raw = stashRecordOf(player);
        for (const one of FROM) {
            const n = raw[/** @type {BuildingType} */ (one)] ?? 0;
            for (let i = 0; i < n; i += 1) out.push(one);
        }
        return out;
    }

    /**
     * 把角色板上的建筑改成这几座（写入 ext.witchBoard，同时清掉旧存档遗留的 player.stashed）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {string[]} stash
     * @returns {GameState}
     */
    function setStash(state, seat, stash) {
        /** @type {Partial<Record<BuildingType, number>>} */
        const stashed = {};
        for (const one of stash) {
            const key = /** @type {BuildingType} */ (one);
            stashed[key] = (stashed[key] ?? 0) + 1;
        }
        const cleared = {
            ...state,
            players: state.players.map((q) => {
                if (q.seat !== seat || q.stashed === undefined) return q;
                const { stashed: _legacy, ...rest } = q;
                return rest;
            }),
        };
        return kit.ext.set(cleared, seat, EXT_KEY, { stashed });
    }

    /**
     * 规划板上少 / 多几座
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Record<string, number>} delta
     * @returns {GameState}
     */
    function moveLeft(state, seat, delta) {
        const left = { ...state.players[seat].buildingsLeft };
        for (const [one, n] of Object.entries(delta)) {
            const key = /** @type {BuildingType} */ (one);
            left[key] += n;
        }
        return {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft: left } : q)),
        };
    }

    /**
     * 这一档能选哪几个奖励（能量等级之和够得着的档位；可以选低一档）
     * @param {number} sum
     * @returns {{ tier: string, label: string }[]}
     */
    function tiersOf(sum) {
        /** @type {{ tier: string, label: string }[]} */
        const out = [];
        if (sum >= 4) out.push({ tier: "book", label: "4 点：1 本任选颜色的书" });
        if (sum >= 5) out.push({ tier: "discipline", label: "5 点：某 1 门学科 +3 级（同一门）" });
        if (sum >= 6) out.push({ tier: "workshop", label: "6 点：空降 1 座工坊到任意 1 格原生地形" });
        if (sum >= 7) out.push({ tier: "cityTile", label: "7 点以上：1 张城市奖励片" });
        return out;
    }

    /**
     * 决策里带着的那个 from（换下来的是哪种建筑）
     * @param {unknown} data
     * @returns {string | undefined}
     */
    function fromOf(data) {
        if (data === null || typeof data !== "object" || Array.isArray(data)) return undefined;
        const from = /** @type {Record<string, unknown>} */ (data).from;
        return typeof from === "string" ? from : undefined;
    }

    return {
        key: "witchBoard",
        label: "升级时可把换下来的建筑放到角色板上（可不发动）；角色板上攒够 4 座就全部放回规划板，按这 4 座能量等级之和拿 1 个奖励",
        from: "女巫（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "升级建筑时，可以把换下来的那座放到自己的角色板上，不回规划板的建槽位（每次都可以选择不发动）",
                    "放在角色板上的建筑不能再建出去；它占的那格规划板照旧算空着的，收入和以前一样",
                    "角色板上的建筑攒到 4 座时，立刻把这 4 座放回规划板对应的槽位，并按这 4 座的能量等级之和拿 1 个奖励（可以选低一档）",
                    "4 点：1 本书；5 点：某 1 门学科 +3 级（同一门）；6 点：空降 1 座工坊到任意 1 格原生地形；7 点以上：1 张城市奖励片",
                ],
                modify: {
                    extraBuildings(base, { player, type }) {
                        // 旧存档若尚在 player.stashed 里，invariants.ts 已计入一次，避免重复累加
                        if (player.stashed !== undefined && kit.ext.get(player, EXT_KEY) === undefined) return base;
                        return base + (stashRecordOf(player)[type] ?? 0);
                    },
                },
                // 升级：先问要不要把换下来的建筑放到角色板上
                afterMove(state, seat, step) {
                    if (step.actor !== seat) return { state, events: [] };
                    /** @type {GameState["pending"]} */
                    const asks = [];
                    /** @type {GameEvent[]} */
                    const events = [];
                    let i = 0;
                    for (const e of step.events) {
                        if (e.type !== "upgraded" || e.seat !== seat) continue;
                        if (!FROM.includes(e.from)) continue;
                        asks.push({
                            id: `brick-${state.version}-witch-${i}`, seat, kind: "faction", key: CHOOSE,
                            data: { from: e.from, to: e.to, hex: e.hex },
                        });
                        events.push({
                            type: "faction", seat,
                            text: `升级换下来的${NAME[e.from] ?? e.from}：可以放到角色板上（${stashOf(state.players[seat]).length}/${FULL}）`,
                        });
                        i += 1;
                    }
                    if (asks.length === 0) return { state, events: [] };
                    return { state: { ...state, pending: [...asks, ...state.pending] }, events };
                },
                status(player) {
                    const stash = stashOf(player);
                    return [{
                        label: "角色板上的建筑",
                        value: stash.length === 0
                            ? "还没有"
                            : `${stash.map((one) => NAME[one] ?? one).join("、")}（${stash.length}/${FULL}）`,
                    }];
                },
                decisions: {
                    [CHOOSE]: {
                        title: "把换下来的建筑放到角色板上？",
                        choices(state, seat, decision) {
                            const from = fromOf(decision.data);
                            const name = from === undefined ? "建筑" : (NAME[from] ?? from);
                            const now = stashOf(state.players[seat]).length;
                            const canStash = from !== undefined && FROM.includes(from)
                                && state.players[seat].buildingsLeft[/** @type {BuildingType} */ (from)] >= 1;
                            return [
                                ...(canStash ? [{ value: { stash: true }, label: `放到角色板上（${now}/${FULL}），${name}那格规划板保持空着` }] : []),
                                { value: { stash: false }, label: "不发动技能：照常回规划板" },
                            ];
                        },
                        apply(state, seat, decision, value) {
                            const asked = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
                            if (asked.stash !== true) {
                                return { state, events: [{ type: "faction", seat, text: "不发动技能：换下来的建筑照常回规划板" }] };
                            }
                            const from = fromOf(decision.data);
                            if (from === undefined || !FROM.includes(from)) return { state, events: [] };
                            const key = /** @type {BuildingType} */ (from);
                            if (state.players[seat].buildingsLeft[key] < 1) return { state, events: [] };
                            // 先把这座从规划板上拿走（它到了角色板，不再算规划板剩下的）
                            /** @type {GameState} */
                            let next = moveLeft(state, seat, { [from]: -1 });
                            const stash = [...stashOf(state.players[seat]), from];
                            if (stash.length < FULL) {
                                next = setStash(next, seat, stash);
                                return {
                                    state: next,
                                    events: [{ type: "faction", seat, text: `把${NAME[from] ?? from}放到角色板上（${stash.length}/${FULL}）` }],
                                };
                            }
                            // 攒够 4 座：立刻全部放回规划板，并按能量等级之和问奖励
                            /** @type {Record<string, number>} */
                            const back = {};
                            let sum = 0;
                            for (const one of stash) {
                                back[one] = (back[one] ?? 0) + 1;
                                sum += LEVEL[one] ?? 0;
                            }
                            next = moveLeft(next, seat, back);
                            next = setStash(next, seat, []);
                            next = {
                                ...next,
                                pending: [
                                    { id: `brick-${state.version}-witchReward`, seat, kind: "faction", key: REWARD, data: { sum } },
                                    ...next.pending,
                                ],
                            };
                            return {
                                state: next,
                                events: [{
                                    type: "faction", seat,
                                    text: `角色板攒满 ${FULL} 座（能量 ${sum}）：全部放回规划板，选 1 个奖励`,
                                }],
                            };
                        },
                    },
                    [REWARD]: {
                        title: "角色板上的 4 座建筑换 1 个奖励",
                        choices(state, seat, decision) {
                            const data = decision.data;
                            const sum = data !== null && typeof data === "object" && !Array.isArray(data) && typeof data.sum === "number"
                                ? data.sum
                                : 0;
                            /** @type {{ value: import("@aoi/engine/aoi").Json, label: string }[]} */
                            const out = [];
                            for (const one of tiersOf(sum)) {
                                if (one.tier === "discipline") {
                                    for (const d of kit.engine.DISCIPLINES) {
                                        out.push({
                                            value: { tier: "discipline", discipline: d },
                                            label: `${one.label.replace("某 1 门学科", kit.science.label[d])}（现在 ${state.players[seat].science[d]} 级）`,
                                        });
                                    }
                                    continue;
                                }
                                if (one.tier === "workshop") {
                                    const p = state.players[seat];
                                    const hasSpot = p.buildingsLeft.workshop > 0 && Object.keys(state.hexes).some((hex) =>
                                        state.hexes[hex].terrain === p.homeTerrain
                                        && kit.engine.occupiedError(state, seat, hex) === null
                                        && kit.engine.canBuildHere(state, p, hex, "workshop"));
                                    if (!hasSpot) continue;
                                }
                                if (one.tier === "cityTile"
                                    && kit.engine.ALL_CITY_TILE_IDS.every((t) => (state.board.cityTilesLeft[t] ?? 0) <= 0)) continue;
                                out.push({ value: { tier: one.tier }, label: one.label });
                            }
                            return out;
                        },
                        apply(state, seat, decision, value) {
                            const pick = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
                            const id = `${decision.id}-pick`;
                            if (pick.tier === "book") {
                                return kit.give(state, seat, { books: 1 }, `${id}-book`);
                            }
                            if (pick.tier === "discipline" && typeof pick.discipline === "string") {
                                // 一次推进 3 级：跨 7 级时只排 1 次 scienceKey 决策，不会连弹 3 次
                                const step = kit.engine.advanceScience(state, seat, /** @type {Discipline} */ (pick.discipline), 3);
                                return { state: step.state, events: step.events };
                            }
                            if (pick.tier === "workshop") {
                                return {
                                    state: {
                                        ...state,
                                        pending: [
                                            { id: `${id}-place`, seat, kind: "placeBuilding", structure: "workshop" },
                                            ...state.pending,
                                        ],
                                    },
                                    events: [{ type: "faction", seat, text: "空降 1 座工坊：选一格自己的原生地形" }],
                                };
                            }
                            if (pick.tier === "cityTile") {
                                const options = kit.engine.ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
                                if (options.length === 0) return { state, events: [] };
                                return {
                                    state: {
                                        ...state,
                                        pending: [{ id: `${id}-tile`, seat, kind: "cityTile", cityId: -1, options }, ...state.pending],
                                    },
                                    events: [{ type: "faction", seat, text: "拿 1 张城市奖励片" }],
                                };
                            }
                            return { state, events: [] };
                        },
                    },
                },
            };
        },
    };
}
