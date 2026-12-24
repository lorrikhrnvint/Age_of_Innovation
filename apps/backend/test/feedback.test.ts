// 玩家反馈与管理员反馈表（src/feedbackApi.ts、src/feedbackStore.ts）测试
import { describe, it, expect, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";
import { hashPassword } from "../src/accounts/passwords.js";
import { RateLimiter } from "../src/accounts/rateLimit.js";
import { FeedbackStore } from "../src/feedbackStore.js";
import {
    FEEDBACK_CONTENT_MAX, FEEDBACK_NOTE_MAX, FEEDBACK_PER_HOUR, feedbackRoutes,
    type FeedbackList, type FeedbackSubmitted, type FeedbackUnseen, type MyFeedbackList,
} from "../src/feedbackApi.js";

let server: Server | null = null;
afterEach(async () => {
    if (server !== null) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
});

/** 最小合法 1×1 PNG 图片（base64） */
const TINY_PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function serve(now?: () => number) {
    const games = new GameStore(":memory:");
    const db = new AccountStore(games);
    const store = new FeedbackStore(games);
    const boss = db.create("boss@x.com", "管理员", await hashPassword("password1"));
    db.setAdmin(boss.id, true);
    const player = db.create("player@x.com", "小创", await hashPassword("password1"));
    const other = db.create("other@x.com", "路人乙", await hashPassword("password1"));
    const as = {
        boss: { [SESSION_HEADER]: db.startSession(boss.id) },
        player: { [SESSION_HEADER]: db.startSession(player.id) },
        other: { [SESSION_HEADER]: db.startSession(other.id) },
        guest: {} as Record<string, string>,
    };
    const app = express();
    feedbackRoutes(app, { accounts: db, feedbacks: store, guard: false, limiter: new RateLimiter(now) });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.player) => {
        const res = await fetch(base + path, {
            method,
            headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const ct = res.headers.get("content-type") ?? "";
        if (ct.includes("application/json")) {
            return { status: res.status, ct, data: await res.json() as Record<string, unknown>, raw: null };
        }
        return { status: res.status, ct, data: null, raw: new Uint8Array(await res.arrayBuffer()) };
    };
    return { games, db, store, boss, player, as, call };
}

describe("玩家反馈与管理员反馈表", () => {
    it("登录玩家与未登录游客均可提交反馈（含来源、邮箱、昵称、正文、可选图片），并自动落库", async () => {
        const { as, call, player } = await serve();

        // 1. 登录玩家带截图提交：服务端以登录账户邮箱与昵称为准
        const r1 = await call("POST", "/api/feedback", {
            source: "房间 88KBB（对局中） · 弹窗「终局结算」 · #/room/88KBB",
            email: "spoof@evil.com",
            nickname: "假名字",
            content: "终局结算里数值曲线图在手机上有点挤。",
            imageDataUrl: TINY_PNG_DATA_URL,
        }, as.player);
        expect(r1.status).toBe(200);
        const f1 = (r1.data as unknown as FeedbackSubmitted).feedback;
        expect(f1.id).toMatch(/^f-[a-z0-9]{10}$/);
        expect(f1.accountId).toBe(player.id);
        expect(f1.email).toBe("player@x.com");
        expect(f1.nickname).toBe("小创");
        expect(f1.source).toContain("房间 88KBB");
        expect(f1.source).toContain("终局结算");
        expect(f1.hasImage).toBe(true);
        expect(f1.imageMime).toBe("image/png");
        expect(f1.status).toBe("received");
        expect(f1.adminNote).toBe("");

        // 2. 未登录游客无图提交
        const r2 = await call("POST", "/api/feedback", {
            source: "首页 · #/",
            email: "",
            nickname: "路人甲",
            content: "首页很简洁，希望增加快捷键提示。",
        }, as.guest);
        expect(r2.status).toBe(200);
        const f2 = (r2.data as unknown as FeedbackSubmitted).feedback;
        expect(f2.accountId).toBe("");
        expect(f2.nickname).toBe("路人甲");
        expect(f2.hasImage).toBe(false);
        expect(f2.status).toBe("received");

        // 3. 管理员读取反馈列表与图片
        const list = await call("GET", "/api/admin/feedback", undefined, as.boss);
        expect(list.status).toBe(200);
        const items = (list.data as unknown as FeedbackList).feedbacks;
        expect(items).toHaveLength(2);
        expect(items[0].id).toBe(f2.id);
        expect(items[1].id).toBe(f1.id);

        const img = await call("GET", `/api/admin/feedback/${f1.id}/image`, undefined, as.boss);
        expect(img.status).toBe(200);
        expect(img.ct).toContain("image/png");
        expect(img.raw!.byteLength).toBeGreaterThan(20);

        const noImg = await call("GET", `/api/admin/feedback/${f2.id}/image`, undefined, as.boss);
        expect(noImg.status).toBe(404);
    });

    it("校验必填、300 字上限、图片魔数以及频率限制", async () => {
        const { as, call } = await serve();

        expect((await call("POST", "/api/feedback", { source: "首页", content: "   " })).status).toBe(400);
        expect((await call("POST", "/api/feedback", { source: "首页", content: "字".repeat(FEEDBACK_CONTENT_MAX + 1) })).status).toBe(400);
        expect((await call("POST", "/api/feedback", { source: "首页", content: "字".repeat(FEEDBACK_CONTENT_MAX) })).status).toBe(200);

        // 伪造 PNG 头部的非图片文本被拒绝
        const fakePng = `data:image/png;base64,${Buffer.from("not-a-real-png-file-at-all").toString("base64")}`;
        expect((await call("POST", "/api/feedback", { source: "首页", content: "附图", imageDataUrl: fakePng })).status).toBe(400);
        expect((await call("POST", "/api/feedback", { source: "首页", content: "附图", imageDataUrl: "data:text/html;base64,PGh0bWw+" })).status).toBe(400);

        // 频率限制（前面已成功提交 1 条）
        for (let i = 1; i < FEEDBACK_PER_HOUR; i++) {
            expect((await call("POST", "/api/feedback", { source: "首页", content: `第 ${i} 条` })).status).toBe(200);
        }
        expect((await call("POST", "/api/feedback", { source: "首页", content: "超限" })).status).toBe(429);
    });

    it("管理员可切换状态（已收到 / 已处理 / 已挂起）并保存备注，普通玩家与游客无权访问管理接口", async () => {
        const { as, call } = await serve();
        const created = ((await call("POST", "/api/feedback", { source: "规则速查", content: "某条规则缺图" })).data as unknown as FeedbackSubmitted).feedback;

        // 权限拦截
        expect((await call("GET", "/api/admin/feedback", undefined, as.guest)).status).toBe(401);
        expect((await call("GET", "/api/admin/feedback", undefined, as.player)).status).toBe(403);
        expect((await call("POST", `/api/admin/feedback/${created.id}`, { status: "resolved", adminNote: "越权" }, as.player)).status).toBe(403);

        // 管理员改为已挂起并写备注
        const p1 = await call("POST", `/api/admin/feedback/${created.id}`, { status: "pending", adminNote: "等下周一起改图" }, as.boss);
        expect(p1.status).toBe(200);
        expect((p1.data as unknown as FeedbackSubmitted).feedback).toMatchObject({ status: "pending", adminNote: "等下周一起改图" });

        // 管理员改为已处理
        const p2 = await call("POST", `/api/admin/feedback/${created.id}`, { status: "resolved", adminNote: "已补齐图片" }, as.boss);
        expect(p2.status).toBe(200);
        expect((p2.data as unknown as FeedbackSubmitted).feedback).toMatchObject({ status: "resolved", adminNote: "已补齐图片" });

        // 非法状态 / 备注超长 / 不存在的编号
        expect((await call("POST", `/api/admin/feedback/${created.id}`, { status: "invalid", adminNote: "" }, as.boss)).status).toBe(400);
        expect((await call("POST", `/api/admin/feedback/${created.id}`, { status: "received", adminNote: "备".repeat(FEEDBACK_NOTE_MAX + 1) }, as.boss)).status).toBe(400);
        expect((await call("POST", "/api/admin/feedback/f-notexists0", { status: "resolved", adminNote: "" }, as.boss)).status).toBe(404);
    });

    it("玩家可查看「我的反馈」、拉取本人截图，并在管理员更新反馈状态时收到未读提示且打开后清零", async () => {
        const { as, call } = await serve();

        // 未登录不可访问我的反馈
        expect((await call("GET", "/api/feedback/mine", undefined, as.guest)).status).toBe(401);
        expect((await call("GET", "/api/feedback/mine/unseen", undefined, as.guest)).status).toBe(401);

        // 小创提交带图反馈；路人乙提交一条反馈
        const f1 = ((await call("POST", "/api/feedback", {
            source: "房间 99ABC · #/room/99ABC",
            content: "手机端地图缩放有点卡",
            imageDataUrl: TINY_PNG_DATA_URL,
        }, as.player)).data as unknown as FeedbackSubmitted).feedback;
        await call("POST", "/api/feedback", { source: "首页", content: "别人的反馈" }, as.other);

        // 刚提交时未读更新为 0；我的反馈只看得到自己的、不含管理员内部备注
        expect(((await call("GET", "/api/feedback/mine/unseen", undefined, as.player)).data as unknown as FeedbackUnseen).count).toBe(0);
        const mine0 = ((await call("GET", "/api/feedback/mine", undefined, as.player)).data as unknown as MyFeedbackList).feedbacks;
        expect(mine0).toHaveLength(1);
        expect(mine0[0]).toMatchObject({ id: f1.id, status: "received", unseen: false, hasImage: true });
        expect("adminNote" in mine0[0]).toBe(false);

        // 本人可读自己的附图，别人读不到（404）
        expect((await call("GET", `/api/feedback/${f1.id}/image`, undefined, as.player)).status).toBe(200);
        expect((await call("GET", `/api/feedback/${f1.id}/image`, undefined, as.other)).status).toBe(404);

        // 管理员仅改内部备注、不改状态：不触发玩家未读提醒
        await call("POST", `/api/admin/feedback/${f1.id}`, { status: "received", adminNote: "内部排查中" }, as.boss);
        expect(((await call("GET", "/api/feedback/mine/unseen", undefined, as.player)).data as unknown as FeedbackUnseen).count).toBe(0);

        // 管理员把状态改为「已挂起」：玩家收到 1 条状态更新提醒
        await call("POST", `/api/admin/feedback/${f1.id}`, { status: "pending", adminNote: "等下版本优化" }, as.boss);
        expect(((await call("GET", "/api/feedback/mine/unseen", undefined, as.player)).data as unknown as FeedbackUnseen).count).toBe(1);
        const mine1 = ((await call("GET", "/api/feedback/mine", undefined, as.player)).data as unknown as MyFeedbackList).feedbacks;
        expect(mine1[0]).toMatchObject({ id: f1.id, status: "pending", unseen: true });

        // 玩家打开「我的反馈」标为已读后，未读数清零
        const seen = await call("POST", "/api/feedback/mine/seen", { ids: [f1.id] }, as.player);
        expect(seen.status).toBe(200);
        expect((seen.data as unknown as FeedbackUnseen).count).toBe(0);
        expect(((await call("GET", "/api/feedback/mine/unseen", undefined, as.player)).data as unknown as FeedbackUnseen).count).toBe(0);

        // 管理员后续再改成「已处理」：玩家再次收到提醒
        await call("POST", `/api/admin/feedback/${f1.id}`, { status: "resolved", adminNote: "已修复上线" }, as.boss);
        expect(((await call("GET", "/api/feedback/mine/unseen", undefined, as.player)).data as unknown as FeedbackUnseen).count).toBe(1);
    });
});
