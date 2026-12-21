// 契约之神（钟离）：出城（组建城市）选完城市片后，额外再获得一次所选城市片的奖励（只算分数和资源，不算免费铲子和学科等级）
export default function ability(kit) {
    return {
        key: "godOfContract",
        label: "出城时，额外多获得一次你选择的城市片奖励（分数和资源）",
        from: "钟离",
        category: "city",
        params: [],
        brick() {
            const CITY_TILES = kit.engine.CITY_TILES;
            const TILE_NAME = {
                tools: "工具片",
                spades: "铲子片",
                books: "书片",
                coins: "金币片",
                levels: "学科片",
                power: "能量片",
                scholar: "学者片",
                unlock: "解锁片",
            };
            // 引擎的城市片奖励（ResourceBundle）→ kit.give 的写法（书只写本数，颜色由玩家自己选）
            const gainOf = (def) => {
                const out = {};
                const gain = def.gain ?? {};
                for (const key of ["coins", "tools", "scholars", "power", "vp", "unlocks"]) {
                    const n = Number(gain[key] ?? 0);
                    if (n > 0) out[key] = n;
                }
                const books = gain.books;
                if (books !== undefined && books !== null) {
                    const n = Object.values(books).reduce((sum, v) => sum + Number(v ?? 0), 0);
                    if (n > 0) out.books = n;
                }
                return out;
            };
            return {
                lines: [
                    "每当你组建城市（出城）并选好城市片后，额外再获得一次这片城市片的分数和资源奖励（金币、工具、学者、能量、书、解锁、分数；不算免费铲子和学科等级）。",
                ],
                afterMove(state, seat, step) {
                    // 这一步里 seat 拿了几片城市片（选城市片的决定会产生 tileTaken 事件，kind 是 city）
                    const taken = [];
                    for (let i = 0; i < step.events.length; i += 1) {
                        const e = step.events[i];
                        if (e.type === "tileTaken" && e.kind === "city" && e.seat === seat) taken.push(e.tile);
                    }
                    if (taken.length === 0) return { state, events: [] };

                    let next = state;
                    const events = [];
                    for (let i = 0; i < taken.length; i += 1) {
                        const def = CITY_TILES[taken[i]];
                        if (def === undefined) continue;
                        const gain = gainOf(def);
                        if (Object.keys(gain).length === 0) continue;
                        const given = kit.give(next, seat, gain, `brick-${state.version}-godOfContract-${i}`);
                        next = given.state;
                        events.push(...given.events);
                        events.push({
                            type: "faction",
                            seat,
                            text: `契约之神：${TILE_NAME[taken[i]] ?? "城市片"}奖励再得一次（${kit.effect.describeGain(gain)}）`,
                        });
                    }
                    return { state: next, events };
                },
            };
        },
    };
}
