// 存档：每一局的开局设置、座位和每一步指令，存在一个 SQLite 文件里。
// 局面本身不存：要用的时候用引擎从头重放（replay.ts）。这就是计划书 2.1 节的"事件溯源"：
// 一局游戏 = 开局设置 + 随机种子 + 指令日志。本地试玩存在浏览器里的也是这几样。
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { CONTRACT_VERSION, type Move, type Seat, type SetupOptions } from "@aoi/engine/aoi";
import { nameKey } from "../accounts/names.js";

/**
 * 存档格式是第几版（M8 起，记在 meta 表的 schema_version）。以后给表加栏都在这里加一版。
 *   1：M8-1，有了 users、sessions（accounts/accountStore.ts 建的）
 *   2：M8-2，factions 多一栏 readopt（改过、等再收录），faction_log 多一栏 by_account（谁做的：账户编号）
 */
export const SCHEMA_VERSION = 2;

/** 开局时坐在一个座位上的人。令牌只存在服务器上，凭它回到这个座位 */
export interface SavedSeat {
    seat: Seat;
    nickname: string;
    /** 电脑玩家没有令牌，是空字符串 */
    seatToken: string;
    /** 电脑玩家；不写就是人 */
    bot?: boolean;
    /** 坐下时登录着的账户（M8-1 起）。没登录、电脑、以前的存档都没有这一项 */
    accountId?: string;
    /** 房主（重建房间时房主还是他）；以前的存档没有这一项 */
    host?: boolean;
}

/** 存下来的一局 */
export interface SavedGame {
    code: string;
    options: SetupOptions;
    seed: string;
    seats: SavedSeat[];
    /** 开局时的接口版本。以后规则改了，靠它认出旧存档 */
    contractVersion: number;
    /** 从开局到现在的每一步，按顺序 */
    moves: { seat: Seat; move: Move }[];
}

/**
 * 存在服务器上的一个自制派系（M7-2）。record 是派系记录（packages/community 的 FactionRecord），这里不解读它，原样存取；
 * 合不合法由接口那一层查（factionApi.ts）
 */
export interface SavedFaction {
    /** 编号 u-…，由记录的内容算出来 */
    id: string;
    record: unknown;
    /** 作者：保存的人在网站上起的名字 */
    author: string;
    /** 属于谁：账户编号（M8-2 起）。空的是没有主人（"内置"的两个、还没认领的），只有管理员能动 */
    owner: string;
    /** 收录了没有（收录的排进开局设置的"民间"一栏，没收录的在"未收录"一栏） */
    adopted: boolean;
    /** 收录过、作者改了一下变回了未收录，等管理员再收录（M8-2）。收录、取消收录以后清掉 */
    readopt: boolean;
    /** 被哪一份换下来了（改一个派系 = 存成新的一份，旧的记上新的编号）；还是最新的就是 null */
    supersededBy: string | null;
    /** 存进来的时间，UTC，"2026-12-08 03:23:25" */
    createdAt: string;
    /**
     * 第一版（一路被换下来的最早那一份）的作者和存进来的时间（12-10，派系工坊首页写"作者、创建时间"用）。
     * 只有名单（listFactions）里有；没改过的就是它自己的
     */
    first?: { author: string; createdAt: string };
}

/** 修改记录里的一条是做了什么：新建、改（存成新的一份换下旧的）、收录、取消收录、删除 */
export type FactionLogAction = "create" | "edit" | "adopt" | "unadopt" | "delete";

/**
 * 派系工坊的修改记录里的一条（M7-2）：谁、什么时候、对哪个派系做了什么。
 * 派系删掉以后，它的修改记录还留着
 */
export interface FactionLogEntry {
    /** 第几条，从 1 数起，越新越大 */
    seq: number;
    /** 时间，UTC，"2026-12-08 03:23:25" */
    at: string;
    action: FactionLogAction;
    /** 谁做的：当时的昵称（M8-2 起是登录的账户的昵称；以前是网页报上来的名字，只能当参考） */
    by: string;
    /** 谁做的：账户编号（M8-2 起；以前的记录没有） */
    byAccount?: string;
    /** 派系的编号（edit 是新的那一份）和当时的名字 */
    factionId: string;
    name: string;
    /** edit：改之前那一份的编号 */
    previous?: string;
    /** delete：连旧版一共删了几份记录、几张图 */
    removed?: { records: number; art: number };
    /** 当时的记录内容（create、edit 是存进去的那一份；delete 以前存被删掉的那一份，12-10 起不存了：删了就是删了）。名单里默认不带 */
    record?: unknown;
}

/** 修改记录最多留多少条，再多就把最老的去掉 */
export const FACTION_LOG_KEEP = 5000;

/** 存档列表里的一行（listGames） */
export interface GameRow {
    code: string;
    options: SetupOptions;
    seats: SavedSeat[];
    contractVersion: number;
    /** 开局时间，UTC，"2026-12-08 03:23:25" */
    createdAt: string;
    /** 现在一共几步 */
    steps: number;
    /** 最后一步的时间，UTC；一步都没走是 null */
    lastMoveAt: string | null;
}

export class GameStore {
    /** 账户（accounts/accountStore.ts）和存档用同一个文件，所以这里让它拿得到 */
    readonly db: DatabaseSync;

    /** file 是存档文件的路径；":memory:" 表示存在内存里（测试用，程序结束就没了） */
    constructor(file: string) {
        if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
        this.db = new DatabaseSync(file);
        // 别的程序（比如 account.sh 跑的脚本）正在写的时候，等它最多 5 秒，不要马上报"文件被锁住了"
        this.db.exec("PRAGMA busy_timeout = 5000");
        // 两张表：games 一局一行；moves 一步一行，(code, seq) 不能重复。
        // 自制派系（M7-2）另外两张：factions 一份记录一行；faction_art 一张派系板图一行（图直接存在这个文件里，备份时一起带走）。
        // 还有 faction_log（修改记录），和 meta（M7-3：记几件"做过了没有"的事，比如野牛族、熔岩族搬过来了没有）
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS factions (
                id TEXT PRIMARY KEY,
                record TEXT NOT NULL,
                author TEXT NOT NULL DEFAULT '',
                owner TEXT NOT NULL DEFAULT '',
                adopted INTEGER NOT NULL DEFAULT 0,
                superseded_by TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS faction_art (
                file TEXT PRIMARY KEY,
                data BLOB NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS faction_log (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT NOT NULL DEFAULT (datetime('now')),
                action TEXT NOT NULL,
                by TEXT NOT NULL DEFAULT '',
                faction_id TEXT NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                previous TEXT,
                removed TEXT,
                record TEXT
            );
        `);
        // M8-2：加栏（老存档没有这几栏，加上；已经有了就跳过）
        this.ensureColumn("factions", "readopt", "INTEGER NOT NULL DEFAULT 0");
        this.ensureColumn("faction_log", "by_account", "TEXT");
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS games (
                code TEXT PRIMARY KEY,
                options TEXT NOT NULL,
                seed TEXT NOT NULL,
                seats TEXT NOT NULL,
                contract_version INTEGER NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS moves (
                code TEXT NOT NULL REFERENCES games (code),
                seq INTEGER NOT NULL,
                seat INTEGER NOT NULL,
                move TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (code, seq)
            );
        `);
        if (Number(this.getMeta("schema_version") ?? 0) < SCHEMA_VERSION) this.setMeta("schema_version", String(SCHEMA_VERSION));
    }

    /** 表里没有这一栏就加上 */
    private ensureColumn(table: string, column: string, definition: string): void {
        const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
        if (!columns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }

    /** 开局时记下这一局 */
    createGame(code: string, options: SetupOptions, seed: string, seats: SavedSeat[]): void {
        this.db
            .prepare("INSERT INTO games (code, options, seed, seats, contract_version) VALUES (?, ?, ?, ?, ?)")
            .run(code, JSON.stringify(options), seed, JSON.stringify(seats), CONTRACT_VERSION);
    }

    /**
     * 记下一步。seq 是执行完这一步以后的版本号：第 1 步是 1，第 2 步是 2……
     * 同一局同一个 seq 只能写一次，写第二次会抛错
     */
    appendMove(code: string, seq: number, seat: Seat, move: Move): void {
        this.db
            .prepare("INSERT INTO moves (code, seq, seat, move) VALUES (?, ?, ?, ?)")
            .run(code, seq, seat, JSON.stringify(move));
    }

    /**
     * 撤销用：删掉最后一步。seq 必须正好是最后一步的 seq（就是撤销前局面的版本号），
     * 不是最后一步、或者没有这一步时抛错，什么都不删
     */
    removeLastMove(code: string, seq: number): void {
        const result = this.db
            .prepare("DELETE FROM moves WHERE code = ? AND seq = ? AND seq = (SELECT MAX(seq) FROM moves WHERE code = ?)")
            .run(code, seq, code);
        if (result.changes !== 1) throw new Error(`${code} 的最后一步不是第 ${seq} 步`);
    }

    /**
     * 所有存档的概要（管理页的对局列表用，admin.ts）：开局设置、座位、走了几步、什么时候开局、最后一步什么时候走的。
     * 不读每一步的内容，几百局也很快。时间是 SQLite 记的 UTC，写成 "2026-12-08 03:23:25" 这样
     */
    listGames(): GameRow[] {
        const rows = this.db.prepare(`
            SELECT g.code, g.options, g.seats, g.contract_version, g.created_at,
                   COUNT(m.seq) AS steps, MAX(m.created_at) AS last_move_at
            FROM games g LEFT JOIN moves m ON m.code = g.code
            GROUP BY g.code
        `).all() as { code: string; options: string; seats: string; contract_version: number; created_at: string; steps: number; last_move_at: string | null }[];
        return rows.map((r) => ({
            code: r.code,
            options: JSON.parse(r.options),
            seats: JSON.parse(r.seats),
            contractVersion: r.contract_version,
            createdAt: r.created_at,
            steps: r.steps,
            lastMoveAt: r.last_move_at,
        }));
    }

    /** 一局开局的时间（SQLite 记的 UTC）；没有这一局是 null */
    createdAt(code: string): string | null {
        const row = this.db.prepare("SELECT created_at FROM games WHERE code = ?").get(code) as { created_at: string } | undefined;
        return row?.created_at ?? null;
    }

    /** 这个房间码有没有存档 */
    has(code: string): boolean {
        return this.db.prepare("SELECT 1 FROM games WHERE code = ?").get(code) !== undefined;
    }

    /** 读出一局；没有存档是 null */
    load(code: string): SavedGame | null {
        const row = this.db
            .prepare("SELECT options, seed, seats, contract_version FROM games WHERE code = ?")
            .get(code) as { options: string; seed: string; seats: string; contract_version: number } | undefined;
        if (row === undefined) return null;
        const moves = this.db
            .prepare("SELECT seat, move FROM moves WHERE code = ? ORDER BY seq")
            .all(code) as { seat: number; move: string }[];
        return {
            code,
            options: JSON.parse(row.options),
            seed: row.seed,
            seats: JSON.parse(row.seats),
            contractVersion: row.contract_version,
            moves: moves.map((m) => ({ seat: m.seat, move: JSON.parse(m.move) })),
        };
    }

    // ---------- 自制派系（M7-2） ----------

    /** 正在 atomic 里面套了几层（外面已经开了事务，里面的就不再开） */
    private depth = 0;

    /** 几件事要么都做、要么都不做（中途出错就全部撤回）。可以套着用：只有最外面那一层开事务 */
    private atomic<T>(work: () => T): T {
        if (this.depth > 0) return work();
        this.db.exec("BEGIN IMMEDIATE");
        this.depth++;
        try {
            const result = work();
            this.db.exec("COMMIT");
            return result;
        } catch (e) {
            this.db.exec("ROLLBACK");
            throw e;
        } finally {
            this.depth--;
        }
    }

    private factionRow(row: FactionRow): SavedFaction {
        return {
            id: row.id, record: JSON.parse(row.record), author: row.author, owner: row.owner,
            adopted: row.adopted === 1, readopt: row.readopt === 1, supersededBy: row.superseded_by, createdAt: row.created_at,
        };
    }

    /**
     * 存一份派系记录。同一个编号的内容永远一样，所以已经有了就不再写一遍（只是把它重新算作"最新的"）。
     * replaces：这一份是从哪一份改出来的。那一份记上"被这一份换下来了"，名单里不再列它。
     * 新的这一份属于谁、收录了没有、等不等再收录，由调用的地方定（factionApi.ts：管理员改的接着收录，作者改的变回未收录）。
     * 不写 state 时：属于空（没有主人），收录跟着换下的那一份（M8-1 以前的规矩，搬野牛族、熔岩族时用）
     */
    saveFaction(id: string, record: unknown, author: string, replaces?: string, state?: { owner: string; adopted: boolean; readopt: boolean }): void {
        this.atomic(() => {
            const old = replaces !== undefined && replaces !== id ? this.getFaction(replaces) : null;
            const s = state ?? { owner: old?.owner ?? "", adopted: old?.adopted === true, readopt: false };
            if (this.getFaction(id) === null) {
                this.db.prepare("INSERT INTO factions (id, record, author, owner, adopted, readopt) VALUES (?, ?, ?, ?, ?, ?)")
                    .run(id, JSON.stringify(record), author, s.owner, s.adopted ? 1 : 0, s.readopt ? 1 : 0);
            } else if (state === undefined) {
                this.db.prepare("UPDATE factions SET superseded_by = NULL, adopted = MAX(adopted, ?) WHERE id = ?").run(s.adopted ? 1 : 0, id);
            } else {
                this.db.prepare("UPDATE factions SET superseded_by = NULL, owner = ?, adopted = ?, readopt = ? WHERE id = ?")
                    .run(s.owner, s.adopted ? 1 : 0, s.readopt ? 1 : 0, id);
            }
            if (old !== null) this.db.prepare("UPDATE factions SET superseded_by = ? WHERE id = ?").run(id, old.id);
        });
    }

    /** 这一份，加上一路被它换下来的旧版 */
    private chainIds(id: string): string[] {
        const ids: string[] = [];
        for (let todo = [id]; todo.length > 0;) {
            const next: string[] = [];
            for (const one of todo) {
                if (ids.includes(one) || this.db.prepare("SELECT 1 FROM factions WHERE id = ?").get(one) === undefined) continue;
                ids.push(one);
                for (const older of this.db.prepare("SELECT id FROM factions WHERE superseded_by = ?").all(one) as { id: string }[]) next.push(older.id);
            }
            todo = next;
        }
        return ids;
    }

    /** 把一个派系（连它以前的各版）转给一个账户；owner 是空字符串就是没有主人。没有这一份返回 false */
    setFactionOwner(id: string, owner: string): boolean {
        return this.atomic(() => {
            const ids = this.chainIds(id);
            for (const one of ids) this.db.prepare("UPDATE factions SET owner = ? WHERE id = ?").run(owner, one);
            return ids.length > 0;
        });
    }

    /** 这个账户名下有几个派系（只算最新的那一份，旧版不算） */
    countOwnedFactions(owner: string): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM factions WHERE owner = ? AND superseded_by IS NULL").get(owner) as { n: number }).n;
    }

    /**
     * 按名字认领还没有主人的派系（M8-2）：第一版的作者名和 name 相同（不分大小写、全角半角）的，都归 owner。
     * except 里的作者名不认领（"内置"）。返回认领了哪几个（最新那一份的编号）
     */
    claimFactionsByName(name: string, owner: string, except: readonly string[]): string[] {
        const key = nameKey(name);
        if (key === "" || except.some((x) => nameKey(x) === key)) return [];
        const claimed = this.listFactions().filter((f) => f.owner === "" && nameKey(f.first?.author ?? f.author) === key).map((f) => f.id);
        for (const id of claimed) this.setFactionOwner(id, owner);
        return claimed;
    }

    /** 读一份记录（被换下来的旧版也能读到）；没有是 null */
    getFaction(id: string): SavedFaction | null {
        const row = this.db.prepare("SELECT * FROM factions WHERE id = ?").get(id) as FactionRow | undefined;
        return row === undefined ? null : this.factionRow(row);
    }

    /** 名单：每个派系最新的那一份，按存进来的先后排（被换下来的旧版不列） */
    listFactions(): SavedFaction[] {
        const rows = this.db.prepare("SELECT * FROM factions WHERE superseded_by IS NULL ORDER BY created_at, rowid").all() as unknown as FactionRow[];
        // 每一份是被哪一份换下来的：倒过来记"它换下了谁"，顺着往前找到第一版
        const older = new Map<string, { id: string; author: string; created_at: string }>();
        for (const row of this.db.prepare("SELECT id, author, created_at, superseded_by FROM factions WHERE superseded_by IS NOT NULL").all() as { id: string; author: string; created_at: string; superseded_by: string }[]) {
            const known = older.get(row.superseded_by);
            // 万一一份换下了好几份（正常不会），取最早的
            if (known === undefined || row.created_at < known.created_at) older.set(row.superseded_by, row);
        }
        return rows.map((r) => {
            let first: { id: string; author: string; created_at: string } = r;
            const seen = new Set([r.id]);
            for (let prev = older.get(first.id); prev !== undefined && !seen.has(prev.id); prev = older.get(first.id)) {
                seen.add(prev.id);
                first = prev;
            }
            return { ...this.factionRow(r), first: { author: first.author, createdAt: first.created_at } };
        });
    }

    /** 一共存了几份记录（旧版也算，上限用） */
    countFactions(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM factions").get() as { n: number }).n;
    }

    /** 收录、取消收录。没有这一份返回 false */
    setFactionAdopted(id: string, adopted: boolean): boolean {
        return this.db.prepare("UPDATE factions SET adopted = ?, readopt = 0 WHERE id = ?").run(adopted ? 1 : 0, id).changes === 1;
    }

    /**
     * 删掉一个派系：这一份和它以前的各版（一路被换下来的那些）都删；它们用过、现在没有别的记录在用的图也删。
     * 真删，不能恢复。带它的老对局不受影响（记录抄在那一局的开局设置里）。返回删了几份记录、几张图；没有这一份都是 0
     */
    deleteFaction(id: string): { records: number; art: number } {
        return this.atomic(() => {
            // 这一份，加上一路被它换下来的旧版
            const ids: string[] = [];
            const boards = new Set<string>();
            for (let todo = [id]; todo.length > 0;) {
                const next: string[] = [];
                for (const one of todo) {
                    const row = this.db.prepare("SELECT record FROM factions WHERE id = ?").get(one) as { record: string } | undefined;
                    if (row === undefined || ids.includes(one)) continue;
                    ids.push(one);
                    const board = (JSON.parse(row.record) as { art?: { board?: unknown } | null }).art?.board;
                    if (typeof board === "string") boards.add(board);
                    for (const older of this.db.prepare("SELECT id FROM factions WHERE superseded_by = ?").all(one) as { id: string }[]) next.push(older.id);
                }
                todo = next;
            }
            for (const one of ids) this.db.prepare("DELETE FROM factions WHERE id = ?").run(one);
            // 删掉的这几份用过的图：剩下的记录里没有谁还在用，就一起删
            const used = new Set<string>();
            for (const row of this.db.prepare("SELECT record FROM factions").all() as { record: string }[]) {
                const board = (JSON.parse(row.record) as { art?: { board?: unknown } | null }).art?.board;
                if (typeof board === "string") used.add(board);
            }
            let art = 0;
            for (const file of boards) {
                if (!used.has(file)) art += Number(this.db.prepare("DELETE FROM faction_art WHERE file = ?").run(file).changes);
            }
            return { records: ids.length, art };
        });
    }

    /** 存一张图。文件名由图的内容算出来，所以已经有了就不用再存 */
    saveArt(file: string, data: Uint8Array): void {
        this.db.prepare("INSERT OR IGNORE INTO faction_art (file, data) VALUES (?, ?)").run(file, data);
    }

    /** 取一张图；没有是 null */
    getArt(file: string): Uint8Array | null {
        const row = this.db.prepare("SELECT data FROM faction_art WHERE file = ?").get(file) as { data: Uint8Array } | undefined;
        return row?.data ?? null;
    }

    hasArt(file: string): boolean {
        return this.db.prepare("SELECT 1 FROM faction_art WHERE file = ?").get(file) !== undefined;
    }

    /** 一共存了几张图（上限用） */
    countArt(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM faction_art").get() as { n: number }).n;
    }

    // ---------- 做过了没有（meta） ----------

    /** 读一项；没有是 null */
    getMeta(key: string): string | null {
        const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
        return row?.value ?? null;
    }

    /** 写一项（有了就改） */
    setMeta(key: string, value: string): void {
        this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").run(key, value);
    }

    /** 一串改动要么都做成、要么都不做（给别的模块用，比如搬野牛族、熔岩族） */
    transaction<T>(f: () => T): T {
        return this.atomic(f);
    }

    // ---------- 派系工坊的修改记录 ----------

    private logRow(row: FactionLogRow, withRecord: boolean): FactionLogEntry {
        return {
            seq: row.seq, at: row.at, action: row.action as FactionLogAction, by: row.by, factionId: row.faction_id, name: row.name,
            ...(row.by_account ? { byAccount: row.by_account } : {}),
            ...(row.previous !== null ? { previous: row.previous } : {}),
            ...(row.removed !== null ? { removed: JSON.parse(row.removed) } : {}),
            ...(withRecord && row.record !== null ? { record: JSON.parse(row.record) } : {}),
        };
    }

    /** 记一条修改记录，返回它是第几条。超过 keep 条时把最老的去掉 */
    logFaction(entry: Omit<FactionLogEntry, "seq" | "at">, keep = FACTION_LOG_KEEP): number {
        const result = this.db
            .prepare("INSERT INTO faction_log (action, by, by_account, faction_id, name, previous, removed, record) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(
                entry.action, entry.by, entry.byAccount ?? null, entry.factionId, entry.name, entry.previous ?? null,
                entry.removed === undefined ? null : JSON.stringify(entry.removed), entry.record === undefined ? null : JSON.stringify(entry.record),
            );
        const seq = Number(result.lastInsertRowid);
        this.db.prepare("DELETE FROM faction_log WHERE seq <= ?").run(seq - keep);
        return seq;
    }

    /** 修改记录，新的在前。before：只要比这一条更早的（翻页用）。withRecord：带不带当时的记录内容（默认不带） */
    listFactionLog(limit: number, before?: number, withRecord = false): FactionLogEntry[] {
        const rows = this.db
            .prepare(`SELECT seq, at, action, by, by_account, faction_id, name, previous, removed, ${withRecord ? "record" : "NULL AS record"} FROM faction_log WHERE seq < ? ORDER BY seq DESC LIMIT ?`)
            .all(before ?? Number.MAX_SAFE_INTEGER, limit) as unknown as FactionLogRow[];
        return rows.map((r) => this.logRow(r, withRecord));
    }

    /** 修改记录里这个编号最近一次新建或改成的记录内容；没有是 null（12-10：派系连旧版一起删了以后，算"改了哪些地方"要用） */
    loggedFactionRecord(factionId: string): unknown {
        const row = this.db
            .prepare("SELECT record FROM faction_log WHERE faction_id = ? AND action IN ('create', 'edit') AND record IS NOT NULL ORDER BY seq DESC LIMIT 1")
            .get(factionId) as { record: string } | undefined;
        return row === undefined ? null : JSON.parse(row.record);
    }

    /** 读一条修改记录，带当时的记录内容；没有是 null */
    getFactionLog(seq: number): FactionLogEntry | null {
        const row = this.db.prepare("SELECT * FROM faction_log WHERE seq = ?").get(seq) as FactionLogRow | undefined;
        return row === undefined ? null : this.logRow(row, true);
    }
}

/** faction_log 表里的一行 */
interface FactionLogRow {
    seq: number;
    at: string;
    action: string;
    by: string;
    by_account: string | null;
    faction_id: string;
    name: string;
    previous: string | null;
    removed: string | null;
    record: string | null;
}

/** factions 表里的一行 */
interface FactionRow {
    id: string;
    record: string;
    author: string;
    owner: string;
    adopted: number;
    readopt: number;
    superseded_by: string | null;
    created_at: string;
}

/**
 * 服务器用的存档：apps/backend/data/aoi.sqlite（data 文件夹不提交）。
 * 跑测试的时候（vitest 会设 VITEST 这个环境变量）存在内存里，不碰真的存档
 */
const SAVE_FILE = fileURLToPath(new URL("../../data/aoi.sqlite", import.meta.url));
export const store = new GameStore(process.env.VITEST ? ":memory:" : SAVE_FILE);