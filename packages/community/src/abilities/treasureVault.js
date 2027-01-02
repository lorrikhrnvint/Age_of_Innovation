// @ts-check
// 能力文件：护宝人——收入阶段可以把本轮收入里的金币、工具、书、学者锁进藏宝库；
// 跳过行动之后取回，取回时藏宝库里的东西翻倍（书要同色，学者也翻倍）。
//  - 只有本轮收入里拿到的那一份能锁：金币、工具按收入数目封顶，书按收入里"任选颜色"的那几本，
//    学者按收入里的数目封顶（并且个人供应区里真有那么多）。
//  - 锁进藏宝库的学者从个人供应区拿走：既不在手上、也不在供应堆（暂时用不了），记在玩家的 lockedScholars 上。
//  - 第 6 大轮的收入阶段不问：那一轮打完就终局，藏宝库没有再取回的时机。
/** @typedef {import("@aoi/engine/aoi").GameEvent} GameEvent */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").PlayerState} PlayerState */
/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */
/** @typedef {import("@aoi/engine/aoi").Decision} Decision */
/** @typedef {import("@aoi/engine/aoi").Json} Json */

/** 藏宝库里有什么：{ coins, tools, scholars, books: { 学科颜色: 本数 } }（都是翻倍前的数） */
const VAULT = "treasureVault";
/** 收入阶段问"锁哪些"的专属决策 */
const DECISION = "treasureVault";
/** 第 6 大轮：打完就终局（引擎的 LAST_ROUND） */
const LAST_ROUND = 6;

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** 书的四种颜色（引擎的学科键） */
    const COLORS = /** @type {Discipline[]} */ (["banking", "law", "engineering", "medicine"]);
    /** 书、金币工具学者在中文里怎么说 */
    const BOOK_NAME = { banking: "经济学", law: "法律学", engineering: "工程学", medicine: "医学" };
    const UNIT = { coins: "金币", tools: "工具", scholars: "学者" };

    /** 空藏宝库 */
    const emptyVault = () => ({ coins: 0, tools: 0, scholars: 0, books: /** @type {Record<string, number>} */ ({}) });
    /** 这一串决定里已经挑了什么 */
    const emptyPicked = () => ({
        coins: 0, tools: 0, scholars: 0,
        books: /** @type {Record<string, number>} */ ({}),
        colored: /** @type {Record<string, number>} */ ({}),
        grayUsed: 0,
    });

    /**
     * 藏宝库里现在有什么
     * @param {PlayerState} player
     */
    const vaultOf = (player) => {
        const out = emptyVault();
        const stored = kit.ext.get(player, VAULT);
        if (stored === null || typeof stored !== "object" || Array.isArray(stored)) return out;
        const s = /** @type {Record<string, unknown>} */ (stored);
        out.coins = Math.max(0, Math.floor(Number(s.coins ?? 0) || 0));
        out.tools = Math.max(0, Math.floor(Number(s.tools ?? 0) || 0));
        out.scholars = Math.max(0, Math.floor(Number(s.scholars ?? 0) || 0));
        const books = s.books;
        if (books !== null && typeof books === "object" && !Array.isArray(books)) {
            for (const color of COLORS) {
                out.books[color] = Math.max(0, Math.floor(Number(/** @type {Record<string, unknown>} */ (books)[color] ?? 0) || 0));
            }
        }
        return out;
    };

    /** 藏宝库里一共几样东西 */
    const totalOf = (/** @type {ReturnType<typeof emptyVault>} */ vault) => COLORS.reduce((n, color) => n + (vault.books[color] ?? 0), vault.coins + vault.tools + vault.scholars);

    /** 藏宝库写成一句话 */
    const vaultText = (/** @type {ReturnType<typeof emptyVault>} */ vault) => {
        const parts = [];
        if (vault.coins > 0) parts.push(`${vault.coins} 金币`);
        if (vault.tools > 0) parts.push(`${vault.tools} 工具`);
        for (const color of COLORS) {
            const n = vault.books[color] ?? 0;
            if (n > 0) parts.push(`${n} 本${BOOK_NAME[color]}书`);
        }
        if (vault.scholars > 0) parts.push(`${vault.scholars} 学者`);
        return parts.join("、");
    };

    /**
     * 这一轮收入最多能锁多少：金币工具按收入数目；书只算收入里"任选颜色"的那几本（已定色的也算，颜色跟着走）；
     * 学者按收入里的数目封顶，并且个人供应区里真有那么多
     * @param {GameState} state
     * @param {Seat} seat
     */
    const capsOf = (state, seat) => {
        const p = state.players[seat];
        const income = kit.engine.incomeOf(p, state.options, state.bridges, state.hexes);
        /** @type {Record<string, number>} */
        const books = {};
        for (const [color, n] of Object.entries(income.books ?? {})) {
            if (color === "gray") continue; // 任选颜色的那几本算在下面的 gray 里（待决策队列上）
            books[color] = Math.max(0, Math.floor(Number(n) || 0));
        }
        // 收入里"任选颜色"的书：引擎排的选色决策个数就是收入里那几本（别的来源的书不算收入）。
        // 船扩的船厂技能板块（09）在收入阶段另外发的那几本也算收入，决策 id 带 -shipSkill 后缀
        let gray = 0;
        for (const d of state.pending) {
            if (d.kind !== "bookColor" || d.seat !== seat) continue;
            if (d.id !== `income-${state.round}-${seat}` && d.id !== `income-${state.round}-${seat}-shipSkill`) continue;
            gray += d.count;
        }
        return {
            coins: Math.max(0, Math.floor(income.coins ?? 0)),
            tools: Math.max(0, Math.floor(income.tools ?? 0)),
            scholars: Math.min(Math.max(0, Math.floor(income.scholars ?? 0)), p.scholarsInSupply),
            books,
            gray,
        };
    };

    /**
     * 收入里有没有能锁的东西（发收入之前排决定时先看一眼）
     * @param {GameState} state
     * @param {Seat} seat
     */
    const anyIncome = (state, seat) => {
        const p = state.players[seat];
        const income = kit.engine.incomeOf(p, state.options, state.bridges, state.hexes);
        const books = Object.values(income.books ?? {}).reduce((n, v) => n + Number(v ?? 0), 0);
        // 船扩的船厂技能板块（09）收入阶段另外发 1 本任选颜色的书，也是收入
        const skillBooks = kit.engine.shipSkillIncome(p).books ?? 0;
        return (income.coins ?? 0) + (income.tools ?? 0) + (income.scholars ?? 0) + books + skillBooks > 0;
    };

    /**
     * 把"锁哪些"排成几步：金币 → 工具 → 学者 → 四种颜色的书。收入里没有的那几步不排
     * @param {ReturnType<typeof capsOf>} caps
     */
    const stepsOf = (caps) => {
        /** @type {{ kind: string; color?: Discipline }[]} */
        const steps = [];
        if (caps.coins > 0) steps.push({ kind: "coins" });
        if (caps.tools > 0) steps.push({ kind: "tools" });
        if (caps.scholars > 0) steps.push({ kind: "scholars" });
        const anyBook = caps.gray > 0 || COLORS.some((color) => (caps.books[color] ?? 0) > 0);
        if (anyBook) for (const color of COLORS) steps.push({ kind: "book", color });
        return steps;
    };

    /**
     * 这一步最多能锁几样
     * @param {ReturnType<typeof capsOf>} caps
     * @param {ReturnType<typeof emptyPicked>} picked
     * @param {{ kind: string; color?: Discipline } | undefined} step
     */
    const capOf = (caps, picked, step) => {
        if (step === undefined) return 0;
        if (step.kind === "coins") return caps.coins;
        if (step.kind === "tools") return caps.tools;
        if (step.kind === "scholars") return caps.scholars;
        const color = /** @type {Discipline} */ (step.color);
        const grayLeft = Math.max(0, caps.gray - picked.grayUsed);
        const colorLeft = Math.max(0, (caps.books[color] ?? 0) - (picked.colored[color] ?? 0));
        return grayLeft + colorLeft;
    };

    /**
     * 排下一步（排在队首：自己这一串问完，再问别人）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {{ at: number; picked: ReturnType<typeof emptyPicked> }} data
     */
    const queue = (state, seat, data) => ({
        ...state,
        pending: /** @type {Decision[]} */ ([{
            id: `brick-${state.version}-r${state.round}-treasureVault-${seat}-${data.at}`,
            seat, kind: "faction", key: DECISION, data: /** @type {any} */ (data),
        }, ...state.pending]),
    });

    /**
     * 收入里"任选颜色"的书少几本（那几本已经在藏宝库里定了颜色）
     * @param {GameState} state
     * @param {Seat} seat
     * @param {number} n
     */
    const takeIncomeBooks = (state, seat, n) => {
        if (n <= 0) return state;
        // 收入里的"任选颜色"的书：主收入那一份先扣，不够再扣船厂技能板块（船扩 09）在收入里发的那一份
        const ids = [`income-${state.round}-${seat}`, `income-${state.round}-${seat}-shipSkill`];
        let take = n;
        const pending = state.pending.flatMap((d) => {
            if (take <= 0 || d.kind !== "bookColor" || !ids.includes(d.id)) return [d];
            const used = Math.min(take, d.count);
            take -= used;
            const left = d.count - used;
            return left > 0 ? [{ ...d, count: left }] : [];
        });
        return { ...state, pending };
    };

    /**
     * 问完了：真的往藏宝库里放
     * @param {GameState} state
     * @param {Seat} seat
     * @param {ReturnType<typeof emptyPicked>} picked
     */
    const finish = (state, seat, picked) => {
        const caps = capsOf(state, seat);
        const p = state.players[seat];
        const coins = Math.min(picked.coins, caps.coins, p.coins);
        const tools = Math.min(picked.tools, caps.tools, p.tools);
        const scholars = Math.min(picked.scholars, caps.scholars, p.scholarsInSupply);
        /** @type {Record<string, number>} */
        const books = {};
        /** @type {Record<string, number>} */
        const handBooks = {};
        let grayUsed = 0;
        for (const color of COLORS) {
            const n = Math.max(0, Math.floor(Number(picked.books[color] ?? 0) || 0));
            if (n === 0) continue;
            // 已经定了色的那部分手上要真有；不够就有多少锁多少，差的那几本当作没锁
            const colored = Math.min(Math.max(0, Math.floor(Number(picked.colored[color] ?? 0) || 0)), p.books[color]);
            const gray = Math.max(0, n - colored);
            const locked = colored + gray;
            if (locked === 0) continue;
            books[color] = locked;
            handBooks[color] = colored;
            grayUsed += gray;
        }
        grayUsed = Math.min(grayUsed, caps.gray);
        const totalBooks = COLORS.reduce((n, color) => n + (books[color] ?? 0), 0);
        if (coins + tools + scholars + totalBooks === 0) {
            return { state, events: /** @type {GameEvent[]} */ ([{ type: "faction", seat, text: "护宝人：这次不锁进藏宝库" }]) };
        }
        const players = state.players.map((q) => {
            if (q.seat !== seat) return q;
            const left = { ...q.books };
            for (const color of COLORS) {
                const n = handBooks[color] ?? 0;
                if (n > 0) left[color] = left[color] - n;
            }
            return {
                ...q,
                coins: q.coins - coins,
                tools: q.tools - tools,
                books: left,
                scholarsInSupply: q.scholarsInSupply - scholars,
            };
        });
        const vault = vaultOf(p);
        const after = {
            coins: vault.coins + coins,
            tools: vault.tools + tools,
            scholars: vault.scholars + scholars,
            books: { ...vault.books },
        };
        for (const color of COLORS) after.books[color] = (after.books[color] ?? 0) + (books[color] ?? 0);
        let next = { ...state, players };
        next = kit.ext.set(next, seat, VAULT, after);
        next = takeIncomeBooks(next, seat, grayUsed);
        /** @type {GameEvent[]} */
        const events = [];
        /** @type {Record<string, unknown>} */
        const delta = {};
        if (coins > 0) delta.coins = -coins;
        if (tools > 0) delta.tools = -tools;
        /** @type {Record<string, number>} */
        const lostBooks = {};
        for (const color of COLORS) if ((books[color] ?? 0) > 0) lostBooks[color] = -(books[color] ?? 0);
        if (Object.keys(lostBooks).length > 0) delta.books = lostBooks;
        if (Object.keys(delta).length > 0) events.push({ type: "resources", seat, delta: /** @type {any} */ (delta), reason: "faction" });
        events.push({ type: "faction", seat, text: `护宝人：把 ${vaultText(after)} 锁进藏宝库（跳过行动后翻倍取回）` });
        return { state: next, events };
    };

    /**
     * 跳过行动之后取回：藏宝库里的东西翻倍。
     * 金币、工具、书按 2 倍给（书还是原来的颜色）；学者：锁着的那几个回到手上、能用了，
     * 再按同样数目从个人供应区补一份，供应区不够就有多少补多少
     * @param {GameState} state
     * @param {Seat} seat
     */
    const release = (state, seat) => {
        const p = state.players[seat];
        const vault = vaultOf(p);
        if (totalOf(vault) === 0) return { state, events: /** @type {GameEvent[]} */ ([]) };
        const coins = vault.coins * 2;
        const tools = vault.tools * 2;
        /** @type {Record<string, number>} */
        const books = {};
        for (const color of COLORS) if ((vault.books[color] ?? 0) > 0) books[color] = (vault.books[color] ?? 0) * 2;
        const locked = vault.scholars;
        const extra = Math.min(locked, p.scholarsInSupply);
        const players = state.players.map((q) => {
            if (q.seat !== seat) return q;
            const booksNow = { ...q.books };
            for (const color of COLORS) {
                const n = books[color] ?? 0;
                if (n > 0) booksNow[color] = booksNow[color] + n;
            }
            return {
                ...q,
                coins: q.coins + coins,
                tools: q.tools + tools,
                books: booksNow,
                scholars: q.scholars + locked + extra,
                scholarsInSupply: q.scholarsInSupply - extra,
                ...(q.lockedScholars === undefined ? {} : { lockedScholars: Math.max(0, q.lockedScholars - locked) }),
            };
        });
        const next = kit.ext.set({ ...state, players }, seat, VAULT, emptyVault());
        /** @type {GameEvent[]} */
        const events = [{ type: "resources", seat, delta: { coins, tools, books: /** @type {any} */ (books) }, reason: "faction" }];
        const scholarText = locked === 0 ? "" : (extra === locked
            ? `；学者 ${locked} 个回来，另从供应区补 ${extra} 个`
            : `；学者 ${locked} 个回来，供应区不够，另补到 ${extra} 个`);
        events.push({ type: "faction", seat, text: `护宝人：跳过行动后取回藏宝库 ${vaultText(vault)} ×2（${coins} 金币、${tools} 工具）${scholarText}` });
        return { state: next, events };
    };

    return {
        key: "treasureVault",
        label: "收入时：把本轮收入里的金币、工具、书、学者锁进藏宝库（学者的供应区随之减少）；跳过行动之后取回，取回时翻倍（书要同色，学者也翻倍）",
        from: "护宝人（DIY）",
        category: "income",
        params: [],
        brick() {
            return {
                lines: [
                    "收入阶段：本轮收入里的金币、工具、书、学者，你可以把任意数量锁进藏宝库（不是收入里拿到的不能锁）。",
                    "锁进藏宝库的学者从个人供应区拿走：这段时间用不了，也不在供应堆里。",
                    "藏宝库里的东西不能支付，玩家卡片上按翻倍前的数量显示。",
                    "你执行跳过行动之后取回：藏宝库里记的东西翻倍给你（书还是原来的颜色）。",
                    "学者也翻倍：锁着的那几个回来、能用了，再按同样数目从供应区补一份；供应区不够就有多少补多少。",
                    "第 6 大轮的收入阶段不再问（那一轮打完就终局）。",
                ],
                modify: {
                    extraScholars(base, { player }) {
                        return base + Math.max(0, vaultOf(player).scholars - (player.lockedScholars ?? 0));
                    },
                },
                roundStart(state, seat) {
                    if (state.round === LAST_ROUND) return { state, events: [] };
                    if (!anyIncome(state, seat)) return { state, events: [] };
                    return { state: queue(state, seat, { at: 0, picked: emptyPicked() }), events: [] };
                },
                afterMove(state, seat, step) {
                    // 自己跳过行动的那一刻：藏宝库收货
                    const passed = step.events.some((e) => e.type === "passed" && e.seat === seat);
                    if (!passed) return { state, events: [] };
                    return release(state, seat);
                },
                decisions: {
                    [DECISION]: {
                        title: "技能：把收入里的哪些锁进藏宝库（跳过行动后翻倍取回）",
                        choices(state, seat, decision) {
                            const data = /** @type {{ at?: number; picked?: ReturnType<typeof emptyPicked> }} */ (decision.data ?? {});
                            const caps = capsOf(state, seat);
                            const steps = stepsOf(caps);
                            const at = Number(data.at ?? 0);
                            const picked = { ...emptyPicked(), ...(data.picked ?? {}) };
                            const step = steps[at];
                            const cap = capOf(caps, picked, step);
                            const list = /** @type {{ value: Json; label: string }[]} */ ([]);
                            const what = step === undefined ? ""
                                : step.kind === "book" ? `${BOOK_NAME[/** @type {Discipline} */ (step.color)]}书` : UNIT[/** @type {"coins"|"tools"|"scholars"} */ (step.kind)];
                            for (let n = 0; n <= cap; n += 1) {
                                list.push({ value: { count: n }, label: n === 0 ? `不放${what}` : `${n} ${what}` });
                            }
                            if (at < steps.length - 1) list.push({ value: { stop: true }, label: "剩下的都不放" });
                            return list;
                        },
                        apply(state, seat, decision, value) {
                            const data = /** @type {{ at?: number; picked?: ReturnType<typeof emptyPicked> }} */ (decision.data ?? {});
                            const caps = capsOf(state, seat);
                            const steps = stepsOf(caps);
                            const at = Number(data.at ?? 0);
                            const picked = { ...emptyPicked(), ...(data.picked ?? {}) };
                            picked.books = { ...picked.books };
                            picked.colored = { ...picked.colored };
                            if (value === null || value === undefined) throw new Error("要挑一个选项");
                            const asked = /** @type {{ stop?: boolean; count?: unknown }} */ (value);
                            const step = steps[at];
                            if (asked.stop === true || step === undefined) return finish(state, seat, picked);
                            const cap = capOf(caps, picked, step);
                            const count = Number(asked.count);
                            if (!Number.isInteger(count) || count < 0 || count > cap) throw new Error(`这一步最多锁 ${cap} 个`);
                            if (step.kind === "book") {
                                const color = /** @type {Discipline} */ (step.color);
                                const grayLeft = Math.max(0, caps.gray - picked.grayUsed);
                                const grayTake = Math.min(count, grayLeft);
                                picked.books[color] = (picked.books[color] ?? 0) + count;
                                picked.grayUsed += grayTake;
                                picked.colored[color] = (picked.colored[color] ?? 0) + (count - grayTake);
                            } else if (step.kind === "coins") {
                                picked.coins = count;
                            } else if (step.kind === "tools") {
                                picked.tools = count;
                            } else {
                                picked.scholars = count;
                            }
                            if (at + 1 >= steps.length) return finish(state, seat, picked);
                            return { state: queue(state, seat, { at: at + 1, picked }), events: [] };
                        },
                    },
                },
                status(player) {
                    const vault = vaultOf(player);
                    if (totalOf(vault) === 0) return [];
                    return [{ label: "藏宝库（跳过行动后翻倍取回）", value: vaultText(vault) }];
                },
            };
        },
    };
}
