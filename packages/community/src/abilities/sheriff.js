// @ts-check
// 能力文件：治安官（DIY）。
//  - 开局把 6 颗魔力豆放在个人面板上除家园地形外的 6 种地形上（只是标记，不是资源、不算分）
//  - 每建出 1 座宫殿 / 学校 / 大学（升级成的也算，开局摆放不算），可以移除 1 颗豆，拿那颗豆所在地形的东西：
//    红（荒地）1 工具 1 本书；黄（沙漠）1 把铲子并接着做一次改造与建造；棕（平原）以后升改造轨少花 4 金币；
//    黑（沼泽）2 能量 1 学者；蓝（湖泊）航行轨升 1 级（照常拿那格的奖励）；绿（森林）1 能量 + 四门学科各 1 级；
//    灰（山脉）以后每个收入阶段多 2 金币，有行会时再多 1 金币
//  - 红、黄、黑、蓝、绿是拿了就没有的（一次性的）；棕、灰留下持续效果
//  - 豆不移除就没有效果，用光了就没有了；移除是当场问的，可以选"这次不移除"
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Terrain} Terrain */
/** @typedef {import("@aoi/engine/aoi").Applied} Applied */

/** 还剩几颗豆记在玩家身上的这个 key */
const BEANS = "sheriffBeans";
/** 三种持续效果（棕、灰）记在这里 */
const FLAGS = "sheriffFlags";
/** 专属决策的 key */
const BEAN = "sheriffBean";

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 七种地形在界面上是什么颜色 */
    /** @type {Record<Terrain, string>} */
    const COLOR = {
        desert: "黄", plains: "棕", swamp: "黑", lake: "蓝", forest: "绿", mountain: "灰", wasteland: "红",
    };
    /** @type {Record<Terrain, string>} */
    const NAME = {
        desert: "沙漠", plains: "平原", swamp: "沼泽", lake: "湖泊", forest: "森林", mountain: "山脉", wasteland: "荒地",
    };
    /** @type {Record<Terrain, string>} */
    const EFFECT = {
        desert: "立刻拿 1 把铲子，并接着做一次改造与建造",
        plains: "以后每次升改造轨少花 4 金币",
        swamp: "立刻拿 2 能量、1 学者",
        lake: "立刻把航行轨升 1 级（照常拿那一格的奖励）",
        forest: "立刻拿 1 能量，四门学科各前进 1 级",
        mountain: "以后每个收入阶段多拿 2 金币，有行会时再多拿 1 金币",
        wasteland: "立刻拿 1 工具、1 本任选颜色的书；以后买第 2 块创新板块不用多付那 1 本书",
    };

    /** 建出这几种建筑就触发（学院＝引擎里的学校，大学、宫殿照字面） */
    const BIG = ["palace", "school", "university"];
    /** @type {Record<string, string>} */
    const BIG_NAME = { palace: "宫殿", school: "学校", university: "大学" };

    /**
     * 这个玩家还剩几颗豆
     * @param {PlayerState} player
     * @returns {Record<string, number>}
     */
    function beansOf(player) {
        const raw = kit.ext.get(player, BEANS);
        /** @type {Record<string, number>} */
        const out = {};
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
        for (const [where, count] of Object.entries(raw)) {
            if (typeof count === "number" && count > 0) out[where] = count;
        }
        return out;
    }

    /**
     * 已经生效的持续效果
     * @param {PlayerState} player
     * @returns {Record<string, boolean>}
     */
    function flagsOf(player) {
        const raw = kit.ext.get(player, FLAGS);
        /** @type {Record<string, boolean>} */
        const out = {};
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
        for (const [where, on] of Object.entries(raw)) if (on === true) out[where] = true;
        return out;
    }

    /**
     * 记上某个地形的持续效果
     * @param {GameState} state
     * @param {Seat} seat
     * @param {Terrain} where
     */
    function setFlag(state, seat, where) {
        return kit.ext.set(state, seat, FLAGS, { ...flagsOf(state.players[seat]), [where]: true });
    }

    /**
     * 自己版图上有几座行会（只数自己颜色的：白色（中立）行会不算；拆过的格子两座都按拥有者算）
     * @param {GameState} state
     * @param {Seat} seat
     */
    function guildsOf(state, seat) {
        let count = 0;
        for (const hex of Object.values(state.hexes)) {
            for (const structure of kit.engine.structuresOn(hex)) {
                if (structure.owner === seat && structure.neutral !== true && structure.type === "guild") count += 1;
            }
        }
        return count;
    }

    /**
     * 这一步建出了几座宫殿 / 学校 / 大学（升级看升成的那座）
     * @param {GameEvent[]} events
     * @param {Seat} seat
     * @returns {string[]}
     */
    function bigBuilds(events, seat) {
        /** @type {string[]} */
        const out = [];
        for (const e of events) {
            if (e.type !== "built" && e.type !== "upgraded") continue;
            if (e.seat !== seat) continue;
            if (e.type === "built" && BIG.includes(e.structure)) out.push(e.structure);
            else if (e.type === "upgraded" && BIG.includes(e.to)) out.push(e.to);
        }
        return out;
    }

    return {
        key: "sheriff",
        label: "开局在除家园地形外的 6 种地形上各放 1 颗魔力豆（只是标记）；建出宫殿 / 学校 / 大学时可移除 1 颗，拿那颗豆所在地形的东西",
        from: "治安官（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: [
                    "开局把 6 颗魔力豆分别放在个人面板上除家园地形外的 6 种地形上。豆只是标记：不是资源，也不算分",
                    "每建出 1 座宫殿、学校或大学（升级成的也算，开局摆放不算），可以移除 1 颗豆，拿那颗豆所在地形的东西",
                    "红（荒地）1 工具 1 本书，并且以后买第 2 块创新板块不用多付那 1 本书；黄（沙漠）1 把铲子并接着做一次改造与建造；棕（平原）以后升改造轨少花 4 金币；黑（沼泽）2 能量 1 学者；蓝（湖泊）航行轨升 1 级；绿（森林）1 能量 + 四门学科各 1 级；灰（山脉）每段收入多 2 金币，版图上有自己颜色的行会再多 1 金币（白色行会不算）",
                    "白色（中立）的宫殿、学校、大学也算；船厂和丰碑不算",
                    "豆不移除就没有效果，一次建成问一次，也可以选“这次不移除”；豆用光了就没有了",
                ],
                // 开局摆放结束：家园地形不放豆，另外 6 种地形各 1 颗
                setupDone(state, seat) {
                    /** @type {Record<string, number>} */
                    const beans = {};
                    const home = state.players[seat].homeTerrain;
                    for (const where of kit.engine.TERRAIN_WHEEL) if (where !== home) beans[where] = 1;
                    return kit.ext.set(state, seat, BEANS, beans);
                },
                // 棕（平原）：升改造轨少花 4 金币（最多少到 0）
                modify: {
                    trackCost: (base, ctx) => {
                        if (ctx.track !== "terraforming") return base;
                        if (flagsOf(ctx.player).plains !== true) return base;
                        return { ...base, coins: Math.max(0, (base.coins ?? 0) - 4) };
                    },
                    // 红（荒地）：买第 2 块创新板块时不用多付那 1 本任选颜色的书（别的规划板要多付）
                    innovationCost: (base, ctx) => {
                        if (flagsOf(ctx.player).wasteland !== true) return base;
                        if (ctx.player.innovations.length !== 1) return base; // 只有第 2 块才少付
                        // 这一次多付的任选颜色书 = 引擎算好的总数 − 这一格自己印的
                        const own = ctx.space.books.gray ?? 0;
                        const extra = (base.books.gray ?? 0) - own;
                        if (extra < 1) return base;
                        const gray = (base.books.gray ?? 0) - 1;
                        const books = { ...base.books };
                        if (gray > 0) books.gray = gray; else delete books.gray;
                        return { ...base, books };
                    },
                },
                // 灰（山脉）：每轮发收入之前多拿 2 金币，有自己颜色的行会再多 1 金币（白色行会不算）
                roundStart(state, seat) {
                    if (flagsOf(state.players[seat]).mountain !== true) return { state, events: [] };
                    const coins = 2 + (guildsOf(state, seat) > 0 ? 1 : 0);
                    return kit.give(state, seat, { coins }, `brick-${state.version}-sheriffIncome`);
                },
                // 建出宫殿 / 学校 / 大学：排一次"移除哪颗豆"（仅行动阶段，开局摆放不触发）
                afterMove(state, seat, step) {
                    if (state.phase !== "actions") return { state, events: [] };
                    if (step.actor !== seat) return { state, events: [] };
                    const beans = beansOf(state.players[seat]);
                    const left = Object.values(beans).reduce((sum, n) => sum + n, 0);
                    if (left < 1) return { state, events: [] };
                    const built = bigBuilds(step.events, seat);
                    if (built.length === 0) return { state, events: [] };
                    const count = Math.min(built.length, left);
                    /** @type {GameState["pending"]} */
                    const asks = [];
                    for (let i = 0; i < count; i += 1) {
                        asks.push({
                            id: `brick-${state.version}-${seat}-sheriff-${i}`, seat, kind: "faction", key: BEAN,
                            data: { built: built[i] },
                        });
                    }
                    /** @type {GameEvent[]} */
                    const events = [{ type: "faction", seat, text: `建出${BIG_NAME[built[0]]}：可以移除 ${count} 颗魔力豆` }];
                    return { state: { ...state, pending: [...asks, ...state.pending] }, events };
                },
                status(player) {
                    const beans = beansOf(player);
                    const left = kit.engine.TERRAIN_WHEEL
                        .filter((where) => (beans[where] ?? 0) > 0)
                        .map((where) => `${NAME[where]}（${COLOR[where]}）`);
                    /** @type {{ label: string, value: string }[]} */
                    const rows = [{
                        label: "魔力豆",
                        value: left.length === 0 ? "已经全用掉了" : `${left.join("、")}，还剩 ${left.length} 颗`,
                    }];
                    const flags = flagsOf(player);
                    if (flags.plains === true) rows.push({ label: "棕色豆", value: "升改造轨少花 4 金币" });
                    if (flags.wasteland === true) rows.push({ label: "红色豆", value: "买第 2 块创新板块不用多付 1 本书" });
                    if (flags.mountain === true) rows.push({ label: "灰色豆", value: "每段收入多 2 金币（有自己颜色的行会再多 1）" });
                    return rows;
                },
                decisions: {
                    [BEAN]: {
                        title: "移除 1 颗魔力豆，拿它所在地形的东西",
                        choices(state, seat) {
                            const beans = beansOf(state.players[seat]);
                            /** @type {{ value: import("@aoi/engine/aoi").Json, label: string }[]} */
                            const out = [];
                            for (const where of kit.engine.TERRAIN_WHEEL) {
                                if ((beans[where] ?? 0) < 1) continue;
                                out.push({ value: { where }, label: `${NAME[where]}（${COLOR[where]}）：${EFFECT[where]}` });
                            }
                            out.push({ value: { where: null }, label: "这次不移除" });
                            return out;
                        },
                        apply(state, seat, decision, value) {
                            const asked = /** @type {{ where?: string | null }} */ (value || {});
                            if (typeof asked.where !== "string") return { state, events: [] };
                            const where = /** @type {Terrain} */ (asked.where);
                            const beans = beansOf(state.players[seat]);
                            if ((beans[where] ?? 0) < 1) return { state, events: [] };
                            // 拔掉这颗：剩 0 的直接不记（豆用完了就是空对象）
                            /** @type {Record<string, number>} */
                            const rest = { ...beans };
                            delete rest[where];
                            if ((beans[where] ?? 0) > 1) rest[where] = (beans[where] ?? 0) - 1;
                            /** @type {GameState} */
                            let next = kit.ext.set(state, seat, BEANS, rest);
                            /** @type {GameEvent[]} */
                            const events = [{
                                type: "faction", seat,
                                text: `移除${NAME[where]}（${COLOR[where]}）的魔力豆：${EFFECT[where]}`,
                            }];
                            /** @param {Applied} result */
                            const merge = (result) => {
                                next = result.state;
                                events.push(...result.events);
                            };
                            const id = `${decision.id}-${where}`;
                            if (where === "wasteland") {
                                // 红：立刻 1 工具 1 书，并留下"买第 2 块创新板块不用多付 1 本书"的持续效果
                                merge(kit.give(next, seat, { tools: 1, books: 1 }, `${id}-gain`));
                                next = setFlag(next, seat, "wasteland");
                            } else if (where === "swamp") {
                                merge(kit.give(next, seat, { power: 2, scholars: 1 }, `${id}-gain`));
                            } else if (where === "forest") {
                                merge(kit.give(next, seat, { power: 1 }, `${id}-gain`));
                                for (const discipline of kit.engine.DISCIPLINES) {
                                    merge(kit.engine.advanceScience(next, seat, discipline, 1));
                                }
                            } else if (where === "lake") {
                                merge(kit.engine.advanceTrackFree(next, seat, "sailing", 1, `${id}-sailing`));
                            } else if (where === "desert") {
                                // 1 把铲子，并且接着做一次改造与建造：在自己回合里拿到的，引擎照样允许建
                                /** @type {GameState["pending"]} */
                                const spades = [{ id: `${id}-spades`, seat, kind: "spades", spades: 1, canBuild: true }];
                                next = { ...next, pending: [...spades, ...next.pending] };
                            } else if (where === "plains" || where === "mountain") {
                                next = setFlag(next, seat, where);
                            }
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
