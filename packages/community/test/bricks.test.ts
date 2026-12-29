// 代码积木（M7-3）：清单里 "code" 的项和 src/bricks/ 里的代码对得上；三个修正项、开局变体"最后放宫殿"各自摆一个局面看效果。
import { afterAll, describe, expect, it } from "vitest";
import {
    ALL_FACTION_IDS, STRUCTURE_POWER, clearFactions, diyFactionsOf, factionDef, structurePower,
    type Applied, type FactionId, type GameState, type Move, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import {
    ABILITY_CATEGORIES, ABILITY_FILES, CATALOG, CODE_BRICKS, OFFICIAL_POWER, SETUP_VARIANTS, assemble, categoryOf, defToRecord, defaultParams, emptyRecord, recordId, recordToModule, registerRecord,
    sha256, validateRecord,
    type FactionRecord, type ModulePart,
} from "../src/index.ts";
import { scene, seatOf, setsGame } from "./helpers.ts";

afterAll(() => clearFactions());

const item = (key: string) => CATALOG.find((i) => i.key === key)!;
/** 一个白板派系，加上几项能力 */
const record = (name: string, abilities: FactionRecord["abilities"], setup: FactionRecord["setup"] = null): FactionRecord =>
    ({ ...emptyRecord(name), setup, abilities });

describe("清单和代码对得上", () => {
    it("清单里每一项 code 积木都有代码，代码也都在清单里", () => {
        const code = CATALOG.filter((i) => i.kind === "code").map((i) => i.key).sort();
        expect(Object.keys(CODE_BRICKS).sort()).toEqual(code);
    });
    it("清单里每一项都归了类（派系工坊按分类列）；每一类至少有一项", () => {
        const keys = new Set(ABILITY_CATEGORIES.map((c) => c.key));
        for (const item of CATALOG) expect(keys.has(categoryOf(item)), item.key).toBe(true);
        // 网站自带的积木里，归在“行动”类的只有这几项：防着自带的积木归错了类。
        // 能力文件（src/abilities/）的类别是文件里自己写的，投稿的多半是新的特殊行动，不在这张名单里（12-18：两份投稿的 PR 因为这条挂了）
        const fromFiles = new Set(ABILITY_FILES.map((file) => file.key));
        const actions = ["special", "powerAction", "powerActionCoins", "scienceBonusAction", "bookAction", "occupiedActions", "toolBridge", "specialPick", "specialRefill"];
        expect(CATALOG.filter((i) => !fromFiles.has(i.key) && categoryOf(i) === "action" && !actions.includes(i.key))).toEqual([]);
        for (const c of ABILITY_CATEGORIES) expect(CATALOG.some((i) => categoryOf(i) === c.key), c.key).toBe(true);
    });
    it("清单里的名字不重复", () => {
        expect(new Set(CATALOG.map((i) => i.key)).size).toBe(CATALOG.length);
    });
    it("“建筑能量值”的默认值就是官方的能量值", () => {
        for (const [type, n] of Object.entries(OFFICIAL_POWER)) expect(STRUCTURE_POWER[type as StructureType], type).toBe(n);
    });
    it("以前存的派系编号不变：官方派系各版本复制出来的 64 份记录，编号和加积木之前（M7-2 第 4 步）算的一样", () => {
        const rules = [{}, { enhanced: true }, { diyBalance: true, diyTiles: true }, { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: false, pyc: true }) }];
        const ids: string[] = [];
        for (const id of ALL_FACTION_IDS) {
            for (const r of rules) {
                // 12-15：DIY@洛瑞 的蜥蜴多了一项 cityHomeWorkshop（组城二选一）。
                // 12-27：DIY@洛瑞 的魔术师改为与 DIY@pyc 一致（occupiedActions），DIY@pyc 的机械人改为与 DIY@洛瑞 一致（开局 1 解锁）。
                // 以前复制的是改动前的那一份，这里照改动前的算，确保其余 60+ 份与编号算法完全不变
                const raw = factionDef(id, r);
                const { cityHomeWorkshop: _added, ...rest } = raw;
                let def = rest;
                if (id === "illusionists" && "diyBalance" in r && r.diyBalance === true && !("diyFactions" in r)) {
                    const { occupiedActions: _occ, ...noOcc } = def;
                    def = { ...noOcc, powerAction: { ...def.powerAction!, anyOccupied: true } };
                } else if (id === "mechas" && "diyFactions" in r && r.diyFactions !== undefined) {
                    def = { ...def, start: {} };
                }
                const copy = defToRecord(def, "复制品");
                if (copy !== null) ids.push(recordId(copy));
            }
        }
        expect(ids).toHaveLength(64);
        // 这个数是在 M7-2 第 4 步的代码上算的
        expect(sha256(ids.join(","))).toBe("1b313f06defcb96a0aee6e87a3ef926894aaffb298e35eb80629b6daa8c4be84");
    });
    it("12-15 加的“组成城市时，把一座工坊放到任意一个空的家园地形格上”：现在复制 DIY@洛瑞 的蜥蜴带这一项，编号和以前复制的不一样", () => {
        const now = factionDef("lizards", { diyBalance: true, diyTiles: true });
        const { cityHomeWorkshop: _added, ...old } = now;
        expect(now.cityHomeWorkshop).toBe(true);
        const copy = defToRecord(now, "复制品")!;
        expect(copy.abilities.map((a) => a.item)).toEqual(["city", "cityHomeWorkshop"]);
        expect(recordId(copy)).not.toBe(recordId(defToRecord(old, "复制品")!));
        // 官方、DIY@pyc 的蜥蜴没有这一项
        expect(factionDef("lizards").cityHomeWorkshop).toBeUndefined();
        expect(factionDef("lizards", { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: false, pyc: true }) }).cityHomeWorkshop).toBeUndefined();
    });
    it("开局变体多了“最后放宫殿”", () => {
        expect(SETUP_VARIANTS).toContain("palace");
        expect(validateRecord(record("熔岩", [], "palace"))).toEqual([]);
    });
});

describe("拼模块", () => {
    it("改同一个数的两块，后一块拿前一块改过的数接着改；说明按顺序接起来", () => {
        const a: ModulePart = { lines: ["甲"], modify: { cityMinBuildings: (n) => n - 1 } };
        const b: ModulePart = { lines: ["乙"], modify: { cityMinBuildings: (n) => n * 10 } };
        const out = assemble([a, b]);
        expect(out.lines).toEqual(["甲", "乙"]);
        expect(out.modify!.cityMinBuildings!(4, {} as never)).toBe(30);
    });
    it("afterMove 一块一块按顺序做，事件都收起来", () => {
        const step = (text: string): ModulePart => ({
            afterMove: (state, seat) => ({ state: { ...state, version: state.version + 1 }, events: [{ type: "faction", seat, text }] }),
        });
        const out = assemble([step("一"), step("二")]);
        const state = { version: 5 } as GameState;
        const result = out.afterMove!(state, 0, { actor: 0, move: { t: "pass" } as Move, events: [] });
        expect(result.state.version).toBe(7);
        expect(result.events.map((e) => (e as { text: string }).text)).toEqual(["一", "二"]);
    });
    it("两块用同一个决策 key、两个开局变体，都拼不起来", () => {
        const d = { title: "x", choices: () => [], apply: (state: GameState) => ({ state, events: [] }) };
        expect(() => assemble([{ decisions: { k: d } }, { decisions: { k: d } }])).toThrow();
        expect(() => assemble([{ setup: { main: [] } }, { setup: { main: [] } }])).toThrow();
    });
    it("没有代码积木的派系，模块里不多出任何钩子（和 M7-2 一样）", () => {
        const module = recordToModule(record("白板", [{ item: "income", params: { gain: { coins: 1 } } }]));
        expect(Object.keys(module).sort()).toEqual(["def", "text"]);
        expect(module.text.lines).toEqual([]);
    });
});

describe("建筑能量值", () => {
    it("每种都和官方一样不行；越界不行", () => {
        expect(validateRecord(record("x", [{ item: "buildingPower", params: defaultParams(item("buildingPower")) }]))).toHaveLength(1);
        expect(validateRecord(record("x", [{ item: "buildingPower", params: { ...defaultParams(item("buildingPower")), workshop: 5 } }]))).toHaveLength(1);
    });
    it("工坊 2、行会 3：自己的（中立的也算、带附楼再 +1）照新的数；别人的不变", () => {
        const id = registerRecord(record("能量", [{ item: "buildingPower", params: { ...defaultParams(item("buildingPower")), workshop: 2, guild: 3 } }]));
        const state = setsGame([id, "goblins"]);
        const me = seatOf(state, id);
        const other = seatOf(state, "goblins");
        const power = (owner: Seat, type: StructureType, extra: { neutral?: boolean; annex?: boolean } = {}) =>
            structurePower({ owner, type, neutral: extra.neutral ?? false, annex: extra.annex ?? false, city: null }, state);
        expect(power(me, "workshop")).toBe(2);
        expect(power(me, "workshop", { annex: true })).toBe(3);
        expect(power(me, "workshop", { neutral: true })).toBe(2);
        expect(power(me, "guild")).toBe(3);
        expect(power(me, "school")).toBe(2);
        expect(power(me, "palace")).toBe(3);
        expect(power(me, "tower")).toBe(STRUCTURE_POWER.tower);
        expect(power(other, "workshop")).toBe(1);
        expect(power(other, "guild")).toBe(2);
        expect(recordToModule(record("能量", [{ item: "buildingPower", params: { ...defaultParams(item("buildingPower")), workshop: 2, guild: 3 } }])).text.lines)
            .toEqual(["你的工坊算 2 点、行会算 3 点能量值（中立的也算，带附楼的再 +1）：组城、吸能、按能量值算分的板块都用这个数"]);
    });
});

let ROW: string[] = [];
/** 摆好局面走一步（helpers.ts 的 scene），顺便记下这次用的 4 格 */
function setUp(faction: FactionId, types: StructureType[], move: (seat: Seat) => Move, bridgeAt?: string): { before: GameState; after: Applied; seat: Seat } {
    return scene(faction, types, (seat, row) => { ROW = row; return move(seat); }, { bridgeAt });
}
const citiesOf = (state: GameState, seat: Seat) => state.cities.filter((c) => c.owner === seat).length;

describe("组城最少几座", () => {
    // 宫殿 3、学校 2、工坊升行会 2：3 座 7 点
    const upgrade = () => ({ t: "upgrade" as const, hex: ROW[2], to: "guild" as const });
    it("3 座：官方要 4 座，组不成；选了这一项组成", () => {
        const official = setUp("goblins", ["palace", "school", "workshop"], upgrade);
        expect(citiesOf(official.after.state, official.seat)).toBe(0);
        const id = registerRecord(record("三座", [{ item: "cityMin", params: { n: 3 } }]));
        const { after, seat } = setUp(id, ["palace", "school", "workshop"], upgrade);
        expect(citiesOf(after.state, seat)).toBe(1);
        expect(after.events).toContainEqual(expect.objectContaining({ type: "cityFounded", seat }));
    });
    it("2 座（配上建筑能量值：宫殿 4、大学 4）：宫殿和学校升的大学两座就组成；只改能量值不改座数时，有大学还是要 3 座", () => {
        const power = { item: "buildingPower", params: { ...defaultParams(item("buildingPower")), university: 4, palace: 4 } };
        const toUni = () => ({ t: "upgrade" as const, hex: ROW[1], to: "university" as const });
        const only = registerRecord(record("只改能量", [power]));
        const a = setUp(only, ["palace", "school"], toUni);
        expect(citiesOf(a.after.state, a.seat)).toBe(0);
        const both = registerRecord(record("两座", [power, { item: "cityMin", params: { n: 2 } }]));
        const b = setUp(both, ["palace", "school"], toUni);
        expect(citiesOf(b.after.state, b.seat)).toBe(1);
    });
});

describe("组城时桥算几座、几点", () => {
    // 宫殿 3、学校 2、新建工坊 1：3 座 6 点；第 2 格连着一座桥
    const build = () => ({ t: "terraformAndBuild" as const, hex: ROW[2], spades: 0, build: true });
    it("没有这一项：组不成", () => {
        const id = registerRecord(record("没有桥", []));
        const { after, seat } = setUp(id, ["palace", "school"], build, ROW[1]);
        expect(citiesOf(after.state, seat)).toBe(0);
    });
    it("桥算 1 座 1 点：4 座 7 点，组成", () => {
        const id = registerRecord(record("桥一一", [{ item: "cityBridges", params: { count: 1, power: 1 } }]));
        const { after, seat } = setUp(id, ["palace", "school"], build, ROW[1]);
        expect(citiesOf(after.state, seat)).toBe(1);
    });
    it("只算座数、只算点数：都差一样，组不成", () => {
        for (const params of [{ count: 1, power: 0 }, { count: 0, power: 1 }]) {
            const id = registerRecord(record("桥半", [{ item: "cityBridges", params }]));
            const { after, seat } = setUp(id, ["palace", "school"], build, ROW[1]);
            expect(citiesOf(after.state, seat), JSON.stringify(params)).toBe(0);
        }
    });
    it("两样都是 0 不行", () => {
        expect(validateRecord(record("x", [{ item: "cityBridges", params: { count: 0, power: 0 } }]))).toHaveLength(1);
    });
});
