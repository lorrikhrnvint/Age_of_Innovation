// 内置经典地图（loon lake / fjords / TM original 等）在服务器启动时搬进地图工坊：
// 标成已收录、作者“内置”、修改记录记一条“新建”；按 key 各自记一个已搬标记（meta 表），删了以后不会因为重启又冒出来。
import { BUILTIN_MAP_RECORDS, mapRecordId, normalizeMapRecord, validateMapRecord, type MapRecord } from "@aoi/community";
import { BUILTIN_AUTHOR } from "./builtinFactions.js";
import type { GameStore } from "./rooms/store.js";

export const BUILTIN_MAPS_MOVED = "builtin-maps-moved";

export function builtinMapMovedKey(key: string): string {
    return `${BUILTIN_MAPS_MOVED}:${key}`;
}

export interface MoveMapsReport {
    moved: boolean;
    maps: { key: string; id: string; name: string }[];
}

export function moveBuiltinMaps(store: GameStore): MoveMapsReport {
    const pending = BUILTIN_MAP_RECORDS.filter(({ key }) => store.getMeta(builtinMapMovedKey(key)) === null);
    if (pending.length === 0) return { moved: false, maps: [] };

    const existingNames = new Set(
        store.listMaps().map((m) => String((m.record as MapRecord).name ?? "").trim().toLowerCase()),
    );
    const report: MoveMapsReport = { moved: false, maps: [] };
    store.transaction(() => {
        const now = new Date().toISOString();
        for (const { key, record } of pending) {
            const full = normalizeMapRecord(record);
            const nameKey = full.name.toLowerCase();
            if (existingNames.has(nameKey)) {
                store.setMeta(builtinMapMovedKey(key), now);
                continue;
            }
            const check = validateMapRecord(full);
            if (!check.ok) throw new Error(`内置地图 ${full.name} 不合法：${check.errors.join("；")}`);
            const id = mapRecordId(full);
            store.saveMap(id, full, BUILTIN_AUTHOR, undefined, { owner: "", adopted: true, readopt: false });
            store.logMap({ action: "create", by: BUILTIN_AUTHOR, mapId: id, name: full.name, record: full });
            store.setMeta(builtinMapMovedKey(key), now);
            existingNames.add(nameKey);
            report.maps.push({ key, id, name: full.name });
        }
    });
    report.moved = report.maps.length > 0;
    return report;
}

/** 启动时用：搬一次，日志里写一句 */
export function moveBuiltinMapsOnStart(store: GameStore): void {
    try {
        const report = moveBuiltinMaps(store);
        if (!report.moved) return;
        for (const m of report.maps) console.log(`地图工坊：${m.name}（${m.key}）已收录，编号 ${m.id}`);
    } catch (e) {
        console.error(`地图工坊：内置经典地图没搬成，下次启动再搬：${e instanceof Error ? e.message : String(e)}`);
    }
}
