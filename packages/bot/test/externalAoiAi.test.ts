import { afterEach, describe, expect, it } from "vitest";
import { createGame, getLegalMoves, toPublicState, validateMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import {
    createExternalAoiAiPlayer,
    isSupportedByExternalAoiAi,
    playerByName,
    setExternalAoiAiForTest,
    type ExternalWasmAiEngine,
    type WasmResidentModel,
} from "../src/index.js";

function actingSeatOf(state: GameState): Seat {
    return state.pending.length > 0 ? state.pending[0].seat : state.turn!.seat;
}

const STUB_FAST_HANDLE: WasmResidentModel = {
    __aoiWasmModel: true,
    slot: 0,
    kind: "net",
    arch: "fast-v14",
    version: "ai29-fast-champion",
    stateDim: 2512,
    actionDim: 252,
    hiddenDim: 512,
    attnDim: 64,
    policyBias: 0,
    isPure: true,
};

const STUB_VNEXT_HANDLE: WasmResidentModel = {
    __aoiWasmModel: true,
    slot: 1,
    kind: "vnext",
    arch: "vnext-v3",
    version: "vnext-0005",
    stateDim: 380,
    actionDim: 0,
    hiddenDim: 0,
    attnDim: 0,
    policyBias: 0,
    isPure: true,
};

afterEach(() => {
    setExternalAoiAiForTest(null);
});

describe("externalAoiAi middleware (fast-v14 & vnext-v3)", () => {
    it("registers fastV14 and vnextV3 in PLAYERS registry", () => {
        expect(playerByName("fastV14")?.placesOwnSetup).toBe(true);
        expect(playerByName("vnextV3")?.placesOwnSetup).toBe(true);
    });

    it("gates supported games accurately and falls back on ships / DIY / community variants", () => {
        const base4p = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "reverseSnake" }, enhanced: true, expansion: false, ships: false },
            "ext-gate-base",
        );
        expect(isSupportedByExternalAoiAi(base4p)).toBe(true);

        const exp2p = createGame(
            { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: false },
            "ext-gate-exp",
        );
        expect(isSupportedByExternalAoiAi(exp2p)).toBe(true);

        const ships4p = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: true },
            "ext-gate-ships",
        );
        expect(isSupportedByExternalAoiAi(ships4p)).toBe(false);

        const defaultShipsOmitted = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true },
            "ext-gate-ships-default",
        );
        expect(isSupportedByExternalAoiAi(defaultShipsOmitted)).toBe(false);

        const rebuild4p = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, rebuild: true },
            "ext-gate-rebuild",
        );
        expect(isSupportedByExternalAoiAi(rebuild4p)).toBe(false);

        const diy4p = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, diyBalance: true, diyTiles: true, ships: false },
            "ext-gate-diy",
        );
        expect(isSupportedByExternalAoiAi(diy4p)).toBe(false);

        const withScienceKey: GameState = {
            ...base4p,
            pending: [{ id: "sk-1", seat: 0, kind: "scienceKey", discipline: "banking", levels: 1 }],
        };
        expect(isSupportedByExternalAoiAi(withScienceKey)).toBe(false);
    });

    it("routes fastV14 & vnextV3 through WASM engine with contractVersion=47 and falls back cleanly on error or unsupported state", () => {
        const state = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "reverseSnake" }, enhanced: true, expansion: true, ships: false },
            "ext-route-1",
        );
        const seat = actingSeatOf(state);
        const moves = getLegalMoves(state, seat);
        expect(moves.length).toBeGreaterThan(1);

        const seenCalls: Array<{ arch: string; contractVersion: unknown }> = [];
        let shouldFail = false;

        const stubEngine: ExternalWasmAiEngine = {
            model: STUB_FAST_HANDLE,
            loadModel: () => STUB_FAST_HANDLE,
            chooseMove(state47, opts) {
                const target = opts?.model ?? STUB_FAST_HANDLE;
                seenCalls.push({ arch: target.arch, contractVersion: state47.contractVersion });
                if (shouldFail) throw new Error("simulated wasm error");
                const chosen = target.kind === "vnext" ? moves[moves.length - 1] : moves[1];
                return {
                    kind: target.kind,
                    arch: target.arch,
                    version: target.version,
                    seat,
                    move: chosen,
                    moves: [chosen],
                    vpPred: 150,
                };
            },
        };

        setExternalAoiAiForTest({
            engine: stubEngine,
            handles: { fastV14: STUB_FAST_HANDLE, vnextV3: STUB_VNEXT_HANDLE },
        });

        let fallbackHits = 0;
        const fallback = {
            name: "stubFallback",
            description: "fallback",
            pick: (_s: GameState, _seat: Seat, ms: Move[]) => {
                fallbackHits++;
                return ms[0];
            },
        };

        const pFast = createExternalAoiAiPlayer({ variant: "fastV14", name: "testFast", description: "test", fallback });
        const pVnext = createExternalAoiAiPlayer({ variant: "vnextV3", name: "testVnext", description: "test", fallback });

        const pub = toPublicState(state);
        const mvFast = pFast.pick(pub, seat, moves, Math.random);
        const mvVnext = pVnext.pick(pub, seat, moves, Math.random);

        expect(mvFast).toEqual(moves[1]);
        expect(mvVnext).toEqual(moves[moves.length - 1]);
        expect(validateMove(state, seat, mvFast)).toBeNull();
        expect(validateMove(state, seat, mvVnext)).toBeNull();
        expect(seenCalls).toEqual([
            { arch: "fast-v14", contractVersion: 47 },
            { arch: "vnext-v3", contractVersion: 47 },
        ]);
        expect(fallbackHits).toBe(0);

        // Runtime error falls back cleanly without throwing
        shouldFail = true;
        const mvFallback = pFast.pick(pub, seat, moves, Math.random);
        expect(mvFallback).toEqual(moves[0]);
        expect(fallbackHits).toBe(1);

        // Unsupported variant (ships) bypasses WASM and calls fallback directly
        shouldFail = false;
        const shipsState = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true, expansion: true, ships: true },
            "ext-route-ships",
        );
        const sSeat = actingSeatOf(shipsState);
        const sMoves = getLegalMoves(shipsState, sSeat);
        const mvShips = pFast.pick(toPublicState(shipsState), sSeat, sMoves, Math.random);
        expect(mvShips).toEqual(sMoves[0]);
        expect(fallbackHits).toBe(2);
    });
});
