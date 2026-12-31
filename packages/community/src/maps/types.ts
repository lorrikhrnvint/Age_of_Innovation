// 地图工坊（DIY 地图）的核心数据结构、规范化、内容哈希编号与修改对比。
// 仅依赖 @aoi/engine/aoi 公开入口与本包纯 JS sha256，可在浏览器与 Node 服务端无差别运行。
import { MAPS, TERRAIN_BY_CODE, type HexId, type MapDef, type Terrain, type TerrainCode } from "@aoi/engine/aoi";
import { sha256 } from "../record/sha256.js";

/** DIY 地图支持的两种官方同规格画布：标准大地图（9×13）与紧凑小地图（9×10 去 E1/G1） */
export type MapSize = "base" | "small";

/** 随机地图河道生成模式：官方河道（仅重排 7 色）/ 精选河道模板 / 完全随机河道 */
export type RiverMode = "official" | "preset" | "random";

/** 自制地图内容哈希编号：m- 加 16 位十六进制 */
export type CustomMapId = `m-${string}`;

/** 随机地图快捷开局编号 */
export type RandomMapId = "random-base" | "random-small";

/** 可选的随机地图生成元信息（记录这张图由什么种子和河道模式生成，方便复现与展示） */
export interface MapGeneratorMeta {
    seed: string;
    riverMode: RiverMode;
    presetId?: string;
}

/** 存入服务器 / 本地草稿 / 导出文件的一份完整 DIY 地图记录 */
export interface MapRecord {
    version: 1;
    name: string;
    size: MapSize;
    rows: string[];
    canals: [HexId, HexId][];
    description?: string;
    generator?: MapGeneratorMeta;
}

export interface MapSpec {
    size: MapSize;
    label: string;
    rows: number;
    cols: number;
    baseMapId: "aoi-base" | "aoi-small";
    /** 版图外掩码：'.' 表示版图外，其余位置有效 */
    mask: readonly string[];
    targetLand: number;
    targetRiver: number;
    minLand: number;
    recommendedBridges: [number, number];
}

export const MAP_SPECS: Record<MapSize, MapSpec> = {
    base: {
        size: "base",
        label: "标准大地图（9×13）",
        rows: 9,
        cols: 13,
        baseMapId: "aoi-base",
        mask: MAPS["aoi-base"].rows.map((r) => r.replace(/[^.]/g, "#")),
        targetLand: 81,
        targetRiver: 36,
        minLand: 40,
        recommendedBridges: [20, 42],
    },
    small: {
        size: "small",
        label: "小地图（9×10）",
        rows: 9,
        cols: 10,
        baseMapId: "aoi-small",
        mask: MAPS["aoi-small"].rows.map((r) => r.replace(/[^.]/g, "#")),
        targetLand: 59,
        targetRiver: 29,
        minLand: 30,
        recommendedBridges: [12, 28],
    },
};

export const TERRAIN_CODES: readonly TerrainCode[] = ["D", "P", "S", "L", "F", "M", "W"];

export const CODE_BY_TERRAIN: Record<Terrain, TerrainCode> = {
    desert: "D",
    plains: "P",
    swamp: "S",
    lake: "L",
    forest: "F",
    mountain: "M",
    wasteland: "W",
};

export const MAP_ID_RE = /^m-[0-9a-f]{16}$/;

export function isCustomMapId(id: string): id is CustomMapId {
    return MAP_ID_RE.test(id);
}

export function isRandomMapId(id: string): id is RandomMapId {
    return id === "random-base" || id === "random-small";
}

export function mapSizeOfDef(def: Pick<MapDef, "rows">): MapSize {
    return (def.rows[0]?.length ?? 13) <= 10 ? "small" : "base";
}

/** 从官方同规格版图复制一份初始记录，方便作者打开编辑器立刻就能修改或试玩 */
export function emptyMapRecord(size: MapSize = "base", name = "我的新地图"): MapRecord {
    const base = MAPS[MAP_SPECS[size].baseMapId];
    return {
        version: 1,
        name,
        size,
        rows: [...base.rows],
        canals: (base.canals ?? []).map(([a, b]) => [a, b]),
        description: "",
    };
}

/** 规范化一份地图记录：裁剪空白、排序运河、去掉多余字段，保证内容哈希与比较稳定 */
export function normalizeMapRecord(raw: MapRecord): MapRecord {
    const size: MapSize = raw.size === "small" ? "small" : "base";
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const rows = Array.isArray(raw.rows) ? raw.rows.map((r) => (typeof r === "string" ? r.trim().toUpperCase() : "")) : [];
    const seen = new Set<string>();
    const canals: [HexId, HexId][] = [];
    if (Array.isArray(raw.canals)) {
        for (const pair of raw.canals) {
            if (!Array.isArray(pair) || pair.length !== 2) continue;
            const a = String(pair[0] ?? "").trim().toUpperCase();
            const b = String(pair[1] ?? "").trim().toUpperCase();
            if (!a || !b || a === b) continue;
            const ordered: [HexId, HexId] = a < b ? [a, b] : [b, a];
            const key = `${ordered[0]}-${ordered[1]}`;
            if (!seen.has(key)) {
                seen.add(key);
                canals.push(ordered);
            }
        }
    }
    canals.sort((x, y) => (x[0] === y[0] ? x[1].localeCompare(y[1]) : x[0].localeCompare(y[0])));
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    const generator = raw.generator && typeof raw.generator === "object" && typeof raw.generator.seed === "string"
        ? {
            seed: raw.generator.seed.trim(),
            riverMode: (raw.generator.riverMode === "preset" || raw.generator.riverMode === "random" ? raw.generator.riverMode : "official") as RiverMode,
            ...(typeof raw.generator.presetId === "string" && raw.generator.presetId.trim() !== ""
                ? { presetId: raw.generator.presetId.trim() }
                : {}),
        }
        : undefined;
    return {
        version: 1,
        name,
        size,
        rows,
        canals,
        ...(description !== "" ? { description } : {}),
        ...(generator !== undefined && generator.seed !== "" ? { generator } : {}),
    };
}

/** 照地图记录内容算出稳定编号 m-<16位十六进制> */
export function mapRecordId(record: MapRecord): CustomMapId {
    const norm = normalizeMapRecord(record);
    const canonical = JSON.stringify({
        v: norm.version,
        name: norm.name,
        size: norm.size,
        rows: norm.rows,
        canals: norm.canals,
        description: norm.description ?? "",
        generator: norm.generator ?? null,
    });
    return `m-${sha256(canonical).slice(0, 16)}`;
}

/** 转成引擎直接可解析的 MapDef */
export function mapRecordToDef(record: MapRecord, id?: string): MapDef {
    const norm = normalizeMapRecord(record);
    return {
        id: id ?? mapRecordId(norm),
        name: norm.name || "自制地图",
        rows: [...norm.rows],
        ...(norm.canals.length > 0 ? { canals: norm.canals.map(([a, b]) => [a, b] as [HexId, HexId]) } : {}),
    };
}

/** 对比新旧两版地图记录的改动摘要（写入修改记录日志） */
export function mapRecordChanges(before: MapRecord, after: MapRecord): string[] {
    const a = normalizeMapRecord(before);
    const b = normalizeMapRecord(after);
    const out: string[] = [];
    if (a.name !== b.name) out.push(`改名：${a.name} → ${b.name}`);
    if (a.size !== b.size) out.push(`规格：${MAP_SPECS[a.size].label} → ${MAP_SPECS[b.size].label}`);
    if ((a.description ?? "") !== (b.description ?? "")) out.push("修改了地图说明");
    if (a.size === b.size && a.rows.length === b.rows.length) {
        let landChanged = 0;
        let riverChanged = 0;
        for (let r = 0; r < a.rows.length; r++) {
            const ra = a.rows[r], rb = b.rows[r];
            for (let c = 0; c < Math.min(ra.length, rb.length); c++) {
                if (ra[c] === rb[c]) continue;
                if (ra[c] === "~" || rb[c] === "~") riverChanged++;
                else landChanged++;
            }
        }
        if (riverChanged > 0) out.push(`调整了 ${riverChanged} 格河道/陆地边界`);
        if (landChanged > 0) out.push(`调整了 ${landChanged} 格地形颜色`);
    }
    const ca = JSON.stringify(a.canals);
    const cb = JSON.stringify(b.canals);
    if (ca !== cb) out.push(`运河配置：${a.canals.length} 条 → ${b.canals.length} 条`);
    if (out.length === 0) out.push("更新了元信息");
    return out;
}

/** 判断一个字符是不是合法的 7 种地形代码之一 */
export function isTerrainCode(ch: string): ch is TerrainCode {
    return ch in TERRAIN_BY_CODE;
}
