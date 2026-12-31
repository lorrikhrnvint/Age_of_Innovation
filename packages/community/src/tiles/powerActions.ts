// 拆城与重建扩展（DIY）：主版图下方的 3 个能量公共行动。
import { advanceTrackFree, competencyOptions, type PowerActionModule } from "@aoi/engine/aoi";

export const REBUILD_POWER_ACTION_MODULES: readonly PowerActionModule[] = [
    {
        id: "rebuildBridge4",
        pool: "rebuild",
        cost: 4,
        text: { label: "建一座桥（可以架在陆地上）" },
        apply(state, seat) {
            return {
                state: { ...state, pending: [...state.pending, { id: `bridge-${state.version}`, seat, kind: "bridge", overLand: true }] },
                events: [],
            };
        },
    },
    {
        id: "rebuildSailing6",
        pool: "rebuild",
        cost: 6,
        text: { label: "航行轨前进 1 级（照常拿这一格的奖励）" },
        apply(state, seat) {
            return advanceTrackFree(state, seat, "sailing", 1, `sailing-${state.version}`);
        },
    },
    {
        id: "rebuildCompetency6",
        pool: "rebuild",
        cost: 6,
        text: { label: "退还 1 学者，免费拿 1 块能力板块（不领左边的学科和书）" },
        validate(state, seat) {
            if (state.players[seat].scholars < 1) return "insufficient-resources";
            if (competencyOptions(state, seat).length === 0) return "limit-reached";
            return null;
        },
        apply(state, seat) {
            const p = state.players[seat];
            const player = { ...p, scholars: p.scholars - 1, scholarsInSupply: p.scholarsInSupply + 1 };
            return {
                state: {
                    ...state,
                    players: state.players.map((q) => (q.seat === seat ? player : q)),
                    pending: [
                        ...state.pending,
                        { id: `competency-${state.version}`, seat, kind: "competency", options: competencyOptions(state, seat), plain: true },
                    ],
                },
                events: [],
            };
        },
    },
];

export const REBUILD_POWER_ACTIONS = REBUILD_POWER_ACTION_MODULES.map((m) => m.id);
