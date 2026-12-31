import { describe, expect, it } from "vitest";
import { MAPS, applyMove, createGame, getLegalMoves, invariantErrors } from "@aoi/engine/aoi";
import {
    BUILTIN_MAP_RECORDS, RIVER_PRESETS, analyzeMapDef, emptyMapRecord, generateRandomMap, mapRecordChanges, mapRecordId,
    mapRecordToDef, mapVariantOf, normalizeMapRecord, validateMapRecord, type MapRecord,
} from "../src/maps/index.js";

describe("地图工坊：校验、精选河道模板与随机地图生成器", () => {
    it("官方大/小地图体检基准健康（0 同色相邻、单连通河道、高平衡分）", () => {
        const base = analyzeMapDef(MAPS["aoi-base"], "base");
        expect(base.sameColorPairs.length).toBe(0);
        expect(base.riverComponents.length).toBe(1);
        expect(base.riverDegreeViolations.length).toBe(0);
        expect(base.terrainSpread).toBeLessThanOrEqual(1);
        expect(base.balanceScore).toBeGreaterThanOrEqual(85);

        const small = analyzeMapDef(MAPS["aoi-small"], "small");
        expect(small.sameColorPairs.length).toBe(0);
        expect(small.riverComponents.length).toBe(1);
        expect(small.riverDegreeViolations.length).toBe(0);
        expect(small.terrainSpread).toBeLessThanOrEqual(1);
        expect(small.balanceScore).toBeGreaterThanOrEqual(85);
    });

    it("全部精选河道模板均满足硬性拓扑约束（单连通、度数 1~3、无三角水洼、无微小孤岛）", () => {
        for (const p of RIVER_PRESETS) {
            const placeholderRows = p.rows.map((r) => r.replace(/#/g, "P"));
            const a = analyzeMapDef({ id: p.id, name: p.name, rows: placeholderRows, canals: p.canals ? [...p.canals] : undefined }, p.size);
            expect(a.riverComponents.length, `模板 ${p.id} 河流不连通`).toBe(1);
            expect(a.riverDegreeViolations, `模板 ${p.id} 河道度数超限`).toEqual([]);
            expect(a.riverTriangles.length, `模板 ${p.id} 存在过多聚团水洼`).toBeLessThanOrEqual(3);
            expect(a.landIslands.length, `模板 ${p.id} 岛屿数不足`).toBeGreaterThanOrEqual(3);
            expect(a.landIslands[a.landIslands.length - 1].length, `模板 ${p.id} 存在微小孤岛`).toBeGreaterThanOrEqual(5);
            expect(a.bridgePairs.length, `模板 ${p.id} 架桥点不足`).toBeGreaterThanOrEqual(p.size === "base" ? 18 : 10);
        }
    });

    it("validateMapRecord 严格区分红色硬错误与黄色软警告", () => {
        const valid = emptyMapRecord("base", "官方副本");
        const v1 = validateMapRecord(valid);
        expect(v1.ok).toBe(true);
        expect(v1.errors).toEqual([]);
        expect(v1.warnings).toEqual([]);

        // 手动制造一处同色相邻：属于软警告，允许保存（宽进策略）
        const withSame = { ...valid, rows: [...valid.rows] };
        withSame.rows[0] = "F~LLPWM~LSPD~";
        const v2 = validateMapRecord(withSame);
        expect(v2.ok).toBe(true);
        expect(v2.warnings.length).toBeGreaterThan(0);

        // 清掉一种颜色：属于硬错误，必须拦截
        const missingColor = { ...valid, rows: valid.rows.map((r) => r.replace(/D/g, "P")) };
        const v3 = validateMapRecord(missingColor);
        expect(v3.ok).toBe(false);
        expect(v3.errors.length).toBeGreaterThan(0);
    });

    it("mapRecordId 内容哈希确定且 mapRecordChanges 准确汇总改动", () => {
        const a = emptyMapRecord("base", "地图甲");
        const b = emptyMapRecord("base", "地图乙");
        expect(mapRecordId(a)).toMatch(/^m-[0-9a-f]{16}$/);
        expect(mapRecordId(a)).toBe(mapRecordId(emptyMapRecord("base", "地图甲")));
        expect(mapRecordId(a)).not.toBe(mapRecordId(b));
        expect(mapRecordChanges(a, b)).toContain("改名：地图甲 → 地图乙");
    });

    it("区分基础地图与船扩地图：向后兼容老记录、哈希稳定、校验船扩河流下限且生成器按类型处理运河", () => {
        const baseRec = emptyMapRecord("base", "官方基础", "base");
        const shipsRec = emptyMapRecord("base", "官方船扩", "ships");
        expect(mapVariantOf(baseRec)).toBe("base");
        expect(baseRec.canals).toEqual([]);
        expect(mapVariantOf(shipsRec)).toBe("ships");
        expect(shipsRec.canals).toEqual([["D10", "F10"]]);

        // 老记录（没有 variant 字段）：有运河推断为 ships，无运河推断为 base，且与显式 variant 哈希完全一致
        const legacyWithCanal: MapRecord = {
            version: 1,
            name: "官方船扩",
            size: "base",
            rows: [...shipsRec.rows],
            canals: [["D10", "F10"]],
        };
        const legacyNoCanal: MapRecord = {
            version: 1,
            name: "官方基础",
            size: "base",
            rows: [...baseRec.rows],
            canals: [],
        };
        expect(mapVariantOf(legacyWithCanal)).toBe("ships");
        expect(mapVariantOf(legacyNoCanal)).toBe("base");
        expect(mapRecordId(legacyWithCanal)).toBe(mapRecordId(shipsRec));
        expect(mapRecordId(legacyNoCanal)).toBe(mapRecordId(baseRec));

        // 无运河的船扩地图与同地形的基础地图哈希不同，且改动摘要记录类型切换
        const shipsNoCanal: MapRecord = { ...baseRec, variant: "ships", canals: [] };
        expect(mapRecordId(shipsNoCanal)).not.toBe(mapRecordId(baseRec));
        expect(mapRecordChanges(baseRec, shipsNoCanal)).toContain("类型：基础地图 → 船扩地图");

        // 基础地图规范化会清理残留运河
        const baseWithExtraCanal = normalizeMapRecord({ ...shipsRec, variant: "base" });
        expect(baseWithExtraCanal.variant).toBe("base");
        expect(baseWithExtraCanal.canals).toEqual([]);

        // 船扩地图河流不足 5 格会触发硬错误拦截
        const dryShips: MapRecord = {
            ...baseRec,
            name: "缺河船扩",
            variant: "ships",
            rows: baseRec.rows.map((r) => r.replace(/~/g, "D")),
            canals: [],
        };
        const dryCheck = validateMapRecord(dryShips);
        expect(dryCheck.ok).toBe(false);
        expect(dryCheck.errors.some((e) => e.includes("船扩地图至少需要 5 格河流"))).toBe(true);

        // 生成器按 variant 决定是否保留运河
        const genBase = generateRandomMap({ size: "base", variant: "base", riverMode: "official", seed: "v-check" });
        const genShips = generateRandomMap({ size: "base", variant: "ships", riverMode: "official", seed: "v-check" });
        expect(genBase.record.variant).toBe("base");
        expect(genBase.record.canals).toEqual([]);
        expect(genShips.record.variant).toBe("ships");
        expect(genShips.record.canals).toEqual([["D10", "F10"]]);
    });

    it("随机地图生成器具有 100% 确定性，且在大/小图与 3 种河道模式下均生成高质量平衡图", () => {
        // 确定性验证
        const g1 = generateRandomMap({ size: "base", riverMode: "official", seed: "det-check" });
        const g2 = generateRandomMap({ size: "base", riverMode: "official", seed: "det-check" });
        expect(g1.record).toEqual(g2.record);
        expect(g1.def).toEqual(g2.def);

        // 批量压测：大/小图 × 3 种河道模式 × 多组随机种子
        const modes = ["official", "preset", "random"] as const;
        const sizes = ["base", "small"] as const;
        for (const size of sizes) {
            for (const riverMode of modes) {
                for (let k = 0; k < 4; k++) {
                    const res = generateRandomMap({ size, riverMode, seed: `batch-${size}-${riverMode}-${k}` });
                    const check = validateMapRecord(res.record);
                    expect(check.ok, `${size}/${riverMode}/${k}: ${check.errors.join("; ")}`).toBe(true);
                    expect(res.analysis.sameColorPairs.length, `${size}/${riverMode}/${k} 同色相邻`).toBe(0);
                    expect(res.analysis.riverComponents.length, `${size}/${riverMode}/${k} 河道连通`).toBe(1);
                    expect(res.analysis.riverDegreeViolations.length, `${size}/${riverMode}/${k} 河道度数`).toBe(0);
                    expect(res.analysis.riverTriangles.length, `${size}/${riverMode}/${k} 河道水洼`).toBeLessThanOrEqual(3);
                    expect(res.analysis.terrainSpread, `${size}/${riverMode}/${k} 7色极差`).toBeLessThanOrEqual(1);
                    expect(res.analysis.balanceScore, `${size}/${riverMode}/${k} 平衡分`).toBeGreaterThanOrEqual(82);
                }
            }
        }
    }, 20_000);

    it("随机生成的地图可直接交由引擎完整打完含船扩对局且零不变量错误", () => {
        const gen = generateRandomMap({ size: "base", riverMode: "random", seed: "playthrough-ships" });
        let state = createGame({
            playerCount: 3,
            mapId: gen.def.id,
            customMap: gen.def,
            setupMode: { kind: "sets" },
            expansion: true,
            ships: true,
        }, "game-seed-42");

        let rng = 987654321;
        let steps = 0;
        while (state.phase !== "ended" && steps < 4000) {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            const legal = getLegalMoves(state, seat);
            expect(legal.length).toBeGreaterThan(0);
            rng = (rng * 1664525 + 1013904223) >>> 0;
            state = applyMove(state, seat, legal[rng % legal.length]).state;
            steps++;
        }
        expect(state.phase).toBe("ended");
        expect(invariantErrors(state)).toEqual([]);
    });

    it("内置 3 张经典《神秘大地》基础地图（loon lake / fjords / TM original）拓扑精确、0 同色相邻、河网准确且可重排着色与正常开局", () => {
        expect(BUILTIN_MAP_RECORDS.map((m) => m.record.name)).toEqual(["loon lake", "fjords", "TM original"]);
        const expected: Record<string, { land: number; river: number; spread: number; riverComps: number }> = {
            "loon lake": { land: 80, river: 33, spread: 1, riverComps: 1 },
            "fjords": { land: 77, river: 35, spread: 0, riverComps: 6 },
            "TM original": { land: 77, river: 36, spread: 0, riverComps: 1 },
        };
        for (const { record } of BUILTIN_MAP_RECORDS) {
            expect(mapVariantOf(record)).toBe("base");
            const check = validateMapRecord(record);
            expect(check.ok, `${record.name}: ${check.errors.join("; ")}`).toBe(true);
            const a = check.analysis!;
            expect(a.landCount, `${record.name} 陆地数`).toBe(expected[record.name].land);
            expect(a.riverCount, `${record.name} 河流数`).toBe(expected[record.name].river);
            expect(a.sameColorPairs, `${record.name} 同色相邻`).toEqual([]);
            expect(a.riverComponents.length, `${record.name} 河网连通段`).toBe(expected[record.name].riverComps);
            expect(a.terrainSpread, `${record.name} 7色极差`).toBe(expected[record.name].spread);

            // 锁定当前河道重排 7 色时保持版图外 "." 轮廓不变
            const recolored = generateRandomMap({
                size: record.size,
                variant: "base",
                fixedRiverRows: record.rows,
                seed: `recolor-${record.name}`,
            });
            expect(validateMapRecord(recolored.record).ok).toBe(true);
            expect(recolored.analysis.landCount).toBe(expected[record.name].land);
            expect(recolored.analysis.riverCount).toBe(expected[record.name].river);

            // 可正常在引擎里建局并拿到合法动作
            const def = mapRecordToDef(record);
            const state = createGame({ playerCount: 3, mapId: def.id, customMap: def, setupMode: { kind: "sets" } }, `tm-${record.name}`);
            expect(invariantErrors(state)).toEqual([]);
            expect(getLegalMoves(state, state.pending[0]?.seat ?? state.turn?.seat ?? 0).length).toBeGreaterThan(0);
        }
    });
});
