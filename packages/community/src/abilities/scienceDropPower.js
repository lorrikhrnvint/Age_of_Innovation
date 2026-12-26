// @ts-check
// 能力文件：学科下降越过能量格时，每格得能量。
// 元素法师、元素祭司（《DIY种族202612_1.pdf》第 4 页）：你的学科轨道在下降跨越魔力标志时，可获得 1 魔力。
//  - 能量格在 3、5、7、12 级。从那一级或更高降到它下面，算越过一次（6 → 3 越过 5 级那一格；3 级那一格没越过）
//  - 一次降级越过几格给几份；给的是填的数，不是格子上印的数
//  - 只看自己的学科下降。学科只有别的能力（学科降升的特殊行动、学科降级换……、买铲子用学科付……）会让它降，
//    所以这一项要和它们搭着选才有用；单选它不出错，只是不会触发

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { gainResources } = kit.engine;
    return {
        key: "scienceDropPower",
        label: "学科下降越过能量格（3、5、7、12 级）时，每格得能量",
        from: "元素法师、元素祭司（DIY）",
        category: "science",
        params: [{ key: "power", label: "每格得几点能量", kind: "int", min: 1, max: 3, default: 1 }],
        brick(params) {
            const n = Number(params.power);
            return {
                lines: [`学科下降越过能量格（3、5、7、12 级）时，每格得 ${n} 能量`],
                afterMove: (state, seat, step) => {
                    let crossed = 0;
                    for (const e of step.events) {
                        if ((e.type === "science" || e.type === "scienceDropped") && e.seat === seat && e.to < e.from) {
                            crossed += kit.science.crossedDown(e.from, e.to).length;
                        }
                    }
                    if (crossed === 0) return { state, events: [] };
                    const gain = { power: crossed * n };
                    const player = gainResources(state.players[seat], gain).player;
                    return {
                        state: { ...state, players: state.players.map((p) => (p.seat === seat ? player : p)) },
                        events: [
                            { type: "faction", seat, text: `学科下降越过 ${crossed} 个能量格` },
                            { type: "resources", seat, delta: gain, reason: "faction" },
                        ],
                    };
                },
            };
        },
    };
}
