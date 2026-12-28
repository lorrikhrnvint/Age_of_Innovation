// 管理员看的对局（src/admin.ts）和自己的对局（src/gamesApi.ts，M8-3）。
// 测试时存档在内存里（store.ts），直接往里写几局，再像浏览器一样用 HTTP 去要。
//
// 不用 @colyseus/testing 的 boot()：它不管传什么端口都开在 2568，和 GameRoom.test.ts 同时跑（vitest 默认几个测试文件并行）
// 会撞端口，后开的那个启动失败。这两个接口只是普通的 express 路由，所以单独开一个只挂它们的小服务，端口让系统随便给
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { applyMove, clearFactions, createGame, getLegalMoves, pickRandomMove, type GameState, type Json, type Move, type Seat, type SetupOptions } from "@aoi/engine/aoi";
import { emptyRecord, normalizeRecord, recordId, registerCommunity, registerRecord } from "@aoi/community";
import { adminRoutes, clearOutcomeMemoryCache, type AdminGame, type AdminGameList } from "../src/admin.js";
import { store } from "../src/rooms/store.js";
import { accounts } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";
import { gamesRoutes, type MyGameList } from "../src/gamesApi.js";
import { globalChatRoutes, type GlobalChatList, type GlobalChatPostReply } from "../src/globalChatApi.js";

/** 管理员、两个普通账户（服务器用的那份内存存档里） */
const adminAccount = accounts.create("admin@games.test", "管理员甲", "h");
accounts.setAdmin(adminAccount.id, true);
const alice = accounts.create("alice@games.test", "Alice", "h");
const bob = accounts.create("bob@games.test", "Bob", "h");
const as = {
    admin: { [SESSION_HEADER]: accounts.startSession(adminAccount.id) },
    alice: { [SESSION_HEADER]: accounts.startSession(alice.id) },
    bob: { [SESSION_HEADER]: accounts.startSession(bob.id) },
    nobody: {},
};

const actingSeat = (state: GameState): Seat => state.pending[0]?.seat ?? state.turn!.seat;

/** 存一局：开局，再随便走 steps 步（每一步都是引擎说能走的） */
function saveGame(code: string, steps: number, extraMove?: { seat: Seat; move: Move }) {
    const options: SetupOptions = { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } };
    const seed = `admin-${code}`;
    store.createGame(code, options, seed, [
        { seat: 0, nickname: "Alice", seatToken: `secret-${code}-0`, host: true },
        { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
    ]);
    let state = createGame(options, seed);
    for (let i = 1; i <= steps; i++) {
        const seat = actingSeat(state);
        const move = pickRandomMove(state, getLegalMoves(state, seat));
        state = applyMove(state, seat, move).state;
        store.appendMove(code, i, seat, move);
    }
    if (extraMove) store.appendMove(code, steps + 1, extraMove.seat, extraMove.move);
}

describe("管理页接口", () => {
    let server: Server;
    let base = "";
    /** 发一个请求（默认带着管理员的登录令牌），返回状态码和 JSON */
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.admin) => {
        const res = await fetch(base + path, {
            method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() as unknown };
    };
    const get = (path: string, headers?: Record<string, string>) => call("GET", path, undefined, headers);

    beforeAll(async () => {
        const app = express();
        adminRoutes(app);
        gamesRoutes(app);
        globalChatRoutes(app);
        server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        saveGame("ADMA1", 12);
        // 第 6 步是一条引擎不认的指令（相当于规则改过以后的旧存档）
        saveGame("ADMB2", 5, { seat: 0, move: { t: "endTurn" } });
    });
    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    it("列表：每一局的座位、步数、重放结果，不带座位令牌", async () => {
        const { data } = await get("/api/admin/games");
        const list = data as AdminGameList;
        const a = list.games.find((g) => g.code === "ADMA1")!;
        expect(a.steps).toBe(12);
        expect(a.seats).toEqual([{ seat: 0, nickname: "Alice", host: true }, { seat: 1, nickname: "电脑 1", bot: true }]);
        expect(a.outcome.status).toBe("playing");
        expect(a.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        expect(JSON.stringify(list)).not.toContain("secret-");

        const b = list.games.find((g) => g.code === "ADMB2")!;
        expect(b.outcome.status).toBe("broken");
        expect(b.outcome.brokenAt).toBe(6);
    });

    it("同一局多走了一步，列表里的结果跟着更新", async () => {
        const before = ((await get("/api/admin/games")).data as AdminGameList).games.find((g) => g.code === "ADMA1")!;
        const saved = store.load("ADMA1")!;
        let state = createGame(saved.options, saved.seed);
        for (const { seat, move } of saved.moves) state = applyMove(state, seat, move).state;
        const seat = actingSeat(state);
        store.appendMove("ADMA1", 13, seat, pickRandomMove(state, getLegalMoves(state, seat)));

        const after = ((await get("/api/admin/games")).data as AdminGameList).games.find((g) => g.code === "ADMA1")!;
        expect(after.steps).toBe(before.steps + 1);
        expect(after.lastMoveAt).not.toBeNull();
    });

    it("单局：开局设置、种子、每一步，不带座位令牌", async () => {
        const { data } = await get("/api/admin/games/adma1");   // 小写也认
        const game = data as AdminGame;
        expect(game.code).toBe("ADMA1");
        expect(game.seed).toBe("admin-ADMA1");
        expect(game.moves.length).toBe(13);
        expect(JSON.stringify(game)).not.toContain("secret-");
    });

    it("带自制派系的局：照存档里的快照登记了再重放；快照坏了的那一局标成重放不了，别的局照常列出来", async () => {
        const record = normalizeRecord({ ...emptyRecord("沙漠商队"), start: { coins: 2 } });
        const id = recordId(record);
        const options = (customFactions: Json[]): SetupOptions => ({
            playerCount: 2, mapId: "aoi-small", setupMode: { kind: "draft", order: "snake", all: true }, communityFactions: [id], customFactions,
        });
        const seats = [{ seat: 0, nickname: "Alice", seatToken: "secret-x-0", host: true }, { seat: 1, nickname: "Bob", seatToken: "secret-x-1" }];
        store.createGame("ADMC3", options([record as unknown as Json]), "admin-ADMC3", seats);
        // 快照里的记录现在的清单不认（相当于以后清单改了）
        store.createGame("ADMD4", options([{ ...record, abilities: [{ item: "nope", params: {} }] } as unknown as Json]), "admin-ADMD4", seats);
        // 服务器刚重启：这个派系还没登记过
        clearFactions();
        registerCommunity();

        const { status, data } = await get("/api/admin/games");
        expect(status).toBe(200);
        const list = data as AdminGameList;
        expect(list.games.find((g) => g.code === "ADMC3")!.outcome).toMatchObject({ status: "playing", round: 0, phase: "setup" });
        const broken = list.games.find((g) => g.code === "ADMD4")!.outcome;
        expect(broken).toMatchObject({ status: "broken", brokenAt: 0, factions: [null, null], scores: [null, null] });
        expect(broken.error).toContain("不合法");
        expect(list.games.find((g) => g.code === "ADMA1")!.outcome.status).toBe("playing");
        // 单局存档里带着快照，前端回放时照它登记
        expect(((await get("/api/admin/games/ADMC3")).data as AdminGame).options.customFactions).toEqual([record]);
    });

    it("自制派系的名字：列表里按座位带着这一局快照里的名字（网页没登记过这些派系，靠它显示名字）；官方派系是 null", async () => {
        const desert = normalizeRecord({ ...emptyRecord("沙漠商队"), start: { coins: 2 } });
        const snow = normalizeRecord({ ...emptyRecord("雪山矿工"), start: { coins: 3 } });
        const ids = [recordId(desert), recordId(snow)];
        const options: SetupOptions = {
            playerCount: 2, mapId: "aoi-small", setupMode: { kind: "draft", order: "snake", all: true }, communityFactions: ids,
            customFactions: [desert as unknown as Json, snow as unknown as Json],
        };
        store.createGame("ADME5", options, "admin-ADME5", [
            { seat: 0, nickname: "Alice", seatToken: "secret-e-0", host: true }, { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
        ]);
        // 走到两个座位都选了派系：能选自制派系的时候就选自制派系
        clearFactions();
        registerCommunity();
        for (const record of [desert, snow]) registerRecord(record);
        let state = createGame(options, "admin-ADME5");
        const chosen = (s: GameState) => s.players.length === 2 && s.players.every((p) => p.faction !== null);
        for (let step = 1; step <= 80 && !chosen(state); step++) {
            const seat = actingSeat(state);
            const legal = getLegalMoves(state, seat);
            const move = legal.find((m) => ids.some((id) => JSON.stringify(m).includes(id))) ?? pickRandomMove(state, legal);
            state = applyMove(state, seat, move).state;
            store.appendMove("ADME5", step, seat, move);
        }
        const picked = state.players.map((p) => p.faction);
        expect([...picked].sort()).toEqual([...ids].sort());
        // 服务器刚重启：这两个派系都还没登记过，名字只能从这一局的快照里来
        clearFactions();
        registerCommunity();

        const list = (await get("/api/admin/games")).data as AdminGameList;
        const e = list.games.find((g) => g.code === "ADME5")!;
        expect(e.outcome.factions).toEqual(picked);
        expect(e.outcome.names).toEqual(picked.map((id) => (id === ids[0] ? "沙漠商队" : "雪山矿工")));
        // 官方派系的局：都是 null
        const official = list.games.find((g) => g.code === "ADMA1")!.outcome;
        expect(official.factions.every((f) => f !== null && !f.startsWith("u-"))).toBe(true);
        expect(official.names).toEqual([null, null]);
        // 我的对局用的是同一份（座位按名字归到 Alice 的账户下）
        accounts.claimSeats(alice);
        const mine = (await get("/api/games/mine", as.alice)).data as MyGameList;
        expect(mine.games.find((g) => g.code === "ADME5")?.outcome.names).toEqual(e.outcome.names);
    });

    it("列表包含开局设置开关（船扩、第 2 终局计分、DIY 板块、自选官方派系禁用名单等）", async () => {
        const opts: SetupOptions = {
            playerCount: 3,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "reverseSnake", all: true },
            ships: true,
            secondFinalScore: true,
            expansion: true,
            enhanced: true,
            diyBalance: true,
            diyTiles: true,
            excludedFactions: ["goblins", "felines"],
        };
        store.createGame("ADMSW", opts, "admin-ADMSW", [
            { seat: 0, nickname: "Alice", seatToken: "secret-sw-0", host: true },
            { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
            { seat: 2, nickname: "电脑 2", seatToken: "", bot: true },
        ]);
        accounts.claimSeats(alice);

        const all = ((await get("/api/admin/games")).data as AdminGameList).games.find((g) => g.code === "ADMSW")!;
        expect(all.options).toMatchObject({
            playerCount: 3,
            mapId: "aoi-base",
            ships: true,
            secondFinalScore: true,
            expansion: true,
            enhanced: true,
            diyBalance: true,
            diyTiles: true,
            excludedFactions: ["goblins", "felines"],
        });

        const mine = ((await get("/api/games/mine", as.alice)).data as MyGameList).games.find((g) => g.code === "ADMSW")!;
        expect(mine.options.excludedFactions).toEqual(["goblins", "felines"]);
        expect(mine.options.ships).toBe(true);
        expect(mine.options.secondFinalScore).toBe(true);
    });

    it("没有这一局：404", async () => {
        expect((await get("/api/admin/games/NOPE9")).status).toBe(404);
    });

    it("只有管理员能看所有对局：没登录 401，普通账户 403", async () => {
        expect((await get("/api/admin/games", as.nobody)).status).toBe(401);
        expect((await get("/api/admin/games", as.alice)).status).toBe(403);
        expect((await get("/api/admin/games/ADMA1", as.alice)).status).toBe(403);
    });
});

describe("对局挂到账户下（M8-3）", () => {
    let server: Server;
    let base = "";
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.alice) => {
        const res = await fetch(base + path, {
            method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() as Record<string, unknown> };
    };
    const mine = async (headers = as.alice) => ((await call("GET", "/api/games/mine", undefined, headers)).data as unknown as MyGameList).games;
    /** 存一局只有座位、没走过的：seats 是名字，"电脑"开头的是电脑；第一个是房主 */
    const saveSeats = (code: string, names: string[]) => store.createGame(code, { playerCount: names.length, mapId: "aoi-small", setupMode: { kind: "sets" } } as SetupOptions, `s-${code}`,
        names.map((n, seat) => (n.startsWith("电脑") ? { seat, nickname: n, seatToken: "", bot: true } : { seat, nickname: n, seatToken: `tok-${code}-${seat}-aaaaaaaa`, ...(seat === 0 ? { host: true } : {}) })));

    beforeAll(async () => {
        const app = express();
        adminRoutes(app);
        gamesRoutes(app);
        globalChatRoutes(app);
        server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    it("按名字认领老对局：不分大小写、全角半角；同一局两个座位同名的不认领；已经归人的不动；一局只认一个座位", () => {
        saveSeats("NAMA1", ["ａｌｉｃｅ", "电脑 1"]);
        saveSeats("NAMB2", ["Alice", "Alice"]);
        saveSeats("NAMC3", ["Alice", "Carol"]);
        store.setSeatAccount("NAMC3", 0, bob.id, "admin");
        const claimed = accounts.claimSeats(alice);
        expect(claimed).toContain("NAMA1");
        expect(claimed).not.toContain("NAMB2");
        expect(claimed).not.toContain("NAMC3");
        expect(store.seatOf("NAMA1", alice.id)).toBe(0);
        expect(store.gamePlayers("NAMA1")[0].how).toBe("name");
    });

    it("凭座位令牌认领：令牌优先，按名字归给别人的座位挪过来；登录着坐下的、管理员指的不动；令牌不对不认", async () => {
        saveSeats("TOKA1", ["Bob", "Zed"]);
        store.setSeatAccount("TOKA1", 1, alice.id, "name");   // 假装 Alice 按名字拿到了座位 2
        // Bob 凭令牌认领座位 1；Alice 凭令牌认领她真正坐过的座位 2（本来就是她的）
        expect((await call("POST", "/api/account/claim-seats", { seats: [{ code: "toka1", seatToken: "tok-TOKA1-0-aaaaaaaa" }, { code: "TOKA1", seatToken: "不对" }] }, as.bob)).data).toEqual({ claimed: ["TOKA1"] });
        expect(store.seatOf("TOKA1", bob.id)).toBe(0);
        // 座位 2 是 Alice 按名字拿的：Bob 拿着座位 2 的令牌，令牌优先……但 Bob 在这一局已经有座位了，不动
        expect((await call("POST", "/api/account/claim-seats", { seats: [{ code: "TOKA1", seatToken: "tok-TOKA1-1-aaaaaaaa" }] }, as.bob)).data).toEqual({ claimed: [] });
        // 换成一个没座位的人拿着座位 2 的令牌：从 Alice（按名字）那里挪过来
        const carol = accounts.create("carol@games.test", "Carol2", "h");
        const asCarol = { [SESSION_HEADER]: accounts.startSession(carol.id) };
        expect((await call("POST", "/api/account/claim-seats", { seats: [{ code: "TOKA1", seatToken: "tok-TOKA1-1-aaaaaaaa" }] }, asCarol)).data).toEqual({ claimed: ["TOKA1"] });
        expect(store.seatOf("TOKA1", carol.id)).toBe(1);
        expect(store.seatOf("TOKA1", alice.id)).toBeNull();
        // 座位 1 是 Bob 凭令牌拿的：别人拿着令牌也挪不走
        expect((await call("POST", "/api/account/claim-seats", { seats: [{ code: "TOKA1", seatToken: "tok-TOKA1-0-aaaaaaaa" }] }, as.alice)).data).toEqual({ claimed: [] });
        expect((await call("POST", "/api/account/claim-seats", { seats: [] }, as.nobody)).status).toBe(401);
    });

    it("我的对局：只列自己坐过的，带着我坐哪、能不能弃局、能不能删；隐藏只影响自己", async () => {
        saveSeats("MYGA1", ["Alice", "电脑 1"]);
        saveSeats("MYGB2", ["Bob", "Alice"]);
        accounts.claimSeats(alice);
        accounts.claimSeats(bob);
        const list = await mine();
        const solo = list.find((g) => g.code === "MYGA1")!;
        const duo = list.find((g) => g.code === "MYGB2")!;
        expect(solo).toMatchObject({ mySeat: 0, humans: 1, canAbandon: true, canDelete: true, hidden: false, live: false });
        expect(duo).toMatchObject({ mySeat: 1, humans: 2, canAbandon: false, canDelete: false });   // 多人局：房主是 Bob
        expect((await mine(as.bob)).find((g) => g.code === "MYGB2")).toMatchObject({ canAbandon: true, canDelete: false });
        expect(list.some((g) => g.code === "NAMB2")).toBe(false);
        expect(list.every((g) => g.seats.some((s) => s.accountId === alice.id && s.account === "Alice"))).toBe(true);
        // 隐藏：自己的列表里标着隐藏，Bob 那边不受影响
        expect((await call("POST", "/api/games/MYGB2/hide", { hidden: true })).status).toBe(200);
        expect((await mine()).find((g) => g.code === "MYGB2")!.hidden).toBe(true);
        expect((await mine(as.bob)).find((g) => g.code === "MYGB2")!.hidden).toBe(false);
        expect((await call("POST", "/api/games/NAMB2/hide", { hidden: true })).status).toBe(404);
    });

    it("弃局：一个真人的局自己能弃；多人局只有房主；弃了以后不能再弃并记录弃局原因", async () => {
        expect((await call("POST", "/api/games/MYGB2/abandon")).data).toEqual({ error: "多人局只有房主能弃局" });
        expect((await call("POST", "/api/games/MYGB2/abandon", undefined, as.bob)).status).toBe(200);
        const abandoned = (await mine()).find((g) => g.code === "MYGB2")!;
        expect(abandoned.abandonedAt).toMatch(/Z$/);
        expect(abandoned.abandonReason).toBe("manual");
        expect((await call("POST", "/api/games/MYGB2/abandon", undefined, as.bob)).status).toBe(409);
    });

    it("等待中的房间：/api/games/mine 返回房主创建与已加入的等待房间，房主可经 /api/waiting/:code/abandon 主动弃局", async () => {
        const now = Date.now();
        store.upsertWaitingRoom({
            code: "WTG01",
            hostAccountId: alice.id,
            hostNickname: alice.nickname,
            openRoom: true,
            allowSpectate: true,
            keptOpen: true,
            maxPlayers: 4,
            seats: [
                { seat: 0, nickname: alice.nickname, seatToken: "tok-wtg-0", accountId: alice.id, host: true },
                { seat: 1, nickname: bob.nickname, seatToken: "tok-wtg-1", accountId: bob.id },
            ],
            setup: { maxPlayers: 4, mapId: "aoi-base", setupMode: "sets" },
            startConfig: { setupMode: "sets" },
            createdAt: new Date(now).toISOString(),
            expiresAt: new Date(now + 7 * 86400 * 1000).toISOString(),
            updatedAt: new Date(now).toISOString(),
        });

        const aliceMine = (await call("GET", "/api/games/mine", undefined, as.alice)).data as unknown as MyGameList;
        const bobMine = (await call("GET", "/api/games/mine", undefined, as.bob)).data as unknown as MyGameList;
        expect(aliceMine.waiting.find((w) => w.code === "WTG01")).toMatchObject({ code: "WTG01", isHost: true, canAbandon: true, status: "waiting" });
        expect(bobMine.waiting.find((w) => w.code === "WTG01")).toMatchObject({ code: "WTG01", isHost: false, canAbandon: false, status: "waiting" });

        // 非房主不能关闭等待房间；房主可以关闭并标记 manual
        expect((await call("POST", "/api/waiting/WTG01/abandon", undefined, as.bob)).status).toBe(403);
        expect((await call("POST", "/api/waiting/WTG01/abandon", undefined, as.alice)).status).toBe(200);
        const after = (await call("GET", "/api/games/mine", undefined, as.alice)).data as unknown as MyGameList;
        expect(after.waiting.find((w) => w.code === "WTG01")).toMatchObject({ code: "WTG01", status: "abandoned", abandonReason: "manual", canAbandon: false });
    });

    it("删除：一个真人的局自己能删；多人局只有管理员；删了就没了", async () => {
        expect((await call("DELETE", "/api/games/MYGB2", undefined, as.bob)).status).toBe(403);
        expect((await call("DELETE", "/api/games/MYGA1", undefined, as.bob)).status).toBe(403);   // 不是他的
        expect((await call("DELETE", "/api/games/MYGA1")).status).toBe(200);
        expect(store.has("MYGA1")).toBe(false);
        expect(store.gamePlayers("MYGA1")).toEqual([]);
        expect((await call("DELETE", "/api/games/MYGB2", undefined, as.admin)).status).toBe(200);
    });

    it("看一局的存档：座位上的人、管理员能看；允许旁观的局登录的人都能看；没登录不行", async () => {
        saveSeats("SEEA1", ["Bob", "电脑 1"]);
        expect((await call("GET", "/api/games/SEEA1")).status).toBe(200);   // 默认允许旁观
        store.setAllowSpectate("SEEA1", false);   // 房主在开局设置里关了旁观（M8-4）
        expect((await call("GET", "/api/games/SEEA1")).status).toBe(403);
        accounts.claimSeats(bob);
        expect((await call("GET", "/api/games/SEEA1", undefined, as.bob)).status).toBe(200);
        expect((await call("GET", "/api/games/SEEA1", undefined, as.admin)).status).toBe(200);
        expect((await call("GET", "/api/games/SEEA1", undefined, as.nobody)).status).toBe(401);
    });

    it("开局时选的允许旁观存进存档（M8-4）：不写是允许", () => {
        const options = { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } } as SetupOptions;
        const seats = [{ seat: 0, nickname: "甲", seatToken: "tok-spec-aaaaaaaaaaaa", host: true }, { seat: 1, nickname: "电脑 1", seatToken: "", bot: true }];
        store.createGame("SPEA1", options, "s", seats);
        store.createGame("SPEB2", options, "s", seats, false);
        expect(store.allowSpectate("SPEA1")).toBe(true);
        expect(store.allowSpectate("SPEB2")).toBe(false);
        store.setAllowSpectate("SPEB2", true);
        expect(store.allowSpectate("SPEB2")).toBe(true);
    });

    it("首页的对局列表（M8-4）：要登录；这个测试里没有开着的房间，是空的", async () => {
        expect((await call("GET", "/api/lobby", undefined, as.nobody)).status).toBe(401);
        const res = await call("GET", "/api/lobby");
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ games: [], waiting: [] });
    });

    it("管理员：把一个座位指给一个账户、整批把一个名字下的老对局指给一个账户", async () => {
        saveSeats("ADSA1", ["旧名字", "电脑 1"]);
        saveSeats("ADSB2", ["旧名字", "别人"]);
        expect((await call("POST", "/api/admin/games/ADSA1/seat", { seat: 0, nickname: "Bob" }, as.alice)).status).toBe(403);
        expect((await call("POST", "/api/admin/games/ADSA1/seat", { seat: 1, nickname: "Bob" }, as.admin)).status).toBe(404);   // 那是电脑
        expect((await call("POST", "/api/admin/games/ADSA1/seat", { seat: 0, nickname: "没这人" }, as.admin)).status).toBe(404);
        expect((await call("POST", "/api/admin/games/ADSA1/seat", { seat: 0, nickname: "Bob" }, as.admin)).status).toBe(200);
        expect(store.gamePlayers("ADSA1")[0]).toMatchObject({ accountId: bob.id, how: "admin" });
        expect((await call("POST", "/api/admin/claim-name", { name: "旧名字", nickname: "Alice" }, as.admin)).data).toEqual({ claimed: ["ADSB2"] });
        expect(store.seatOf("ADSB2", alice.id)).toBe(0);
        expect((await call("POST", "/api/admin/games/ADSA1/seat", { seat: 0, nickname: "" }, as.admin)).status).toBe(200);
        expect(store.gamePlayers("ADSA1")[0].accountId).toBeNull();
    });

    it("全服全局聊天：所有用户（含未登录）可见，登录用户可发送并永久保留，支持增量 after 与历史 before 翻页", async () => {
        // 未登录可以拉取（空列表），但不能发送
        expect((await call("GET", "/api/chat/global", undefined, as.nobody)).status).toBe(200);
        expect((await call("POST", "/api/chat/global", { text: "未登录发言" }, as.nobody)).status).toBe(401);

        // 登录发送 3 条消息
        const m1 = ((await call("POST", "/api/chat/global", { text: "  大家好，来开船扩吗？  " }, as.alice)).data as unknown as GlobalChatPostReply).message;
        const m2 = ((await call("POST", "/api/chat/global", { text: "来了来了！" }, as.bob)).data as unknown as GlobalChatPostReply).message;
        const m3 = ((await call("POST", "/api/chat/global", { text: "还差 1 人满员自动开局" }, as.alice)).data as unknown as GlobalChatPostReply).message;
        expect(m1.sender).toBe("Alice");
        expect(m1.text).toBe("大家好，来开船扩吗？");
        expect(m3.seq).toBeGreaterThan(m2.seq);

        // 空消息或超长消息被拒
        expect((await call("POST", "/api/chat/global", { text: "   " }, as.alice)).status).toBe(400);
        expect((await call("POST", "/api/chat/global", { text: "a".repeat(301) }, as.alice)).status).toBe(400);

        // 未登录用户也能看到所有永久记录；支持 limit / before / after
        const latest2 = (await call("GET", "/api/chat/global?limit=2", undefined, as.nobody)).data as unknown as GlobalChatList;
        expect(latest2.messages.map((m) => m.text)).toEqual(["来了来了！", "还差 1 人满员自动开局"]);
        expect(latest2.hasMore).toBe(true);

        const older = (await call("GET", `/api/chat/global?before=${latest2.messages[0].seq}&limit=2`, undefined, as.nobody)).data as unknown as GlobalChatList;
        expect(older.messages.map((m) => m.text)).toEqual(["大家好，来开船扩吗？"]);
        expect(older.hasMore).toBe(false);

        const incremental = (await call("GET", `/api/chat/global?after=${m1.seq}`, undefined, as.nobody)).data as unknown as GlobalChatList;
        expect(incremental.messages.map((m) => m.seq)).toEqual([m2.seq, m3.seq]);

        // 离线未读提醒：Bob 上次读到 m2，离线期间 Alice 又发了 m3 → Bob 登录后拉取即收到 unread = 1；标记已读后归零
        expect((await call("POST", "/api/chat/global/read", { seq: m2.seq }, as.bob)).status).toBe(200);
        const bobOffline = (await call("GET", "/api/chat/global", undefined, as.bob)).data as unknown as GlobalChatList;
        expect(bobOffline.lastReadSeq).toBe(m2.seq);
        expect(bobOffline.unread).toBe(1);

        // Alice 自己发了最新一条 m3，不给自己记未读
        const aliceState = (await call("GET", "/api/chat/global", undefined, as.alice)).data as unknown as GlobalChatList;
        expect(aliceState.unread).toBe(0);

        // Bob 读完后标记已读到 m3，未读归零
        expect((await call("POST", "/api/chat/global/read", { seq: m3.seq }, as.bob)).status).toBe(200);
        const bobAfterRead = (await call("GET", "/api/chat/global", undefined, as.bob)).data as unknown as GlobalChatList;
        expect(bobAfterRead.unread).toBe(0);
    });

    it("一键弃局过去只有 AI 玩家的未结束对局：仅弃掉本人单人+AI 对局，多人局与他人对局不受影响", async () => {
        saveSeats("SOLO1", ["Alice", "电脑 1"]);
        saveSeats("SOLO2", ["Alice", "电脑 1", "电脑 2"]);
        saveSeats("DUO01", ["Alice", "Bob"]);
        saveSeats("BOB01", ["Bob", "电脑 1"]);
        accounts.claimSeats(alice);
        accounts.claimSeats(bob);

        expect((await call("POST", "/api/games/abandon-solo-ai", undefined, as.nobody)).status).toBe(401);
        const res = await call("POST", "/api/games/abandon-solo-ai", undefined, as.alice);
        expect(res.status).toBe(200);
        const codes = res.data.codes as string[];
        expect(codes).toEqual(expect.arrayContaining(["SOLO1", "SOLO2"]));
        expect(codes).not.toContain("DUO01");
        expect(codes).not.toContain("BOB01");
        expect(store.abandonedAt("SOLO1")).not.toBeNull();
        expect(store.abandonedAt("SOLO2")).not.toBeNull();
        expect(store.abandonedAt("DUO01")).toBeNull();
        expect(store.abandonedAt("BOB01")).toBeNull();

        // 再次调用不再重复弃局
        const again = await call("POST", "/api/games/abandon-solo-ai", undefined, as.alice);
        expect(again.data).toEqual({ ok: true, count: 0, codes: [] });
    });

    it("重启后零重放命中 SQLite 摘要缓存，且 /api/games/mine 仅拉取本人对局不触发全服重放", async () => {
        // 先让所有已有局通过一次列表拉取完成落盘，随后清空内存缓存模拟重启
        await call("GET", "/api/admin/games", undefined, as.admin);
        clearOutcomeMemoryCache();

        const loadSpy = vi.spyOn(store, "load");
        try {
            const afterRestart = (await call("GET", "/api/admin/games", undefined, as.admin)).data as unknown as AdminGameList;
            expect(afterRestart.games.length).toBeGreaterThan(0);
            // 重启后全量列表零重放：一次 store.load 都不应调用
            expect(loadSpy).not.toHaveBeenCalled();

            // 新增一局仅属于 Bob 的未缓存对局，Alice 拉取 /api/games/mine 不应触发 Bob 对局的重放
            saveSeats("BOBX9", ["Bob", "电脑 1"]);
            accounts.claimSeats(bob);
            expect(store.getGameRow("BOBX9")!.outcomeSteps).toBe(-1);

            clearOutcomeMemoryCache();
            const aliceMine = await mine(as.alice);
            expect(aliceMine.some((g) => g.code === "BOBX9")).toBe(false);
            expect(loadSpy).not.toHaveBeenCalled();
            expect(store.getGameRow("BOBX9")!.outcomeSteps).toBe(-1);
        } finally {
            loadSpy.mockRestore();
        }
    });
});
