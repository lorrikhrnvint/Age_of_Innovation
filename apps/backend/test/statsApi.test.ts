// 公开数据统计接口（src/statsApi.ts）集成测试：
//  1. 未登录访客即可访问 GET /api/stats/public
//  2. 仅包含已打完（status === "ended"）的对局；进行中、已弃局、坏存档均不计入
//  3. 严格脱敏：不泄露玩家昵称、账户编号、座位令牌、自制派系图哈希与能力源码；禁旁观的对局隐去 code
//  4. 准确区分座位类型 human / ai（不含无视资源或轨道的随机电脑） / random，以及 DIY 宫殿、民间派系版本链与持久化缓存
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import {
    applyMove, createGame, getLegalMoves, pickRandomMove,
    type GameState, type Json, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { emptyRecord, normalizeRecord, recordId, registerRecord } from "@aoi/community";
import { GameStore, type SavedSeat } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";
import { clearStatsMemoryCache, recordEndedGameStats, statsRoutes, type PublicStatsResponse } from "../src/statsApi.js";

const actingSeat = (state: GameState): Seat => state.pending[0]?.seat ?? state.turn!.seat;

/** 用引擎把一局完整打到终局（finalScores !== null）并写入存档 */
function playFullGameToStore(
    gameStore: GameStore,
    code: string,
    options: SetupOptions,
    seats: SavedSeat[],
    allowSpectate = true,
): GameState {
    const seed = `stats-${code}`;
    for (const rec of options.customFactions ?? []) registerRecord(rec);
    gameStore.createGame(code, options, seed, seats, allowSpectate);
    let state = createGame(options, seed);
    let seq = 0;
    while (state.finalScores === null && seq < 2000) {
        const seat = actingSeat(state);
        const legal = getLegalMoves(state, seat);
        const move = pickRandomMove(state, legal);
        state = applyMove(state, seat, move).state;
        seq++;
        gameStore.appendMove(code, seq, seat, move);
    }
    expect(state.finalScores).not.toBeNull();
    return state;
}

describe("公开数据统计接口 /api/stats/public", () => {
    const memStore = new GameStore(":memory:");
    const memAccounts = new AccountStore(memStore);
    let server: Server;
    let base = "";

    const authorAcc = memAccounts.create("creator@stats.test", "工坊作者甲", "hash");

    // 构造一个经历两版迭代并已收录的民间派系（带 art 以便验证未登录抹除 art、登录保留 art）
    const fakeBoard = `${"a".repeat(64)}.webp`;
    const v1Rec = normalizeRecord({ ...emptyRecord("星辰学者"), start: { coins: 2 }, art: { board: fakeBoard, avatar: { x: 0.5, y: 0.5 } } });
    const v1Id = recordId(v1Rec);
    const v2Rec = normalizeRecord({ ...emptyRecord("星辰学者"), start: { coins: 4 }, art: { board: fakeBoard, avatar: { x: 0.5, y: 0.5 } } });
    const v2Id = recordId(v2Rec);

    beforeAll(async () => {
        memStore.saveFaction(v1Id, v1Rec, "初版名", undefined, { owner: authorAcc.id, adopted: false, readopt: false });
        memStore.saveFaction(v2Id, v2Rec, "二版名", v1Id, { owner: authorAcc.id, adopted: true, readopt: false });

        // 1. 已完结的 DIY 宫殿 + 民间派系 + 真人 & NN-Base 对局（允许旁观）
        playFullGameToStore(
            memStore,
            "END01",
            {
                playerCount: 2,
                mapId: "aoi-small",
                setupMode: { kind: "draft", order: "snake", all: true },
                diyBalance: true,
                diyTiles: true,
                communityFactions: [v1Id],
                communityPalaces: [21, 35],
                customFactions: [v1Rec as unknown as Json],
            },
            [
                { seat: 0, nickname: "机密真名Alice", seatToken: "secret-tok-alice", accountId: authorAcc.id, host: true },
                { seat: 1, nickname: "NN-Base 1", seatToken: "", bot: true, ai: true, nnBase: true },
            ],
            true,
        );

        // 2. 已完结的不允许旁观对局（含开启无视轨道的早期随机电脑）
        playFullGameToStore(
            memStore,
            "END02",
            {
                playerCount: 2,
                mapId: "aoi-small",
                setupMode: { kind: "sets" },
                bots: [{ seat: 1, freeTracks: true }],
            },
            [
                { seat: 0, nickname: "机密真名Bob", seatToken: "secret-tok-bob", host: true },
                { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
            ],
            false,
        );

        // 3. 未打完的对局（走了 8 步）：不应出现在统计结果里
        const playOpts: SetupOptions = { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } };
        memStore.createGame("PLAY1", playOpts, "seed-play1", [
            { seat: 0, nickname: "Carol", seatToken: "secret-tok-carol", host: true },
            { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
        ]);
        let st = createGame(playOpts, "seed-play1");
        for (let i = 1; i <= 8; i++) {
            const s = actingSeat(st);
            const mv = pickRandomMove(st, getLegalMoves(st, s));
            st = applyMove(st, s, mv).state;
            memStore.appendMove("PLAY1", i, s, mv);
        }

        const app = express();
        statsRoutes(app, memStore, memAccounts, false);
        server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    it("未登录即可拉取，仅含完结局且严格脱敏，正确识别 human / ai / random 与民间版本链", async () => {
        const res = await fetch(`${base}/api/stats/public`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as PublicStatsResponse;
        const rawText = JSON.stringify(body);

        // 严格脱敏校验（未登录时不暴露 art.board 哈希）
        expect(rawText).not.toContain("secret-tok-");
        expect(rawText).not.toContain("机密真名");
        expect(rawText).not.toContain(authorAcc.id);
        expect(rawText).not.toContain(fakeBoard);
        expect(rawText).not.toContain("END02"); // 禁旁观局不暴露房间码
        expect(rawText).not.toContain("PLAY1"); // 未完结局不计入

        // 登录后请求返回完整 art 信息以便前端渲染自制派系板缩略图
        const sessionToken = memAccounts.startSession(authorAcc.id);
        const authedBody = (await (await fetch(`${base}/api/stats/public`, {
            headers: { [SESSION_HEADER]: sessionToken },
        })).json()) as PublicStatsResponse;
        expect(JSON.stringify(authedBody)).toContain(fakeBoard);

        // 仅 2 局已完结对局
        expect(body.games).toHaveLength(2);
        const g1 = body.games.find((g) => g.code === "END01")!;
        const g2 = body.games.find((g) => g.code === null)!;
        expect(g1).toBeDefined();
        expect(g2).toBeDefined();

        // 开关与候选池校验
        expect(g1.switches.diyPalaces).toBe(true);
        expect(g1.switches.community).toBe(true);
        expect(g1.pool.palaces).toEqual(expect.arrayContaining([21, 35]));
        expect(g1.pool.factions).toContain(v1Id);

        // 座位类型校验：END01 0号位 human、1号位 ai(nnBase)；END02 1号位 random
        expect(g1.seats[0].kind).toBe("human");
        expect(g1.seats[1].kind).toBe("ai");
        expect(g1.seats[1].aiTier).toBe("nnBase");
        expect(g2.seats[0].kind).toBe("human");
        expect(g2.seats[1].kind).toBe("random");

        // 终局分五维拆解之和等于总分
        for (const g of body.games) {
            for (const s of g.seats) {
                const bdSum = s.breakdown.game + s.breakdown.area + s.breakdown.secondArea +
                    s.breakdown.science + s.breakdown.resources + s.breakdown.chrono;
                expect(bdSum).toBe(s.total);
            }
        }

        // 民间派系版本链：v1 的 latestId 指向已收录的 v2，且作者使用账户当前昵称
        const f1 = body.factions.find((f) => f.id === v1Id)!;
        const f2 = body.factions.find((f) => f.id === v2Id)!;
        expect(f1.latestId).toBe(v2Id);
        expect(f2.latestId).toBe(v2Id);
        expect(f2.adopted).toBe(true);
        expect(f1.author).toBe("工坊作者甲");

        // SQLite 持久化缓存已写入，删除对局后自动从统计移除
        const cachedRows = memStore.db.prepare("SELECT COUNT(*) AS n FROM game_stats_cache").get() as { n: number };
        expect(cachedRows.n).toBe(3);

        memStore.deleteGame("END02");
        const afterDel = (await (await fetch(`${base}/api/stats/public`)).json()) as PublicStatsResponse;
        expect(afterDel.games).toHaveLength(1);
        expect(afterDel.games[0].code).toBe("END01");
    });

    it("进行中对局已知状态时跳过重放；终局写穿透后模拟重启零重放命中缓存", async () => {
        // 1. 模拟 GameRoom 实时推进的一局未完结对局（带 outcome_steps === steps 且 outcome_status === 'playing'）
        const liveOpts: SetupOptions = { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } };
        memStore.createGame("LIVE1", liveOpts, "seed-live1", [
            { seat: 0, nickname: "Dave", seatToken: "secret-tok-dave", host: true },
            { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
        ]);
        let st = createGame(liveOpts, "seed-live1");
        for (let i = 1; i <= 5; i++) {
            const s = actingSeat(st);
            const mv = pickRandomMove(st, getLegalMoves(st, s));
            st = applyMove(st, s, mv).state;
            memStore.appendMove("LIVE1", i, s, mv);
        }
        memStore.saveOutcome("LIVE1", 5, "playing", JSON.stringify({ status: "playing" }));

        const loadSpy = vi.spyOn(memStore, "load");
        try {
            const body1 = (await (await fetch(`${base}/api/stats/public`)).json()) as PublicStatsResponse;
            expect(body1.games.some((g) => g.code === "LIVE1")).toBe(false);
            // 已知 playing 且步数一致：不调用 store.load 重放
            expect(loadSpy).not.toHaveBeenCalled();

            // 再推进 2 步并同步写穿透 outcome_steps = 7，仍应零重放跳过
            for (let i = 6; i <= 7; i++) {
                const s = actingSeat(st);
                const mv = pickRandomMove(st, getLegalMoves(st, s));
                st = applyMove(st, s, mv).state;
                memStore.appendMove("LIVE1", i, s, mv);
            }
            memStore.saveOutcome("LIVE1", 7, "playing", JSON.stringify({ status: "playing" }));
            await fetch(`${base}/api/stats/public`);
            expect(loadSpy).not.toHaveBeenCalled();
        } finally {
            loadSpy.mockRestore();
        }

        // 2. 新打完一局后立刻调用 recordEndedGameStats 写穿透，清空内存缓存模拟重启，拉取公开统计应零重放直接命中
        playFullGameToStore(
            memStore,
            "END03",
            { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } },
            [
                { seat: 0, nickname: "Eve", seatToken: "secret-tok-eve", host: true },
                { seat: 1, nickname: "AI 1", seatToken: "", bot: true, ai: true },
            ],
            true,
        );
        expect(recordEndedGameStats(memStore, "END03")).toBe(true);

        clearStatsMemoryCache(memStore);
        const restartLoadSpy = vi.spyOn(memStore, "load");
        try {
            const afterRestart = (await (await fetch(`${base}/api/stats/public`)).json()) as PublicStatsResponse;
            expect(afterRestart.games.some((g) => g.code === "END03")).toBe(true);
            expect(restartLoadSpy).not.toHaveBeenCalled();
        } finally {
            restartLoadSpy.mockRestore();
        }
    });
});
