// 护宝人（DIY）：起始 2 经济学。
// 收入阶段：可以把本轮收入里的金币、工具、书、学者锁进藏宝库（不是收入里拿到的不能锁），
// 锁学者时供应区随之减少（那段时间既不在手上、也不在供应堆）。
// 自己执行跳过行动之后取回，取回时翻倍：书还是原来的颜色，学者也翻倍（锁着的回来 + 从供应区补一份）。
// 第 6 大轮的收入阶段不问。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, factionModule, getLegalMoves, incomeOf, invariantErrors, validateMove,
    type FactionDecision, type FactionId, type GameState, type Json, type Move, type PlayerState, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { placeAll, seatOf, setsGame, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const KEEPER: FactionRecord = {
    ...blank("护宝人"),
    startScience: { banking: 2 },
    abilities: [{ item: "treasureVault", params: {} }],
};

/** 藏宝库记的东西（翻倍前的数） */
const vaultOf = (state: GameState, seat: Seat) => state.players[seat].ext?.treasureVault as
    { coins: number; tools: number; scholars: number; books: Record<string, number> } | undefined;

interface Spot { state: GameState; seat: Seat; id: FactionId }

/** 开局摆完，停在收入阶段（藏宝库的决定排在最前面） */
function incomeStart(overrides: Partial<PlayerState> = {}): Spot {
    const id = registerRecord(KEEPER);
    let state = placeAll(setsGame([id, "goblins"], { expansion: true })).state;
    for (let guard = 0; guard < 12; guard += 1) {
        const d = state.pending[0];
        if (d !== undefined && d.kind === "faction" && d.key === "treasureVault") break;
        if (d === undefined) break;
        state = applyMove(state, d.seat, getLegalMoves(state, d.seat)[0]).state;
    }
    const seat = seatOf(state, id);
    if (Object.keys(overrides).length > 0) state = withPlayer(state, seat, overrides);
    return { state, seat, id };
}

/** 现在这一步能挑的选项（带中文说明） */
function optionsOf(spot: Spot, state: GameState) {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "faction" || d.key !== "treasureVault") throw new Error(`等着的不是藏宝库的决定：${d?.kind}`);
    return factionModule(spot.id)!.choices!(state, spot.seat, d as FactionDecision);
}

/** 回应一次藏宝库的决定 */
function choose(spot: Spot, state: GameState, value: Json): GameState {
    const d = state.pending[0];
    return applyMove(state, spot.seat, { t: "decide", id: d.id, choice: { kind: "faction", value } }).state;
}

/** 一步一步挑"不放"（每步都挑 0），直到轮到要看的那一步 */
function walkTo(spot: Spot, state: GameState, want: (label: string) => boolean): { state: GameState; value: Json } {
    let s = state;
    for (let guard = 0; guard < 10; guard += 1) {
        const list = optionsOf(spot, s);
        const hit = list.find((c) => want(c.label));
        if (hit !== undefined) return { state: s, value: hit.value };
        const zero = list.find((c) => (c.value as { count?: number }).count === 0);
        if (zero === undefined) throw new Error(`这一步没有"不放"：${list.map((c) => c.label).join("、")}`);
        s = choose(spot, s, zero.value);
    }
    throw new Error("没走到要看的那一步");
}

/** 剩下的都不放，把这串决定收尾 */
function finishVault(spot: Spot, state: GameState): GameState {
    let s = state;
    for (let guard = 0; guard < 10; guard += 1) {
        const d = s.pending[0];
        if (d === undefined || d.kind !== "faction" || d.key !== "treasureVault") return s;
        s = choose(spot, s, { stop: true });
    }
    throw new Error("收不了尾");
}

/** 自己跳过行动这一步（直接叫能力的 afterMove） */
function passOf(spot: Spot, state: GameState) {
    const move = { t: "pass", bonusTile: null } as Move;
    return factionModule(spot.id)!.afterMove!(state, spot.seat, {
        actor: spot.seat,
        move,
        events: [{ type: "passed", seat: spot.seat, bonusTile: null }],
    });
}

describe("护宝人：收入时锁进藏宝库", () => {
    it("收入阶段问一次，先问收入里有的那一种；选项 0~收入数目（手上再多也只按收入封顶）；起始 2 经济学", () => {
        const spot = incomeStart({ coins: 40, tools: 20 });
        expect(factionDef(spot.id).startScience).toEqual({ banking: 2 });
        const state = spot.state;
        expect(state.phase).toBe("income");
        const income = incomeOf(state.players[spot.seat], state.options, state.bridges, state.hexes);
        const list = optionsOf(spot, state);
        // 沙漠规划板：收入里有工具
        expect(income.tools).toBeGreaterThan(0);
        expect(list.length).toBe((income.tools ?? 0) + 1);
        expect(list[0].label).toContain("工具");
        expect((list[0].value as { count: number }).count).toBe(0);
        expect((list[list.length - 1].value as { count: number }).count).toBe(income.tools);
    });

    it("锁 1 个工具：手上少 1 个，藏宝库按翻倍前的数量记 1 个（不是 2 个）", () => {
        const spot = incomeStart({ planning: "desert", coins: 40, tools: 20 });
        const at = walkTo(spot, spot.state, (label) => label.includes("工具"));
        const before = at.state.players[spot.seat];
        const locked = finishVault(spot, choose(spot, at.state, { count: 1 }));
        expect(locked.players[spot.seat].tools).toBe(before.tools - 1);
        expect(vaultOf(locked, spot.seat)).toMatchObject({ coins: 0, tools: 1, scholars: 0 });
        expect(invariantErrors(locked)).toEqual([]);
    });

    it("超过收入的数目挑不动", () => {
        const spot = incomeStart({ planning: "desert" });
        const state = spot.state;
        const d = state.pending[0];
        const income = incomeOf(state.players[spot.seat], state.options, state.bridges, state.hexes);
        const tooMany = (income.tools ?? 0) + 1;
        expect(validateMove(state, spot.seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { count: tooMany } } })).not.toBeNull();
        expect(validateMove(state, spot.seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { count: 1 } } })).toBeNull();
    });

    it("锁书：当场定颜色，收入里那几本任选颜色的书跟着少一本，藏宝库记 1 本科目对应的书", () => {
        const spot = incomeStart({ planning: "desert" });
        const state = spot.state;
        const incomeBook = { id: `income-${state.round}-${spot.seat}`, seat: spot.seat, kind: "bookColor" as const, count: 2 };
        const forged: GameState = { ...state, pending: [...state.pending, incomeBook] };
        const at = walkTo(spot, forged, (label) => label.includes("法律学书"));
        const locked = finishVault(spot, choose(spot, at.state, { count: 1 }));
        expect(vaultOf(locked, spot.seat)?.books).toMatchObject({ law: 1 });
        // 收入里原来要选 2 本书的颜色，锁进去 1 本就只剩 1 本
        const colors = locked.pending.filter((d) => d.kind === "bookColor" && d.seat === spot.seat);
        expect(colors).toEqual([{ id: `income-${state.round}-${spot.seat}`, seat: spot.seat, kind: "bookColor", count: 1 }]);
    });

    it("船扩：船厂技能板块 09 收入发的那本书也算收入，可以锁（决策 id 带 -shipSkill 后缀）", () => {
        const spot = incomeStart({ planning: "desert" });
        const state = spot.state;
        // 真实对局里这条决策由 collectIncome 排在护宝人后面
        const skillBook = { id: `income-${state.round}-${spot.seat}-shipSkill`, seat: spot.seat, kind: "bookColor" as const, count: 1 };
        const forged: GameState = { ...state, pending: [...state.pending, skillBook] };
        // 能锁 1 本：不认这条决策时这一步最多只能锁 0 本（只有"不放法律学书"）
        const at = walkTo(spot, forged, (label) => label.startsWith("1 法律学书"));
        const locked = finishVault(spot, choose(spot, at.state, { count: 1 }));
        expect(vaultOf(locked, spot.seat)?.books).toMatchObject({ law: 1 });
        // 那本收入书跟着少掉：船厂技能那条选色决策被扣没了
        expect(locked.pending.some((d) => d.kind === "bookColor" && d.seat === spot.seat)).toBe(false);
    });

    it("锁学者：从个人供应区拿走（既不在手上、也不在供应堆），记进藏宝库", () => {
        const spot = incomeStart({ planning: "desert", bonusTile: "scholarSend", scholars: 1, scholarsInSupply: 6 });
        const at = walkTo(spot, spot.state, (label) => label.includes("学者"));
        const before = at.state.players[spot.seat];
        expect(before.scholarsInSupply).toBe(6);
        const locked = finishVault(spot, choose(spot, at.state, { count: 1 }));
        const after = locked.players[spot.seat];
        expect(after.scholars).toBe(before.scholars);           // 收入里那个学者还在手上
        expect(after.scholarsInSupply).toBe(before.scholarsInSupply - 1);
        expect(vaultOf(locked, spot.seat)).toMatchObject({ scholars: 1 });
        expect(invariantErrors(locked)).toEqual([]);
    });

    it("第 6 大轮的收入阶段不问", () => {
        const spot = incomeStart({ planning: "desert" });
        const sixth: GameState = { ...spot.state, round: 6, pending: [] };
        const result = factionModule(spot.id)!.roundStart!(sixth, spot.seat);
        expect(result.state.pending.filter((d) => d.kind === "faction" && d.key === "treasureVault")).toEqual([]);
    });
});

describe("护宝人：跳过行动之后取回（翻倍）", () => {
    it("金币、工具、书都翻倍（书还是原来的颜色）；学者：锁着的回来能用，再按同样数目从供应区补一份", () => {
        const spot = incomeStart({ planning: "desert" });
        const state = withPlayer(spot.state, spot.seat, {
            coins: 5,
            tools: 3,
            books: { banking: 1, law: 0, engineering: 0, medicine: 0 },
            scholars: 2,
            scholarsInSupply: 4,
            ext: { treasureVault: { coins: 2, tools: 1, scholars: 1, books: { law: 2 } } },
        });
        expect(invariantErrors(state)).toEqual([]);
        const result = passOf(spot, state);
        const after = result.state.players[spot.seat];
        expect(after.coins).toBe(9);
        expect(after.tools).toBe(5);
        expect(after.books.law).toBe(4);
        expect(after.books.banking).toBe(1);
        expect(after.scholars).toBe(2 + 1 + 1);
        expect(after.scholarsInSupply).toBe(3);
        expect(vaultOf(result.state, spot.seat)).toEqual({ coins: 0, tools: 0, scholars: 0, books: {} });
        expect(invariantErrors(result.state)).toEqual([]);
    });

    it("供应区的学者不够：锁着的那几个回来，额外那份有多少补多少", () => {
        const spot = incomeStart({ planning: "desert" });
        const state = withPlayer(spot.state, spot.seat, {
            coins: 0,
            tools: 0,
            scholars: 3,
            scholarsInSupply: 2,
            ext: { treasureVault: { coins: 0, tools: 0, scholars: 2, books: {} } },
        });
        expect(invariantErrors(state)).toEqual([]);
        const result = passOf(spot, state);
        const after = result.state.players[spot.seat];
        expect(after.scholars).toBe(3 + 2 + 2);
        expect(after.scholarsInSupply).toBe(0);
        expect(invariantErrors(result.state)).toEqual([]);
    });

    it("别人跳过行动时不开自己的藏宝库；藏宝库空着的时候也没有事件", () => {
        const spot = incomeStart({ planning: "desert" });
        const loaded = withPlayer(spot.state, spot.seat, {
            ext: { treasureVault: { coins: 2, tools: 0, scholars: 0, books: {} } },
        });
        const other = (loaded.players.find((p) => p.seat !== spot.seat) as PlayerState).seat;
        const notMine = factionModule(spot.id)!.afterMove!(loaded, spot.seat, {
            actor: other,
            move: { t: "pass", bonusTile: null } as Move,
            events: [{ type: "passed", seat: other, bonusTile: null }],
        });
        expect(notMine.events).toEqual([]);
        expect(vaultOf(notMine.state, spot.seat)).toMatchObject({ coins: 2 });

        const empty = factionModule(spot.id)!.afterMove!(withPlayer(loaded, spot.seat, { ext: {} }), spot.seat, {
            actor: spot.seat,
            move: { t: "pass", bonusTile: null } as Move,
            events: [{ type: "passed", seat: spot.seat, bonusTile: null }],
        });
        expect(empty.events).toEqual([]);
    });

    it("玩家卡片上按翻倍前的数量显示藏宝库", () => {
        const spot = incomeStart({ planning: "desert" });
        const player = withPlayer(spot.state, spot.seat, {
            ext: { treasureVault: { coins: 3, tools: 1, scholars: 1, books: { banking: 2 } } },
        }).players[spot.seat];
        const rows = factionModule(spot.id)!.status!(player);
        expect(rows).toEqual([{ label: "藏宝库（跳过行动后翻倍取回）", value: "3 金币、1 工具、2 本经济学书、1 学者" }]);
    });
});
