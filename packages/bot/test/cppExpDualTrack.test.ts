import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, applySpecialAction, createGame, diyFactionsOf, getLegalMoves, pickRandomMove,
    toPublicState, validateMove, type GameState, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { registerCommunity } from "@aoi/community";
import {
    classifyCppExpMode,
    getCppExpWorker,
    nnExpV1,
    pickNnExpAsync,
    serializeFastStateInts,
    streamFor,
} from "../src/index.js";

registerCommunity();

function actingSeatOf(state: GameState): Seat {
    return state.pending.length > 0 ? state.pending[0].seat : state.turn!.seat;
}

function advanceToActions(options: SetupOptions, seed: string, extraMoves = 0): GameState {
    let state = createGame(options, seed);
    const rng = streamFor(seed.length * 97 + 13, seed);
    let guard = 0;
    while (guard++ < 800 && !(state.phase === "actions" && state.turn !== null && state.pending.length === 0)) {
        const seat = actingSeatOf(state);
        const moves = getLegalMoves(state, seat);
        state = applyMove(state, seat, pickRandomMove(state, moves, rng)).state;
    }
    for (let i = 0; i < extraMoves && state.phase !== "ended"; i++) {
        const seat = actingSeatOf(state);
        const moves = getLegalMoves(state, seat);
        if (moves.length === 0) break;
        state = applyMove(state, seat, pickRandomMove(state, moves, rng)).state;
    }
    return state;
}

afterAll(() => {
    getCppExpWorker().shutdown();
});

describe("NN-Exp C++20 双轨路由与 2~3 人大地图空壳占位适配", () => {
    it("正确分类 exact / approx_g64 / hex_eval / ts_fallback 全开关矩阵", () => {
        const s4Base = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: false, ships: false }, "r-4base");
        expect(classifyCppExpMode(s4Base)).toBe("exact");

        const s4Exp = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, excludedFactions: ["blessed"] }, "r-4exp");
        expect(classifyCppExpMode(s4Exp)).toBe("exact");

        const s2Base = advanceToActions({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: false, ships: false }, "r-2base");
        expect(classifyCppExpMode(s2Base)).toBe("exact");
        expect(serializeFastStateInts(s2Base)).not.toBeNull();

        const s3Exp = advanceToActions({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false }, "r-3exp");
        expect(classifyCppExpMode(s3Exp)).toBe("exact");
        expect(serializeFastStateInts(s3Exp)).not.toBeNull();

        const sDiyLuorui = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, diyBalance: true, diyTiles: true }, "r-luorui");
        expect(classifyCppExpMode(sDiyLuorui)).toBe("approx_g64");
        expect(serializeFastStateInts(sDiyLuorui, { approx: true })).not.toBeNull();

        const sDiyPyc = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, diyFactions: diyFactionsOf({ luorui: false, pyc: true }) }, "r-pyc");
        expect(classifyCppExpMode(sDiyPyc)).toBe("approx_g64");

        const sDiyPalace = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, communityPalaces: [21, 22, 23] }, "r-dpal");
        expect(classifyCppExpMode(sDiyPalace)).toBe("approx_g64");

        const sRebuild = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, rebuild: true }, "r-rebuild");
        expect(classifyCppExpMode(sRebuild)).toBe("hex_eval");
        expect(serializeFastStateInts(sRebuild, { approx: true, forEval: true })).not.toBeNull();

        const sShips = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: true }, "r-ships");
        expect(classifyCppExpMode(sShips)).toBe("hex_eval");
        expect(serializeFastStateInts(sShips, { approx: true, forEval: true })).not.toBeNull();

        const sComm = advanceToActions({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, communityFactions: ["c-bison", "c-lava"] }, "r-comm");
        expect(classifyCppExpMode(sComm)).toBe("hex_eval");

        const s5p = advanceToActions({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: false, ships: false }, "r-5p");
        expect(classifyCppExpMode(s5p)).toBe("ts_fallback");

        const sSmall = advanceToActions({ playerCount: 3, mapId: "aoi-small", setupMode: { kind: "sets" }, enhanced: true, expansion: false, ships: false }, "r-small");
        expect(classifyCppExpMode(sSmall)).toBe("ts_fallback");
    });

    it("原生 C++20 Worker 实测：2P / 3P 精确 G64、DIY 近似 G64、船扩/拆城/民间派系 HexGNN-V2 批量估值", async () => {
        if (!getCppExpWorker().isBinaryAvailable()) return;

        const runCheck = async (
            state: GameState,
            expectedEngine: "cpp" | "ts",
            expectedRoute: "exact" | "approx_g64" | "hex_eval" | "ts_fallback",
        ) => {
            const seat = actingSeatOf(state);
            const moves = getLegalMoves(state, seat);
            expect(moves.length).toBeGreaterThan(1);
            const pub = toPublicState(state);
            const res = await pickNnExpAsync(pub, seat, moves, () => nnExpV1.pick(pub, seat, moves, Math.random), "gumbel16");
            expect(res.engine).toBe(expectedEngine);
            expect(res.route).toBe(expectedRoute);
            expect(validateMove(state, seat, res.move)).toBeNull();
            return res;
        };

        // 1. 2 人大地图 & 3 人大地图 → 原生 C++ Gumbel（空壳占位编码）
        const s2 = advanceToActions({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false }, "e2e-2p-exp");
        await runCheck(s2, "cpp", "exact");

        const s3 = advanceToActions({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false }, "e2e-3p-exp");
        await runCheck(s3, "cpp", "exact");

        // 2. DIY@洛瑞 + DIY 宫殿 → 轨道一：近似 C++ G64
        const sDiy = advanceToActions(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, diyBalance: true, diyTiles: true, communityPalaces: [21, 22] },
            "e2e-diy-luorui",
        );
        await runCheck(sDiy, "cpp", "approx_g64");

        // 3. 船扩 → 轨道二：TS 真实规则展开 + C++ HexGNN-V2 批量估值
        const sShips = advanceToActions(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: true },
            "e2e-ships-4p",
        );
        await runCheck(sShips, "cpp", "hex_eval");

        // 4. 拆城与重建（含 35 号时间旅行标记决策）→ 轨道二：TS 真实规则展开 + C++ HexGNN-V2 批量估值
        const sRebuild = advanceToActions(
            { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, rebuild: true },
            "e2e-rebuild-3p",
        );
        await runCheck(sRebuild, "cpp", "hex_eval");

        const sTravel = applySpecialAction(
            {
                ...sRebuild,
                players: sRebuild.players.map((p) => (p.seat === sRebuild.turn!.seat ? { ...p, innovations: ["timeTravel"] } : p)),
            },
            sRebuild.turn!.seat,
            "innovation:timeTravel",
        ).state;
        await runCheck(sTravel, "cpp", "hex_eval");

        // 5. 民间派系 → 轨道二：TS 真实规则展开 + C++ HexGNN-V2 批量估值
        const sComm = advanceToActions(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false, communityFactions: ["c-bison", "c-lava", "c-reformer"] },
            "e2e-comm-4p",
        );
        await runCheck(sComm, "cpp", "hex_eval");

        // 6. 5 人局 → ts_fallback
        const s5 = advanceToActions(
            { playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: false, ships: false },
            "e2e-5p",
        );
        await runCheck(s5, "ts", "ts_fallback");
    }, 30000);
});
