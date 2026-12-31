// 内置民间派系（野牛族、熔岩族、改造家）搬到派系工坊（src/builtinFactions.ts，M7-3 起）：每个测试用自己的一份内存存档、自己的一个临时贴图文件夹
import { describe, it, expect, afterAll } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { factionDef, factionModule } from "@aoi/engine/aoi";
import { BUILTIN_RECORDS, recordId, registerRecord, validateRecord, type FactionRecord } from "@aoi/community";
import "../src/community.js";
import { BUILTIN_AUTHOR, BUILTIN_MOVED, builtinMovedKey, moveBuiltinFactions } from "../src/builtinFactions.js";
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
    it("已搬过的老内置派系仍用 legacy 复合积木且未被改动时，启动自动无损升级为原子化新版（旧编号保留供回放）", () => {
        const store = new GameStore(":memory:");
        const dir = artDir(Object.fromEntries(BUILTIN_RECORDS.map(({ from }) => [`${from}.webp`, WEBP])));
        moveBuiltinFactions(store, [dir]);
        const pandaNow = store.listFactions().find((f) => (f.record as FactionRecord).name === "熊猫人")!;
        store.deleteFaction(pandaNow.id);
        const legacyPanda: FactionRecord = {
            v: 1, name: "熊猫人", art: (pandaNow.record as FactionRecord).art,
            start: { books: 2 }, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "panda", params: {} }], template: null,
        };
        const legacyId = recordId(legacyPanda);
        store.saveFaction(legacyId, legacyPanda, BUILTIN_AUTHOR);
        store.setFactionAdopted(legacyId, true);

        const upgraded = moveBuiltinFactions(store, [dir]);
        expect(upgraded.moved).toBe(true);
        expect(upgraded.factions.map((f) => f.name)).toEqual(["熊猫人"]);
        const latest = store.listFactions().find((f) => (f.record as FactionRecord).name === "熊猫人")!;
        expect(latest.id).not.toBe(legacyId);
        expect(latest.adopted).toBe(true);
        expect((latest.record as FactionRecord).art).toEqual(legacyPanda.art);
        expect((latest.record as FactionRecord).abilities.map((a) => a.item)).toEqual([
            "neutralInnovationBonus", "passPerNeutralGain", "startNeutralInnovation",
        ]);
        // 旧编号仍可读取供历史对局回放
        expect(store.getFaction(legacyId)?.supersededBy).toBe(latest.id);
        // 再启动不再重复升级
        expect(moveBuiltinFactions(store, [dir]).moved).toBe(false);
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
