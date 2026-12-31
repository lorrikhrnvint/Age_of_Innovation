// 账户（M8-1）：昵称和密码的规矩、账户和登录的存取、接口。进房间时认账户的测试在 GameRoom.test.ts 最后
// （@colyseus/testing 的 boot() 总开在同一个端口，两个测试文件各开一个会撞上）
// 接口的测试和 factionApi.test.ts 一样：单独开一个只挂账户路由的小服务，每个测试用自己的一份内存存档
import { describe, it, expect, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { INVITE_NOT_SET, INVITE_WRONG, MUST_CHANGE_PASSWORD, NAME_TAKEN, SESSION_HEADER, accountRoutes, type AccountView, type LoginResult, type NameCheck } from "../src/accounts/accountApi.js";
import { nameKey, nicknameProblem } from "../src/accounts/names.js";
import { hashPassword, temporaryPassword, verifyPassword } from "../src/accounts/passwords.js";
import { LIMITS, RateLimiter } from "../src/accounts/rateLimit.js";

describe("昵称、密码的规矩", () => {
    it("比较昵称时不分大小写、全角半角，前后空格不算", () => {
        expect(nameKey("Ａｌｉｃｅ")).toBe("alice");
        expect(nameKey("  ALICE ")).toBe("alice");
        expect(nameKey("小 明")).toBe(nameKey("小　明"));   // 全角空格
    });

    it("不让起的名字", () => {
        expect(nicknameProblem("")).not.toBeNull();
        expect(nicknameProblem("一二三四五六七八九十一二三")).not.toBeNull();   // 13 个字
        expect(nicknameProblem("一二三四五六七八九十一二")).toBeNull();
        for (const name of ["管理员", "内置", "Admin", "电脑", "电脑 1", "电脑3", "电脑 １", "AI", "ai 2", "ＡＩ３", "Ai 12", "AI+", "AI+ 1", "ai+3", "AI +2"]) expect(nicknameProblem(name), name).not.toBeNull();
        expect(nicknameProblem("电脑高手")).toBeNull();
        expect(nicknameProblem("Aidan")).toBeNull();
        expect(nicknameProblem("AI 爱好者")).toBeNull();
        expect(nicknameProblem("a​b")).not.toBeNull();   // 看不见的字符
    });

    it("密码存的是哈希：同一个密码每次存出来不一样，都认得；错的不认", async () => {
        const a = await hashPassword("correct horse");
        const b = await hashPassword("correct horse");
        expect(a).not.toBe(b);
        expect(a).not.toContain("correct");
        expect(await verifyPassword("correct horse", a)).toBe(true);
        expect(await verifyPassword("correct horse", b)).toBe(true);
        expect(await verifyPassword("correct hors", a)).toBe(false);
        expect(await verifyPassword("x", "不是哈希")).toBe(false);
        expect(temporaryPassword()).toMatch(/^[a-zA-Z2-9]{12}$/);
    });
});

describe("账户的存取", () => {
    const fresh = () => {
        const games = new GameStore(":memory:");
        return { games, accounts: new AccountStore(games) };
    };

    it("名字被占着：别人现在的昵称、别人注册时填的昵称都算；自己的不算", () => {
        const { accounts: db } = fresh();
        const a = db.create("a@x.com", "小明", "h");
        expect(db.nameTaken("小明")).toBe(true);
        expect(db.nameTaken("小明", a.id)).toBe(false);
        db.setNickname(a.id, "大明");
        expect(db.byId(a.id)).toMatchObject({ nickname: "大明", registeredNickname: "小明" });
        expect(db.nameTaken("大明")).toBe(true);
        expect(db.nameTaken("小明")).toBe(true);    // 注册时的名字还占着（以后按它归老对局）
        expect(db.nameTaken("中明")).toBe(false);
    });

    it("登录令牌：库里只存哈希；退出、改密码、停用以后作废", () => {
        const { games, accounts: db } = fresh();
        const a = db.create("a@x.com", "小明", "h");
        const t1 = db.startSession(a.id);
        const t2 = db.startSession(a.id);
        expect(db.sessionAccount(t1)?.id).toBe(a.id);
        expect(db.sessionAccount("乱写的")).toBeNull();
        const stored = JSON.stringify(games.db.prepare("SELECT * FROM sessions").all());
        expect(stored).not.toContain(t1);
        db.endSession(t1);
        expect(db.sessionAccount(t1)).toBeNull();
        expect(db.sessionAccount(t2)?.id).toBe(a.id);
        const t3 = db.startSession(a.id);
        db.endSessionsOf(a.id, t3);
        expect(db.sessionAccount(t2)).toBeNull();
        expect(db.sessionAccount(t3)?.id).toBe(a.id);
        db.setDisabled(a.id, true);
        expect(db.sessionAccount(t3)).toBeNull();
        expect(db.sessionCount(a.id)).toBe(0);
    });

    it("过期的令牌不认", () => {
        const { games, accounts: db } = fresh();
        const a = db.create("a@x.com", "小明", "h");
        const t = db.startSession(a.id);
        games.db.prepare("UPDATE sessions SET expires_at = datetime('now', '-1 minute')").run();
        expect(db.sessionAccount(t)).toBeNull();
    });

    it("这个名字下有几局老对局：只算真人座位，不分大小写、全角半角，一局只算一次；新开一局马上算进去", () => {
        const { games, accounts: db } = fresh();
        const options = {} as never;
        games.createGame("AAAAA", options, "s", [{ seat: 0, nickname: "Alice", seatToken: "t" }, { seat: 1, nickname: "电脑 1", seatToken: "", bot: true }]);
        games.createGame("BBBBB", options, "s", [{ seat: 0, nickname: "ａｌｉｃｅ", seatToken: "t" }, { seat: 1, nickname: "Bob", seatToken: "u" }]);
        expect(db.oldGames("ALICE")).toBe(2);
        expect(db.oldGames("Bob")).toBe(1);
        expect(db.oldGames("电脑 1")).toBe(0);
        expect(db.oldGames("Carol")).toBe(0);
        games.createGame("CCCCC", options, "s", [{ seat: 0, nickname: "Carol", seatToken: "t" }]);
        expect(db.oldGames("Carol")).toBe(1);
    });

    it("记下存档格式的版本", () => {
        const { games } = fresh();
        expect(games.getMeta("schema_version")).toBe("10");
    });
});

let server: Server | null = null;
afterEach(() => new Promise<void>((resolve) => (server === null ? resolve() : server.close(() => { server = null; resolve(); }))));

/** 开一个只挂账户路由的小服务 */
async function serve(opts: { guard?: boolean; devAccounts?: boolean; maxUsers?: number; openWithoutInvite?: boolean } = {}) {
    const games = new GameStore(":memory:");
    const db = new AccountStore(games);
    let clock = Date.now();
    const limiter = new RateLimiter(() => clock);
    const app = express();
    accountRoutes(app, { accounts: db, limiter, guard: opts.guard ?? false, devAccounts: opts.devAccounts ?? false, maxUsers: opts.maxUsers,
        openWithoutInvite: opts.openWithoutInvite ?? true });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
        const res = await fetch(base + path, {
            method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const json = (res.headers.get("content-type") ?? "").includes("json");
        return { status: res.status, data: (json ? await res.json() : {}) as Record<string, unknown> };
    };
    const as = (token: string) => ({ [SESSION_HEADER]: token });
    const register = (email: string, nickname: string, password = "password1", headers: Record<string, string> = {}) =>
        call("POST", "/api/account/register", { email, nickname, password }, headers);
    const login = (email: string, password = "password1", headers: Record<string, string> = {}) =>
        call("POST", "/api/account/login", { email, password }, headers);
    return { games, db, call, as, register, login, tick: (ms: number) => { clock += ms; } };
}

describe("账户的接口", () => {
    it("注册：查格式；邮箱、昵称不能和别人重复（不分大小写、全角半角）；成功了直接登着", async () => {
        const { call, as, register, games } = await serve();
        expect((await register("不是邮箱", "小明")).status).toBe(400);
        expect((await register("a@x.com", "")).status).toBe(400);
        expect((await register("a@x.com", "电脑 2")).status).toBe(400);
        expect((await register("a@x.com", "小明", "short")).data).toEqual({ error: "密码至少 8 位" });

        const ok = await register("  Alice@X.com ", " Alice ");
        expect(ok.status).toBe(200);
        const result = ok.data as unknown as LoginResult;
        expect(result.account).toEqual({ id: expect.stringMatching(/^p-[a-z0-9]{10}$/), email: "alice@x.com", nickname: "Alice", admin: false, mustChangePassword: false });
        expect((await call("GET", "/api/account/me", undefined, as(result.token))).data).toEqual(result.account);

        expect((await register("ALICE@x.com", "别的名字")).status).toBe(409);
        expect((await register("b@x.com", "ａｌｉｃｅ")).data).toEqual({ error: NAME_TAKEN });
        // 库里查不到密码原文、令牌原文
        const dump = JSON.stringify([games.db.prepare("SELECT * FROM users").all(), games.db.prepare("SELECT * FROM sessions").all()]);
        expect(dump).not.toContain("password1");
        expect(dump).not.toContain(result.token);
    });

    it("注册时，派系工坊里作者名和注册的昵称一样、还没有主人的派系归到这个账户下（M8-2）", async () => {
        const { register, games } = await serve();
        games.saveFaction("u-000000000000000a", { name: "甲" }, "老王");
        const { account } = (await register("a@x.com", "老王")).data as unknown as LoginResult;
        expect(games.getFaction("u-000000000000000a")?.owner).toBe(account.id);
    });

    it("查名字：能不能用、名下有几局老对局", async () => {
        const { call, register, games } = await serve();
        games.createGame("AAAAA", {} as never, "s", [{ seat: 0, nickname: "老王", seatToken: "t" }]);
        expect((await call("GET", `/api/account/name-check?name=${encodeURIComponent("老王")}`)).data).toEqual({ ok: true, oldGames: 1 } satisfies NameCheck);
        await register("a@x.com", "老王");
        expect((await call("GET", `/api/account/name-check?name=${encodeURIComponent("老王")}`)).data).toEqual({ ok: false, reason: NAME_TAKEN, oldGames: 1 });
        expect((await call("GET", `/api/account/name-check?name=${encodeURIComponent("内置")}`)).data).toMatchObject({ ok: false, oldGames: 0 });
    });

    it("登录：邮箱不分大小写；密码错了不说是哪个错；连错 5 次锁 10 分钟，到时间解开", async () => {
        const { register, login, tick } = await serve();
        await register("a@x.com", "小明");
        expect((await login("A@X.COM")).status).toBe(200);
        expect((await login("a@x.com", "wrong-one")).data).toEqual({ error: "邮箱或密码不对" });
        expect((await login("nobody@x.com")).data).toEqual({ error: "邮箱或密码不对" });
        for (let i = 0; i < 4; i++) expect((await login("a@x.com", "wrong-one")).status).toBe(401);
        const locked = await login("a@x.com");   // 第 6 次，密码对了也不行
        expect(locked.status).toBe(429);
        expect(String(locked.data.error)).toContain("10 分钟");
        tick(10 * 60 * 1000 + 1);
        expect((await login("a@x.com")).status).toBe(200);
    });

    it("同一个 IP 每小时最多试 30 次登录；每天最多注册 5 个；账户总数有上限", async () => {
        const s = await serve({ maxUsers: 6 });
        for (let i = 0; i < 5; i++) expect((await s.register(`u${i}@x.com`, `用户${i}`)).status).toBe(200);
        expect((await s.register("u5@x.com", "用户5")).status).toBe(429);
        s.tick(24 * 60 * 60 * 1000 + 1);
        expect((await s.register("u5@x.com", "用户5")).status).toBe(200);
        expect((await s.register("u6@x.com", "用户6")).data).toEqual({ error: "账户数到上限了，找管理员" });
        for (let i = 0; i < 30; i++) await s.login(`u${i % 6}@x.com`);
        expect((await s.login("u0@x.com")).status).toBe(429);
    });

    it("退出：这个令牌作废", async () => {
        const { call, as, register } = await serve();
        const { token } = (await register("a@x.com", "小明")).data as unknown as LoginResult;
        expect((await call("POST", "/api/account/logout", undefined, as(token))).status).toBe(200);
        expect((await call("GET", "/api/account/me", undefined, as(token))).status).toBe(401);
        expect((await call("GET", "/api/account/me")).status).toBe(401);
    });

    it("改昵称：查规矩、不能和别人重名，能改回自己注册时的名字", async () => {
        const { call, as, register } = await serve();
        const { token } = (await register("a@x.com", "小明")).data as unknown as LoginResult;
        await register("b@x.com", "小红");
        expect((await call("PATCH", "/api/account/me", { nickname: "小红" }, as(token))).data).toEqual({ error: NAME_TAKEN });
        expect((await call("PATCH", "/api/account/me", { nickname: "管理员" }, as(token))).status).toBe(400);
        expect(((await call("PATCH", "/api/account/me", { nickname: "大明" }, as(token))).data as unknown as AccountView).nickname).toBe("大明");
        expect(((await call("PATCH", "/api/account/me", { nickname: "小明" }, as(token))).data as unknown as AccountView).nickname).toBe("小明");
        expect((await call("PATCH", "/api/account/me", { nickname: "x" })).status).toBe(401);
    });

    it("偏好（自动吸能）：要登录；没设过是关着的；能改，格式不对不收，各存各的", async () => {
        const { call, as, register } = await serve();
        const { token } = (await register("a@x.com", "小明")).data as unknown as LoginResult;
        const { token: other } = (await register("b@x.com", "小红")).data as unknown as LoginResult;
        expect((await call("GET", "/api/account/prefs")).status).toBe(401);
        expect((await call("PUT", "/api/account/prefs", { autoLeech: { upTo: 3, over: "ask", lastRound: true } })).status).toBe(401);
        expect((await call("GET", "/api/account/prefs", undefined, as(token))).data).toEqual({ autoLeech: { upTo: 0, over: "ask", lastRound: true } });
        const mine = { autoLeech: { upTo: 3, over: "decline", lastRound: false } };
        expect((await call("PUT", "/api/account/prefs", mine, as(token))).data).toEqual(mine);
        expect((await call("GET", "/api/account/prefs", undefined, as(token))).data).toEqual(mine);
        for (const bad of [{ autoLeech: { upTo: -1, over: "ask", lastRound: true } }, { autoLeech: { upTo: 3, over: "maybe", lastRound: true } }, { autoLeech: { upTo: 3 } }, { other: 1 }]) {
            expect((await call("PUT", "/api/account/prefs", bad, as(token))).status, JSON.stringify(bad)).toBe(400);
        }
        expect((await call("GET", "/api/account/prefs", undefined, as(token))).data).toEqual(mine);
        expect((await call("GET", "/api/account/prefs", undefined, as(other))).data).toEqual({ autoLeech: { upTo: 0, over: "ask", lastRound: true } });
    });

    it("改密码：旧密码要对；改完别的设备退出，这一个留着；新密码能登录", async () => {
        const { call, as, register, login } = await serve();
        const { token } = (await register("a@x.com", "小明")).data as unknown as LoginResult;
        const other = ((await login("a@x.com")).data as unknown as LoginResult).token;
        expect((await call("POST", "/api/account/password", { current: "nope-nope", next: "newpass99" }, as(token))).status).toBe(401);
        expect((await call("POST", "/api/account/password", { current: "password1", next: "short" }, as(token))).status).toBe(400);
        expect((await call("POST", "/api/account/password", { current: "password1", next: "newpass99" }, as(token))).status).toBe(200);
        expect((await call("GET", "/api/account/me", undefined, as(token))).status).toBe(200);
        expect((await call("GET", "/api/account/me", undefined, as(other))).status).toBe(401);
        expect((await login("a@x.com")).status).toBe(401);
        expect((await login("a@x.com", "newpass99")).status).toBe(200);
    });

    it("管理员重置过密码：登录以后先改密码，改之前不能改昵称；停用的账户登不了", async () => {
        const { db, call, as, register, login } = await serve();
        const { account } = (await register("a@x.com", "小明")).data as unknown as LoginResult;
        db.setPassword(account.id, await hashPassword("temp-pass-1"), true);
        const { token, account: after } = (await login("a@x.com", "temp-pass-1")).data as unknown as LoginResult;
        expect(after.mustChangePassword).toBe(true);
        expect((await call("PATCH", "/api/account/me", { nickname: "大明" }, as(token))).data).toEqual({ error: MUST_CHANGE_PASSWORD });
        const changed = await call("POST", "/api/account/password", { current: "temp-pass-1", next: "mine-now-1" }, as(token));
        expect((changed.data as unknown as AccountView).mustChangePassword).toBe(false);
        db.setDisabled(account.id, true);
        expect((await call("GET", "/api/account/me", undefined, as(token))).status).toBe(401);
        expect((await login("a@x.com", "mine-now-1")).data).toEqual({ error: "这个账户停用了，找管理员" });
    });

    it("测试账户 1～5：只有开发时有", async () => {
        const off = await serve();
        expect((await off.call("POST", "/api/account/dev-login", { n: 1 })).status).toBe(404);
        await new Promise<void>((resolve) => server!.close(() => { server = null; resolve(); }));
        const on = await serve({ devAccounts: true });
        const first = (await on.call("POST", "/api/account/dev-login", { n: 2 })).data as unknown as LoginResult;
        expect(first.account.nickname).toBe("测试账户2");
        const again = (await on.call("POST", "/api/account/dev-login", { n: 2 })).data as unknown as LoginResult;
        expect(again.account.id).toBe(first.account.id);
        expect((await on.call("POST", "/api/account/dev-login", { n: 6 })).status).toBe(400);
    });

    it("部署以后：本机来的请求照常能用（不再要网站密码的记号）", async () => {
        const { call } = await serve({ guard: true });
        expect((await call("GET", "/api/account/name-check?name=a")).status).toBe(200);
    });
});

describe("注册的邀请码（M8-3 第 2 步）", () => {
    it("没设邀请码：开发、测试时随便注册；部署以后不让注册", async () => {
        const open = await serve();
        expect((await open.call("GET", "/api/account/register-info")).data).toEqual({ inviteRequired: false });
        expect((await open.register("a@x.com", "阿明")).status).toBe(200);
        await new Promise<void>((resolve) => server!.close(() => { server = null; resolve(); }));
        const closed = await serve({ openWithoutInvite: false });
        expect((await closed.call("GET", "/api/account/register-info")).data).toEqual({ inviteRequired: true });
        const res = await closed.register("a@x.com", "阿明");
        expect(res.status).toBe(403);
        expect(res.data.error).toBe(INVITE_NOT_SET);
    });

    it("设了邀请码：要填对；存的是算过的哈希", async () => {
        const { db, call } = await serve();
        db.setInviteHash(await hashPassword("春天来了"));
        expect(db.inviteHash()).not.toContain("春天来了");
        expect((await call("GET", "/api/account/register-info")).data).toEqual({ inviteRequired: true });
        const reg = (invite?: string) => call("POST", "/api/account/register",
            { email: "a@x.com", nickname: "阿明", password: "password1", ...(invite !== undefined ? { invite } : {}) });
        for (const wrong of [undefined, "", "春天"]) {
            const res = await reg(wrong);
            expect(res.status, String(wrong)).toBe(403);
            expect(res.data.error, String(wrong)).toBe(INVITE_WRONG);
        }
        expect(db.list()).toHaveLength(0);
        expect((await reg("春天来了")).status).toBe(200);
    });

    it("同一个网络输错邀请码太多次：先歇一会儿", async () => {
        const { db, call, tick } = await serve();
        db.setInviteHash(await hashPassword("春天来了"));
        const reg = (invite: string, n: number) => call("POST", "/api/account/register",
            { email: `a${n}@x.com`, nickname: `阿明${n}`, password: "password1", invite });
        for (let i = 0; i < LIMITS.inviteFailures.max; i++) expect((await reg("错的", i)).data.error).toBe(INVITE_WRONG);
        const blocked = await reg("春天来了", 99);
        expect(blocked.status).toBe(429);
        tick(LIMITS.inviteFailures.windowMs + 1);
        expect((await reg("春天来了", 99)).status).toBe(200);
    });
});
