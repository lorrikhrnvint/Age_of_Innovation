// 玩家反馈存储：存在和对局、账户同一个 SQLite 文件里（表 feedbacks），跟着现有备份走。
// 反馈状态：received（已收到）、resolved（已处理）、pending（已挂起）。
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { store as defaultStore, type GameStore } from "./rooms/store.js";

/** 反馈状态：已收到 / 已处理 / 已挂起 */
export const FEEDBACK_STATUSES = ["received", "resolved", "pending"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** 反馈追问/回复的发送方：玩家自己 / 管理员 */
export type FeedbackReplySender = "user" | "admin";

export interface FeedbackReplyRow {
    id: number;
    feedbackId: string;
    sender: FeedbackReplySender;
    nickname: string;
    content: string;
    createdAt: string;
}

export interface FeedbackRow {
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
    /** 按时间顺序排列的追问与回复记录 */
    replies: FeedbackReplyRow[];
    /** 管理员修改反馈状态或备注留言/回复后、玩家还没看过时为 true */
    userUnseen: boolean;
    /** 玩家提交新反馈或回复管理员后、管理员还没看过时为 true */
    adminUnseen: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface CreateFeedbackInput {
    accountId?: string;
    source: string;
    email: string;
    nickname: string;
    content: string;
    imageMime?: string;
    imageData?: Uint8Array | null;
}

interface DbRow {
    id: string;
    account_id: string;
    source: string;
    email: string;
    nickname: string;
    content: string;
    has_image: number;
    image_mime: string;
    status: string;
    admin_note: string;
    user_unseen: number;
    admin_unseen: number;
    created_at: string;
    updated_at: string;
}

interface DbReplyRow {
    id: number;
    feedback_id: string;
    sender: string;
    nickname: string;
    content: string;
    created_at: string;
}

const COLUMNS = "id, account_id, source, email, nickname, content, (image_data IS NOT NULL AND length(image_data) > 0) AS has_image, image_mime, status, admin_note, user_unseen, admin_unseen, created_at, updated_at";

const toStatus = (s: string): FeedbackStatus => (
    s === "resolved" || s === "pending" ? s : "received"
);

const toReplyRow = (r: DbReplyRow): FeedbackReplyRow => ({
    id: r.id,
    feedbackId: r.feedback_id,
    sender: r.sender === "admin" ? "admin" : "user",
    nickname: r.nickname,
    content: r.content,
    createdAt: r.created_at,
});

const toRow = (r: DbRow, replies: FeedbackReplyRow[] = []): FeedbackRow => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source,
    email: r.email,
    nickname: r.nickname,
    content: r.content,
    hasImage: r.has_image === 1,
    imageMime: r.image_mime,
    status: toStatus(r.status),
    adminNote: r.admin_note,
    replies,
    userUnseen: r.user_unseen === 1,
    adminUnseen: r.admin_unseen === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
});

function newFeedbackId(): string {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    return "f-" + Array.from(randomBytes(10), (b) => chars[b % chars.length]).join("");
}

export class FeedbackStore {
    private db: DatabaseSync;

    constructor(games: GameStore) {
        this.db = games.db;
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS feedbacks (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                nickname TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                image_mime TEXT NOT NULL DEFAULT '',
                image_data BLOB,
                status TEXT NOT NULL DEFAULT 'received',
                admin_note TEXT NOT NULL DEFAULT '',
                user_unseen INTEGER NOT NULL DEFAULT 0,
                admin_unseen INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS feedbacks_created ON feedbacks (created_at DESC);
            CREATE INDEX IF NOT EXISTS feedbacks_account ON feedbacks (account_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS feedback_replies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                feedback_id TEXT NOT NULL,
                sender TEXT NOT NULL,
                nickname TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS feedback_replies_feedback ON feedback_replies (feedback_id, id ASC);
        `);
        const columns = this.db.prepare("PRAGMA table_info(feedbacks)").all() as { name: string }[];
        if (!columns.some((c) => c.name === "user_unseen")) {
            this.db.exec("ALTER TABLE feedbacks ADD COLUMN user_unseen INTEGER NOT NULL DEFAULT 0");
        }
        if (!columns.some((c) => c.name === "admin_unseen")) {
            this.db.exec("ALTER TABLE feedbacks ADD COLUMN admin_unseen INTEGER NOT NULL DEFAULT 0");
            // 已有记录中还停在“已收到”的视为管理员未看过，打开一次反馈表即可清零
            this.db.exec("UPDATE feedbacks SET admin_unseen = 1 WHERE status = 'received'");
        }
    }

    create(input: CreateFeedbackInput): FeedbackRow {
        const id = newFeedbackId();
        const hasImg = input.imageData !== undefined && input.imageData !== null && input.imageData.byteLength > 0;
        this.db.prepare(
            `INSERT INTO feedbacks (id, account_id, source, email, nickname, content, image_mime, image_data, status, admin_note, admin_unseen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'received', '', 1)`,
        ).run(
            id,
            input.accountId ?? "",
            input.source,
            input.email,
            input.nickname,
            input.content,
            hasImg ? (input.imageMime ?? "") : "",
            hasImg ? input.imageData! : null,
        );
        return this.byId(id)!;
    }

    private repliesOf(ids: readonly string[]): Map<string, FeedbackReplyRow[]> {
        const out = new Map<string, FeedbackReplyRow[]>();
        if (ids.length === 0) return out;
        const placeholders = ids.map(() => "?").join(", ");
        const rows = this.db.prepare(
            `SELECT id, feedback_id, sender, nickname, content, created_at FROM feedback_replies WHERE feedback_id IN (${placeholders}) ORDER BY id ASC`,
        ).all(...ids) as unknown as DbReplyRow[];
        for (const r of rows) {
            const list = out.get(r.feedback_id);
            const item = toReplyRow(r);
            if (list === undefined) out.set(r.feedback_id, [item]);
            else list.push(item);
        }
        return out;
    }

    byId(id: string): FeedbackRow | null {
        const row = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks WHERE id = ?`).get(id) as DbRow | undefined;
        if (row === undefined) return null;
        return toRow(row, this.repliesOf([id]).get(id) ?? []);
    }

    listAll(): FeedbackRow[] {
        const rows = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks ORDER BY created_at DESC, rowid DESC`).all() as unknown as DbRow[];
        const replies = this.repliesOf(rows.map((r) => r.id));
        return rows.map((r) => toRow(r, replies.get(r.id) ?? []));
    }

    listOf(accountId: string): FeedbackRow[] {
        const rows = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks WHERE account_id = ? ORDER BY created_at DESC, rowid DESC`).all(accountId) as unknown as DbRow[];
        const replies = this.repliesOf(rows.map((r) => r.id));
        return rows.map((r) => toRow(r, replies.get(r.id) ?? []));
    }

    unseenCountOf(accountId: string): number {
        const row = this.db.prepare("SELECT COUNT(*) AS n FROM feedbacks WHERE account_id = ? AND user_unseen = 1").get(accountId) as { n: number };
        return row.n;
    }

    markSeen(accountId: string, ids?: readonly string[]): number {
        if (ids === undefined) {
            this.db.prepare("UPDATE feedbacks SET user_unseen = 0 WHERE account_id = ? AND user_unseen = 1").run(accountId);
        } else if (ids.length > 0) {
            const stmt = this.db.prepare("UPDATE feedbacks SET user_unseen = 0 WHERE account_id = ? AND id = ? AND user_unseen = 1");
            for (const id of ids) stmt.run(accountId, id);
        }
        return this.unseenCountOf(accountId);
    }

    adminUnseenCount(): number {
        const row = this.db.prepare("SELECT COUNT(*) AS n FROM feedbacks WHERE admin_unseen = 1").get() as { n: number };
        return row.n;
    }

    markAdminSeen(ids?: readonly string[]): number {
        if (ids === undefined) {
            this.db.prepare("UPDATE feedbacks SET admin_unseen = 0 WHERE admin_unseen = 1").run();
        } else if (ids.length > 0) {
            const stmt = this.db.prepare("UPDATE feedbacks SET admin_unseen = 0 WHERE id = ? AND admin_unseen = 1");
            for (const id of ids) stmt.run(id);
        }
        return this.adminUnseenCount();
    }

    imageOf(id: string): { mime: string; data: Uint8Array } | null {
        const row = this.db.prepare("SELECT image_mime, image_data FROM feedbacks WHERE id = ?").get(id) as
            | { image_mime: string; image_data: Uint8Array | null }
            | undefined;
        if (!row || !row.image_data || row.image_data.byteLength === 0) return null;
        return { mime: row.image_mime || "image/png", data: row.image_data };
    }

    review(id: string, status: FeedbackStatus, adminNote: string): FeedbackRow | null {
        const before = this.byId(id);
        if (before === null) return null;
        // 反馈状态或管理员备注留言发生变化（且归属登录账户）时置为玩家未读提醒；管理员保存即视为管理员已看
        const changedForUser = before.status !== status || before.adminNote !== adminNote;
        const notifyUser = before.accountId !== "" && changedForUser ? 1 : (before.userUnseen ? 1 : 0);
        const result = this.db.prepare(
            "UPDATE feedbacks SET status = ?, admin_note = ?, user_unseen = ?, admin_unseen = 0, updated_at = datetime('now') WHERE id = ?",
        ).run(status, adminNote, notifyUser, id);
        return result.changes > 0 ? this.byId(id) : null;
    }

    /** 追加一条玩家回复或管理员回复，并同步更新对方的未读提醒与 updated_at */
    addReply(id: string, sender: FeedbackReplySender, nickname: string, content: string): FeedbackRow | null {
        const before = this.byId(id);
        if (before === null) return null;
        this.db.prepare(
            "INSERT INTO feedback_replies (feedback_id, sender, nickname, content) VALUES (?, ?, ?, ?)",
        ).run(id, sender, nickname, content);
        if (sender === "user") {
            this.db.prepare(
                "UPDATE feedbacks SET admin_unseen = 1, updated_at = datetime('now') WHERE id = ?",
            ).run(id);
        } else {
            const notifyUser = before.accountId !== "" ? 1 : 0;
            this.db.prepare(
                "UPDATE feedbacks SET user_unseen = ?, admin_unseen = 0, updated_at = datetime('now') WHERE id = ?",
            ).run(notifyUser, id);
        }
        return this.byId(id);
    }
}

export const feedbacks = new FeedbackStore(defaultStore);
