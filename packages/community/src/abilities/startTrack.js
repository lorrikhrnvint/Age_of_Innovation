// @ts-check
// 开局积木：开局摆放结束后，指定轨道（航行轨 / 改造轨）免费前进 N 级（源自人鱼族 DIY）。
// 照常获得沿途每一格印着的轨道奖励（若有任选颜色的书，自动排入书本选色决策）。

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    /** @type {Record<string, string>} */
    const TRACK_NAME = { sailing: "航行轨", terraforming: "改造轨" };
    return {
        key: "startTrack",
        label: "开局摆放结束后，航行轨或改造轨前进 N 级（照常拿轨道奖励）",
        from: "人鱼族（DIY）",
        category: "opening",
        params: [
            {
                key: "track",
                label: "哪条轨",
                kind: "pick",
                options: [
                    { value: "sailing", label: "航行轨" },
                    { value: "terraforming", label: "改造轨" },
                ],
                default: "sailing",
            },
            { key: "steps", label: "前进几级", kind: "int", min: 1, max: 2, default: 1 },
        ],
        brick(params) {
            const track = params.track === "terraforming" ? "terraforming" : "sailing";
            const steps = Math.max(1, Math.min(2, Number(params.steps ?? 1)));
            return {
                lines: [`开局：${TRACK_NAME[track]}前进 ${steps} 级（照常拿轨道上的奖励）。`],
                setupDone(state, seat) {
                    return kit.engine.advanceTrackFree(state, seat, track, steps, `brick-${state.version}-${seat}-startTrack`).state;
                },
            };
        },
    };
}
