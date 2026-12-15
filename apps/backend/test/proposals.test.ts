// 能力的投稿和提案箱（src/proposalApi.ts、src/proposalStore.ts，M7-5 第 5 步）。
// 和 adminUsers.test.ts 一样：单独开一个只挂这些路由的小服务，端口让系统随便给；每个测试用自己的一份内存存档
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { catalogItem, emptyAbilityTexts, type AbilityTexts } from "@aoi/community";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";
import { hashPassword } from "../src/accounts/passwords.js";
import { RateLimiter } from "../src/accounts/rateLimit.js";
import { ProposalStore } from "../src/proposalStore.js";
import {
    PROPOSAL_NOTE_MAX, PROPOSAL_OPEN_MAX, PROPOSAL_PER_HOUR, PROPOSAL_SEEN_MAX, PROPOSAL_TEXTS_MAX, proposalRoutes,
    type ProposalDetail, type ProposalList, type ProposalSubmitted, type ProposalUnseen, type ProposalView,
} from "../src/proposalApi.js";

let server: Server | null = null;
afterEach(async () => {
    if (server !== null) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
});

/** 仓库里的一个能力文件，改个名字当成玩家写的 */
const SOURCE = readFileSync(new URL("../../../packages/community/src/abilities/scholarExtra.js", import.meta.url), "utf8");
const codeOf = (key: string) => SOURCE.replace('key: "scholarExtra"', `key: "${key}"`);

async function serve(now?: () => number) {
    const games = new GameStore(":memory:");
    const db = new AccountStore(games);
    const proposals = new ProposalStore(games);
    const boss = db.create("boss@x.com", "秋源", await hashPassword("password1"));
    db.setAdmin(boss.id, true);
    const amin = db.create("amin@x.com", "阿明", await hashPassword("password1"));
    const lan = db.create("lan@x.com", "小蓝", await hashPassword("password1"));
    const as = {
        boss: { [SESSION_HEADER]: db.startSession(boss.id) },
        amin: { [SESSION_HEADER]: db.startSession(amin.id) },
        lan: { [SESSION_HEADER]: db.startSession(lan.id) },
    };
    const app = express();
    proposalRoutes(app, { accounts: db, proposals, guard: false, limiter: new RateLimiter(now) });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.amin) => {
        const res = await fetch(base + path, {
            method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() as Record<string, unknown> };
    };
    /** 投一份，返回它 */
    const submit = async (key: string, note = "", headers = as.amin) => {
        const reply = await call("POST", "/api/proposals", { code: codeOf(key), note }, headers);
        expect(reply.status, JSON.stringify(reply.data)).toBe(200);
        return reply.data as unknown as ProposalSubmitted;
    };
    return { games, db, proposals, boss, amin, lan, as, call, submit };
}

const listOf = (data: unknown) => (data as ProposalList).proposals;

describe("投稿（M7-5）", () => {
    it("要登录：没登录的 401", async () => {
        const { call } = await serve();
        for (const [method, path, body] of [
            ["POST", "/api/proposals", { code: codeOf("myExtra"), note: "" }], ["GET", "/api/proposals/mine"], ["GET", "/api/proposals/a-xxxxxxxxxx"],
            ["DELETE", "/api/proposals/a-xxxxxxxxxx"], ["GET", "/api/admin/proposals"], ["POST", "/api/admin/proposals/a-xxxxxxxxxx", { status: "doing", reply: "" }],
            ["GET", "/api/admin/proposals/unseen"], ["POST", "/api/admin/proposals/seen"],
        ] as [string, string, unknown?][]) {
            expect((await call(method, path, body, {})).status, `${method} ${path}`).toBe(401);
        }
    });

    it("投一份：记下是谁、能力的名字（从文字里找的）、说明、大小；状态是“收到”；时间是 ISO；列表里不带代码", async () => {
        const { amin, call, submit } = await serve();
        const { proposal, replaced } = await submit("myExtra", "  给元素法师用的，派学者多升一级  ");
        expect(replaced).toBe(false);
        expect(proposal).toMatchObject({
            key: "myExtra", note: "给元素法师用的，派学者多升一级", status: "received", reply: "", owner: amin.id, ownerName: "阿明",
            bytes: Buffer.byteLength(codeOf("myExtra"), "utf8"),
        });
        expect(proposal.id).toMatch(/^a-[a-z0-9]{10}$/);
        expect(proposal.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        const mine = listOf((await call("GET", "/api/proposals/mine")).data);
        expect(mine).toEqual([proposal]);
        expect("code" in mine[0]).toBe(false);
        // 自己能把代码原样读回来
        const detail = (await call("GET", `/api/proposals/${proposal.id}`)).data as unknown as ProposalDetail;
        expect(detail.code).toBe(codeOf("myExtra"));
    });

    it("不收的：没有代码、太大、说明太长、找不到名字、名字不合规矩、和清单里已有的重名", async () => {
        const { call } = await serve();
        const post = (body: unknown) => call("POST", "/api/proposals", body);
        expect((await post({ note: "没有代码" })).status).toBe(400);
        expect((await post({ code: "   ", note: "" })).status).toBe(400);
        const big = await post({ code: codeOf("myExtra") + "\n// " + "字".repeat(22000), note: "" });
        expect(big.status).toBe(400);
        expect(big.data.error).toContain("最多 64 KB");
        expect((await post({ code: codeOf("myExtra"), note: "长".repeat(PROPOSAL_NOTE_MAX + 1) })).data.error).toContain("说明太长了");
        const nameless = await post({ code: "export default function ability(kit) { return {}; }", note: "" });
        expect(nameless.status).toBe(400);
        expect(nameless.data.problems).toEqual(['没找到这项能力的名字：文件里要写 key: "名字"']);
        expect(((await post({ code: codeOf("My_Extra"), note: "" })).data.problems as string[])[0]).toContain("不合规矩");
        // 仓库里已经有的名字（这份文件原来的名字）
        expect(catalogItem("scholarExtra")).toBeDefined();
        expect(((await post({ code: SOURCE, note: "" })).data.problems as string[])[0]).toContain("清单里已经有“scholarExtra”这一项");
        expect(listOf((await call("GET", "/api/proposals/mine")).data)).toEqual([]);
    });

    it("同一个名字再投是换新版：编号、状态、留言不变，代码和说明换成新的；处理完了的再投是新的一份", async () => {
        const { call, submit, as } = await serve();
        const first = (await submit("myExtra", "第一版")).proposal;
        await call("POST", `/api/admin/proposals/${first.id}`, { status: "doing", reply: "在看了" }, as.boss);
        const again = await call("POST", "/api/proposals", { code: codeOf("myExtra") + "\n// 第二版\n", note: "第二版" });
        const second = again.data as unknown as ProposalSubmitted;
        expect(second.replaced).toBe(true);
        expect(second.proposal).toMatchObject({ id: first.id, status: "doing", reply: "在看了", note: "第二版" });
        expect(((await call("GET", `/api/proposals/${first.id}`)).data as unknown as ProposalDetail).code).toContain("// 第二版");
        expect(listOf((await call("GET", "/api/proposals/mine")).data)).toHaveLength(1);
        // 标成“不做”以后再投：新开一份
        await call("POST", `/api/admin/proposals/${first.id}`, { status: "rejected", reply: "先不做" }, as.boss);
        const third = await submit("myExtra", "第三版");
        expect(third.replaced).toBe(false);
        expect(third.proposal.id).not.toBe(first.id);
        expect(listOf((await call("GET", "/api/proposals/mine")).data).map((p) => p.status).sort()).toEqual(["received", "rejected"]);
    });

    it(`同一个账户还没处理完的最多 ${PROPOSAL_OPEN_MAX} 份：再投新名字的不收，换新版的照收；处理掉一份就又能投；别人不受影响`, async () => {
        const { call, submit, as } = await serve();
        const made: ProposalView[] = [];
        for (let i = 0; i < PROPOSAL_OPEN_MAX; i++) made.push((await submit(`myExtra${i}`)).proposal);
        const over = await call("POST", "/api/proposals", { code: codeOf("oneMore"), note: "" });
        expect(over.status).toBe(400);
        expect(over.data.error).toContain(`${PROPOSAL_OPEN_MAX} 份投稿还没处理完`);
        expect((await submit("myExtra3", "改了一下")).replaced).toBe(true);
        await submit("lanExtra", "", as.lan);
        await call("POST", `/api/admin/proposals/${made[0].id}`, { status: "live", reply: "" }, as.boss);
        expect((await submit("oneMore")).replaced).toBe(false);
    });

    it(`限速：同一个账户一小时里最多投 ${PROPOSAL_PER_HOUR} 次，过了一小时又能投`, async () => {
        let clock = 1_000_000;
        const { call, submit } = await serve(() => clock);
        // 一直换同一个名字的新版，不占名额，只算次数
        for (let i = 0; i < PROPOSAL_PER_HOUR; i++) await submit("myExtra", `第 ${i} 次`);
        const over = await call("POST", "/api/proposals", { code: codeOf("myExtra"), note: "" });
        expect(over.status).toBe(429);
        clock += 61 * 60 * 1000;
        await submit("myExtra", "一小时以后");
    });

    it("别人的投稿看不到、撤不了：回的和“没有这份投稿”一样", async () => {
        const { call, submit, as } = await serve();
        const mine = (await submit("myExtra")).proposal;
        expect(listOf((await call("GET", "/api/proposals/mine", undefined, as.lan)).data)).toEqual([]);
        const peek = await call("GET", `/api/proposals/${mine.id}`, undefined, as.lan);
        expect(peek.status).toBe(404);
        expect(peek.data).toEqual((await call("GET", "/api/proposals/a-nobody0000", undefined, as.lan)).data);
        expect((await call("DELETE", `/api/proposals/${mine.id}`, undefined, as.lan)).status).toBe(404);
        expect(listOf((await call("GET", "/api/proposals/mine")).data)).toHaveLength(1);
    });

    it("撤回：自己的、还没处理完的能撤；处理完了的撤不了", async () => {
        const { call, submit, as } = await serve();
        const a = (await submit("myExtraA")).proposal;
        const b = (await submit("myExtraB")).proposal;
        expect((await call("DELETE", `/api/proposals/${a.id}`)).status).toBe(200);
        await call("POST", `/api/admin/proposals/${b.id}`, { status: "live", reply: "上线了" }, as.boss);
        const kept = await call("DELETE", `/api/proposals/${b.id}`);
        expect(kept.status).toBe(400);
        expect(listOf((await call("GET", "/api/proposals/mine")).data).map((p) => p.key)).toEqual(["myExtraB"]);
    });
});

describe("投稿带的文案（作者的浏览器检查时收的按钮、日志上的字）", () => {
    const TEXTS: AbilityTexts = {
        lines: ["派学者时，那门学科多前进 1 级"], events: ["学科下降越过 1 个能量格"], status: ["派系特殊行动：这一轮还能用"], truncated: false,
        actions: [{ name: "scienceSwap", main: true, labels: ["派系特殊行动：银行 −1，法律 +3"] }],
        decisions: [{ key: "scienceShiftDown", title: "再降哪一门学科", choices: ["银行 −1", "不降了"] }],
    };
    it("带了的：列表里写着带了，看一份时原样拿得到（作者和管理员）；没带的是 null；再投一版换成新的", async () => {
        const { call, as } = await serve();
        const sent = (await call("POST", "/api/proposals", { code: codeOf("withTexts"), note: "", texts: { ...TEXTS, extra: "多出来的字段" } })).data as unknown as ProposalSubmitted;
        expect(sent.proposal.hasTexts).toBe(true);
        const plain = (await call("POST", "/api/proposals", { code: codeOf("noTexts"), note: "" })).data as unknown as ProposalSubmitted;
        expect(plain.proposal.hasTexts).toBe(false);
        expect(listOf((await call("GET", "/api/proposals/mine")).data).map((p) => [p.key, p.hasTexts]).sort()).toEqual([["noTexts", false], ["withTexts", true]]);
        for (const who of [as.amin, as.boss]) {
            expect(((await call("GET", `/api/proposals/${sent.proposal.id}`, undefined, who)).data as unknown as ProposalDetail).texts).toEqual(TEXTS);
        }
        expect(((await call("GET", `/api/proposals/${plain.proposal.id}`)).data as unknown as ProposalDetail).texts).toBeNull();
        // 再投一版，这一次没带：原来的文案不留（它是照旧代码收的）
        await call("POST", "/api/proposals", { code: codeOf("withTexts") + "\n// 第二版\n", note: "" });
        expect(((await call("GET", `/api/proposals/${sent.proposal.id}`)).data as unknown as ProposalDetail).texts).toBeNull();
    });
    it("形状不对的、整理完还是太大的当没带，投稿照收", async () => {
        const { call } = await serve();
        for (const [key, texts] of [["badShape", "一段文字"], ["badList", { ...emptyAbilityTexts(), lines: "一句" }], ["badGroup", { ...emptyAbilityTexts(), actions: [3] }]] as [string, unknown][]) {
            const sent = await call("POST", "/api/proposals", { code: codeOf(key), note: "", texts });
            expect(sent.status, key).toBe(200);
            expect((sent.data as unknown as ProposalSubmitted).proposal.hasTexts, key).toBe(false);
        }
        // 三组都塞满、每句都顶到最长：形状是对的，整理以后还是超过上限
        const full = Array.from({ length: 40 }, (_, i) => `${i}`.padEnd(200, "字"));
        const huge = { ...emptyAbilityTexts(), actions: Array.from({ length: 3 }, (_, i) => ({ name: `a${i}`, main: true, labels: full })) };
        expect(Buffer.byteLength(JSON.stringify(huge), "utf8")).toBeGreaterThan(PROPOSAL_TEXTS_MAX);
        const big = await call("POST", "/api/proposals", { code: codeOf("tooBig"), note: "", texts: huge });
        expect(big.status).toBe(200);
        expect((big.data as unknown as ProposalSubmitted).proposal.hasTexts).toBe(false);
        // 一组塞满的没超：照收
        const fits = await call("POST", "/api/proposals", { code: codeOf("fits"), note: "", texts: { ...huge, actions: huge.actions.slice(0, 1) } });
        expect((fits.data as unknown as ProposalSubmitted).proposal.hasTexts).toBe(true);
    });
    it("表是没有文案那一栏的时候建的：打开时补上，原来的投稿读得出来", () => {
        const games = new GameStore(":memory:");
        games.db.exec(`
            CREATE TABLE ability_proposals (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', code TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'received', reply TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO ability_proposals (id, owner, key, code) VALUES ('a-old0000000', 'p-someone000', 'oldOne', 'export default function ability(kit) {}');
        `);
        const proposals = new ProposalStore(games);
        expect(proposals.byId("a-old0000000")).toMatchObject({ key: "oldOne", hasTexts: false });
        expect(proposals.textsOf("a-old0000000")).toBe("");
        expect(proposals.submit("p-someone000", "newOne", "", "代码", "{}").row.hasTexts).toBe(true);
    });
});

describe("提案箱（M7-5）", () => {
    it("只有管理员能用：普通账户 403", async () => {
        const { call, submit } = await serve();
        const one = (await submit("myExtra")).proposal;
        expect((await call("GET", "/api/admin/proposals")).status).toBe(403);
        expect((await call("POST", `/api/admin/proposals/${one.id}`, { status: "doing", reply: "" })).status).toBe(403);
    });

    it("列表：所有人的投稿，带作者现在的昵称，不带代码；管理员能读每一份的代码", async () => {
        const { db, amin, call, submit, as } = await serve();
        const a = (await submit("myExtra", "阿明的")).proposal;
        const b = (await submit("lanExtra", "小蓝的", as.lan)).proposal;
        db.setNickname(amin.id, "阿明明");
        const all = listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data);
        expect(all.map((p) => [p.key, p.ownerName]).sort()).toEqual([["lanExtra", "小蓝"], ["myExtra", "阿明明"]]);
        expect(all.every((p) => !("code" in p))).toBe(true);
        for (const p of [a, b]) {
            const detail = (await call("GET", `/api/proposals/${p.id}`, undefined, as.boss)).data as unknown as ProposalDetail;
            expect(detail.code).toBe(codeOf(p.key));
        }
    });

    it("改状态、留言：作者在“我的投稿”里看得到；状态写错、留言太长、编号不对的不收", async () => {
        const { call, submit, as } = await serve();
        const one = (await submit("myExtra")).proposal;
        const done = await call("POST", `/api/admin/proposals/${one.id}`, { status: "live", reply: "  放进去了，谢谢  " }, as.boss);
        expect(done.data).toMatchObject({ id: one.id, status: "live", reply: "放进去了，谢谢" });
        expect(listOf((await call("GET", "/api/proposals/mine")).data)[0]).toMatchObject({ status: "live", reply: "放进去了，谢谢" });
        expect((await call("POST", `/api/admin/proposals/${one.id}`, { status: "done", reply: "" }, as.boss)).status).toBe(400);
        expect((await call("POST", `/api/admin/proposals/${one.id}`, { status: "doing", reply: "长".repeat(PROPOSAL_NOTE_MAX + 1) }, as.boss)).status).toBe(400);
        expect((await call("POST", "/api/admin/proposals/a-nobody0000", { status: "doing", reply: "" }, as.boss)).status).toBe(404);
    });
});

describe("提案箱的提醒：管理员还没看过的投稿（M7-6）", () => {
    const unseen = async (call: Awaited<ReturnType<typeof serve>>["call"], headers: Record<string, string>) =>
        ((await call("GET", "/api/admin/proposals/unseen", undefined, headers)).data as unknown as ProposalUnseen).count;

    it("刚投的算没看过：管理员数得到、列表里标着；普通账户问不到，作者那边看不到这个标记", async () => {
        const { call, submit, as } = await serve();
        expect(await unseen(call, as.boss)).toBe(0);
        const one = (await submit("myExtra")).proposal;
        expect(one.news).toBe("");
        expect(await unseen(call, as.boss)).toBe(1);
        expect(listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data)[0].news).toBe("new");
        expect(listOf((await call("GET", "/api/proposals/mine")).data)[0].news).toBe("");
        expect(((await call("GET", `/api/proposals/${one.id}`)).data as unknown as ProposalDetail).news).toBe("");
        expect((await call("GET", "/api/admin/proposals/unseen")).status).toBe(403);
        expect((await call("POST", "/api/admin/proposals/seen")).status).toBe(403);
        expect(await unseen(call, as.boss)).toBe(1);
    });

    it("打开提案箱都标成看过：数字清零，“最后一次变动”的时间不动；作者又投一版重新算，标的是“又投了一版”", async () => {
        const { proposals, call, submit, as } = await serve();
        const one = (await submit("myExtra")).proposal;
        await submit("lanExtra", "", as.lan);
        expect(await unseen(call, as.boss)).toBe(2);
        const before = proposals.byId(one.id)!.updatedAt;
        // "seen" 不会被当成一份投稿的编号（那样回的是 404）；回的是还剩几份没看过
        expect(await call("POST", "/api/admin/proposals/seen", undefined, as.boss)).toEqual({ status: 200, data: { count: 0 } });
        expect(await unseen(call, as.boss)).toBe(0);
        expect(listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data).map((p) => p.news)).toEqual(["", ""]);
        expect(proposals.byId(one.id)).toMatchObject({ updatedAt: before, status: "received" });
        expect((await submit("myExtra", "改了一处")).replaced).toBe(true);
        expect(await unseen(call, as.boss)).toBe(1);
        const again = listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data);
        expect(again.find((p) => p.id === one.id)!.news).toBe("version");
        expect(again.find((p) => p.key === "lanExtra")!.news).toBe("");
    });

    it("还没看过就又投一版的，还是“刚投的”；改了状态、留言的那一份算看过；撤回的不再数", async () => {
        const { call, submit, as } = await serve();
        const a = (await submit("myExtra")).proposal;
        await submit("myExtra", "第二版");
        const b = (await submit("lanExtra", "", as.lan)).proposal;
        const all = listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data);
        expect(all.find((p) => p.id === a.id)!.news).toBe("new");
        expect(await unseen(call, as.boss)).toBe(2);
        const reviewed = await call("POST", `/api/admin/proposals/${a.id}`, { status: "doing", reply: "在看" }, as.boss);
        expect(reviewed.data).toMatchObject({ status: "doing", news: "" });
        expect(await unseen(call, as.boss)).toBe(1);
        // 状态是“在做”的，作者又投一版也算
        await submit("myExtra", "第三版");
        expect(await unseen(call, as.boss)).toBe(2);
        expect((await call("DELETE", `/api/proposals/${b.id}`, undefined, as.lan)).status).toBe(200);
        expect(await unseen(call, as.boss)).toBe(1);
    });

    it("只标列表里看到的那几份：列表读出来以后才投上来的还算新的；ids 写得不对的不收", async () => {
        const { call, submit, as } = await serve();
        const a = (await submit("myExtra")).proposal;
        const shown = listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data).map((p) => p.id);
        const late = (await submit("lanExtra", "", as.lan)).proposal;
        expect(await call("POST", "/api/admin/proposals/seen", { ids: [...shown, "a-nobody0000"] }, as.boss)).toEqual({ status: 200, data: { count: 1 } });
        const after = listOf((await call("GET", "/api/admin/proposals", undefined, as.boss)).data);
        expect(after.find((p) => p.id === a.id)!.news).toBe("");
        expect(after.find((p) => p.id === late.id)!.news).toBe("new");
        for (const ids of ["a-xxxxxxxxxx", [1, 2], Array.from({ length: PROPOSAL_SEEN_MAX + 1 }, () => "a-xxxxxxxxxx")]) {
            expect((await call("POST", "/api/admin/proposals/seen", { ids }, as.boss)).status).toBe(400);
        }
        expect(await unseen(call, as.boss)).toBe(1);
    });

    it("表是没有这一栏的时候建的：打开时补上，还停在“收到”的当成没看过，别的当成看过", () => {
        const games = new GameStore(":memory:");
        games.db.exec(`
            CREATE TABLE ability_proposals (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', code TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'received', reply TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                texts TEXT NOT NULL DEFAULT ''
            );
            INSERT INTO ability_proposals (id, owner, key, code) VALUES ('a-old0000000', 'p-someone000', 'oldOne', '代码');
            INSERT INTO ability_proposals (id, owner, key, code, status) VALUES ('a-old0000001', 'p-someone000', 'oldTwo', '代码', 'doing');
            INSERT INTO ability_proposals (id, owner, key, code, status) VALUES ('a-old0000002', 'p-someone000', 'oldThree', '代码', 'live');
        `);
        const proposals = new ProposalStore(games);
        expect(proposals.listAll().map((row) => [row.key, row.news]).sort()).toEqual([["oldOne", "new"], ["oldThree", ""], ["oldTwo", ""]]);
        expect(proposals.unseenCount()).toBe(1);
        // 再打开一次（服务器重启）：不会把看过的又标回去
        proposals.markSeen();
        expect(new ProposalStore(games).unseenCount()).toBe(0);
    });
});

describe("服务器从头到尾不运行投稿里的代码", () => {
    it("代码一加载就会留下记号、会抛错的也照收：存进去、读出来一字不差，记号没出现", async () => {
        const mark = "__aoiProposalRan";
        const hostile = `globalThis.${mark} = true;\nthrow new Error("这份代码被运行了");\nexport default function ability(kit) {\n    globalThis.${mark} = true;\n    return { key: "hostileOne" };\n}\n`;
        const { call, as } = await serve();
        const sent = await call("POST", "/api/proposals", { code: hostile, note: "看看服务器会不会运行它" });
        expect(sent.status).toBe(200);
        const { proposal } = sent.data as unknown as ProposalSubmitted;
        expect(proposal.key).toBe("hostileOne");
        // 把用得到这份投稿的接口都走一遍
        await call("GET", "/api/proposals/mine");
        await call("GET", "/api/admin/proposals", undefined, as.boss);
        await call("GET", "/api/admin/proposals/unseen", undefined, as.boss);
        await call("POST", "/api/admin/proposals/seen", undefined, as.boss);
        await call("POST", `/api/admin/proposals/${proposal.id}`, { status: "doing", reply: "在看" }, as.boss);
        const detail = (await call("GET", `/api/proposals/${proposal.id}`, undefined, as.boss)).data as unknown as ProposalDetail;
        expect(detail.code).toBe(hostile);
        expect((globalThis as Record<string, unknown>)[mark]).toBeUndefined();
        // 清单里也没有多出这一项
        expect(catalogItem("hostileOne")).toBeUndefined();
    });

    it("投稿的两个文件里没有加载、执行代码的写法", () => {
        for (const file of ["proposalApi.ts", "proposalStore.ts"]) {
            const text = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
            expect(text, file).not.toMatch(/\bloadAbility\b|\bregisterAbility\b|\bcheckAbilityCode\b|\beval\b|new Function|\bimport\s*\(|\bvm\b/);
        }
    });
});
