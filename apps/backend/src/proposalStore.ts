// 能力的投稿（M7-5 第 5 步）：玩家在自己浏览器里试跑过的能力文件，发到服务器上等管理员看。
// 存在和对局、账户同一个 SQLite 文件里，多一张表 ability_proposals（跟着现有的备份走）。
//
// 服务器只把代码当文字存着，从不运行它：这里、proposalApi.ts 里都没有加载、执行这段文字的地方。
// 投稿可以带一份"文案"（作者的浏览器检查这项能力时收的按钮、日志上的字），也是当文字存着，给管理员看措辞用。
// 一项投稿怎么上线：管理员在提案箱里下载文件（或者用 tools/deploy/proposals.sh 下载到仓库里），看过以后放进
// packages/community/src/abilities/，提交、部署，然后把状态改成"已上线"。
//
// 提醒（M7-6 第 1 步）：每份投稿记着"管理员还没看过的是什么"（news）——刚投的、又投了一版的。
// 管理员打开提案箱就都标成看过；改了状态、留言的那一份也算看过。右上角的红点数的就是这个。
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { store as defaultStore, type GameStore } from "./rooms/store.js";

/** 状态：收到（刚投的）、在做（管理员在看、在改）、已上线、不做。前两种算"没处理完" */
export const PROPOSAL_STATUSES = ["received", "doing", "live", "rejected"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
const OPEN: readonly ProposalStatus[] = ["received", "doing"];
export const isOpenStatus = (status: ProposalStatus): boolean => OPEN.includes(status);

/** 管理员还没看过的是什么：new 刚投的；version 看过以后作者又投了一版；空的是看过了 */
export type ProposalNews = "" | "new" | "version";

/**
 * 这份投稿在 GitHub 上的那条 PR（M7-6 第 2 步）。GitHub Actions 每周来取一趟投稿、开成 PR，开好以后报回来记在这里。
 * state：open 开着、merged 合并了、closed 关掉了（没合并）
 */
export type ProposalPrState = "open" | "merged" | "closed";
export interface ProposalPr {
    number: number;
    /** https://github.com/…/pull/12 */
    url: string;
    state: ProposalPrState;
}

/** 工作流要同步的一份投稿：带代码，和上一次同步到哪儿了 */
export interface ProposalSyncRow extends ProposalRow {
    code: string;
    /** 上一次推到 PR 上的那一版代码的哈希（工作流报回来的）；还没推过是空的 */
    prCodeHash: string;
}

/** 作者撤回了、PR 还开着的：工作流要去关掉的 PR */
export interface ProposalClose {
    prNumber: number;
    proposalId: string;
    key: string;
}

/** 存档 meta 表里记工作流那把钥匙的哈希用的名字 */
const HOOK_KEY_META = "proposals-hook-key";
/** 钥匙是随机的长字符串，记它的 SHA-256 就够了（不是人起的密码，不用慢哈希） */
export const hookKeyHashOf = (key: string): string => createHash("sha256").update(key, "utf8").digest("hex");

/** 一份投稿（不带代码）。时间是库里的写法：UTC，"2026-12-16 01:30:00" */
export interface ProposalRow {
    /** a- 加 10 位随机字符 */
    id: string;
    /** 谁投的：账户编号 */
    owner: string;
    /** 能力的名字（文件里写的 key，投稿时从文字里找出来的） */
    key: string;
    /** 作者写的说明：这项能力是什么、给哪个派系用 */
    note: string;
    status: ProposalStatus;
    /** 管理员的留言 */
    reply: string;
    /** 代码有多少字节 */
    bytes: number;
    /** 带没带文案（作者的浏览器检查时收的按钮、日志上的字） */
    hasTexts: boolean;
    /** 管理员还没看过的是什么（看过了是空的） */
    news: ProposalNews;
    /** 改过几次（投一版、管理员改状态各算一次）。工作流靠它知道同步到第几次了 */
    rev: number;
    /** GitHub 上的那条 PR；还没开是 null */
    pr: ProposalPr | null;
    createdAt: string;
    /** 最后一次变动：重新投了一版、管理员改了状态或者留言 */
    updatedAt: string;
}

interface DbRow {
    id: string; owner: string; key: string; note: string; status: string; reply: string; bytes: number; has_texts: number; news: string; created_at: string; updated_at: string;
    rev: number; pr_number: number; pr_url: string; pr_state: string;
}

const toRow = (r: DbRow): ProposalRow => ({
    id: r.id, owner: r.owner, key: r.key, note: r.note, status: r.status as ProposalStatus, reply: r.reply, bytes: r.bytes, hasTexts: r.has_texts === 1,
    news: r.news === "new" || r.news === "version" ? r.news : "", rev: r.rev,
    pr: r.pr_number > 0 ? { number: r.pr_number, url: r.pr_url, state: r.pr_state === "merged" || r.pr_state === "closed" ? r.pr_state : "open" } : null,
    createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 除了代码、文案以外的几栏（列表不用把它们都读出来） */
const COLUMNS = "id, owner, key, note, status, reply, length(CAST(code AS BLOB)) AS bytes, (texts != '') AS has_texts, news, created_at, updated_at, rev, pr_number, pr_url, pr_state";

function newProposalId(): string {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    return "a-" + Array.from(randomBytes(10), (b) => chars[b % chars.length]).join("");
}

export class ProposalStore {
    private db: DatabaseSync;
    private games: GameStore;

    constructor(games: GameStore) {
        this.games = games;
        this.db = games.db;
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS ability_proposals (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                key TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                code TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'received',
                reply TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS ability_proposals_owner ON ability_proposals (owner);
        `);
        // 文案（12-16 加的一栏）：作者的浏览器检查时收的、这项能力让玩家看到的字，存成 JSON 文字；没带是空的。
        // 建表的那一版没有这一栏，已经建过表的补上
        const columns = this.db.prepare("PRAGMA table_info(ability_proposals)").all() as { name: string }[];
        if (!columns.some((c) => c.name === "texts")) this.db.exec("ALTER TABLE ability_proposals ADD COLUMN texts TEXT NOT NULL DEFAULT ''");
        // 管理员还没看过的是什么（M7-6 加的一栏）。补这一栏的时候，还停在"收到"的那些当成没看过的：打开一次提案箱就清掉了
        if (!columns.some((c) => c.name === "news")) {
            this.db.exec("ALTER TABLE ability_proposals ADD COLUMN news TEXT NOT NULL DEFAULT ''");
            this.db.exec("UPDATE ability_proposals SET news = 'new' WHERE status = 'received'");
        }
        // 和 GitHub 上的 PR 同步用的几栏（M7-6 第 2 步）：rev 改过几次；pr_rev 同步到第几次了；PR 的编号、网址、状态；上一次推上去的代码的哈希
        if (!columns.some((c) => c.name === "rev")) {
            this.db.exec(`
                ALTER TABLE ability_proposals ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
                ALTER TABLE ability_proposals ADD COLUMN pr_rev INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE ability_proposals ADD COLUMN pr_number INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE ability_proposals ADD COLUMN pr_url TEXT NOT NULL DEFAULT '';
                ALTER TABLE ability_proposals ADD COLUMN pr_state TEXT NOT NULL DEFAULT '';
                ALTER TABLE ability_proposals ADD COLUMN pr_code_hash TEXT NOT NULL DEFAULT '';
            `);
        }
        // 作者撤回的时候 PR 还开着的：那一行删掉了，要关的 PR 记在这里，等工作流来关
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS ability_proposal_closes (
                pr_number INTEGER PRIMARY KEY,
                proposal_id TEXT NOT NULL,
                key TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
        `);
    }

    /**
     * 投一份。同一个人、同一个名字、还没处理完的那一份还在的话，换成这一版（编号、状态、留言不变）；不然新开一份。
     * replaced：是不是换掉了原来的。
     * 两种都算管理员没看过的：新开的记"刚投的"；换了一版的，原来就没看过的还是"刚投的"，看过的记"又投了一版"
     */
    submit(owner: string, key: string, note: string, code: string, texts = ""): { row: ProposalRow; replaced: boolean } {
        const open = this.db.prepare(`SELECT id FROM ability_proposals WHERE owner = ? AND key = ? AND status IN ('received', 'doing')`).get(owner, key) as { id: string } | undefined;
        if (open !== undefined) {
            this.db.prepare("UPDATE ability_proposals SET note = ?, code = ?, texts = ?, news = CASE WHEN news = 'new' THEN 'new' ELSE 'version' END, rev = rev + 1, updated_at = datetime('now') WHERE id = ?")
                .run(note, code, texts, open.id);
            return { row: this.byId(open.id)!, replaced: true };
        }
        const id = newProposalId();
        this.db.prepare("INSERT INTO ability_proposals (id, owner, key, note, code, texts, news) VALUES (?, ?, ?, ?, ?, ?, 'new')").run(id, owner, key, note, code, texts);
        return { row: this.byId(id)!, replaced: false };
    }

    byId(id: string): ProposalRow | null {
        const row = this.db.prepare(`SELECT ${COLUMNS} FROM ability_proposals WHERE id = ?`).get(id) as DbRow | undefined;
        return row ? toRow(row) : null;
    }

    /** 一份投稿的代码（文字） */
    codeOf(id: string): string | null {
        const row = this.db.prepare("SELECT code FROM ability_proposals WHERE id = ?").get(id) as { code: string } | undefined;
        return row ? row.code : null;
    }

    /** 一份投稿带的文案（JSON 文字）；没带是空的 */
    textsOf(id: string): string {
        const row = this.db.prepare("SELECT texts FROM ability_proposals WHERE id = ?").get(id) as { texts: string } | undefined;
        return row?.texts ?? "";
    }

    /** 这个人投过的，新的在前 */
    listOf(owner: string): ProposalRow[] {
        return (this.db.prepare(`SELECT ${COLUMNS} FROM ability_proposals WHERE owner = ? ORDER BY updated_at DESC, id`).all(owner) as unknown as DbRow[]).map(toRow);
    }

    /** 所有投稿，新的在前（提案箱） */
    listAll(): ProposalRow[] {
        return (this.db.prepare(`SELECT ${COLUMNS} FROM ability_proposals ORDER BY updated_at DESC, id`).all() as unknown as DbRow[]).map(toRow);
    }

    /** 这个人还没处理完的有几份；except：不算这个名字的（它是换新版，不占新的名额） */
    openCount(owner: string, except?: string): number {
        return (this.db.prepare(`SELECT COUNT(*) AS n FROM ability_proposals WHERE owner = ? AND status IN ('received', 'doing') AND key != ?`)
            .get(owner, except ?? "") as { n: number }).n;
    }

    /** 管理员改状态、留言。改过的这一份算看过了 */
    review(id: string, status: ProposalStatus, reply: string): void {
        this.db.prepare("UPDATE ability_proposals SET status = ?, reply = ?, news = '', rev = rev + 1, updated_at = datetime('now') WHERE id = ?").run(status, reply, id);
    }

    /** 管理员还没看过的有几份（刚投的、又投了一版的） */
    unseenCount(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM ability_proposals WHERE news != ''").get() as { n: number }).n;
    }

    /**
     * 管理员打开了提案箱：ids 里的这几份标成看过（列表里看到的那几份）；不给 ids 就是全部。
     * 不动"最后一次变动"的时间
     */
    markSeen(ids?: readonly string[]): void {
        if (ids === undefined) {
            this.db.prepare("UPDATE ability_proposals SET news = '' WHERE news != ''").run();
            return;
        }
        const one = this.db.prepare("UPDATE ability_proposals SET news = '' WHERE id = ? AND news != ''");
        for (const id of ids) one.run(id);
    }

    /** 删掉一份（作者撤回）。它的 PR 还开着的话，记下来等工作流去关 */
    remove(id: string): void {
        const row = this.byId(id);
        if (row?.pr?.state === "open") {
            this.db.prepare("INSERT OR REPLACE INTO ability_proposal_closes (pr_number, proposal_id, key) VALUES (?, ?, ?)").run(row.pr.number, row.id, row.key);
        }
        this.db.prepare("DELETE FROM ability_proposals WHERE id = ?").run(id);
    }

    // ---------- 和 GitHub 上的 PR 同步（M7-6 第 2 步，proposalHookApi.ts 用） ----------

    /** 上一次同步以后又改过的投稿，带代码；早改的在前，最多 limit 份 */
    pendingSync(limit: number): ProposalSyncRow[] {
        const rows = this.db.prepare(`SELECT ${COLUMNS}, code, pr_code_hash FROM ability_proposals WHERE pr_rev < rev ORDER BY updated_at, id LIMIT ?`)
            .all(limit) as unknown as (DbRow & { code: string; pr_code_hash: string })[];
        return rows.map((r) => ({ ...toRow(r), code: r.code, prCodeHash: r.pr_code_hash }));
    }

    /** 还有几份等着同步 */
    pendingSyncCount(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM ability_proposals WHERE pr_rev < rev").get() as { n: number }).n;
    }

    /**
     * 工作流报：这份投稿的第 rev 次改动同步好了；pr 是它现在的 PR 和推上去的那一版代码的哈希（没动 PR 就不带）。
     * rev 比现在的还大、编号不对的不认，返回 false。同步期间又改过的（rev 变大了）下一趟还会再来
     */
    ackSync(id: string, rev: number, pr?: ProposalPr & { codeHash: string }): boolean {
        const row = this.byId(id);
        if (row === null || rev > row.rev) return false;
        this.db.prepare("UPDATE ability_proposals SET pr_rev = MAX(pr_rev, ?) WHERE id = ?").run(rev, id);
        if (pr !== undefined) {
            this.db.prepare("UPDATE ability_proposals SET pr_number = ?, pr_url = ?, pr_state = ?, pr_code_hash = ? WHERE id = ?").run(pr.number, pr.url, pr.state, pr.codeHash, id);
        }
        return true;
    }

    /** 作者撤回了、等工作流去关的 PR */
    closes(): ProposalClose[] {
        return (this.db.prepare("SELECT pr_number, proposal_id, key FROM ability_proposal_closes ORDER BY pr_number").all() as { pr_number: number; proposal_id: string; key: string }[])
            .map((r) => ({ prNumber: r.pr_number, proposalId: r.proposal_id, key: r.key }));
    }

    /** 工作流报：这条 PR 关掉了 */
    ackClose(prNumber: number): void {
        this.db.prepare("DELETE FROM ability_proposal_closes WHERE pr_number = ?").run(prNumber);
    }

    /**
     * 清单里已经有的能力，对应的投稿改成"已上线"（服务器启动时调）：isLive(名字) 说清单里有没有这一项。
     * 只改"这个名字只有一份没处理完的"：两个人投了同一个名字、上线了一份的，分不清是谁的，留给管理员。
     * 返回改了的那几个名字
     */
    markLive(isLive: (key: string) => boolean): string[] {
        const open = this.db.prepare("SELECT id, key FROM ability_proposals WHERE status IN ('received', 'doing')").all() as { id: string; key: string }[];
        const counts = new Map<string, number>();
        for (const row of open) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
        const done: string[] = [];
        for (const row of open) {
            if (counts.get(row.key) !== 1 || !isLive(row.key)) continue;
            this.db.prepare("UPDATE ability_proposals SET status = 'live', news = '', rev = rev + 1, updated_at = datetime('now') WHERE id = ?").run(row.id);
            done.push(row.key);
        }
        return done;
    }

    /** 工作流那把钥匙的哈希；还没设是 null */
    hookKeyHash(): string | null {
        return this.games.getMeta(HOOK_KEY_META);
    }

    /** 设工作流的钥匙：只存哈希 */
    setHookKey(key: string): void {
        this.games.setMeta(HOOK_KEY_META, hookKeyHashOf(key));
    }
}

export const proposals = new ProposalStore(defaultStore);
