// 地图工坊（DIY 地图）前端接口与缓存：对接后端 /api/maps（与 customFactions.ts 同构）。
import { create } from "zustand";
import type { MapRecord } from "@aoi/community";
import type { MapApiError, MapEntry, MapList, MapLog, MapLogItem } from "@aoi/backend/mapApi";
import { sessionToken, useAccount } from "../app/account.ts";

export type { MapEntry, MapLogItem };

export type ApiReply<T> = { ok: true; data: T } | { ok: false; message: string; problems?: string[]; status: number };

async function call<T>(path: string, init: RequestInit = {}): Promise<ApiReply<T>> {
    const token = sessionToken();
    const headers = new Headers(init.headers);
    if (token !== null) headers.set("X-Aoi-Session", token);
    let res: Response;
    try {
        res = await fetch(path, { ...init, headers });
    } catch {
        return { ok: false, message: "连不上游戏服务器", status: 0 };
    }
    const text = await res.text();
    let body: unknown = null;
    try {
        body = text === "" ? null : JSON.parse(text);
    } catch { /* 非 JSON 错误页 */ }
    if (!res.ok) {
        const err = body as Partial<MapApiError> | null;
        const message = typeof err?.error === "string"
            ? err.error
            : res.status === 404
                ? "找不到这个接口（服务器还没更新）"
                : `服务器出错（${res.status}）`;
        return { ok: false, message, problems: Array.isArray(err?.problems) ? err.problems : undefined, status: res.status };
    }
    return { ok: true, data: body as T };
}

export const canEditMap = (entry: Pick<MapEntry, "owner">, account: { id: string; admin: boolean } | null): boolean =>
    account !== null && (account.admin || (entry.owner !== "" && entry.owner === account.id));

interface CustomMapsState {
    entries: MapEntry[];
    loaded: boolean;
    error: string | null;
    writable: boolean;
    needLogin: boolean;
}

export const useCustomMaps = create<CustomMapsState>(() => ({
    entries: [],
    loaded: false,
    error: null,
    writable: false,
    needLogin: false,
}));

let inflight: Promise<MapEntry[]> | null = null;

/** 账户切换/退出登录时清空并重新按需拉取 */
let lastAccount = useAccount.getState().account?.id ?? null;
useAccount.subscribe((s) => {
    const now = s.account?.id ?? null;
    if (now === lastAccount) return;
    lastAccount = now;
    inflight = null;
    useCustomMaps.setState({ entries: [], loaded: false, error: null, writable: false, needLogin: false });
    if (now !== null) void loadCustomMaps();
});

export function loadCustomMaps(): Promise<MapEntry[]> {
    if (inflight !== null) return inflight;
    inflight = (async () => {
        const reply = await call<MapList>("/api/maps");
        if (!reply.ok) {
            if (reply.status === 401) {
                useCustomMaps.setState({ entries: [], loaded: true, error: null, writable: false, needLogin: true });
                return [];
            }
            useCustomMaps.setState((s) => ({ ...s, loaded: true, error: reply.message, needLogin: false }));
            return useCustomMaps.getState().entries;
        }
        const entries = reply.data.maps;
        useCustomMaps.setState({ entries, loaded: true, error: null, writable: reply.data.writable, needLogin: false });
        return entries;
    })().finally(() => {
        inflight = null;
    });
    return inflight;
}

export function loadCustomMapsOnce(): Promise<MapEntry[]> {
    const { loaded, error } = useCustomMaps.getState();
    return loaded && error === null ? Promise.resolve(useCustomMaps.getState().entries) : loadCustomMaps();
}

export async function saveCustomMap(record: MapRecord, replaces?: string): Promise<ApiReply<MapEntry>> {
    const reply = await call<MapEntry>("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ record, ...(replaces !== undefined ? { replaces } : {}) }),
    });
    if (reply.ok) void loadCustomMaps();
    return reply;
}

export async function adoptCustomMap(id: string, adopted: boolean): Promise<ApiReply<MapEntry>> {
    const reply = await call<MapEntry>(`/api/maps/${encodeURIComponent(id)}/adopt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adopted }),
    });
    if (reply.ok) void loadCustomMaps();
    return reply;
}

export async function deleteCustomMap(id: string): Promise<ApiReply<{ records: number }>> {
    const reply = await call<{ records: number }>(`/api/maps/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (reply.ok) void loadCustomMaps();
    return reply;
}

export function fetchMapLog(limit = 200): Promise<ApiReply<MapLog>> {
    return call<MapLog>(`/api/maps/log?limit=${limit}`);
}
