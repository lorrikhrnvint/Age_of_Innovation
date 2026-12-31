// @ts-check
// 原子能力：铲并建造工坊时，连着该格的每座自己的桥（白桥也算）各少 1 把铲（源自水行族 DIY）。

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    void kit;
    return {
        key: "bridgeSpadeDiscount",
        label: "铲并建造工坊时，连着该格的每座自己的桥（白桥也算）各少 1 把铲（最多减到 0）",
        from: "水行族（DIY）",
        category: "build",
        params: [],
        brick() {
            return {
                lines: ["铲并建造工坊时，连着这一格的每座自己的桥（白桥也算）各少 1 把铲（最多减到 0 把）。"],
                modify: {
                    buildSpadeDiscount(base, ctx) {
                        if (!ctx.build) return base;
                        const count = ctx.state.bridges.filter((b) => b.owner === ctx.player.seat
                            && (b.a === ctx.hex || b.b === ctx.hex)).length;
                        return base + count;
                    },
                },
            };
        },
    };
}
