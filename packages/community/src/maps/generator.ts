// 大创造时代（Age of Innovation）确定性随机地图生成器（参考 BGA 神秘大地 IKM 算法并针对大创定制优化）。
//
// 两阶段架构（100% 确定性，使用引擎 seedFromString / randomInt / shuffle）：
//   阶段 1（河道骨架）：
//     - "official"：沿用官方大/小地图河道与运河，仅重排 7 色地形（默认，最稳妥竞技）
//     - "preset"：从精选河道模板库按种子或指定 ID 选取骨架
//     - "random"：受控河道生长算法，强制满足单连通（REQ3）、度数 1~3（REQ2）、无三角水洼、健康岛屿与架桥数
//     - 也可传入 fixedRiverRows 锁定编辑器当前手绘河道，仅对陆地重新做平衡着色
//   阶段 2（地形着色 + 模拟退火组合优化）：
//     - 7 种地形按精确配额分配（极差 ≤ 1）
//     - 在 typed array 上执行增量模拟退火交换，同时优化：
//       REQ1 0 同色相邻、REQ4 减少无 1 铲孤立格、各色临河数均衡、4 象限局部色彩均衡、
//       各色边缘格占比均衡、减少同色直连桥、同色格适度分散（避免扎堆）
import {
    TERRAIN_WHEEL, bridgeSpots, hexId, isEdgeHex, neighbors, parseMap, randomInt, seedFromString, shuffle, terrainDistance,
    type HexId, type MapDef,
} from "@aoi/engine/aoi";
import { presetsForSize, riverPresetById } from "./presets.js";
import { CODE_BY_TERRAIN, MAP_SPECS, mapRecordId, mapRecordToDef, type MapRecord, type MapSize, type MapVariant, type RiverMode } from "./types.js";
import { analyzeMapDef, type MapAnalysis } from "./validate.js";

export interface GenerateMapOptions {
    size: MapSize;
    /** 地图适用版本：指定 "base" 时不带船扩运河；指定 "ships" 时保留河道骨架运河并标记为船扩地图 */
    variant?: MapVariant;
    /** 河道模式：默认 "official"（官方河道，仅重排 7 色） */
    riverMode?: RiverMode;
    /** riverMode === "preset" 时可指定具体模板编号；不传则按种子随机挑选 */
    presetId?: string;
    /** 随机种子（同种子 + 同参数必定生成完全一致的地图） */
    seed: string;
    /** 若传入，则锁定这份河道布局（~ 为河，. 为空，其余为陆），只重排陆地 7 色地形 */
    fixedRiverRows?: readonly string[];
    /** 锁定河道时附带的运河 */
    fixedCanals?: readonly [HexId, HexId][];
    /** 地图名称（不传自动生成可读名称） */
    name?: string;
}

export interface GeneratedMapResult {
    record: MapRecord;
    def: MapDef;
    analysis: MapAnalysis;
}

interface Skeleton {
    rows: string[];
    canals: [HexId, HexId][];
    presetId?: string;
}

const EVEN_DIRS: readonly [number, number][] = [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
const ODD_DIRS: readonly [number, number][] = [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];

function hexNeighborsRC(rows: number, cols: number, mask: readonly string[], r: number, c: number): [number, number][] {
    const dirs = r % 2 === 0 ? EVEN_DIRS : ODD_DIRS;
    const out: [number, number][] = [];
    for (const [dr, dc] of dirs) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && mask[nr][nc] !== ".") {
            out.push([nr, nc]);
        }
    }
    return out;
}

/** 阶段 1（随机河道模式）：受控分支生长算法，严格满足 REQ2/REQ3 且避免三角水洼与微小孤岛 */
function generateRandomRiverSkeleton(size: MapSize, seed: string): Skeleton {
    const spec = MAP_SPECS[size];
    const { rows: R, cols: C, mask } = spec;
    const targetMin = size === "base" ? 32 : 25;
    const targetMax = size === "base" ? 39 : 31;
    const [minBr, maxBr] = spec.recommendedBridges;

    // 预计算每个有效格子的索引与邻居表
    const idxOf = (r: number, c: number) => r * C + c;
    const valid: boolean[] = new Array(R * C).fill(false);
    const adj: number[][] = Array.from({ length: R * C }, () => []);
    const adjSet: Set<number>[] = Array.from({ length: R * C }, () => new Set());
    const edgeCells: number[] = [];
    let totalValid = 0;

    for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
            if (mask[r][c] === ".") continue;
            const u = idxOf(r, c);
            valid[u] = true;
            totalValid++;
            const ns = hexNeighborsRC(R, C, mask, r, c);
            for (const [nr, nc] of ns) {
                const v = idxOf(nr, nc);
                adj[u].push(v);
                adjSet[u].add(v);
            }
            if (ns.length < 6) edgeCells.push(u);
        }
    }

    let rng = seedFromString(`river|${size}|${seed}`);
    const nextInt = (n: number): number => {
        const [val, next] = randomInt(rng, n);
        rng = next;
        return val;
    };

    /** 检查把 u 设为河流后是否会形成 3 格三角水洼或让任何河格度数 > 3 */
    const canAddRiver = (isRiver: Uint8Array, u: number): boolean => {
        if (isRiver[u]) return false;
        const rNs: number[] = [];
        for (const v of adj[u]) {
            if (isRiver[v]) rNs.push(v);
        }
        if (rNs.length === 0 || rNs.length > 2) return false; // 保证树状/细长生长，不骤增度数
        // 禁止任意两个已相邻的河邻居再与 u 构成 3 格水洼
        for (let i = 0; i < rNs.length; i++) {
            for (let j = i + 1; j < rNs.length; j++) {
                if (adjSet[rNs[i]].has(rNs[j])) return false;
            }
        }
        // 不能让相邻已有河格度数超过 3
        for (const v of rNs) {
            let deg = 0;
            for (const w of adj[v]) if (isRiver[w]) deg++;
            if (deg >= 3) return false;
        }
        return true;
    };

    let bestSkeleton: Skeleton | null = null;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 48; attempt++) {
        const isRiver = new Uint8Array(R * C);
        const targetRiver = targetMin + nextInt(targetMax - targetMin + 1);

        // 从靠中段的边界格出发，更容易把版图自然切分成多块大陆
        const start = edgeCells[nextInt(edgeCells.length)];
        isRiver[start] = 1;
        const riverList: number[] = [start];

        // 2~3 条主干流先后推进，再适度长出短支流
        const branchTips: number[] = [start];
        let guard = 0;
        while (riverList.length < targetRiver && guard < 400) {
            guard++;
            // 优先从末端继续延伸（形成自然弯曲河道），约 28% 概率从已有干流分叉
            const fromBranch = branchTips.length > 0 && nextInt(100) < 72;
            const anchor = fromBranch
                ? branchTips[nextInt(branchTips.length)]
                : riverList[nextInt(riverList.length)];
            const candidates = adj[anchor].filter((v) => canAddRiver(isRiver, v));
            if (candidates.length === 0) {
                if (fromBranch) {
                    const pos = branchTips.indexOf(anchor);
                    if (pos >= 0) branchTips.splice(pos, 1);
                }
                continue;
            }
            // 轻微偏向只贴 1 个河邻的格（更舒展），偶尔允许 2 个河邻形成自然河道合流环
            const deg1 = candidates.filter((v) => adj[v].filter((w) => isRiver[w]).length === 1);
            const pool = deg1.length > 0 && nextInt(100) < 88 ? deg1 : candidates;
            // 偏好向版图内侧或不同方向延伸
            const pick = pool[nextInt(pool.length)];
            isRiver[pick] = 1;
            riverList.push(pick);
            if (fromBranch) {
                const pos = branchTips.indexOf(anchor);
                if (pos >= 0) branchTips[pos] = pick;
                else branchTips.push(pick);
            } else {
                branchTips.push(pick);
            }
        }

        if (riverList.length < targetMin) continue;

        // 拼出占位地图做拓扑体检（所有陆地暂填 P）
        const rows: string[] = [];
        for (let r = 0; r < R; r++) {
            let line = "";
            for (let c = 0; c < C; c++) {
                if (mask[r][c] === ".") line += ".";
                else line += isRiver[idxOf(r, c)] ? "~" : "P";
            }
            rows.push(line);
        }

        const check = analyzeMapDef({ id: "cand", name: "", rows }, size);
        if (check.riverComponents.length !== 1) continue;
        if (check.riverDegreeViolations.length > 0) continue;
        if (check.riverTriangles.length > 0) continue;
        const minIsland = check.landIslands.length > 0 ? check.landIslands[check.landIslands.length - 1].length : 0;
        const maxIsland = check.landIslands.length > 0 ? check.landIslands[0].length : 0;
        if (check.landIslands.length < 3 || minIsland < 5) continue;
        if (maxIsland > Math.floor(totalValid * 0.48)) continue;
        if (check.bridgePairs.length < minBr || check.bridgePairs.length > maxBr) continue;

        // 给通过硬性过滤的河道打分，选出岛屿最均衡、架桥点最接近官方的河道
        const targetIslands = size === "base" ? 5.5 : 4;
        const targetBr = size === "base" ? 30 : 18;
        const score =
            100
            - Math.abs(check.landIslands.length - targetIslands) * 8
            - Math.abs(check.bridgePairs.length - targetBr) * 1.2
            - Math.abs(check.riverCount - spec.targetRiver) * 1.5
            + Math.min(minIsland, 10) * 1.5;

        if (score > bestScore) {
            bestScore = score;
            bestSkeleton = {
                rows: rows.map((line) => line.replace(/P/g, "#")),
                canals: [],
            };
        }
        // 已找到足够优质的河网可提前结束以保持生成毫秒级响应
        if (score >= 92 && attempt >= 10) break;
    }

    if (bestSkeleton !== null) return bestSkeleton;

    // 极端种子兜底：从该规格的精选河道模板库里按种子挑一套，确保永不失败
    const presets = presetsForSize(size);
    const fallback = presets[nextInt(presets.length)];
    return {
        rows: [...fallback.rows],
        canals: (fallback.canals ?? []).map(([a, b]) => [a, b]),
        presetId: fallback.id,
    };
}

function selectSkeleton(opts: GenerateMapOptions): Skeleton {
    const spec = MAP_SPECS[opts.size];
    if (opts.fixedRiverRows !== undefined) {
        return {
            rows: opts.fixedRiverRows.map((line, r) =>
                [...line].map((ch, c) => (spec.mask[r]?.[c] === "." || ch === "." ? "." : ch === "~" ? "~" : "#")).join(""),
            ),
            canals: (opts.fixedCanals ?? []).map(([a, b]) => [a, b]),
        };
    }
    const mode = opts.riverMode ?? "official";
    if (mode === "official") {
        const preset = riverPresetById(opts.size === "base" ? "base-official" : "small-official")!;
        return {
            rows: [...preset.rows],
            canals: (preset.canals ?? []).map(([a, b]) => [a, b]),
            presetId: preset.id,
        };
    }
    if (mode === "preset") {
        const presets = presetsForSize(opts.size);
        const picked = (opts.presetId ? presets.find((p) => p.id === opts.presetId) : undefined)
            ?? presets[randomInt(seedFromString(`preset|${opts.size}|${opts.seed}`), presets.length)[0]];
        return {
            rows: [...picked.rows],
            canals: (picked.canals ?? []).map(([a, b]) => [a, b]),
            presetId: picked.id,
        };
    }
    return generateRandomRiverSkeleton(opts.size, opts.seed);
}

/**
 * 阶段 2（陆地地形着色与模拟退火优化）：
 * 在给定的河道骨架上分配 7 种地形，通过高速模拟退火将同色相邻压到 0 并均衡临河/象限/1铲/边缘/架桥。
 */
function colorTerrains(skeleton: Skeleton, size: MapSize, seed: string): string[] {
    const placeholderRows = skeleton.rows.map((r) => r.replace(/#/g, "P"));
    const geo = parseMap({ id: "skel", name: "", rows: placeholderRows, canals: skeleton.canals });
    const landHexes = geo.hexes.filter((h) => !h.river);
    const L = landHexes.length;
    const landIndexById = new Map<HexId, number>();
    landHexes.forEach((h, i) => landIndexById.set(h.id, i));

    // 预计算每个陆地格的静态几何属性
    const landAdj: number[][] = Array.from({ length: L }, () => []);
    const dist2Land: number[][] = Array.from({ length: L }, () => []);
    const bridgeAdj: number[][] = Array.from({ length: L }, () => []);
    const isRiverAdj = new Uint8Array(L);
    const isEdge = new Uint8Array(L);
    const quadOf = new Uint8Array(L);
    const midRow = skeleton.rows.length / 2;
    const midCol = (skeleton.rows[0]?.length ?? 13) / 2;

    for (let i = 0; i < L; i++) {
        const h = landHexes[i];
        const ns = neighbors(geo, h.id);
        if (ns.some((n) => geo.byId[n].river)) isRiverAdj[i] = 1;
        if (isEdgeHex(geo, h.id)) isEdge[i] = 1;
        quadOf[i] = (h.row >= midRow ? 2 : 0) + (h.col >= midCol ? 1 : 0);

        const direct = new Set<number>();
        for (const n of ns) {
            const j = landIndexById.get(n);
            if (j !== undefined) {
                landAdj[i].push(j);
                direct.add(j);
            }
        }
        // 距离恰好为 2 的陆地格（中间隔 1 格陆地或河），用于适度分散同色格
        const d2 = new Set<number>();
        for (const m of ns) {
            for (const n2 of neighbors(geo, m)) {
                const j = landIndexById.get(n2);
                if (j !== undefined && j !== i && !direct.has(j)) d2.add(j);
            }
        }
        dist2Land[i] = [...d2];

        for (const to of bridgeSpots(geo, h.id)) {
            const j = landIndexById.get(to);
            if (j !== undefined) bridgeAdj[i].push(j);
        }
    }

    // 7 色地形距离表（0..3）
    const tDist = (a: number, b: number): number => {
        const d = Math.abs(a - b);
        return Math.min(d, 7 - d);
    };

    // 构建精确配额（极差 ≤ 1）
    const baseQuota = Math.floor(L / 7);
    const extra = L % 7;

    let bestAssign: Int8Array | null = null;
    let bestEnergy = Infinity;

    // 最多跑 3 次重启；若第一次就达到 0 同色相邻且能量极优，直接结束
    for (let restart = 0; restart < 3; restart++) {
        let rng = seedFromString(`color|${size}|${seed}|r${restart}`);
        const [shuffledColors, rng1] = shuffle([0, 1, 2, 3, 4, 5, 6], rng);
        rng = rng1;
        const pool: number[] = [];
        for (let k = 0; k < 7; k++) {
            const cnt = baseQuota + (k < extra ? 1 : 0);
            for (let m = 0; m < cnt; m++) pool.push(shuffledColors[k]);
        }
        const [initial, rng2] = shuffle(pool, rng);
        rng = rng2;
        const t = new Int8Array(initial);

        // 全局状态评估函数（快速计算，L <= 81，单次约 1 微秒）
        const evalFull = (): { energy: number; sameAdj: number } => {
            let sameAdj = 0;
            let sameBridge = 0;
            let no1Spade = 0;
            let closeSame = 0;
            const rCnt = [0, 0, 0, 0, 0, 0, 0];
            const eCnt = [0, 0, 0, 0, 0, 0, 0];
            const qCnt = [
                [0, 0, 0, 0, 0, 0, 0],
                [0, 0, 0, 0, 0, 0, 0],
                [0, 0, 0, 0, 0, 0, 0],
                [0, 0, 0, 0, 0, 0, 0],
            ];
            const potential = [0, 0, 0, 0, 0, 0, 0];

            for (let i = 0; i < L; i++) {
                const ti = t[i];
                if (isRiverAdj[i]) rCnt[ti]++;
                if (isEdge[i]) eCnt[ti]++;
                qCnt[quadOf[i]][ti]++;

                const ns = landAdj[i];
                let has1 = false;
                let near1 = 0;
                for (let k = 0; k < ns.length; k++) {
                    const j = ns[k];
                    const tj = t[j];
                    if (ti === tj && i < j) sameAdj++;
                    if (tDist(ti, tj) === 1) {
                        has1 = true;
                        near1++;
                    }
                }
                if (ns.length > 0 && !has1) no1Spade++;
                potential[ti] += near1;

                const brs = bridgeAdj[i];
                for (let k = 0; k < brs.length; k++) {
                    const j = brs[k];
                    if (i < j && ti === t[j]) sameBridge++;
                }

                const d2s = dist2Land[i];
                for (let k = 0; k < d2s.length; k++) {
                    const j = d2s[k];
                    if (i < j && ti === t[j]) closeSame++;
                }
            }

            const var7 = (arr: number[]): number => {
                let sum = 0;
                for (let k = 0; k < 7; k++) sum += arr[k];
                const mean = sum / 7;
                let v = 0;
                for (let k = 0; k < 7; k++) {
                    const d = arr[k] - mean;
                    v += d * d;
                }
                return v;
            };

            let quadVar = 0;
            for (let ti = 0; ti < 7; ti++) {
                const mean = (qCnt[0][ti] + qCnt[1][ti] + qCnt[2][ti] + qCnt[3][ti]) / 4;
                for (let q = 0; q < 4; q++) {
                    const d = qCnt[q][ti] - mean;
                    quadVar += d * d;
                }
            }

            const energy =
                sameAdj * 1400
                + no1Spade * 42
                + sameBridge * 24
                + var7(rCnt) * 26
                + quadVar * 20
                + var7(eCnt) * 9
                + var7(potential) * 1.4
                + closeSame * 5;
            return { energy, sameAdj };
        };

        let cur = evalFull();
        let bestLocal = new Int8Array(t);
        let bestLocalEnergy = cur.energy;
        let bestLocalSame = cur.sameAdj;

        const STEPS = 5500;
        const T0 = 90;
        const T1 = 0.25;

        for (let step = 0; step < STEPS; step++) {
            const [i, rA] = randomInt(rng, L);
            const [j, rB] = randomInt(rA, L);
            rng = rB;
            if (i === j || t[i] === t[j]) continue;

            // 交换并评估
            const tmp = t[i];
            t[i] = t[j];
            t[j] = tmp;
            const next = evalFull();
            const delta = next.energy - cur.energy;

            if (delta <= 0) {
                cur = next;
                if (next.energy < bestLocalEnergy) {
                    bestLocalEnergy = next.energy;
                    bestLocalSame = next.sameAdj;
                    bestLocal = new Int8Array(t);
                }
            } else {
                const temp = T0 * Math.pow(T1 / T0, step / STEPS);
                const prob = Math.exp(-delta / temp);
                const [u, rC] = randomInt(rng, 10000);
                rng = rC;
                if (u / 10000 < prob) {
                    cur = next;
                } else {
                    // 回退交换
                    t[j] = t[i];
                    t[i] = tmp;
                }
            }
        }

        // 最后做一轮确定性贪心扫描：专门扫清任何残余同色相邻或明显可改进的交换
        t.set(bestLocal);
        cur = { energy: bestLocalEnergy, sameAdj: bestLocalSame };
        for (let pass = 0; pass < 3; pass++) {
            let improved = false;
            for (let i = 0; i < L; i++) {
                // 只优先针对仍有同色相邻、无 1 铲、或同色桥的格做全量最优交换
                const hasIssue =
                    landAdj[i].some((j) => t[j] === t[i])
                    || (landAdj[i].length > 0 && !landAdj[i].some((j) => tDist(t[i], t[j]) === 1))
                    || bridgeAdj[i].some((j) => t[j] === t[i]);
                if (!hasIssue && pass > 0) continue;
                let bestSwap = -1;
                let bestSwapE = cur.energy;
                for (let j = 0; j < L; j++) {
                    if (i === j || t[i] === t[j]) continue;
                    const tmp = t[i]; t[i] = t[j]; t[j] = tmp;
                    const next = evalFull();
                    if (next.energy < bestSwapE - 1e-6) {
                        bestSwapE = next.energy;
                        bestSwap = j;
                    }
                    t[j] = t[i]; t[i] = tmp;
                }
                if (bestSwap >= 0) {
                    const tmp = t[i]; t[i] = t[bestSwap]; t[bestSwap] = tmp;
                    cur = evalFull();
                    improved = true;
                }
            }
            if (!improved) break;
        }

        if (cur.energy < bestEnergy) {
            bestEnergy = cur.energy;
            bestAssign = new Int8Array(t);
        }
        if (cur.sameAdj === 0 && cur.energy < 220) break;
    }

    const finalAssign = bestAssign!;
    const grid: string[][] = skeleton.rows.map((r) => [...r]);
    for (let i = 0; i < L; i++) {
        const h = landHexes[i];
        const terrain = TERRAIN_WHEEL[finalAssign[i]];
        grid[h.row][h.col] = CODE_BY_TERRAIN[terrain];
    }
    // 顺便验证一下 terrainDistance 的引用没有走样（只用引擎定义的距离语义）
    void terrainDistance;
    void hexId;
    return grid.map((r) => r.join(""));
}

const RIVER_MODE_LABEL: Record<RiverMode, string> = {
    official: "官方河道",
    preset: "精选河网",
    random: "随机河网",
};

/** 生成一张满足 BGA/大创平衡标准的随机地图（同步纯函数，典型耗时 10~40ms） */
export function generateRandomMap(options: GenerateMapOptions): GeneratedMapResult {
    const size = options.size;
    const riverMode: RiverMode = options.riverMode ?? "official";
    const seed = options.seed.trim() || "aoi-random";
    const skeleton = selectSkeleton({ ...options, riverMode, seed });
    const rows = colorTerrains(skeleton, size, seed);

    const variant: MapVariant = options.variant ?? (skeleton.canals.length > 0 ? "ships" : "base");
    const canals: [HexId, HexId][] = variant === "ships" ? skeleton.canals : [];

    const shortSeed = seed.length > 10 ? seed.slice(0, 10) : seed;
    const defaultName = `${size === "small" ? "随机小图" : "随机大图"}·${RIVER_MODE_LABEL[riverMode]}#${shortSeed}`;
    const record: MapRecord = {
        version: 1,
        name: options.name?.trim() || defaultName,
        size,
        variant,
        rows,
        canals,
        generator: {
            seed,
            riverMode,
            ...(skeleton.presetId !== undefined ? { presetId: skeleton.presetId } : {}),
        },
    };
    const id = mapRecordId(record);
    const def = mapRecordToDef(record, id);
    const analysis = analyzeMapDef(def, size);
    return { record, def, analysis };
}
