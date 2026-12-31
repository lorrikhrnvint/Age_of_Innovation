// 地图工坊的浏览器草稿与提示状态（按账户隔离，支持试玩后返回接着编辑；与 workshop/draft.ts 同构）。
import { create } from "zustand";
import { emptyMapRecord, normalizeMapRecord, type MapRecord } from "@aoi/community";
import { useAccount } from "../../../app/account.ts";
import { navigate } from "../../../app/router.ts";
import { useLocalGame } from "../../../aoi/localGame.ts";

export interface StoredMapDraft {
    key: string;
    record: MapRecord;
    base: string | null;
    updatedAt: string;
    account?: string | null;
}

export interface MapDraft {
    record: MapRecord;
    base: string | null;
    key: string | null;
}

export interface MapWorkshopNotice {
    text: string;
    problems?: string[];
    bad?: boolean;
    page?: "home";
}

const LIST_KEY = "aoi-map-workshop-drafts";
const CURRENT_KEY = "aoi-map-workshop-current";
const MAX_DRAFTS = 30;

function readJson<T>(key: string): T | null {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? null : (JSON.parse(raw) as T);
    } catch {
        return null;
    }
}

function writeJson(key: string, value: unknown): void {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* 存不下不影响编辑 */ }
}

function loadDrafts(): StoredMapDraft[] {
    const raw = readJson<StoredMapDraft[]>(LIST_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter((d) => d && typeof d.key === "string" && d.record && typeof d.record === "object");
}

function loadCurrent(): MapDraft {
    const raw = readJson<MapDraft>(CURRENT_KEY);
    if (raw && raw.record && typeof raw.record === "object") return raw;
    return { record: emptyMapRecord("base"), base: null, key: null };
}

export function mapDraftsOf(drafts: readonly StoredMapDraft[], accountId: string | null): StoredMapDraft[] {
    return drafts.filter((d) => (d.account ?? null) === accountId);
}

export const useMapWorkshopDraft = create<{ current: MapDraft; drafts: StoredMapDraft[] }>(() => ({
    current: loadCurrent(),
    drafts: loadDrafts(),
}));

export const useMapWorkshopNotice = create<{ notice: MapWorkshopNotice | null }>(() => ({ notice: null }));

export function setMapWorkshopNotice(notice: MapWorkshopNotice | null): void {
    useMapWorkshopNotice.setState({ notice });
}

export function setMapWorkshopDraft(draft: MapDraft): void {
    useMapWorkshopDraft.setState({ current: draft });
    writeJson(CURRENT_KEY, draft);
}

export function saveMapDraftToList(record: MapRecord, base: string | null, key: string | null): string {
    const account = useAccount.getState().account?.id ?? null;
    const norm = normalizeMapRecord(record);
    const nextKey = key ?? `md-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const list = useMapWorkshopDraft.getState().drafts.filter((d) => d.key !== nextKey);
    const next: StoredMapDraft[] = [{ key: nextKey, record: norm, base, updatedAt: now, account }, ...list].slice(0, MAX_DRAFTS);
    const current: MapDraft = { record: norm, base, key: nextKey };
    useMapWorkshopDraft.setState({ current, drafts: next });
    writeJson(LIST_KEY, next);
    writeJson(CURRENT_KEY, current);
    return nextKey;
}

export function openMapDraft(key: string): void {
    const hit = useMapWorkshopDraft.getState().drafts.find((d) => d.key === key);
    if (!hit) return;
    setMapWorkshopDraft({ record: hit.record, base: hit.base, key: hit.key });
}

export function deleteMapDrafts(keys: readonly string[]): void {
    if (keys.length === 0) return;
    const set = new Set(keys);
    const next = useMapWorkshopDraft.getState().drafts.filter((d) => !set.has(d.key));
    const cur = useMapWorkshopDraft.getState().current;
    const nextCur = cur.key !== null && set.has(cur.key) ? { ...cur, key: null } : cur;
    useMapWorkshopDraft.setState({ current: nextCur, drafts: next });
    writeJson(LIST_KEY, next);
    writeJson(CURRENT_KEY, nextCur);
}

export function backToMapWorkshop(): void {
    const start = useLocalGame.getState().start;
    if (start?.kind === "new" && start.mapWorkshop !== undefined && start.options.customMap !== undefined) {
        const cm = start.options.customMap;
        const size = (cm.rows[0]?.length ?? 13) <= 10 ? "small" : "base";
        const variant = start.options.ships === true ? "ships" : "base";
        setMapWorkshopDraft({
            record: {
                version: 1,
                name: cm.name,
                size,
                variant,
                rows: [...cm.rows],
                canals: variant === "ships" ? (cm.canals ?? []).map(([a, b]) => [a, b]) : [],
            },
            base: start.mapWorkshop.base,
            key: null,
        });
    }
    navigate({ name: "workshop", section: "maps", edit: true });
}
