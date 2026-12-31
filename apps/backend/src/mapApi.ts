// 地图工坊（DIY 地图）服务端接口：与 factionApi.ts 同构的账户归属、收录与修改记录机制。
// 挂载在 /api/maps（天然复用现有 Vite 开发代理与 Caddy 生产反向代理，无需改部署配置）。
//
//   GET    /api/maps              名单（每张自制地图最新版 + writable 状态）
//   GET    /api/maps/log          修改记录（新的在前，edit 附带改动摘要）
//   GET    /api/maps/:id          读取单张地图（旧版也可读）
//   POST   /api/maps              保存/更新一份地图记录（支持 replaces 替换旧版）
//   POST   /api/maps/:id/adopt    管理员收录 / 取消收录
//   DELETE /api/maps/:id          删除（连同历史旧版一起删；老对局自带快照不受影响）
import express, { type Application, type ErrorRequestHandler, type Request, type RequestHandler, type Response } from "express";
import {
    MAP_ID_RE, mapRecordChanges, mapRecordId, normalizeMapRecord, validateMapRecord,
    type MapRecord,
} from "@aoi/community";
import { store as defaultStore, type GameStore, type MapLogAction, type MapLogEntry, type SavedMap } from "./rooms/store.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { sessionToken } from "./accounts/accountApi.js";
import { ADMIN_ONLY, LOGIN_REQUIRED, factionWritesOn, isLocalAddress } from "./factionApi.js";

export const MAP_LIMITS = {
    records: 2000,
    perAccount: 30,
};
export type MapLimits = typeof MAP_LIMITS;

export interface MapEntry {
    id: string;
    record: MapRecord;
    author: string;
    owner: string;
    ownerName: string | null;
    adopted: boolean;
    readopt: boolean;
    createdAt: string;
    first?: { author: string; createdAt: string };
    supersededBy?: string;
}

export interface MapList {
    maps: MapEntry[];
    writable: boolean;
}

export type MapLogItem = Omit<MapLogEntry, "record"> & { changes?: string[] };
export interface MapLog {
    entries: MapLogItem[];
}
export type { MapLogAction };

export interface MapApiError {
    error: string;
    problems?: string[];
}

export function mapWritesOn(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.AOI_MAP_WRITES === "1" || factionWritesOn(env);
}

export const MAP_WRITES_OFF_MESSAGE = "地图工坊现在只能试玩与导出：服务器上暂时关掉了保存、收录、删除";
export const MAP_NOT_YOURS = "这是别人的地图：只有作者和管理员能改、能删。可以复制一份去改";

const iso = (sqliteTime: string) => sqliteTime.replace(" ", "T") + "Z";
const logItem = ({ record: _record, ...e }: MapLogEntry, changes?: string[]): MapLogItem => ({
    ...e,
    at: iso(e.at),
    ...(changes !== undefined ? { changes } : {}),
});
const nameOf = (record: unknown): string => {
    const name = (record as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name : "";
};

function entry(m: SavedMap, ownerName: (id: string) => string | null): MapEntry {
    return {
        id: m.id,
        record: m.record as MapRecord,
        author: m.author,
        owner: m.owner,
        ownerName: m.owner === "" ? null : ownerName(m.owner),
        adopted: m.adopted,
        readopt: m.readopt,
        createdAt: iso(m.createdAt),
        ...(m.first !== undefined ? { first: { author: m.first.author, createdAt: iso(m.first.createdAt) } } : {}),
        ...(m.supersededBy !== null ? { supersededBy: m.supersededBy } : {}),
    };
}

function fail(res: Response, status: number, error: string, problems?: string[]) {
    const body: MapApiError = { error, ...(problems !== undefined ? { problems } : {}) };
    res.status(status).json(body);
}

export function mapRoutes(
    app: Application,
    db: GameStore = defaultStore,
    limits: MapLimits = MAP_LIMITS,
    guard: boolean = process.env.NODE_ENV === "production",
    writable: boolean = mapWritesOn(),
    accounts: AccountStore = defaultAccounts,
) {
    const ownerName = (id: string) => accounts.byId(id)?.nickname ?? null;
    const view = (m: SavedMap) => entry(m, ownerName);
    const api = express.Router();

    const siteOnly: RequestHandler = (req, res, next) => {
        if (guard && !isLocalAddress(req.socket.remoteAddress)) return fail(res, 403, "这个接口只能从服务器本机访问");
        next();
    };
    api.use("/api/maps", siteOnly);

    const writeOnly: RequestHandler = (_req, res, next) => (writable ? next() : fail(res, 403, MAP_WRITES_OFF_MESSAGE));
    const loggedIn: RequestHandler = (req, res, next) => {
        const me = accounts.sessionAccount(sessionToken(req));
        if (me === null) return fail(res, 401, LOGIN_REQUIRED);
        res.locals.me = me;
        next();
    };
    const me = (res: Response) => res.locals.me as Account;
    const canEdit = (who: Account, m: SavedMap) => who.admin || (m.owner !== "" && m.owner === who.id);
    const json = express.json({ limit: "64kb" });

    api.get("/api/maps/log", loggedIn, (req, res) => {
        const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 100, 1), 500);
        const before = Math.trunc(Number(req.query.before));
        const entries = db.listMapLog(limit, before > 0 ? before : undefined, true);
        const log: MapLog = { entries: entries.map((e) => logItem(e, e.action === "edit" ? changesOf(e) : undefined)) };
        res.json(log);
    });

    const changesOf = (e: MapLogEntry): string[] | undefined => {
        if (e.previous === undefined || e.record === undefined) return undefined;
        const before = db.getMap(e.previous)?.record ?? db.loggedMapRecord(e.previous);
        if (before === null || before === undefined) return undefined;
        try {
            return mapRecordChanges(before as MapRecord, e.record as MapRecord);
        } catch {
            return undefined;
        }
    };

    api.get("/api/maps", loggedIn, (_req, res) => {
        const list: MapList = { maps: db.listMaps().map(view), writable };
        res.json(list);
    });

    api.get("/api/maps/:id", loggedIn, (req, res) => {
        const saved = db.getMap(String(req.params.id));
        if (saved === null) return fail(res, 404, "没有这张地图");
        res.json(view(saved));
    });

    api.post("/api/maps", writeOnly, loggedIn, json, (req: Request, res) => {
        const who = me(res);
        const body = (req.body ?? {}) as { record?: unknown; replaces?: unknown };
        const check = validateMapRecord(body.record);
        if (!check.ok) return fail(res, 400, "地图记录不合法", check.errors);
        const record = normalizeMapRecord(body.record as MapRecord);
        const id = mapRecordId(record);

        if (body.replaces !== undefined && (typeof body.replaces !== "string" || !MAP_ID_RE.test(body.replaces))) {
            return fail(res, 400, "要换下的那一份地图编号不对");
        }
        const before = db.getMap(id);
        const old = typeof body.replaces === "string" && body.replaces !== id ? db.getMap(body.replaces) : null;
        if (old !== null && !canEdit(who, old)) return fail(res, 403, MAP_NOT_YOURS);
        if (old === null && before !== null && !canEdit(who, before)) {
            return fail(res, 409, `服务器上已经有一份一模一样的地图了（${before.first?.author || before.author || "别人"}做的）`);
        }
        if (before === null && db.countMaps() >= limits.records) {
            return fail(res, 409, `服务器上的地图记录已达上限（${limits.records} 份）`);
        }
        if (old === null && before === null && db.countOwnedMaps(who.id) >= limits.perAccount) {
            return fail(res, 409, `你名下已经有 ${limits.perAccount} 张地图了，先删掉一些不用的`);
        }
        const replaces = old?.id;
        const clash = db.listMaps().find((m) => m.id !== id && m.id !== replaces && nameOf(m.record) === record.name);
        if (clash !== undefined) {
            return fail(res, 409, `服务器上已经有一张叫“${record.name}”的地图了（${clash.first?.author || clash.author || "有人"}做的），换一个名字`);
        }

        const base = old ?? before;
        const owner = base !== null ? base.owner : who.id;
        const autoUnadopt = old !== null && old.adopted && !who.admin;
        const adopted = base !== null && base.adopted && !autoUnadopt;
        const readopt = autoUnadopt || (base !== null && base.readopt && !adopted);

        db.transaction(() => {
            db.saveMap(id, record, who.nickname, replaces, { owner, adopted, readopt });
            const by = { by: who.nickname, byAccount: who.id };
            if (replaces !== undefined) db.logMap({ action: "edit", ...by, mapId: id, name: record.name, previous: replaces, record });
            else if (before === null) db.logMap({ action: "create", ...by, mapId: id, name: record.name, record });
            if (autoUnadopt) db.logMap({ action: "unadopt", ...by, mapId: id, name: record.name });
        });
        res.json(view(db.getMap(id)!));
    });

    api.post("/api/maps/:id/adopt", writeOnly, loggedIn, json, (req: Request, res) => {
        const who = me(res);
        if (!who.admin) return fail(res, 403, ADMIN_ONLY);
        const adopted = (req.body as { adopted?: unknown } | undefined)?.adopted;
        if (typeof adopted !== "boolean") return fail(res, 400, "要写明收录（true）还是取消收录（false）");
        const id = String(req.params.id);
        const before = db.getMap(id);
        if (before === null || !db.setMapAdopted(id, adopted)) return fail(res, 404, "没有这张地图");
        if (before.adopted !== adopted) {
            db.logMap({ action: adopted ? "adopt" : "unadopt", by: who.nickname, byAccount: who.id, mapId: id, name: nameOf(before.record) });
        }
        res.json(view(db.getMap(id)!));
    });

    api.delete("/api/maps/:id", writeOnly, loggedIn, (req, res) => {
        const who = me(res);
        const id = String(req.params.id);
        const before = db.getMap(id);
        if (before === null) return fail(res, 404, "没有这张地图");
        if (!canEdit(who, before)) return fail(res, 403, MAP_NOT_YOURS);
        const removed = db.deleteMap(id);
        if (removed.records === 0) return fail(res, 404, "没有这张地图");
        db.logMap({ action: "delete", by: who.nickname, byAccount: who.id, mapId: id, name: nameOf(before.record), removed });
        res.json(removed);
    });

    const bodyError: ErrorRequestHandler = (err: { type?: string }, _req, res, next) => {
        if (err.type === "entity.too.large") return fail(res, 413, "地图记录过大（最多 64 KB）");
        if (err.type === "entity.parse.failed") return fail(res, 400, "请求的内容不是合法的 JSON");
        next(err);
    };
    api.use("/api/maps", bodyError);

    app.use(api);
}
