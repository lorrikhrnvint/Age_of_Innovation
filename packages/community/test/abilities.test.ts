// M7-5 第 1 步：能力文件（src/abilities/）都要过的检查，和检查、加载、登记这几段自己的测试。
// 这里不测每项能力的规则（那在 scienceDown.test.ts 这些文件里），只测"这个文件的写法合不合规矩"：
// 放进一个新的能力文件，它自动进这里的检查。
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
    ABILITY_CATEGORIES, ABILITY_FILES, ABILITY_SOURCE_MAX, CATALOG, CODE_BRICKS, KIT, abilityProblems, catalogItem, categoryOf, defaultParams,
    loadAbility, registerAbility, sourceProblems,
    type AbilityFile, type CatalogItem,
} from "../src/index.ts";

const DIR = new URL("../src/abilities/", import.meta.url);
/** 目录里的能力文件（.js），按名字排 */
const NAMES = readdirSync(DIR).filter((file) => file.endsWith(".js")).map((file) => file.slice(0, -3)).sort();
const textOf = (name: string) => readFileSync(new URL(`${name}.js`, DIR), "utf8");

/** 一项能力里不是函数的那几样（比两份是不是一样用） */
const plain = (file: AbilityFile) => JSON.parse(JSON.stringify(file)) as unknown;
const linesOf = (file: AbilityFile) => file.brick(defaultParams({ params: file.params } as CatalogItem)).lines;

describe("目录里的能力文件", () => {
    it("都登记了：登记表（npm run gen 生成的）和目录里的文件对得上，名字就是文件名", () => {
        expect(NAMES.length).toBeGreaterThan(0);
        expect(ABILITY_FILES.map((file) => file.key)).toEqual(NAMES);
    });
    for (const name of NAMES) {
        it(`${name}：文字里没有不该有的字样，交出来的东西合规矩`, () => {
            expect(sourceProblems(textOf(name))).toEqual([]);
            expect(abilityProblems(ABILITY_FILES.find((file) => file.key === name))).toEqual([]);
        });
        it(`${name}：把文件的文字照"上传"的办法加载，和仓库里直接引用的是同一项能力`, async () => {
            const loaded = await loadAbility(textOf(name));
            expect(loaded.problems).toEqual([]);
            const mine = ABILITY_FILES.find((file) => file.key === name)!;
            expect(plain(loaded.file!)).toEqual(plain(mine));
            expect(linesOf(loaded.file!)).toEqual(linesOf(mine));
        });
        it(`${name}：在能力清单里，有代码，归了类`, () => {
            const item = catalogItem(name);
            expect(item?.kind).toBe("code");
            expect(typeof CODE_BRICKS[name]).toBe("function");
            expect(categoryOf(item!)).toBe(ABILITY_FILES.find((file) => file.key === name)!.category);
            expect(ABILITY_CATEGORIES.some((c) => c.key === categoryOf(item!))).toBe(true);
        });
    }
    it("排在清单原来的项后面，自己按名字排（加一个新文件，原来几项的先后不变）", () => {
        const keys = CATALOG.map((item) => item.key);
        const first = keys.indexOf(NAMES[0]);
        expect(keys.slice(first)).toEqual(NAMES);
        expect(keys.slice(0, first).some((key) => NAMES.includes(key))).toBe(false);
    });
});

/** 一个最小的、合规矩的能力文件 */
const GOOD = `
// 类型写在注释里，里面可以有 import("./kit.js") 这样的字样
/** @param {import("./kit.js").Kit} kit */
export default function ability(kit) {
    return {
        key: "testGood", label: "测试用", from: "测试", category: "science",
        params: [{ key: "n", label: "几", kind: "int", min: 1, max: 3, default: 2 }],
        brick(params) { return { lines: ["测试 " + (Number(params.n) + kit.version)] }; },
    };
}`;

describe("文件的文字（sourceProblems）", () => {
    it("合规矩的没有问题；注释里的字样不算", () => {
        expect(sourceProblems(GOOD)).toEqual([]);
        expect(sourceProblems(`${GOOD}\n// fetch、window、Date 写在注释里没关系\n/* import x from 'y' */`)).toEqual([]);
    });
    const bad: [string, string, string][] = [
        ["引用别的文件", `import { x } from './x.js';\n${GOOD}`, "import"],
        ["运行时再引用", GOOD.replace("return {", "import('./x.js'); return {"), "import"],
        ["require", GOOD.replace("return {", "require('fs'); return {"), "require"],
        ["碰网页", GOOD.replace("return {", "window.x = 1; return {"), "网页"],
        ["读存的东西", GOOD.replace("return {", "localStorage.getItem('a'); return {"), "localStorage"],
        ["发请求", GOOD.replace("return {", "fetch('/api'); return {"), "网络"],
        ["读时间", GOOD.replace("return {", "const t = Date.now(); return {"), "时间"],
        ["用随机数", GOOD.replace("return {", "const r = Math.random(); return {"), "随机数"],
        ["等", GOOD.replace("brick(params) {", "async brick(params) {"), "当场"],
        ["eval", GOOD.replace("return {", "eval('1'); return {"), "eval"],
        ["多 export 了别的", `${GOOD}\nexport const other = 1;`, "不要再 export"],
        ["没有 export default", GOOD.replace("export default function", "function"), "export default"],
    ];
    for (const [name, code, word] of bad) {
        it(`查得出：${name}`, () => {
            expect(sourceProblems(code).join("；")).toContain(word);
        });
    }
    it("太大的不收", () => {
        expect(sourceProblems(`${GOOD}\n// ${"字".repeat(ABILITY_SOURCE_MAX / 3 + 1)}`).join()).toContain("太大");
    });
});

describe("交出来的东西（abilityProblems）", () => {
    const good = (): AbilityFile => ({
        key: "testGood", label: "测试用", from: "测试", category: "science",
        params: [{ key: "n", label: "几", kind: "int", min: 1, max: 3, default: 2 }],
        brick: () => ({ lines: ["测试"] }),
    });
    it("合规矩的没有问题", () => {
        expect(abilityProblems(good())).toEqual([]);
    });
    const bad: [string, unknown, string][] = [
        ["不是一个对象", 1, "要返回"],
        ["名字用了连字符", { ...good(), key: "test-good" }, "名字（key）"],
        ["名字大写开头", { ...good(), key: "TestGood" }, "名字（key）"],
        ["没写表单里的那句话", { ...good(), label: "" }, "label"],
        ["没写出自哪", { ...good(), from: undefined }, "from"],
        ["归的类不存在", { ...good(), category: "magic" }, "category"],
        ["多了不认识的东西", { ...good(), extra: 1 }, "不认识“extra”"],
        ["参数表不是列表", { ...good(), params: {} }, "参数表"],
        ["参数重名", { ...good(), params: [good().params[0], good().params[0]] }, "不能重复"],
        ["整数的范围写反了", { ...good(), params: [{ key: "n", label: "几", kind: "int", min: 3, max: 1, default: 2 }] }, "min ≤ default ≤ max"],
        ["默认值不在范围里", { ...good(), params: [{ key: "n", label: "几", kind: "int", min: 1, max: 3, default: 5 }] }, "min ≤ default ≤ max"],
        ["参数的种类不认识", { ...good(), params: [{ key: "n", label: "几", kind: "text" }] }, "kind"],
        ["下拉的默认值不在选项里", { ...good(), params: [{ key: "w", label: "哪个", kind: "pick", options: [{ value: "a", label: "甲" }, { value: "b", label: "乙" }], default: "c" }] }, "default"],
        ["一份资源里有不认识的资源", { ...good(), params: [{ key: "g", label: "得到", kind: "bundle", max: { gold: 3 } }] }, "max"],
        ["没有 brick", { ...good(), brick: undefined }, "brick"],
        ["brick 出错", { ...good(), brick: () => { throw new Error("写错了"); } }, "写错了"],
        ["没有能力说明", { ...good(), brick: () => ({}) }, "lines"],
        ["改开局摆放", { ...good(), brick: () => ({ lines: ["x"], setup: { main: [] } }) }, "开局摆放"],
        ["改引擎不认识的数", { ...good(), brick: () => ({ lines: ["x"], modify: { magic: () => 1 } }) }, "magic"],
        ["专属行动少了 apply", { ...good(), brick: () => ({ lines: ["x"], actions: { testGood: { list: () => null } } }) }, "actions.testGood"],
        ["专属决定没有标题", { ...good(), brick: () => ({ lines: ["x"], decisions: { testGood: { choices: () => [], apply: () => null } } }) }, "decisions.testGood"],
        ["repeat 写得不全", { ...good(), repeat: { max: 3 } }, "repeat"],
        ["groups 里的名字不在参数表里", { ...good(), groups: { keys: [["x"]], shown: 1 } }, "groups"],
    ];
    for (const [name, file, word] of bad) {
        it(`查得出：${name}`, () => {
            expect(abilityProblems(file).join("；")).toContain(word);
        });
    }
});

describe("加载（loadAbility）", () => {
    it("合规矩的文字加载出来就是那项能力，工具箱传进去了", async () => {
        const loaded = await loadAbility(GOOD);
        expect(loaded.problems).toEqual([]);
        expect(loaded.file!.key).toBe("testGood");
        expect(loaded.file!.brick({ n: 2 }).lines).toEqual([`测试 ${2 + KIT.version}`]);
    });
    it("文字有不该有的字样：不运行，直接说哪里不对", async () => {
        const loaded = await loadAbility(GOOD.replace("return {", "fetch('/api'); return {"));
        expect(loaded.file).toBeNull();
        expect(loaded.problems.join()).toContain("网络");
    });
    it("写坏了运行不了的：说运行不了", async () => {
        const loaded = await loadAbility(GOOD.replace("return {", "return {{"));
        expect(loaded.file).toBeNull();
        expect(loaded.problems.join()).toContain("运行不了");
    });
    it("运行得了、交出来的东西不合规矩的：不收", async () => {
        const loaded = await loadAbility(GOOD.replace('key: "testGood"', 'key: "test-good"'));
        expect(loaded.file).toBeNull();
        expect(loaded.problems.join()).toContain("名字（key）");
    });
    it("工具箱是冻住的：能力文件改不了它", () => {
        expect(Object.isFrozen(KIT)).toBe(true);
        for (const part of [KIT.science, KIT.effect, KIT.special, KIT.ext]) expect(Object.isFrozen(part)).toBe(true);
    });
    it("工具箱里的“效果”（M7-4 的效果 v2）：参数表、取出来、写成一句话", () => {
        expect(KIT.effect.params("get", "得到：").map((spec) => spec.key)).toEqual(["getGain", "getAnnexes", "getLevels", "getOneLevels", "getSpades", "getCompetency"]);
        const filled = { getGain: { coins: 2 }, getAnnexes: 0, getLevels: 0, getOneLevels: 3, getSpades: 0, getCompetency: "none" };
        expect(KIT.effect.isEmptyParams(filled, "get")).toBe(false);
        expect(KIT.effect.isEmptyParams({ getGain: {} }, "get")).toBe(true);
        expect(KIT.effect.describe(KIT.effect.of(filled, "get"))).toBe("2 金币、一门学科前进 3 级");
        expect(KIT.effect.describeGain({ coins: 3, tools: 1 })).toBe("3 金币、1 工具");
        expect(KIT.effect.toEngineBundle({ books: 1, vp: 2 })).toEqual({ vp: 2, books: { gray: 1 } });
    });
    it("上传的文件里用工具箱的“效果”：参数表照它生成，说明照填的写", async () => {
        const loaded = await loadAbility(`
export default function ability(kit) {
    return {
        key: "testEffect", label: "测试用", from: "测试", category: "science",
        params: [...kit.effect.params("get", "得到：")],
        check: (params) => (kit.effect.isEmptyParams(params, "get") ? "至少要得到一样东西" : null),
        brick(params) { return { lines: ["得到 " + kit.effect.describe(kit.effect.of(params, "get"))] }; },
    };
}`);
        expect(loaded.problems).toEqual([]);
        expect(loaded.file!.params).toHaveLength(6);
        expect(loaded.file!.check!({ getGain: {} }, { setup: null })).toBe("至少要得到一样东西");
        expect(loaded.file!.brick({ getGain: { tools: 2 }, getSpades: 1 }).lines).toEqual(["得到 2 工具、1 把免费铲子（在自己的回合里拿到的可以接着建工坊）"]);
    });
});

// 放在最后：这一组往清单里登记了测试用的项（只影响这个测试文件自己的那一份清单）
describe("登记（registerAbility）", () => {
    const file = (key: string, line: string): AbilityFile => ({ key, label: "测试用", from: "测试", category: "science", params: [], brick: () => ({ lines: [line] }) });
    it("不合规矩的登记不了", () => {
        expect(() => registerAbility({ ...file("aTest", "x"), key: "a-test" })).toThrow("不合格");
    });
    it("和清单里原来写的项重名登记不了", () => {
        expect(() => registerAbility(file("special", "x"))).toThrow("已经有");
    });
    it("登记以后清单里有、有代码、归了类；按名字排在能力文件那一段里", () => {
        const before = CATALOG.map((item) => item.key);
        registerAbility(file("aTest", "第一版"));
        expect(catalogItem("aTest")?.kind).toBe("code");
        expect(CODE_BRICKS.aTest({}).lines).toEqual(["第一版"]);
        expect(categoryOf(catalogItem("aTest")!)).toBe("science");
        // "aTest" 排在别的能力文件前面，清单原来的项后面
        const first = before.indexOf(NAMES[0]);
        expect(CATALOG.map((item) => item.key)).toEqual([...before.slice(0, first), "aTest", ...before.slice(first)]);
    });
    it("同一个名字再登记一次是换成新的，不会变成两项", () => {
        const count = CATALOG.length;
        registerAbility(file("aTest", "第二版"));
        expect(CATALOG).toHaveLength(count);
        expect(CODE_BRICKS.aTest({}).lines).toEqual(["第二版"]);
    });
});
