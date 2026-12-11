// 管理账户的页面（M8-5，前端 #/admin/users）用的接口。只有管理员能用：
//
//   GET  /api/admin/users                  所有账户：邮箱、昵称、注册时间、最近一次来、坐过几局、名下几个派系、登录着几处、停用了没有
//   POST /api/admin/users/:id/reset        重置密码：回一个临时密码（只这一次）。他的旧密码马上不能用，登着的设备都退出；
//                                          用临时密码登录以后必须先改密码
//   POST /api/admin/users/:id/disabled     停用、恢复：{ disabled }。停用以后登不了，登着的马上退出。他的派系、对局都留着
//   POST /api/admin/users/:id/admin        设成管理员、取消：{ admin }
//
// 自己不能停用自己、不能取消自己的管理员（免得一下子没有管理员了）。
// 和 Mac 上的 tools/deploy/account.sh 做的是同一套事，两边都能用。
import express, { type Application, type Response } from "express";
import { accounts as defaultAccounts, type Account, type AccountStats, type AccountStore } from "./accountStore.js";
import { requireAccount, siteGuard } from "./accountApi.js";
import { hashPassword, temporaryPassword } from "./passwords.js";

/** 管理账户的页面上一行。时间都是 ISO（"2026-12-11T01:30:00Z"） */
export type AdminUser = AccountStats;

export interface AdminUserList {
    users: AdminUser[];
}

/** 重置密码的结果 */
export interface AdminResetResult {
    user: AdminUser;
    /** 临时密码：只在这里出现一次，库里存的是哈希 */
    password: string;
}

export const NOT_SELF = "不能对自己这样做（免得一下子没有管理员、自己也登不进来）";

/** 库里的时间（UTC，"2026-12-11 01:30:00"）换成 ISO */
const iso = (t: string) => t.replace(" ", "T") + "Z";

function view(a: AccountStats): AdminUser {
    return { ...a, createdAt: iso(a.createdAt), lastSeenAt: a.lastSeenAt === null ? null : iso(a.lastSeenAt) };
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

/** guard：部署以后守"本机来的"那一道（accountApi.ts 的 siteGuard） */
export function adminUsersRoutes(app: Application, accounts: AccountStore = defaultAccounts, guard: boolean = process.env.NODE_ENV === "production") {
    const api = express.Router();
    api.use("/api/admin/users", siteGuard(guard), requireAccount(accounts), (_req, res, next) => {
        if (!(res.locals.account as Account).admin) return fail(res, 403, "只有管理员能看");
        next();
    });
    api.use("/api/admin/users", express.json({ limit: "4kb" }));

    const me = (res: Response) => res.locals.account as Account;
    /** 照编号找到这一行；找不到回 404 */
    const row = (id: string) => accounts.adminList().find((u) => u.id === id) ?? null;

    api.get("/api/admin/users", (_req, res) => {
        const body: AdminUserList = { users: accounts.adminList().map(view) };
        res.json(body);
    });

    api.post("/api/admin/users/:id/reset", async (req, res) => {
        const target = accounts.byId(String(req.params.id));
        if (target === null) return fail(res, 404, "没有这个账户");
        const password = temporaryPassword();
        accounts.setPassword(target.id, await hashPassword(password), true);
        accounts.endSessionsOf(target.id);
        const body: AdminResetResult = { user: view(row(target.id)!), password };
        res.json(body);
    });

    api.post("/api/admin/users/:id/disabled", (req, res) => {
        const target = accounts.byId(String(req.params.id));
        if (target === null) return fail(res, 404, "没有这个账户");
        if (typeof req.body?.disabled !== "boolean") return fail(res, 400, "要写明 disabled 是 true 还是 false");
        if (target.id === me(res).id && req.body.disabled) return fail(res, 400, NOT_SELF);
        accounts.setDisabled(target.id, req.body.disabled);
        res.json(view(row(target.id)!));
    });

    api.post("/api/admin/users/:id/admin", (req, res) => {
        const target = accounts.byId(String(req.params.id));
        if (target === null) return fail(res, 404, "没有这个账户");
        if (typeof req.body?.admin !== "boolean") return fail(res, 400, "要写明 admin 是 true 还是 false");
        if (target.id === me(res).id && !req.body.admin) return fail(res, 400, NOT_SELF);
        accounts.setAdmin(target.id, req.body.admin);
        res.json(view(row(target.id)!));
    });

    app.use(api);
}
