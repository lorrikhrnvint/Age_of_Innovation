// 全服全局聊天接口：所有用户（含未登录访客）均可见，记录永久保留在 SQLite 的 global_chat 表中。
//
//   GET  /api/chat/global   拉取全局聊天记录（支持 ?after=seq 增量拉取、?before=seq 加载更早历史、?limit=N）
//   POST /api/chat/global   发送一条全局聊天（需登录，记当前账户昵称与 ID，永久保存）
import express, { type Application, type Response } from "express";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, siteGuard } from "./accounts/accountApi.js";
import { store, type GlobalChatEntry } from "./rooms/store.js";
import { CHAT_TEXT_MAX } from "./rooms/GameRoom.js";

export type { GlobalChatEntry };

export interface GlobalChatList {
    messages: GlobalChatEntry[];
    hasMore: boolean;
}

export interface GlobalChatPostReply {
    message: GlobalChatEntry;
}

/** 同一账户连续发送全局聊天的最短间隔（防刷屏；测试环境不限流） */
const COOLDOWN_MS = process.env.VITEST ? 0 : 800;

export function globalChatRoutes(app: Application, accounts: AccountStore = defaultAccounts, guard: boolean = process.env.NODE_ENV === "production") {
    const api = express.Router();
    const json = express.json({ limit: "8kb" });
    const lastSentAt = new Map<string, number>();

    // 所有用户（包括未登录访客）均可见
    api.get("/api/chat/global", siteGuard(guard), (req, res) => {
        const parseOptInt = (v: unknown): number | undefined => {
            if (typeof v !== "string" || v.trim() === "") return undefined;
            const n = Number(v);
            return Number.isInteger(n) && n >= 0 ? n : undefined;
        };
        const after = parseOptInt(req.query.after);
        const before = parseOptInt(req.query.before);
        const limit = parseOptInt(req.query.limit);
        const body: GlobalChatList = store.listGlobalChat({ after, before, limit });
        res.json(body);
    });

    // 发送全局聊天：需登录
    api.post("/api/chat/global", siteGuard(guard), requireAccount(accounts), json, (req, res: Response) => {
        const who = res.locals.account as Account;
        const raw = typeof req.body?.text === "string" ? req.body.text.trim() : "";
        if (raw.length === 0) return res.status(400).json({ error: "消息不能为空" });
        if (raw.length > CHAT_TEXT_MAX) return res.status(400).json({ error: `单条消息最多 ${CHAT_TEXT_MAX} 个字` });

        if (COOLDOWN_MS > 0) {
            const now = Date.now();
            const prev = lastSentAt.get(who.id) ?? 0;
            if (now - prev < COOLDOWN_MS) return res.status(429).json({ error: "发言太快了，请稍后再发" });
            lastSentAt.set(who.id, now);
        }

        const message = store.appendGlobalChat(who.id, who.nickname, raw);
        const body: GlobalChatPostReply = { message };
        res.json(body);
    });

    app.use(api);
}
