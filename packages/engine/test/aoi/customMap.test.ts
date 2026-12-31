import { describe, expect, it } from "vitest";
import {
    MAPS, applyMove, createGame, geometryOf, getLegalMoves, invariantErrors, resolveMapDef, validateMapDef,
    type MapDef, type SetupOptions,
} from "../../src/aoi/index.js";

const SAMPLE_CUSTOM: MapDef = {
    id: "m-0123456789abcdef",
    name: "测试镜像地图",
    // 将官方大地图做左右镜像，天然满足全套拓扑约束
    rows: MAPS["aoi-base"].rows.map((r) => [...r].reverse().join("")),
};

describe("自定义地图快照（SetupOptions.customMap）", () => {
    it("validateMapDef 放行合法地图并拦截非法地图", () => {
        expect(validateMapDef(SAMPLE_CUSTOM)).toBeNull();
        expect(validateMapDef({ ...SAMPLE_CUSTOM, id: "" })).not.toBeNull();
        expect(validateMapDef({ ...SAMPLE_CUSTOM, rows: ["F~L", "M~"] })).not.toBeNull();
        expect(validateMapDef({
            ...SAMPLE_CUSTOM,
            rows: SAMPLE_CUSTOM.rows.map((r) => r.replace(/D/g, "P")),
        })).not.toBeNull();
        expect(validateMapDef({
            ...SAMPLE_CUSTOM,
            canals: [["A1", "A2"]], // 非河流格
        })).not.toBeNull();
    });

    it("createGame 与 geometryOf 优先解析 options.customMap 且可完整走完一局随机对局", () => {
        const opts: SetupOptions = {
            playerCount: 3,
            mapId: SAMPLE_CUSTOM.id,
            customMap: SAMPLE_CUSTOM,
            setupMode: { kind: "sets" },
            ships: false,
        };
        expect(resolveMapDef(opts)).toBe(SAMPLE_CUSTOM);

        let state = createGame(opts, "custom-map-seed-1");
        const geo = geometryOf(state);
        expect(geo.id).toBe(SAMPLE_CUSTOM.id);
        expect(geo.name).toBe("测试镜像地图");
        expect(Object.keys(state.hexes).length).toBe(81);

        // 用确定性伪随机走完一整局（直到 ended）
        let steps = 0;
        let rng = 1234567;
        while (state.phase !== "ended" && steps < 3000) {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            const legal = getLegalMoves(state, seat);
            expect(legal.length).toBeGreaterThan(0);
            rng = (rng * 1664525 + 1013904223) >>> 0;
            const move = legal[rng % legal.length];
            state = applyMove(state, seat, move).state;
            steps++;
        }
        expect(state.phase).toBe("ended");
        expect(invariantErrors(state)).toEqual([]);
        expect(state.finalScores).not.toBeNull();
    });

    it("不带 customMap 的标准局仍按 MAPS[mapId] 正常解析", () => {
        const state = createGame({ playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } }, "std-small");
        expect(geometryOf(state).id).toBe("aoi-small");
        expect(Object.keys(state.hexes).length).toBe(59);
    });
});
