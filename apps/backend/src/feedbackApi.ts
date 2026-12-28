// 玩家反馈接口与管理员反馈表接口：
//
//   POST /api/feedback                  提交一条反馈（登录用户与未登录游客均可提交；登录时优先采用账户邮箱/昵称）
//   GET  /api/feedback/mine             我提交的反馈列表（含状态、管理员备注留言与未读更新标记；需登录）
//   GET  /api/feedback/mine/unseen      我有几条反馈的状态或管理员留言有更新还没看过（红点提醒用；需登录）
//   POST /api/feedback/mine/seen        将我的反馈更新标成已看：{ ids? }；回还剩几条未看（需登录）
//   GET  /api/feedback/:id/image        获取自己提交的反馈附带的图片（本人或管理员可读；需登录）
//   POST /api/feedback/:id/reply        玩家在「我的反馈」中回复管理员（本人可用；需登录）
//   GET  /api/admin/feedback            反馈表：所有反馈列表（不含图片二进制，含管理员未读标记，仅管理员）
//   GET  /api/admin/feedback/unseen     管理员有几条新反馈还没看过（红点提醒用；仅管理员）
//   POST /api/admin/feedback/seen       将反馈表中的新反馈标成已看：{ ids? }；回还剩几条未看（仅管理员）
//   GET  /api/admin/feedback/:id/image  获取某条反馈附带的图片（仅管理员）
//   POST /api/admin/feedback/:id        修改反馈状态（已收到/已处理/已挂起）与管理员备注留言（仅管理员）
//   POST /api/admin/feedback/:id/reply  管理员在反馈表中追加一条回复给玩家（仅管理员）
import express, { type Application, type Request, type Response } from "express";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, sessionToken, siteGuard } from "./accounts/accountApi.js";
import { RateLimiter } from "./accounts/rateLimit.js";
import {
    FEEDBACK_STATUSES, feedbacks as defaultFeedbacks,
    type FeedbackReplyRow, type FeedbackReplySender, type FeedbackRow, type FeedbackStatus, type FeedbackStore,
} from "./feedbackStore.js";

export type { FeedbackReplySender, FeedbackStatus };

/** 反馈内容最多 300 个字符 */
export const FEEDBACK_CONTENT_MAX = 300;
/** 来源说明最多 300 个字符 */
export const FEEDBACK_SOURCE_MAX = 300;
/** 邮箱最多 120 个字符 */
export const FEEDBACK_EMAIL_MAX = 120;
/** 昵称最多 40 个字符 */
export const FEEDBACK_NICKNAME_MAX = 40;
/** 管理员备注最多 500 个字符 */
export const FEEDBACK_NOTE_MAX = 500;
/** 玩家/管理员单条回复最多 500 个字符 */
export const FEEDBACK_REPLY_MAX = 500;
/** 附加图片最大 2 MB */
export const FEEDBACK_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** 同一用户 / IP 每小时最多提交 20 条反馈 */
export const FEEDBACK_PER_HOUR = 20;

/** 一次最多把几条标成已看 */
export const FEEDBACK_SEEN_MAX = 500;

export interface FeedbackReplyView {
    id: number;
    sender: FeedbackReplySender;
    nickname: string;
    content: string;
    createdAt: string;
}

export interface FeedbackView {
    id: string;
    accountId: string;
    source: string;
    email: string;
    nickname: string;
    content: string;
    hasImage: boolean;
    imageMime: string;
    status: FeedbackStatus;
    adminNote: string;
    replies: FeedbackReplyView[];
    /** 管理员还没看过的新反馈或玩家新回复标记（仅管理员反馈表列表带，别处为 false） */
    adminUnseen: boolean;
    createdAt: string;
    updatedAt: string;
}

/** 玩家看到的自己的反馈（含管理员备注留言、回复对话与未读更新标记） */
export interface MyFeedbackView {
    id: string;
    source: string;
    content: string;
    hasImage: boolean;
    imageMime: string;
    status: FeedbackStatus;
    adminNote: string;
    replies: FeedbackReplyView[];
    unseen: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface MyFeedbackUpdated {
    feedback: MyFeedbackView;
}

export interface MyFeedbackList {
    feedbacks: MyFeedbackView[];
}

export interface FeedbackUnseen {
    count: number;
}

export interface FeedbackList {
    feedbacks: FeedbackView[];
}

export interface FeedbackSubmitted {
    feedback: FeedbackView;
}

export interface FeedbackApiOptions {
    accounts?: AccountStore;
    feedbacks?: FeedbackStore;
    guard?: boolean;
    limiter?: RateLimiter;
}

const HOUR = 60 * 60 * 1000;
const iso = (t: string) => t.replace(" ", "T") + "Z";
const charLen = (text: string) => [...text].length;

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

/** 校验图片文件头（PNG / JPEG / WebP / GIF），防止伪装成图片的非图片数据 */
function detectImageMime(bytes: Uint8Array): string | null {
    if (bytes.byteLength < 12) return null;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
        return "image/png";
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return "image/jpeg";
    }
    // GIF: GIF87a / GIF89a
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
        && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
        return "image/gif";
    }
    // WebP: RIFF....WEBP
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
        return "image/webp";
    }
    return null;
}

function parseDataUrl(raw: unknown): { mime: string; data: Uint8Array } | { error: string } | null {
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw !== "string") return { error: "图片格式不对" };
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(raw.trim());
    if (m === null) return { error: "仅支持 PNG、JPG、WebP、GIF 图片" };
    const buf = Buffer.from(m[2], "base64");
    if (buf.byteLength === 0) return { error: "图片内容为空" };
    if (buf.byteLength > FEEDBACK_IMAGE_MAX_BYTES) {
        return { error: `图片太大了，最多 ${FEEDBACK_IMAGE_MAX_BYTES / (1024 * 1024)} MB` };
    }
    const detected = detectImageMime(buf);
    if (detected === null) return { error: "图片文件损坏或格式不受支持（仅支持 PNG、JPG、WebP、GIF）" };
    return { mime: detected, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
}

function clientKey(req: Request, account: Account | null): string {
    if (account !== null) return `feedback:acc:${account.id}`;
    const forwarded = req.header("x-forwarded-for")?.split(",")[0]?.trim();
    return `feedback:ip:${forwarded || req.socket.remoteAddress || "unknown"}`;
}

export function feedbackRoutes(app: Application, opts: FeedbackApiOptions = {}) {
    const accounts = opts.accounts ?? defaultAccounts;
    const store = opts.feedbacks ?? defaultFeedbacks;
    const guard = opts.guard ?? process.env.NODE_ENV === "production";
    const limiter = opts.limiter ?? new RateLimiter();

    const me = (res: Response) => res.locals.account as Account;
    const replyView = (r: FeedbackReplyRow): FeedbackReplyView => ({
        id: r.id,
        sender: r.sender,
        nickname: r.nickname,
        content: r.content,
        createdAt: iso(r.createdAt),
    });
    const view = (row: FeedbackRow, inbox = false): FeedbackView => ({
        id: row.id,
        accountId: row.accountId,
        source: row.source,
        email: row.email,
        nickname: row.nickname,
        content: row.content,
        hasImage: row.hasImage,
        imageMime: row.imageMime,
        status: row.status,
        adminNote: row.adminNote,
        replies: row.replies.map(replyView),
        adminUnseen: inbox ? row.adminUnseen : false,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    });
    const myView = (row: FeedbackRow): MyFeedbackView => ({
        id: row.id,
        source: row.source,
        content: row.content,
        hasImage: row.hasImage,
        imageMime: row.imageMime,
        status: row.status,
        adminNote: row.adminNote,
        replies: row.replies.map(replyView),
        unseen: row.userUnseen,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    });

    const api = express.Router();
    // 图片最大 2 MB，base64 约 2.7 MB，JSON 上限设为 4 MB
    api.use("/api/feedback", siteGuard(guard), express.json({ limit: "4mb" }));
    api.use(["/api/feedback/mine", "/api/feedback/:id/image", "/api/feedback/:id/reply"], requireAccount(accounts));
    api.use("/api/admin/feedback", siteGuard(guard), requireAccount(accounts), express.json({ limit: "64kb" }), (_req, res, next) => {
        if (!me(res).admin) return fail(res, 403, "只有管理员能看");
        next();
    });

    api.post("/api/feedback", (req, res) => {
        const account = accounts.sessionAccount(sessionToken(req));
        const key = clientKey(req, account);
        if (limiter.count(key, HOUR) >= FEEDBACK_PER_HOUR) {
            return fail(res, 429, "提交得太勤了，过一会儿再试");
        }
        const rawContent: unknown = req.body?.content;
        const content = typeof rawContent === "string" ? rawContent.trim() : "";
        if (content === "") return fail(res, 400, "请填写反馈内容");
        if (charLen(content) > FEEDBACK_CONTENT_MAX) {
            return fail(res, 400, `反馈内容最多 ${FEEDBACK_CONTENT_MAX} 字`);
        }

        const rawSource = typeof req.body?.source === "string" ? req.body.source.trim() : "";
        const source = [...rawSource].slice(0, FEEDBACK_SOURCE_MAX).join("");

        const rawEmail = account?.email ?? (typeof req.body?.email === "string" ? req.body.email.trim() : "");
        const email = [...rawEmail].slice(0, FEEDBACK_EMAIL_MAX).join("");

        const rawNickname = account?.nickname ?? (typeof req.body?.nickname === "string" ? req.body.nickname.trim() : "");
        const nickname = [...rawNickname].slice(0, FEEDBACK_NICKNAME_MAX).join("");

        const parsedImg = parseDataUrl(req.body?.imageDataUrl);
        if (parsedImg !== null && "error" in parsedImg) {
            return fail(res, 400, parsedImg.error);
        }

        limiter.hit(key, HOUR);
        const row = store.create({
            accountId: account?.id ?? "",
            source,
            email,
            nickname,
            content,
            imageMime: parsedImg?.mime ?? "",
            imageData: parsedImg?.data ?? null,
        });
        const body: FeedbackSubmitted = { feedback: view(row) };
        res.json(body);
    });

    api.get("/api/feedback/mine", (_req, res) => {
        const body: MyFeedbackList = { feedbacks: store.listOf(me(res).id).map(myView) };
        res.json(body);
    });

    api.get("/api/feedback/mine/unseen", (_req, res) => {
        const body: FeedbackUnseen = { count: store.unseenCountOf(me(res).id) };
        res.json(body);
    });

    api.post("/api/feedback/mine/seen", (req, res) => {
        const raw: unknown = req.body?.ids;
        if (raw !== undefined) {
            if (!Array.isArray(raw) || raw.length > FEEDBACK_SEEN_MAX || raw.some((x) => typeof x !== "string" || x === "")) {
                return fail(res, 400, "ids 格式不对");
            }
        }
        const body: FeedbackUnseen = { count: store.markSeen(me(res).id, raw as string[] | undefined) };
        res.json(body);
    });

    api.get("/api/feedback/:id/image", (req, res) => {
        const id = String(req.params.id);
        const row = store.byId(id);
        const account = me(res);
        if (row === null || (row.accountId !== account.id && !account.admin)) {
            return fail(res, 404, "没有这张图片");
        }
        const img = store.imageOf(id);
        if (img === null) return fail(res, 404, "没有这张图片");
        res.set("Cache-Control", "private, max-age=3600");
        res.type(img.mime).send(Buffer.from(img.data));
    });

    api.post("/api/feedback/:id/reply", (req, res) => {
        const account = me(res);
        const key = clientKey(req, account);
        if (limiter.count(key, HOUR) >= FEEDBACK_PER_HOUR) {
            return fail(res, 429, "回复得太勤了，过一会儿再试");
        }
        const id = String(req.params.id);
        const row = store.byId(id);
        if (row === null || row.accountId !== account.id) {
            return fail(res, 404, "没有这条反馈");
        }
        const rawContent: unknown = req.body?.content;
        const content = typeof rawContent === "string" ? rawContent.trim() : "";
        if (content === "") return fail(res, 400, "请填写回复内容");
        if (charLen(content) > FEEDBACK_REPLY_MAX) {
            return fail(res, 400, `回复内容最多 ${FEEDBACK_REPLY_MAX} 字`);
        }
        limiter.hit(key, HOUR);
        const updated = store.addReply(id, "user", account.nickname, content)!;
        const body: MyFeedbackUpdated = { feedback: myView(updated) };
        res.json(body);
    });

    api.get("/api/admin/feedback", (_req, res) => {
        const body: FeedbackList = { feedbacks: store.listAll().map((row) => view(row, true)) };
        res.json(body);
    });

    api.get("/api/admin/feedback/unseen", (_req, res) => {
        const body: FeedbackUnseen = { count: store.adminUnseenCount() };
        res.json(body);
    });

    api.post("/api/admin/feedback/seen", (req, res) => {
        const raw: unknown = req.body?.ids;
        if (raw !== undefined) {
            if (!Array.isArray(raw) || raw.length > FEEDBACK_SEEN_MAX || raw.some((x) => typeof x !== "string" || x === "")) {
                return fail(res, 400, "ids 格式不对");
            }
        }
        const body: FeedbackUnseen = { count: store.markAdminSeen(raw as string[] | undefined) };
        res.json(body);
    });

    api.get("/api/admin/feedback/:id/image", (req, res) => {
        const img = store.imageOf(String(req.params.id));
        if (img === null) return fail(res, 404, "没有这张图片");
        res.set("Cache-Control", "private, max-age=3600");
        res.type(img.mime).send(Buffer.from(img.data));
    });

    api.post("/api/admin/feedback/:id", (req, res) => {
        const status: unknown = req.body?.status;
        const adminNote = typeof req.body?.adminNote === "string" ? req.body.adminNote.trim() : "";
        if (typeof status !== "string" || !(FEEDBACK_STATUSES as readonly string[]).includes(status)) {
            return fail(res, 400, "反馈状态不对");
        }
        if (charLen(adminNote) > FEEDBACK_NOTE_MAX) {
            return fail(res, 400, `管理员备注最多 ${FEEDBACK_NOTE_MAX} 字`);
        }
        const row = store.review(String(req.params.id), status as FeedbackStatus, adminNote);
        if (row === null) return fail(res, 404, "没有这条反馈");
        res.json({ feedback: view(row) });
    });

    api.post("/api/admin/feedback/:id/reply", (req, res) => {
        const rawContent: unknown = req.body?.content;
        const content = typeof rawContent === "string" ? rawContent.trim() : "";
        if (content === "") return fail(res, 400, "请填写回复内容");
        if (charLen(content) > FEEDBACK_REPLY_MAX) {
            return fail(res, 400, `回复内容最多 ${FEEDBACK_REPLY_MAX} 字`);
        }
        const updated = store.addReply(String(req.params.id), "admin", me(res).nickname || "管理员", content);
        if (updated === null) return fail(res, 404, "没有这条反馈");
        res.json({ feedback: view(updated) });
    });

    app.use(api);
}
