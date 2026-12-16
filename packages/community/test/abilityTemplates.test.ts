// “能力代码”页上的模板（packages/community/templates/，12-16）：给第一次写能力文件的人照着改的几份完整的文件。
// 它们不是网站在用的能力（不在 src/abilities/ 里，不进清单），所以单独在这里过一遍和上传的文件一样的检查：
// 页面上给人抄的代码要一直是能跑的。
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMove, clearFactions, factionModule, type GameEvent, type GameState, type Seat } from "@aoi/engine/aoi";
import {
    ABILITY_CATEGORIES, CATALOG, abilityKeyOf, catalogItem, checkAbilityCode, countAbilityTexts, defaultParams, loadAbility, registerAbility, sourceProblems,
    trialAbilityKeys, unregisterAbility, type AbilityCheckOptions, type FactionRecord, type Params,
} from "../src/index.ts";
import { withPlayer, withStructure } from "./helpers.ts";
import { act, actionArgs, actionLabels, blank, choiceLabels, choose, decisionTitle, field, fromFaction, table } from "./scienceKit.ts";

const DIR = new URL("../templates/", import.meta.url);
const FILES = readdirSync(DIR).filter((name) => name.endsWith(".js")).sort();
const textOf = (name: string) => readFileSync(new URL(name, DIR), "utf8");
/** 模板开头的三行：// 模板：… // 我想做：… // 会用到：…（页面照它们列模板） */
const HEAD = /^\/\/ 模板：(.+)\n\/\/ 我想做：(.+)\n\/\/ 会用到：(.+)\n/;
/** 打得少一点：2 人、固定组合各一局，不做开局配对，拼 3 个派系（默认、最小、最大） */
const QUICK: AbilityCheckOptions = {
    count: 3,
    full: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
    light: { playerCounts: [2], modes: [{ kind: "sets" }], openings: false },
};

describe("能力文件的模板", () => {
    it("一共 8 个；每个开头三行写着是什么模板、想做什么、会用到什么；标题不重复", () => {
        expect(FILES).toHaveLength(8);
        const titles = FILES.map((name) => HEAD.exec(textOf(name))?.[1]);
        expect(titles.every((t) => typeof t === "string" && t.length > 0), titles.join("|")).toBe(true);
        expect(new Set(titles).size).toBe(FILES.length);
    });

    for (const name of FILES) {
        it(`${name}：名字和文件名一样、不和清单里的重名；文字检查没问题；拼几个派系打下来不出错，按钮和说明上有字`, async () => {
            const code = textOf(name);
            const key = name.slice(0, -3);
            expect(abilityKeyOf(code)).toBe(key);
            expect(catalogItem(key)).toBeUndefined();
            expect(sourceProblems(code)).toEqual([]);
            const report = await checkAbilityCode(code, { ...QUICK, fileName: name });
            expect(report.problems).toEqual([]);
            // 没有参数的模板只拼得出一个派系
            expect(report.runs.length).toBeGreaterThanOrEqual(1);
            for (const run of report.runs) expect(run.errors, `${run.how} ${JSON.stringify(run.params)}`).toEqual([]);
            expect(report.ok).toBe(true);
            expect(ABILITY_CATEGORIES.some((c) => c.key === report.ability!.category)).toBe(true);
            expect(report.texts.lines.length).toBeGreaterThan(0);
            expect(countAbilityTexts(report.texts)).toBeGreaterThan(0);
            // 页面上“用这个模板”会给它换个名字（前面加 my），用这个名字开头的行动、决定、记数据的名字一起换：换完照样加载得了，原来的名字一处不剩
            const renamed = `my${key[0].toUpperCase()}${key.slice(1)}`;
            const mine = code.replace(new RegExp(`\\b${key}`, "g"), renamed);
            expect(abilityKeyOf(mine)).toBe(renamed);
            expect(new RegExp(`\\b${key}`).test(mine)).toBe(false);
            const loaded = await loadAbility(mine);
            expect(loaded.problems).toEqual([]);
            const part = loaded.file!.brick(defaultParams({ params: loaded.file!.params } as Parameters<typeof defaultParams>[0]));
            for (const own of [...Object.keys(part.actions ?? {}), ...Object.keys(part.decisions ?? {})]) expect(own.startsWith(renamed), own).toBe(true);
            // 查完不留下它
            expect(trialAbilityKeys()).toEqual([]);
            expect(CATALOG.some((item) => item.key === key)).toBe(false);
        }, 180_000);
    }
});

// 模板教人怎么写，所以不光要“不出错”，做出来的事也要和它自己说的一样。这里把每个模板登记成试跑的能力，摆局面一条一条看
describe("每个模板做出来的事和它写的一样", () => {
    beforeAll(async () => {
        for (const name of FILES) {
            const loaded = await loadAbility(textOf(name));
            expect(loaded.problems, name).toEqual([]);
            registerAbility(loaded.file!, { trial: true });
        }
    });
    afterAll(() => {
        for (const name of FILES) unregisterAbility(name.slice(0, -3));
        clearFactions();
    });
    /** 只带这一个模板的派系；over 是和默认不一样的参数 */
    const withTemplate = (key: string, over: Params = {}): FactionRecord =>
        ({ ...blank(`模板${FILES.indexOf(`${key}.js`) + 1}`), abilities: [{ item: key, params: { ...defaultParams(catalogItem(key)!), ...over } }] });
    const player = (state: GameState, seat: Seat) => state.players[seat];
    /** 直接叫这个派系的 afterMove、roundStart（不经过一整步） */
    const moduleOf = (state: GameState, seat: Seat) => factionModule(player(state, seat).faction)!;
    const upgraded = (seat: Seat, to: "guild" | "school"): GameEvent => ({ type: "upgraded", seat, hex: "A1", from: to === "guild" ? "workshop" : "guild", to });

    it("guildDiscount：工坊升行会少付 2 金币（工具照付）；升别的建筑不少付", () => {
        const plain = field(blank("没有能力"));
        const paidPlain = player(plain.state, plain.seat).coins - player(applyMove(plain.state, plain.seat, { t: "upgrade", hex: plain.row[0], to: "guild" }).state, plain.seat).coins;
        const t = field(withTemplate("guildDiscount"));
        const after = applyMove(t.state, t.seat, { t: "upgrade", hex: t.row[0], to: "guild" }).state;
        expect(player(t.state, t.seat).coins - player(after, t.seat).coins).toBe(paidPlain - 2);
        expect(player(t.state, t.seat).tools - player(after, t.seat).tools).toBe(2);
        const guildPlain = field(blank("没有能力"), {}, 1, "guild");
        const guild = field(withTemplate("guildDiscount"), {}, 1, "guild");
        const school = (x: typeof guild) => player(x.state, x.seat).coins - player(applyMove(x.state, x.seat, { t: "upgrade", hex: x.row[0], to: "school" }).state, x.seat).coins;
        expect(school(guild)).toBe(school(guildPlain));
    });

    it("schoolVp：自己把行会升成学校得 2 分；升行会不给；别人升学校不给", () => {
        const t = field(withTemplate("schoolVp"), {}, 1, "guild");
        const result = applyMove(t.state, t.seat, { t: "upgrade", hex: t.row[0], to: "school" });
        expect(fromFaction(result.events, "vp")).toBe(2);
        const w = field(withTemplate("schoolVp"));
        expect(fromFaction(applyMove(w.state, w.seat, { t: "upgrade", hex: w.row[0], to: "guild" }).events, "vp")).toBe(0);
        const other = moduleOf(t.state, t.seat).afterMove!(t.state, t.seat, { actor: t.other, move: { t: "endTurn" }, events: [upgraded(t.other, "school")] });
        expect(other.state).toBe(t.state);
    });

    it("poorRelief：每轮开始金币不多于 2 个时得 3 金币；多于 2 个不给", () => {
        const poor = table(withTemplate("poorRelief"), { coins: 2 });
        const helped = moduleOf(poor.state, poor.seat).roundStart!(poor.state, poor.seat);
        expect(player(helped.state, poor.seat).coins).toBe(5);
        expect(fromFaction(helped.events, "coins")).toBe(3);
        const rich = table(withTemplate("poorRelief"), { coins: 3 });
        expect(moduleOf(rich.state, rich.seat).roundStart!(rich.state, rich.seat)).toEqual({ state: rich.state, events: [] });
    });

    it("roundGift：行动菜单里有它，做了得 3 金币 2 能量、算主行动；这一轮不能再做；下一轮开始又能做。勾了“不算主行动”就是自由行动", () => {
        const t = table(withTemplate("roundGift"));
        expect(actionLabels(t.state, t.seat, "roundGift")).toEqual(["派系特殊行动：得到 3 金币、2 能量"]);
        const done = act(t.state, t.seat, "roundGift");
        expect(player(done.state, t.seat).coins - player(t.state, t.seat).coins).toBe(3);
        expect(fromFaction(done.events, "power")).toBe(2);
        expect(done.state.turn!.mainActionDone).toBe(true);
        expect(actionArgs(done.state, t.seat, "roundGift")).toEqual([]);
        const next = moduleOf(done.state, t.seat).roundStart!(done.state, t.seat).state;
        expect(factionModule(player(next, t.seat).faction)!.actions!(next, t.seat).map((a) => a.action)).toEqual(["roundGift"]);
        const free = table(withTemplate("roundGift", { free: true }));
        expect(act(free.state, free.seat, "roundGift").state.turn!.mainActionDone).toBe(false);
    });

    it("powerToTool：付 2 能量换 1 工具，不算主行动；一轮最多 2 次；能量不够时按钮不出现", () => {
        const t = table(withTemplate("powerToTool"));
        const tokens = player(t.state, t.seat).power.reduce((a, b) => a + b, 0);
        const ready = withPlayer(t.state, t.seat, { power: [0, 0, tokens] });
        const once = act(ready, t.seat, "powerToTool");
        expect(player(once.state, t.seat).tools - player(ready, t.seat).tools).toBe(1);
        expect(player(once.state, t.seat).power).toEqual([2, 0, tokens - 2]);
        expect(once.state.turn!.mainActionDone).toBe(false);
        const twice = act(once.state, t.seat, "powerToTool");
        expect(player(twice.state, t.seat).tools - player(ready, t.seat).tools).toBe(2);
        expect(actionArgs(twice.state, t.seat, "powerToTool")).toEqual([]);
        expect(actionArgs(withPlayer(t.state, t.seat, { power: [tokens - 1, 0, 1] }), t.seat, "powerToTool")).toEqual([]);
        // 下一轮开始次数清零
        const next = moduleOf(twice.state, t.seat).roundStart!(twice.state, t.seat).state;
        expect(actionArgs(next, t.seat, "powerToTool")).toEqual([null]);
    });

    it("guildChoice：工坊升成行会以后弹出决定，标题和两个选项是模板里写的；选哪样给哪样", () => {
        const t = field(withTemplate("guildChoice"));
        const asked = applyMove(t.state, t.seat, { t: "upgrade", hex: t.row[0], to: "guild" }).state;
        expect(asked.pending[0]).toMatchObject({ kind: "faction", key: "guildChoicePick", seat: t.seat });
        expect(decisionTitle(asked)).toBe("升成了行会：挑一样");
        expect(choiceLabels(asked)).toEqual(["2 金币", "3 能量"]);
        const coins = choose(asked, t.seat, "coins");
        expect(player(coins.state, t.seat).coins - player(asked, t.seat).coins).toBe(2);
        expect(fromFaction(choose(asked, t.seat, "power").events, "power")).toBe(3);
        expect(coins.state.pending.some((d) => d.kind === "faction")).toBe(false);
    });

    it("upgradeCounter：数着升级的次数，每到 3 次得 1 个学者；玩家卡片上显示数到几了", () => {
        const t = table(withTemplate("upgradeCounter"));
        const module = moduleOf(t.state, t.seat);
        const step = (state: GameState, n: number) => module.afterMove!(state, t.seat, { actor: t.seat, move: { t: "endTurn" }, events: Array.from({ length: n }, () => upgraded(t.seat, "guild")) });
        const two = step(t.state, 2);
        expect(player(two.state, t.seat).scholars).toBe(player(t.state, t.seat).scholars);
        expect(module.status!(player(two.state, t.seat))).toEqual([{ label: "升级次数", value: "2 / 3" }]);
        const three = step(two.state, 1);
        expect(player(three.state, t.seat).scholars - player(t.state, t.seat).scholars).toBe(1);
        expect(module.status!(player(three.state, t.seat))).toEqual([{ label: "升级次数", value: "0 / 3" }]);
        // 一步里跨过两个 3 的倍数：给 2 个
        expect(player(step(three.state, 6).state, t.seat).scholars - player(three.state, t.seat).scholars).toBe(2);
    });

    it("perBuildingIncome：每轮开始按选的那种建筑的座数给，最多算填的那么多座；没勾“中立也算”时中立的不算", () => {
        const t = field(withTemplate("perBuildingIncome", { type: "workshop", gain: { coins: 1, vp: 1 }, most: 2 }));
        let state = t.state;
        for (const hex of [t.row[2], t.row[3]]) state = withStructure(state, hex, t.seat, "workshop");
        // 版图上 3 座工坊，最多算 2 座
        const given = moduleOf(state, t.seat).roundStart!(state, t.seat);
        expect(fromFaction(given.events, "coins")).toBe(2);
        expect(fromFaction(given.events, "vp")).toBe(2);
        // 默认数的是大学：一座都没有，什么都不给
        const none = field(withTemplate("perBuildingIncome", { gain: { coins: 1 } }));
        expect(moduleOf(none.state, none.seat).roundStart!(none.state, none.seat)).toEqual({ state: none.state, events: [] });
        // 一样都没填的记录不合法（check）
        expect(catalogItem("perBuildingIncome")!.check!(defaultParams(catalogItem("perBuildingIncome")!), { setup: null })).toBe("“每座得到”至少要填一样");
    });
});
