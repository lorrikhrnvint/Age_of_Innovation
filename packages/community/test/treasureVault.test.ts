// 护宝人（DIY）：起始 2 经济学；收入阶段可以把收入里的金币、工具、书、学者锁进藏宝库
// （锁 1 个，供应堆再补 1 个一起锁进去），下一轮发收入之前全部取回；藏宝库里的东西不能支付。
// 学者一共只有 7 个（不变式会查），所以锁进去算回到个人供应区、取回时原数，不翻倍。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, factionModule, getLegalMoves, incomeOf, validateMove,
    type Decision, type FactionId, type GameState, type Json, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const KEEPER: FactionRecord = {
    ...blank("护宝人"),
    startScience: { banking: 2 },
    abilities: [{ item: "treasureVault", params: {} }],
};

const vaultOf = (state: GameState, seat: Seat) => state.players[seat].ext?.treasureVault as
    { coins: number; tools: number; books: number; scholars: number } | undefined;

/** 开局摆完，轮到收入阶段（藏宝库的决定已经在最前面） */
function incomeStart(): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(KEEPER);
    let state = placeAll(setsGame([id, "goblins"], { expansion: true })).state;
    // 开局剩下的决策（铲子之类）回应掉，第一个专属决策就是藏宝库
    for (let guard = 0; guard < 12 && state.pending[0]?.kind !== "faction"; guard += 1) {
        const d = state.pending[0];
        state = applyMove(state, d.seat, getLegalMoves(state, d.seat)[0]).state;
    }
    return { state, seat: seatOf(state, id), id };
}

/** 自己排一个藏宝库的决定（测书、学者时不用凑出那样的收入） */
function queued(state: GameState, seat: Seat, data: Json, extra: Decision[] = []): GameState {
    const decision = { id: `test-vault-${state.version}`, seat, kind: "faction" as const, key: "treasureVault", data };
    return { ...state, pending: [decision, ...extra, ...state.pending] };
}

const zero = { coins: 0, tools: 0, books: 0, scholars: 0 };
const decide = (state: GameState, seat: Seat, id: string, value: Json) =>
    applyMove(state, seat, { t: "decide", id, choice: { kind: "faction", value } });

describe("护宝人：收入时锁进藏宝库", () => {
    it("收入阶段弹出一次决定，四种各能锁 0~收入数目；起始 2 经济学学科", () => {
        const { state, seat, id } = incomeStart();
        expect(factionDef(id).startScience).toEqual({ banking: 2 });
        const decision = state.pending[0];
        expect(decision.kind).toBe("faction");
        expect((decision as Extract<Decision, { kind: "faction" }>).key).toBe("treasureVault");
        // 和引擎算出来的收入对上
        const p = state.players[seat];
        const income = incomeOf(p, state.options, state.bridges, state.hexes);
        const data = (decision as Extract<Decision, { kind: "faction" }>).data as { max: Record<string, number> };
        expect(data.max).toMatchObject({
            coins: income.coins ?? 0,
            tools: income.tools ?? 0,
            books: (income.books?.gray ?? 0),
            scholars: income.scholars ?? 0,
        });
        // 选项就是 0~收入数目（先问有收入的那一种）
        const steps = (data as unknown as { steps: string[] }).steps;
        const first = steps[0] as keyof typeof data.max;
        const values = getLegalMoves(state, seat).flatMap((m) => (m.t === "decide" && m.choice.kind === "faction" ? [m.choice.value] : []));
        expect(values).toEqual(Array.from({ length: data.max[first] + 1 }, (_v, n) => ({ count: n })));
    });

    it("锁 2 个工具：手上少 2 个，藏宝库里是 4 个；选“不放”什么都不动", () => {
        const { state, seat } = incomeStart();
        // 决定已经在收入发完之后等回应，这时的工具数就是发过收入的
        const before = state.players[seat];
        expect(before.tools).toBeGreaterThanOrEqual(2);
        const id = state.pending[0].id;
        const kept = decide(state, seat, id, { count: 0 }).state;
        expect(kept.players[seat].tools).toBe(before.tools);
        expect(vaultOf(kept, seat)).toBeUndefined();

        const locked = decide(state, seat, id, { count: 2 }).state;
        expect(locked.players[seat].tools).toBe(before.tools - 2);
        expect(vaultOf(locked, seat)).toEqual({ coins: 0, tools: 4, books: 0, scholars: 0 });
        expect(locked.phase).toBe("actions");
    });

    it("锁书：收入里那份选颜色的书少一本，藏宝库里是 2 本", () => {
        const { state, seat } = incomeStart();
        const withBooks = queued(state, seat, { steps: ["books"], at: 0, max: { ...zero, books: 2 }, picked: zero },
            [{ id: `income-${state.round}-${seat}`, seat, kind: "bookColor", count: 2 }]);
        const id = withBooks.pending[0].id;
        expect(validateMove(withBooks, seat, { t: "decide", id, choice: { kind: "faction", value: { count: 1 } } })).toBeNull();
        const after = decide(withBooks, seat, id, { count: 1 }).state;
        expect(vaultOf(after, seat)).toMatchObject({ books: 2 });
        // 收入里原来要选 2 本书的颜色，锁进去 1 本就只剩 1 本
        const colors = after.pending.filter((d) => d.kind === "bookColor" && d.seat === seat);
        expect(colors).toEqual([{ id: `income-${state.round}-${seat}`, seat, kind: "bookColor", count: 1 }]);
    });

    it("锁学者：回到个人供应区，藏宝库里记 1 个（不翻倍，一共只有 7 个）", () => {
        const { state, seat } = incomeStart();
        const withScholar = withPlayer(state, seat, { scholars: 2, scholarsInSupply: 5 });
        const started = queued(withScholar, seat, { steps: ["scholars"], at: 0, max: { ...zero, scholars: 1 }, picked: zero });
        const id = started.pending[0].id;
        const after = decide(started, seat, id, { count: 1 }).state;
        expect(after.players[seat].scholars).toBe(1);
        expect(after.players[seat].scholarsInSupply).toBe(6);
        expect(vaultOf(after, seat)).toMatchObject({ scholars: 1 });
    });
});

describe("护宝人：下一轮发收入之前全部取回", () => {
    it("取回的金币、工具回到手上，学者从供应区回来，藏宝库清空；取回的不能又锁进去", () => {
        const { state, seat, id } = incomeStart();
        const before = state.players[seat];
        const loaded = withPlayer(state, seat, {
            ext: { treasureVault: { coins: 3, tools: 2, books: 1, scholars: 1 } },
            scholars: 1, scholarsInSupply: 5,
        });
        const released = factionModule(id)!.roundStart!(loaded, seat);
        const after = released.state.players[seat];
        expect(after.coins).toBe(before.coins + 3);
        expect(after.tools).toBe(before.tools + 2);
        expect(after.scholars).toBe(2);
        expect(after.scholarsInSupply).toBe(4);
        expect(vaultOf(released.state, seat)).toEqual({ coins: 0, tools: 0, books: 0, scholars: 0 });
        // 取回的 1 本书要选颜色
        expect(released.state.pending.filter((d) => d.kind === "bookColor" && d.seat === seat).length).toBe(1);
        // 取回的金币不算收入：这一轮能锁的只有收入里的 5 工具
        const decision = released.state.pending.find((d) => d.kind === "faction" && d.key === "treasureVault") as Extract<Decision, { kind: "faction" }>;
        expect(decision.data).toMatchObject({ max: { coins: 0, tools: 5, books: 0, scholars: 0 } });
    });

    it("藏宝库是空的时候不出取回的事件；收入里有东西，还是照常问一次", () => {
        const id = registerRecord(KEEPER);
        const state = answerAll(placeAll(setsGame([id, "goblins"], { expansion: true })).state).state;
        const seat = seatOf(state, id);
        const plain = withPlayer(state, seat, { ext: {} });
        const result = factionModule(id)!.roundStart!(plain, seat);
        expect(result.events).toEqual([]);
        // 收入里有工具，还是会问一次
        expect(result.state.pending.filter((d) => d.kind === "faction" && d.key === "treasureVault").length).toBe(1);
    });
});
