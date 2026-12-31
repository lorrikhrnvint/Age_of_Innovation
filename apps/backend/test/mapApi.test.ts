import { describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { emptyMapRecord, generateRandomMap } from "@aoi/community";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { mapRoutes, type MapEntry, type MapList, type MapLog } from "../src/mapApi.js";

async function startServer(db: GameStore, acc: AccountStore, writable = true) {
    const app = express();
    mapRoutes(app, db, undefined, false, writable, acc);
    const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;
    const req = async <T = unknown>(method: string, path: string, token?: string, body?: unknown) => {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: {
                ...(token ? { "X-Aoi-Session": token } : {}),
                ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const data = await res.json().catch(() => null);
        return { status: res.status, data: data as T };
    };
    return { server, req, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe("地图工坊服务端接口（/api/maps）", () => {
    it("支持登录鉴权、新建、编辑替换、管理员收录、作者修改触发等再收录、日志与删除", async () => {
        const db = new GameStore(":memory:");
        const acc = new AccountStore(db);
        const alice = acc.create("alice@x.com", "alice", "h");
        const admin = acc.create("admin@x.com", "admin", "h");
        acc.setAdmin(admin.id, true);
        const bob = acc.create("bob@x.com", "bob", "h");
        const aliceToken = acc.startSession(alice.id);
        const adminToken = acc.startSession(admin.id);
        const bobToken = acc.startSession(bob.id);

        const srv = await startServer(db, acc, true);
        try {
            // 未登录拒绝访问
            const unauth = await srv.req("GET", "/api/maps");
            expect(unauth.status).toBe(401);

            // 新建一张随机生成基础地图
            const gen = generateRandomMap({ size: "base", variant: "base", riverMode: "official", seed: "api-test-1", name: "测试平衡图" });
            const created = await srv.req<MapEntry>("POST", "/api/maps", aliceToken, { record: gen.record });
            expect(created.status).toBe(200);
            expect(created.data.id).toMatch(/^m-[0-9a-f]{16}$/);
            expect(created.data.record.variant).toBe("base");
            expect(created.data.record.canals).toEqual([]);
            expect(created.data.owner).toBe(alice.id);
            expect(created.data.adopted).toBe(false);

            // 列表能看到
            const list1 = await srv.req<MapList>("GET", "/api/maps", bobToken);
            expect(list1.status).toBe(200);
            expect(list1.data.maps.length).toBe(1);
            expect(list1.data.writable).toBe(true);

            // 非管理员不能收录
            const badAdopt = await srv.req("POST", `/api/maps/${created.data.id}/adopt`, aliceToken, { adopted: true });
            expect(badAdopt.status).toBe(403);

            // 管理员收录
            const adopted = await srv.req<MapEntry>("POST", `/api/maps/${created.data.id}/adopt`, adminToken, { adopted: true });
            expect(adopted.status).toBe(200);
            expect(adopted.data.adopted).toBe(true);

            // 别人不能替换修改
            const editedRec = { ...gen.record, name: "测试平衡图改", variant: "ships" as const };
            const bobEdit = await srv.req("POST", "/api/maps", bobToken, { record: editedRec, replaces: created.data.id });
            expect(bobEdit.status).toBe(403);

            // 作者修改已收录地图（同时切换为船扩地图）：自动取消收录并标 readopt
            const aliceEdit = await srv.req<MapEntry>("POST", "/api/maps", aliceToken, { record: editedRec, replaces: created.data.id });
            expect(aliceEdit.status).toBe(200);
            expect(aliceEdit.data.adopted).toBe(false);
            expect(aliceEdit.data.readopt).toBe(true);
            expect(aliceEdit.data.record.variant).toBe("ships");
            expect(aliceEdit.data.id).not.toBe(created.data.id);

            // 日志里记录了新建、收录、改（含 diff）、取消收录
            const log = await srv.req<MapLog>("GET", "/api/maps/log", aliceToken);
            expect(log.status).toBe(200);
            const editItem = log.data.entries.find((e) => e.action === "edit");
            expect(editItem?.changes).toContain("改名：测试平衡图 → 测试平衡图改");
            expect(editItem?.changes).toContain("类型：基础地图 → 船扩地图");

            // 非法地图拦截
            const broken = emptyMapRecord("base", "");
            const badSave = await srv.req("POST", "/api/maps", aliceToken, { record: broken });
            expect(badSave.status).toBe(400);

            // 作者删除（连旧版一起删）
            const del = await srv.req<{ records: number }>("DELETE", `/api/maps/${aliceEdit.data.id}`, aliceToken);
            expect(del.status).toBe(200);
            expect(del.data.records).toBe(2);
        } finally {
            await srv.close();
        }
    });
});
