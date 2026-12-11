// 管理账户的接口（src/accounts/adminUsersApi.ts，M8-5）。和 accounts.test.ts 一样：单独开一个只挂这些路由的小服务，
// 端口让系统随便给；每个测试用自己的一份内存存档
import { describe, it, expect, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER, accountRoutes, type LoginResult } from "../src/accounts/accountApi.js";
import { NOT_SELF, adminUsersRoutes, type AdminResetResult, type AdminUser, type AdminUserList } from "../src/accounts/adminUsersApi.js";
import { hashPassword } from "../src/accounts/passwords.js";
import { emptyRecord, normalizeRecord, recordId } from "@aoi/community";

let server: Server | null = null;
afterEach(async () => {
    if (server !== null) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
});

async function serve() {
    const games = new GameStore(":memory:");
    const db = new AccountStore(games);
    const boss = db.create("boss@x.com", "秋源", await hashPassword("password1"));
    db.setAdmin(boss.id, true);
    const amin = db.create("amin@x.com", "阿明", await hashPassword("password1"));
    const as = {
        boss: { [SESSION_HEADER]: db.startSession(boss.id) },
        amin: { [SESSION_HEADER]: db.startSession(amin.id) },
    };
    const app = express();
    accountRoutes(app, { accounts: db, guard: false, devAccounts: false });
    adminUsersRoutes(app, db, false);
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.boss) => {
        const res = await fetch(base + path, {
            method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() as Record<string, unknown> };
    };
    return { games, db, boss, amin, as, call };
}

const usersOf = (data: unknown) => (data as AdminUserList).users;

describe("管理账户（M8-5）", () => {
    it("只有管理员能用：没登录 401，普通账户 403", async () => {
        const { amin, call, as } = await serve();
        for (const [method, path, body] of [
            ["GET", "/api/admin/users"], ["POST", `/api/admin/users/${amin.id}/reset`],
            ["POST", `/api/admin/users/${amin.id}/disabled`, { disabled: true }], ["POST", `/api/admin/users/${amin.id}/admin`, { admin: true }],
        ] as [string, string, unknown?][]) {
            expect((await call(method, path, body, {})).status, `${path} 没登录`).toBe(401);
            expect((await call(method, path, body, as.amin)).status, `${path} 普通账户`).toBe(403);
        }
    });

    it("列表：新注册的在前；带坐过几局、名下几个派系、登录着几处；时间是 ISO；不带密码", async () => {
        const { games, db, boss, amin, call } = await serve();
        // 阿明坐过两局（同一局两个座位只算一局），有一个派系（改过一次，只算最新那一份）
        games.createGame("AAAAA", { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } }, "s", [
            { seat: 0, nickname: "阿明", seatToken: "t0", host: true }, { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
        ]);
        games.createGame("BBBBB", { playerCount: 2, mapId: "aoi-small", setupMode: { kind: "sets" } }, "s", [
            { seat: 0, nickname: "阿明", seatToken: "t1", host: true }, { seat: 1, nickname: "电脑 1", seatToken: "", bot: true },
        ]);
        expect(db.claimSeats(amin)).toHaveLength(2);
        const rec = (coins: number) => normalizeRecord({ ...emptyRecord(), name: "甲", start: { ...emptyRecord().start, coins } });
        const first = recordId(rec(5));
        games.saveFaction(first, rec(5), "阿明", undefined, { owner: amin.id, adopted: false, readopt: false });
        games.saveFaction(recordId(rec(6)), rec(6), "阿明", first, { owner: amin.id, adopted: false, readopt: false });
        db.startSession(amin.id);

        const res = await call("GET", "/api/admin/users");
        expect(res.status).toBe(200);
        const users = usersOf(res.data);
        expect(users.map((u) => u.nickname)).toEqual(["阿明", "秋源"]);
        const a = users[0];
        expect(a).toMatchObject({ id: amin.id, email: "amin@x.com", games: 2, factions: 1, sessions: 2, admin: false, disabled: false });
        expect(a.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        expect(a.lastSeenAt).toMatch(/Z$/);
        expect(users[1]).toMatchObject({ id: boss.id, admin: true, games: 0, factions: 0 });
        expect(JSON.stringify(res.data)).not.toContain("password");
    });

    it("重置密码：给一个临时密码，旧密码不能用、登着的都退出；用临时密码登录以后要先改密码", async () => {
        const { amin, as, call } = await serve();
        const res = await call("POST", `/api/admin/users/${amin.id}/reset`);
        expect(res.status).toBe(200);
        const { password, user } = res.data as unknown as AdminResetResult;
        expect(password.length).toBeGreaterThanOrEqual(8);
        expect(user).toMatchObject({ mustChangePassword: true, sessions: 0 });
        expect((await call("GET", "/api/account/me", undefined, as.amin)).status).toBe(401);
        expect((await call("POST", "/api/account/login", { email: "amin@x.com", password: "password1" }, {})).status).toBe(401);
        const login = await call("POST", "/api/account/login", { email: "amin@x.com", password }, {});
        expect(login.status).toBe(200);
        expect((login.data as unknown as LoginResult).account.mustChangePassword).toBe(true);
    });

    it("停用、恢复：停用以后登着的退出、登不了；恢复以后能登", async () => {
        const { amin, as, call } = await serve();
        const off = await call("POST", `/api/admin/users/${amin.id}/disabled`, { disabled: true });
        expect(off.data as unknown as AdminUser).toMatchObject({ disabled: true, sessions: 0 });
        expect((await call("GET", "/api/account/me", undefined, as.amin)).status).toBe(401);
        expect((await call("POST", "/api/account/login", { email: "amin@x.com", password: "password1" }, {})).status).not.toBe(200);
        const on = await call("POST", `/api/admin/users/${amin.id}/disabled`, { disabled: false });
        expect((on.data as unknown as AdminUser).disabled).toBe(false);
        expect((await call("POST", "/api/account/login", { email: "amin@x.com", password: "password1" }, {})).status).toBe(200);
    });

    it("设成管理员、取消；自己不能停用自己、不能取消自己的管理员；写错了回 400，没有这个人回 404", async () => {
        const { boss, amin, as, call } = await serve();
        expect(((await call("POST", `/api/admin/users/${amin.id}/admin`, { admin: true })).data as unknown as AdminUser).admin).toBe(true);
        expect((await call("GET", "/api/admin/users", undefined, as.amin)).status).toBe(200);
        expect(((await call("POST", `/api/admin/users/${amin.id}/admin`, { admin: false })).data as unknown as AdminUser).admin).toBe(false);
        for (const [path, body] of [[`/api/admin/users/${boss.id}/disabled`, { disabled: true }], [`/api/admin/users/${boss.id}/admin`, { admin: false }]] as const) {
            const res = await call("POST", path, body);
            expect(res.status, path).toBe(400);
            expect(res.data.error).toBe(NOT_SELF);
        }
        expect((await call("GET", "/api/account/me")).status).toBe(200);   // 自己还是管理员、还登着
        expect((await call("POST", `/api/admin/users/${amin.id}/admin`, { admin: "yes" })).status).toBe(400);
        expect((await call("POST", `/api/admin/users/${amin.id}/disabled`, {})).status).toBe(400);
        expect((await call("POST", "/api/admin/users/p-nobody/reset")).status).toBe(404);
    });
});
