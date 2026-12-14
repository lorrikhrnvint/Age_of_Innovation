// 账户（M8-1）：登录状态、会话令牌存哪、带着令牌发请求。服务器那头见 apps/backend/src/accounts/accountApi.ts。
//
// 令牌存在浏览器里：
//  - 默认存在 localStorage，关了浏览器再打开还登着（服务器那边 90 天不来才过期）；
//  - 登录时勾了"只在这个标签页登录"，就存在 sessionStorage：关掉这个标签页就退出，别的标签页不受影响。
//    在别人电脑上登录用它；自己测试时一个浏览器开几个标签页、各登各的账户也用它。
// 打开网页时先看 sessionStorage，再看 localStorage。
import { create } from "zustand";
import type { AccountView, LoginResult, NameCheck, RegisterInfo } from "@aoi/backend/accounts/accountApi";

export type { AccountView, NameCheck };

const TOKEN_KEY = "aoi-session";
/** 和服务器 accountApi.ts 的 SESSION_HEADER 一样 */
const SESSION_HEADER = "X-Aoi-Session";

export const NICKNAME_MAX = 12;
export const PASSWORD_MIN = 8;

function read(storage: Storage): string {
    try {
        return storage.getItem(TOKEN_KEY) ?? "";
    } catch {
        return "";
    }
}

function write(storage: Storage, value: string) {
    try {
        if (value === "") storage.removeItem(TOKEN_KEY);
        else storage.setItem(TOKEN_KEY, value);
    } catch {
        // 浏览器不让存：这次登着，刷新以后要重新登录
    }
}

/** 登录框是哪一页 */
export type AccountDialogMode = "login" | "register";

interface AccountState {
    /** 登着的账户；没登录是 null */
    account: AccountView | null;
    /** 打开网页时正在问服务器"我是谁" */
    checking: boolean;
    /** 登录框开着吗、开在哪一页 */
    dialog: AccountDialogMode | null;
    /** 登录框上的一句提示（比如"登录过期了"） */
    dialogNote: string | null;
    /** 登录以后要接着做的事 */
    then: ((account: AccountView) => void) | null;
}

let token = read(sessionStorage) || read(localStorage);

export const useAccount = create<AccountState>(() => ({ account: null, checking: token !== "", dialog: null, dialogNote: null, then: null }));

/** 现在的会话令牌（进房间时带上）；没登录是空字符串 */
export function sessionToken(): string {
    return token;
}

/** 接口出错时抛的：message 是服务器给的那句中文 */
export class ApiError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
    }
}

/** 带着令牌发请求。服务器回的不是 2xx：抛 ApiError；回 401 说明令牌没用了，顺手退出 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
        res = await fetch(path, {
            method,
            headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { [SESSION_HEADER]: token } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
    } catch {
        throw new ApiError("连不上服务器，过一会儿再试", 0);
    }
    const data = await res.json().catch(() => null) as (T & { error?: string }) | null;
    if (!res.ok) {
        if (res.status === 401 && token !== "" && path.endsWith("/me")) forgetLogin();
        throw new ApiError(data?.error ?? `服务器出错了（${res.status}）`, res.status);
    }
    return data as T;
}

function loggedIn(result: LoginResult, tabOnly: boolean) {
    token = result.token;
    write(tabOnly ? sessionStorage : localStorage, token);
    write(tabOnly ? localStorage : sessionStorage, "");
    const { then } = useAccount.getState();
    useAccount.setState({ account: result.account, checking: false, dialog: null, dialogNote: null, then: null });
    then?.(result.account);
}

/** 本地忘掉登录（服务器那边已经作废了，或者不用管） */
function forgetLogin() {
    token = "";
    write(sessionStorage, "");
    write(localStorage, "");
    useAccount.setState({ account: null, checking: false });
}

/** 打开网页时：存着令牌就问服务器"我是谁" */
export async function loadAccount() {
    if (token === "") return;
    try {
        const account = await api<AccountView>("GET", "/api/account/me");
        useAccount.setState({ account, checking: false });
    } catch (e) {
        // 连不上服务器：先当没登录，令牌留着，下次打开再问
        useAccount.setState({ checking: false });
        if (e instanceof ApiError && e.status === 401) forgetLogin();
    }
}

export async function login(email: string, password: string, tabOnly: boolean) {
    loggedIn(await api<LoginResult>("POST", "/api/account/login", { email, password }), tabOnly);
}

/** invite：邀请码（服务器设了才要填，见 registerInfo） */
export async function register(email: string, nickname: string, password: string, invite: string, tabOnly: boolean) {
    loggedIn(await api<LoginResult>("POST", "/api/account/register", { email, nickname, password, invite }), tabOnly);
}

/** 注册要不要填邀请码 */
export function registerInfo(): Promise<RegisterInfo> {
    return api<RegisterInfo>("GET", "/api/account/register-info");
}

/** 开发时的"测试账户 1～5"：一点就登录，只在这个标签页 */
export async function devLogin(n: number) {
    loggedIn(await api<LoginResult>("POST", "/api/account/dev-login", { n }), true);
}

export async function logout() {
    try {
        await api("POST", "/api/account/logout");
    } catch {
        // 服务器没回也照样退出：本地忘掉令牌
    }
    forgetLogin();
}

export async function changeNickname(nickname: string) {
    useAccount.setState({ account: await api<AccountView>("PATCH", "/api/account/me", { nickname }) });
}

export async function changePassword(current: string, next: string) {
    useAccount.setState({ account: await api<AccountView>("POST", "/api/account/password", { current, next }) });
}

export function checkName(name: string): Promise<NameCheck> {
    return api<NameCheck>("GET", `/api/account/name-check?name=${encodeURIComponent(name)}`);
}

/** 打开登录框。note：框上写一句为什么要登录 */
export function openAccountDialog(mode: AccountDialogMode = "login", note: string | null = null) {
    useAccount.setState({ dialog: mode, dialogNote: note, then: null });
}

export function closeAccountDialog() {
    useAccount.setState({ dialog: null, dialogNote: null, then: null });
}

/** 要登录的事：登着直接做，没登录先弹登录框，登好了接着做 */
export function requireLogin(action: (account: AccountView) => void, note: string | null = null) {
    const { account, checking } = useAccount.getState();
    if (account !== null) return action(account);
    // 页面刚打开、还在问服务器"我是谁"：等问完再说。不然登录着的人点开一个房间的链接，也会先看到登录框
    if (checking) {
        const stop = useAccount.subscribe((s) => {
            if (s.checking) return;
            stop();
            requireLogin(action, note);
        });
        return;
    }
    useAccount.setState({ dialog: "login", dialogNote: note, then: action });
}

/** 进房间时服务器说登录过期了：本地退出，弹登录框说一声 */
export function loginExpired() {
    forgetLogin();
    openAccountDialog("login", "登录过期了，重新登录一下");
}
