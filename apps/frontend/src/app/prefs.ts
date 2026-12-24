// 账户的偏好（服务器 accounts/prefs.ts，GET / PUT /api/account/prefs）。现在只有"自动吸能"。
// 存在账户上：换设备、换浏览器都一样；房间按它替你回应吸能，你不在线时也照样
import { create } from "zustand";
import type { AccountPrefs, AutoLeech } from "@aoi/backend/accounts/prefs";
import { api } from "./account.ts";

export type { AutoLeech } from "@aoi/backend/accounts/prefs";

/** upTo 写这个表示"自动完全不吸"（和服务器的 NEVER 一样） */
export const LEECH_NONE = 1;

/** upTo 写这个表示"都吸"（和服务器的 ALWAYS 一样） */
export const LEECH_ALWAYS = 99;

interface PrefsState {
    /** 哪个账户的；没读过是 null */
    accountId: string | null;
    prefs: AccountPrefs | null;
    /** 正在存 */
    saving: boolean;
    /** 最近一次读、存出的错；没有是 null */
    error: string | null;
}

export const usePrefs = create<PrefsState>(() => ({ accountId: null, prefs: null, saving: false, error: null }));

/** 读这个账户的偏好。已经读过同一个账户的就不再读 */
export async function loadPrefs(accountId: string) {
    if (usePrefs.getState().accountId === accountId && usePrefs.getState().prefs !== null) return;
    usePrefs.setState({ accountId, prefs: null, error: null });
    try {
        const prefs = await api<AccountPrefs>("GET", "/api/account/prefs");
        if (usePrefs.getState().accountId === accountId) usePrefs.setState({ prefs });
    } catch (e) {
        usePrefs.setState({ error: e instanceof Error ? e.message : String(e) });
    }
}

/**
 * 改自动吸能：先在页面上改好（不用等），再存到服务器；存不了就退回去、写出原因。
 * 存好以后调 onSaved（对局页拿它通知房间"按新设置再看一遍"）
 */
export async function saveAutoLeech(autoLeech: AutoLeech, onSaved?: () => void) {
    const before = usePrefs.getState().prefs;
    usePrefs.setState({ prefs: { ...(before ?? {}), autoLeech }, saving: true, error: null });
    try {
        const prefs = await api<AccountPrefs>("PUT", "/api/account/prefs", { autoLeech });
        usePrefs.setState({ prefs, saving: false });
        onSaved?.();
    } catch (e) {
        usePrefs.setState({ prefs: before, saving: false, error: `没存上：${e instanceof Error ? e.message : String(e)}` });
    }
}

/** 按钮上的一句："关"、"全不吸"、"≤3 点"、"都吸" */
export function autoLeechLabel(s: AutoLeech | undefined): string {
    if (s === undefined || s.upTo <= 0) return "关";
    if (s.upTo === LEECH_NONE) return "全不吸";
    return s.upTo >= LEECH_ALWAYS ? "都吸" : `≤${s.upTo} 点`;
}
