// 能力文件：护宝人——收入阶段把收入里的金币、工具、书、学者锁进藏宝库，
// 每锁进去 1 个，供应堆再补 1 个同样的一起锁进去（下一轮发收入之前全部取回，等于翻一倍）。
//  - 藏宝库里的东西不能支付（它们不在手上的钱包里，只是在玩家身上的 ext 记着）。
//  - 每轮开始、发收入之前先取回，取回的东西不是收入，不能又锁一次。
//  - 学者一共只有 7 个（局面的不变量会查），所以学者锁进去算回到个人供应区、取回时原数返还，不翻倍。
export default function ability(kit) {
    return {
        key: "treasureVault",
        label: "收入时：把收入里的金币、工具、书放进藏宝库（锁 1 个，供应堆再补 1 个一起锁进去；下一轮发收入之前全部取回）",
        from: "护宝人（DIY）",
        category: "income",
        params: [],
        brick() {
            /** 藏宝库里有什么，记在玩家身上的 ext 里 */
            const VAULT = "treasureVault";
            const DECISION = "treasureVault";
            /** 能锁的四样，问的顺序 */
            const KINDS = ["coins", "tools", "books", "scholars"];
            const UNIT = { coins: "金币", tools: "工具", books: "书", scholars: "学者" };

            const zero = () => ({ coins: 0, tools: 0, books: 0, scholars: 0 });

            /** 藏宝库里现在有多少（没有就是空的） */
            const vaultOf = (player) => {
                const stored = kit.ext.get(player, VAULT);
                const out = zero();
                if (stored !== null && typeof stored === "object") {
                    for (const kind of KINDS) out[kind] = Math.max(0, Math.floor(Number(stored[kind] ?? 0) || 0));
                }
                return out;
            };
            const totalOf = (v) => KINDS.reduce((n, kind) => n + v[kind], 0);
            const vaultText = (v) => KINDS.filter((kind) => v[kind] > 0).map((kind) => `${v[kind]} ${UNIT[kind]}`).join("、");

            /** 这一轮收入里能锁进藏宝库的有多少（书只算"任选颜色"的那一份：别的颜色已经定下来了，不算） */
            const incomeOf = (state, seat) => {
                const p = state.players[seat];
                const income = kit.engine.incomeOf(p, state.options, state.bridges, state.hexes);
                const books = income.books === undefined ? 0 : (income.books.gray ?? 0);
                return {
                    coins: Math.max(0, Math.floor(income.coins ?? 0)),
                    tools: Math.max(0, Math.floor(income.tools ?? 0)),
                    books: Math.max(0, Math.floor(books)),
                    scholars: Math.max(0, Math.floor(income.scholars ?? 0)),
                };
            };

            /** 排下一步的专属决策（排在队首：自己这一串问完，再问别人） */
            const queue = (state, seat, data) => ({
                ...state,
                pending: [{
                    id: `brick-${state.version}-r${state.round}-treasureVault-${seat}-${data.at}`,
                    seat, kind: "faction", key: DECISION, data,
                }, ...state.pending],
            });

            /** 锁进去的书是"任选颜色"的：把收入里那份选颜色的决策少排几本 */
            const takeIncomeBooks = (state, seat, n) => {
                if (n <= 0) return state;
                const id = `income-${state.round}-${seat}`;
                let take = n;
                const pending = state.pending.flatMap((d) => {
                    if (take <= 0 || d.id !== id || d.kind !== "bookColor") return [d];
                    const used = Math.min(take, d.count);
                    take -= used;
                    const left = d.count - used;
                    return left > 0 ? [{ ...d, count: left }] : [];
                });
                return { ...state, pending };
            };

            /** 问完了：真的往藏宝库里放 */
            const finish = (state, seat, picked) => {
                const p = state.players[seat];
                const vault = vaultOf(p);
                // 手上真有那么多才锁得进去
                const coins = Math.min(picked.coins, p.coins);
                const tools = Math.min(picked.tools, p.tools);
                const scholars = Math.min(picked.scholars, p.scholars);
                const books = Math.max(0, picked.books);
                const put = { coins: coins * 2, tools: tools * 2, books: books * 2, scholars };
                if (totalOf(put) === 0) return { state, events: [{ type: "faction", seat, text: "护宝人：这次收入不锁进藏宝库" }] };
                // 手上的少了；学者回到个人供应区（锁起来的学者算在那儿，局面上的学者总数不变）
                let next = {
                    ...state,
                    players: state.players.map((q) => (q.seat === seat ? {
                        ...q,
                        coins: q.coins - coins,
                        tools: q.tools - tools,
                        scholars: q.scholars - scholars,
                        scholarsInSupply: q.scholarsInSupply + scholars,
                    } : q)),
                };
                const after = {
                    coins: vault.coins + put.coins,
                    tools: vault.tools + put.tools,
                    books: vault.books + put.books,
                    scholars: vault.scholars + put.scholars,
                };
                next = kit.ext.set(next, seat, VAULT, after);
                next = takeIncomeBooks(next, seat, books);
                const delta = {};
                if (coins > 0) delta.coins = -coins;
                if (tools > 0) delta.tools = -tools;
                if (scholars > 0) delta.scholars = -scholars;
                const events = [];
                if (Object.keys(delta).length > 0) events.push({ type: "resources", seat, delta, reason: "faction" });
                events.push({ type: "faction", seat, text: `护宝人：藏宝库里现在有 ${vaultText(after)}（下一轮发收入之前全部取回）` });
                return { state: next, events };
            };

            return {
                lines: [
                    "每轮收入时：收入里的金币、工具、书、学者，你可以把任意数量锁进藏宝库；每锁 1 个，供应堆再拿 1 个同样的一起锁进去（下一轮收入之前取回时就是 2 倍）。",
                    "藏宝库里的东西不能用来支付。",
                    "每轮开始、发收入之前，藏宝库里的东西全部取回手上；这样取回的东西不是收入，不能再锁进去。",
                    "学者一共只有 7 个：锁进藏宝库算回到个人供应区，取回时是原来的数目，不翻倍。",
                ],
                roundStart(state, seat) {
                    const start = state.players[seat];
                    const vault = vaultOf(start);
                    let next = state;
                    const events = [];
                    // 1. 先取回：收入阶段之前，藏宝库里的东西全部拿回手上
                    if (totalOf(vault) > 0) {
                        // 学者当初放回了个人供应区：供应区不够就有几个拿几个，剩下的留在藏宝库
                        const scholars = Math.min(vault.scholars, start.scholarsInSupply);
                        const gain = {};
                        if (vault.coins > 0) gain.coins = vault.coins;
                        if (vault.tools > 0) gain.tools = vault.tools;
                        if (vault.books > 0) gain.books = vault.books;
                        if (scholars > 0) gain.scholars = scholars;
                        if (Object.keys(gain).length > 0) {
                            const given = kit.give(next, seat, gain, `brick-${state.version}-r${state.round}-treasureVaultOut-${seat}`);
                            next = given.state;
                            events.push(...given.events);
                        }
                        next = kit.ext.set(next, seat, VAULT, { coins: 0, tools: 0, books: 0, scholars: vault.scholars - scholars });
                        events.push({ type: "faction", seat, text: `护宝人：从藏宝库取回 ${vaultText(gain)}` });
                    }
                    // 2. 问这一轮收入里锁多少（收入还没发，但算得出来；发完收入才回应）
                    const max = incomeOf(next, seat);
                    if (totalOf(max) === 0) return { state: next, events };
                    const steps = KINDS.filter((kind) => max[kind] > 0);
                    return { state: queue(next, seat, { steps, at: 0, max, picked: zero() }), events };
                },
                decisions: {
                    [DECISION]: {
                        title: "技能：把收入里的哪些锁进藏宝库（锁 1 个，供应堆再补 1 个）",
                        choices(state, seat, decision) {
                            const data = decision.data ?? {};
                            const steps = data.steps ?? [];
                            const at = Number(data.at ?? 0);
                            const kind = steps[at];
                            if (kind === undefined) return [{ value: { stop: true }, label: "不放" }];
                            const max = Number(data.max?.[kind] ?? 0);
                            const list = [];
                            for (let n = 0; n <= max; n += 1) {
                                list.push({ value: { count: n }, label: n === 0 ? `不放${UNIT[kind]}` : `${n} ${UNIT[kind]}` });
                            }
                            if (at < steps.length - 1) list.push({ value: { stop: true }, label: "剩下的都不放" });
                            return list;
                        },
                        apply(state, seat, decision, value) {
                            const data = decision.data ?? {};
                            const steps = data.steps ?? [];
                            const at = Number(data.at ?? 0);
                            const kind = steps[at];
                            const picked = { ...zero(), ...(data.picked ?? {}) };
                            if (value === null || value === undefined) throw new Error("要挑一个选项");
                            if (value.stop === true || kind === undefined) return finish(state, seat, picked);
                            const max = Number(data.max?.[kind] ?? 0);
                            const count = Number(value.count);
                            if (!Number.isInteger(count) || count < 0 || count > max) throw new Error(`${UNIT[kind]}只能锁 0~${max} 个`);
                            picked[kind] = count;
                            if (at + 1 >= steps.length) return finish(state, seat, picked);
                            return { state: queue(state, seat, { steps, at: at + 1, max: data.max, picked }), events: [] };
                        },
                    },
                },
                status(player) {
                    const vault = vaultOf(player);
                    return totalOf(vault) > 0 ? [{ label: "藏宝库（下一轮取回）", value: vaultText(vault) }] : [];
                },
            };
        },
    };
}
