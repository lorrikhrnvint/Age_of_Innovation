// 自制派系的接口（src/factionApi.ts）。和 admin.test.ts 一样：单独开一个只挂这些路由的小服务，端口让系统随便给；
// 每个测试用自己的一份内存存档，互不影响。网站密码是 Caddy 查的，这里测不到（部署配置另外用真的 Caddy 试过）；
// 这里测得到的是游戏服务器自己守的那一道（最后一组）
import { describe, it, expect, afterEach } from "vitest";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { emptyRecord, recordId, type FactionRecord } from "@aoi/community";
import {
    ADMIN_ONLY, FACTION_LIMITS, LOGIN_REQUIRED, NOT_YOURS, WRITES_OFF_MESSAGE, factionRoutes, factionWritesOn, isLocalAddress,
    type FactionEntry, type FactionLimits, type FactionList, type FactionLog,
} from "../src/factionApi.js";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WEBP = Uint8Array.from([..."RIFF"].map((c) => c.charCodeAt(0)).concat([4, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0)), [9, 9]));
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]);
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

const record = (name: string, extra: Partial<FactionRecord> = {}): FactionRecord => ({
    ...emptyRecord(name), start: { coins: 2 }, abilities: [{ item: "perSpade", params: { gain: { coins: 1 } } }], ...extra,
});

let server: Server | null = null;
afterEach(() => new Promise<void>((resolve) => (server === null ? resolve() : server.close(() => resolve()))));

/**
 * 开一个小服务，返回几个像浏览器一样发请求的函数。
 * 存档里先建好两个账户：管理员"秋源"、普通账户"阿明"。call、save 默认带着秋源（管理员）的登录令牌；
 * 要换人就在最后一个参数里写请求头（as.amin、as.nobody）
 */
async function serve(limits: Partial<FactionLimits> = {}, guard = false, writable = true) {
    const db = new GameStore(":memory:");
    const accounts = new AccountStore(db);
    const admin = accounts.create("qiu@x.com", "秋源", "h");
    accounts.setAdmin(admin.id, true);
    const amin = accounts.create("amin@x.com", "阿明", "h");
    const as = {
        admin: { [SESSION_HEADER]: accounts.startSession(admin.id) },
        amin: { [SESSION_HEADER]: accounts.startSession(amin.id) },
        nobody: { [SESSION_HEADER]: "" },
    };
    const app = express();
    factionRoutes(app, db, { ...FACTION_LIMITS, ...limits }, guard, writable, accounts);
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
        const res = await fetch(base + path, {
            method,
            ...(body instanceof Uint8Array ? { body: Buffer.from(body) } : body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
            headers: { ...(body === undefined ? {} : { "Content-Type": body instanceof Uint8Array ? "image/webp" : "application/json" }), ...as.admin, ...extraHeaders },
        });
        return { status: res.status, data: await res.json() as Record<string, unknown>, headers: res.headers };
    };
    const save = async (rec: unknown, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => call("POST", "/factions", { record: rec, ...extra }, headers);
    return { db, accounts, admin, amin, as, base, call, save };
}

describe("自制派系接口：保存和读取", () => {
    it("保存一份记录：编号由服务器照内容算；名单、单份都读得到", async () => {
        const { call, save, admin } = await serve();
        expect((await call("GET", "/factions")).data).toEqual({ factions: [], writable: true });
        const rec = record("沙漠商队");
        const saved = await save(rec, { author: "网页报上来的名字不算" });
        expect(saved.status).toBe(200);
        const id = recordId(rec);
        expect(saved.data).toMatchObject({ id, author: "秋源", owner: admin.id, ownerName: "秋源", adopted: false, readopt: false, record: { name: "沙漠商队" } });
        expect(saved.data.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        const list = (await call("GET", "/factions")).data as unknown as FactionList;
        expect(list.factions.map((f) => f.id)).toEqual([id]);
        expect((await call("GET", `/factions/${id}`)).data).toEqual(saved.data);
        expect((await call("GET", "/factions/u-0000000000000000")).status).toBe(404);
    });
    it("存进去的是规整过的记录：字段顺序、多余的 0 不影响编号；同样的内容再存一次不多出一份", async () => {
        const { db, save } = await serve();
        const a = await save(record("甲", { start: { coins: 2, tools: 0 } }));
        const b = await save(record("甲"), { author: "别人" });
        expect(a.data.id).toBe(b.data.id);
        expect((a.data as unknown as FactionEntry).record.start).toEqual({ coins: 2 });
        expect(db.countFactions()).toBe(1);
    });
    it("作者是登录的账户现在的昵称（M8-2）", async () => {
        const { save, as, accounts, amin } = await serve();
        expect((await save(record("甲"), {}, as.amin)).data.author).toBe("阿明");
        accounts.setNickname(amin.id, "大明");
        const second = (await save(record("乙"), {}, as.amin)).data as unknown as FactionEntry;
        expect(second.author).toBe("大明");
        expect(second.ownerName).toBe("大明");
    });
    it("不合法的记录：拒绝，并说出每一处问题", async () => {
        const { db, call, save } = await serve();
        const bad = await save({ ...record("甲"), start: { coins: 99 }, abilities: [{ item: "nope", params: {} }] });
        expect(bad.status).toBe(400);
        expect(bad.data.error).toBe("派系记录不合法");
        expect((bad.data.problems as string[]).length).toBeGreaterThanOrEqual(2);
        for (const body of [{}, { record: null }, { record: "x" }, { record: { ...record("甲"), extra: 1 } }, { record: { ...record("甲"), name: "" } }]) {
            expect((await call("POST", "/factions", body)).status, JSON.stringify(body)).toBe(400);
        }
        expect((await call("POST", "/factions", "{不是 JSON")).data).toEqual({ error: "请求的内容不是合法的 JSON" });
        expect((await save(record("甲"), { replaces: "goblins" })).status).toBe(400);
        expect(db.countFactions()).toBe(0);
    });
    it("记录太多：到上限以后新的存不进去，已经有的再存一次可以", async () => {
        const { save } = await serve({ records: 2 });
        await save(record("甲"));
        await save(record("乙"));
        const full = await save(record("丙"));
        expect(full.status).toBe(409);
        expect(full.data.error).toContain("上限");
        expect((await save(record("甲"))).status).toBe(200);
    });
});

describe("自制派系接口：派系板图", () => {
    it("上传：文件名是图内容的 SHA-256 加扩展名；取回来的和传上去的一样，浏览器可以一直缓存", async () => {
        const { base, call } = await serve();
        const up = await call("PUT", "/faction-art", WEBP);
        expect(up.data).toEqual({ file: `${sha(WEBP)}.webp` });
        expect((await call("PUT", "/faction-art", PNG)).data).toEqual({ file: `${sha(PNG)}.png` });
        const res = await fetch(`${base}/faction-art/${sha(WEBP)}.webp`);
        expect(res.headers.get("content-type")).toBe("image/webp");
        expect(res.headers.get("cache-control")).toContain("immutable");
        expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...WEBP]);
        expect((await fetch(`${base}/faction-art/${sha(PNG)}.png`)).headers.get("content-type")).toBe("image/png");
    });
    it("jpg 也收：存成 .jpg，取回来的类型是 image/jpeg；存在记录里能保存", async () => {
        const { base, call } = await serve();
        expect((await call("PUT", "/faction-art", JPG)).data).toEqual({ file: `${sha(JPG)}.jpg` });
        const res = await fetch(`${base}/faction-art/${sha(JPG)}.jpg`);
        expect(res.headers.get("content-type")).toBe("image/jpeg");
        expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...JPG]);
        // 文件名只认 .jpg 这一种写法：.jpeg、大写的都当没有
        for (const ext of ["jpeg", "JPG"]) expect((await fetch(`${base}/faction-art/${sha(JPG)}.${ext}`)).status).toBe(404);
        const saved = await call("POST", "/factions", { record: record("甲", { art: { board: `${sha(JPG)}.jpg`, avatar: { x: 0.5, y: 0.5 } } }), author: "Alice" });
        expect(saved.status).toBe(200);
    });
    it("不是 webp、png、jpg 的不收；空的不收；太大的不收", async () => {
        const { db, call } = await serve({ artBytes: 64 });
        expect((await call("PUT", "/faction-art", GIF)).data).toEqual({ error: "只收 webp、png、jpg 格式的图" });
        expect((await call("PUT", "/faction-art", new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(400);
        expect((await call("PUT", "/faction-art")).status).toBe(400);
        const big = await call("PUT", "/faction-art", Uint8Array.from([...PNG, ...new Array(100).fill(7)]));
        expect(big.status).toBe(413);
        expect(big.data.error).toContain("太大了");
        expect(db.countArt()).toBe(0);
    });
    it("图太多：到上限以后新的传不上去，已经有的再传一次可以", async () => {
        const { call } = await serve({ art: 1 });
        await call("PUT", "/faction-art", PNG);
        expect((await call("PUT", "/faction-art", WEBP)).status).toBe(409);
        expect((await call("PUT", "/faction-art", PNG)).status).toBe(200);
    });
    it("没有的图、文件名不像样的：404", async () => {
        const { call } = await serve();
        for (const file of [`${"0".repeat(64)}.webp`, "x.webp", `${sha(PNG)}.gif`, "..%2F..%2Fdata%2Faoi.sqlite"]) {
            expect((await call("GET", `/faction-art/${file}`)).status, file).toBe(404);
        }
    });
    it("记录里写了图：图要先传上来才能保存", async () => {
        const { call, save } = await serve();
        const art = { board: `${sha(PNG)}.png`, avatar: { x: 0.5, y: 0.4 } };
        const early = await save(record("甲", { art }));
        expect(early.status).toBe(400);
        expect(early.data.error).toContain("先上传图");
        await call("PUT", "/faction-art", PNG);
        expect((await save(record("甲", { art }))).status).toBe(200);
    });
});

describe("自制派系接口：换版、收录、删除", () => {
    it("改一个派系：存成新的一份，名单里只有新的；旧的还读得到，写着被谁换下来了；收录跟着新的走", async () => {
        const { call, save } = await serve();
        const v1 = (await save(record("甲"))).data.id as string;
        expect((await call("POST", `/factions/${v1}/adopt`, { adopted: true })).data).toMatchObject({ id: v1, adopted: true });
        const v2 = (await save(record("甲", { start: { coins: 3 } }), { replaces: v1 })).data.id as string;
        expect(v2).not.toBe(v1);
        const list = (await call("GET", "/factions")).data as unknown as FactionList;
        expect(list.factions.map((f) => [f.id, f.adopted])).toEqual([[v2, true]]);
        // 名单里带着第一版的作者和时间（派系工坊首页写"作者、创建时间"用），时间是 ISO 格式
        const first = (await call("GET", `/factions/${v1}`)).data as unknown as FactionEntry;
        expect(list.factions[0].first).toEqual({ author: first.author, createdAt: first.createdAt });
        expect((await call("GET", `/factions/${v1}`)).data).toMatchObject({ id: v1, supersededBy: v2 });
    });
    it("收录、取消收录；没有这个派系 404；没写清楚 400", async () => {
        const { call, save } = await serve();
        const id = (await save(record("甲"))).data.id as string;
        expect((await call("POST", `/factions/${id}/adopt`, { adopted: true })).data.adopted).toBe(true);
        expect((await call("POST", `/factions/${id}/adopt`, { adopted: false })).data.adopted).toBe(false);
        expect((await call("POST", `/factions/${id}/adopt`, { adopted: "yes" })).status).toBe(400);
        expect((await call("POST", `/factions/${id}/adopt`)).status).toBe(400);
        expect((await call("POST", "/factions/u-0000000000000000/adopt", { adopted: true })).status).toBe(404);
    });
    it("删除：连以前的各版、没人用的图一起删；再删一次 404", async () => {
        const { db, call, save } = await serve();
        await call("PUT", "/faction-art", PNG);
        await call("PUT", "/faction-art", WEBP);
        const png = { board: `${sha(PNG)}.png`, avatar: { x: 0.5, y: 0.5 } };
        const webp = { board: `${sha(WEBP)}.webp`, avatar: { x: 0.5, y: 0.5 } };
        const v1 = (await save(record("甲", { art: png }))).data.id as string;
        const v2 = (await save(record("甲", { art: webp }), { replaces: v1 })).data.id as string;
        const other = (await save(record("乙", { art: webp }))).data.id as string;
        expect((await call("DELETE", `/factions/${v2}`)).data).toEqual({ records: 2, art: 1 });
        expect(((await call("GET", "/factions")).data as unknown as FactionList).factions.map((f) => f.id)).toEqual([other]);
        expect((await call("GET", `/factions/${v1}`)).status).toBe(404);
        expect(db.hasArt(png.board)).toBe(false);
        expect(db.hasArt(webp.board)).toBe(true);
        expect((await call("DELETE", `/factions/${v2}`)).status).toBe(404);
    });
});

describe("自制派系接口：修改记录", () => {
    it("新建、改、收录、取消收录、删除各记一条：谁、什么时候、哪个派系；新的在前", async () => {
        const { call, save, as, admin, amin } = await serve();
        const v1 = (await save(record("甲"), {}, as.amin)).data.id as string;
        const v2 = (await save(record("甲改", { start: { coins: 3 } }), { replaces: v1 }, as.amin)).data.id as string;
        await call("POST", `/factions/${v2}/adopt`, { adopted: true });
        await call("POST", `/factions/${v2}/adopt`, { adopted: false });
        await call("DELETE", `/factions/${v2}`, undefined, as.amin);
        const log = (await call("GET", "/factions/log")).data as unknown as FactionLog;
        expect(log.entries.map((e) => [e.action, e.by, e.byAccount, e.factionId, e.name])).toEqual([
            ["delete", "阿明", amin.id, v2, "甲改"], ["unadopt", "秋源", admin.id, v2, "甲改"], ["adopt", "秋源", admin.id, v2, "甲改"],
            ["edit", "阿明", amin.id, v2, "甲改"], ["create", "阿明", amin.id, v1, "甲"],
        ]);
        expect(log.entries[0].removed).toEqual({ records: 2, art: 0 });
        expect(log.entries[3].previous).toBe(v1);
        expect(log.entries[0].at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        expect(log.entries.some((e) => "record" in e)).toBe(false);
        // "改了"的那一条带着改了哪些地方；别的不带
        expect(log.entries[3].changes).toEqual(["名字：甲 → 甲改", "开局多拿金币：2 → 3"]);
        expect(log.entries.filter((e) => e.changes !== undefined)).toHaveLength(1);
    });
    it("删了就是删了（12-10）：删除那一条不留内容，也没有单独读一条的接口；改了哪些地方照样算得出来", async () => {
        const { db, base, call, save } = await serve();
        const v1 = (await save(record("甲"), { author: "秋源" })).data.id as string;
        const v2 = (await save(record("甲", { start: { tools: 1 } }), { author: "秋源", replaces: v1 })).data.id as string;
        await call("DELETE", `/factions/${v2}`);
        const log = (await call("GET", "/factions/log")).data as unknown as FactionLog;
        expect(log.entries.map((e) => e.action)).toEqual(["delete", "edit", "create"]);
        expect(db.getFactionLog(log.entries[0].seq)!.record).toBeUndefined();
        // 两版都删了：改之前那一份从修改记录里找
        expect(log.entries[1].changes).toEqual(["开局多拿金币：2 → 0", "开局多拿工具：0 → 1"]);
        for (const seq of [String(log.entries[0].seq), "1"]) expect((await fetch(`${base}/factions/log/${seq}`)).status, seq).toBe(404);
    });
    it("什么都没变的不记：一模一样的内容又存一次、已经收录了再点收录；没做成的也不记", async () => {
        const { call, save } = await serve();
        const id = (await save(record("甲"))).data.id as string;
        await save(record("甲"), { author: "别人" });
        await call("POST", `/factions/${id}/adopt`, { adopted: false });
        await call("POST", `/factions/${id}/adopt`, { adopted: true });
        await call("POST", `/factions/${id}/adopt`, { adopted: true });
        await save({ ...record("乙"), start: { coins: 99 } });
        await call("DELETE", "/factions/u-0000000000000000");
        await call("POST", "/factions/u-0000000000000000/adopt", { adopted: true });
        const log = (await call("GET", "/factions/log")).data as unknown as FactionLog;
        expect(log.entries.map((e) => e.action)).toEqual(["adopt", "create"]);
    });
    it("改回原来的内容也算一次改；要换下的那一份不存在就算新建", async () => {
        const { call, save } = await serve();
        const v1 = (await save(record("甲"))).data.id as string;
        const v2 = (await save(record("甲", { start: { coins: 3 } }), { replaces: v1 })).data.id as string;
        await save(record("甲"), { replaces: v2 });
        await save(record("乙"), { replaces: "u-0000000000000000" });
        const log = (await call("GET", "/factions/log")).data as unknown as FactionLog;
        expect(log.entries.map((e) => [e.action, e.previous])).toEqual([["create", undefined], ["edit", v2], ["edit", v1], ["create", undefined]]);
    });
    it("翻页：limit 一次要几条，before 要比哪一条更早的", async () => {
        const { call, save } = await serve();
        for (const name of ["甲", "乙", "丙", "丁"]) await save(record(name), { author: "一二三四五六七八九十一二三四五" });
        const page = async (query: string) => ((await call("GET", `/factions/log${query}`)).data as unknown as FactionLog).entries.map((e) => e.name);
        expect(await page("?limit=2")).toEqual(["丁", "丙"]);
        expect(await page("?limit=2&before=3")).toEqual(["乙", "甲"]);
        expect(await page("?limit=abc&before=xyz")).toEqual(["丁", "丙", "乙", "甲"]);
        expect(((await call("GET", "/factions/log?limit=1")).data as unknown as FactionLog).entries[0].by).toBe("秋源");
    });
});

describe("自制派系接口：部署以后游戏服务器自己守的那一道", () => {
    // Caddy 核对过网站密码才会加 X-Site-User；从不设密码的那条路（/colyseus/…）来的请求，Caddy 会把它去掉
    const SITE = { "X-Site-User": "aoi" };
    it("没带“过了网站密码”的记号：读名单、读记录、读图、读修改记录、保存、传图、收录、删除，一律不认", async () => {
        const { db, call } = await serve({}, true);
        db.saveArt(`${sha(PNG)}.png`, PNG);
        db.saveFaction("u-1234567890abcdef", record("甲"), "Alice");
        const tries: [string, string, unknown?][] = [
            ["GET", "/factions"], ["GET", "/factions/u-1234567890abcdef"], ["GET", `/faction-art/${sha(PNG)}.png`],
            ["GET", "/factions/log"],
            ["POST", "/factions", { record: record("乙") }], ["PUT", "/faction-art", WEBP],
            ["POST", "/factions/u-1234567890abcdef/adopt", { adopted: true }], ["DELETE", "/factions/u-1234567890abcdef"],
        ];
        for (const [method, path, body] of tries) {
            const res = await call(method, path, body);
            expect(res.status, `${method} ${path}`).toBe(403);
            expect(res.data.error, `${method} ${path}`).toBe("要先输入网站密码");
            expect((await call(method, path, body, { "X-Site-User": "" })).status, `${method} ${path} 空的记号`).toBe(403);
        }
        // 什么都没被改
        expect(db.countFactions()).toBe(1);
        expect(db.countArt()).toBe(1);
        expect(db.getFaction("u-1234567890abcdef")!.adopted).toBe(false);
    });
    it("带着记号：照常能用", async () => {
        const { call } = await serve({}, true);
        const saved = await call("POST", "/factions", { record: record("甲"), author: "秋源" }, SITE);
        expect(saved.status).toBe(200);
        expect(((await call("GET", "/factions", undefined, SITE)).data as unknown as FactionList).factions.map((f) => f.id)).toEqual([saved.data.id]);
        expect((await call("PUT", "/faction-art", PNG, SITE)).data).toEqual({ file: `${sha(PNG)}.png` });
        expect((await call("POST", `/factions/${saved.data.id as string}/adopt`, { adopted: true }, SITE)).data.adopted).toBe(true);
        expect((await call("DELETE", `/factions/${saved.data.id as string}`, undefined, SITE)).data).toEqual({ records: 1, art: 0 });
    });
    it("开发、测试时不守这一道（前面几组测试都没带记号）", async () => {
        const { call } = await serve({}, false);
        expect((await call("GET", "/factions")).status).toBe(200);
    });
});

describe("小工具", () => {
    it("isLocalAddress：只认本机", () => {
        for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(isLocalAddress(a), a).toBe(true);
        for (const a of ["47.83.150.114", "192.168.1.5", "::ffff:10.0.0.2", "", undefined]) expect(isLocalAddress(a), String(a)).toBe(false);
    });
});

describe("自制派系接口：只能试玩（关掉写）", () => {
    it("开发、测试时开着；部署以后默认关着，AOI_FACTION_WRITES=1 才打开", () => {
        expect(factionWritesOn({})).toBe(true);
        expect(factionWritesOn({ NODE_ENV: "development" })).toBe(true);
        expect(factionWritesOn({ NODE_ENV: "production" })).toBe(false);
        expect(factionWritesOn({ NODE_ENV: "production", AOI_FACTION_WRITES: "1" })).toBe(true);
        expect(factionWritesOn({ NODE_ENV: "production", AOI_FACTION_WRITES: "0" })).toBe(false);
        expect(factionWritesOn({ NODE_ENV: "production", AOI_FACTION_WRITES: "true" })).toBe(false);
    });
    it("关着时：保存、传图、收录、删除都回绝，什么都不改；读名单、读图、读修改记录照常，名单里说明关着", async () => {
        const { db, base, call, save } = await serve({}, false, false);
        // 服务器上本来就有的一份（比如以前存的）
        db.saveArt(`${sha(PNG)}.png`, PNG);
        db.saveFaction("u-1234567890abcdef", record("甲", { art: { board: `${sha(PNG)}.png`, avatar: { x: 0.5, y: 0.5 } } }), "秋源");
        db.logFaction({ action: "create", by: "秋源", factionId: "u-1234567890abcdef", name: "甲", record: record("甲") });

        for (const res of [
            await save(record("乙"), { author: "秋源" }),
            await call("PUT", "/faction-art", WEBP),
            await call("POST", "/factions/u-1234567890abcdef/adopt", { adopted: true, by: "秋源" }),
            await call("DELETE", "/factions/u-1234567890abcdef?by=秋源"),
        ]) expect(res).toMatchObject({ status: 403, data: { error: WRITES_OFF_MESSAGE } });
        expect(db.countFactions()).toBe(1);
        expect(db.countArt()).toBe(1);
        expect(db.getFaction("u-1234567890abcdef")?.adopted).toBe(false);
        expect(db.listFactionLog(10)).toHaveLength(1);

        const list = await call("GET", "/factions");
        expect(list.status).toBe(200);
        expect(list.data.writable).toBe(false);
        expect((list.data.factions as unknown[]).length).toBe(1);
        expect((await call("GET", "/factions/u-1234567890abcdef")).status).toBe(200);
        expect((await call("GET", "/factions/log")).status).toBe(200);
        expect((await fetch(`${base}/faction-art/${sha(PNG)}.png`)).status).toBe(200);
    });
});

describe("自制派系接口：名字不能重（12-10）", () => {
    it("新建的派系和服务器上的重名：回绝；改名改成别人的名字也回绝；不改名、同样的内容再存一次照常", async () => {
        const { db, save } = await serve();
        const a = (await save(record("甲"), { author: "秋源" })).data.id as string;
        const b = (await save(record("乙"))).data.id as string;
        const again = await save(record("甲", { start: { coins: 9 } }));
        expect(again.status).toBe(409);
        expect(again.data.error).toBe("服务器上已经有一个叫“甲”的派系了（秋源做的），换一个名字");
        expect((await save(record("甲", { start: { coins: 7 } }), { replaces: b })).status).toBe(409); // 乙改名叫甲
        expect((await save(record("甲"))).status).toBe(200); // 一模一样的内容再存一次
        const changed = await save(record("甲", { start: { coins: 9 } }), { replaces: a }); // 甲改了数，名字不变
        expect(changed.status).toBe(200);
        expect(db.listFactions().map((f) => (f.record as { name: string }).name).sort()).toEqual(["乙", "甲"]);
    });
});

describe("自制派系挂到账户下（M8-2）", () => {
    it("没登录：保存、传图、收录、删除、转给别人都要先登录，什么都不改；读照常", async () => {
        const { db, call, save, as } = await serve();
        const id = (await save(record("甲"))).data.id as string;
        for (const res of [
            await save(record("乙"), {}, as.nobody),
            await call("PUT", "/faction-art", WEBP, as.nobody),
            await call("POST", `/factions/${id}/adopt`, { adopted: true }, as.nobody),
            await call("POST", `/factions/${id}/owner`, { nickname: "阿明" }, as.nobody),
            await call("DELETE", `/factions/${id}`, undefined, as.nobody),
        ]) expect(res).toMatchObject({ status: 401, data: { error: LOGIN_REQUIRED } });
        expect(db.countFactions()).toBe(1);
        expect(db.countArt()).toBe(0);
        expect((await call("GET", "/factions", undefined, as.nobody)).status).toBe(200);
        expect((await call("GET", `/factions/${id}`, undefined, as.nobody)).status).toBe(200);
    });

    it("自己的能改、能删；别人的不能（只能复制一份去改）；管理员都能", async () => {
        const { db, accounts, call, save, as, amin } = await serve();
        const hong = accounts.create("hong@x.com", "小红", "h");
        const asHong = { [SESSION_HEADER]: accounts.startSession(hong.id) };
        const v1 = (await save(record("甲"), {}, as.amin)).data as unknown as FactionEntry;
        expect(v1).toMatchObject({ owner: amin.id, ownerName: "阿明" });
        // 别人：改、删都不行
        expect(await save(record("甲", { start: { coins: 3 } }), { replaces: v1.id }, asHong)).toMatchObject({ status: 403, data: { error: NOT_YOURS } });
        expect(await call("DELETE", `/factions/${v1.id}`, undefined, asHong)).toMatchObject({ status: 403, data: { error: NOT_YOURS } });
        // 别人存一份一模一样的（没说改它）：也不行，不能借这个把它算成自己的
        expect((await save(record("甲"), {}, asHong)).status).toBe(409);
        // 复制一份去改（新建，换个名字）：可以，归自己
        const copy = (await save(record("甲的改版", { start: { coins: 4 } }), {}, asHong)).data as unknown as FactionEntry;
        expect(copy.owner).toBe(hong.id);
        // 自己改：新的一份还是自己的
        const v2 = (await save(record("甲", { start: { coins: 3 } }), { replaces: v1.id }, as.amin)).data as unknown as FactionEntry;
        expect(v2.owner).toBe(amin.id);
        // 管理员改别人的：主人不变
        const v3 = (await save(record("甲", { start: { coins: 5 } }), { replaces: v2.id })).data as unknown as FactionEntry;
        expect(v3.owner).toBe(amin.id);
        expect(db.listFactions().map((f) => f.id).sort()).toEqual([copy.id, v3.id].sort());
        // 管理员删别人的：可以
        expect((await call("DELETE", `/factions/${copy.id}`)).status).toBe(200);
        // 自己删自己的：可以
        expect((await call("DELETE", `/factions/${v3.id}`, undefined, as.amin)).status).toBe(200);
        expect(db.countFactions()).toBe(0);
    });

    it("收录、取消收录、转给别人：只有管理员", async () => {
        const { call, save, as, amin, admin } = await serve();
        const id = (await save(record("甲"), {}, as.amin)).data.id as string;
        expect(await call("POST", `/factions/${id}/adopt`, { adopted: true }, as.amin)).toMatchObject({ status: 403, data: { error: ADMIN_ONLY } });
        expect(await call("POST", `/factions/${id}/owner`, { nickname: "秋源" }, as.amin)).toMatchObject({ status: 403, data: { error: ADMIN_ONLY } });
        expect((await call("POST", `/factions/${id}/adopt`, { adopted: true })).data).toMatchObject({ adopted: true, readopt: false });
        expect((await call("POST", `/factions/${id}/owner`, { nickname: "没这人" })).status).toBe(404);
        expect((await call("POST", `/factions/${id}/owner`, { nickname: " 秋源 " })).data).toMatchObject({ owner: admin.id, ownerName: "秋源" });
        expect((await call("POST", `/factions/${id}/owner`, { nickname: "" })).data).toMatchObject({ owner: "", ownerName: null });
        expect((await call("POST", `/factions/${id}/owner`, { nickname: "阿明" })).data).toMatchObject({ owner: amin.id });
    });

    it("作者改收录了的派系：新的一份变回未收录、等再收录，修改记录多一条取消收录；管理员再收录以后不再等；管理员改的接着收录", async () => {
        const { call, save, as } = await serve();
        const v1 = (await save(record("甲"), {}, as.amin)).data.id as string;
        await call("POST", `/factions/${v1}/adopt`, { adopted: true });
        const v2 = (await save(record("甲", { start: { coins: 3 } }), { replaces: v1 }, as.amin)).data as unknown as FactionEntry;
        expect(v2).toMatchObject({ adopted: false, readopt: true });
        const log = ((await call("GET", "/factions/log?limit=2")).data as unknown as FactionLog).entries;
        expect(log.map((e) => [e.action, e.by, e.factionId])).toEqual([["unadopt", "阿明", v2.id], ["edit", "阿明", v2.id]]);
        // 等再收录的时候作者又改了一次：还是等着
        const v3 = (await save(record("甲", { start: { coins: 4 } }), { replaces: v2.id }, as.amin)).data as unknown as FactionEntry;
        expect(v3).toMatchObject({ adopted: false, readopt: true });
        expect((await call("POST", `/factions/${v3.id}/adopt`, { adopted: true })).data).toMatchObject({ adopted: true, readopt: false });
        // 管理员改：接着收录，不用再等
        const v4 = (await save(record("甲", { start: { coins: 5 } }), { replaces: v3.id })).data as unknown as FactionEntry;
        expect(v4).toMatchObject({ adopted: true, readopt: false });
        // 作者也能删收录了的
        expect((await call("DELETE", `/factions/${v4.id}`, undefined, as.amin)).status).toBe(200);
    });

    it("没有主人的派系（“内置”的、还没人认领的）：只有管理员能改、能删", async () => {
        const { db, call, save, as } = await serve();
        db.saveFaction("u-1234567890abcdef", record("野牛"), "内置");
        expect(db.getFaction("u-1234567890abcdef")?.owner).toBe("");
        expect((await save(record("野牛", { start: { coins: 3 } }), { replaces: "u-1234567890abcdef" }, as.amin)).status).toBe(403);
        expect((await call("DELETE", "/factions/u-1234567890abcdef", undefined, as.amin)).status).toBe(403);
        const edited = (await save(record("野牛", { start: { coins: 3 } }), { replaces: "u-1234567890abcdef" })).data as unknown as FactionEntry;
        expect(edited.owner).toBe("");
    });

    it("每个账户最多存几个派系：只算最新的那一份；到了上限新的存不了，改自己的照常", async () => {
        const { save, as } = await serve({ perAccount: 2 });
        const a = (await save(record("甲"), {}, as.amin)).data.id as string;
        await save(record("乙"), {}, as.amin);
        expect((await save(record("丙"), {}, as.amin)).status).toBe(409);
        expect((await save(record("甲", { start: { coins: 3 } }), { replaces: a }, as.amin)).status).toBe(200);
        expect((await save(record("丙"))).status).toBe(200);   // 别人不受影响
    });
});

describe("按名字认领派系（M8-2）", () => {
    it("第一版的作者名和注册时的昵称相同（不分大小写、全角半角）、还没有主人的，归这个账户，连旧版一起；“内置”的不认领；只做一次", async () => {
        const db = new GameStore(":memory:");
        const accounts = new AccountStore(db);
        db.saveFaction("u-000000000000000a", record("甲"), "ＡＢＣ");
        db.saveFaction("u-000000000000000b", record("甲改"), "别人改的", "u-000000000000000a");   // 第一版的作者还是 ＡＢＣ
        db.saveFaction("u-000000000000000c", record("乙"), "abc");
        db.saveFaction("u-000000000000000d", record("丙"), "内置");
        db.saveFaction("u-000000000000000e", record("丁"), "别人");
        const someone = accounts.create("x@x.com", "某人", "h");
        db.setFactionOwner("u-000000000000000c", someone.id);   // 已经有主人的不动
        const abc = accounts.create("abc@x.com", "Abc", "h");
        accounts.claimFactionsOnce();
        expect(db.getFaction("u-000000000000000b")?.owner).toBe(abc.id);
        expect(db.getFaction("u-000000000000000a")?.owner).toBe(abc.id);
        expect(db.getFaction("u-000000000000000c")?.owner).toBe(someone.id);
        expect(db.getFaction("u-000000000000000d")?.owner).toBe("");
        expect(db.getFaction("u-000000000000000e")?.owner).toBe("");
        // 只做一次：之后再来的派系不会因为重启被认领（之后注册的账户在注册时认领）
        db.saveFaction("u-000000000000000f", record("戊"), "abc");
        accounts.claimFactionsOnce();
        expect(db.getFaction("u-000000000000000f")?.owner).toBe("");
        expect(accounts.claimFactions(abc)).toEqual(["u-000000000000000f"]);
    });
});
