import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import {
    CONTRACT_VERSION, applyMove, createGame, getLegalMoves, pickRandomMove,
    type GameState, type SetupOptions,
} from "@aoi/engine/aoi";
import { AccountStore } from "../src/accounts/accountStore.js";
import { adminRoutes, outcomeFromState, recordGameOutcome } from "../src/admin.js";
import { gamesRoutes } from "../src/gamesApi.js";
import { hotGamesRoutes, updateHotGameScoreFromEnded, type HotGameListResponse, type HotGameLogsResponse } from "../src/hotGamesApi.js";
import { store, type SavedSeat } from "../src/rooms/store.js";

let server: Server;
let baseUrl = "";
const accounts = new AccountStore(store);
let aliceToken = "";
let bobToken = "";
let adminToken = "";
let aliceId = "";
let bobId = "";

async function api<T>(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            ...(token ? { "x-aoi-session": token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json() as T;
    return { status: res.status, data };
}

function playToBpDone(options: SetupOptions, seed: string, stopBeforeEnd = false): { state: GameState; moves: { seat: number; move: ReturnType<typeof getLegalMoves>[number] }[] } {
    let state = createGame(options, seed, CONTRACT_VERSION);
    const moves: { seat: number; move: ReturnType<typeof getLegalMoves>[number] }[] = [];
    const bpKinds = new Set(["customSetup", "draftPick", "pickSet", "shipSkill", "customBonusTiles"]);
    while (state.phase !== "ended") {
        if (stopBeforeEnd && (state.pending.length === 0 || !bpKinds.has(state.pending[0].kind))) break;
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const legal = getLegalMoves(state, seat);
        const move = pickRandomMove(state, legal);
        state = applyMove(state, seat, move).state;
        moves.push({ seat, move });
    }
    return { state, moves };
}

beforeAll(async () => {
    const app = express();
    adminRoutes(app, accounts, false);
    gamesRoutes(app, accounts, false);
    hotGamesRoutes(app, accounts, false);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (typeof addr === "object" && addr) baseUrl = `http://127.0.0.1:${addr.port}`;

    const a = accounts.create("alice@hot.test", "AliceHot", "hash-a");
    const b = accounts.create("bob@hot.test", "BobHot", "hash-b");
    const adm = accounts.create("admin@hot.test", "AdminHot", "hash-adm");
    accounts.setAdmin(adm.id, true);
    aliceId = a.id;
    bobId = b.id;
    aliceToken = accounts.startSession(a.id);
    bobToken = accounts.startSession(b.id);
    adminToken = accounts.startSession(adm.id);
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

describe("一键重开（rematch）与热局重放（hotGames）", () => {
    it("一键重开支持同轮抽池/同先后手（samePool）与同 BP 搭配/同先后手（sameBp）", async () => {
        const opts: SetupOptions = {
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake" },
            expansion: true,
            ships: false,
        };
        const seed = "rematch-test-seed-1";
        const { state, moves } = playToBpDone(opts, seed, true);
        const seats: SavedSeat[] = [
            { seat: 0, nickname: "AliceHot", seatToken: "tok-a1", accountId: aliceId, host: true },
            { seat: 1, nickname: "AI+ 1", seatToken: "", bot: true, ai: true, plus: true },
        ];
        store.createGame("RMT01", opts, seed, seats, true, true, 5);
        moves.forEach((m, i) => store.appendMove("RMT01", i + 1, m.seat, m.move));
        recordGameOutcome("RMT01", state.version, outcomeFromState(state, seats, 2));

        // 非本局玩家不能重开
        const forbidden = await api<{ error: string }>("POST", "/api/games/RMT01/rematch", bobToken, { mode: "samePool" });
        expect(forbidden.status).toBe(403);

        // 1. samePool：同开局设置、同轮抽池、同先后手，从 0 步开始重新轮抽
        const rPool = await api<{ code: string; mode: string }>("POST", "/api/games/RMT01/rematch", aliceToken, { mode: "samePool" });
        expect(rPool.status).toBe(200);
        const poolSaved = store.load(rPool.data.code)!;
        expect(poolSaved.seed).toBe(seed);
        expect(poolSaved.options).toEqual(opts);
        expect(poolSaved.moves).toHaveLength(0);
        expect(poolSaved.seats.map((s) => ({ seat: s.seat, bot: s.bot === true, accountId: s.accountId }))).toEqual([
            { seat: 0, bot: false, accountId: aliceId },
            { seat: 1, bot: true, accountId: undefined },
        ]);

        // 2. sameBp：同开局设置、同先后手、同 BP 搭配（直接进入放初始工坊）
        const rBp = await api<{ code: string; mode: string }>("POST", "/api/games/RMT01/rematch", aliceToken, { mode: "sameBp" });
        expect(rBp.status).toBe(200);
        const bpSaved = store.load(rBp.data.code)!;
        expect(bpSaved.seed).toBe(seed);
        expect(bpSaved.moves).toHaveLength(moves.length);
        // 核对各玩家派系和颜色与原局完全一致
        let replayState = createGame(bpSaved.options, bpSaved.seed, bpSaved.contractVersion);
        for (const m of bpSaved.moves) replayState = applyMove(replayState, m.seat, m.move).state;
        expect(replayState.turnOrder).toEqual(state.turnOrder);
        expect(replayState.players.map((p) => ({ f: p.faction, t: p.planning, pal: p.palaceTile, bon: p.bonusTile })))
            .toEqual(state.players.map((p) => ({ f: p.faction, t: p.planning, pal: p.palaceTile, bon: p.bonusTile })));
        expect(replayState.pending[0]?.kind).not.toBe("draftPick");
    });

    it("收录热局、展示最高分与先后手颜色派系、玩家以相同 BP 开局并刷新最高分、管理员取消收录与查看收录记录", async () => {
        const opts: SetupOptions = {
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake" },
            expansion: false,
            ships: false,
        };
        const seed = "hot-game-seed-2";
        const { state: endedState, moves } = playToBpDone(opts, seed, false);
        expect(endedState.phase).toBe("ended");
        const seats: SavedSeat[] = [
            { seat: 0, nickname: "AliceHot", seatToken: "tok-a2", accountId: aliceId, host: true },
            { seat: 1, nickname: "AI+ 1", seatToken: "", bot: true, ai: true, plus: true },
        ];
        store.createGame("HOT01", opts, seed, seats, false, true, 3);
        moves.forEach((m, i) => store.appendMove("HOT01", i + 1, m.seat, m.move));
        recordGameOutcome("HOT01", endedState.version, outcomeFromState(endedState, seats, 2));

        // 陌生玩家 Bob 不能收录 Alice 的局
        const bobCurate = await api<{ error: string }>("POST", "/api/hot-games/HOT01/curate", bobToken);
        expect(bobCurate.status).toBe(403);

        // Alice 收录自己的对局
        const aliceCurate = await api<{ ok: true }>("POST", "/api/hot-games/HOT01/curate", aliceToken);
        expect(aliceCurate.status).toBe(200);

        // 公开列表无需登录即可读取，包含最高分、先后手颜色派系（按开局先后手顺序）
        const initialTurnOrder = createGame(opts, seed, CONTRACT_VERSION).turnOrder;
        const listRes = await api<HotGameListResponse>("GET", "/api/hot-games");
        expect(listRes.status).toBe(200);
        const item = listRes.data.games.find((g) => g.code === "HOT01");
        expect(item).toBeDefined();
        expect(item!.lineup).toHaveLength(2);
        expect(item!.lineup[0].order).toBe(1);
        expect(item!.lineup[0].seat).toBe(initialTurnOrder[0]);
        expect(item!.lineup[0].planning).toBe(endedState.players[initialTurnOrder[0]].planning);
        expect(item!.lineup[0].faction).toBe(endedState.players[initialTurnOrder[0]].faction);
        const aliceFinalScore = endedState.finalScores!.find((f) => f.seat === 0)!.total;
        expect(item!.bestScore).toBe(aliceFinalScore);
        expect(item!.bestGameCode).toBe("HOT01");

        // Bob 从热局重放选择第 2 顺位开一局（同设置、同先后手、同 BP 搭配）
        const startRes = await api<{ code: string; seat: number }>("POST", "/api/hot-games/HOT01/start", bobToken, {
            turnPosition: 1,
            botKind: "plus",
        });
        expect(startRes.status).toBe(200);
        expect(startRes.data.seat).toBe(initialTurnOrder[1]);
        const challengeSaved = store.load(startRes.data.code)!;
        expect(store.hotSourceOf(startRes.data.code)).toBe("HOT01");
        // 验证新局直接从放初始工坊开始且拥有完全相同的开局先后手与 BP 搭配
        let challengeState = createGame(challengeSaved.options, challengeSaved.seed, challengeSaved.contractVersion);
        for (const m of challengeSaved.moves) challengeState = applyMove(challengeState, m.seat, m.move).state;
        expect(challengeState.turnOrder).toEqual(initialTurnOrder);
        expect(challengeState.players.map((p) => p.faction)).toEqual(endedState.players.map((p) => p.faction));
        expect(challengeState.pending[0]?.kind).not.toBe("draftPick");

        // 模拟 Bob 在挑战局里打出更高的终局分数 -> 自动刷新 HOT01 的最高分数
        const higherScore = aliceFinalScore + 50;
        const fakeEnded: GameState = {
            ...challengeState,
            phase: "ended",
            finalScores: challengeState.players.map((p) => ({
                seat: p.seat,
                inGame: p.seat === startRes.data.seat ? higherScore : 50,
                area: 0,
                science: 0,
                resources: 0,
                total: p.seat === startRes.data.seat ? higherScore : 50,
                breakdown: {},
            })),
        };
        updateHotGameScoreFromEnded(startRes.data.code, fakeEnded, accounts);
        const listAfter = await api<HotGameListResponse>("GET", "/api/hot-games");
        const updated = listAfter.data.games.find((g) => g.code === "HOT01")!;
        expect(updated.bestScore).toBe(higherScore);
        expect(updated.bestGameCode).toBe(startRes.data.code);
        expect(updated.bestPlayerName).toBe("BobHot");
        expect(updated.bestSeat).toBe(startRes.data.seat);
        expect(updated.playCount).toBe(1);

        // 其他玩家（如 Alice，并未参与 Bob 的挑战局）也可以直接读取最高分玩家的对局进行回放
        const bestReplayRes = await api<{ code: string; moves: unknown[] }>("GET", `/api/games/${updated.bestGameCode}`, aliceToken);
        expect(bestReplayRes.status).toBe(200);
        expect(bestReplayRes.data.code).toBe(startRes.data.code);

        // 普通玩家不能取消收录，也不能看收录记录
        expect((await api("DELETE", "/api/hot-games/HOT01", aliceToken)).status).toBe(403);
        expect((await api("GET", "/api/admin/hot-games/logs", aliceToken)).status).toBe(403);

        // 管理员取消收录并查看收录记录
        expect((await api("DELETE", "/api/hot-games/HOT01", adminToken)).status).toBe(200);
        const logsRes = await api<HotGameLogsResponse>("GET", "/api/admin/hot-games/logs", adminToken);
        expect(logsRes.status).toBe(200);
        const hot01Logs = logsRes.data.logs.filter((l) => l.code === "HOT01");
        expect(hot01Logs.map((l) => l.action)).toEqual(["uncurate", "curate"]);
        expect(hot01Logs[0].byName).toBe("AdminHot");
        expect(hot01Logs[1].byName).toBe("AliceHot");
    });
});
