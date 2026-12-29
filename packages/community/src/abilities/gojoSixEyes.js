// @ts-check
// 收入-六眼（五条悟）：
// 每轮收入阶段，在三级魔力池直接置入指定数量（默认 3 颗）的魔力豆。

/**
 * @param {import("./kit.js").Kit} _kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(_kit) {
    return {
        key: "gojoSixEyes",
        label: "收入·六眼：每轮收入时，在三级魔力池置入若干颗魔力豆（默认 3 颗）",
        from: "五条悟",
        category: "income",
        params: [
            { key: "tokens", label: "每轮在三级魔力池置入几颗魔力豆", kind: "int", min: 1, max: 6, default: 3 },
        ],
        brick(params) {
            const TOKENS = Number(params.tokens ?? 3);
            return {
                lines: [
                    `收入·六眼：每轮收入时，在三级魔力池置入 ${TOKENS} 颗魔力豆。`,
                ],
                roundStart(state, seat) {
                    const p = state.players[seat];
                    const next = {
                        ...state,
                        players: state.players.map((q) => (
                            q.seat === seat
                                ? { ...q, power: /** @type {[number, number, number]} */ ([q.power[0], q.power[1], q.power[2] + TOKENS]) }
                                : q
                        )),
                    };
                    return {
                        state: next,
                        events: [
                            { type: "faction", seat, text: `收入·六眼：三级魔力池置入 ${TOKENS} 颗魔力豆（当前三级池 ${p.power[2] + TOKENS} 颗）` },
                        ],
                    };
                },
            };
        },
    };
}
