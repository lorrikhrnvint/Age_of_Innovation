// M7-5 第 1 步：学科下降的共用代码（工具箱的 kit.science），三项能力（scienceSwap、scienceShift、scienceIncomeNow），
// 和用它们拼的御灵者、伪装者（《DIY种族202612_1.pdf》第 4 页）。
// 照《实现计划-M7-5-学科下降》第 2.0~2.2 节的裁定表一条一条摆局面测，最后各过一遍准入测试。
// 这两份记录只在测试里（这一课不往游戏里加派系）：在派系工坊里照着录，编号就是一样的。
import { afterAll, describe, expect, it } from "vitest";
import {
    DISCIPLINES, SCIENCE_INCOME, SCIENCE_MAX, advanceScience, applyMove, clearFactions, factionModule, getLegalMoves, invariantErrors, pickRandomMove,
    scienceCap, validateMove,
    type Discipline, type GameEvent, type GameState, type Move,
} from "@aoi/engine/aoi";
import { KIT, acceptFaction, normalizeRecord, recordId, recordToModule, registerRecord, validateRecord, type FactionRecord } from "../src/index.ts";
import { MODES, OPPONENTS, build } from "./build.ts";
import { FULL, draftGame, randomFrom, turnOf, withPlayer } from "./helpers.ts";
import { act, actionArgs, actionLabels, blank, choiceLabels, choiceValues, choose, decisionTitle, each, own12, params, powerFromScience, science, scienceEvents, table } from "./scienceKit.ts";

afterAll(() => clearFactions());

export const SPIRIT: FactionRecord = {
    ...blank("御灵者"), startScience: each(1),
    abilities: [{ item: "scienceIncomeNow", params: {} }, { item: "scienceSwap", params: params("scienceSwap") }],
};
export const DISGUISER: FactionRecord = {
    ...blank("伪装者"), startScience: each(2),
    abilities: [{ item: "scienceShift", params: params("scienceShift") }],
};

describe("学科下降（kit.science.lower）", () => {
    const { lower, crossedDown, canRise } = KIT.science;
    it("降几级就是几级，最低到 0；出一条学科事件（from 比 to 大）；一级都没降时什么都不出", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), law: 5 } });
        const a = lower(state, seat, "law", 2);
        expect(science(a.state, seat).law).toBe(3);
        expect(a.events).toEqual([{ type: "science", seat, discipline: "law", from: 5, to: 3 }]);
        const b = lower(state, seat, "law", 9);
        expect(science(b.state, seat).law).toBe(0);
        const c = lower(b.state, seat, "law", 1);
        expect(c.state).toBe(b.state);
        expect(c.events).toEqual([]);
        // 别的学科、别的玩家没动
        expect(science(a.state, seat).banking).toBe(1);
        expect(a.state.players[1 - seat]).toBe(state.players[1 - seat]);
    });
    it("下降不给也不扣能量", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), law: 7 } });
        expect(lower(state, seat, "law", 7).state.players[seat].power).toEqual(state.players[seat].power);
    });
    it("从 12 级降下来：12 级的位置空出来，别人能上去；自己再想回去就只能到 11 级", () => {
        const start = table(SPIRIT, { science: { ...each(1), banking: 12 }, keys: 1 });
        const { seat, other } = start;
        const state = withPlayer(own12(start.state, "banking", seat), other, { science: { ...each(0), banking: 11 }, keys: 1 });
        expect(scienceCap(state, other, "banking")).toBe(11);
        const down = lower(state, seat, "banking", 1).state;
        expect(down.board.level12.banking).toBeNull();
        expect(invariantErrors(down)).toEqual([]);
        expect(scienceCap(down, other, "banking")).toBe(12);
        const up = advanceScience(down, other, "banking", 1).state;
        expect(science(up, other).banking).toBe(12);
        expect(up.board.level12.banking).toBe(other);
        expect(scienceCap(up, seat, "banking")).toBe(11);
        expect(canRise(up, seat, "banking")).toBe(false);
        expect(invariantErrors(up)).toEqual([]);
    });
    it("从 12 级降下来又升回去：位置又占上", () => {
        const start = table(SPIRIT, { science: { ...each(1), banking: 12 }, keys: 1 });
        const down = lower(own12(start.state, "banking", start.seat), start.seat, "banking", 3).state;
        const up = advanceScience(down, start.seat, "banking", 3).state;
        expect(science(up, start.seat).banking).toBe(12);
        expect(up.board.level12.banking).toBe(start.seat);
    });
    it("别人占着 12 级时，自己从 11 级降下来不动那个位置", () => {
        const start = table(SPIRIT, { science: { ...each(1), banking: 11 }, keys: 1 });
        const state = withPlayer(own12(start.state, "banking", start.other), start.other, { science: { ...each(0), banking: 12 }, keys: 1 });
        expect(lower(state, start.seat, "banking", 2).state.board.level12.banking).toBe(start.other);
    });
    it("城市钥匙：8 级降到 7 级，那把钥匙空出来，可以用到别的学科上", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), banking: 8, law: 7 }, keys: 1 });
        expect(scienceCap(state, seat, "law")).toBe(7);
        expect(canRise(state, seat, "law")).toBe(false);
        const down = lower(state, seat, "banking", 1).state;
        expect(canRise(down, seat, "law")).toBe(true);
        const raised = advanceScience(down, seat, "law", 2, { useKey: true }).state;
        expect(science(raised, seat).law).toBe(9);
        // 钥匙现在在法律上，银行又上不去了
        expect(canRise(raised, seat, "banking")).toBe(false);
    });
    it("越过了哪几个能量格（3、5、7、12 级）：原来在那一级或更高、现在在它下面", () => {
        expect(crossedDown(6, 3)).toEqual([5]);
        expect(crossedDown(3, 2)).toEqual([3]);
        expect(crossedDown(12, 2)).toEqual([3, 5, 7, 12]);
        expect(crossedDown(12, 11)).toEqual([12]);
        expect(crossedDown(7, 7)).toEqual([]);
        expect(crossedDown(4, 3)).toEqual([]);
        expect(crossedDown(2, 0)).toEqual([]);
    });
});

describe("御灵者的记录", () => {
    it("合法；能力说明照填的数写出来；编号不变", () => {
        expect(validateRecord(SPIRIT)).toEqual([]);
        expect(recordToModule(SPIRIT).text.lines).toEqual([
            "学科升到 9 级时，当场拿一次那门学科的收入（银行 3 金币、法律 6 能量、工程 1 工具、医学 3 分）",
            "派系特殊行动（每轮一次）：一门学科降 1 级，另一门学科升 3 级",
        ]);
        expect(recordId(normalizeRecord(SPIRIT))).toBe("u-3c8e96ba7c365eb2");
    });
    it("能力说明里的 9 级收入和学科板上印的一样", () => {
        expect(SCIENCE_INCOME).toEqual({ banking: { coins: 3 }, law: { power: 6 }, engineering: { tools: 1 }, medicine: { vp: 3 } });
    });
    it("开局四门学科各 1 级", () => {
        expect(science(table(SPIRIT).state, table(SPIRIT).seat)).toEqual(each(1));
    });
});

describe("御灵者的特殊行动：一门降 1 级，另一门升 3 级", () => {
    it("列出 12 种降法升法（4 门里挑一门降、另外 3 门里挑一门升）", () => {
        const { state, seat } = table(SPIRIT);
        const args = actionArgs(state, seat, "scienceSwap");
        expect(args).toHaveLength(12);
        expect(args).toContainEqual({ down: "banking", up: "law" });
        expect(args).not.toContainEqual({ down: "law", up: "law" });
    });
    it("做：降的那门 −1、升的那门 +3，经过 3 级的能量格拿 1 能量；算主行动；这一轮用过了", () => {
        const { state, seat } = table(SPIRIT);
        const after = act(state, seat, "scienceSwap", { down: "banking", up: "law" });
        expect(science(after.state, seat)).toEqual({ banking: 0, law: 4, engineering: 1, medicine: 1 });
        expect(scienceEvents(after.events)).toEqual(["banking 1→0", "law 1→4"]);
        expect(powerFromScience(after.events)).toBe(1);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(after.state.pending).toEqual([]);
        expect(invariantErrors(after.state)).toEqual([]);
    });
    it("降的那门不够降的不列出", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), banking: 0 } });
        const args = actionArgs(state, seat, "scienceSwap") as { down: string; up: string }[];
        expect(args).toHaveLength(9);
        expect(args.some((a) => a.down === "banking")).toBe(false);
    });
    it("升的那门一级都升不动的也让做（12-15：规则允许）：照样降，升的那几级作废；按钮上和日志里写明", () => {
        const { state, seat, id } = table(SPIRIT, { science: { ...each(1), law: 7 }, keys: 0 });
        expect(actionArgs(state, seat, "scienceSwap")).toHaveLength(12);
        const options = factionModule(id)!.actions!(state, seat)[0].options!;
        const labelOf = (down: string, up: string) => options.find((o) => JSON.stringify(o.args) === JSON.stringify({ down, up }))!.label;
        expect(labelOf("banking", "law")).toBe("银行 −1，法律 +3（升不动，作废）");
        expect(labelOf("banking", "engineering")).toBe("银行 −1，工程 +3");
        const after = act(state, seat, "scienceSwap", { down: "banking", up: "law" });
        expect(science(after.state, seat)).toEqual({ banking: 0, law: 7, engineering: 1, medicine: 1 });
        expect(scienceEvents(after.events)).toEqual(["banking 1→0"]);
        expect(after.events).toContainEqual({ type: "faction", seat, text: "法律升不动，3 级作废" });
        expect(after.state.turn?.mainActionDone).toBe(true);
        // 12 级有人、自己在 11 级：一样
        const start = table(SPIRIT, { science: { ...each(1), law: 11 }, keys: 1 });
        const taken = withPlayer(own12(start.state, "law", start.other), start.other, { science: { ...each(0), law: 12 }, keys: 1 });
        const blocked = act(taken, start.seat, "scienceSwap", { down: "banking", up: "law" });
        expect(science(blocked.state, start.seat)).toMatchObject({ banking: 0, law: 11 });
        expect(blocked.events).toContainEqual({ type: "faction", seat: start.seat, text: "法律升不动，3 级作废" });
    });
    it("降下来空出钥匙的算进去：银行 8 级占着唯一的钥匙、法律 7 级，“银行降、法律升”升得动，“工程降、法律升”升不动", () => {
        const { state, seat, id } = table(SPIRIT, { science: { ...each(1), banking: 8, law: 7 }, keys: 1 });
        const options = factionModule(id)!.actions!(state, seat)[0].options!;
        const labelOf = (down: string, up: string) => options.find((o) => JSON.stringify(o.args) === JSON.stringify({ down, up }))!.label;
        expect(labelOf("banking", "law")).toBe("银行 −1，法律 +3");
        expect(labelOf("engineering", "law")).toBe("工程 −1，法律 +3（升不动，作废）");
        const paused = act(state, seat, "scienceSwap", { down: "banking", up: "law" }).state;
        expect(paused.pending[0]).toMatchObject({ seat, kind: "scienceKey", discipline: "law", levels: 3 });
        const after = applyMove(paused, seat, { t: "decide", id: paused.pending[0].id, choice: { kind: "scienceKey", useKey: true } }).state;
        expect(science(after, seat)).toMatchObject({ banking: 7, law: 10 });
    });
    it("升的时候超过上限的作废，日志里写作废了几级：10 级升 3 级只到 12 级；没有钥匙的 6 级升 3 级只到 7 级", () => {
        const high = table(SPIRIT, { science: { ...each(1), law: 10 }, keys: 1 });
        const a = act(high.state, high.seat, "scienceSwap", { down: "banking", up: "law" });
        expect(science(a.state, high.seat).law).toBe(12);
        expect(a.events).toContainEqual({ type: "faction", seat: high.seat, text: "法律只升了 2 级，1 级作废" });
        const low = table(SPIRIT, { science: { ...each(1), law: 6 }, keys: 0 });
        const b = act(low.state, low.seat, "scienceSwap", { down: "banking", up: "law" });
        expect(science(b.state, low.seat).law).toBe(7);
        expect(b.events).toContainEqual({ type: "faction", seat: low.seat, text: "法律只升了 1 级，2 级作废" });
    });
    it("从 12 级降下来的那门：12 级的位置空出来", () => {
        const start = table(SPIRIT, { science: { ...each(1), banking: 12 }, keys: 1 });
        const after = act(own12(start.state, "banking", start.seat), start.seat, "scienceSwap", { down: "banking", up: "law" }).state;
        expect(science(after, start.seat).banking).toBe(11);
        expect(after.board.level12.banking).toBeNull();
        expect(invariantErrors(after)).toEqual([]);
    });
    it("每轮一次：做过以后不再列出，玩家卡片写着用过了；下一轮开始清掉", () => {
        const { state, seat, id } = table(SPIRIT);
        const after = act(state, seat, "scienceSwap", { down: "banking", up: "law" }).state;
        const again = { ...after, turn: { seat, mainActionDone: false, builtHexes: [] } };
        expect(actionArgs(again, seat, "scienceSwap")).toEqual([]);
        expect(validateMove(again, seat, { t: "factionAction", action: "scienceSwap", args: { down: "law", up: "banking" } })).not.toBeNull();
        expect(factionModule(id)!.status!(again.players[seat])).toEqual([{ label: "派系特殊行动", value: "这一轮用过了" }]);
        const next = factionModule(id)!.roundStart!(again, seat).state;
        expect(factionModule(id)!.status!(next.players[seat])).toEqual([{ label: "派系特殊行动", value: "这一轮还能用" }]);
        expect(actionArgs(next, seat, "scienceSwap").length).toBeGreaterThan(0);
    });
    it("已经做过主行动就不能做；没列出来的降法升法不能做", () => {
        const { state, seat } = table(SPIRIT);
        const done = { ...state, turn: { seat, mainActionDone: true, builtHexes: [] } };
        expect(validateMove(done, seat, { t: "factionAction", action: "scienceSwap", args: { down: "banking", up: "law" } })).not.toBeNull();
        expect(validateMove(state, seat, { t: "factionAction", action: "scienceSwap", args: { down: "law", up: "law" } })).toBe("invalid-choice");
    });
    it("降几级、升几级可以改；勾了“不算主行动”做完还能做主行动，说明里写明", () => {
        const record = { ...blank("改过的"), startScience: each(3), abilities: [{ item: "scienceSwap", params: params("scienceSwap", { down: 2, up: 5, free: true }) }] };
        expect(recordToModule(record).text.lines).toEqual(["派系特殊行动（每轮一次，不算主行动）：一门学科降 2 级，另一门学科升 5 级"]);
        const { state, seat } = table(record);
        const after = act(state, seat, "scienceSwap", { down: "medicine", up: "engineering" }).state;
        expect(science(after, seat)).toMatchObject({ medicine: 1, engineering: 7 });
        expect(after.turn?.mainActionDone).toBe(false);
    });
    it("和别的占八边形的项只能选一样", () => {
        const both = { ...SPIRIT, abilities: [...SPIRIT.abilities, DISGUISER.abilities[0]] };
        expect(validateRecord(both).join()).toContain("只有一个位置");
        const withOld = { ...SPIRIT, abilities: [...SPIRIT.abilities, { item: "special", params: params("special", { gain: { coins: 1 } }) }] };
        expect(validateRecord(withOld).join()).toContain("只有一个位置");
    });
    it("参数越界的记录不合法", () => {
        const bad = { ...SPIRIT, abilities: [{ item: "scienceSwap", params: params("scienceSwap", { down: 4 }) }] };
        expect(validateRecord(bad)).not.toEqual([]);
    });
});

describe("学科升到 9 级时，当场拿一次那门学科的收入", () => {
    it("特殊行动把银行从 7 级升到 10 级：当场拿 3 金币", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), banking: 7 }, keys: 1 });
        const paused = act(state, seat, "scienceSwap", { down: "law", up: "banking" }).state;
        const after = applyMove(paused, seat, { t: "decide", id: paused.pending[0].id, choice: { kind: "scienceKey", useKey: true } });
        expect(science(after.state, seat).banking).toBe(10);
        expect(after.state.players[seat].coins - state.players[seat].coins).toBe(3);
        expect(after.events).toContainEqual({ type: "faction", seat, text: "银行升到 9 级，当场拿一次收入" });
    });
    it("四门各是各的：法律 6 能量、工程 1 工具、医学 3 分", () => {
        const gain = (up: Discipline) => {
            const { state, seat } = table(SPIRIT, { science: { ...each(1), [up]: 8 }, keys: 1 });
            const down = up === "banking" ? "law" : "banking";
            return { before: state.players[seat], after: act(state, seat, "scienceSwap", { down, up }) };
        };
        const law = gain("law");
        expect(law.after.events).toContainEqual({ type: "resources", seat: expect.any(Number), delta: { power: 6 }, reason: "faction" });
        const engineering = gain("engineering");
        expect(engineering.after.state.players.find((p) => p.faction === engineering.before.faction)!.tools - engineering.before.tools).toBe(1);
        const medicine = gain("medicine");
        expect(medicine.after.state.players.find((p) => p.faction === medicine.before.faction)!.vp - medicine.before.vp).toBe(3);
    });
    it("已经在 9 级以上再往上升不给；没到 9 级不给", () => {
        const high = table(SPIRIT, { science: { ...each(1), banking: 9 }, keys: 1 });
        expect(act(high.state, high.seat, "scienceSwap", { down: "law", up: "banking" }).state.players[high.seat].coins).toBe(high.state.players[high.seat].coins);
        const low = table(SPIRIT, { science: { ...each(1), banking: 5 }, keys: 1 });
        expect(act(low.state, low.seat, "scienceSwap", { down: "law", up: "banking" }).state.players[low.seat].coins).toBe(low.state.players[low.seat].coins);
    });
    it("降下去再升上来还给：银行 9 级降到 8 级，下一轮再升回去又拿 3 金币", () => {
        const { state, seat, id } = table(SPIRIT, { science: { ...each(1), banking: 9 }, keys: 2 });
        const down = act(state, seat, "scienceSwap", { down: "banking", up: "law" }).state;
        expect(science(down, seat).banking).toBe(8);
        expect(down.players[seat].coins).toBe(state.players[seat].coins);
        const next = turnOf(factionModule(id)!.roundStart!(down, seat).state, seat);
        const up = act(next, seat, "scienceSwap", { down: "engineering", up: "banking" }).state;
        expect(science(up, seat).banking).toBe(11);
        expect(up.players[seat].coins - next.players[seat].coins).toBe(3);
    });
    it("派学者升上去的也给：银行 7 级派学者到第一格（+3 级）到 10 级，拿 3 金币", () => {
        const { state, seat } = table(SPIRIT, { science: { ...each(1), banking: 7 }, keys: 1, scholars: 1 });
        const paused = applyMove(state, seat, { t: "sendScholar", discipline: "banking", space: 0 }).state;
        const after = applyMove(paused, seat, { t: "decide", id: paused.pending[0].id, choice: { kind: "scienceKey", useKey: true } }).state;
        expect(science(after, seat).banking).toBe(10);
        expect(after.players[seat].coins - state.players[seat].coins).toBe(3);
    });
    it("别人升到 9 级不给自己；引擎在收入阶段已经当场补过的不再多给", () => {
        const { state, seat, other, id } = table(SPIRIT);
        const hook = factionModule(id)!.afterMove!;
        const step = (events: GameEvent[]) => hook(state, seat, { actor: seat, move: { t: "pass" } as Move, events });
        const mine: GameEvent = { type: "science", seat, discipline: "banking", from: 8, to: 9 };
        expect(step([mine]).state.players[seat].coins - state.players[seat].coins).toBe(3);
        expect(step([{ ...mine, seat: other }]).state).toBe(state);
        expect(step([mine, { type: "resources", seat, delta: { coins: 3 }, reason: "scienceIncome" }]).state).toBe(state);
        // 一步里升了两门：补过的那一门不给，没补过的那一门给
        const two = step([mine, { type: "resources", seat, delta: { coins: 3 }, reason: "scienceIncome" }, { type: "science", seat, discipline: "engineering", from: 7, to: 9 }]);
        expect(two.state.players[seat].coins).toBe(state.players[seat].coins);
        expect(two.state.players[seat].tools - state.players[seat].tools).toBe(1);
    });
});

describe("伪装者的记录", () => {
    it("合法；能力说明照填的数写出来；两个专属决定有标题；编号不变", () => {
        expect(validateRecord(DISGUISER)).toEqual([]);
        const text = recordToModule(DISGUISER).text;
        expect(text.lines).toEqual(["派系特殊行动（每轮一次）：先把学科降 1~4 格（可以分在几门学科上），再把这一次没降过的学科升同样多格（可以少升）"]);
        expect(Object.keys(text.decisions ?? {}).sort()).toEqual(["scienceShiftDown", "scienceShiftUp"]);
        expect(recordId(normalizeRecord(DISGUISER))).toBe("u-97fd8df769906f27");
    });
    it("开局四门学科各 2 级", () => {
        expect(science(table(DISGUISER).state, table(DISGUISER).seat)).toEqual(each(2));
    });
});

describe("伪装者的特殊行动：降几格就升几格（可以少升），先降再升，升的不能是降过的，最多降 4 格", () => {
    it("行动菜单、决定面板上的字写得短（按钮窄）：降了几格、还剩几格只写在最后一个选项上；标题里写着最多降几格", () => {
        const { state, seat } = table(DISGUISER);
        expect(actionLabels(state, seat, "scienceShift")).toEqual([
            "派系特殊行动", "银行 −1，接着再降或升别的", "法律 −1，接着再降或升别的", "工程 −1，接着再降或升别的", "医学 −1，接着再降或升别的",
        ]);
        let s = choose(act(state, seat, "scienceShift", "banking").state, seat, "law").state;
        expect(decisionTitle(s)).toBe("再降哪一门学科（一次最多降 4 格；降几格就升几格，降过的学科不能升）");
        expect(choiceLabels(s)).toEqual(["银行 −1", "法律 −1", "工程 −1", "医学 −1", "不降了：已经降了 2 格，去升 2 格"]);
        s = choose(s, seat, "stop").state;
        expect(decisionTitle(s)).toBe("升哪一门学科（这一次降过的学科不能升）");
        expect(choiceLabels(s)).toEqual(["工程 +1", "医学 +1", "不升了（剩下 2 格作废）"]);
        // 最多降几格改成 2：标题跟着变
        const two = table({ ...DISGUISER, abilities: [{ item: "scienceShift", params: params("scienceShift", { max: 2 }) }] });
        expect(decisionTitle(act(two.state, two.seat, "scienceShift", "banking").state)).toContain("一次最多降 2 格");
        // 最多 1 格：能力说明不写成“1~1 格”
        const one = table({ ...DISGUISER, abilities: [{ item: "scienceShift", params: params("scienceShift", { max: 1 }) }] });
        expect(factionModule(one.id)!.text.lines).toEqual(["派系特殊行动（每轮一次）：先把一门学科降 1 格，再把另一门学科升 1 格（可以不升）"]);
    });
    it("行动本身降第一格（4 门都能选）；接着问降哪一门，可以选“不降了”", () => {
        const { state, seat } = table(DISGUISER);
        expect(actionArgs(state, seat, "scienceShift")).toEqual([...DISCIPLINES]);
        const after = act(state, seat, "scienceShift", "banking");
        expect(science(after.state, seat).banking).toBe(1);
        expect(after.state.pending[0]).toMatchObject({ kind: "faction", key: "scienceShiftDown", seat, data: { lowered: ["banking"], n: 1 } });
        expect(choiceValues(after.state, seat)).toEqual([...DISCIPLINES, "stop"]);
        expect(after.state.turn?.mainActionDone).toBe(true);
    });
    it("降满 4 格（银行 2 格、法律 2 格）就自动去升 4 格：只能升工程、医学；升完没有等着的决定", () => {
        const { state, seat } = table(DISGUISER);
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(s, seat, "banking").state;
        s = choose(s, seat, "law").state;
        // 银行已经 0 级，不能再降
        expect(choiceValues(s, seat)).toEqual(["law", "engineering", "medicine", "stop"]);
        s = choose(s, seat, "law").state;
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "scienceShiftUp", data: { lowered: ["banking", "law"], n: 4 } });
        expect(choiceValues(s, seat)).toEqual(["engineering", "medicine", "stop"]);
        const events: GameEvent[] = [];
        for (const d of ["engineering", "engineering", "engineering", "medicine"] as const) {
            const step = choose(s, seat, d);
            s = step.state;
            events.push(...step.events);
        }
        expect(science(s, seat)).toEqual({ banking: 0, law: 0, engineering: 5, medicine: 3 });
        // 工程经过 3 级、5 级的能量格（1 + 2），医学经过 3 级（1）
        expect(powerFromScience(events)).toBe(4);
        expect(s.pending).toEqual([]);
        expect(invariantErrors(s)).toEqual([]);
    });
    it("降 1 格就选“不降了”：升 1 格就结束", () => {
        const { state, seat } = table(DISGUISER);
        let s = act(state, seat, "scienceShift", "medicine").state;
        s = choose(s, seat, "stop").state;
        expect(s.pending[0]).toMatchObject({ key: "scienceShiftUp", data: { lowered: ["medicine"], n: 1 } });
        expect(choiceValues(s, seat)).toEqual(["banking", "law", "engineering", "stop"]);
        s = choose(s, seat, "law").state;
        expect(science(s, seat)).toEqual({ banking: 2, law: 3, engineering: 2, medicine: 1 });
        expect(s.pending).toEqual([]);
    });
    it("四门都能降（12-15：规则允许）：降过 3 门以后第 4 门也让降；四门都降过就没有能升的了，全部作废", () => {
        const { state, seat } = table(DISGUISER);
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(s, seat, "law").state;
        s = choose(s, seat, "engineering").state;
        expect(choiceValues(s, seat)).toEqual([...DISCIPLINES, "stop"]);
        const last = choose(s, seat, "medicine");
        expect(science(last.state, seat)).toEqual(each(1));
        expect(last.state.pending).toEqual([]);
        expect(last.events).toContainEqual({ type: "faction", seat, text: "四门学科都降过了，4 格作废" });
        // 降了 3 门就停：只能升剩下的那一门
        const three = choose(s, seat, "stop").state;
        expect(choiceValues(three, seat)).toEqual(["medicine", "stop"]);
    });
    it("升的时候可以不升了（12-15：规则允许）：剩下的格数作废，日志里写一句", () => {
        const { state, seat } = table(DISGUISER);
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(s, seat, "banking").state;
        s = choose(s, seat, "stop").state;
        s = choose(s, seat, "law").state;
        expect(s.pending[0]).toMatchObject({ key: "scienceShiftUp", data: { n: 1 } });
        const last = choose(s, seat, "stop");
        expect(science(last.state, seat)).toEqual({ banking: 0, law: 3, engineering: 2, medicine: 2 });
        expect(last.state.pending).toEqual([]);
        expect(last.events).toContainEqual({ type: "faction", seat, text: "不升了，剩下 1 格作废" });
        // 一格都不升也行
        const none = choose(choose(act(state, seat, "scienceShift", "banking").state, seat, "stop").state, seat, "stop");
        expect(science(none.state, seat)).toEqual({ ...each(2), banking: 1 });
        expect(none.state.pending).toEqual([]);
    });
    it("升的学科不能是这一次降过的：回应降过的学科不合法", () => {
        const { state, seat } = table(DISGUISER);
        const s = choose(act(state, seat, "scienceShift", "banking").state, seat, "stop").state;
        expect(validateMove(s, seat, { t: "decide", id: s.pending[0].id, choice: { kind: "faction", value: "banking" } })).not.toBeNull();
    });
    it("没降过的学科都升不动了，剩下的格数作废：只有医学升得动、还只能升 1 级", () => {
        // 没有钥匙：法律、工程卡在 7 级，医学 6 级还能升 1 级
        const { state, seat } = table(DISGUISER, { science: { banking: 4, law: 7, engineering: 7, medicine: 6 }, keys: 0 });
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(s, seat, "banking").state;
        s = choose(s, seat, "stop").state;
        expect(choiceValues(s, seat)).toEqual(["medicine", "stop"]);
        const last = choose(s, seat, "medicine");
        expect(science(last.state, seat)).toEqual({ banking: 2, law: 7, engineering: 7, medicine: 7 });
        expect(last.state.pending).toEqual([]);
        expect(last.events).toContainEqual({ type: "faction", seat, text: "没降过的学科都升不动，剩下 1 格作废" });
    });
    it("降了以后没有学科升得动（白降）也让降（12-15：规则允许）：不问升哪一门，日志里写作废；四门都是 0 级时行动不列出", () => {
        // 没有钥匙，四门都卡在 7 级：降哪一门以后别的都升不动
        const stuck = table(DISGUISER, { science: each(7), keys: 0 });
        expect(actionArgs(stuck.state, stuck.seat, "scienceShift")).toEqual([...DISCIPLINES]);
        const down = act(stuck.state, stuck.seat, "scienceShift", "banking").state;
        expect(choiceValues(down, stuck.seat)).toEqual([...DISCIPLINES, "stop"]);
        const last = choose(down, stuck.seat, "stop");
        expect(science(last.state, stuck.seat)).toEqual({ ...each(7), banking: 6 });
        expect(last.state.pending).toEqual([]);
        expect(last.events).toContainEqual({ type: "faction", seat: stuck.seat, text: "没降过的学科都升不动，1 格作废" });
        // 四门都是 0 级：没有能降的
        const zero = table(DISGUISER, { science: each(0) });
        expect(actionArgs(zero.state, zero.seat, "scienceShift")).toEqual([]);
        // 只有一门有级：能降它，升别的
        const one = table(DISGUISER, { science: { ...each(0), law: 1 } });
        expect(actionArgs(one.state, one.seat, "scienceShift")).toEqual(["law"]);
    });
    it("降下来空出钥匙的算进去：银行 8 级占着唯一的钥匙、别的都卡在 7 级，降银行以后别的就升得动了", () => {
        const { state, seat } = table(DISGUISER, { science: { banking: 8, law: 7, engineering: 7, medicine: 7 }, keys: 1 });
        expect(actionArgs(state, seat, "scienceShift")).toContain("banking");
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(s, seat, "stop").state;
        s = choose(s, seat, "law").state;
        s = applyMove(s, seat, { t: "decide", id: s.pending[0].id, choice: { kind: "scienceKey", useKey: true } }).state;
        expect(science(s, seat)).toEqual({ banking: 7, law: 8, engineering: 7, medicine: 7 });
    });
    it("从 12 级降下来：12 级的位置空出来", () => {
        const start = table(DISGUISER, { science: { ...each(2), banking: 12 }, keys: 1 });
        const s = act(own12(start.state, "banking", start.seat), start.seat, "scienceShift", "banking").state;
        expect(s.board.level12.banking).toBeNull();
        expect(invariantErrors(s)).toEqual([]);
    });
    it("每轮一次：这一轮做过了不再列出；下一轮开始清掉", () => {
        const { state, seat, id } = table(DISGUISER);
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(choose(s, seat, "stop").state, seat, "law").state;
        const again = { ...s, turn: { seat, mainActionDone: false, builtHexes: [] } };
        expect(actionArgs(again, seat, "scienceShift")).toEqual([]);
        expect(actionArgs(factionModule(id)!.roundStart!(again, seat).state, seat, "scienceShift").length).toBeGreaterThan(0);
    });
    it("最多降几格可以改：填 1 就是降 1 格升 1 格，不再问降哪一门", () => {
        const record = { ...blank("只换一格"), startScience: each(2), abilities: [{ item: "scienceShift", params: params("scienceShift", { max: 1 }) }] };
        const { state, seat } = table(record);
        const s = act(state, seat, "scienceShift", "banking").state;
        expect(s.pending[0]).toMatchObject({ key: "scienceShiftUp", data: { n: 1 } });
    });
    it("和宫殿板块 18（每前进 1 级学科得 1 分）同局：特殊行动升的每一格照常得 1 分，降级不扣分（12-15 定的）", () => {
        const start = table(DISGUISER);
        const p = start.state.players[start.seat];
        const state = withPlayer(start.state, start.seat, { palaceTile: 18, buildingsLeft: { ...p.buildingsLeft, palace: 0 } });
        let s = act(state, start.seat, "scienceShift", "banking").state;
        s = choose(s, start.seat, "banking").state;
        expect(s.players[start.seat].vp).toBe(state.players[start.seat].vp);
        s = choose(s, start.seat, "stop").state;
        s = choose(s, start.seat, "law").state;
        s = choose(s, start.seat, "medicine").state;
        expect(s.players[start.seat].vp - state.players[start.seat].vp).toBe(2);
    });
});

describe("准入测试：御灵者、伪装者", () => {
    for (const [i, record] of [SPIRIT, DISGUISER].entries()) {
        it(`${record.name}`, () => {
            const id = registerRecord(record);
            const report = FULL
                ? acceptFaction(id, { options: { expansion: true }, seed: `m75-${i}` })
                : acceptFaction(id, { playerCounts: [3 + i], modes: [MODES[(i + 1) % MODES.length]], options: { expansion: true }, seed: `m75-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(FULL ? 12 : 1);
            expect(report.openings).toBe(OPPONENTS);
            // 电脑真的做过派系特殊行动、回应过专属决定
            for (const [key, n] of Object.entries(report.used)) expect(n, key).toBeGreaterThan(0);
        }, 600_000);
    }
});

describe("和已有的项碰上", () => {
    it("“第一次达成时：有一门学科到 N 级”：达成过以后降下去再升上来，不再给第二次；降下去的那一步也不会倒扣", () => {
        const record: FactionRecord = {
            ...blank("达成再降"), startScience: each(1),
            abilities: [
                { item: "firstReach", params: params("firstReach", { what: "anyScience", n: 4, getGain: { coins: 2 } }) },
                { item: "scienceSwap", params: params("scienceSwap") },
            ],
        };
        expect(validateRecord(record)).toEqual([]);
        const { state, seat, id } = table(record);
        const next = (s: GameState) => turnOf(factionModule(id)!.roundStart!(s, seat).state, seat);
        // 第 1 轮：法律 1 → 4 级，第一次到 4 级，得 2 金币
        const first = act(state, seat, "scienceSwap", { down: "banking", up: "law" }).state;
        expect(science(first, seat).law).toBe(4);
        expect(first.players[seat].coins - state.players[seat].coins).toBe(2);
        // 第 2 轮：法律降回 3 级（工程升），不扣
        const second = act(next(first), seat, "scienceSwap", { down: "law", up: "engineering" }).state;
        expect(science(second, seat).law).toBe(3);
        expect(second.players[seat].coins).toBe(first.players[seat].coins);
        // 第 3 轮：法律又升过 4 级，不再给
        const third = act(next(second), seat, "scienceSwap", { down: "medicine", up: "law" }).state;
        expect(science(third, seat).law).toBe(6);
        expect(third.players[seat].coins).toBe(first.players[seat].coins);
        expect(factionModule(id)!.status!(third.players[seat])).toContainEqual({ label: "第一次达成", value: "学科 4 级 ✓" });
    });
    it("“第一次达成时：四门学科都到 N 级”：到过以后有一门降下去了，也不会再给", () => {
        const record: FactionRecord = {
            ...blank("四门再降"), startScience: each(2),
            abilities: [
                { item: "firstReach", params: params("firstReach", { what: "allScience", n: 2, getGain: { coins: 3 } }) },
                { item: "scienceShift", params: params("scienceShift") },
            ],
        };
        expect(validateRecord(record)).toEqual([]);
        // 开局四门各 2 级：开局摆放结束时就达成了，3 金币已经拿过
        const { state, seat } = table(record);
        expect(factionModule(recordId(normalizeRecord(record)))!.status!(state.players[seat])).toContainEqual({ label: "第一次达成", value: "四门 2 级 ✓" });
        let s = act(state, seat, "scienceShift", "banking").state;
        s = choose(choose(s, seat, "stop").state, seat, "law").state;
        expect(science(s, seat)).toEqual({ banking: 1, law: 3, engineering: 2, medicine: 2 });
        expect(s.players[seat].coins).toBe(state.players[seat].coins);
    });
});

describe("和别的能力混着用：八边形给这两个特殊行动，清单里别的项随机挑着选上，轮到自己能做就先做它，打到终局", () => {
    // 随机走的电脑在能做的事很多的派系上不一定挑到特殊行动（combos-max.test.ts 里那两局就是），这里逼着它能做就做：
    // 学科一边被这两个行动降下去，一边被清单里别的能力（开局、收入、组城、第一次达成……）升上来，每一步查局面。
    // 参数都是随机填的（每一项都拉满的派系学科升得太快，开局不久四门就卡在 7 级或到了顶，这两个行动几乎做不了；
    // 拉满的在 combos-max.test.ts 里各有一局）。平常各打一局，彻底版各打三局。
    // 一局里能做几次看学科卡没卡住，不一定每轮都能做；只要求这几局加起来真的做过
    const games = FULL ? 3 : 1;
    for (const [i, special] of ["scienceSwap", "scienceShift"].entries()) {
        const random = randomFrom(7500 + i);
        const record = build(`混着用${i + 1}`, null, random, "random", (item) => item.key === special);
        for (const ability of build("x", null, random, "random", (item) => item.key !== special && random() < 0.6).abilities) {
            const next = { ...record, abilities: [...record.abilities, ability] };
            if (validateRecord(next).length === 0) record.abilities = next.abilities;
        }
        it(`${special}：选了 ${record.abilities.length} 项，3 人打 ${games} 局`, () => {
            expect(validateRecord(record)).toEqual([]);
            expect(record.abilities.some((a) => a.item === special)).toBe(true);
            const id = registerRecord(record);
            let done = 0;
            for (let game = 0; game < games; game++) {
                let state = draftGame([{ faction: id }, { faction: "goblins" }, { faction: "felines" }], { expansion: true, diyBalance: true, diyTiles: true }, `mix-${special}-${game}`);
                for (let steps = 0; state.phase !== "ended"; steps++) {
                    expect(steps, "走了 9000 步还没结束").toBeLessThan(9000);
                    const seat = state.pending[0]?.seat ?? state.turn!.seat;
                    const moves = getLegalMoves(state, seat);
                    expect(moves.length, `第 ${steps} 步卡住了`).toBeGreaterThan(0);
                    const mine = moves.filter((m) => m.t === "factionAction" && m.action === special);
                    if (mine.length > 0) done++;
                    // 随机走的电脑在最后一轮不肯主动 pass（bot.ts 的规定），凑出来的派系要是资源滚起来
                    // （25-12-30 加了游侠这项以后抽到的那份有 285 金币），就一直做下去、这局打不完；
                    // 走久了就挑 pass 收尾，跟人一样，不影响这里要查的东西
                    const passes = steps > 6000 ? moves.filter((m) => m.t === "pass") : [];
                    state = applyMove(state, seat, mine.length > 0
                        ? mine[Math.floor(random() * mine.length)]
                        : passes.length > 0 ? passes[0] : pickRandomMove(state, moves, random)).state;
                    expect(invariantErrors(state), `第 ${steps} 步`).toEqual([]);
                    // 每门学科"12 级是谁"记的和实际的对得上：记着的人确实在 12 级；在 12 级的人就是记着的那个
                    for (const d of DISCIPLINES) {
                        const at12 = state.players.filter((p) => p.science[d] === SCIENCE_MAX).map((p) => p.seat);
                        expect(at12, `第 ${steps} 步 ${d}`).toEqual(state.board.level12[d] === null ? [] : [state.board.level12[d]]);
                    }
                }
                expect(state.round).toBe(6);
            }
            expect(done, `${special} 做了几次`).toBeGreaterThan(0);
        }, 600_000);
    }
});

describe("御灵者、伪装者的橙色八边形位置", () => {
    it("挂在 FactionModule.text.spot 上（老版 617×413 卡按派系板 900×610 换算）", () => {
        expect(recordToModule(SPIRIT).text.spot).toEqual({ x: 0.1226, y: 0.366, d: 0.206 });
        expect(recordToModule(DISGUISER).text.spot).toEqual({ x: 0.1218, y: 0.547, d: 0.222 });
    });
});
