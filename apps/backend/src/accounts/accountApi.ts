// 账户的接口（M8-1）。都在 /api/account/ 下面：
//
//   GET    /api/account/name-check?name=   一个昵称能不能用，名下有几局老对局（注册框里边打字边查）
//   POST   /api/account/register           注册：邮箱、昵称、密码
//   POST   /api/account/login              登录：邮箱、密码
//   POST   /api/account/logout             退出（这个令牌作废）
//   GET    /api/account/me                 我是谁
//   PATCH  /api/account/me                 改昵称
//   POST   /api/account/password           改密码（别的设备上的登录都作废）
//   POST   /api/account/dev-login          开发时才有：一点就登录"测试账户 1～5"
//   GET    /api/account/register-info      注册要不要填邀请码
//
// 登录以后，网页每个请求在请求头 X-Aoi-Session 里带上会话令牌。
// （没用 Authorization：当初网站密码占着它，见计划书 3.5 节）
//
// 谁能用：谁都能打开网站（M8-3 第 2 步去掉了网站密码），注册要填邀请码（管理员在 Mac 上跑 set-invite-code.sh 设，
// 存的是算过的哈希）。部署以后只认本机来的请求（Caddy 转过来的）。
import express, { type Application, type Request, type RequestHandler, type Response } from "express";
import { isLocalAddress } from "../factionApi.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accountStore.js";
import { emailProblem, nicknameProblem, normalizeEmail, passwordProblem } from "./names.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./passwords.js";
import { LIMITS, RateLimiter } from "./rateLimit.js";
import { PrefsPatchSchema } from "./prefs.js";

/** 请求头：会话令牌 */
export const SESSION_HEADER = "x-aoi-session";

/** 网页拿到的"我是谁"：不含密码、注册时间这些 */
export interface AccountView {
    id: string;
    email: string;
    nickname: string;
    admin: boolean;
    mustChangePassword: boolean;
}

/** 注册、登录成功时回的内容 */
export interface LoginResult {
    token: string;
    account: AccountView;
}

export interface NameCheck {
    /** 能不能用 */
    ok: boolean;
    /** 不能用时为什么 */
    reason?: string;
    /** 这个名字下有几局老对局 */
    oldGames: number;
}

export const view = (a: Account): AccountView => ({ id: a.id, email: a.email, nickname: a.nickname, admin: a.admin, mustChangePassword: a.mustChangePassword });

export const NAME_TAKEN = "这个名字已经有人注册了";
export const INVITE_WRONG = "邀请码不对";
export const INVITE_NOT_SET = "还没开放注册（管理员还没设邀请码）";

/** 注册要不要填邀请码 */
export interface RegisterInfo {
    inviteRequired: boolean;
}
export const MUST_CHANGE_PASSWORD = "先改密码：管理员给你重置过密码";

export interface AccountApiOptions {
    accounts?: AccountStore;
    /** 部署以后守"本机来的"这一道（同 factionApi.ts） */
    guard?: boolean;
    /** 开发时的"测试账户 1～5" */
    devAccounts?: boolean;
    /** 账户总数上限 */
    maxUsers?: number;
    /** 没设邀请码时能不能注册：开发、测试时能（不用设），部署以后不能 */
    openWithoutInvite?: boolean;
    limiter?: RateLimiter;
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** 请求是谁的令牌（没带是空字符串） */
export function sessionToken(req: Request): string {
    const v = req.headers[SESSION_HEADER];
    return typeof v === "string" ? v : "";
}

/**
 * 部署以后守的那一道（和派系工坊一样）：只认本机来的请求（Caddy 转过来的）。万一 2567 端口被直接暴露到外面也不认。
 * guard 是 false（开发、测试）时不守
 */
export function siteGuard(guard: boolean): RequestHandler {
    return (req, res, next) => {
        if (guard && !isLocalAddress(req.socket.remoteAddress)) return fail(res, 403, "这个接口只能从服务器本机访问");
        next();
    };
}

/** 要登录的接口：找出是谁，放在 res.locals.account；没登录回 401 */
export function requireAccount(accounts: AccountStore): RequestHandler {
    return (req, res, next) => {
        const account = accounts.sessionAccount(sessionToken(req));
        if (account === null) return fail(res, 401, "没有登录，或者登录已经过期了");
        res.locals.account = account;
        next();
    };
}

export function accountRoutes(app: Application, opts: AccountApiOptions = {}) {
    const accounts = opts.accounts ?? defaultAccounts;
    const production = process.env.NODE_ENV === "production";
    const guard = opts.guard ?? production;
    const devAccounts = opts.devAccounts ?? !production;
    const maxUsers = opts.maxUsers ?? (Number(process.env.AOI_MAX_USERS) || 500);
    const limiter = opts.limiter ?? new RateLimiter();
    const openWithoutInvite = opts.openWithoutInvite ?? !production;

    /** 请求是从哪个 IP 来的：部署以后都是 Caddy 转过来的，真正的 IP 在 Caddy 加的 X-Forwarded-For 里 */
    const ipOf = (req: Request): string => {
        const direct = req.socket.remoteAddress ?? "";
        const forwarded = req.headers["x-forwarded-for"];
        if (guard && isLocalAddress(direct) && typeof forwarded === "string" && forwarded !== "") return forwarded.split(",")[0].trim();
        return direct;
    };

    /** 超过限制了吗：超过了回 429，返回 true */
    const limited = (res: Response, key: string, limit: { max: number; windowMs: number }, message: string): boolean => {
        if (limiter.count(key, limit.windowMs) < limit.max) return false;
        const minutes = Math.max(1, Math.ceil(limiter.retryAfter(key, limit.windowMs) / 60000));
        fail(res, 429, `${message}，${minutes} 分钟以后再试`);
        return true;
    };

    const api = express.Router();
    api.use("/api/account", siteGuard(guard));
    api.use("/api/account", express.json({ limit: "8kb" }));

    const loggedIn = requireAccount(accounts);

    api.get("/api/account/name-check", (req, res) => {
        const ip = ipOf(req);
        if (limited(res, `name:${ip}`, LIMITS.nameCheckPerIp, "查得太多了")) return;
        limiter.hit(`name:${ip}`, LIMITS.nameCheckPerIp.windowMs);
        const name = str(req.query.name).trim();
        const me = accounts.sessionAccount(sessionToken(req));
        const problem = nicknameProblem(name);
        const reason = problem ?? (accounts.nameTaken(name, me?.id) ? NAME_TAKEN : null);
        const body: NameCheck = { ok: reason === null, ...(reason !== null ? { reason } : {}), oldGames: problem === null ? accounts.oldGames(name) : 0 };
        res.json(body);
    });

    api.get("/api/account/register-info", (_req, res) => {
        const body: RegisterInfo = { inviteRequired: accounts.inviteHash() !== null || !openWithoutInvite };
        res.json(body);
    });

    api.post("/api/account/register", async (req, res) => {
        const ip = ipOf(req);
        if (limited(res, `register:${ip}`, LIMITS.registerPerIp, "这个网络今天注册的账户太多了")) return;
        if (limited(res, `invite:${ip}`, LIMITS.inviteFailures, "邀请码输错太多次了")) return;
        // 邀请码（M8-3 第 2 步）：设了就要对；没设时部署以后不让注册，开发、测试时随便
        const invite = accounts.inviteHash();
        if (invite === null && !openWithoutInvite) return fail(res, 403, INVITE_NOT_SET);
        if (invite !== null && !(await verifyPassword(str(req.body?.invite), invite))) {
            limiter.hit(`invite:${ip}`, LIMITS.inviteFailures.windowMs);
            return fail(res, 403, INVITE_WRONG);
        }
        const email = normalizeEmail(str(req.body?.email));
        const nickname = str(req.body?.nickname).trim();
        const password = str(req.body?.password);
        const problem = emailProblem(email) ?? nicknameProblem(nickname) ?? passwordProblem(password);
        if (problem !== null) return fail(res, 400, problem);
        if (accounts.count() >= maxUsers) return fail(res, 403, "账户数到上限了，找管理员");
        if (accounts.emailTaken(email)) return fail(res, 409, "这个邮箱注册过了。忘了密码找管理员重置");
        if (accounts.nameTaken(nickname)) return fail(res, 409, NAME_TAKEN);
        const hash = await hashPassword(password);
        // 算哈希的时候别人可能抢先注册了同一个邮箱或名字：再查一次
        if (accounts.emailTaken(email)) return fail(res, 409, "这个邮箱注册过了。忘了密码找管理员重置");
        if (accounts.nameTaken(nickname)) return fail(res, 409, NAME_TAKEN);
        const account = accounts.create(email, nickname, hash);
        limiter.hit(`register:${ip}`, LIMITS.registerPerIp.windowMs);
        console.log(`新账户 ${account.id}（${account.nickname}）`);
        accounts.claimFactions(account);   // 派系工坊里作者名和注册的昵称一样、还没有主人的派系，归到这个账户下（M8-2）
        accounts.claimSeats(account);      // 老对局里名字和注册的昵称一样、还没归人的座位，归到这个账户下（M8-3）
        const result: LoginResult = { token: accounts.startSession(account.id), account: view(account) };
        res.json(result);
    });

    api.post("/api/account/login", async (req, res) => {
        const ip = ipOf(req);
        const email = normalizeEmail(str(req.body?.email));
        const password = str(req.body?.password);
        if (limited(res, `login:${ip}`, LIMITS.loginPerIp, "试登录的次数太多了")) return;
        if (limited(res, `fail:${email}`, LIMITS.loginFailures, "这个邮箱输错密码太多次了")) return;
        limiter.hit(`login:${ip}`, LIMITS.loginPerIp.windowMs);
        const found = email === "" ? null : accounts.withPassword(email);
        const ok = found === null ? (await burnPasswordCheck(password), false) : await verifyPassword(password, found.passwordHash);
        if (!ok || found === null) {
            limiter.hit(`fail:${email}`, LIMITS.loginFailures.windowMs);
            return fail(res, 401, "邮箱或密码不对");
        }
        if (found.account.disabled) return fail(res, 403, "这个账户停用了，找管理员");
        limiter.clear(`fail:${email}`);
        const result: LoginResult = { token: accounts.startSession(found.account.id), account: view(found.account) };
        res.json(result);
    });

    api.post("/api/account/logout", (req, res) => {
        const token = sessionToken(req);
        if (token !== "") accounts.endSession(token);
        res.json({ ok: true });
    });

    api.get("/api/account/me", loggedIn, (_req, res) => {
        res.json(view(res.locals.account as Account));
    });

    api.patch("/api/account/me", loggedIn, (req, res) => {
        const me = res.locals.account as Account;
        if (me.mustChangePassword) return fail(res, 403, MUST_CHANGE_PASSWORD);
        const nickname = str(req.body?.nickname).trim();
        const problem = nicknameProblem(nickname);
        if (problem !== null) return fail(res, 400, problem);
        if (accounts.nameTaken(nickname, me.id)) return fail(res, 409, NAME_TAKEN);
        accounts.setNickname(me.id, nickname);
        res.json(view(accounts.byId(me.id)!));
    });

    // 偏好（prefs.ts）：现在只有"自动吸能"。改了以后，正在打的房间下次有人能吸能时就按新的来；
    // 网页改完还会给房间发一条 recheckAuto，正等着我回应的吸能马上按新设置处理
    api.get("/api/account/prefs", loggedIn, (_req, res) => {
        res.json(accounts.prefsOf((res.locals.account as Account).id));
    });

    api.put("/api/account/prefs", loggedIn, (req, res) => {
        const parsed = PrefsPatchSchema.safeParse(req.body);
        if (!parsed.success) return fail(res, 400, "偏好的格式不对");
        res.json(accounts.updatePrefs((res.locals.account as Account).id, parsed.data));
    });

    api.post("/api/account/password", loggedIn, async (req, res) => {
        const me = res.locals.account as Account;
        const key = `pw:${me.id}`;
        if (limited(res, key, LIMITS.passwordFailures, "旧密码输错太多次了")) return;
        const current = str(req.body?.current);
        const next = str(req.body?.next);
        const problem = passwordProblem(next);
        if (problem !== null) return fail(res, 400, problem);
        if (!(await verifyPassword(current, accounts.passwordHashOf(me.id) ?? ""))) {
            limiter.hit(key, LIMITS.passwordFailures.windowMs);
            return fail(res, 401, "旧密码不对");
        }
        if (current === next) return fail(res, 400, "新密码和旧密码一样");
        accounts.setPassword(me.id, await hashPassword(next), false);
        accounts.endSessionsOf(me.id, sessionToken(req));   // 别的设备都退出，这一个留着
        limiter.clear(key);
        res.json(view(accounts.byId(me.id)!));
    });

    // 开发时的"测试账户 1～5"：一点就登录，自己测"开几个标签页各坐一个座位"用。部署以后没有这个接口
    if (devAccounts) {
        api.post("/api/account/dev-login", async (req, res) => {
            const n = Number(req.body?.n);
            if (!Number.isInteger(n) || n < 1 || n > 5) return fail(res, 400, "只有测试账户 1～5");
            const email = `test${n}@test.local`;
            const account = accounts.byEmail(email) ?? accounts.create(email, `测试账户${n}`, await hashPassword(`test-account-${n}`));
            const result: LoginResult = { token: accounts.startSession(account.id), account: view(account) };
            res.json(result);
        });
    }

    app.use(api);
}
