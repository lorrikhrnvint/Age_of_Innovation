// 内置民间派系（野牛族、熔岩族、改造家）搬到派系工坊（src/builtinFactions.ts，M7-3 起）：每个测试用自己的一份内存存档、自己的一个临时贴图文件夹
import { describe, it, expect, afterAll } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { factionDef, factionModule } from "@aoi/engine/aoi";
import { BUILTIN_RECORDS, recordId, registerRecord, validateRecord, type FactionRecord } from "@aoi/community";
import "../src/community.js";
import { BUILTIN_AUTHOR, BUILTIN_MOVED, builtinMovedKey, migrateRemovedAbilities, moveBuiltinFactions } from "../src/builtinFactions.js";
import { GameStore } from "../src/rooms/store.js";

const WEBP = Uint8Array.from([..."RIFF"].map((c) => c.charCodeAt(0)).concat([4, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0)), [9, 9]));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
/** 一个临时的贴图文件夹，里面放 files 写的图 */
function artDir(files: Record<string, Uint8Array>): string {
    const dir = mkdtempSync(join(tmpdir(), "aoi-art-"));
    dirs.push(dir);
    for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
    return dir;
}

describe("第一次启动：搬过来", () => {
    it("全部内置派系存进存档：收录、作者“内置”、带图、修改记录各一条“新建”", () => {
        const store = new GameStore(":memory:");
        const files: Record<string, Uint8Array> = Object.fromEntries(
            BUILTIN_RECORDS.map(({ from }) => [`${from}.${from === "c-lava" ? "png" : "webp"}`, from === "c-lava" ? PNG : WEBP]),
        );
        const dir = artDir(files);
        const report = moveBuiltinFactions(store, [dir]);
        expect(report.moved).toBe(true);
        expect(report.notes).toEqual([]);
        expect(report.factions.map((f) => [f.from, f.name, f.art])).toEqual(
            BUILTIN_RECORDS.map(({ from, record }) => [from, record.name, from === "c-lava" ? `${sha(PNG)}.png` : `${sha(WEBP)}.webp`]),
        );
        const list = store.listFactions();
        expect(list.map((f) => [f.id, f.author, f.adopted])).toEqual(report.factions.map((f) => [f.id, BUILTIN_AUTHOR, true]));
        expect(store.getArt(`${sha(WEBP)}.webp`)).toEqual(WEBP);
        expect(store.getArt(`${sha(PNG)}.png`)).toEqual(PNG);
        const log = store.listFactionLog(BUILTIN_RECORDS.length + 10);
        expect(log.map((e) => [e.action, e.by, e.name])).toEqual(
            [...BUILTIN_RECORDS].reverse().map(({ record }) => ["create", "内置", record.name]),
        );
        expect(store.getMeta(BUILTIN_MOVED)).not.toBeNull();
        for (const { from } of BUILTIN_RECORDS) expect(store.getMeta(builtinMovedKey(from))).not.toBeNull();
    });
    it("存进去的记录合法，编号就是内容算出来的；人物位置和代码版一样；登记以后（有代码版的）和代码版的数值表一样", () => {
        const store = new GameStore(":memory:");
        moveBuiltinFactions(store, [artDir({ "c-bison.webp": WEBP })]);
        for (const [i, saved] of store.listFactions().entries()) {
            const record = saved.record as FactionRecord;
            expect(validateRecord(record)).toEqual([]);
            expect(recordId(record)).toBe(saved.id);
            const { from, avatar } = BUILTIN_RECORDS[i];
            if (record.art !== null) expect(record.art.avatar).toEqual(avatar);
            const id = registerRecord(record);
            if (factionModule(from) !== undefined) {
                expect(factionDef(id)).toEqual({ ...factionDef(from), id });
            }
        }
    });
});

describe("以后再启动", () => {
    it("不再搬：不多存、不多记", () => {
        const store = new GameStore(":memory:");
        const dir = artDir(Object.fromEntries(BUILTIN_RECORDS.map(({ from }) => [`${from}.webp`, WEBP])));
        moveBuiltinFactions(store, [dir]);
        const again = moveBuiltinFactions(store, [dir]);
        expect(again.moved).toBe(false);
        expect(store.listFactions()).toHaveLength(BUILTIN_RECORDS.length);
        expect(store.listFactionLog(BUILTIN_RECORDS.length + 10)).toHaveLength(BUILTIN_RECORDS.length);
    });
    it("删了以后再启动：不会回来（问题 8）", () => {
        const store = new GameStore(":memory:");
        const dir = artDir({ "c-bison.webp": WEBP });
        const first = moveBuiltinFactions(store, [dir]);
        for (const f of first.factions) store.deleteFaction(f.id);
        expect(store.listFactions()).toEqual([]);
        expect(moveBuiltinFactions(store, [dir]).moved).toBe(false);
        expect(store.listFactions()).toEqual([]);
    });
    it("M7-3 老存档升级（以前只记过总标记 BUILTIN_MOVED）：只补搬新加的派系，不重搬野牛族、熔岩族；删掉以后也不会再回来", () => {
        const store = new GameStore(":memory:");
        store.setMeta(BUILTIN_MOVED, "2026-12-10T00:00:00.000Z");
        const dir = artDir({ "c-bison.webp": WEBP, "c-lava.png": PNG });
        const report = moveBuiltinFactions(store, [dir]);
        const expectedNew = BUILTIN_RECORDS.filter(({ from }) => from !== "c-bison" && from !== "c-lava");
        expect(report.moved).toBe(true);
        expect(report.factions.map((f) => [f.from, f.name, f.art])).toEqual(
            expectedNew.map(({ from, record }) => [from, record.name, null]),
        );
        expect(store.listFactions().map((f) => (f.record as FactionRecord).name)).toEqual(expectedNew.map(({ record }) => record.name));
        expect(moveBuiltinFactions(store, [dir]).moved).toBe(false);
        for (const f of report.factions) store.deleteFaction(f.id);
        expect(moveBuiltinFactions(store, [dir]).moved).toBe(false);
        expect(store.listFactions()).toEqual([]);
    });
    it("已搬过的老派系（含已被认领、修改作者或玩家自制）仍引用已下线旧积木时，启动自动无损升级并保留归属/作者/板图/收录状态", () => {
        const store = new GameStore(":memory:");
        const dir = artDir(Object.fromEntries(BUILTIN_RECORDS.map(({ from }) => [`${from}.webp`, WEBP])));
        moveBuiltinFactions(store, [dir]);
        const rangerNow = store.listFactions().find((f) => (f.record as FactionRecord).name === "游侠")!;
        store.deleteFaction(rangerNow.id);
        const oldRanger: FactionRecord = {
            v: 1, name: "游侠", art: (rangerNow.record as FactionRecord).art,
            start: {}, startScience: { medicine: 2 }, scienceChoices: 0, startAnnexes: 0, setup: "lateWorkshop",
            abilities: [{ item: "cityTileWorkshop", params: { startTile: true } }], template: null,
        };
        const oldRangerId = "u-1111111111111111";
        store.saveFaction(oldRangerId, oldRanger, "张三", undefined, { owner: "acc-zhang", adopted: true, readopt: false });

        // 另放一个未勾选开局城市片、且带自定义额外能力的玩家自制派系
        const customRanger: FactionRecord = {
            v: 1, name: "定制游侠", art: null,
            start: { coins: 2 }, startScience: { banking: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "cityTileWorkshop", params: { startTile: false } },
                { item: "income", params: { gain: { coins: 3 } } },
            ],
            template: null,
        };
        const customId = "u-2222222222222222";
        store.saveFaction(customId, customRanger, "李四", undefined, { owner: "acc-li", adopted: false, readopt: true });

        // 含额外收入合并的机械师变体 + 含开局资源合并的神学家变体
        const customMech: FactionRecord = {
            v: 1, name: "超频机械师", art: null,
            start: { tools: 1 }, startScience: { engineering: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "income", params: { gain: { coins: 7, tools: 1 } } },
                { item: "mechanic", params: {} },
            ],
            template: null,
        };
        const customMechId = "u-3333333333333333";
        store.saveFaction(customMechId, customMech, "王五", undefined, { owner: "acc-wang", adopted: true, readopt: false });

        const customTheo: FactionRecord = {
            v: 1, name: "大主教", art: null,
            start: { books: 1 }, startScience: { law: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "theologian", params: {} }],
            template: null,
        };
        const customTheoId = "u-4444444444444444";
        store.saveFaction(customTheoId, customTheo, "赵六", undefined, { owner: "acc-zhao", adopted: true, readopt: false });

        const upgraded = moveBuiltinFactions(store, [dir]);
        expect(upgraded.moved).toBe(true);
        expect(upgraded.notes).toEqual([]);
        expect(upgraded.factions.map((f) => f.name).sort()).toEqual(["大主教", "定制游侠", "游侠", "超频机械师"].sort());

        // 游侠：保留 owner、author、adopted、art，并正确拆为 startCityTile + cityTileFreeWorkshop
        const latestRanger = store.listFactions().find((f) => (f.record as FactionRecord).name === "游侠")!;
        expect(latestRanger.id).not.toBe(oldRangerId);
        expect(latestRanger.owner).toBe("acc-zhang");
        expect(latestRanger.author).toBe("张三");
        expect(latestRanger.adopted).toBe(true);
        expect(latestRanger.readopt).toBe(false);
        expect((latestRanger.record as FactionRecord).art).toEqual(oldRanger.art);
        expect((latestRanger.record as FactionRecord).abilities.map((a) => a.item)).toEqual([
            "cityTileFreeWorkshop", "startCityTile",
        ]);
        expect(store.getFaction(oldRangerId)?.supersededBy).toBe(latestRanger.id);

        // 定制游侠（startTile: false）：只保留 cityTileFreeWorkshop + 原有 income，不误加 startCityTile，保留 readopt
        const latestCustom = store.listFactions().find((f) => (f.record as FactionRecord).name === "定制游侠")!;
        expect(latestCustom.owner).toBe("acc-li");
        expect(latestCustom.author).toBe("李四");
        expect(latestCustom.adopted).toBe(false);
        expect(latestCustom.readopt).toBe(true);
        expect((latestCustom.record as FactionRecord).abilities).toEqual([
            { item: "income", params: { gain: { coins: 3 } } },
            { item: "cityTileFreeWorkshop", params: {} },
        ]);

        // 超频机械师：income 合并且金币按 GAIN_MAX(8) 截断
        const latestMech = store.listFactions().find((f) => (f.record as FactionRecord).name === "超频机械师")!;
        expect((latestMech.record as FactionRecord).abilities).toEqual([
            { item: "income", params: { gain: { coins: 8, power: 2, tools: 1 } } },
            { item: "riverTowerMove", params: {} },
            { item: "startRiverTower", params: {} },
        ]);

        // 大主教：开局资源叠加 scholars: 1, books: 2
        const latestTheo = store.listFactions().find((f) => (f.record as FactionRecord).name === "大主教")!;
        expect((latestTheo.record as FactionRecord).start).toEqual({ scholars: 1, books: 2 });
        expect((latestTheo.record as FactionRecord).abilities).toEqual([{ item: "theologianTrack", params: {} }]);

        // 全部迁移后的记录都合法且可登记
        for (const saved of [latestRanger, latestCustom, latestMech, latestTheo]) {
            const rec = saved.record as FactionRecord;
            expect(validateRecord(rec)).toEqual([]);
            expect(registerRecord(rec)).toBe(saved.id);
        }

        // 再启动不再重复升级
        expect(moveBuiltinFactions(store, [dir]).moved).toBe(false);
    });
    it("10 个已下线旧复合积木全部可无损迁移为合法原子化记录", () => {
        const legacyCases: { item: string; params: Record<string, unknown> }[] = [
            { item: "cityTileWorkshop", params: { startTile: true } },
            { item: "cityTileWorkshop", params: { startTile: false } },
            { item: "merfolk", params: {} },
            { item: "panda", params: {} },
            { item: "mechanic", params: {} },
            { item: "shapeshifter", params: {} },
            { item: "twinElf", params: {} },
            { item: "naturalist", params: {} },
            { item: "theologian", params: {} },
            { item: "waterfolk", params: {} },
            { item: "monk", params: {} },
        ];
        for (const legacy of legacyCases) {
            const raw: FactionRecord = {
                v: 1, name: `测试-${legacy.item}`.slice(0, 12), art: null,
                start: {}, startScience: { banking: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
                abilities: [legacy as { item: string; params: Record<string, never> }],
                template: null,
            };
            const migrated = migrateRemovedAbilities(raw);
            expect(migrated, legacy.item).not.toBeNull();
            expect(validateRecord(migrated!)).toEqual([]);
            expect(migrateRemovedAbilities(migrated!)).toBeNull();
        }
    });
});

describe("找不到图、图不对", () => {
    it("照样搬，先不带图；说明里写一句", () => {
        const store = new GameStore(":memory:");
        const report = moveBuiltinFactions(store, [artDir({})]);
        expect(report.factions.map((f) => f.art)).toEqual(BUILTIN_RECORDS.map(() => null));
        expect(report.notes).toHaveLength(BUILTIN_RECORDS.length);
        expect(store.listFactions().every((f) => (f.record as FactionRecord).art === null)).toBe(true);
        expect(store.countArt()).toBe(0);
    });
    it("不是图的文件不收", () => {
        const store = new GameStore(":memory:");
        const report = moveBuiltinFactions(store, [artDir({ "c-bison.webp": Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) })]);
        expect(report.factions[0].art).toBeNull();
        expect(report.notes[0]).toContain("不是 webp、png、jpg");
    });
    it("几个文件夹按顺序找：第一个没有就找第二个", () => {
        const store = new GameStore(":memory:");
        const dir2 = artDir(Object.fromEntries(BUILTIN_RECORDS.map(({ from }) => [`${from}.webp`, WEBP])));
        const report = moveBuiltinFactions(store, [artDir({}), dir2]);
        expect(report.factions.map((f) => f.art)).toEqual(BUILTIN_RECORDS.map(() => `${sha(WEBP)}.webp`));
        expect(store.countArt()).toBe(1); // 共用同一张图，只存一份
    });
});

describe("搬到一半出错", () => {
    it("整个撤回，不记“搬过了”，下次再搬", () => {
        const store = new GameStore(":memory:");
        const original = store.setFactionAdopted.bind(store);
        let calls = 0;
        store.setFactionAdopted = (id, adopted) => {
            if (++calls === 2) throw new Error("模拟出错");
            return original(id, adopted);
        };
        expect(() => moveBuiltinFactions(store, [artDir({ "c-bison.webp": WEBP })])).toThrow("模拟出错");
        expect(store.listFactions()).toEqual([]);
        expect(store.listFactionLog(10)).toEqual([]);
        expect(store.getMeta(BUILTIN_MOVED)).toBeNull();
        for (const { from } of BUILTIN_RECORDS) expect(store.getMeta(builtinMovedKey(from))).toBeNull();
        store.setFactionAdopted = original;
        expect(moveBuiltinFactions(store, [artDir({})]).factions).toHaveLength(BUILTIN_RECORDS.length);
    });
});
