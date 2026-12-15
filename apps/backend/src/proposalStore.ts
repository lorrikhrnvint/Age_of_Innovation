// 能力的投稿（M7-5 第 5 步）：玩家在自己浏览器里试跑过的能力文件，发到服务器上等管理员看。
// 存在和对局、账户同一个 SQLite 文件里，多一张表 ability_proposals（跟着现有的备份走）。
//
// 服务器只把代码当文字存着，从不运行它：这里、proposalApi.ts 里都没有加载、执行这段文字的地方。
// 投稿可以带一份"文案"（作者的浏览器检查这项能力时收的按钮、日志上的字），也是当文字存着，给管理员看措辞用。
// 一项投稿怎么上线：管理员在提案箱里下载文件，看过以后放进 packages/community/src/abilities/，
// 提交、部署，然后把状态改成"已上线"。
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { store as defaultStore, type GameStore } from "./rooms/store.js";

/** 状态：收到（刚投的）、在做（管理员在看、在改）、已上线、不做。前两种算"没处理完" */
export const PROPOSAL_STATUSES = ["received", "doing", "live", "rejected"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
const OPEN: readonly ProposalStatus[] = ["received", "doing"];
export const isOpenStatus = (status: ProposalStatus): boolean => OPEN.includes(status);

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
    createdAt: string;
    /** 最后一次变动：重新投了一版、管理员改了状态或者留言 */
    updatedAt: string;
}

interface DbRow {
    id: string; owner: string; key: string; note: string; status: string; reply: string; bytes: number; has_texts: number; created_at: string; updated_at: string;
}

const toRow = (r: DbRow): ProposalRow => ({
    id: r.id, owner: r.owner, key: r.key, note: r.note, status: r.status as ProposalStatus, reply: r.reply, bytes: r.bytes, hasTexts: r.has_texts === 1,
    createdAt: r.created_at, updatedAt: r.updated_at,
});

/** 除了代码、文案以外的几栏（列表不用把它们都读出来） */
const COLUMNS = "id, owner, key, note, status, reply, length(CAST(code AS BLOB)) AS bytes, (texts != '') AS has_texts, created_at, updated_at";

function newProposalId(): string {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    return "a-" + Array.from(randomBytes(10), (b) => chars[b % chars.length]).join("");
}

export class ProposalStore {
    private db: DatabaseSync;

    constructor(games: GameStore) {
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
    }

    /**
     * 投一份。同一个人、同一个名字、还没处理完的那一份还在的话，换成这一版（编号、状态、留言不变）；不然新开一份。
     * replaced：是不是换掉了原来的
     */
    submit(owner: string, key: string, note: string, code: string, texts = ""): { row: ProposalRow; replaced: boolean } {
        const open = this.db.prepare(`SELECT id FROM ability_proposals WHERE owner = ? AND key = ? AND status IN ('received', 'doing')`).get(owner, key) as { id: string } | undefined;
        if (open !== undefined) {
            this.db.prepare("UPDATE ability_proposals SET note = ?, code = ?, texts = ?, updated_at = datetime('now') WHERE id = ?").run(note, code, texts, open.id);
            return { row: this.byId(open.id)!, replaced: true };
        }
        const id = newProposalId();
        this.db.prepare("INSERT INTO ability_proposals (id, owner, key, note, code, texts) VALUES (?, ?, ?, ?, ?, ?)").run(id, owner, key, note, code, texts);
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

    /** 管理员改状态、留言 */
    review(id: string, status: ProposalStatus, reply: string): void {
        this.db.prepare("UPDATE ability_proposals SET status = ?, reply = ?, updated_at = datetime('now') WHERE id = ?").run(status, reply, id);
    }

    remove(id: string): void {
        this.db.prepare("DELETE FROM ability_proposals WHERE id = ?").run(id);
    }
}

export const proposals = new ProposalStore(defaultStore);
