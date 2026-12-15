// M7-5 第 4 步：网页上"试跑"一项上传的能力要用到的几段——登记成试跑的、拿掉、不运行代码查名字、
// 照参数表拼派系来试、检查一份文字（checkAbilityCode，网页的后台线程里调的就是它）。
// 用来试的文件：仓库里的范例改个名字（网页上"复制一份来改"做的事），和几份故意写坏的。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { factionModule, registerFaction, type FactionModule } from "@aoi/engine/aoi";
import {
    ABILITY_FILES, CATALOG, CODE_BRICKS, TEXTS_LIMITS, abilityKeyOf, abilityNameProblems, acceptFaction, catalogItem, checkAbilityCode, countAbilityTexts,
    emptyAbilityTexts, emptyRecord, isTrialAbility, loadAbility, normalizeRecord, observeTexts, recordId, registerAbility, registerRecord, tidyAbilityTexts,
    trialAbilityKeys, trialRecords, unregisterAbility, validateRecord,
    type AbilityCheckOptions, type FactionRecord,
} from "../src/index.ts";
import { FULL } from "./helpers.ts";

const DIR = new URL("../src/abilities/", import.meta.url);
const textOf = (name: string) => readFileSync(new URL(`${name}.js`, DIR), "utf8");
/** 把一个范例文件改个名字 */
const renamed = (name: string, to: string) => textOf(name).replace(`key: "${name}"`, `key: "${to}"`);
const keys = () => CATALOG.map((item) => item.key);
/** 打得少一点：2 人、固定组合各一局，不做开局配对，拼 2 个派系 */
const QUICK: AbilityCheckOptions = {
    count: 2,
    full: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
    light: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
};
/** 一份最小的能力文件；body 是 brick 返回的东西里除了能力说明以外的部分 */
const file = (key: string, body: string, params = "[]") => `
export default function ability(kit) {
    return {
        key: "${key}", label: "测试用的能力", from: "测试", category: "science", params: ${params},
        brick(params) {
            return { lines: ["测试用的能力"], ${body} };
        },
    };
}`;
const withAbility = (key: string): FactionRecord => ({ ...emptyRecord("试"), abilities: [{ item: key, params: { levels: 1 } }] });

describe("登记成试跑的能力，再拿掉", () => {
    it("登记以后清单里多一项、有代码、带试跑的标记，用它的记录合法；拿掉以后清单、代码都和原来一样，记录不再合法", async () => {
        const before = keys();
        const loaded = await loadAbility(renamed("scholarExtra", "myScholarExtra"));
        expect(loaded.problems).toEqual([]);
        registerAbility(loaded.file!, { trial: true });
        expect(catalogItem("myScholarExtra")?.label).toBe(catalogItem("scholarExtra")!.label);
        expect(typeof CODE_BRICKS.myScholarExtra).toBe("function");
        expect(isTrialAbility("myScholarExtra")).toBe(true);
        expect(trialAbilityKeys()).toEqual(["myScholarExtra"]);
        expect(validateRecord(withAbility("myScholarExtra"))).toEqual([]);
        // 用了试跑能力的记录，编号和用仓库里那一项的不一样（服务器不认识这个名字）
        expect(recordId(normalizeRecord(withAbility("myScholarExtra")))).not.toBe(recordId(normalizeRecord(withAbility("scholarExtra"))));

        expect(unregisterAbility("myScholarExtra")).toBe(true);
        expect(keys()).toEqual(before);
        expect(CODE_BRICKS.myScholarExtra).toBeUndefined();
        expect(isTrialAbility("myScholarExtra")).toBe(false);
        expect(trialAbilityKeys()).toEqual([]);
        expect(validateRecord(withAbility("myScholarExtra")).length).toBeGreaterThan(0);
        expect(unregisterAbility("myScholarExtra")).toBe(false);
    });
    it("名字和清单里已有的一样不让登记成试跑的：原来写在清单里的、仓库里能力文件的都不行；它们也拿不掉", async () => {
        const repo = (await loadAbility(textOf("scholarExtra"))).file!;
        expect(() => registerAbility(repo, { trial: true })).toThrow("清单里已经有“scholarExtra”这一项");
        const builtIn = (await loadAbility(renamed("scholarExtra", "income"))).file!;
        expect(() => registerAbility(builtIn, { trial: true })).toThrow("清单里已经有“income”这一项");
        const before = keys();
        expect(unregisterAbility("scholarExtra")).toBe(false);
        expect(unregisterAbility("income")).toBe(false);
        expect(keys()).toEqual(before);
        expect(isTrialAbility("scholarExtra")).toBe(false);
    });
    it("同一个试跑的名字再登记一次是换新版", async () => {
        const first = (await loadAbility(renamed("scholarExtra", "myExtra"))).file!;
        const second = (await loadAbility(renamed("scholarExtra", "myExtra").replace('label: "派学者时', 'label: "新版：派学者时'))).file!;
        registerAbility(first, { trial: true });
        registerAbility(second, { trial: true });
        expect(catalogItem("myExtra")!.label).toContain("新版");
        expect(keys().filter((key) => key === "myExtra")).toHaveLength(1);
        expect(unregisterAbility("myExtra")).toBe(true);
    });
});

describe("不运行代码查名字", () => {
    it("从文字里找名字：仓库里每个文件找到的都是文件名；注释里写的不算；没写的找不到", () => {
        for (const ability of ABILITY_FILES) expect(abilityKeyOf(textOf(ability.key))).toBe(ability.key);
        expect(abilityKeyOf('// key: "inComment"\n/* key: "alsoComment" */\nexport default function a(kit) { return { key: \'realOne\' }; }')).toBe("realOne");
        expect(abilityKeyOf("export default function a(kit) { return {}; }")).toBeNull();
    });
    it("名字的规矩：小写字母开头、只用字母和数字、2~40 个字符；上传的文件名要和名字一样；不和清单里已有的重名", () => {
        const free = () => false;
        expect(abilityNameProblems("myAbility2", free)).toEqual([]);
        expect(abilityNameProblems("myAbility2", free, "myAbility2.js")).toEqual([]);
        expect(abilityNameProblems(null, free)[0]).toContain("没找到这项能力的名字");
        for (const bad of ["MyAbility", "a", "my_ability", "my-ability", "2fast", "能力", "a".repeat(41)]) {
            expect(abilityNameProblems(bad, free)[0], bad).toContain("不合规矩");
        }
        expect(abilityNameProblems("myAbility", free, "other.js")).toEqual(["文件名“other.js”要和里面写的名字一样：myAbility.js"]);
        expect(abilityNameProblems("scholarExtra", (key) => catalogItem(key) !== undefined)[0]).toContain("清单里已经有“scholarExtra”这一项");
    });
});

describe("照参数表拼派系来试", () => {
    for (const ability of ABILITY_FILES) {
        it(`${ability.key}：拼得出来，每一份都合法、互不一样；再拼一遍一模一样`, () => {
            const plan = trialRecords(ability.key);
            expect(plan.problem).toBeNull();
            expect(plan.records.length).toBeGreaterThan(0);
            expect(plan.records.length).toBeLessThanOrEqual(4);
            for (const trial of plan.records) expect(validateRecord(trial.record), trial.how).toEqual([]);
            const ids = plan.records.map((trial) => recordId(normalizeRecord(trial.record)));
            expect(new Set(ids).size).toBe(ids.length);
            expect(trialRecords(ability.key)).toEqual(plan);
        });
    }
    it("默认的参数不合法的项（“学科降级，换……”默认一样东西都不换）：跳过默认的，用别的取法", () => {
        const plan = trialRecords("scienceTrade");
        expect(plan.records[0].how).not.toBe("默认的参数");
        expect(plan.records.length).toBe(4);
    });
    it("没有参数的项只拼得出一份；清单里没有的名字、怎么填都不合法的项拼不出来，说明原因", async () => {
        expect(trialRecords("scienceIncomeNow").records.map((trial) => trial.how)).toEqual(["默认的参数"]);
        expect(trialRecords("nobody")).toEqual({ records: [], problem: "清单里没有“nobody”这一项" });
        const never = (await loadAbility(file("neverValid", "").replace('params: [],', 'params: [{ key: "n", label: "几个", kind: "int", min: 0, max: 3, default: 0 }], check: () => "怎么填都不行",'))).file!;
        registerAbility(never, { trial: true });
        const plan = trialRecords("neverValid");
        expect(plan.records).toEqual([]);
        expect(plan.problem).toContain("照参数表填了 4 种参数都不合法");
        expect(plan.problem).toContain("怎么填都不行");
        unregisterAbility("neverValid");
    });
});

describe("检查一份上传的能力文件", () => {
    it("范例改个名字：通过；报告里有这项能力、每个派系打了几局；查完清单里不留下它", async () => {
        const progress: string[] = [];
        const report = await checkAbilityCode(renamed("scienceSwap", "mySwap"), { ...QUICK, fileName: "mySwap.js", onProgress: (p) => progress.push(`${p.run}/${p.runs}`) });
        expect(report.problems).toEqual([]);
        expect(report.ability).toEqual({ key: "mySwap", label: catalogItem("scienceSwap")!.label, from: "御灵者（DIY）", category: "science" });
        expect(report.runs.map((run) => run.how)).toEqual(["默认的参数", "参数都取最小"]);
        for (const run of report.runs) {
            expect(run.errors).toEqual([]);
            expect(run.games).toBe(1);
            // 这项能力的专属行动列出来过（用了几次不一定）
            expect(Object.keys(run.used)).toContain("行动 scienceSwap");
        }
        expect(report.ok).toBe(true);
        expect(new Set(progress)).toEqual(new Set(["1/2", "2/2"]));
        expect(catalogItem("mySwap")).toBeUndefined();
        expect(trialAbilityKeys()).toEqual([]);
    }, 120_000);
    it("名字不对的不往下打：和清单里已有的重名、文件名和名字不一样", async () => {
        const same = await checkAbilityCode(textOf("scienceSwap"), QUICK);
        expect(same.ok).toBe(false);
        expect(same.problems[0]).toContain("清单里已经有“scienceSwap”这一项");
        expect(same.runs).toEqual([]);
        // 仓库里的那一项没被碰到
        expect(catalogItem("scienceSwap")).toBeDefined();
        expect(isTrialAbility("scienceSwap")).toBe(false);
        const named = await checkAbilityCode(renamed("scienceSwap", "mySwap"), { ...QUICK, fileName: "scienceSwap.js" });
        expect(named.problems).toEqual(["文件名“scienceSwap.js”要和里面写的名字一样：mySwap.js"]);
    });
    it("写坏的文件说得出哪里不对：缺东西、有 fetch、运行不了、想改开局摆放", async () => {
        const missing = await checkAbilityCode('export default function ability(kit) { return { key: "noBrick", label: "没有代码", from: "测试", category: "science", params: [] }; }', QUICK);
        expect(missing.ok).toBe(false);
        expect(missing.problems).toEqual(["要有 brick(params)：照填的参数生成这项能力"]);
        const net = await checkAbilityCode(file("usesFetch", 'afterMove: (state) => { fetch("/api/account"); return { state, events: [] }; }'), QUICK);
        expect(net.problems.join()).toContain("不能用网络和后台线程");
        const broken = await checkAbilityCode("export default function ability(kit) { return {", QUICK);
        expect(broken.problems[0]).toContain("这个文件运行不了");
        const setup = await checkAbilityCode(file("changesSetup", "setup: { main: [] }"), QUICK);
        expect(setup.problems).toEqual(["能力文件不能改开局摆放（setup）"]);
        for (const report of [missing, net, broken, setup]) expect(report.runs).toEqual([]);
    });
    it("会把游戏弄坏的能力：格式都对，打起来才出错，报告里写着是哪一局、第几步", async () => {
        // 每一步做完把自己的银行学科改成 13 级（学科最高 12 级）
        const bad = await checkAbilityCode(file("breaksScience",
            "afterMove: (state, seat) => ({ state: { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, science: { ...p.science, banking: 13 } } : p)) }, events: [] })"), QUICK);
        expect(bad.problems).toEqual([]);
        expect(bad.ok).toBe(false);
        expect(bad.runs).toHaveLength(1);
        expect(bad.runs[0].ok).toBe(false);
        expect(bad.runs[0].errors[0]).toMatch(/第 \d+ 步/);
        // 钩子里直接抛错
        const throws = await checkAbilityCode(file("throwsInHook", 'afterMove: () => { throw new Error("这里坏了"); }'), QUICK);
        expect(throws.ok).toBe(false);
        expect(throws.runs[0].errors.join()).toContain("这里坏了");
        expect(trialAbilityKeys()).toEqual([]);
    }, 120_000);
    it("只有某些参数才出错的：默认的参数通过，取最大的那一份报出来", async () => {
        const code = file("badWhenBig", "", '[{ key: "n", label: "几个", kind: "int", min: 1, max: 3, default: 1 }]')
            .replace("brick(params) {", 'brick(params) {\n            if (Number(params.n) > 2) throw new Error("n 太大了");');
        const report = await checkAbilityCode(code, { ...QUICK, count: 3 });
        expect(report.problems).toEqual([]);
        expect(report.runs.map((run) => [run.how, run.ok])).toEqual([["默认的参数", true], ["参数都取最大", false], ["参数随机取", true]]);
        expect(report.runs[1].errors).toEqual(["照这组参数生成能力时出错了：n 太大了"]);
        expect(report.ok).toBe(false);
    }, 120_000);
    it.runIf(FULL)("照网页上默认的打法查一遍（第一个派系 12 局加开局配对，别的各 6 局）：改名的“学科降级，换……”通过", async () => {
        const report = await checkAbilityCode(renamed("scienceTrade", "myTrade"));
        expect(report.problems).toEqual([]);
        expect(report.runs).toHaveLength(4);
        expect(report.runs.map((run) => run.games)).toEqual([12, 6, 6, 6]);
        expect(report.runs[0].openings).toBeGreaterThan(0);
        expect(report.ok).toBe(true);
    }, 600_000);
});

describe("检查时把这项能力让玩家看到的字收起来", () => {
    it("御灵者的特殊行动（改名）：能力说明、行动菜单的按钮（拼成“行动名：选法”）、玩家卡片上的那一行都收到了", async () => {
        const { texts, ok } = await checkAbilityCode(renamed("scienceSwap", "mySwap"), QUICK);
        expect(ok).toBe(true);
        // 两个拿来试的派系参数不一样（默认的降 1 升 3、最小的降 1 升 1），两句说明都在
        expect(texts.lines).toEqual([
            "派系特殊行动（每轮一次）：一门学科降 1 级，另一门学科升 3 级",
            "派系特殊行动（每轮一次）：一门学科降 1 级，另一门学科升 1 级",
        ]);
        expect(texts.actions.map((a) => [a.name, a.main])).toEqual([["scienceSwap", true]]);
        expect(texts.actions[0].labels).toContain("派系特殊行动：银行 −1，法律 +3");
        expect(texts.actions[0].labels).toContain("派系特殊行动：银行 −1，法律 +1");
        expect(texts.actions[0].labels.every((label) => label.startsWith("派系特殊行动："))).toBe(true);
        // 去掉了重复的
        expect(new Set(texts.actions[0].labels).size).toBe(texts.actions[0].labels.length);
        expect(texts.status).toEqual(expect.arrayContaining(["派系特殊行动：这一轮还能用", "派系特殊行动：这一轮用过了"]));
        expect(texts.decisions).toEqual([]);
        expect(countAbilityTexts(texts)).toBe(texts.lines.length + texts.actions[0].labels.length + texts.events.length + texts.status.length);
    }, 120_000);
    it("伪装者的特殊行动（改名）：两个决定的标题、出现过的选项、日志里的那一行", async () => {
        const { texts, ok } = await checkAbilityCode(renamed("scienceShift", "myShift"), QUICK);
        expect(ok).toBe(true);
        expect(texts.decisions.map((d) => d.key)).toEqual(["scienceShiftDown", "scienceShiftUp"]);
        const [down, up] = texts.decisions;
        // 标题里的“最多几格”跟着参数变，记的是第一次看到的那个派系的
        expect(down.title).toMatch(/^再降哪一门学科（一次最多降 \d 格；降几格就升几格，降过的学科不能升）$/);
        expect(up.title).toBe("升哪一门学科（这一次降过的学科不能升）");
        expect(down.choices).toEqual(expect.arrayContaining(["银行 −1", "不降了：已经降了 1 格，去升 1 格"]));
        expect(up.choices).toEqual(expect.arrayContaining(["银行 +1", "不升了（剩下 1 格作废）"]));
        expect(texts.actions[0].labels).toContain("派系特殊行动：银行 −1，接着再降或升别的");
        // 日志里的派系事件（升的时候选了“不升了”）
        expect(texts.events.some((text) => /^不升了，剩下 \d 格作废$/.test(text))).toBe(true);
    }, 120_000);
    it("没打起来的（文字、名字有问题）：一句都没有", async () => {
        const same = await checkAbilityCode(textOf("scienceSwap"), QUICK);
        expect(same.texts).toEqual(emptyAbilityTexts());
        const broken = await checkAbilityCode("export default function ability(kit) { return {", QUICK);
        expect(broken.texts).toEqual(emptyAbilityTexts());
    });
    it("包的那一层不改打出来的结果：同一个派系包不包，每一局走的步数、用了几次都一样", async () => {
        registerAbility((await loadAbility(renamed("scienceShift", "myShift2"))).file!, { trial: true });
        const record: FactionRecord = { ...emptyRecord("包一层"), startScience: { banking: 2, law: 2, engineering: 2, medicine: 2 }, abilities: [{ item: "myShift2", params: { max: 4, free: false } }] };
        const id = registerRecord(record);
        const plain = acceptFaction(id, { ...QUICK.full, seed: "observe" });
        const texts = emptyAbilityTexts();
        registerFaction(id, observeTexts(factionModule(id)!, texts));
        const watched = acceptFaction(id, { ...QUICK.full, seed: "observe" });
        expect(watched.errors).toEqual([]);
        expect(watched.games).toEqual(plain.games);
        expect(watched.used).toEqual(plain.used);
        expect(texts.actions.length).toBeGreaterThan(0);
        unregisterAbility("myShift2");
    }, 120_000);
    it(`收多少有上限：一组最多 ${TEXTS_LIMITS.list} 句、一句最多 ${TEXTS_LIMITS.chars} 个字，超了记上“没收全”`, () => {
        const texts = emptyAbilityTexts();
        const module = {
            def: { id: "u-fake" }, text: { name: "假的", lines: ["长".repeat(TEXTS_LIMITS.chars + 50)], decisions: {} },
            actions: () => Array.from({ length: 1 }, () => ({ action: "many", label: "很多选法", main: false, options: Array.from({ length: 60 }, (_, i) => ({ args: i, label: `第 ${i} 种` })) })),
        } as unknown as FactionModule;
        const watched = observeTexts(module, texts);
        expect(texts.lines[0]).toHaveLength(TEXTS_LIMITS.chars + 1);
        expect(texts.lines[0].endsWith("…")).toBe(true);
        expect(texts.truncated).toBe(false);
        watched.actions!({ players: [] } as never, 0);
        expect(texts.actions[0]).toMatchObject({ name: "many", main: false });
        expect(texts.actions[0].labels).toHaveLength(TEXTS_LIMITS.list);
        expect(texts.actions[0].labels[0]).toBe("很多选法：第 0 种");
        expect(texts.truncated).toBe(true);
    });
});

describe("整理别处来的一份文案（投稿时网页带上来的）", () => {
    it("检查收出来的原样通过；多出来的字段不要；太多的、太长的截掉", async () => {
        const { texts } = await checkAbilityCode(renamed("scienceShift", "myShift3"), QUICK);
        expect(tidyAbilityTexts(texts)).toEqual(texts);
        expect(tidyAbilityTexts(JSON.parse(JSON.stringify({ ...texts, extra: 1 })))).toEqual(texts);
        const big = tidyAbilityTexts({
            lines: Array.from({ length: 100 }, (_, i) => `第 ${i} 句`), events: ["字".repeat(1000)], status: [], truncated: "yes",
            actions: Array.from({ length: 50 }, (_, i) => ({ name: `a${i}`, main: 1, labels: ["x"], more: true })), decisions: [{ key: "k", title: "t", choices: ["c", 3, null] }],
        })!;
        expect(big.lines).toHaveLength(TEXTS_LIMITS.list);
        expect(big.events[0]).toHaveLength(TEXTS_LIMITS.chars + 1);
        expect(big.actions).toHaveLength(TEXTS_LIMITS.groups);
        expect(big.actions[0]).toEqual({ name: "a0", main: false, labels: ["x"] });
        expect(big.decisions).toEqual([{ key: "k", title: "t", choices: ["c"] }]);
        expect(big.truncated).toBe(false);
    }, 120_000);
    it("不是这个形状的不要", () => {
        for (const bad of [null, "文字", 3, [], {}, { lines: [], events: [], status: [] }, { ...emptyAbilityTexts(), lines: "一句" },
            { ...emptyAbilityTexts(), actions: [null] }, { ...emptyAbilityTexts(), actions: [{ name: "a", main: true, labels: "x" }] },
            { ...emptyAbilityTexts(), decisions: [{ key: "k", title: "t" }] }]) {
            expect(tidyAbilityTexts(bad), JSON.stringify(bad)).toBeNull();
        }
        expect(tidyAbilityTexts(emptyAbilityTexts())).toEqual(emptyAbilityTexts());
    });
});
