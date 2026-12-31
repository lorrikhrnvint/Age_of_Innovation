// 内置民间派系（野牛族、熔岩族、改造家）搬到派系工坊（M7-3 起）。
// 早期还没有对应能力积木时，它们写成了代码（packages/community 的 c-bison、c-lava、c-reformer）。
// 对应能力进了能力清单以后，服务器启动时把还没搬过的记录（packages/community 的 BUILTIN_RECORDS）存进存档：
// 标成收录，作者"内置"，修改记录里记一条"新建"；派系板图从网页的贴图文件夹里读，一起存进存档。
// 以后和别的自制派系一样在工坊里改、存、删。
// 存档里按派系各记一个"已经搬过"的标记（meta 表），以后不再搬：删了也不会因为重启又冒出来；
// 同时兼容 M7-3 只记过总标记 builtin-factions-moved 的老存档——看到总标记就知道 c-bison、c-lava 以前搬过了，只补搬后来新加的（如 c-reformer）。
// 写成代码的 c-bison、c-lava、c-reformer 还登记着（community.ts），带它们的老对局照常读、照常重放
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BUILTIN_RECORDS, artKind, catalogItem, normalizeRecord, recordId, validateRecord, type FactionRecord } from "@aoi/community";
import { FACTION_LIMITS } from "./factionApi.js";
import type { GameStore } from "./rooms/store.js";

/** 存档里"已经搬过"的总标记（M7-3 起保留；单个派系的标记在后面加 :编号） */
export const BUILTIN_MOVED = "builtin-factions-moved";
/** 搬过来的派系的作者名 */
export const BUILTIN_AUTHOR = "内置";
/** M7-3 第一次搬家时只有这两个，老存档里只有总标记 BUILTIN_MOVED 没有分项标记时，算这两个已经搬过 */
const LEGACY_MOVED: ReadonlySet<string> = new Set(["c-bison", "c-lava"]);

/** 某一个内置派系在 meta 表里的"已经搬过"标记 */
export function builtinMovedKey(from: string): string {
    return `${BUILTIN_MOVED}:${from}`;
}

/**
 * 网页贴图文件夹里民间派系的板图放在哪（文件名就是编号：c-bison.webp）。按顺序找，第一个有的就用：
 *  - 部署以后：/srv/aoi/current/web/game-assets/factionCommunity（游戏服务器在 /srv/aoi/current/apps/backend 里跑）
 *  - 本地开发：apps/frontend/public/game-assets/factionCommunity（贴图要先生成，前端说明 08）
 */
export const ART_DIRS: readonly string[] = [
    fileURLToPath(new URL("../../../web/game-assets/factionCommunity/", import.meta.url)),
    fileURLToPath(new URL("../../frontend/public/game-assets/factionCommunity/", import.meta.url)),
];

/** 搬了什么（给日志、测试看） */
export interface MoveReport {
    /** 这次搬了没有（以前搬过就是 false） */
    moved: boolean;
    factions: { from: string; id: string; name: string; art: string | null }[];
    /** 找不到图、图不对的说明 */
    notes: string[];
}

/** 读一个派系的板图：几个文件夹、几种格式挨个找。找不到、格式不对、太大，返回 null 和一句说明 */
function readArt(from: string, dirs: readonly string[]): { file: string; data: Uint8Array } | string {
    for (const dir of dirs) {
        for (const ext of ["webp", "png", "jpg"]) {
            const path = `${dir.replace(/\/?$/, "/")}${from}.${ext}`;
            if (!existsSync(path)) continue;
            const data = new Uint8Array(readFileSync(path));
            const kind = artKind(data);
            if (kind === null) return `${path} 不是 webp、png、jpg`;
            if (data.length > FACTION_LIMITS.artBytes) return `${path} 太大了（${data.length} 字节）`;
            return { file: `${createHash("sha256").update(data).digest("hex")}.${kind}`, data };
        }
    }
    return `在 ${dirs.join("、")} 里都没找到 ${from} 的板图`;
}

/**
 * 服务器启动时调一次：把 BUILTIN_RECORDS 里还没搬过的内置派系存进去；全都搬过了什么都不做。
 * 找不到图照样搬，先不带图（网页上显示写名字的占位图），以后在工坊里传图就行。
 * 一次搬完才记"搬过了"：中途出错整个撤回，下次启动再搬
 */
export function moveBuiltinFactions(store: GameStore, dirs: readonly string[] = ART_DIRS): MoveReport {
    const hasLegacyFlag = store.getMeta(BUILTIN_MOVED) !== null;
    const pending = BUILTIN_RECORDS.filter(({ from }) => {
        if (store.getMeta(builtinMovedKey(from)) !== null) return false;
        return !(hasLegacyFlag && LEGACY_MOVED.has(from));
    });
    // 已搬过的内置派系若仍在使用已拆分的旧复合积木（legacy: true）且未被玩家认领/修改，启动时无损替换成原子化新版（旧编号保留供历史回放）
    const active = store.listFactions();
    const upgrades = BUILTIN_RECORDS.flatMap((entry) => {
        if (pending.some((p) => p.from === entry.from)) return [];
        const existing = active.find((f) => {
            if (f.owner !== "" || f.author !== BUILTIN_AUTHOR) return false;
            const rec = f.record as FactionRecord;
            return rec.name === entry.record.name && rec.abilities.some((a) => catalogItem(a.item)?.legacy === true);
        });
        return existing === undefined ? [] : [{ entry, existing }];
    });
    if (pending.length === 0 && upgrades.length === 0) return { moved: false, factions: [], notes: [] };
    const report: MoveReport = { moved: true, factions: [], notes: [] };
    store.transaction(() => {
        const now = new Date().toISOString();
        if (hasLegacyFlag) {
            for (const old of LEGACY_MOVED) {
                if (store.getMeta(builtinMovedKey(old)) === null) store.setMeta(builtinMovedKey(old), now);
            }
        }
        for (const { from, record, avatar } of pending) {
            const art = readArt(from, dirs);
            if (typeof art === "string") report.notes.push(art);
            else store.saveArt(art.file, art.data);
            const full: FactionRecord = normalizeRecord({ ...record, art: typeof art === "string" ? null : { board: art.file, avatar } });
            const errors = validateRecord(full);
            if (errors.length > 0) throw new Error(`${record.name}的记录不合法：${errors.join("；")}`);
            const id = recordId(full);
            store.saveFaction(id, full, BUILTIN_AUTHOR);
            store.setFactionAdopted(id, true);
            store.logFaction({ action: "create", by: BUILTIN_AUTHOR, factionId: id, name: full.name, record: full });
            store.setMeta(builtinMovedKey(from), now);
            report.factions.push({ from, id, name: full.name, art: typeof art === "string" ? null : art.file });
        }
        for (const { entry: { from, record }, existing } of upgrades) {
            const oldRec = existing.record as FactionRecord;
            const full: FactionRecord = normalizeRecord({ ...record, art: oldRec.art });
            const errors = validateRecord(full);
            if (errors.length > 0) throw new Error(`${record.name}的记录不合法：${errors.join("；")}`);
            const id = recordId(full);
            if (id === existing.id) continue;
            store.saveFaction(id, full, BUILTIN_AUTHOR, existing.id, { owner: existing.owner, adopted: existing.adopted, readopt: existing.readopt });
            store.logFaction({ action: "edit", by: BUILTIN_AUTHOR, factionId: id, name: full.name, previous: existing.id, record: full });
            report.factions.push({ from, id, name: full.name, art: oldRec.art?.board ?? null });
        }
        store.setMeta(BUILTIN_MOVED, now);
    });
    return report;
}

/** 启动时用：搬一次，日志里写一句 */
export function moveBuiltinFactionsOnStart(store: GameStore): void {
    try {
        const report = moveBuiltinFactions(store);
        if (!report.moved) return;
        for (const f of report.factions) console.log(`派系工坊：${f.name}（${f.from}）搬过来了，编号 ${f.id}${f.art === null ? "，没有板图" : ""}`);
        for (const note of report.notes) console.warn(`派系工坊：${note}`);
    } catch (e) {
        // 搬不成不影响开服：下次启动再搬
        console.error(`派系工坊：内置民间派系没搬成，下次启动再搬：${e instanceof Error ? e.message : String(e)}`);
    }
}
