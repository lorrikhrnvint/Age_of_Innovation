// 报错对照（src/abilities/help.ts，12-16）：检查报的每一种问题都要有一句“是什么意思、怎么改”。
// 这里把每一种报错真的造出来（写坏的文件、坏的格式、打起来出错的能力），看是不是每一条都认得出来。
// load.ts、trial.ts、accept 里加了新的报错、改了措辞，这里会不过，提醒去 help.ts 里补。
import { describe, expect, it } from "vitest";
import {
    BROWSER_HELP, PROBLEM_HELP, abilityNameProblems, abilityProblems, checkAbilityCode, problemHelp, sourceProblems, type AbilityCheckOptions,
} from "../src/index.ts";

const QUICK: AbilityCheckOptions = {
    count: 2,
    full: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
    light: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
};
/** 一份最小的能力文件；body 是 brick 返回的东西里除了能力说明以外的部分 */
const file = (key: string, body: string, params = "[]", outer = "") => `
export default function ability(kit) {
    const give = (state, seat, gain, id) =>
        kit.effect.give(state, seat, { gain, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "none" }, id);
    return {
        key: "${key}", label: "测试用的能力", from: "测试", category: "science", params: ${params}, ${outer}
        brick(params) {
            return { lines: ["测试用的能力"], ${body} };
        },
    };
}`;
/** 每一条都要认得出来；返回认出来的解释 */
const explained = (problems: string[]): string[] => problems.map((p) => {
    const help = problemHelp(p);
    expect(help, `这条报错没有解释：${p}`).not.toBeNull();
    return help!;
});

describe("报错对照", () => {
    it("表里每一行都写了样子和解释，样子不重复", () => {
        for (const entry of PROBLEM_HELP) {
            expect(entry.looks.length, String(entry.match)).toBeGreaterThan(0);
            expect(entry.help.length, entry.looks).toBeGreaterThan(15);
        }
        expect(new Set(PROBLEM_HELP.map((e) => e.looks)).size).toBe(PROBLEM_HELP.length);
        expect(problemHelp("一句不相干的话")).toBeNull();
        for (const entry of BROWSER_HELP) expect(entry.help.length, entry.looks).toBeGreaterThan(8);
        expect(new Set(BROWSER_HELP.map((e) => e.looks)).size).toBe(BROWSER_HELP.length);
    });

    it("文件的文字：不让出现的字样一种一种都有解释，而且各是各的", () => {
        const words = [
            'import x from "./y.js";', 'const x = require("y");', "window.x = 1;", 'fetch("/api");', "localStorage.x = 1;", 'eval("1");', "process.exit();",
            "const t = Date.now();", "const r = Math.random();", "async function f() {}",
        ];
        const helps = words.map((word) => {
            const problems = sourceProblems(`export default function ability(kit) { ${word} return {}; }`);
            expect(problems, word).toHaveLength(1);
            return explained(problems)[0];
        });
        expect(new Set(helps).size).toBe(words.length);
        explained(sourceProblems("const x = 1;"));
        explained(sourceProblems("export default function ability(kit) { return {}; }\nexport const other = 1;"));
        explained(sourceProblems(`export default function ability(kit) { return {}; }\n// ${"长".repeat(30000)}`));
    });

    it("名字：没写、不合规矩、和文件名不一样、和清单里的重名", () => {
        explained(abilityNameProblems(null, () => false));
        explained(abilityNameProblems("Bad_name", () => false));
        explained(abilityNameProblems("goodName", () => false, "other.js"));
        explained(abilityNameProblems("goodName", () => true));
    });

    it("交出来的东西：最外面一层、参数表、brick 返回的东西，每一种写错的都有解释", () => {
        const brick = (part: unknown) => ({ key: "goodName", label: "一句话", from: "测试", category: "science", params: [], brick: () => part });
        const param = (spec: unknown) => ({ ...brick({ lines: ["一句话"] }), params: [spec] });
        const cases: unknown[] = [
            null,
            { key: "Bad", label: "", from: "", category: "nowhere", params: "x", extra: 1, check: 1, usesSpecial: 1, tidy: 1, repeat: {}, groups: {} },
            { key: "goodName", label: "一句话", from: "测试", category: "science", params: [] },
            param("x"), param({ key: "Bad", label: "", kind: "int", min: 5, max: 1, default: 9 }), param({ key: "a", label: "字", kind: "bundle", max: {} }),
            param({ key: "a", label: "字", kind: "pick", options: [] }), param({ key: "a", label: "字", kind: "pick", options: [{ value: "x", label: "甲" }, { value: "x", label: "乙" }], default: "y" }),
            param({ key: "a", label: "字", kind: "multi", min: 5, max: 1 }), param({ key: "a", label: "字", kind: "slider" }),
            { ...brick({ lines: ["一句话"] }), params: [{ key: "a", label: "字", kind: "bool" }, { key: "a", label: "字", kind: "bool" }] },
            { ...brick(null), brick: () => { throw new Error("x is not defined"); } },
            brick(null), brick({ lines: [], setup: {}, strange: 1, modify: 1, afterMove: 1, actions: 1, decisions: 1, spot: { x: 2, y: 0, d: 0 } }),
            brick({ lines: ["一句话"], modify: { nothing: () => 1, upgradeCost: 1 }, actions: { Bad: {}, okName: {} }, decisions: { okName: { title: "" } } }),
        ];
        let count = 0;
        for (const made of cases) {
            const problems = abilityProblems(made);
            expect(problems.length, JSON.stringify(made)).toBeGreaterThan(0);
            count += explained(problems).length;
        }
        // 上面这些一共造出了 30 多种不一样的报错
        expect(count).toBeGreaterThan(30);
    });

    it("加载和打起来出的错：运行不了、怎么填都不合法、打到一半报错、卡住、对不上账、停不下来、重放不一样", async () => {
        const check = async (code: string, options: AbilityCheckOptions = QUICK) => {
            const report = await checkAbilityCode(code, options);
            expect(report.ok, code.slice(0, 200)).toBe(false);
            const problems = [...report.problems, ...report.runs.flatMap((run) => run.errors)];
            expect(problems.length).toBeGreaterThan(0);
            return { problems, helps: explained(problems) };
        };
        expect((await check("export default function ability(kit) { return {")).helps[0]).toContain("括号");
        expect((await check(file("neverValid", "", "[]", 'check: () => "怎么填都不行",'))).helps[0]).toContain("check");
        // apply 里从没有的东西上取值
        const thrown = await check(file("throwsLater", "afterMove: (state, seat, step) => ({ state: state.nothing.here, events: [] })"));
        expect(thrown.problems[0]).toContain("时报错");
        expect(thrown.helps[0]).toContain("return { state, events }");
        // 后面那句英文的意思也接上了（这里是“从没有的东西上取值”）
        expect(thrown.helps[0]).toContain("这一条后面的英文是说");
        expect(thrown.helps[0]).toContain("点号前面那个名字");
        // 用了一个没有的名字
        const unknown = await check(file("usesUnknown", "roundStart: (state, seat) => givee(state, seat, { coins: 1 }, 'brick-x')"));
        expect(unknown.helps[0]).toContain("用了一个没有的名字");
        // kit.give、kit.pay 自己报的话（资源名拼错了、付书没写颜色）：解释说的是这两个函数怎么写，不是笼统的“打到这一步出错了”
        const badGive = await check(file("badGiveName", "roundStart: (state, seat) => kit.give(state, seat, { coin: 1 }, 'brick-' + state.version + '-badGiveName')"));
        expect(badGive.problems[0]).toContain("kit.give：一份资源里不认识“coin”");
        expect(badGive.helps[0]).toContain("给东西的那一句写错了");
        const badPay = await check(file("badPayBooks", "roundStart: (state, seat) => kit.pay(state, seat, { books: 1 }) ?? { state, events: [] }"));
        expect(badPay.problems[0]).toContain("kit.pay：付书要写明颜色");
        expect(badPay.helps[0]).toContain("付东西的那一句写错了");
        // 中文的逗号：文件加载不了
        const comma = await check(file("fullWidthComma", "").replace('from: "测试",', 'from: "测试"，'));
        expect(comma.problems[0]).toContain("运行不了");
        expect(comma.helps[0]).toContain("中文的标点");
        // 排了一个没有选项的决定
        const stuck = await check(file("getsStuck", `
            roundStart: (state, seat) => ({ state: { ...state, pending: [{ id: "brick-" + state.version + "-stuck", seat, kind: "faction", key: "getsStuckPick" }, ...state.pending] }, events: [] }),
            decisions: { getsStuckPick: { title: "没得选", choices: () => [], apply: (state) => ({ state, events: [] }) } }`));
        expect(stuck.problems[0]).toContain("卡住了");
        expect(stuck.helps[0]).toContain("choices");
        // 直接把金币改成负数
        const broken = await check(file("breaksCoins", "roundStart: (state, seat) => ({ state: { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, coins: -5 } : p)) }, events: [] })"));
        expect(broken.problems[0]).toContain("之后：");
        expect(broken.helps[0]).toContain("对不上账");
        // 不花东西、没有次数限制的自由行动：电脑是随机走的，不一定真的打不完，这里把步数的上限调小，让这条报错出来
        const endless = await check(
            file("neverEnds", 'actions: { neverEnds: { list: () => ({ label: "一直点", main: false }), apply: (state) => ({ state, events: [] }) } }'),
            { ...QUICK, full: { ...QUICK.full, maxSteps: 60 }, light: { ...QUICK.light, maxSteps: 60 } },
        );
        expect(endless.problems.join()).toContain("还没结束");
        expect(endless.helps.join()).toContain("每轮最多几次");
        // 把数记在文件里的变量上：重放的时候对不上
        const remembers = await check(`
export default function ability(kit) {
    const give = (state, seat, gain, id) =>
        kit.effect.give(state, seat, { gain, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "none" }, id);
    let times = 0;
    return {
        key: "keepsOutside", label: "测试用的能力", from: "测试", category: "science", params: [],
        brick() {
            return { lines: ["测试用的能力"], roundStart: (state, seat) => give(state, seat, { coins: Math.min(times++, 5) }, "brick-" + state.version + "-keepsOutside") };
        },
    };
}`);
        expect(remembers.problems.join()).toContain("重放");
        expect(remembers.helps.join()).toContain("kit.ext");
    }, 300_000);
});
