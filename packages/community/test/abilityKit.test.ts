// 工具箱第 2 版（12-16）加的两样：kit.give（给一份资源）、kit.pay（付一份资源）。
// 它们是给第一次写能力文件的人用的，所以除了“做得对”，还要查“写错了当场报一句看得懂的话”：
// 资源名拼错了要是悄悄当成没写，能力就“什么都没发生”，写的人很难查。
import { describe, expect, it } from "vitest";
import { KIT, KIT_VERSION, checkAbilityCode, loadAbility, type AbilityCheckOptions } from "../src/index.ts";
import { withPlayer } from "./helpers.ts";
import { blank, table } from "./scienceKit.ts";

const start = (over: Parameters<typeof table>[1] = {}) => table(blank("没有能力"), over);
const QUICK: AbilityCheckOptions = {
    count: 2,
    full: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
    light: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
};

describe("工具箱第 3 版", () => {
    it("版本是 3；give、pay、city 在最外面一层；原来的几样都还在（只加不改）", () => {
        expect(KIT_VERSION).toBe(3);
        expect(KIT.version).toBe(3);
        expect(typeof KIT.give).toBe("function");
        expect(typeof KIT.pay).toBe("function");
        expect(Object.keys(KIT).sort()).toEqual(["city", "effect", "engine", "ext", "give", "pay", "science", "special", "version"]);
        expect(Object.keys(KIT.city).sort()).toEqual(["clusters", "detach", "settleDecision", "syncStacked", "unmark"]);
        expect(Object.keys(KIT.effect).sort()).toEqual(["describe", "describeGain", "gainMax", "give", "isEmpty", "isEmptyParams", "of", "params", "toEngineBundle"]);
        expect(Object.keys(KIT.special).sort()).toEqual(["common", "head", "mark", "used"]);
        expect(Object.keys(KIT.science).sort()).toEqual(["canRise", "crossedDown", "label", "lower"]);
        expect(Object.keys(KIT.ext).sort()).toEqual(["get", "set"]);
    });
});

describe("kit.give：给一份资源", () => {
    it("资源马上加上，日志里有一条；传进来的局面没被改", () => {
        const t = start({ coins: 1, vp: 10 });
        const given = KIT.give(t.state, t.seat, { coins: 2, vp: 1 }, "brick-1-test");
        expect(given.state.players[t.seat].coins).toBe(3);
        expect(given.state.players[t.seat].vp).toBe(11);
        expect(given.events).toEqual([{ type: "resources", seat: t.seat, delta: { coins: 2, vp: 1 }, reason: "faction" }]);
        expect(t.state.players[t.seat].coins).toBe(1);
        expect(given.state.players[t.other]).toBe(t.state.players[t.other]);
    });
    it("和原来模板里抄的那个小帮手（kit.effect.give 填 6 样）结果一模一样", () => {
        const t = start();
        const gain = { coins: 2, tools: 1, power: 3, books: 1 };
        expect(KIT.give(t.state, t.seat, gain, "brick-1-x"))
            .toEqual(KIT.effect.give(t.state, t.seat, { gain, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "none" }, "brick-1-x"));
    });
    it("书写数字：任选颜色，排一个让玩家选颜色的决定，编号用传进来的那个开头", () => {
        const t = start();
        const given = KIT.give(t.state, t.seat, { books: 2 }, "brick-7-mine");
        expect(given.state.pending[0]).toMatchObject({ id: "brick-7-mine-books", seat: t.seat, kind: "bookColor", count: 2 });
    });
    it("什么都没写、都写 0：原样返回，日志里不多一条空的", () => {
        const t = start();
        expect(KIT.give(t.state, t.seat, {}, "brick-1-x")).toEqual({ state: t.state, events: [] });
        expect(KIT.give(t.state, t.seat, { coins: 0, books: 0 }, "brick-1-x")).toEqual({ state: t.state, events: [] });
        // 0 和别的混着写：0 的那样不进日志
        expect(KIT.give(t.state, t.seat, { coins: 0, tools: 1 }, "brick-1-x").events).toEqual([{ type: "resources", seat: t.seat, delta: { tools: 1 }, reason: "faction" }]);
    });
    it("写错了当场报：拼错的资源名、不是 0 以上的整数、书写成了颜色、没写编号、座位不对、不是一份资源", () => {
        const t = start();
        const bad = (gain: unknown, id: unknown = "brick-1-x", seat: unknown = t.seat) => () => KIT.give(t.state, seat as never, gain as never, id as never);
        expect(bad({ coin: 2 })).toThrow(/^kit\.give：一份资源里不认识“coin”，能写的是 coins、tools、scholars、power、books、vp、unlocks、chronos$/);
        expect(bad({ spades: 1 })).toThrow(/kit\.give：一份资源里不认识“spades”/);
        expect(bad({ coins: -1 })).toThrow(/kit\.give：coins 要是 0 以上的整数，现在是 -1/);
        expect(bad({ coins: 1.5 })).toThrow(/kit\.give：coins 要是 0 以上的整数/);
        expect(bad({ coins: "2" })).toThrow(/kit\.give：coins 要是 0 以上的整数，现在是 "2"/);
        expect(bad({ coins: undefined })).toThrow(/kit\.give：coins 要是 0 以上的整数，现在是 没写/);
        expect(bad({ books: { law: 1 } })).toThrow(/kit\.give：books 写数字/);
        expect(() => KIT.give(t.state, t.seat, { coins: 1 }, undefined as never)).toThrow(/kit\.give：第四样要写编号/);
        expect(bad({ coins: 1 }, "")).toThrow(/kit\.give：第四样要写编号/);
        expect(bad({ coins: 1 }, 7)).toThrow(/kit\.give：第四样要写编号/);
        expect(bad({ coins: 1 }, "brick-1-x", 9)).toThrow(/kit\.give：前两样要写 state 和 seat/);
        expect(bad(3)).toThrow(/kit\.give：一份资源要写成/);
        expect(bad(null)).toThrow(/kit\.give：一份资源要写成/);
        expect(bad([1])).toThrow(/kit\.give：一份资源要写成/);
        // 把 seat 和 state 写反了、忘了写 state
        expect(() => KIT.give(t.seat as never, t.state as never, { coins: 1 }, "brick-1-x")).toThrow(/kit\.give：前两样要写 state 和 seat/);
        expect(() => KIT.give(undefined as never, t.seat, { coins: 1 }, "brick-1-x")).toThrow(/kit\.give：前两样要写 state 和 seat/);
    });
});

describe("kit.pay：付一份资源", () => {
    it("付得起：返回付完以后的局面，日志里有一条负数的；传进来的局面没被改", () => {
        const t = start({ coins: 5, tools: 2 });
        const paid = KIT.pay(t.state, t.seat, { coins: 3, tools: 1 })!;
        expect(paid.state.players[t.seat].coins).toBe(2);
        expect(paid.state.players[t.seat].tools).toBe(1);
        expect(paid.events).toEqual([{ type: "resources", seat: t.seat, delta: { coins: -3, tools: -1 }, reason: "faction" }]);
        expect(t.state.players[t.seat].coins).toBe(5);
        expect(paid.state.players[t.other]).toBe(t.state.players[t.other]);
    });
    it("付不起：返回 null（所以能拿它来问“付不付得起”）；差一样也不行", () => {
        const t = start({ coins: 2, tools: 5 });
        expect(KIT.pay(t.state, t.seat, { coins: 3 })).toBeNull();
        expect(KIT.pay(t.state, t.seat, { coins: 3, tools: 1 })).toBeNull();
        expect(KIT.pay(t.state, t.seat, { coins: 2 })).not.toBeNull();
    });
    it("照引擎付费用的规矩：学者回供应区，能量从第 III 区花，分数不能付成负的", () => {
        const t = start({ scholars: 2, power: [1, 2, 4], vp: 3 });
        const before = t.state.players[t.seat];
        const paid = KIT.pay(t.state, t.seat, { scholars: 1, power: 3, vp: 3 })!;
        const p = paid.state.players[t.seat];
        expect([p.scholars, p.scholarsInSupply - before.scholarsInSupply, p.vp]).toEqual([1, 1, 0]);
        expect(p.power).toEqual([4, 2, 1]);
        expect(KIT.pay(t.state, t.seat, { power: 5 })).toBeNull();
        expect(KIT.pay(t.state, t.seat, { vp: 4 })).toBeNull();
    });
    it("书要写明颜色：那种颜色够才付得起", () => {
        const t = start({ books: { banking: 0, law: 2, engineering: 0, medicine: 0 } });
        const paid = KIT.pay(t.state, t.seat, { books: { law: 1 } })!;
        expect(paid.state.players[t.seat].books.law).toBe(1);
        expect(paid.events).toEqual([{ type: "resources", seat: t.seat, delta: { books: { law: -1 } }, reason: "faction" }]);
        expect(KIT.pay(t.state, t.seat, { books: { banking: 1 } })).toBeNull();
        expect(KIT.pay(t.state, t.seat, { books: { law: 3 } })).toBeNull();
    });
    it("什么都没写、都写 0：付得起，局面里的人不变，日志里不多一条空的", () => {
        const t = start();
        for (const cost of [{}, { coins: 0 }, { books: { law: 0 } }]) {
            const paid = KIT.pay(t.state, t.seat, cost)!;
            expect(paid.events).toEqual([]);
            expect(paid.state.players).toEqual(t.state.players);
        }
    });
    it("开了“无视资源”的电脑：金币、工具、能量、书不扣，学者、分数照扣；日志里那一条照常写（引擎最后统一去掉没真付的）", () => {
        const t = start({ coins: 0, scholars: 1, scholarsInSupply: 0 });
        const free = withPlayer(t.state, t.seat, { free: { resources: true } } as never);
        const paid = KIT.pay(free, t.seat, { coins: 9, scholars: 1 })!;
        expect(paid.state.players[t.seat].coins).toBe(0);
        expect(paid.state.players[t.seat].scholars).toBe(0);
        expect(paid.events).toEqual([{ type: "resources", seat: t.seat, delta: { coins: -9, scholars: -1 }, reason: "faction" }]);
        // 学者不够还是付不起
        expect(KIT.pay(free, t.seat, { coins: 9, scholars: 2 })).toBeNull();
        // 没开开关的同一个人付不起
        expect(KIT.pay(t.state, t.seat, { coins: 9, scholars: 1 })).toBeNull();
    });
    it("写错了当场报：拼错的资源名、铲子、不是 0 以上的整数、书没写颜色、颜色不认识、座位不对", () => {
        const t = start();
        const bad = (cost: unknown, seat: unknown = t.seat) => () => KIT.pay(t.state, seat as never, cost as never);
        expect(bad({ coin: 2 })).toThrow(/^kit\.pay：一份资源里不认识“coin”/);
        expect(bad({ spades: 1 })).toThrow(/kit\.pay：一份资源里不认识“spades”/);
        expect(bad({ coins: -1 })).toThrow(/kit\.pay：coins 要是 0 以上的整数，现在是 -1/);
        expect(bad({ books: 1 })).toThrow(/kit\.pay：付书要写明颜色，比如 \{ books: \{ law: 1 \} \}（banking、law、engineering、medicine），现在是 1/);
        expect(bad({ books: { gray: 1 } })).toThrow(/kit\.pay：书的颜色不认识“gray”/);
        expect(bad({ books: { law: -1 } })).toThrow(/kit\.pay：books\.law 要是 0 以上的整数/);
        expect(bad({ coins: 1 }, 9)).toThrow(/kit\.pay：前两样要写 state 和 seat/);
        expect(bad(undefined)).toThrow(/kit\.pay：一份资源要写成 .*现在是 没写/);
        // 照老写法把玩家传了进来（payResources(player, …) 的顺序）
        expect(() => KIT.pay(t.state.players[t.seat] as never, { coins: 1 } as never, undefined as never)).toThrow(/kit\.pay：前两样要写 state 和 seat/);
    });
});

describe("上传的文件里用 kit.give、kit.pay", () => {
    const FILE = `
export default function ability(kit) {
    return {
        key: "testGivePay", label: "测试用：每轮一次付 1 金币换 1 分", from: "测试", category: "action", params: [],
        usesSpecial: () => true,
        brick() {
            return {
                lines: [kit.special.head(false) + "：付 1 金币换 1 分"],
                ...kit.special.common,
                actions: {
                    testGivePay: {
                        list: (state, seat) => (kit.special.used(state.players[seat]) || kit.pay(state, seat, { coins: 1 }) === null ? null : { label: "付 1 金币换 1 分", main: false }),
                        apply(state, seat) {
                            const paid = kit.pay(state, seat, { coins: 1 });
                            const given = kit.give(kit.special.mark(paid.state, seat, true), seat, { vp: 1 }, "brick-" + state.version + "-testGivePay");
                            return { state: given.state, events: [...paid.events, ...given.events] };
                        },
                    },
                },
            };
        },
    };
}`;
    it("能加载；拼成派系打下来不出错，行动真的被用到了", async () => {
        expect((await loadAbility(FILE)).problems).toEqual([]);
        const report = await checkAbilityCode(FILE, QUICK);
        expect(report.problems).toEqual([]);
        for (const run of report.runs) expect(run.errors).toEqual([]);
        expect(report.ok).toBe(true);
        expect(report.runs.reduce((n, run) => n + (run.used["行动 testGivePay"] ?? 0), 0)).toBeGreaterThan(0);
    }, 120_000);
    it("文件里把资源名拼错了：打起来当场报出来，报的话里写着哪里不对", async () => {
        const report = await checkAbilityCode(FILE.replace("{ vp: 1 }", "{ vps: 1 }"), QUICK);
        expect(report.ok).toBe(false);
        const errors = report.runs.flatMap((run) => run.errors) as string[];
        expect(errors.length).toBeGreaterThan(0);
        expect(errors[0]).toContain("kit.give：一份资源里不认识“vps”");
    }, 120_000);
});
