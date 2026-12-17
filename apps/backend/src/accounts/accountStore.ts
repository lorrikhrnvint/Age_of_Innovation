// 账户和登录（M8-1）：存在和对局同一个 SQLite 文件里，多两张表。
//
//   users     一个账户一行：编号、邮箱、昵称、注册时填的昵称、密码的哈希、是不是管理员、停用了没有……
//   sessions  一次登录一行：令牌的哈希、是谁、什么时候过期
//
// 登录以后服务器发给网页一串随机的会话令牌（session token），网页每次请求带上。
// 库里只存令牌的哈希（sha256）：库泄露了也拿不到能用的令牌。退出、改密码、停用时把这一行删掉，令牌就作废了。
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { store as defaultStore, type GameStore, type SavedSeat } from "../rooms/store.js";
import { nameKey } from "./names.js";
import { readPrefs, type AccountPrefs } from "./prefs.js";

/** 登录记住多久：90 天，期间来过就顺延 */
export const SESSION_DAYS = 90;
/** 最近一次来的时间多久记一次（不用每个请求都写库） */
const TOUCH_MINUTES = 60;

/** 一个账户（不含密码） */
export interface Account {
    /** p- 加 10 位随机字符，永远不变 */
    id: string;
    email: string;
    nickname: string;
    /** 注册时填的昵称：以后按它把老对局归过来（M8-3），改昵称不影响它 */
    registeredNickname: string;
    admin: boolean;
    disabled: boolean;
    /** 管理员重置过密码：下次登录先改密码 */
    mustChangePassword: boolean;
    /** UTC，"2026-12-11 01:30:00" */
    createdAt: string;
    lastSeenAt: string | null;
}

/** 管理账户的页面上一行：账户加几个数 */
export interface AccountStats extends Account {
    /** 坐过几局（归到他名下的座位，一局算一次） */
    games: number;
    /** 名下几个派系（每个派系算最新的那一份） */
    factions: number;
    /** 现在有几处登录着（没过期的会话） */
    sessions: number;
}

interface UserRow {
    id: string; email: string; nickname: string; registered_nickname: string; password_hash: string;
    is_admin: number; disabled: number; must_change_password: number; created_at: string; last_seen_at: string | null;
}

const toAccount = (r: UserRow): Account => ({
    id: r.id, email: r.email, nickname: r.nickname, registeredNickname: r.registered_nickname,
    admin: r.is_admin === 1, disabled: r.disabled === 1, mustChangePassword: r.must_change_password === 1,
    createdAt: r.created_at, lastSeenAt: r.last_seen_at,
});

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function newUserId(): string {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    return "p-" + Array.from(randomBytes(10), (b) => chars[b % chars.length]).join("");
}

export class AccountStore {
    private db: DatabaseSync;
    /** "这个名字下有几局老对局"的缓存：对局数变了就重算 */
    private oldGamesCache: { stamp: string; counts: Map<string, number> } | null = null;

    constructor(private games: GameStore) {
        this.db = games.db;
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                nickname TEXT NOT NULL,
                nickname_key TEXT NOT NULL UNIQUE,
                registered_nickname TEXT NOT NULL,
                registered_key TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_admin INTEGER NOT NULL DEFAULT 0,
                disabled INTEGER NOT NULL DEFAULT 0,
                must_change_password INTEGER NOT NULL DEFAULT 0,
                prefs TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                last_seen_at TEXT
            );
            CREATE INDEX IF NOT EXISTS users_registered_key ON users (registered_key);
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users (id),
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
                expires_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
        `);
        // 存档格式的版本记号在 rooms/store.ts 的 SCHEMA_VERSION
    }

    // ---------- 账户 ----------

    /** 建一个账户。邮箱、昵称有没有重复要先查过（emailTaken、nameTaken） */
    create(email: string, nickname: string, passwordHash: string): Account {
        const id = newUserId();
        const key = nameKey(nickname);
        this.db.prepare(`
            INSERT INTO users (id, email, nickname, nickname_key, registered_nickname, registered_key, password_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(id, email, nickname, key, nickname, key, passwordHash);
        return this.byId(id)!;
    }

    byId(id: string): Account | null {
        const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
        return row ? toAccount(row) : null;
    }

    byEmail(email: string): Account | null {
        const row = this.db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
        return row ? toAccount(row) : null;
    }

    /** 登录用：账户和密码的哈希 */
    withPassword(email: string): { account: Account; passwordHash: string } | null {
        const row = this.db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
        return row ? { account: toAccount(row), passwordHash: row.password_hash } : null;
    }

    passwordHashOf(id: string): string | null {
        const row = this.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id) as { password_hash: string } | undefined;
        return row?.password_hash ?? null;
    }

    /** 现在叫这个昵称的账户（不分大小写、全角半角）；没有是 null */
    byNickname(name: string): Account | null {
        const row = this.db.prepare("SELECT * FROM users WHERE nickname_key = ?").get(nameKey(name)) as UserRow | undefined;
        return row ? toAccount(row) : null;
    }

    /**
     * 按注册时的昵称认领还没有主人的派系（M8-2）：第一版的作者名和它相同的，都归这个账户。"内置"的不认领。
     * 注册时认领一次；M8-2 部署那天对已经注册的账户各认领一次（claimFactionsOnce）
     */
    claimFactions(account: Account): string[] {
        return this.games.claimFactionsByName(account.registeredNickname, account.id, ["内置"]);
    }

    /** 存档里还没做过就对所有账户认领一次（M8-2 部署以后第一次启动时） */
    claimFactionsOnce(): void {
        if (this.games.getMeta("factions-claimed") !== null) return;
        for (const a of this.list()) {
            const ids = this.claimFactions(a);
            if (ids.length > 0) console.log(`派系归到账户 ${a.id}（${a.nickname}）名下：${ids.join("、")}`);
        }
        this.games.setMeta("factions-claimed", "1");
    }

    /**
     * 按注册时的昵称认领老对局的座位（M8-3，见 rooms/store.ts 的 claimSeatsByName）。
     * 注册时认领一次；M8-3 部署那天对已经注册的账户各认领一次（claimSeatsOnce）
     */
    claimSeats(account: Account): string[] {
        return this.games.claimSeatsByName(account.registeredNickname, account.id);
    }

    /** 存档里还没做过就对所有账户认领一次老对局（M8-3 部署以后第一次启动时）。先注册的先认领 */
    claimSeatsOnce(): void {
        if (this.games.getMeta("seats-claimed") !== null) return;
        for (const a of this.list()) {
            const codes = this.claimSeats(a);
            if (codes.length > 0) console.log(`老对局归到账户 ${a.id}（${a.nickname}）名下：${codes.length} 局`);
        }
        this.games.setMeta("seats-claimed", "1");
    }

    // ---------- 邀请码（M8-3 第 2 步） ----------

    /** 存着的邀请码（算过的哈希，读不出原文）；没设是 null */
    inviteHash(): string | null {
        return this.games.getMeta("invite_code");
    }

    /** 设邀请码：存算过的哈希（accounts/passwords.ts）。管理员在 Mac 上跑 set-invite-code.sh */
    setInviteHash(hash: string): void {
        this.games.setMeta("invite_code", hash);
    }

    emailTaken(email: string): boolean {
        return this.db.prepare("SELECT 1 FROM users WHERE email = ?").get(email) !== undefined;
    }

    /**
     * 这个名字有没有被别的账户占着：别人现在的昵称、别人注册时填的昵称，都算占着
     * （注册时的昵称以后要用来归老对局，不能再给第二个人）。except 是自己的编号（改昵称时不算自己）
     */
    nameTaken(name: string, except?: string): boolean {
        const key = nameKey(name);
        return this.db.prepare("SELECT 1 FROM users WHERE (nickname_key = ? OR registered_key = ?) AND id != ?")
            .get(key, key, except ?? "") !== undefined;
    }

    setNickname(id: string, nickname: string): void {
        this.db.prepare("UPDATE users SET nickname = ?, nickname_key = ? WHERE id = ?").run(nickname, nameKey(nickname), id);
    }

    setPassword(id: string, passwordHash: string, mustChange: boolean): void {
        this.db.prepare("UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?").run(passwordHash, mustChange ? 1 : 0, id);
    }

    /** 账户的偏好（prefs.ts）。没有这个账户、没存过都给默认值 */
    prefsOf(id: string): AccountPrefs {
        const row = this.db.prepare("SELECT prefs FROM users WHERE id = ?").get(id) as { prefs: string | null } | undefined;
        const { autoLeech } = readPrefs(row?.prefs ?? null);
        return { autoLeech };
    }

    /** 改偏好：只改给了的那几项，别的（包括这版代码认不得的）原样留着。返回改完的 */
    updatePrefs(id: string, patch: Partial<AccountPrefs>): AccountPrefs {
        const row = this.db.prepare("SELECT prefs FROM users WHERE id = ?").get(id) as { prefs: string | null } | undefined;
        const next = { ...readPrefs(row?.prefs ?? null), ...patch };
        this.db.prepare("UPDATE users SET prefs = ? WHERE id = ?").run(JSON.stringify(next), id);
        return { autoLeech: next.autoLeech };
    }

    setAdmin(id: string, admin: boolean): void {
        this.db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(admin ? 1 : 0, id);
    }

    setDisabled(id: string, disabled: boolean): void {
        this.db.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(disabled ? 1 : 0, id);
        if (disabled) this.endSessionsOf(id);
    }

    count(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    }

    list(): Account[] {
        return (this.db.prepare("SELECT * FROM users ORDER BY created_at, id").all() as unknown as UserRow[]).map(toAccount);
    }

    /**
     * 管理账户的页面（M8-5）：所有账户，带上坐过几局、名下几个派系、现在有几处登录着。新注册的在前
     */
    adminList(): AccountStats[] {
        const rows = this.db.prepare(`
            SELECT u.*,
                (SELECT COUNT(DISTINCT code) FROM game_players g WHERE g.account_id = u.id) AS games,
                (SELECT COUNT(*) FROM factions f WHERE f.owner = u.id AND f.superseded_by IS NULL) AS factions,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > datetime('now')) AS sessions
            FROM users u ORDER BY u.created_at DESC, u.rowid DESC
        `).all() as unknown as (UserRow & { games: number; factions: number; sessions: number })[];
        return rows.map((r) => ({ ...toAccount(r), games: r.games, factions: r.factions, sessions: r.sessions }));
    }

    // ---------- 登录 ----------

    /** 登录成功：发一个新令牌（原文只在这里出现一次，库里存哈希） */
    startSession(userId: string): string {
        const token = randomBytes(32).toString("base64url");
        this.db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`)
            .run(sha256(token), userId);
        this.db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(userId);
        return token;
    }

    /**
     * 令牌是谁的。过期了、作废了、账户停用了都是 null。
     * 来过就把过期时间往后顺延（一小时最多记一次）
     */
    sessionAccount(token: string): Account | null {
        if (token === "" || token.length > 200) return null;
        const hash = sha256(token);
        const row = this.db.prepare(`
            SELECT u.*, s.last_used_at < datetime('now', '-${TOUCH_MINUTES} minutes') AS stale
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > datetime('now')
        `).get(hash) as (UserRow & { stale: number }) | undefined;
        if (row === undefined || row.disabled === 1) return null;
        if (row.stale === 1) {
            this.db.prepare(`UPDATE sessions SET last_used_at = datetime('now'), expires_at = datetime('now', '+${SESSION_DAYS} days') WHERE token_hash = ?`).run(hash);
            this.db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(row.id);
        }
        return toAccount(row);
    }

    /** 退出：这个令牌作废 */
    endSession(token: string): void {
        this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
    }

    /** 这个账户的所有登录都作废（改密码时留下 keep 这一个） */
    endSessionsOf(userId: string, keep?: string): void {
        this.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, keep === undefined ? "" : sha256(keep));
        this.db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
    }

    sessionCount(userId: string): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId) as { n: number }).n;
    }

    // ---------- 老对局 ----------

    /**
     * 这个名字下有几局老对局：有真人座位的名字和它相同（比较时用 nameKey：不分大小写、全角半角）。
     * 注册框里显示"这个名字下有 N 局老对局"用。一局里同名的座位只算一局
     */
    oldGames(name: string): number {
        const stamp = (this.db.prepare("SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0) AS s FROM games").get() as { s: string }).s;
        if (this.oldGamesCache?.stamp !== stamp) {
            const counts = new Map<string, number>();
            const rows = this.db.prepare("SELECT seats FROM games").all() as { seats: string }[];
            for (const row of rows) {
                const keys = new Set((JSON.parse(row.seats) as SavedSeat[]).filter((s) => s.bot !== true).map((s) => nameKey(s.nickname)));
                for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
            }
            this.oldGamesCache = { stamp, counts };
        }
        return this.oldGamesCache.counts.get(nameKey(name)) ?? 0;
    }
}

export const accounts = new AccountStore(defaultStore);
