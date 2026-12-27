// 玩家反馈存储：存在和对局、账户同一个 SQLite 文件里（表 feedbacks），跟着现有备份走。
// 反馈状态：received（已收到）、resolved（已处理）、pending（已挂起）。
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { store as defaultStore, type GameStore } from "./rooms/store.js";

/** 反馈状态：已收到 / 已处理 / 已挂起 */
export const FEEDBACK_STATUSES = ["received", "resolved", "pending"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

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
    /** 管理员修改反馈状态或备注留言后、玩家还没看过时为 true */
    userUnseen: boolean;
    /** 玩家提交新反馈后、管理员还没看过时为 true */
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

const COLUMNS = "id, account_id, source, email, nickname, content, (image_data IS NOT NULL AND length(image_data) > 0) AS has_image, image_mime, status, admin_note, user_unseen, admin_unseen, created_at, updated_at";

const toStatus = (s: string): FeedbackStatus => (
    s === "resolved" || s === "pending" ? s : "received"
);

const toRow = (r: DbRow): FeedbackRow => ({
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

    byId(id: string): FeedbackRow | null {
        const row = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks WHERE id = ?`).get(id) as DbRow | undefined;
        return row === undefined ? null : toRow(row);
    }

    listAll(): FeedbackRow[] {
        const rows = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks ORDER BY created_at DESC, rowid DESC`).all() as unknown as DbRow[];
        return rows.map(toRow);
    }

    listOf(accountId: string): FeedbackRow[] {
        const rows = this.db.prepare(`SELECT ${COLUMNS} FROM feedbacks WHERE account_id = ? ORDER BY created_at DESC, rowid DESC`).all(accountId) as unknown as DbRow[];
        return rows.map(toRow);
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
}

export const feedbacks = new FeedbackStore(defaultStore);
