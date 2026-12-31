// 地图结构校验与 BGA/大创平衡体检（硬性错误拦截 + 软性警告提示 + 0~100 平衡综合评分）。
import {
    TERRAIN_WHEEL, bridgeSpots, isEdgeHex, neighbors, parseMap, terrainDistance,
    type HexId, type MapDef, type MapGeometry, type Terrain,
} from "@aoi/engine/aoi";
import { MAP_SPECS, mapRecordToDef, mapSizeOfDef, mapVariantOf, normalizeMapRecord, type MapRecord, type MapSize } from "./types.js";

export interface MapAnalysis {
    size: MapSize;
    landCount: number;
    riverCount: number;
    terrainCounts: Record<Terrain, number>;
    riverAdjByTerrain: Record<Terrain, number>;
    edgeByTerrain: Record<Terrain, number>;
    /** 同色直接相邻的陆地格对（REQ1 违例） */
    sameColorPairs: [HexId, HexId][];
    /** 没有任何 1 铲陆地邻居的陆地格（REQ4 孤立格） */
    no1SpadeHexes: HexId[];
    /** 河流连通分量（正常应为 1 个，REQ3） */
    riverComponents: HexId[][];
    /** 河道度数不在 1~3 范围内的河流格（REQ2 违例：孤立水洼或宽阔内陆湖） */
    riverDegreeViolations: HexId[];
    /** 3 格两两互邻形成的三角水洼/湖块 */
    riverTriangles: [HexId, HexId, HexId][];
    /** 陆地连通岛屿（按面积从大到小排） */
    landIslands: HexId[][];
    /** 全图所有合法架桥点 */
    bridgePairs: [HexId, HexId][];
    /** 两端同色的架桥点 */
    sameColorBridgePairs: [HexId, HexId][];
    /** 7 色格数极差（max - min） */
    terrainSpread: number;
    /** 0 ~ 100 综合平衡评分（官方大地图约 90+） */
    balanceScore: number;
}

export interface MapValidationResult {
    ok: boolean;
    /** 红色硬性错误：会导致开局失败或破坏版图规格，禁止保存与开局 */
    errors: string[];
    /** 黄色软性警告：允许保存与游玩（宽进策略），并在编辑器中提示作者 */
    warnings: string[];
    analysis: MapAnalysis | null;
}

function emptyTerrainRecord(): Record<Terrain, number> {
    return { desert: 0, plains: 0, swamp: 0, lake: 0, forest: 0, mountain: 0, wasteland: 0 };
}

function variance(values: number[]): number {
    if (values.length === 0) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / values.length;
}

function connectedComponents(geo: MapGeometry, ids: HexId[], match: (id: HexId) => boolean): HexId[][] {
    const seen = new Set<HexId>();
    const comps: HexId[][] = [];
    for (const start of ids) {
        if (seen.has(start) || !match(start)) continue;
        const comp: HexId[] = [];
        const q: HexId[] = [start];
        seen.add(start);
        for (let head = 0; head < q.length; head++) {
            const cur = q[head];
            comp.push(cur);
            for (const n of neighbors(geo, cur)) {
                if (!seen.has(n) && match(n)) {
                    seen.add(n);
                    q.push(n);
                }
            }
        }
        comps.push(comp);
    }
    return comps.sort((a, b) => b.length - a.length);
}

/** 对任意已通过基础解析的 MapDef 执行全套拓扑与大创平衡体检 */
export function analyzeMapDef(def: Pick<MapDef, "id" | "name" | "rows" | "canals">, sizeHint?: MapSize): MapAnalysis {
    const geo = parseMap({ id: def.id || "preview", name: def.name || "", rows: def.rows, canals: def.canals });
    const size = sizeHint ?? mapSizeOfDef(def);
    const terrainCounts = emptyTerrainRecord();
    const riverAdjByTerrain = emptyTerrainRecord();
    const edgeByTerrain = emptyTerrainRecord();

    const landIds: HexId[] = [];
    const riverIds: HexId[] = [];
    for (const h of geo.hexes) {
        if (h.river) {
            riverIds.push(h.id);
        } else if (h.terrain !== null) {
            landIds.push(h.id);
            terrainCounts[h.terrain]++;
            const ns = neighbors(geo, h.id);
            if (ns.some((n) => geo.byId[n].river)) riverAdjByTerrain[h.terrain]++;
            if (isEdgeHex(geo, h.id)) edgeByTerrain[h.terrain]++;
        }
    }

    const sameColorPairs: [HexId, HexId][] = [];
    const no1SpadeHexes: HexId[] = [];
    for (const id of landIds) {
        const t = geo.byId[id].terrain!;
        const landNs = neighbors(geo, id).filter((n) => !geo.byId[n].river);
        for (const n of landNs) {
            if (id < n && geo.byId[n].terrain === t) sameColorPairs.push([id, n]);
        }
        if (landNs.length > 0 && !landNs.some((n) => terrainDistance(t, geo.byId[n].terrain!) === 1)) {
            no1SpadeHexes.push(id);
        }
    }

    const riverDegreeViolations: HexId[] = [];
    const riverTriangles: [HexId, HexId, HexId][] = [];
    const triSeen = new Set<string>();
    for (const id of riverIds) {
        const rNs = neighbors(geo, id).filter((n) => geo.byId[n].river);
        if (rNs.length < 1 || rNs.length > 3) riverDegreeViolations.push(id);
        for (let i = 0; i < rNs.length; i++) {
            for (let j = i + 1; j < rNs.length; j++) {
                const a = rNs[i], b = rNs[j];
                if (neighbors(geo, a).includes(b)) {
                    const tri = [id, a, b].sort() as [HexId, HexId, HexId];
                    const key = tri.join("|");
                    if (!triSeen.has(key)) {
                        triSeen.add(key);
                        riverTriangles.push(tri);
                    }
                }
            }
        }
    }

    const riverComponents = connectedComponents(geo, riverIds, (id) => geo.byId[id].river);
    const landIslands = connectedComponents(geo, landIds, (id) => !geo.byId[id].river);

    const bridgePairs: [HexId, HexId][] = [];
    const sameColorBridgePairs: [HexId, HexId][] = [];
    for (const id of landIds) {
        const t = geo.byId[id].terrain!;
        for (const to of bridgeSpots(geo, id)) {
            if (id < to) {
                bridgePairs.push([id, to]);
                if (geo.byId[to].terrain === t) sameColorBridgePairs.push([id, to]);
            }
        }
    }

    const countsArr = TERRAIN_WHEEL.map((t) => terrainCounts[t]);
    const terrainSpread = Math.max(...countsArr) - Math.min(...countsArr);

    // 计算象限分布方差（将版图切为 4 个象限，衡量局部色彩均衡）
    const midRow = def.rows.length / 2;
    const midCol = (def.rows[0]?.length ?? 13) / 2;
    const quadCounts: number[][] = [
        [0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0],
    ];
    for (const id of landIds) {
        const h = geo.byId[id];
        const q = (h.row >= midRow ? 2 : 0) + (h.col >= midCol ? 1 : 0);
        const ti = TERRAIN_WHEEL.indexOf(h.terrain!);
        if (ti >= 0) quadCounts[q][ti]++;
    }
    let quadVarSum = 0;
    for (let ti = 0; ti < 7; ti++) {
        quadVarSum += variance([quadCounts[0][ti], quadCounts[1][ti], quadCounts[2][ti], quadCounts[3][ti]]);
    }

    // 综合平衡分（满分 100，按违例与方差扣分；官方大/小地图作为基准约 88~94 分）
    const riverAdjVar = variance(TERRAIN_WHEEL.map((t) => riverAdjByTerrain[t]));
    const edgeVar = variance(TERRAIN_WHEEL.map((t) => edgeByTerrain[t]));
    const [minBr, maxBr] = MAP_SPECS[size].recommendedBridges;
    const bridgePenalty = bridgePairs.length < minBr
        ? (minBr - bridgePairs.length) * 1.2
        : bridgePairs.length > maxBr
            ? (bridgePairs.length - maxBr) * 0.6
            : 0;
    const smallIslands = landIslands.filter((c) => c.length < 4).length;

    let penalty = 0;
    penalty += sameColorPairs.length * 14;
    penalty += Math.max(0, riverComponents.length - 1) * 15;
    penalty += riverDegreeViolations.length * 6;
    penalty += Math.max(0, riverTriangles.length - 3) * 4;
    penalty += Math.max(0, terrainSpread - 1) * 6;
    penalty += Math.max(0, no1SpadeHexes.length - 6) * 1.5;
    penalty += riverAdjVar * 1.6;
    penalty += quadVarSum * 0.9;
    penalty += edgeVar * 0.7;
    penalty += sameColorBridgePairs.length * 0.8;
    penalty += smallIslands * 8;
    penalty += bridgePenalty;

    const balanceScore = Math.max(0, Math.min(100, Math.round(100 - penalty)));

    return {
        size,
        landCount: landIds.length,
        riverCount: riverIds.length,
        terrainCounts,
        riverAdjByTerrain,
        edgeByTerrain,
        sameColorPairs,
        no1SpadeHexes,
        riverComponents,
        riverDegreeViolations,
        riverTriangles,
        landIslands,
        bridgePairs,
        sameColorBridgePairs,
        terrainSpread,
        balanceScore,
    };
}

/** 校验一份待保存/开局的地图记录，返回硬性错误、软性警告和体检数据 */
export function validateMapRecord(raw: unknown): MapValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!raw || typeof raw !== "object") {
        return { ok: false, errors: ["地图数据格式不对"], warnings, analysis: null };
    }
    const input = raw as MapRecord;
    const record = normalizeMapRecord(input);
    const spec = MAP_SPECS[record.size];

    if (record.name.length === 0) errors.push("请填写地图名称");
    else if (record.name.length > 24) errors.push("地图名称最多 24 个字");
    if ((record.description ?? "").length > 200) errors.push("地图说明最多 200 个字");

    if (record.rows.length !== spec.rows) {
        errors.push(`行数应为 ${spec.rows} 行（当前 ${record.rows.length} 行）`);
    } else {
        for (let r = 0; r < spec.rows; r++) {
            const line = record.rows[r];
            const mask = spec.mask[r];
            if (line.length !== spec.cols) {
                errors.push(`第 ${r + 1} 行应为 ${spec.cols} 列（当前 ${line.length} 列）`);
                continue;
            }
            for (let c = 0; c < spec.cols; c++) {
                const allowEdgeVoid = record.size === "base" && (c === 0 || c === spec.cols - 1);
                if (mask[c] === "." && line[c] !== ".") {
                    errors.push(`第 ${r + 1} 行第 ${c + 1} 列是版图外留空，必须为 "."`);
                } else if (mask[c] !== "." && line[c] === "." && !allowEdgeVoid) {
                    errors.push(`第 ${r + 1} 行第 ${c + 1} 列不能留空 "."`);
                }
            }
        }
    }

    if (errors.length > 0) return { ok: false, errors, warnings, analysis: null };

    const def = mapRecordToDef(record, "validate-preview");
    let geo: MapGeometry;
    try {
        geo = parseMap(def);
    } catch (e) {
        errors.push(e instanceof Error ? e.message : "地图包含不认识的字符");
        return { ok: false, errors, warnings, analysis: null };
    }

    const analysis = analyzeMapDef(def, record.size);

    if (analysis.landCount < spec.minLand) {
        errors.push(`陆地格太少（当前 ${analysis.landCount} 格，${spec.label}至少需要 ${spec.minLand} 格）`);
    }
    const TERRAIN_CN: Record<Terrain, string> = {
        desert: "沙漠(黄)", plains: "平原(棕)", swamp: "沼泽(黑)", lake: "湖泊(蓝)",
        forest: "森林(绿)", mountain: "山脉(灰)", wasteland: "荒地(红)",
    };
    for (const t of TERRAIN_WHEEL) {
        if (analysis.terrainCounts[t] < 2) {
            errors.push(`${TERRAIN_CN[t]}不足 2 格（当前 ${analysis.terrainCounts[t]} 格），开局放不下初始工坊`);
        }
    }
    const variant = mapVariantOf(record);
    if (variant === "ships" && analysis.riverCount < 5) {
        errors.push(`船扩地图至少需要 5 格河流供码头停靠与帆船航行（当前 ${analysis.riverCount} 格）`);
    }
    if (record.canals.length > 4) {
        errors.push(`运河最多配置 4 条（当前 ${record.canals.length} 条）`);
    }
    for (const [a, b] of record.canals) {
        const ha = geo.byId[a], hb = geo.byId[b];
        if (!ha || !ha.river || !hb || !hb.river) {
            errors.push(`运河 ${a} ↔ ${b} 的两端必须都是版图内的河流格`);
        }
    }

    // 软性警告（宽进策略：允许保存，供作者微调和管理员收录参考）
    if (analysis.sameColorPairs.length > 0) {
        warnings.push(`存在 ${analysis.sameColorPairs.length} 处同色地形直接相邻（BGA 平衡规范要求为 0）`);
    }
    if (analysis.riverCount > 0 && analysis.riverComponents.length > 1) {
        warnings.push(
            variant === "ships"
                ? `河流分裂为 ${analysis.riverComponents.length} 段不连通水系（船扩帆船无法跨段航行，建议保持单一连通河网）`
                : `河流分裂为 ${analysis.riverComponents.length} 段不连通水系（建议保持单一连通河网）`,
        );
    }
    if (analysis.riverDegreeViolations.length > 0) {
        warnings.push(`有 ${analysis.riverDegreeViolations.length} 格河流的相邻河格数不在 1~3 之间（存在孤立水洼或过宽内陆湖）`);
    }
    if (analysis.riverTriangles.length > 3) {
        warnings.push(`有 ${analysis.riverTriangles.length} 处 3 格聚团水洼（超过常规三岔口数量，可能影响航行与架桥手感）`);
    }
    if (analysis.terrainSpread > 2) {
        warnings.push(`7 种地形数量极差为 ${analysis.terrainSpread}（建议控制在 1~2 以内以保证规划板均衡）`);
    }
    const tinyIslands = analysis.landIslands.filter((c) => c.length < 4);
    if (tinyIslands.length > 0) {
        warnings.push(`有 ${tinyIslands.length} 座不足 4 格的微小孤岛，可能不利于组城`);
    }
    const [minBr] = spec.recommendedBridges;
    if (analysis.bridgePairs.length < Math.floor(minBr * 0.6)) {
        warnings.push(`合法架桥点偏少（当前 ${analysis.bridgePairs.length} 处，参考区间 ${spec.recommendedBridges[0]}~${spec.recommendedBridges[1]}）`);
    }
    if (analysis.no1SpadeHexes.length > (record.size === "base" ? 12 : 10)) {
        warnings.push(`有 ${analysis.no1SpadeHexes.length} 格周围没有 1 铲可达的陆地邻居`);
    }

    return { ok: errors.length === 0, errors, warnings, analysis };
}
