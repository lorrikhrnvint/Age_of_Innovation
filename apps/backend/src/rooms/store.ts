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
 *   3：M8-3，新表 game_players（一局里每个真人座位归哪个账户、他隐藏了没有）；games 多两栏 abandoned_at（弃局的时间）、allow_spectate（允许旁观）
 *   4：新表 room_chat（房间聊天）、room_notes（每个账户在房间里仅自己可见的私密笔记）
 *   5：新表 waiting_rooms（开放/等待中的房间持久化、7 天超时自动弃局、房主同时开房上限）、global_chat（全服全局聊天，记录永久保留）；games 多一栏 abandon_reason（弃局原因：manual / timeout）
 *   6：games 多两栏 timeout_reminder（超时提醒开关，默认 1）、timeout_minutes（超时提醒时间，分钟，默认 3）
 *   7：games 多五栏 steps、last_move_at、outcome_steps、outcome_status、outcome_json（持久化步数与重放结果缓存，免除重启全量重放和 LEFT JOIN moves 聚合）
 *   8：moves 多一栏 meta（记录该步是否由自动吸能 auto / 超时接替 takeover / AI 替走 aiPlay 执行，供重连、重启与回放日志显示）
 *   9：games 多一栏 hot_source_code（记录从哪一局热局重放开出的对局）；waiting_rooms 多一栏 hot_source_code；新增 hot_games（热局重放收录与最高分记录）和 hot_game_logs（管理员可见的收录与取消收录记录）
 *  10：新增 custom_maps（地图工坊自制地图）与 custom_map_log（地图工坊修改记录）
 */
export const SCHEMA_VERSION = 10;

/** 全服全局聊天里的一条消息（永久保留） */
export interface GlobalChatEntry {
    seq: number;
    sender: string;
    text: string;
    /** ISO 时间（UTC） */
    at: string;
}

/** 弃局原因：主动弃局 / 超时弃局 */
export type AbandonReason = "manual" | "timeout";

/** 等待中房间的状态 */
export type WaitingRoomStatus = "waiting" | "started" | "abandoned";

/** 等待中房间里的一个座位（兼容电脑开关） */
export interface SavedWaitingSeat extends SavedSeat {
    freeResources?: boolean;
    freeTracks?: boolean;
    strength?: string;
}

/** 持久化在 SQLite 里的等待中房间 */
export interface SavedWaitingRoom {
    code: string;
    hostAccountId: string;
    hostNickname: string;
    openRoom: boolean;
    allowSpectate: boolean;
    keptOpen: boolean;
    maxPlayers: number;
    seats: SavedWaitingSeat[];
    setup: Record<string, unknown>;
    startConfig: Record<string, unknown>;
    createdAt: string;
    expiresAt: string;
    updatedAt: string;
    status: WaitingRoomStatus;
    abandonedAt: string | null;
    abandonReason: AbandonReason | null;
    hotSourceCode?: string | null;
}

/** 热局重放里收录的一局（持久化在 hot_games 表） */
export interface HotGameRecord {
    code: string;
    curatedBy: string;
    curatedByName: string;
    curatedAt: string;
    bestScore: number | null;
    bestGameCode: string | null;
    bestPlayerName: string | null;
    bestFaction: string | null;
    bestPlanning: string | null;
    bestSeat: number | null;
    bestUpdatedAt: string | null;
    playCount: number;
}

/** 热局收录操作记录（管理员视角可见） */
export interface HotGameLogEntry {
    seq: number;
    at: string;
    action: "curate" | "uncurate";
    code: string;
    byAccount: string;
    byName: string;
    detail: string | null;
}

/** 一个房间最多保留多少条聊天 */
export const ROOM_CHAT_KEEP = 500;

/** 房间聊天里的一条消息 */
export interface RoomChatEntry {
    seq: number;
    /** 开局后座位上的玩家发的带座位号；开局前或旁观者发的是 null */
    seat: Seat | null;
    /** 旁观者发的标 true */
    spectator?: true;
    sender: string;
    text: string;
    /** ISO 时间（UTC） */
    at: string;
}

/** 一局里的一个真人座位归谁（M8-3） */
export interface GamePlayer {
    code: string;
    seat: Seat;
    /** 当时坐在这里的名字（存档里记的） */
    nickname: string;
    /** 归哪个账户；还没归的是 null */
    accountId: string | null;
    /** 怎么归过来的：live 登录着坐下的；token 凭浏览器里记着的座位令牌；name 注册时按昵称；admin 管理员指的 */
    how: "live" | "token" | "name" | "admin" | null;
    /** 他自己在"我的对局"里隐藏了这一局 */
    hidden: boolean;
}

/** 开局时坐在一个座位上的人。令牌只存在服务器上，凭它回到这个座位 */
export interface SavedSeat {
    seat: Seat;
    nickname: string;
    /** 电脑玩家没有令牌，是空字符串 */
    seatToken: string;
    /** 电脑玩家；不写就是人 */
    bot?: boolean;
    /** 电脑是 AI 电脑（M9-3，@aoi/bot）；不写是随机电脑 */
    ai?: boolean;
    /** AI 电脑是 AI+（M9-7，调出来的权重）；不写是普通的 AI */
    plus?: boolean;
    /** AI 电脑是 NN（AoI-Value 价值网络融合）；不写不是 NN */
    nn?: boolean;
    /** AI 电脑是 NN-Base（baseLambda=1 纯原味 AoI-Value）；不写不是 NN-Base */
    nnBase?: boolean;
    /** AI 电脑是 NN-Exp（全图 HexGNN-V2 + Gumbel-64 搜索）；不写不是 NN-Exp */
    nnExp?: boolean;
    /** AI 电脑是 fast-v14（外置纯神经宏动作策略+价值网络）；不写不是 fast-v14 */
    fastV14?: boolean;
    /** AI 电脑是 vnext-v3（外置实验性语义张量 Afterstate 价值架构）；不写不是 vnext-v3 */
    vnextV3?: boolean;
    /** 坐下时登录着的账户（M8-1 起）。没登录、电脑、以前的存档都没有这一项 */
    accountId?: string;
    /** 房主（重建房间时房主还是他）；以前的存档没有这一项 */
    host?: boolean;
}

/** 存下来的一局 */
export interface SavedMoveMeta {
    auto?: true;
    takeover?: true;
    aiPlay?: true;
}

export interface SavedGame {
    code: string;
    options: SetupOptions;
    seed: string;
    seats: SavedSeat[];
    /** 开局时的接口版本。以后规则改了，靠它认出旧存档 */
    contractVersion: number;
    /** 从开局到现在的每一步，按顺序。at：这一步存进来的时间（ISO，UTC，精确到秒；load 读出来的都有） */
    moves: ({ seat: Seat; move: Move; at?: string } & SavedMoveMeta)[];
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

/** 存在服务器上的一个自制地图（地图工坊）：与自制派系同构的归属、收录与版本链模型 */
export interface SavedMap {
    /** 内容哈希编号 m-<16位十六进制> */
    id: string;
    record: unknown;
    author: string;
    owner: string;
    adopted: boolean;
    readopt: boolean;
    supersededBy: string | null;
    createdAt: string;
    first?: { author: string; createdAt: string };
}

export type MapLogAction = "create" | "edit" | "adopt" | "unadopt" | "delete";

export interface MapLogEntry {
    seq: number;
    at: string;
    action: MapLogAction;
    by: string;
    byAccount?: string;
    mapId: string;
    name: string;
    previous?: string;
    removed?: { records: number };
    record?: unknown;
}

export const MAP_LOG_KEEP = 5000;

/** 存档列表里的一行（listGames / listGamesByCodes / getGameRow） */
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
    /** 弃局的时间，UTC；没弃是 null（M8-3） */
    abandonedAt: string | null;
    /** 弃局原因：主动弃局（manual）/ 超时（timeout）；没弃是 null */
    abandonReason: AbandonReason | null;
    /** 持久化重放摘要对应的步数；-1 表示尚未缓存 */
    outcomeSteps: number;
    /** 持久化缓存的对局状态（playing / ended / broken）；尚未缓存是 null */
    outcomeStatus: string | null;
    /** 持久化缓存的 GameOutcome JSON；尚未缓存是 null */
    outcomeJson: string | null;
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
            CREATE TABLE IF NOT EXISTS custom_maps (
                id TEXT PRIMARY KEY,
                record TEXT NOT NULL,
                author TEXT NOT NULL DEFAULT '',
                owner TEXT NOT NULL DEFAULT '',
                adopted INTEGER NOT NULL DEFAULT 0,
                readopt INTEGER NOT NULL DEFAULT 0,
                superseded_by TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS custom_map_log (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT NOT NULL DEFAULT (datetime('now')),
                action TEXT NOT NULL,
                by TEXT NOT NULL DEFAULT '',
                by_account TEXT,
                map_id TEXT NOT NULL,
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
        // M8-3：对局挂到账户下
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS game_players (
                code TEXT NOT NULL,
                seat INTEGER NOT NULL,
                nickname TEXT NOT NULL DEFAULT '',
                account_id TEXT,
                how TEXT,
                hidden INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (code, seat)
            );
            CREATE INDEX IF NOT EXISTS game_players_account ON game_players (account_id);
            CREATE INDEX IF NOT EXISTS games_seed ON games (seed);
        `);
        this.ensureColumn("games", "abandoned_at", "TEXT");
        this.ensureColumn("games", "abandon_reason", "TEXT");
        this.ensureColumn("games", "allow_spectate", "INTEGER NOT NULL DEFAULT 1");
        this.ensureColumn("games", "timeout_reminder", "INTEGER NOT NULL DEFAULT 1");
        this.ensureColumn("games", "timeout_minutes", "INTEGER NOT NULL DEFAULT 3");
        this.ensureColumn("games", "steps", "INTEGER NOT NULL DEFAULT 0");
        this.ensureColumn("games", "last_move_at", "TEXT");
        this.ensureColumn("games", "outcome_steps", "INTEGER NOT NULL DEFAULT -1");
        this.ensureColumn("games", "outcome_status", "TEXT");
        this.ensureColumn("games", "outcome_json", "TEXT");
        this.ensureColumn("games", "hot_source_code", "TEXT");
        this.ensureColumn("moves", "meta", "TEXT");
        // 公开统计缓存表（statsApi.ts 读写，deleteGame 时同步清理）
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS game_stats_cache (
                code TEXT PRIMARY KEY,
                steps INTEGER NOT NULL,
                schema_version INTEGER NOT NULL,
                status TEXT NOT NULL,
                stats_json TEXT
            );
        `);
        // 等待中的房间（房主选择开放房间离开后可跨连接/重启保留，支持 7 天超时弃局与房主开房上限统计）
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS waiting_rooms (
                code TEXT PRIMARY KEY,
                host_account_id TEXT NOT NULL,
                host_nickname TEXT NOT NULL DEFAULT '',
                open_room INTEGER NOT NULL DEFAULT 0,
                allow_spectate INTEGER NOT NULL DEFAULT 1,
                kept_open INTEGER NOT NULL DEFAULT 0,
                max_players INTEGER NOT NULL DEFAULT 5,
                seats TEXT NOT NULL,
                setup TEXT NOT NULL,
                start_config TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'waiting',
                abandoned_at TEXT,
                abandon_reason TEXT
            );
            CREATE INDEX IF NOT EXISTS waiting_rooms_host_status ON waiting_rooms (host_account_id, status);
        `);
        this.ensureColumn("waiting_rooms", "hot_source_code", "TEXT");
        // 热局重放：收录的对局、最高分记录与管理员收录日志
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS hot_games (
                code TEXT PRIMARY KEY,
                curated_by TEXT NOT NULL,
                curated_by_name TEXT NOT NULL DEFAULT '',
                curated_at TEXT NOT NULL DEFAULT (datetime('now')),
                best_score INTEGER,
                best_game_code TEXT,
                best_player_name TEXT,
                best_faction TEXT,
                best_planning TEXT,
                best_seat INTEGER,
                best_updated_at TEXT,
                play_count INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS hot_game_logs (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT NOT NULL DEFAULT (datetime('now')),
                action TEXT NOT NULL,
                code TEXT NOT NULL,
                by_account TEXT NOT NULL,
                by_name TEXT NOT NULL DEFAULT '',
                detail TEXT
            );
        `);
        // 房间聊天与仅自己可见的私密笔记
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS room_chat (
                code TEXT NOT NULL,
                seq INTEGER NOT NULL,
                seat INTEGER,
                spectator INTEGER NOT NULL DEFAULT 0,
                sender TEXT NOT NULL,
                account_id TEXT,
                text TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (code, seq)
            );
            CREATE TABLE IF NOT EXISTS room_notes (
                code TEXT NOT NULL,
                account_id TEXT NOT NULL,
                content TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (code, account_id)
            );
            CREATE TABLE IF NOT EXISTS global_chat (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                sender TEXT NOT NULL,
                account_id TEXT NOT NULL,
                text TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS global_chat_reads (
                account_id TEXT PRIMARY KEY,
                last_seq INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS game_auto_play (
                code TEXT NOT NULL,
                seat INTEGER NOT NULL,
                kind TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (code, seat)
            );
        `);
        // 老对局：每个真人座位补一行（只做一次）。M8-1 以后登录着坐下的，存档里本来就记着账户
        if (this.getMeta("game-players-filled") === null) {
            this.atomic(() => {
                for (const row of this.db.prepare("SELECT code, seats FROM games").all() as { code: string; seats: string }[]) {
                    this.insertPlayers(row.code, JSON.parse(row.seats) as SavedSeat[]);
                }
                this.setMeta("game-players-filled", "1");
            });
        }
        // 老对局一次性回填 steps 与 last_move_at，此后 appendMove / removeLastMove 实时维护
        if (this.getMeta("games-steps-filled") === null) {
            this.atomic(() => {
                this.db.exec(`
                    UPDATE games
                    SET steps = COALESCE((SELECT COUNT(*) FROM moves WHERE moves.code = games.code), 0),
                        last_move_at = (SELECT MAX(created_at) FROM moves WHERE moves.code = games.code)
                `);
                this.setMeta("games-steps-filled", "1");
            });
        }
        if (Number(this.getMeta("schema_version") ?? 0) < SCHEMA_VERSION) this.setMeta("schema_version", String(SCHEMA_VERSION));
    }

    private insertPlayers(code: string, seats: SavedSeat[]): void {
        for (const s of seats) {
            if (s.bot === true) continue;
            this.db.prepare("INSERT OR IGNORE INTO game_players (code, seat, nickname, account_id, how) VALUES (?, ?, ?, ?, ?)")
                .run(code, s.seat, s.nickname, s.accountId ?? null, s.accountId !== undefined ? "live" : null);
        }
    }

    // ---------- 对局归谁（M8-3） ----------

    /** 一局里每个真人座位归谁 */
    gamePlayers(code: string): GamePlayer[] {
        return (this.db.prepare("SELECT * FROM game_players WHERE code = ? ORDER BY seat").all(code) as unknown as PlayerRow[]).map(toPlayer);
    }

    /** 指定多局的真人座位（按房间码分组，供 /api/games/mine 精准查询） */
    gamePlayersByCodes(codes: readonly string[]): Map<string, GamePlayer[]> {
        const out = new Map<string, GamePlayer[]>();
        const unique = [...new Set(codes)];
        for (let i = 0; i < unique.length; i += 400) {
            const chunk = unique.slice(i, i + 400);
            const placeholders = chunk.map(() => "?").join(", ");
            const rows = this.db
                .prepare(`SELECT * FROM game_players WHERE code IN (${placeholders}) ORDER BY code, seat`)
                .all(...chunk) as unknown as PlayerRow[];
            for (const row of rows) {
                const p = toPlayer(row);
                out.set(p.code, [...(out.get(p.code) ?? []), p]);
            }
        }
        return out;
    }

    /** 所有局的真人座位（列表用），按房间码分好 */
    allGamePlayers(): Map<string, GamePlayer[]> {
        const out = new Map<string, GamePlayer[]>();
        for (const row of this.db.prepare("SELECT * FROM game_players ORDER BY code, seat").all() as unknown as PlayerRow[]) {
            const p = toPlayer(row);
            out.set(p.code, [...(out.get(p.code) ?? []), p]);
        }
        return out;
    }

    /** 这个账户坐过哪些局的哪个座位 */
    gamesOf(accountId: string): GamePlayer[] {
        return (this.db.prepare("SELECT * FROM game_players WHERE account_id = ?").all(accountId) as unknown as PlayerRow[]).map(toPlayer);
    }

    /** 这个账户在这一局坐哪个座位；没坐是 null */
    seatOf(code: string, accountId: string): Seat | null {
        const row = this.db.prepare("SELECT seat FROM game_players WHERE code = ? AND account_id = ?").get(code, accountId) as { seat: number } | undefined;
        return row?.seat ?? null;
    }

    /** 把一个座位归给一个账户（accountId 是 null：不归任何人）。这个账户在这一局已经有别的座位：不动，返回 false */
    setSeatAccount(code: string, seat: Seat, accountId: string | null, how: GamePlayer["how"]): boolean {
        if (accountId !== null) {
            const other = this.seatOf(code, accountId);
            if (other !== null && other !== seat) return false;
        }
        return this.db.prepare("UPDATE game_players SET account_id = ?, how = ? WHERE code = ? AND seat = ?")
            .run(accountId, accountId === null ? null : how, code, seat).changes === 1;
    }

    /**
     * 按名字把老对局归给一个账户（M8-3）：还没归人的真人座位，名字和 name 一样（不分大小写、全角半角）的都归它。
     * 同一局里有两个座位叫这个名字的不归（分不清是哪个）；这个账户在那一局已经有座位的也不归。返回归了哪几局
     */
    claimSeatsByName(name: string, accountId: string, how: "name" | "admin" = "name"): string[] {
        const key = nameKey(name);
        if (key === "") return [];
        const byGame = new Map<string, GamePlayer[]>();
        for (const p of this.allGamePlayers().values()) {
            const same = p.filter((x) => nameKey(x.nickname) === key);
            if (same.length > 0) byGame.set(p[0].code, same);
        }
        const claimed: string[] = [];
        this.atomic(() => {
            for (const [code, same] of byGame) {
                if (same.length !== 1 || same[0].accountId !== null) continue;
                if (this.seatOf(code, accountId) !== null) continue;
                if (this.setSeatAccount(code, same[0].seat, accountId, how)) claimed.push(code);
            }
        });
        return claimed;
    }

    /**
     * 凭浏览器里记着的座位令牌把座位归给一个账户（M8-3，令牌优先）：令牌对得上的座位，没人的、按名字归给别人的，都归它。
     * 登录着坐下的、凭令牌归的、管理员指的不动。返回 true：归过来了（或者本来就是它的）
     */
    claimSeatByToken(code: string, seatToken: string, accountId: string): boolean {
        if (seatToken === "" || seatToken.length > 64) return false;
        const saved = this.load(code);
        const seat = saved?.seats.find((s) => s.bot !== true && s.seatToken === seatToken);
        if (seat === undefined) return false;
        const now = this.gamePlayers(code).find((p) => p.seat === seat.seat);
        if (now === undefined) return false;
        if (now.accountId === accountId) return true;
        if (now.accountId !== null && now.how !== "name") return false;
        // 这个账户按名字在这一局拿到了别的座位：那个座位让出来，令牌说了算
        const mine = this.seatOf(code, accountId);
        if (mine !== null && mine !== seat.seat) {
            const held = this.gamePlayers(code).find((p) => p.seat === mine);
            if (held?.how !== "name") return false;
            this.setSeatAccount(code, mine, null, null);
        }
        return this.setSeatAccount(code, seat.seat, accountId, "token");
    }

    /** 在"我的对局"里隐藏、放出来（只影响这个人自己） */
    setHidden(code: string, accountId: string, hidden: boolean): boolean {
        return this.db.prepare("UPDATE game_players SET hidden = ? WHERE code = ? AND account_id = ?").run(hidden ? 1 : 0, code, accountId).changes === 1;
    }

    /** 弃局：没打完的局标成弃局。已经标过不再改时间与原因 */
    abandon(code: string, reason: AbandonReason = "manual"): void {
        this.db.prepare("UPDATE games SET abandoned_at = COALESCE(abandoned_at, datetime('now')), abandon_reason = COALESCE(abandon_reason, ?) WHERE code = ?").run(reason, code);
    }

    /** 弃局的时间（UTC）；没弃是 null */
    abandonedAt(code: string): string | null {
        return (this.db.prepare("SELECT abandoned_at FROM games WHERE code = ?").get(code) as { abandoned_at: string | null } | undefined)?.abandoned_at ?? null;
    }

    /** 允不允许旁观（M8-4：房主在开局设置里选，默认允许）。打完的局，允许旁观的登录的人都能看回放 */
    allowSpectate(code: string): boolean {
        return (this.db.prepare("SELECT allow_spectate FROM games WHERE code = ?").get(code) as { allow_spectate: number } | undefined)?.allow_spectate !== 0;
    }

    /** 房主开局以后改"允许旁观"（M8-4） */
    setAllowSpectate(code: string, allow: boolean): void {
        this.db.prepare("UPDATE games SET allow_spectate = ? WHERE code = ?").run(allow ? 1 : 0, code);
    }

    /** 这一局的超时提醒配置（默认开启、3 分钟） */
    timeoutConfig(code: string): { enabled: boolean; minutes: number } {
        const row = this.db.prepare("SELECT timeout_reminder, timeout_minutes FROM games WHERE code = ?").get(code) as { timeout_reminder: number; timeout_minutes: number } | undefined;
        if (row === undefined) return { enabled: true, minutes: 3 };
        const minutes = Number.isInteger(row.timeout_minutes) && row.timeout_minutes >= 1 && row.timeout_minutes <= 120 ? row.timeout_minutes : 3;
        return { enabled: row.timeout_reminder !== 0, minutes };
    }

    /** 读取一局里各座位保存的自动托管 AI 类型（seat -> kind） */
    getAutoPlays(code: string): Map<Seat, string> {
        const rows = this.db.prepare("SELECT seat, kind FROM game_auto_play WHERE code = ?").all(code) as { seat: number; kind: string }[];
        const out = new Map<Seat, string>();
        for (const r of rows) {
            if (r.kind !== "") out.set(r.seat as Seat, r.kind);
        }
        return out;
    }

    /** 保存或清除某局某个座位的自动托管状态（kind 为 null 或空字符串表示关闭托管） */
    setAutoPlay(code: string, seat: Seat, kind: string | null): void {
        if (kind === null || kind === "") {
            this.db.prepare("DELETE FROM game_auto_play WHERE code = ? AND seat = ?").run(code, seat);
        } else {
            this.db.prepare(
                "INSERT INTO game_auto_play (code, seat, kind, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(code, seat) DO UPDATE SET kind = excluded.kind, updated_at = excluded.updated_at",
            ).run(code, seat, kind);
        }
    }

    /** 真删一局：开局设置、每一步、座位、聊天、笔记、托管状态、统计缓存都删掉，回放和统计里都没有了 */
    deleteGame(code: string): boolean {
        return this.atomic(() => {
            this.db.prepare("DELETE FROM moves WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM game_players WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM room_chat WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM room_notes WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM game_auto_play WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM game_stats_cache WHERE code = ?").run(code);
            this.db.prepare("DELETE FROM hot_games WHERE code = ?").run(code);
            return this.db.prepare("DELETE FROM games WHERE code = ?").run(code).changes === 1;
        });
    }

    /** 表里没有这一栏就加上 */
    private ensureColumn(table: string, column: string, definition: string): void {
        const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
        if (!columns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }

    /** 开局时记下这一局。allowSpectate：房主在开局设置里选的"允许旁观"（M8-4），不写是允许；timeoutReminder / timeoutMinutes：超时提醒配置 */
    createGame(
        code: string, options: SetupOptions, seed: string, seats: SavedSeat[],
        allowSpectate = true, timeoutReminder = true, timeoutMinutes = 3,
        contractVersion = CONTRACT_VERSION, hotSourceCode: string | null = null,
    ): void {
        this.db
            .prepare("INSERT INTO games (code, options, seed, seats, contract_version, allow_spectate, timeout_reminder, timeout_minutes, hot_source_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(code, JSON.stringify(options), seed, JSON.stringify(seats), contractVersion, allowSpectate ? 1 : 0, timeoutReminder ? 1 : 0, timeoutMinutes, hotSourceCode);
        this.insertPlayers(code, seats);
    }

    // ---------- 热局重放（收录与最高分记录） ----------

    /** 这一局是否是从某局热局重放开出的（返回原热局房间码，否则 null） */
    hotSourceOf(code: string): string | null {
        const row = this.db.prepare("SELECT hot_source_code FROM games WHERE code = ?").get(code) as { hot_source_code: string | null } | undefined;
        return row?.hot_source_code ?? null;
    }

    /** 读取单条热局收录记录 */
    getHotGame(code: string): HotGameRecord | null {
        const row = this.db.prepare("SELECT * FROM hot_games WHERE code = ?").get(code) as HotGameRow | undefined;
        return row === undefined ? null : toHotGame(row);
    }

    /** 所有已收录的热局（按收录时间倒序） */
    listHotGames(): HotGameRecord[] {
        const rows = this.db.prepare("SELECT * FROM hot_games ORDER BY curated_at DESC, code DESC").all() as unknown as HotGameRow[];
        return rows.map(toHotGame);
    }

    /** 当前已收录的热局房间码集合 */
    listHotGameCodes(): Set<string> {
        const rows = this.db.prepare("SELECT code FROM hot_games").all() as { code: string }[];
        return new Set(rows.map((r) => r.code));
    }

    /** 收录一局到热局重放（已收录则返回 false）；同时写入管理员可见的收录记录 */
    curateHotGame(input: {
        code: string;
        byAccount: string;
        byName: string;
        best?: { score: number; gameCode: string; playerName: string; faction: string | null; planning: string | null; seat: number } | null;
        detail?: string | null;
    }): boolean {
        return this.atomic(() => {
            const exists = this.db.prepare("SELECT 1 FROM hot_games WHERE code = ?").get(input.code);
            if (exists !== undefined) return false;
            const b = input.best ?? null;
            this.db.prepare(`
                INSERT INTO hot_games (
                    code, curated_by, curated_by_name,
                    best_score, best_game_code, best_player_name, best_faction, best_planning, best_seat, best_updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                input.code,
                input.byAccount,
                input.byName,
                b ? b.score : null,
                b ? b.gameCode : null,
                b ? b.playerName : null,
                b ? b.faction : null,
                b ? b.planning : null,
                b ? b.seat : null,
                b ? new Date().toISOString().slice(0, 19).replace("T", " ") : null,
            );
            this.db.prepare("INSERT INTO hot_game_logs (action, code, by_account, by_name, detail) VALUES (?, ?, ?, ?, ?)")
                .run("curate", input.code, input.byAccount, input.byName, input.detail ?? null);
            return true;
        });
    }

    /** 管理员取消收录一局热局（未收录则返回 false）；同时写入管理员可见的收录记录 */
    uncurateHotGame(code: string, byAccount: string, byName: string, detail: string | null = null): boolean {
        return this.atomic(() => {
            const res = this.db.prepare("DELETE FROM hot_games WHERE code = ?").run(code);
            if (res.changes !== 1) return false;
            this.db.prepare("INSERT INTO hot_game_logs (action, code, by_account, by_name, detail) VALUES (?, ?, ?, ?, ?)")
                .run("uncurate", code, byAccount, byName, detail);
            return true;
        });
    }

    /** 从某热局开出新对局时，累计挑战次数 +1 */
    incrementHotPlayCount(code: string): void {
        this.db.prepare("UPDATE hot_games SET play_count = play_count + 1 WHERE code = ?").run(code);
    }

    /** 若本次终局最高分高于当前记录（或当前尚无记录），更新该热局的最高分记录 */
    updateHotBestScore(code: string, best: {
        score: number;
        gameCode: string;
        playerName: string;
        faction: string | null;
        planning: string | null;
        seat: number;
    }): boolean {
        const res = this.db.prepare(`
            UPDATE hot_games
            SET best_score = ?, best_game_code = ?, best_player_name = ?, best_faction = ?, best_planning = ?, best_seat = ?, best_updated_at = datetime('now')
            WHERE code = ? AND (best_score IS NULL OR ? > best_score)
        `).run(best.score, best.gameCode, best.playerName, best.faction, best.planning, best.seat, code, best.score);
        return res.changes === 1;
    }

    /** 查询从指定热局衍生出的所有对局房间码（重算最高分时可用） */
    listDerivedGameCodes(hotCode: string): string[] {
        const rows = this.db.prepare("SELECT code FROM games WHERE hot_source_code = ?").all(hotCode) as { code: string }[];
        return rows.map((r) => r.code);
    }

    /** 查询使用指定种子的所有对局房间码（用于按种子统计同设置/同先后手/同 BP 的重开次数与最高分） */
    listGameCodesBySeed(seed: string): string[] {
        const rows = this.db.prepare("SELECT code FROM games WHERE seed = ?").all(seed) as { code: string }[];
        return rows.map((r) => r.code);
    }

    /** 查询使用指定种子的所有已收录热局记录 */
    listHotGamesBySeed(seed: string): HotGameRecord[] {
        const rows = this.db.prepare(`
            SELECT h.code, h.curated_by, h.curated_by_name, h.curated_at,
                   h.best_score, h.best_game_code, h.best_player_name, h.best_faction, h.best_planning, h.best_seat, h.best_updated_at,
                   h.play_count
            FROM hot_games h
            INNER JOIN games g ON g.code = h.code
            WHERE g.seed = ?
        `).all(seed) as unknown as HotGameRow[];
        return rows.map(toHotGame);
    }

    /** 某局是否为任意热局当前的最高分纪录对局（用于放行回放查看权限） */
    isHotBestGame(code: string): boolean {
        return this.db.prepare("SELECT 1 FROM hot_games WHERE best_game_code = ? LIMIT 1").get(code) !== undefined;
    }

    /** 读取热局收录与取消收录日志（管理员视角，按时间倒序） */
    listHotGameLogs(limit = 200): HotGameLogEntry[] {
        const safe = Math.max(1, Math.min(500, Math.floor(limit)));
        const rows = this.db
            .prepare("SELECT seq, at, action, code, by_account, by_name, detail FROM hot_game_logs ORDER BY seq DESC LIMIT ?")
            .all(safe) as unknown as HotGameLogRow[];
        return rows.map((r) => ({
            seq: r.seq,
            at: r.at.includes("T") ? r.at : `${r.at.replace(" ", "T")}Z`,
            action: r.action === "uncurate" ? "uncurate" : "curate",
            code: r.code,
            byAccount: r.by_account,
            byName: r.by_name,
            detail: r.detail,
        }));
    }

    /**
     * 记下一步。seq 是执行完这一步以后的版本号：第 1 步是 1，第 2 步是 2……
     * 同一局同一个 seq 只能写一次，写第二次会抛错；同时原子维护 games.steps 与 games.last_move_at
     */
    appendMove(code: string, seq: number, seat: Seat, move: Move, meta?: SavedMoveMeta): void {
        const now = new Date().toISOString().slice(0, 19).replace("T", " ");
        const metaJson = meta !== undefined && (meta.auto || meta.takeover || meta.aiPlay) ? JSON.stringify(meta) : null;
        this.atomic(() => {
            this.db
                .prepare("INSERT INTO moves (code, seq, seat, move, created_at, meta) VALUES (?, ?, ?, ?, ?, ?)")
                .run(code, seq, seat, JSON.stringify(move), now, metaJson);
            this.db
                .prepare("UPDATE games SET steps = steps + 1, last_move_at = ? WHERE code = ?")
                .run(now, code);
        });
    }

    /**
     * 撤销用：删掉最后一步。seq 必须正好是最后一步的 seq（就是撤销前局面的版本号），
     * 不是最后一步、或者没有这一步时抛错，什么都不删；同时回算 games.steps 与 games.last_move_at
     */
    removeLastMove(code: string, seq: number): void {
        this.atomic(() => {
            const result = this.db
                .prepare("DELETE FROM moves WHERE code = ? AND seq = ? AND seq = (SELECT MAX(seq) FROM moves WHERE code = ?)")
                .run(code, seq, code);
            if (result.changes !== 1) throw new Error(`${code} 的最后一步不是第 ${seq} 步`);
            this.db
                .prepare(`
                    UPDATE games
                    SET steps = (SELECT COUNT(*) FROM moves WHERE code = ?),
                        last_move_at = (SELECT MAX(created_at) FROM moves WHERE code = ?)
                    WHERE code = ?
                `)
                .run(code, code, code);
        });
    }

    /** 持久化写入一局在指定步数下的重放摘要（供重启与列表查询零重放读取） */
    saveOutcome(code: string, steps: number, status: string, outcomeJson: string): void {
        this.db
            .prepare("UPDATE games SET outcome_steps = ?, outcome_status = ?, outcome_json = ? WHERE code = ?")
            .run(steps, status, outcomeJson, code);
    }

    private toGameRow(r: RawGameRow): GameRow {
        return {
            code: r.code,
            options: JSON.parse(r.options),
            seats: JSON.parse(r.seats),
            contractVersion: r.contract_version,
            createdAt: r.created_at,
            steps: r.steps,
            lastMoveAt: r.last_move_at,
            abandonedAt: r.abandoned_at,
            abandonReason: (r.abandon_reason as AbandonReason | null) ?? (r.abandoned_at !== null ? "manual" : null),
            outcomeSteps: r.outcome_steps,
            outcomeStatus: r.outcome_status,
            outcomeJson: r.outcome_json,
        };
    }

    /**
     * 所有存档的概要（管理页的对局列表用，admin.ts）：直接读 games 表上的步数与重放摘要缓存，
     * 不再扫 moves 表做 LEFT JOIN GROUP BY。时间是 SQLite 记的 UTC，写成 "2026-12-08 03:23:25" 这样
     */
    listGames(): GameRow[] {
        const rows = this.db.prepare(`
            SELECT code, options, seats, contract_version, created_at, abandoned_at, abandon_reason,
                   steps, last_move_at, outcome_steps, outcome_status, outcome_json
            FROM games
        `).all() as unknown as RawGameRow[];
        return rows.map((r) => this.toGameRow(r));
    }

    /** 读取单局的概要行；不存在返回 null */
    getGameRow(code: string): GameRow | null {
        const row = this.db.prepare(`
            SELECT code, options, seats, contract_version, created_at, abandoned_at, abandon_reason,
                   steps, last_move_at, outcome_steps, outcome_status, outcome_json
            FROM games WHERE code = ?
        `).get(code) as unknown as RawGameRow | undefined;
        return row === undefined ? null : this.toGameRow(row);
    }

    /** 批量读取指定房间码的概要行（/api/games/mine 等按需查询，避免扫描全服对局） */
    listGamesByCodes(codes: readonly string[]): GameRow[] {
        const unique = [...new Set(codes)];
        const out: GameRow[] = [];
        for (let i = 0; i < unique.length; i += 400) {
            const chunk = unique.slice(i, i + 400);
            const placeholders = chunk.map(() => "?").join(", ");
            const rows = this.db.prepare(`
                SELECT code, options, seats, contract_version, created_at, abandoned_at, abandon_reason,
                       steps, last_move_at, outcome_steps, outcome_status, outcome_json
                FROM games WHERE code IN (${placeholders})
            `).all(...chunk) as unknown as RawGameRow[];
            for (const r of rows) out.push(this.toGameRow(r));
        }
        return out;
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

    /** 这个房间码是否已被已开局存档或等待中房间占用 */
    hasAny(code: string): boolean {
        return this.has(code) || this.db.prepare("SELECT 1 FROM waiting_rooms WHERE code = ?").get(code) !== undefined;
    }

    // ---------- 等待中的房间 ----------

    private waitingRow(row: WaitingRoomRow): SavedWaitingRoom {
        return {
            code: row.code,
            hostAccountId: row.host_account_id,
            hostNickname: row.host_nickname,
            openRoom: row.open_room !== 0,
            allowSpectate: row.allow_spectate !== 0,
            keptOpen: row.kept_open !== 0,
            maxPlayers: row.max_players,
            seats: JSON.parse(row.seats) as SavedWaitingSeat[],
            setup: JSON.parse(row.setup) as Record<string, unknown>,
            startConfig: JSON.parse(row.start_config) as Record<string, unknown>,
            createdAt: row.created_at,
            expiresAt: row.expires_at,
            updatedAt: row.updated_at,
            status: row.status as WaitingRoomStatus,
            abandonedAt: row.abandoned_at,
            abandonReason: row.abandon_reason as AbandonReason | null,
            hotSourceCode: row.hot_source_code ?? null,
        };
    }

    /** 新增或更新一间等待中的房间（仅更新仍在 waiting 状态的房间） */
    upsertWaitingRoom(room: Omit<SavedWaitingRoom, "status" | "abandonedAt" | "abandonReason">): void {
        this.db.prepare(`
            INSERT INTO waiting_rooms (
                code, host_account_id, host_nickname, open_room, allow_spectate, kept_open,
                max_players, seats, setup, start_config, created_at, expires_at, updated_at, status, hot_source_code
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)
            ON CONFLICT(code) DO UPDATE SET
                host_account_id = excluded.host_account_id,
                host_nickname = excluded.host_nickname,
                open_room = excluded.open_room,
                allow_spectate = excluded.allow_spectate,
                kept_open = excluded.kept_open,
                max_players = excluded.max_players,
                seats = excluded.seats,
                setup = excluded.setup,
                start_config = excluded.start_config,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at,
                hot_source_code = excluded.hot_source_code
            WHERE waiting_rooms.status = 'waiting'
        `).run(
            room.code,
            room.hostAccountId,
            room.hostNickname,
            room.openRoom ? 1 : 0,
            room.allowSpectate ? 1 : 0,
            room.keptOpen ? 1 : 0,
            room.maxPlayers,
            JSON.stringify(room.seats),
            JSON.stringify(room.setup),
            JSON.stringify(room.startConfig),
            room.createdAt,
            room.expiresAt,
            room.updatedAt,
            room.hotSourceCode ?? null,
        );
    }

    getWaitingRoom(code: string): SavedWaitingRoom | null {
        const row = this.db.prepare("SELECT * FROM waiting_rooms WHERE code = ?").get(code) as WaitingRoomRow | undefined;
        return row === undefined ? null : this.waitingRow(row);
    }

    listWaitingRooms(status?: WaitingRoomStatus): SavedWaitingRoom[] {
        const rows = (status === undefined
            ? this.db.prepare("SELECT * FROM waiting_rooms ORDER BY updated_at DESC").all()
            : this.db.prepare("SELECT * FROM waiting_rooms WHERE status = ? ORDER BY updated_at DESC").all(status)) as unknown as WaitingRoomRow[];
        return rows.map((r) => this.waitingRow(r));
    }

    /** 查询某账户作为房主或已入座成员参与的等待中/已弃局等待房间 */
    listWaitingRoomsByAccount(accountId: string): SavedWaitingRoom[] {
        const rows = this.db.prepare("SELECT * FROM waiting_rooms WHERE status IN ('waiting', 'abandoned') ORDER BY updated_at DESC").all() as unknown as WaitingRoomRow[];
        return rows
            .map((r) => this.waitingRow(r))
            .filter((r) => r.hostAccountId === accountId || r.seats.some((s) => s.bot !== true && s.accountId === accountId));
    }

    /** 某账户当前作为房主正在等待中的房间数量（用于限制每人最多同时作为房主创建 2 个房间） */
    countHostActiveWaiting(accountId: string): number {
        const row = this.db.prepare("SELECT COUNT(*) AS n FROM waiting_rooms WHERE host_account_id = ? AND status = 'waiting'").get(accountId) as { n: number };
        return row.n;
    }

    /** 房间已开局：把等待记录标成 started */
    markWaitingStarted(code: string, nowIso = new Date().toISOString()): void {
        this.db.prepare("UPDATE waiting_rooms SET status = 'started', updated_at = ? WHERE code = ? AND status = 'waiting'").run(nowIso, code);
    }

    /** 弃掉一间等待中的房间（主动弃局 / 超时） */
    abandonWaitingRoom(code: string, reason: AbandonReason = "manual", nowIso = new Date().toISOString()): boolean {
        return this.db.prepare(`
            UPDATE waiting_rooms
            SET status = 'abandoned',
                abandoned_at = COALESCE(abandoned_at, ?),
                abandon_reason = COALESCE(abandon_reason, ?),
                updated_at = ?
            WHERE code = ? AND status = 'waiting'
        `).run(nowIso, reason, nowIso, code).changes === 1;
    }

    /** 删除未开局且未明确保留的等待房间记录 */
    deleteWaitingRoom(code: string): boolean {
        return this.atomic(() => {
            const changes = this.db.prepare("DELETE FROM waiting_rooms WHERE code = ? AND status = 'waiting'").run(code).changes;
            if (changes === 1 && !this.has(code)) {
                this.db.prepare("DELETE FROM room_chat WHERE code = ?").run(code);
                this.db.prepare("DELETE FROM room_notes WHERE code = ?").run(code);
            }
            return changes === 1;
        });
    }

    /** 扫描并自动弃掉所有已超过 1 周未开局的等待房间，返回本次超时的房间码列表 */
    expireStaleWaitingRooms(nowMs = Date.now()): string[] {
        const nowIso = new Date(nowMs).toISOString();
        // 先只读检查，没有超时房间时不开 BEGIN IMMEDIATE 写事务，避免高频轮询 /api/lobby 抢占数据库写锁
        const preview = this.db.prepare("SELECT code FROM waiting_rooms WHERE status = 'waiting' AND expires_at <= ?").all(nowIso) as { code: string }[];
        if (preview.length === 0) return [];
        return this.atomic(() => {
            const due = this.db.prepare("SELECT code FROM waiting_rooms WHERE status = 'waiting' AND expires_at <= ?").all(nowIso) as { code: string }[];
            for (const { code } of due) {
                this.db.prepare(`
                    UPDATE waiting_rooms
                    SET status = 'abandoned',
                        abandoned_at = COALESCE(abandoned_at, ?),
                        abandon_reason = COALESCE(abandon_reason, 'timeout'),
                        updated_at = ?
                    WHERE code = ? AND status = 'waiting'
                `).run(nowIso, nowIso, code);
            }
            return due.map((d) => d.code);
        });
    }

    /** 读出一局；没有存档是 null */
    load(code: string): SavedGame | null {
        const row = this.db
            .prepare("SELECT options, seed, seats, contract_version FROM games WHERE code = ?")
            .get(code) as { options: string; seed: string; seats: string; contract_version: number } | undefined;
        if (row === undefined) return null;
        const moves = this.db
            .prepare("SELECT seat, move, created_at, meta FROM moves WHERE code = ? ORDER BY seq")
            .all(code) as { seat: number; move: string; created_at: string; meta: string | null }[];
        return {
            code,
            options: JSON.parse(row.options),
            seed: row.seed,
            seats: JSON.parse(row.seats),
            contractVersion: row.contract_version,
            // created_at 是 SQLite 的 "2026-12-17 10:05:12"（UTC），写成 ISO
            moves: moves.map((m) => {
                let flags: SavedMoveMeta = {};
                if (m.meta) {
                    try {
                        const parsed = JSON.parse(m.meta) as SavedMoveMeta;
                        if (parsed && typeof parsed === "object") {
                            flags = {
                                ...(parsed.auto === true ? { auto: true as const } : {}),
                                ...(parsed.takeover === true ? { takeover: true as const } : {}),
                                ...(parsed.aiPlay === true ? { aiPlay: true as const } : {}),
                            };
                        }
                    } catch { /* 忽略格式异常 */ }
                }
                return { seat: m.seat, move: JSON.parse(m.move), at: m.created_at.replace(" ", "T") + "Z", ...flags };
            }),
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

    // ---------- 地图工坊（custom_maps / custom_map_log） ----------

    private mapRow(row: CustomMapRow): SavedMap {
        return {
            id: row.id, record: JSON.parse(row.record), author: row.author, owner: row.owner,
            adopted: row.adopted === 1, readopt: row.readopt === 1, supersededBy: row.superseded_by, createdAt: row.created_at,
        };
    }

    saveMap(id: string, record: unknown, author: string, replaces?: string, state?: { owner: string; adopted: boolean; readopt: boolean }): void {
        this.atomic(() => {
            const old = replaces !== undefined && replaces !== id ? this.getMap(replaces) : null;
            const s = state ?? { owner: old?.owner ?? "", adopted: old?.adopted === true, readopt: false };
            if (this.getMap(id) === null) {
                this.db.prepare("INSERT INTO custom_maps (id, record, author, owner, adopted, readopt) VALUES (?, ?, ?, ?, ?, ?)")
                    .run(id, JSON.stringify(record), author, s.owner, s.adopted ? 1 : 0, s.readopt ? 1 : 0);
            } else if (state === undefined) {
                this.db.prepare("UPDATE custom_maps SET superseded_by = NULL, adopted = MAX(adopted, ?) WHERE id = ?").run(s.adopted ? 1 : 0, id);
            } else {
                this.db.prepare("UPDATE custom_maps SET superseded_by = NULL, owner = ?, adopted = ?, readopt = ? WHERE id = ?")
                    .run(s.owner, s.adopted ? 1 : 0, s.readopt ? 1 : 0, id);
            }
            if (old !== null) this.db.prepare("UPDATE custom_maps SET superseded_by = ? WHERE id = ?").run(id, old.id);
        });
    }

    getMap(id: string): SavedMap | null {
        const row = this.db.prepare("SELECT * FROM custom_maps WHERE id = ?").get(id) as CustomMapRow | undefined;
        return row === undefined ? null : this.mapRow(row);
    }

    listMaps(): SavedMap[] {
        const rows = this.db.prepare("SELECT * FROM custom_maps WHERE superseded_by IS NULL ORDER BY created_at, rowid").all() as unknown as CustomMapRow[];
        const older = new Map<string, { id: string; author: string; created_at: string }>();
        for (const row of this.db.prepare("SELECT id, author, created_at, superseded_by FROM custom_maps WHERE superseded_by IS NOT NULL").all() as { id: string; author: string; created_at: string; superseded_by: string }[]) {
            const known = older.get(row.superseded_by);
            if (known === undefined || row.created_at < known.created_at) older.set(row.superseded_by, row);
        }
        return rows.map((r) => {
            let first: { id: string; author: string; created_at: string } = r;
            const seen = new Set([r.id]);
            for (let prev = older.get(first.id); prev !== undefined && !seen.has(prev.id); prev = older.get(first.id)) {
                seen.add(prev.id);
                first = prev;
            }
            return { ...this.mapRow(r), first: { author: first.author, createdAt: first.created_at } };
        });
    }

    countMaps(): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM custom_maps").get() as { n: number }).n;
    }

    countOwnedMaps(owner: string): number {
        return (this.db.prepare("SELECT COUNT(*) AS n FROM custom_maps WHERE owner = ? AND superseded_by IS NULL").get(owner) as { n: number }).n;
    }

    setMapAdopted(id: string, adopted: boolean): boolean {
        return this.db.prepare("UPDATE custom_maps SET adopted = ?, readopt = 0 WHERE id = ?").run(adopted ? 1 : 0, id).changes === 1;
    }

    deleteMap(id: string): { records: number } {
        return this.atomic(() => {
            const ids: string[] = [];
            for (let todo = [id]; todo.length > 0;) {
                const next: string[] = [];
                for (const one of todo) {
                    if (ids.includes(one) || this.db.prepare("SELECT 1 FROM custom_maps WHERE id = ?").get(one) === undefined) continue;
                    ids.push(one);
                    for (const older of this.db.prepare("SELECT id FROM custom_maps WHERE superseded_by = ?").all(one) as { id: string }[]) next.push(older.id);
                }
                todo = next;
            }
            for (const one of ids) this.db.prepare("DELETE FROM custom_maps WHERE id = ?").run(one);
            return { records: ids.length };
        });
    }

    private mapLogRow(row: CustomMapLogRow, withRecord: boolean): MapLogEntry {
        return {
            seq: row.seq, at: row.at, action: row.action as MapLogAction, by: row.by, mapId: row.map_id, name: row.name,
            ...(row.by_account ? { byAccount: row.by_account } : {}),
            ...(row.previous !== null ? { previous: row.previous } : {}),
            ...(row.removed !== null ? { removed: JSON.parse(row.removed) } : {}),
            ...(withRecord && row.record !== null ? { record: JSON.parse(row.record) } : {}),
        };
    }

    logMap(entry: Omit<MapLogEntry, "seq" | "at">, keep = MAP_LOG_KEEP): number {
        const result = this.db
            .prepare("INSERT INTO custom_map_log (action, by, by_account, map_id, name, previous, removed, record) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(
                entry.action, entry.by, entry.byAccount ?? null, entry.mapId, entry.name, entry.previous ?? null,
                entry.removed === undefined ? null : JSON.stringify(entry.removed), entry.record === undefined ? null : JSON.stringify(entry.record),
            );
        const seq = Number(result.lastInsertRowid);
        this.db.prepare("DELETE FROM custom_map_log WHERE seq <= ?").run(seq - keep);
        return seq;
    }

    listMapLog(limit: number, before?: number, withRecord = false): MapLogEntry[] {
        const rows = this.db
            .prepare(`SELECT seq, at, action, by, by_account, map_id, name, previous, removed, ${withRecord ? "record" : "NULL AS record"} FROM custom_map_log WHERE seq < ? ORDER BY seq DESC LIMIT ?`)
            .all(before ?? Number.MAX_SAFE_INTEGER, limit) as unknown as CustomMapLogRow[];
        return rows.map((r) => this.mapLogRow(r, withRecord));
    }

    loggedMapRecord(mapId: string): unknown {
        const row = this.db
            .prepare("SELECT record FROM custom_map_log WHERE map_id = ? AND action IN ('create', 'edit') AND record IS NOT NULL ORDER BY seq DESC LIMIT 1")
            .get(mapId) as { record: string } | undefined;
        return row === undefined ? null : JSON.parse(row.record);
    }
    /** 读这一局存下来的聊天记录（按 seq 从早到晚排） */
    loadChat(code: string): RoomChatEntry[] {
        const rows = this.db.prepare("SELECT seq, seat, spectator, sender, text, created_at FROM room_chat WHERE code = ? ORDER BY seq").all(code) as {
            seq: number; seat: number | null; spectator: number; sender: string; text: string; created_at: string;
        }[];
        return rows.map((r) => ({
            seq: r.seq,
            seat: r.seat,
            ...(r.spectator === 1 ? { spectator: true as const } : {}),
            sender: r.sender,
            text: r.text,
            at: r.created_at.includes("T") ? r.created_at : `${r.created_at.replace(" ", "T")}Z`,
        }));
    }

    /** 记一条聊天消息；超过 ROOM_CHAT_KEEP 条时清掉最老的 */
    appendChat(code: string, entry: RoomChatEntry, accountId: string | null = null): void {
        this.atomic(() => {
            this.db.prepare("INSERT OR REPLACE INTO room_chat (code, seq, seat, spectator, sender, account_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
                .run(code, entry.seq, entry.seat, entry.spectator === true ? 1 : 0, entry.sender, accountId, entry.text, entry.at);
            this.db.prepare("DELETE FROM room_chat WHERE code = ? AND seq <= ?")
                .run(code, entry.seq - ROOM_CHAT_KEEP);
        });
    }

    /** 开局时把等候室里已经聊过的消息一次性写进存档 */
    saveChats(code: string, entries: readonly RoomChatEntry[]): void {
        if (entries.length === 0) return;
        this.atomic(() => {
            for (const entry of entries.slice(-ROOM_CHAT_KEEP)) {
                this.db.prepare("INSERT OR REPLACE INTO room_chat (code, seq, seat, spectator, sender, account_id, text, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)")
                    .run(code, entry.seq, entry.seat, entry.spectator === true ? 1 : 0, entry.sender, entry.text, entry.at);
            }
        });
    }

    /** 读某个账户在这一局仅自己可见的私密笔记；没写过返回空字符串 */
    getRoomNote(code: string, accountId: string): string {
        return (this.db.prepare("SELECT content FROM room_notes WHERE code = ? AND account_id = ?").get(code, accountId) as { content: string } | undefined)?.content ?? "";
    }

    /** 存某个账户在这一局仅自己可见的私密笔记；清空时删掉那一行 */
    setRoomNote(code: string, accountId: string, content: string): void {
        if (content === "") {
            this.db.prepare("DELETE FROM room_notes WHERE code = ? AND account_id = ?").run(code, accountId);
            return;
        }
        this.db.prepare(`
            INSERT INTO room_notes (code, account_id, content, updated_at)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(code, account_id) DO UPDATE SET content = excluded.content, updated_at = datetime('now')
        `).run(code, accountId, content);
    }

    // ---------- 全服全局聊天（所有用户可见，记录永久保留） ----------

    /** 写入一条全服聊天消息（永久保留，不做裁剪删除），并自动推进发送者自己的已读游标 */
    appendGlobalChat(accountId: string, sender: string, text: string, at = new Date().toISOString()): GlobalChatEntry {
        const result = this.db
            .prepare("INSERT INTO global_chat (sender, account_id, text, created_at) VALUES (?, ?, ?, ?)")
            .run(sender, accountId, text, at);
        const seq = Number(result.lastInsertRowid);
        this.setGlobalChatRead(accountId, seq);
        return { seq, sender, text, at };
    }

    /** 读某个账户全局聊天已读到哪一条（没读过是 0） */
    getGlobalChatRead(accountId: string): number {
        const row = this.db
            .prepare("SELECT last_seq FROM global_chat_reads WHERE account_id = ?")
            .get(accountId) as { last_seq: number } | undefined;
        return row?.last_seq ?? 0;
    }

    /** 更新某个账户全局聊天已读游标（只进不退） */
    setGlobalChatRead(accountId: string, seq: number): number {
        const safe = Math.max(0, Math.floor(seq));
        this.db.prepare(`
            INSERT INTO global_chat_reads (account_id, last_seq, updated_at)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(account_id) DO UPDATE SET
                last_seq = MAX(global_chat_reads.last_seq, excluded.last_seq),
                updated_at = datetime('now')
        `).run(accountId, safe);
        return this.getGlobalChatRead(accountId);
    }

    /** 统计某个账户离线/未读的全局聊天条数（不含自己发的消息） */
    countGlobalChatUnread(accountId: string): { lastReadSeq: number; unread: number } {
        const lastReadSeq = this.getGlobalChatRead(accountId);
        const row = this.db
            .prepare("SELECT COUNT(*) AS n FROM global_chat WHERE seq > ? AND account_id != ?")
            .get(lastReadSeq, accountId) as { n: number };
        return { lastReadSeq, unread: row.n };
    }

    /**
     * 读取全服全局聊天记录（按 seq 从早到晚返回）：
     * - after：拉取 seq > after 的增量新消息
     * - before：拉取 seq < before 的历史消息（翻页查看更早记录）
     * - 都不传：拉取最新的 limit 条消息
     */
    listGlobalChat(opts?: { after?: number; before?: number; limit?: number }): { messages: GlobalChatEntry[]; hasMore: boolean } {
        const limit = Math.max(1, Math.min(200, Math.floor(opts?.limit ?? 80)));
        const toEntry = (r: { seq: number; sender: string; text: string; created_at: string }): GlobalChatEntry => ({
            seq: r.seq,
            sender: r.sender,
            text: r.text,
            at: r.created_at.includes("T") ? r.created_at : `${r.created_at.replace(" ", "T")}Z`,
        });
        if (opts?.after !== undefined && Number.isFinite(opts.after)) {
            const rows = this.db
                .prepare("SELECT seq, sender, text, created_at FROM global_chat WHERE seq > ? ORDER BY seq ASC LIMIT ?")
                .all(Math.floor(opts.after), limit + 1) as { seq: number; sender: string; text: string; created_at: string }[];
            return {
                messages: rows.slice(0, limit).map(toEntry),
                hasMore: rows.length > limit,
            };
        }
        if (opts?.before !== undefined && Number.isFinite(opts.before)) {
            const rows = this.db
                .prepare("SELECT seq, sender, text, created_at FROM global_chat WHERE seq < ? ORDER BY seq DESC LIMIT ?")
                .all(Math.floor(opts.before), limit + 1) as { seq: number; sender: string; text: string; created_at: string }[];
            return {
                messages: rows.slice(0, limit).reverse().map(toEntry),
                hasMore: rows.length > limit,
            };
        }
        const rows = this.db
            .prepare("SELECT seq, sender, text, created_at FROM global_chat ORDER BY seq DESC LIMIT ?")
            .all(limit + 1) as { seq: number; sender: string; text: string; created_at: string }[];
        return {
            messages: rows.slice(0, limit).reverse().map(toEntry),
            hasMore: rows.length > limit,
        };
    }
}

/** games 表概要行 */
interface RawGameRow {
    code: string;
    options: string;
    seats: string;
    contract_version: number;
    created_at: string;
    abandoned_at: string | null;
    abandon_reason: string | null;
    steps: number;
    last_move_at: string | null;
    outcome_steps: number;
    outcome_status: string | null;
    outcome_json: string | null;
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
interface PlayerRow {
    code: string;
    seat: number;
    nickname: string;
    account_id: string | null;
    how: string | null;
    hidden: number;
}

const toPlayer = (r: PlayerRow): GamePlayer => ({
    code: r.code, seat: r.seat, nickname: r.nickname, accountId: r.account_id, how: r.how as GamePlayer["how"], hidden: r.hidden === 1,
});

interface WaitingRoomRow {
    code: string;
    host_account_id: string;
    host_nickname: string;
    open_room: number;
    allow_spectate: number;
    kept_open: number;
    max_players: number;
    seats: string;
    setup: string;
    start_config: string;
    created_at: string;
    expires_at: string;
    updated_at: string;
    status: string;
    abandoned_at: string | null;
    abandon_reason: string | null;
    hot_source_code: string | null;
}

interface HotGameRow {
    code: string;
    curated_by: string;
    curated_by_name: string;
    curated_at: string;
    best_score: number | null;
    best_game_code: string | null;
    best_player_name: string | null;
    best_faction: string | null;
    best_planning: string | null;
    best_seat: number | null;
    best_updated_at: string | null;
    play_count: number;
}

interface HotGameLogRow {
    seq: number;
    at: string;
    action: string;
    code: string;
    by_account: string;
    by_name: string;
    detail: string | null;
}

const toHotGame = (r: HotGameRow): HotGameRecord => ({
    code: r.code,
    curatedBy: r.curated_by,
    curatedByName: r.curated_by_name,
    curatedAt: r.curated_at.includes("T") ? r.curated_at : `${r.curated_at.replace(" ", "T")}Z`,
    bestScore: r.best_score,
    bestGameCode: r.best_game_code,
    bestPlayerName: r.best_player_name,
    bestFaction: r.best_faction,
    bestPlanning: r.best_planning,
    bestSeat: r.best_seat,
    bestUpdatedAt: r.best_updated_at === null ? null : (r.best_updated_at.includes("T") ? r.best_updated_at : `${r.best_updated_at.replace(" ", "T")}Z`),
    playCount: r.play_count,
});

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

interface CustomMapRow {
    id: string;
    record: string;
    author: string;
    owner: string;
    adopted: number;
    readopt: number;
    superseded_by: string | null;
    created_at: string;
}

interface CustomMapLogRow {
    seq: number;
    at: string;
    action: string;
    by: string;
    by_account: string | null;
    map_id: string;
    name: string;
    previous: string | null;
    removed: string | null;
    record: string | null;
}

/**
 * 服务器用的存档：apps/backend/data/aoi.sqlite（data 文件夹不提交）。
 * 跑测试的时候（vitest 会设 VITEST 这个环境变量）存在内存里，不碰真的存档
 */
const SAVE_FILE = fileURLToPath(new URL("../../data/aoi.sqlite", import.meta.url));
export const store = new GameStore(process.env.VITEST ? ":memory:" : SAVE_FILE);