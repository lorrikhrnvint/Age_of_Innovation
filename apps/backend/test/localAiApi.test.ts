import express from "express";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { applyMove, createGame, getLegalMoves, toPublicState, validateMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { localAiRoutes } from "../src/localAiApi.js";

function startTestApp(opts?: Parameters<typeof localAiRoutes>[1]): Promise<{ server: Server; url: string }> {
    const app = express();
    localAiRoutes(app, { guard: false, ...opts });
    const server = createServer(app);
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as AddressInfo;
            resolve({ server, url: `http://127.0.0.1:${port}` });
        });
    });
}

function actingSeatOf(state: GameState): Seat {
    return state.pending.length > 0 ? state.pending[0].seat : state.turn!.seat;
}

const servers: Server[] = [];
afterEach(async () => {
    while (servers.length > 0) {
        const s = servers.pop()!;
        await new Promise<void>((resolve) => s.close(() => resolve()));
    }
});

describe("localAiApi (/api/local/auto-move)", () => {
    it("AI+ 与 NN-Base 均可为本地试玩计算合法走法，并支持 2~5 人局", async () => {
        const calls: string[] = [];
        const { server, url } = await startTestApp({
            agents: {
                plus: {
                    name: "stubPlus",
                    description: "test",
                    pick: (_state, _seat, moves) => { calls.push("plus"); return moves[0]; },
                },
                nnBase: {
                    name: "stubNnBase",
                    description: "test",
                    pick: (_state, _seat, moves) => { calls.push("nnBase"); return moves[moves.length - 1]; },
                },
            },
        });
        servers.push(server);

        const state = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" } }, "local-ai-test-4p");
        const seat = actingSeatOf(state);

        const resPlus = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state), seat, kind: "plus" }),
        });
        expect(resPlus.status).toBe(200);
        const bodyPlus = await resPlus.json() as { move: Move };
        expect(validateMove(state, seat, bodyPlus.move)).toBeNull();

        const next = applyMove(state, seat, bodyPlus.move).state;
        const nextSeat = actingSeatOf(next);

        const resNn = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(next), seat: nextSeat, kind: "nnBase" }),
        });
        expect(resNn.status).toBe(200);
        const bodyNn = await resNn.json() as { move: Move };
        expect(validateMove(next, nextSeat, bodyNn.move)).toBeNull();
        expect(calls).toEqual(["plus", "nnBase"]);
    });

    it("5 人局下 AI+ 与 NN-Base 均可正常算步", async () => {
        const { server, url } = await startTestApp({
            agents: {
                plus: {
                    name: "stubPlus",
                    description: "test",
                    pick: (_state, _seat, moves) => moves[0],
                },
                nnBase: {
                    name: "stubNnBase",
                    description: "test",
                    pick: (_state, _seat, moves) => moves[moves.length - 1],
                },
            },
        });
        servers.push(server);

        const state5p = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" } }, "local-ai-test-5p");
        const seat = actingSeatOf(state5p);

        const resNn = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state5p), seat, kind: "nnBase" }),
        });
        expect(resNn.status).toBe(200);
        const nnBody = await resNn.json() as { move: Move };
        expect(validateMove(state5p, seat, nnBody.move)).toBeNull();

        const resPlus = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state5p), seat, kind: "plus" }),
        });
        expect(resPlus.status).toBe(200);
        const okBody = await resPlus.json() as { move: Move };
        expect(getLegalMoves(state5p, seat).length).toBeGreaterThan(0);
        expect(validateMove(state5p, seat, okBody.move)).toBeNull();
    });

    it("非法 AI 类型、越界座位号或已结束局面返回 400", async () => {
        const { server, url } = await startTestApp();
        servers.push(server);

        const state = createGame({ playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } }, "local-ai-bad");
        const seat = actingSeatOf(state);

        const badKind = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state), seat, kind: "unknown" }),
        });
        expect(badKind.status).toBe(400);

        const badSeat = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state), seat: 9, kind: "plus" }),
        });
        expect(badSeat.status).toBe(400);

        const ended = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: { ...toPublicState(state), phase: "ended" }, seat, kind: "plus" }),
        });
        expect(ended.status).toBe(400);
    });

    it("支持外置双权重插槽 fastV14 与 vnextV3 算步", async () => {
        const calls: string[] = [];
        const { server, url } = await startTestApp({
            agents: {
                fastV14: {
                    name: "stubFastV14",
                    description: "test",
                    pick: (_state, _seat, moves) => { calls.push("fastV14"); return moves[0]; },
                },
                vnextV3: {
                    name: "stubVnextV3",
                    description: "test",
                    pick: (_state, _seat, moves) => { calls.push("vnextV3"); return moves[moves.length - 1]; },
                },
            },
        });
        servers.push(server);

        const state = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "reverseSnake" }, expansion: true, ships: false }, "local-ai-ext-4p");
        const seat = actingSeatOf(state);

        const resFast = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(state), seat, kind: "fastV14" }),
        });
        expect(resFast.status).toBe(200);
        const bodyFast = await resFast.json() as { move: Move };
        expect(validateMove(state, seat, bodyFast.move)).toBeNull();

        const next = applyMove(state, seat, bodyFast.move).state;
        const nextSeat = actingSeatOf(next);

        const resVnext = await fetch(`${url}/api/local/auto-move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: toPublicState(next), seat: nextSeat, kind: "vnextV3" }),
        });
        expect(resVnext.status).toBe(200);
        const bodyVnext = await resVnext.json() as { move: Move };
        expect(validateMove(next, nextSeat, bodyVnext.move)).toBeNull();
        expect(calls).toEqual(["fastV14", "vnextV3"]);
    });
});
