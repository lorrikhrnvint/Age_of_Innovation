// M7-5 第 2 步：另外五项能力（scholarExtra、scienceDropPower、spadesByScience、scienceTrade、bookColorGain），
// 和用它们拼的元素法师、元素祭司（《DIY种族202612_1.pdf》第 4 页）、咒语师（第 8 页）。
// 照《实现计划-M7-5-学科下降》第 2.3~2.5 节的裁定表一条一条摆局面测，最后各过一遍准入测试、打几局"能做就做"的整局。
// 这三份记录只在测试里（这一课不往游戏里加派系）：在派系工坊里照着录，编号就是一样的。
import { afterAll, describe, expect, it } from "vitest";
import {
    DISCIPLINES, SCIENCE_MAX, applyMove, clearFactions, factionModule, getLegalMoves, invariantErrors, pickRandomMove, trackRewards, validateMove,
    type Decision, type GameEvent, type GameState, type HexId, type Move, type Seat,
} from "@aoi/engine/aoi";
import { acceptFaction, normalizeRecord, recordId, recordToModule, registerRecord, validateRecord, type FactionRecord } from "../src/index.ts";
import { MODES, OPPONENTS } from "./build.ts";
import { FULL, draftGame, randomFrom, turnOf, withPlayer } from "./helpers.ts";
import { act, actionArgs, actionLabels, blank, choiceLabels, choiceValues, choose, decisionTitle, each, field, fromFaction, params, science, scienceEvents, table } from "./scienceKit.ts";

afterAll(() => clearFactions());

export const MAGE: FactionRecord = {
    ...blank("元素法师"), startScience: each(1),
    abilities: [
        { item: "scholarExtra", params: params("scholarExtra") },
        { item: "scienceDropPower", params: params("scienceDropPower") },
        { item: "spadesByScience", params: params("spadesByScience") },
    ],
};
export const PRIEST: FactionRecord = {
    ...blank("元素祭司"), startScience: each(1),
    abilities: [
        { item: "scholarExtra", params: params("scholarExtra") },
        { item: "scienceDropPower", params: params("scienceDropPower") },
        { item: "scienceTrade", params: params("scienceTrade", { how: "one", levels: 6, guild: true }) },
        { item: "scienceTrade", params: params("scienceTrade", { how: "each", levels: 1, sailing: 1 }) },
    ],
};
export const SPELL: FactionRecord = {
    ...blank("咒语师"), start: { books: 1 }, startScience: { law: 1, medicine: 1 },
    abilities: [{
        item: "bookColorGain",
        params: params("bookColorGain", { bankingGain: { coins: 2 }, lawGain: { power: 4 }, engineeringDown: 1, engineeringUp: 2, medicineGain: { vp: 2 } }),
    }],
};
const ALL = [MAGE, PRIEST, SPELL];
/** 元素法师再加一个"派系特殊行动：2 把免费铲子"（M7-4 的项）：用它拿到行动阶段的免费铲子，测"用免费铲子之前先问要不要再买" */
const WITH_SPADES: FactionRecord = {
    ...MAGE, name: "法师带铲子",
    abilities: [...MAGE.abilities, { item: "specialPick", params: params("specialPick", { aSpades: 2 }) }],
};

type Spades = Extract<Decision, { kind: "spades" }>;
const spadesOf = (state: GameState, seat: Seat) => state.pending.filter((d): d is Spades => d.kind === "spades" && d.seat === seat);
const decide = (state: GameState, seat: Seat, id: string, choice: Extract<Move, { t: "decide" }>["choice"]) => applyMove(state, seat, { t: "decide", id, choice });
/** 花了几个工具 */
const toolsSpent = (before: GameState, after: GameState, seat: Seat) => before.players[seat].tools - after.players[seat].tools;
/** 在一格家园地形上直接建工坊要几个工具（row[2]）：改造并建造不用铲子时的花费，拿来当基准 */
const buildOnly = (state: GameState, seat: Seat, row: HexId[]) =>
    toolsSpent(state, applyMove(state, seat, { t: "terraformAndBuild", hex: row[2], spades: 0, build: true }).state, seat);
const factionTexts = (events: GameEvent[]) => events.flatMap((e) => (e.type === "faction" ? [e.text] : []));

describe("三份记录", () => {
    it("都合法；能力说明照填的数写出来；编号不变", () => {
        for (const record of ALL) expect(validateRecord(record), record.name).toEqual([]);
        expect(recordToModule(MAGE).text.lines).toEqual([
            "派学者时，那门学科多前进 1 级（把学者退回供应区的那一种也加）",
            "学科下降越过能量格（3、5、7、12 级）时，每格得 1 能量",
            "买铲子时，除了付工具，还可以降学科来买：每降 3 级学科 1 把。改造并建造时做行动“用学科买铲子再改造”（一次最多 3 把，还缺的照常付工具）；手上有行动阶段的免费铲子时，也可以先降学科再买几把加上",
        ]);
        expect(recordToModule(PRIEST).text.lines).toEqual([
            "派学者时，那门学科多前进 1 级（把学者退回供应区的那一种也加）",
            "学科下降越过能量格（3、5、7、12 级）时，每格得 1 能量",
            "行动（主行动）：一门学科降 6 级，换免费把自己的一座工坊升成行会",
            "行动（主行动）：四门学科各降 1 级，换航行轨免费前进 1 格",
        ]);
        expect(recordToModule(SPELL).text.lines).toEqual([
            "做书本行动、研发创新板块时，每花一本书：银行书得 2 金币；法律书得 4 能量；工程书任选一门学科降 1 级、再任选一门学科升 2 级；医学书得 2 分",
        ]);
        expect(ALL.map((record) => recordId(normalizeRecord(record)))).toEqual(["u-3cb2def41fdb210d", "u-f180bdff82b6ed78", "u-64a812666937462e"]);
    });
    it("开局：元素法师、元素祭司四门各 1 级；咒语师法律 1、医学 1，多 1 本任选颜色的书", () => {
        expect(science(table(MAGE).state, table(MAGE).seat)).toEqual(each(1));
        expect(science(table(PRIEST).state, table(PRIEST).seat)).toEqual(each(1));
        const spell = table(SPELL);
        expect(science(spell.state, spell.seat)).toEqual({ banking: 0, law: 1, engineering: 0, medicine: 1 });
        const plain = table({ ...SPELL, name: "没多拿书", start: {} });
        const total = (t: { state: GameState; seat: Seat }) => Object.values(t.state.players[t.seat].books).reduce((a, b) => a + b, 0);
        expect(total(spell) - total(plain)).toBe(1);
    });
    it("这五项都不占派系特殊行动的位置：和占位置的项能一起选", () => {
        const record = { ...PRIEST, name: "加个特殊行动", abilities: [...PRIEST.abilities, MAGE.abilities[2], { item: "special", params: params("special", { gain: { coins: 1 } }) }] };
        expect(validateRecord(record)).toEqual([]);
    });
    it("“学科降级，换……”可以选好几次，怎么降、降几级都一样的不能选两次；一样东西都不换的不合法", () => {
        const twice = { ...PRIEST, abilities: [...PRIEST.abilities, { item: "scienceTrade", params: params("scienceTrade", { how: "one", levels: 6, getGain: { coins: 1 } }) }] };
        expect(validateRecord(twice)).not.toEqual([]);
        const third = { ...PRIEST, abilities: [...PRIEST.abilities, { item: "scienceTrade", params: params("scienceTrade", { how: "one", levels: 2, getGain: { coins: 1 } }) }] };
        expect(validateRecord(third)).toEqual([]);
        const empty = { ...blank("什么都不换"), abilities: [{ item: "scienceTrade", params: params("scienceTrade") }] };
        expect(validateRecord(empty).join()).toContain("至少要换一样东西");
    });
    it("“每花一本书按颜色得到”四种颜色都不填的不合法；参数越界的不合法", () => {
        const empty = { ...blank("什么都不给"), abilities: [{ item: "bookColorGain", params: params("bookColorGain") }] };
        expect(validateRecord(empty).join()).toContain("至少有一种要填东西");
        const tooMany = { ...blank("太多"), abilities: [{ item: "bookColorGain", params: params("bookColorGain", { bankingGain: { coins: 5 } }) }] };
        expect(validateRecord(tooMany)).not.toEqual([]);
        const bad = { ...MAGE, abilities: [{ item: "spadesByScience", params: { levels: 0 } }] };
        expect(validateRecord(bad)).not.toEqual([]);
    });
});

describe("派学者时，那门学科多前进 1 级", () => {
    it("派到第一格（+3 级）：前进 4 级；把学者退回供应区（+1 级）：前进 2 级（12-15 定的）", () => {
        const { state, seat } = table(MAGE, { scholars: 2 });
        const first = applyMove(state, seat, { t: "sendScholar", discipline: "banking", space: 0 });
        expect(science(first.state, seat).banking).toBe(5);
        const back = applyMove(state, seat, { t: "sendScholar", discipline: "law", space: "return" });
        expect(science(back.state, seat).law).toBe(3);
    });
    it("超过上限的照常作废：没有钥匙的 6 级派到第一格只到 7 级", () => {
        const { state, seat } = table(MAGE, { scholars: 1, science: { ...each(1), banking: 6 }, keys: 0 });
        expect(science(applyMove(state, seat, { t: "sendScholar", discipline: "banking", space: 0 }).state, seat).banking).toBe(7);
    });
    it("多几级可以改：填 2 就是多 2 级", () => {
        const record = { ...blank("多两级"), startScience: each(1), abilities: [{ item: "scholarExtra", params: { levels: 2 } }] };
        const { state, seat } = table(record, { scholars: 1 });
        expect(science(applyMove(state, seat, { t: "sendScholar", discipline: "banking", space: 0 }).state, seat).banking).toBe(6);
    });
});

describe("学科下降越过能量格时，每格得 1 能量", () => {
    it("从那一级或更高降到它下面算越过一次；一次越过几格给几份；别人的下降、自己的上升不给", () => {
        const { state, seat, other, id } = table(MAGE);
        const hook = factionModule(id)!.afterMove!;
        const gained = (events: GameEvent[]) => fromFaction(hook(state, seat, { actor: seat, move: { t: "pass" } as Move, events }).events, "power");
        const down = (from: number, to: number, who: Seat = seat): GameEvent => ({ type: "science", seat: who, discipline: "banking", from, to });
        expect(gained([down(6, 3)])).toBe(1);   // 越过 5 级那一格；3 级那一格没越过
        expect(gained([down(3, 2)])).toBe(1);
        expect(gained([down(12, 2)])).toBe(4);  // 12、7、5、3
        expect(gained([down(4, 3)])).toBe(0);
        expect(gained([down(7, 4), down(3, 0)])).toBe(3);
        expect(gained([down(6, 3, other)])).toBe(0);
        expect(gained([down(2, 6)])).toBe(0);
    });
    it("每格得几点可以改：填 2，从 6 级降到 0 级（越过 5、3 两格）得 4 能量", () => {
        const record = { ...blank("两点"), startScience: each(1), abilities: [{ item: "scienceDropPower", params: { power: 2 } }, MAGE.abilities[2]] };
        const { state, seat } = table(record, { science: { ...each(0), banking: 6 } });
        let s = act(state, seat, "spadesByScience", "banking");
        const events = [...s.events];
        s = choose(s.state, seat, "banking");
        events.push(...s.events);
        expect(science(s.state, seat).banking).toBe(0);
        expect(fromFaction(events, "power")).toBe(4);
    });
});

describe("买铲子用学科付 ①：改造并建造时做行动“用学科买铲子再改造”", () => {
    it("降 3 级买 1 把：只有一门够降时买完直接去改造；算主行动；越过 3 级那一格得 1 能量", () => {
        const { state, seat } = field(MAGE, { science: { ...each(1), banking: 3 } });
        expect(actionArgs(state, seat, "spadesByScience")).toEqual(["banking"]);
        const after = act(state, seat, "spadesByScience", "banking");
        expect(science(after.state, seat).banking).toBe(0);
        expect(spadesOf(after.state, seat)).toMatchObject([{ spades: 1, canBuild: true }]);
        expect(after.state.pending).toHaveLength(1);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(fromFaction(after.events, "power")).toBe(1);
        // 日志里写一句（行动本身在日志里只是"做派系行动"）
        expect(factionTexts(after.events)).toContain("用学科买了 1 把铲子");
    });
    it("行动菜单、决定面板上的字写得短（按钮窄）：买了几把只写在最后一个选项上；每买一把日志里写一句", () => {
        const { state, seat } = field(MAGE, { science: { banking: 6, law: 3, engineering: 1, medicine: 1 } }, 3);
        expect(actionLabels(state, seat, "spadesByScience")).toEqual(["用学科买铲子再改造", "降银行 3 级", "降法律 3 级"]);
        const first = act(state, seat, "spadesByScience", "banking");
        expect(decisionTitle(first.state)).toBe("用学科买铲子：要不要再买一把（一次最多 3 把）");
        expect(choiceLabels(first.state)).toEqual(["降银行 3 级，再买 1 把", "降法律 3 级，再买 1 把", "不买了，用这 1 把铲子去改造"]);
        const second = choose(first.state, seat, "law");
        expect(factionTexts(second.events)).toContain("用学科买了 1 把铲子");
        expect(choiceLabels(second.state)).toEqual(["降银行 3 级，再买 1 把", "不买了，用这 2 把铲子去改造"]);
    });
    it("买来的铲子照常改造、建工坊：差 1 把的格子，学科买 1 把，不用再付买铲子的工具", () => {
        const { state, seat, row } = field(MAGE, { science: { ...each(1), banking: 3 } }, 1);
        const bought = act(state, seat, "spadesByScience", "banking").state;
        const built = decide(bought, seat, bought.pending[0].id, { kind: "spades", hex: row[1], build: true }).state;
        expect(built.hexes[row[1]].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(built.hexes[row[1]].terrain).toBe(state.players[seat].homeTerrain);
        expect(toolsSpent(state, built, seat)).toBe(buildOnly(state, seat, row));
        expect(built.pending).toEqual([]);
        expect(invariantErrors(built)).toEqual([]);
    });
    it("学科和工具混着付：差 2 把的格子，学科买 1 把，另 1 把照常付工具", () => {
        const one = field(MAGE, { science: each(1) }, 1);
        // 1 把铲子的工具价：差 1 把的格子用工具改造并建造，比直接建多花的
        const price = toolsSpent(one.state, applyMove(one.state, one.seat, { t: "terraformAndBuild", hex: one.row[1], spades: 1, build: true }).state, one.seat) - buildOnly(one.state, one.seat, one.row);
        expect(price).toBeGreaterThan(0);
        const { state, seat, row } = field(MAGE, { science: { ...each(1), banking: 3 } }, 2);
        const bought = act(state, seat, "spadesByScience", "banking").state;
        const built = decide(bought, seat, bought.pending[0].id, { kind: "spades", hex: row[1], build: true }).state;
        expect(built.hexes[row[1]].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(toolsSpent(state, built, seat)).toBe(buildOnly(state, seat, row) + price);
    });
    it("可以接着再买，一次最多 3 把：够降的学科都能选，可以同一门降两回；买满 3 把自动去改造", () => {
        const { state, seat } = field(MAGE, { science: { banking: 6, law: 3, engineering: 1, medicine: 1 } }, 3);
        expect(actionArgs(state, seat, "spadesByScience")).toEqual(["banking", "law"]);
        let s = act(state, seat, "spadesByScience", "banking").state;
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "spadesByScienceBuy", data: { bought: 1 } });
        expect(choiceValues(s, seat)).toEqual(["banking", "law", "stop"]);
        s = choose(s, seat, "banking").state;
        expect(choiceValues(s, seat)).toEqual(["law", "stop"]);
        s = choose(s, seat, "law").state;
        expect(science(s, seat)).toEqual({ banking: 0, law: 0, engineering: 1, medicine: 1 });
        expect(spadesOf(s, seat)).toMatchObject([{ spades: 3, canBuild: true }]);
        expect(s.pending).toHaveLength(1);
    });
    it("买了 1 把选“不买了”：用这 1 把去改造；自己排出来的铲子不会再问“要不要再买”", () => {
        const { state, seat } = field(MAGE, { science: { banking: 6, law: 3, engineering: 1, medicine: 1 } });
        const s = choose(act(state, seat, "spadesByScience", "banking").state, seat, "stop").state;
        expect(science(s, seat).banking).toBe(3);
        expect(spadesOf(s, seat)).toMatchObject([{ spades: 1, canBuild: true }]);
        expect(s.pending).toHaveLength(1);
    });
    it("没有够降 3 级的学科不列出；已经做过主行动不能做", () => {
        const none = field(MAGE, { science: each(2) });
        expect(actionArgs(none.state, none.seat, "spadesByScience")).toEqual([]);
        const { state, seat } = field(MAGE, { science: each(3) });
        const done = { ...state, turn: { seat, mainActionDone: true, builtHexes: [] } };
        expect(validateMove(done, seat, { t: "factionAction", action: "spadesByScience", args: "banking" })).not.toBeNull();
    });
    it("每把降几级可以改：填 1 就是降 1 级买 1 把", () => {
        const record = { ...blank("一级一把"), startScience: each(1), abilities: [{ item: "spadesByScience", params: { levels: 1 } }] };
        const { state, seat } = field(record);
        expect(actionArgs(state, seat, "spadesByScience")).toEqual([...DISCIPLINES]);
        let s = act(state, seat, "spadesByScience", "banking").state;
        s = choose(choose(s, seat, "law").state, seat, "medicine").state;
        expect(spadesOf(s, seat)).toMatchObject([{ spades: 3 }]);
        expect(science(s, seat)).toEqual({ banking: 0, law: 0, engineering: 1, medicine: 0 });
    });
});

describe("买铲子用学科付 ②：手上有行动阶段的免费铲子时，先问要不要再买几把", () => {
    it("拿到 2 把免费铲子：铲子前面多一个决定；降 3 级多 1 把，加在一起用；还能买就再问", () => {
        expect(validateRecord(WITH_SPADES)).toEqual([]);
        const { state, seat } = field(WITH_SPADES, { science: { banking: 6, law: 1, engineering: 1, medicine: 1 } }, 3);
        const got = act(state, seat, "specialPick").state;
        expect(got.pending.map((d) => d.kind)).toEqual(["faction", "spades"]);
        expect(got.pending[0]).toMatchObject({ key: "spadesByScienceMore", data: { bought: 0, target: got.pending[1].id } });
        expect(choiceValues(got, seat)).toEqual(["banking", "stop"]);
        expect(decisionTitle(got)).toBe("用免费铲子之前：要不要降学科再买几把（最多 3 把）");
        expect(choiceLabels(got)).toEqual(["降银行 3 级，多 1 把铲子", "不用学科买"]);
        const more = choose(got, seat, "banking");
        expect(science(more.state, seat).banking).toBe(3);
        expect(spadesOf(more.state, seat)).toMatchObject([{ spades: 3, canBuild: true }]);
        expect(factionTexts(more.events)).toContain("用学科多买了 1 把铲子");
        // 银行还有 3 级：再问一次
        expect(more.state.pending[0]).toMatchObject({ key: "spadesByScienceMore", data: { bought: 1 } });
        expect(choiceLabels(more.state)).toEqual(["降银行 3 级，多 1 把铲子", "不再买了（已经多买了 1 把）"]);
        const stop = choose(more.state, seat, "stop").state;
        expect(stop.pending.map((d) => d.kind)).toEqual(["spades"]);
        expect(spadesOf(stop, seat)[0].spades).toBe(3);
    });
    it("3 把铲子正好改造差 3 把的格子并建工坊，不用付买铲子的工具", () => {
        const { state, seat, row } = field(WITH_SPADES, { science: { banking: 3, law: 1, engineering: 1, medicine: 1 } }, 3);
        let s = choose(act(state, seat, "specialPick").state, seat, "banking").state;
        expect(s.pending.map((d) => d.kind)).toEqual(["spades"]);
        s = decide(s, seat, s.pending[0].id, { kind: "spades", hex: row[1], build: true }).state;
        expect(s.hexes[row[1]].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(toolsSpent(state, s, seat)).toBe(buildOnly(state, seat, row));
        expect(s.pending).toEqual([]);
    });
    it("选“不用学科买”：铲子数不变，这次铲子不再问", () => {
        const { state, seat, row } = field(WITH_SPADES, { science: each(6) }, 1);
        let s = choose(act(state, seat, "specialPick").state, seat, "stop").state;
        expect(s.pending.map((d) => d.kind)).toEqual(["spades"]);
        expect(spadesOf(s, seat)[0].spades).toBe(2);
        // 用掉 1 把把 row[1] 改成家园地形（不建），还剩 1 把：剩下的这次不会再问
        s = decide(s, seat, s.pending[0].id, { kind: "spades", hex: row[1], build: false }).state;
        expect(s.pending.every((d) => d.kind !== "faction")).toBe(true);
    });
    it("不理这个决定、直接去用铲子：这个决定自己撤掉", () => {
        const { state, seat, row } = field(WITH_SPADES, { science: each(6) }, 2);
        const got = act(state, seat, "specialPick").state;
        const used = decide(got, seat, got.pending[1].id, { kind: "spades", hex: row[1], build: true }).state;
        expect(used.hexes[row[1]].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(used.pending).toEqual([]);
        expect(science(used, seat)).toEqual(each(6));
    });
    it("最多再买 3 把：买满就不再问", () => {
        const { state, seat } = field(WITH_SPADES, { science: each(6) }, 3);
        let s = act(state, seat, "specialPick").state;
        for (const d of ["banking", "banking", "law"] as const) s = choose(s, seat, d).state;
        expect(s.pending.map((d) => d.kind)).toEqual(["spades"]);
        expect(spadesOf(s, seat)[0].spades).toBe(5);
    });
    it("一步里同时排出两个能买的铲子决定：每个前面各问一次，编号不重", () => {
        const { state, seat, id } = field(MAGE, { science: each(6) });
        const two: GameState = {
            ...state,
            pending: [{ id: "a-spades", seat, kind: "spades", spades: 1, canBuild: true }, { id: "b-spades", seat, kind: "spades", spades: 2, canBuild: true }],
        };
        const asked = factionModule(id)!.afterMove!(two, seat, { actor: seat, move: { t: "pass" } as Move, events: [] }).state;
        expect(asked.pending.map((d) => (d.kind === "faction" ? `问 ${(d.data as { target: string }).target}` : d.id))).toEqual(["问 a-spades", "a-spades", "问 b-spades", "b-spades"]);
        expect(new Set(asked.pending.map((d) => d.id)).size).toBe(4);
        expect(invariantErrors(asked)).toEqual([]);
        // 买的那一把加在它问的那个决定上
        const more = choose(asked, seat, "law").state;
        expect(spadesOf(more, seat).map((d) => [d.id, d.spades])).toEqual([["a-spades", 2], ["b-spades", 2]]);
    });
    it("没有够降的学科不问；不能花工具补的铲子（不在自己回合里的、已经开始用的）不问", () => {
        const low = field(WITH_SPADES, { science: each(2) });
        expect(act(low.state, low.seat, "specialPick").state.pending.map((d) => d.kind)).toEqual(["spades"]);
        const { state, seat, other, id } = field(MAGE, { science: each(6) });
        const hook = (s: GameState) => factionModule(id)!.afterMove!(s, seat, { actor: seat, move: { t: "pass" } as Move, events: [] }).state;
        const spades = (over: Partial<Spades>): Spades => ({ id: "x-spades", seat, kind: "spades", spades: 1, canBuild: true, ...over });
        const withPending = (d: Decision, s: GameState = state): GameState => ({ ...s, pending: [d] });
        // 对照：自己回合里、能买的，会问
        expect(hook(withPending(spades({}))).pending.map((d) => d.kind)).toEqual(["faction", "spades"]);
        // 轮末奖励那种（canBuild 是 false）
        expect(hook(withPending(spades({ canBuild: false }))).pending.map((d) => d.kind)).toEqual(["spades"]);
        // 不在自己的回合里
        expect(hook(withPending(spades({}), { ...state, turn: { seat: other, mainActionDone: false, builtHexes: [] } })).pending.map((d) => d.kind)).toEqual(["spades"]);
        // 已经开始用了（第一格改好了，在用多的铲子）
        expect(hook(withPending(spades({ firstHex: "F8" }))).pending.map((d) => d.kind)).toEqual(["spades"]);
        // 别人的铲子
        expect(hook(withPending(spades({ seat: other }))).pending.map((d) => d.kind)).toEqual(["spades"]);
    });
});

describe("元素祭司：一门学科降 6 级，免费把一座工坊升成行会", () => {
    it("选降哪一门；降完排“选一座工坊升成行会”；算主行动；越过 5 级、3 级两格得 2 能量", () => {
        const { state, seat } = field(PRIEST, { science: { ...each(1), banking: 6, law: 7 } });
        expect(actionArgs(state, seat, "scienceTradeOne6")).toEqual(["banking", "law"]);
        const after = act(state, seat, "scienceTradeOne6", "banking");
        expect(science(after.state, seat).banking).toBe(0);
        expect(scienceEvents(after.events)).toEqual(["banking 6→0"]);
        expect(fromFaction(after.events, "power")).toBe(2);
        expect(after.state.pending.map((d) => d.kind)).toEqual(["upgradeWorkshop"]);
        expect(after.state.turn?.mainActionDone).toBe(true);
    });
    it("升行会不付工具和金币；工坊回规划板、行会少一座；别的和普通升级一样（出一条升级的事件）", () => {
        const { state, seat, row } = field(PRIEST, { science: { ...each(1), banking: 6 } });
        const s = act(state, seat, "scienceTradeOne6", "banking").state;
        const up = decide(s, seat, s.pending[0].id, { kind: "upgradeWorkshop", hex: row[0] });
        const [before, after] = [state.players[seat], up.state.players[seat]];
        expect(up.state.hexes[row[0]].structure?.type).toBe("guild");
        expect(after.tools).toBe(before.tools);
        expect(after.coins).toBe(before.coins);
        expect(after.buildingsLeft.guild).toBe(before.buildingsLeft.guild - 1);
        expect(after.buildingsLeft.workshop).toBe(before.buildingsLeft.workshop + 1);
        expect(up.events.some((e) => e.type === "upgraded")).toBe(true);
        expect(up.state.pending.filter((d) => d.seat === seat)).toEqual([]);
        expect(invariantErrors(up.state)).toEqual([]);
    });
    it("不能做：没有够降 6 级的学科；版图上没有自己的工坊；规划板上没有行会了", () => {
        const low = field(PRIEST, { science: each(5) });
        expect(actionArgs(low.state, low.seat, "scienceTradeOne6")).toEqual([]);
        const noWorkshop = field(PRIEST, { science: each(6) }, 1, "guild");
        const mine = Object.values(noWorkshop.state.hexes).filter((h) => h.structure?.owner === noWorkshop.seat && h.structure.type === "workshop");
        // 开局放的两座工坊还在版图上：拿走以后才是"没有工坊"
        let cleared = noWorkshop.state;
        for (const [id, h] of Object.entries(cleared.hexes)) if (mine.includes(h)) cleared = { ...cleared, hexes: { ...cleared.hexes, [id]: { ...h, structure: null } } };
        expect(actionArgs(cleared, noWorkshop.seat, "scienceTradeOne6")).toEqual([]);
        const { state, seat } = field(PRIEST, { science: each(6) });
        const noGuild = withPlayer(state, seat, { buildingsLeft: { ...state.players[seat].buildingsLeft, guild: 0 } });
        expect(actionArgs(noGuild, seat, "scienceTradeOne6")).toEqual([]);
        expect(actionArgs(state, seat, "scienceTradeOne6")).toEqual([...DISCIPLINES]);
    });
});

describe("元素祭司：四门学科各降 1 级，航行轨免费前进 1 格", () => {
    it("四门各 −1；航行轨 +1，那一格印的奖励照常拿，不付学者和金币；算主行动", () => {
        const { state, seat } = field(PRIEST, { science: { banking: 1, law: 3, engineering: 5, medicine: 12 }, scholars: 0 });
        expect(actionArgs(state, seat, "scienceTradeEach1")).toEqual([null]);
        const after = act(state, seat, "scienceTradeEach1");
        expect(science(after.state, seat)).toEqual({ banking: 0, law: 2, engineering: 4, medicine: 11 });
        const [before, now] = [state.players[seat], after.state.players[seat]];
        expect(now.sailing).toBe(before.sailing + 1);
        expect(now.scholars).toBe(0);
        expect(after.events).toContainEqual({ type: "track", seat, track: "sailing", from: before.sailing, to: before.sailing + 1 });
        const reward = trackRewards(before, "sailing")[before.sailing + 1];
        if (Object.keys(reward).length > 0) expect(after.events).toContainEqual({ type: "resources", seat, delta: reward, reason: "trackReward" });
        // 法律越过 3 级、工程越过 5 级、医学越过 12 级：3 能量
        expect(fromFaction(after.events, "power")).toBe(3);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(invariantErrors(after.state)).toEqual([]);
    });
    it("不能做：有一门学科是 0 级；航行轨到顶了", () => {
        const zero = field(PRIEST, { science: { ...each(3), law: 0 } });
        expect(actionArgs(zero.state, zero.seat, "scienceTradeEach1")).toEqual([]);
        const { state, seat } = field(PRIEST, { science: each(3) });
        const top = withPlayer(state, seat, { sailing: trackRewards(state.players[seat], "sailing").length - 1 });
        expect(actionArgs(top, seat, "scienceTradeEach1")).toEqual([]);
    });
});

describe("“学科降级，换……”别的填法", () => {
    it("自由行动、每轮最多 2 次：做完还能做主行动；做满 2 次不再列出，玩家卡片上写着还能做几次；下一轮开始清掉", () => {
        const record: FactionRecord = {
            ...blank("换金币"), startScience: each(5),
            abilities: [{ item: "scienceTrade", params: params("scienceTrade", { how: "one", levels: 2, getGain: { coins: 3 }, free: true, perRound: 2 }) }],
        };
        expect(recordToModule(record).text.lines).toEqual(["行动（自由行动，每轮最多 2 次）：一门学科降 2 级，换3 金币"]);
        const { state, seat, id } = table(record);
        const status = (s: GameState) => factionModule(id)!.status!(s.players[seat]);
        expect(status(state)).toEqual([{ label: "学科降级换", value: "降 2 级：这一轮还能做 2 次" }]);
        const once = act(state, seat, "scienceTradeOne2", "banking").state;
        expect(once.players[seat].coins - state.players[seat].coins).toBe(3);
        expect(once.turn?.mainActionDone).toBe(false);
        const twice = act(once, seat, "scienceTradeOne2", "banking").state;
        expect(science(twice, seat).banking).toBe(1);
        expect(actionArgs(twice, seat, "scienceTradeOne2")).toEqual([]);
        expect(status(twice)).toEqual([{ label: "学科降级换", value: "降 2 级：这一轮还能做 0 次" }]);
        const next = turnOf(factionModule(id)!.roundStart!(twice, seat).state, seat);
        expect(actionArgs(next, seat, "scienceTradeOne2").length).toBeGreaterThan(0);
    });
    it("换一份“效果”：一门降 3 级换 1 把免费铲子和改造轨前进 1 格", () => {
        const record: FactionRecord = {
            ...blank("换铲子"), startScience: each(3),
            abilities: [{ item: "scienceTrade", params: params("scienceTrade", { how: "one", levels: 3, getSpades: 1, terraforming: 1 }) }],
        };
        const { state, seat } = field(record);
        const after = act(state, seat, "scienceTradeOne3", "law").state;
        expect(spadesOf(after, seat)).toMatchObject([{ spades: 1, canBuild: true }]);
        expect(after.players[seat].terraforming).toBe(state.players[seat].terraforming + 1);
    });
});

describe("咒语师：做书本行动时，每花一本书按颜色得到", () => {
    const rich = { books: { banking: 3, law: 3, engineering: 3, medicine: 3 } };
    it("银行书 2 金币、法律书 4 能量、医学书 2 分；花几本给几份；书本行动自己给的照常给", () => {
        const { state, seat } = table(SPELL, rich);
        const coins = applyMove(state, seat, { t: "bookAction", id: "coins6", books: { banking: 2 } });
        expect(coins.state.players[seat].coins - state.players[seat].coins).toBe(6 + 4);
        expect(fromFaction(coins.events, "coins")).toBe(4);
        const power = applyMove(state, seat, { t: "bookAction", id: "power5", books: { law: 1 } });
        expect(fromFaction(power.events, "power")).toBe(4);
        const vp = applyMove(state, seat, { t: "bookAction", id: "coins6", books: { medicine: 2 } });
        expect(vp.state.players[seat].vp - state.players[seat].vp).toBe(4);
        const mixed = applyMove(state, seat, { t: "bookAction", id: "coins6", books: { banking: 1, medicine: 1 } });
        expect(fromFaction(mixed.events, "coins")).toBe(2);
        expect(fromFaction(mixed.events, "vp")).toBe(2);
        expect(mixed.state.pending).toEqual([]);
    });
    it("工程书：先问降哪一门（够降的才列，可以“这一份不要”），再问升哪一门（四门都列，可以“不升了”）", () => {
        const { state, seat } = table(SPELL, rich);
        const paid = applyMove(state, seat, { t: "bookAction", id: "power5", books: { engineering: 1 } }).state;
        expect(paid.pending[0]).toMatchObject({ kind: "faction", key: "bookColorDown", seat, data: { jobs: [[1, 2]] } });
        expect(choiceValues(paid, seat)).toEqual(["law", "medicine", "skip"]);
        const down = choose(paid, seat, "law").state;
        expect(science(down, seat).law).toBe(0);
        expect(down.pending[0]).toMatchObject({ kind: "faction", key: "bookColorUp", data: { jobs: [[0, 2]] } });
        expect(choiceValues(down, seat)).toEqual([...DISCIPLINES, "skip"]);
        const up = choose(down, seat, "engineering").state;
        expect(science(up, seat)).toEqual({ banking: 0, law: 0, engineering: 2, medicine: 1 });
        expect(up.pending).toEqual([]);
        expect(invariantErrors(up)).toEqual([]);
    });
    it("升的可以就是刚降的那一门：法律 1 → 0 → 2", () => {
        const { state, seat } = table(SPELL, rich);
        let s = applyMove(state, seat, { t: "bookAction", id: "power5", books: { engineering: 1 } }).state;
        s = choose(choose(s, seat, "law").state, seat, "law").state;
        expect(science(s, seat).law).toBe(2);
    });
    it("花 2 本工程书做两份，一份一份来；“这一份不要”就不降不升；“不升了”只降不升", () => {
        const { state, seat } = table(SPELL, rich);
        let s = applyMove(state, seat, { t: "bookAction", id: "coins6", books: { engineering: 2 } }).state;
        expect(s.pending[0]).toMatchObject({ key: "bookColorDown", data: { jobs: [[1, 2], [1, 2]] } });
        // 后面还排着一份：写在最后一个选项上（12-16）
        expect(choiceLabels(s)).toEqual(["法律 −1，接着任选一门 +2", "医学 −1，接着任选一门 +2", "这一份不要（后面还有 1 份）"]);
        const up = choose(s, seat, "law").state;
        expect(choiceLabels(up).at(-1)).toBe("不升了（后面还有 1 份）");
        s = choose(s, seat, "skip").state;
        expect(science(s, seat)).toEqual({ banking: 0, law: 1, engineering: 0, medicine: 1 });
        expect(s.pending[0]).toMatchObject({ key: "bookColorDown", data: { jobs: [[1, 2]] } });
        expect(choiceLabels(s).at(-1)).toBe("这一份不要");
        s = choose(s, seat, "medicine").state;
        expect(choiceLabels(s).at(-1)).toBe("不升了");
        s = choose(s, seat, "skip").state;
        expect(science(s, seat)).toEqual({ banking: 0, law: 1, engineering: 0, medicine: 0 });
        expect(s.pending).toEqual([]);
    });
    it("四门学科都是 0 级：没有能降的，这一份不给，日志里写一句", () => {
        const { state, seat } = table(SPELL, { ...rich, science: each(0) });
        const paid = applyMove(state, seat, { t: "bookAction", id: "power5", books: { engineering: 1 } });
        expect(paid.state.pending).toEqual([]);
        expect(factionTexts(paid.events)).toContain("没有能降 1 级的学科，这一份（降 1 级再升 2 级）不给");
    });
    it("升不动的学科也能选（按钮上写明），作废的写进日志", () => {
        const { state, seat, id } = table(SPELL, { ...rich, science: { banking: 7, law: 1, engineering: 6, medicine: 1 }, keys: 0 });
        let s = applyMove(state, seat, { t: "bookAction", id: "power5", books: { engineering: 1 } }).state;
        s = choose(s, seat, "law").state;
        const labels = factionModule(id)!.choices!(s, seat, s.pending[0] as Extract<Decision, { kind: "faction" }>).map((c) => c.label);
        expect(labels).toEqual(["银行 +2（升不动，作废）", "法律 +2", "工程 +2", "医学 +2", "不升了"]);
        const stuck = choose(s, seat, "banking");
        expect(science(stuck.state, seat).banking).toBe(7);
        expect(factionTexts(stuck.events)).toContain("银行升不动，2 级作废");
        const half = choose(s, seat, "engineering");
        expect(science(half.state, seat).engineering).toBe(7);
        expect(factionTexts(half.events)).toContain("工程只升了 1 级，1 级作废");
    });
    it("书本行动自己排的决定照常在：花工程书做“某学科前进 2 级”，两个决定都等着", () => {
        const { state, seat } = table(SPELL, rich);
        const s = applyMove(state, seat, { t: "bookAction", id: "levels2", books: { engineering: 1 } }).state;
        expect(s.pending.filter((d) => d.seat === seat).map((d) => d.kind).sort()).toEqual(["faction", "scienceLevels"]);
    });
    it("研发创新板块时付的每一本书都算", () => {
        const { state, seat } = table(SPELL, { books: { banking: 5, law: 5, engineering: 5, medicine: 5 }, coins: 40 });
        const move = getLegalMoves(state, seat).find((m): m is Extract<Move, { t: "developInnovation" }> => m.t === "developInnovation");
        expect(move).toBeDefined();
        const after = applyMove(state, seat, move!);
        const paid = move!.books;
        expect(fromFaction(after.events, "coins")).toBe(2 * (paid.banking ?? 0));
        expect(fromFaction(after.events, "power")).toBe(4 * (paid.law ?? 0));
        expect(fromFaction(after.events, "vp")).toBe(2 * (paid.medicine ?? 0));
        const jobs = after.state.pending.flatMap((d) => (d.kind === "faction" && d.key === "bookColorDown" ? (d.data as { jobs: unknown[] }).jobs : []));
        expect(jobs).toHaveLength(paid.engineering ?? 0);
        expect((paid.banking ?? 0) + (paid.law ?? 0) + (paid.engineering ?? 0) + (paid.medicine ?? 0)).toBeGreaterThan(0);
    });
    it("把书换成金币不算；别人做书本行动不算", () => {
        const { state, seat, other } = table(SPELL, rich);
        const converted = applyMove(state, seat, { t: "convert", conversion: "bookToCoin", times: 1, color: "banking" });
        expect(converted.state.players[seat].coins - state.players[seat].coins).toBe(1);
        expect(converted.events.filter((e) => e.type === "faction")).toEqual([]);
        const theirs = turnOf(withPlayer(state, other, rich), other);
        const after = applyMove(theirs, other, { t: "bookAction", id: "coins6", books: { banking: 2 } });
        expect(after.state.players[seat]).toEqual(theirs.players[seat]);
    });
    it("每种颜色给什么可以改：法律书也可以“降 2 级再升 4 级”，只升不降的直接问升哪一门", () => {
        const record: FactionRecord = {
            ...blank("改过的"), startScience: each(3),
            abilities: [{ item: "bookColorGain", params: params("bookColorGain", { lawDown: 2, lawUp: 4, medicineUp: 1, bankingGain: { tools: 1 } }) }],
        };
        expect(recordToModule(record).text.lines).toEqual(["做书本行动、研发创新板块时，每花一本书：银行书得 1 工具；法律书任选一门学科降 2 级、再任选一门学科升 4 级；医学书任选一门学科升 1 级"]);
        const { state, seat } = table(record, rich);
        let s = applyMove(state, seat, { t: "bookAction", id: "coins6", books: { law: 1, medicine: 1 } }).state;
        expect(s.pending[0]).toMatchObject({ key: "bookColorDown", data: { jobs: [[2, 4], [0, 1]] } });
        s = choose(choose(s, seat, "banking").state, seat, "law").state;
        expect(s.pending[0]).toMatchObject({ key: "bookColorUp", data: { jobs: [[0, 1]] } });
        s = choose(s, seat, "medicine").state;
        expect(science(s, seat)).toEqual({ banking: 1, law: 7, engineering: 3, medicine: 4 });
        expect(s.pending).toEqual([]);
    });
});

describe("准入测试：元素法师、元素祭司、咒语师", () => {
    for (const [i, record] of ALL.entries()) {
        it(`${record.name}`, () => {
            const id = registerRecord(record);
            const report = FULL
                ? acceptFaction(id, { options: { expansion: true }, seed: `m752-${i}` })
                : acceptFaction(id, { playerCounts: [2 + i], modes: [MODES[i % MODES.length]], options: { expansion: true }, seed: `m752-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(FULL ? 12 : 1);
            expect(report.openings).toBe(OPPONENTS);
        }, 600_000);
    }
});

describe("能做就做的整局：带铲子的元素法师、元素祭司、咒语师坐一桌，轮到自己先做派系行动、做书本行动，打到终局", () => {
    // 随机走的电脑不一定挑到这些行动（要学科够、要有工坊、要有书），这里逼着它能做就做，每一步查局面。
    // 元素法师用带"派系特殊行动：2 把免费铲子"的那一份，这样"用免费铲子之前先问要不要再买"也会碰到
    // 城市板块多了船扩的两种以后，可挑的步数跟着变（随机走的落点全变了），3 局不够碰到全部这几种交互，加到 6 局
    const games = FULL ? 12 : 6;
    it(`3 人打 ${games} 局；每一步不变量成立、“12 级是谁”对得上；这些行动和决定真的做过`, () => {
        const ids = [WITH_SPADES, PRIEST, SPELL].map((record) => registerRecord(record));
        const done: Record<string, number> = {};
        const count = (key: string) => { done[key] = (done[key] ?? 0) + 1; };
        for (let game = 0; game < games; game++) {
            const random = randomFrom(7520 + game);
            let state = draftGame(ids.map((faction) => ({ faction })), { expansion: true, diyBalance: true, diyTiles: true }, `spend-${game}`);
            for (let steps = 0; state.phase !== "ended"; steps++) {
                expect(steps, "走了 9000 步还没结束").toBeLessThan(9000);
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const moves = getLegalMoves(state, seat);
                expect(moves.length, `第 ${steps} 步卡住了`).toBeGreaterThan(0);
                // 先做派系行动（一半的时候）；专属决定里多半不选"不要"的那一个；再就是做书本行动、研发创新板块（咒语师靠它们触发），有付工程书的先挑
                const actions = moves.filter((m) => m.t === "factionAction");
                const answers = moves.filter((m) => m.t === "decide" && m.choice.kind === "faction" && m.choice.value !== "stop" && m.choice.value !== "skip");
                const paying = state.pending.length === 0 ? moves.filter((m): m is Extract<Move, { t: "bookAction" | "developInnovation" }> => m.t === "bookAction" || m.t === "developInnovation") : [];
                const brown = paying.filter((m) => (m.books.engineering ?? 0) > 0);
                const books = brown.length > 0 ? brown : paying;
                const prefer = actions.length > 0 && random() < 0.5 ? actions : answers.length > 0 && random() < 0.8 ? answers : books.length > 0 && random() < 0.6 ? books : [];
                const move = prefer.length > 0 ? prefer[Math.floor(random() * prefer.length)] : pickRandomMove(state, moves, random);
                if (move.t === "factionAction") count(move.action);
                if (move.t === "decide" && move.choice.kind === "faction") {
                    const d = state.pending.find((x) => x.id === move.id);
                    if (d?.kind === "faction") count(d.key);
                }
                state = applyMove(state, seat, move).state;
                expect(invariantErrors(state), `第 ${steps} 步`).toEqual([]);
                for (const d of DISCIPLINES) {
                    const at12 = state.players.filter((p) => p.science[d] === SCIENCE_MAX).map((p) => p.seat);
                    expect(at12, `第 ${steps} 步 ${d}`).toEqual(state.board.level12[d] === null ? [] : [state.board.level12[d]]);
                }
            }
            expect(state.round).toBe(6);
        }
        // "接着再买一把"（spadesByScienceBuy）要另一门学科也够 3 级，整局里不一定碰得到，上面有专门的测试
        const keys = ["spadesByScience", "spadesByScienceMore", "scienceTradeOne6", "scienceTradeEach1", "bookColorDown", "bookColorUp"];
        expect(keys.filter((key) => (done[key] ?? 0) === 0), JSON.stringify(done)).toEqual([]);
    }, 600_000);
});
