export default function ability(kit) {
    return {
        key: "myFlexSwap",
        label: "自由置换：自选数量，分数↔金币、书/工具换金币，每轮最多10次",
        from: "自创",
        category: "action",
        params: [],
        brick() {
            const COUNT = "myFlexSwapCount";
            const PER_ROUND_MAX = 10;
            const DEC_KEY = "myFlexSwapPickAmount";
            const countOf = (player) => Number(kit.ext.get(player, COUNT) ?? 0);

            const getMaxForType = (p, type) => {
                if (type === "vpToCoin") return p.vp;
                if (type === "coinToVp") return p.coins;
                if (type === "bookToCoin") return p.books.banking + p.books.law + p.books.engineering + p.books.medicine;
                if (type === "toolToCoin") return p.tools;
                return 0;
            };

            return {
                lines: [
                    "自由行动（每轮最多 10 次）：自选数量置换；1 分 ↔ 1 金币；1 本书或 1 工具换 2 金币。"
                ],
                roundStart: (state, seat) => {
                    const player = state.players[seat];
                    if (countOf(player) > 0) {
                        return { state: kit.ext.set(state, seat, COUNT, 0), events: [] };
                    }
                    return { state, events: [] };
                },
                status: (player) => [{ label: "置换次数", value: `本轮还能换 ${Math.max(0, PER_ROUND_MAX - countOf(player))} 次` }],
                actions: {
                    myFlexSwap: {
                        list(state, seat) {
                            const p = state.players[seat];
                            if (p.free?.resources === true) return null;
                            if (countOf(p) >= PER_ROUND_MAX) return null;
                            const options = [];
                            if (getMaxForType(p, "vpToCoin") >= 1) options.push({ args: "vpToCoin", label: "分数 → 金币（1:1）" });
                            if (getMaxForType(p, "coinToVp") >= 1) options.push({ args: "coinToVp", label: "金币 → 分数（1:1）" });
                            if (getMaxForType(p, "bookToCoin") >= 1) options.push({ args: "bookToCoin", label: "书 → 每本 2 金币" });
                            if (getMaxForType(p, "toolToCoin") >= 1) options.push({ args: "toolToCoin", label: "工具 → 每个 2 金币" });
                            if (options.length === 0) return null;
                            return {
                                label: "资源置换",
                                main: false,
                                options,
                            };
                        },
                        apply(state, seat, args) {
                            const p = state.players[seat];
                            if (p.free?.resources === true) return { state, events: [] };
                            if (countOf(p) >= PER_ROUND_MAX) return { state, events: [] };
                            const maxAmt = getMaxForType(p, args);
                            if (maxAmt <= 0) return { state, events: [] };
                            const pendingItem = {
                                id: `brick-${state.version}-${DEC_KEY}`,
                                seat,
                                kind: "faction",
                                key: DEC_KEY,
                                data: { type: args, max: maxAmt }
                            };
                            return { state: { ...state, pending: [pendingItem, ...state.pending] }, events: [] };
                        }
                    }
                },
                decisions: {
                    [DEC_KEY]: {
                        title: "选择本次置换数量",
                        choices(state, seat, decision) {
                            const m = decision.data ?? decision.meta ?? {};
                            const maxAmt = Number(m.max ?? 0);
                            const candidates = [1, 3, 5, 10, 20];
                            const opts = [];
                            for (const n of candidates) {
                                if (n <= maxAmt) opts.push({ value: String(n), label: `${n}` });
                            }
                            opts.push({ value: "all", label: "全部" });
                            return opts;
                        },
                        apply(state, seat, decision, valueStr) {
                            const m = decision.data ?? decision.meta ?? {};
                            const type = m.type;
                            const maxAmt = Number(m.max ?? 0);
                            const amount = valueStr === "all" ? maxAmt : Number(valueStr);
                            const versionId = `brick-${state.version}-swap`;
                            let paid, gained, text;

                            if (type === "vpToCoin") {
                                paid = kit.pay(state, seat, { vp: amount });
                                if (paid === null) return { state, events: [] };
                                gained = kit.give(paid.state, seat, { coins: amount }, versionId);
                                text = `消耗 ${amount} 分，获得 ${amount} 金币`;
                            } else if (type === "coinToVp") {
                                paid = kit.pay(state, seat, { coins: amount });
                                if (paid === null) return { state, events: [] };
                                gained = kit.give(paid.state, seat, { vp: amount }, versionId);
                                text = `消耗 ${amount} 金币，获得 ${amount} 分`;
                            } else if (type === "toolToCoin") {
                                paid = kit.pay(state, seat, { tools: amount });
                                if (paid === null) return { state, events: [] };
                                gained = kit.give(paid.state, seat, { coins: amount * 2 }, versionId);
                                text = `消耗 ${amount} 工具，获得 ${amount * 2} 金币`;
                            } else if (type === "bookToCoin") {
                                const playerSnap = state.players[seat];
                                let rem = amount;
                                const bookPay = { books: { banking: 0, law: 0, engineering: 0, medicine: 0 } };
                                for (const k of ["banking", "law", "engineering", "medicine"]) {
                                    const take = Math.min(rem, playerSnap.books[k]);
                                    bookPay.books[k] = take;
                                    rem -= take;
                                    if (rem <= 0) break;
                                }
                                paid = kit.pay(state, seat, bookPay);
                                if (paid === null) return { state, events: [] };
                                gained = kit.give(paid.state, seat, { coins: amount * 2 }, versionId);
                                text = `消耗 ${amount} 本书，获得 ${amount * 2} 金币`;
                            } else {
                                return { state, events: [] };
                            }
                            const counted = kit.ext.set(gained.state, seat, COUNT, countOf(gained.state.players[seat]) + 1);
                            return {
                                state: counted,
                                events: [...paid.events, ...gained.events, { type: "faction", seat, text }]
                            };
                        }
                    }
                }
            };
        }
    };
}