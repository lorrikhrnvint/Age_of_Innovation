// 自制派系（M7-2）的接口：派系工坊把做好的派系存到服务器上，开局设置、图鉴从这里拿名单。
//
//   GET    /factions              名单：每个派系最新的那一份（记录、作者、收录了没有）
//   GET    /factions/:id          一份记录（被换下来的旧版也读得到）
//   GET    /faction-art/:file     一张派系板图
//   POST   /factions              保存一份记录，可以说明它换下哪一份
//   PUT    /faction-art           上传一张图（请求体就是图本身），返回文件名
//   POST   /factions/:id/adopt    收录、取消收录
//   DELETE /factions/:id          删除（连它以前的各版、没人用的图）
//   GET    /factions/log          修改记录：谁、什么时候、对哪个派系做了什么（新的在前）；"改了"的带上改了哪些地方
//
//   POST   /factions/:id/owner    把派系转给别的账户（管理员）
//
// 修改记录：新建、改、收录、取消收录、删除，每做成一次记一条。
// 新建、改的那一条里存着当时的派系记录，用来算"改了哪些地方"；不再能从修改记录载入、找回（12-10：删了就是删了）。
// "谁做的"记登录的账户（M8-2 起；以前的记录是网页报上来的名字）。
//
// 派系挂在账户下面（M8-2，计划书第 4 节）。权限都在 canEdit 这几行：
//   - 读名单、读图、读修改记录：能进网站的人都能
//   - 存新派系、传图：要登录，新派系归自己。每个账户最多 FACTION_LIMITS.perAccount 个
//   - 改、删：派系的主人和管理员。没有主人的（"内置"的两个）只有管理员
//   - 作者改一个收录了的派系：新的那一份变回未收录，记上"等再收录"，等管理员再收录。管理员改的接着收录
//   - 收录、取消收录、转给别人：只有管理员
// 登录的令牌在请求头 X-Aoi-Session 里（accounts/accountApi.ts）。
//
// 谁能进来：**能进网站的人**（过了网站密码的），不另设管理密钥。没过网站密码的人读也读不到。
// 网站密码是服务器上的 Caddy 查的（tools/deploy/Caddyfile.template）：
//   - https://网址/factions…、/faction-art… 这条路带网站密码，Caddy 核对以后转给这里，并在请求头里加上 X-Site-User；
//   - https://网址/colyseus/… 那条不设密码的路，Caddy 不放行这几个地址，还会把请求里自带的 X-Site-User 去掉。
// 这里再守一道（部署以后才守，NODE_ENV=production；开发、测试时不守）：
//   - 只接受本机来的请求（Caddy 和游戏服务器在同一台机器上）：万一 2567 端口被直接暴露到外面，从外面连进来的一律不认；
//   - 请求头里要有 X-Site-User：没走"带网站密码"那条路的一律不认。
//
// 服务器不信任网页：保存时照能力清单逐项查（packages/community 的 validateRecord），编号自己算；
// 图只收 webp、png、jpg，查文件头，限制大小；记录和图的总数有上限。
import { createHash } from "node:crypto";
import express, { type Application, type ErrorRequestHandler, type Request, type RequestHandler, type Response } from "express";
import { ART_FILE, artKind, artMime, normalizeRecord, recordChanges, recordId, validateRecord, type FactionRecord } from "@aoi/community";
import { store as defaultStore, type FactionLogAction, type FactionLogEntry, type GameStore, type SavedFaction } from "./rooms/store.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { sessionToken } from "./accounts/accountApi.js";

/** 上限。图在浏览器里缩小以后一张 60~100 KB，1 MB 足够 */
export const FACTION_LIMITS = {
    /** 一共最多存几份记录（被换下来的旧版也算） */
    records: 2000,
    /** 一共最多存几张图 */
    art: 500,
    /** 一张图最多多少字节 */
    artBytes: 1024 * 1024,
    /** 作者名最多几个字 */
    author: 12,
    /** 一个账户最多存几个派系（只算最新的那一份，被换下来的旧版不算） */
    perAccount: 30,
};
export type FactionLimits = typeof FACTION_LIMITS;

/** 名单里的一个派系 */
export interface FactionEntry {
    id: string;
    record: FactionRecord;
    author: string;
    /** 属于哪个账户（编号）；空的是没有主人（"内置"的、还没人认领的），只有管理员能动 */
    owner: string;
    /** 主人现在的昵称；没有主人是 null */
    ownerName: string | null;
    adopted: boolean;
    /** 收录过、作者改了一下变回了未收录，等管理员再收录 */
    readopt: boolean;
    /** 存进来的时间，ISO 格式（UTC，带 Z） */
    createdAt: string;
    /** 第一版（改过的派系一路往前找到最早那一份）的作者和时间（ISO）。只有名单里有；没改过的就是它自己的 */
    first?: { author: string; createdAt: string };
    /** 被哪一份换下来了；名单里的都是最新的，没有这一项 */
    supersededBy?: string;
}

export interface FactionList {
    factions: FactionEntry[];
    /** 能不能保存、传图、收录、删除（见 factionWritesOn）。关着时派系工坊只能试玩 */
    writable: boolean;
}

/**
 * 派系工坊能不能往服务器上写（保存、传图、收录、删除）。读名单、读图、读修改记录不受影响。
 * 开发、测试时一直开着；部署以后（NODE_ENV=production）默认关着，派系工坊只能试玩，
 * 要打开就在 tools/deploy/ecosystem.config.cjs 的 env 里加 AOI_FACTION_WRITES: "1"，再部署一次
 */
export function factionWritesOn(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.NODE_ENV !== "production" || env.AOI_FACTION_WRITES === "1";
}

export const WRITES_OFF_MESSAGE = "派系工坊现在只能试玩：服务器上暂时关掉了保存、收录、删除";

export const LOGIN_REQUIRED = "要先登录才能保存、传图、删除（右上角登录）";
export const NOT_YOURS = "这是别人的派系：只有作者和管理员能改、能删。可以复制一份去改";
export const ADMIN_ONLY = "只有管理员能做这件事";

/** 修改记录里的一条（时间是 ISO 格式）。"改了"的那一条带着改了哪些地方（一处一句；算不出来就没有） */
export type FactionLogItem = Omit<FactionLogEntry, "record"> & { changes?: string[] };
export interface FactionLog {
    entries: FactionLogItem[];
}
export type { FactionLogAction };

/** 出错时回的内容：一句说明；记录不合法时 problems 里是每一处问题 */
export interface FactionApiError {
    error: string;
    problems?: string[];
}

/** 自制派系的编号：u- 加 16 位十六进制（packages/community 的 recordId 算出来的样子） */
const CUSTOM_ID = /^u-[0-9a-f]{16}$/;

const iso = (sqliteTime: string) => sqliteTime.replace(" ", "T") + "Z";
const logItem = ({ record: _record, ...e }: FactionLogEntry, changes?: string[]): FactionLogItem => ({ ...e, at: iso(e.at), ...(changes !== undefined ? { changes } : {}) });
const nameOf = (record: unknown): string => {
    const name = (record as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name : "";
};

function entry(f: SavedFaction, ownerName: (id: string) => string | null): FactionEntry {
    return {
        id: f.id, record: f.record as FactionRecord, author: f.author,
        owner: f.owner, ownerName: f.owner === "" ? null : ownerName(f.owner), adopted: f.adopted, readopt: f.readopt,
        createdAt: iso(f.createdAt),
        ...(f.first !== undefined ? { first: { author: f.first.author, createdAt: iso(f.first.createdAt) } } : {}),
        ...(f.supersededBy !== null ? { supersededBy: f.supersededBy } : {}),
    };
}

/** 是不是本机来的请求（服务器上的 Caddy 转过来的） */
export function isLocalAddress(address: string | undefined): boolean {
    return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function fail(res: Response, status: number, error: string, problems?: string[]) {
    const body: FactionApiError = { error, ...(problems !== undefined ? { problems } : {}) };
    res.status(status).json(body);
}

/** Caddy 核对过网站密码以后加在请求上的记号（值是登录用的用户名） */
export const SITE_USER_HEADER = "x-site-user";

/**
 * 把接口挂到 express 上。db、limits 只有测试会传别的。
 * guard：要不要守"本机来的、带着过了网站密码的记号"这一道。部署以后守，开发和测试时不守。
 * writable：能不能保存、传图、收录、删除（见 factionWritesOn）。accounts：账户（测试时传和 db 同一个存档上的）
 */
export function factionRoutes(
    app: Application, db: GameStore = defaultStore, limits: FactionLimits = FACTION_LIMITS, guard: boolean = process.env.NODE_ENV === "production",
    writable: boolean = factionWritesOn(), accounts: AccountStore = defaultAccounts,
) {
    const ownerName = (id: string) => accounts.byId(id)?.nickname ?? null;
    const view = (f: SavedFaction) => entry(f, ownerName);
    const api = express.Router();
    const siteOnly: RequestHandler = (req, res, next) => {
        if (!guard) return next();
        if (!isLocalAddress(req.socket.remoteAddress)) return fail(res, 403, "这个接口只能从服务器本机访问");
        const user = req.headers[SITE_USER_HEADER];
        if (typeof user !== "string" || user === "") return fail(res, 403, "要先输入网站密码");
        next();
    };
    api.use(["/factions", "/faction-art"], siteOnly);
    /** 往服务器上写的接口先过这一道：关着就直接回绝（放在读请求体之前，传上来的图也不收） */
    const writeOnly: RequestHandler = (_req, res, next) => (writable ? next() : fail(res, 403, WRITES_OFF_MESSAGE));
    /** 要登录的接口：找出是谁，放在 res.locals.me；没登录回 401（放在读请求体之前，没登录传上来的图也不收） */
    const loggedIn: RequestHandler = (req, res, next) => {
        const me = accounts.sessionAccount(sessionToken(req));
        if (me === null) return fail(res, 401, LOGIN_REQUIRED);
        res.locals.me = me;
        next();
    };
    const me = (res: Response) => res.locals.me as Account;
    /** 能不能改、删这个派系：主人和管理员 */
    const canEdit = (who: Account, f: SavedFaction) => who.admin || (f.owner !== "" && f.owner === who.id);
    const json = express.json({ limit: "64kb" });

    // 修改记录（要写在 /factions/:id 前面，不然 "log" 会被当成编号）
    api.get("/factions/log", (req, res) => {
        const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 100, 1), 500);
        const before = Math.trunc(Number(req.query.before));
        const entries = db.listFactionLog(limit, before > 0 ? before : undefined, true);
        const log: FactionLog = { entries: entries.map((e) => logItem(e, e.action === "edit" ? changesOf(e) : undefined)) };
        res.json(log);
    });

    /** "改了"的那一条改了哪些地方：改之前那一份（还在库里就从库里拿，连旧版删了就从修改记录里找）比改之后那一份 */
    const changesOf = (e: FactionLogEntry): string[] | undefined => {
        if (e.previous === undefined || e.record === undefined) return undefined;
        const before = db.getFaction(e.previous)?.record ?? db.loggedFactionRecord(e.previous);
        if (before === null || before === undefined) return undefined;
        try {
            return recordChanges(before as FactionRecord, e.record as FactionRecord);
        } catch {
            return undefined; // 格式认不得的旧记录：不写改了哪些
        }
    };

    api.get("/factions", (_req, res) => {
        const list: FactionList = { factions: db.listFactions().map(view), writable };
        res.json(list);
    });

    api.get("/factions/:id", (req, res) => {
        const saved = db.getFaction(String(req.params.id));
        if (saved === null) return fail(res, 404, "没有这个派系");
        res.json(view(saved));
    });

    api.get("/faction-art/:file", (req, res) => {
        const file = String(req.params.file);
        const data = ART_FILE.test(file) ? db.getArt(file) : null;
        if (data === null) return fail(res, 404, "没有这张图");
        // 文件名是图的内容算出来的，同一个名字永远是同一张图，浏览器可以一直留着
        res.set("Cache-Control", "private, max-age=31536000, immutable");
        res.type(artMime(file)).send(Buffer.from(data));
    });

    api.post("/factions", writeOnly, loggedIn, json, (req: Request, res) => {
        const who = me(res);
        const body = (req.body ?? {}) as { record?: unknown; replaces?: unknown };
        const problems = validateRecord(body.record);
        if (problems.length > 0) return fail(res, 400, "派系记录不合法", problems);
        const record = normalizeRecord(body.record as FactionRecord);
        const id = recordId(record);
        if (record.art !== null && !db.hasArt(record.art.board)) return fail(res, 400, "记录里的派系板图服务器上没有，先上传图再保存");
        if (body.replaces !== undefined && (typeof body.replaces !== "string" || !CUSTOM_ID.test(body.replaces))) return fail(res, 400, "要换下的那一份的编号不对");
        const before = db.getFaction(id);
        const old = typeof body.replaces === "string" && body.replaces !== id ? db.getFaction(body.replaces) : null;
        // 改别人的：不行（复制一份去改是新建，不带 replaces）
        if (old !== null && !canEdit(who, old)) return fail(res, 403, NOT_YOURS);
        // 内容和服务器上别人的一份一模一样（又没说是改它）：不能借这个把别人的派系算成自己的
        if (old === null && before !== null && !canEdit(who, before)) return fail(res, 409, `服务器上已经有一份一模一样的派系了（${before.first?.author || before.author || "别人"}做的）`);
        if (before === null && db.countFactions() >= limits.records) return fail(res, 409, `服务器上的派系记录已经到上限了（${limits.records} 份），先删掉一些不用的`);
        if (old === null && before === null && db.countOwnedFactions(who.id) >= limits.perAccount) {
            return fail(res, 409, `你名下已经有 ${limits.perAccount} 个派系了，先删掉一些不用的`);
        }
        const replaces = old?.id;
        // 名字不能和服务器上别的派系重名（12-10）：新建的不能，改名改成别人的名字也不能。换下的那一份、内容一模一样的那一份不算
        const clash = db.listFactions().find((f) => f.id !== id && f.id !== replaces && nameOf(f.record) === record.name);
        if (clash !== undefined) return fail(res, 409, `服务器上已经有一个叫“${record.name}”的派系了（${clash.first?.author || clash.author || "有人"}做的），换一个名字`);
        // 新的这一份属于谁、收录了没有：改出来的跟着原来那一份的主人；作者改收录了的，变回未收录、等再收录；管理员改的照旧
        const base = old ?? before;
        const owner = base !== null ? base.owner : who.id;
        const autoUnadopt = old !== null && old.adopted && !who.admin;
        const adopted = base !== null && base.adopted && !autoUnadopt;
        const readopt = autoUnadopt || (base !== null && base.readopt && !adopted);
        db.transaction(() => {
            db.saveFaction(id, record, who.nickname, replaces, { owner, adopted, readopt });
            // 修改记录：换下了别的一份是"改"；全新的是"新建"；内容一模一样又存了一次（什么都没变）不记
            const by = { by: who.nickname, byAccount: who.id };
            if (replaces !== undefined) db.logFaction({ action: "edit", ...by, factionId: id, name: record.name, previous: replaces, record });
            else if (before === null) db.logFaction({ action: "create", ...by, factionId: id, name: record.name, record });
            if (autoUnadopt) db.logFaction({ action: "unadopt", ...by, factionId: id, name: record.name });
        });
        res.json(view(db.getFaction(id)!));
    });

    api.put("/faction-art", writeOnly, loggedIn, express.raw({ type: () => true, limit: limits.artBytes }), (req: Request, res) => {
        const data: unknown = req.body;
        if (!Buffer.isBuffer(data) || data.length === 0) return fail(res, 400, "没有收到图");
        const kind = artKind(data);
        if (kind === null) return fail(res, 400, "只收 webp、png、jpg 格式的图");
        const file = `${createHash("sha256").update(data).digest("hex")}.${kind}`;
        if (!db.hasArt(file) && db.countArt() >= limits.art) return fail(res, 409, `服务器上的图已经到上限了（${limits.art} 张），先删掉一些不用的派系`);
        db.saveArt(file, data);
        res.json({ file });
    });

    api.post("/factions/:id/adopt", writeOnly, loggedIn, json, (req: Request, res) => {
        const who = me(res);
        if (!who.admin) return fail(res, 403, ADMIN_ONLY);
        const adopted = (req.body as { adopted?: unknown } | undefined)?.adopted;
        if (typeof adopted !== "boolean") return fail(res, 400, "要写明收录（true）还是取消收录（false）");
        const id = String(req.params.id);
        const before = db.getFaction(id);
        if (before === null || !db.setFactionAdopted(id, adopted)) return fail(res, 404, "没有这个派系");
        if (before.adopted !== adopted) db.logFaction({ action: adopted ? "adopt" : "unadopt", by: who.nickname, byAccount: who.id, factionId: id, name: nameOf(before.record) });
        res.json(view(db.getFaction(id)!));
    });

    // 转给别的账户（管理员）：{ nickname: "他现在的昵称" }；空字符串是去掉主人
    api.post("/factions/:id/owner", writeOnly, loggedIn, json, (req: Request, res) => {
        if (!me(res).admin) return fail(res, 403, ADMIN_ONLY);
        const name = (req.body as { nickname?: unknown } | undefined)?.nickname;
        if (typeof name !== "string") return fail(res, 400, "要写明转给谁（昵称）");
        const target = name.trim() === "" ? null : accounts.byNickname(name);
        if (name.trim() !== "" && target === null) return fail(res, 404, `没有叫“${name.trim()}”的账户`);
        const id = String(req.params.id);
        if (!db.setFactionOwner(id, target?.id ?? "")) return fail(res, 404, "没有这个派系");
        res.json(view(db.getFaction(id)!));
    });

    api.delete("/factions/:id", writeOnly, loggedIn, (req, res) => {
        const who = me(res);
        const id = String(req.params.id);
        const before = db.getFaction(id);
        if (before === null) return fail(res, 404, "没有这个派系");
        if (!canEdit(who, before)) return fail(res, 403, NOT_YOURS);
        const removed = db.deleteFaction(id);
        if (removed.records === 0) return fail(res, 404, "没有这个派系");
        // 删了就是删了（12-10）：修改记录里只记谁删了哪个，不再留被删掉的内容
        db.logFaction({ action: "delete", by: who.nickname, byAccount: who.id, factionId: id, name: nameOf(before.record), removed });
        res.json(removed);
    });

    // 请求体读不了（太大、不是 JSON）：回一句看得懂的话，不要 express 默认的那一页
    const bodyError: ErrorRequestHandler = (err: { type?: string; status?: number }, _req, res, next) => {
        if (err.type === "entity.too.large") return fail(res, 413, `太大了：图最多 ${Math.round(limits.artBytes / 1024)} KB，记录最多 64 KB`);
        if (err.type === "entity.parse.failed") return fail(res, 400, "请求的内容不是合法的 JSON");
        next(err);
    };
    api.use(["/factions", "/faction-art"], bodyError);

    app.use(api);
}
