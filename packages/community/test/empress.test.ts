// 女帝（DIY）：开局 2 医学；轮抽的这一局宫殿板块多摆 1 块，抽完以后从剩下的宫殿板块里再挑 1 块（压在角色板左下角）；
// 建出自己的宫殿以后，两块宫殿板块的效果一起生效（一次性奖励、收入、特殊行动、pass、行动得分……）。
import { afterAll, describe, expect, it } from "vitest";
import {
    actionPoints, applyMove, clearFactions, createGame, extraPalaceTilesOf, factionModule, getLegalMoves, incomeOf, invariantErrors,
    palaceBonus, palacePassVp, palaceTilesOf,
    type Applied, type Decision, type DraftItem, type FactionId, type GameState, type Move, type PalaceTileId, type Seat,
} from "@aoi/engine/aoi";
import { registerCommunity, registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, draftGame, firstFreeHome, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure, withoutStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 女帝：开局 2 医学，能力是 empress */
const EMPRESS: FactionRecord = {
    ...blank("女帝"),
    startScience: { medicine: 2 },
    abilities: [{ item: "empress", params: {} }],
};

const register = (): FactionId => registerRecord(EMPRESS);

/** 等着的"再挑一块宫殿板块"决策 */
const pickDecision = (state: GameState, seat: Seat) =>
    state.pending.find((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "empressPick" && d.seat === seat);

/** 普通轮抽（只摆「人数 + 1」个派系），一直换种子直到女帝被摆进派系池 */
function draftWithEmpress(id: FactionId): GameState {
    for (let s = 0; s < 80; s += 1) {
        const made = createGame({
            playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: false }, communityFactions: [id], ships: false,
        }, `empress-${s}`);
        if (made.pending[0]?.kind === "draftPick" && made.pending[0].options.some((o: DraftItem) => o.category === "faction" && o.id === id)) return made;
    }
    throw new Error("没有一局把女帝摆进派系池");
}

/** 轮抽：每步有女帝就拿女帝，不然拿第一个；停下来时轮抽已经抽完 */
function finishDraft(start: GameState, id: FactionId): GameState {
    let state = start;
    while (state.pending[0]?.kind === "draftPick") {
        const d = state.pending[0];
        const option = d.options.find((o) => o.category === "faction" && o.id === id) ?? d.options[0];
        state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: option } }).state;
    }
    return state;
}

/**
 * 女帝 + 哥布林的固定组合局，开局做完，把女帝的建筑都拿走，换成一个建好的宫殿（在地形格上），
 * 再写上第二块宫殿板块。palaceBuilt 为 false 时宫殿没建好（宫殿还在个人板上）
 */
function palaceGame(first: PalaceTileId, second: PalaceTileId | null, palaceBuilt = true): { state: GameState; seat: Seat } {
    const id = register();
    let state = answerAll(placeAll(setsGame([id, "goblins"], {}, [first])).state).state;
    const seat = seatOf(state, id);
    for (const [hex, h] of Object.entries(state.hexes)) if (h.structure?.owner === seat) state = withoutStructure(state, hex);
    const board = state.players[seat].buildingsLeft;
    state = withPlayer(state, seat, {
        palaceTile: first,
        ext: { ...(state.players[seat].ext ?? {}), ...(second === null ? {} : { empress: { tile: second } }) },
        ...(palaceBuilt ? { buildingsLeft: { ...board, palace: 0 } } : {}),
        coins: 20, tools: 5, power: [0, 0, 0],
    });
    if (palaceBuilt) state = withStructure(state, firstFreeHome(state, seat), seat, "palace");
    return { state: turnOf(state, seat), seat };
}

/** 走一步、把接下来的决策都按第一个走法回应掉 */
function play(state: GameState, seat: Seat, moves: Move[]): Applied {
    const step = applyMove(state, seat, moves[0]);
    const rest = answerAll(step.state).state;
    return { state: rest, events: step.events };
}

describe("女帝：开局", () => {
    it("轮抽的这一局宫殿板块多摆 1 块；抽完以后还剩 2 块", () => {
        const id = register();
        const made = draftWithEmpress(id);
        // 2 人局平常摆 3 块（人数 + 1），女帝在池里时摆 4 块
        expect(made.board.draft?.palaceTile.length).toBe(4);
        const drafted = finishDraft(made, id);
        expect(drafted.board.draft?.palaceTile.length).toBe(2);
    });

    it("抽完以后、放第一座初始建筑之前，女帝从剩下的 2 块里挑 1 块，记成第二块宫殿板块，池里剩 1 块", () => {
        const id = register();
        const drafted = finishDraft(draftWithEmpress(id), id);
        const seat = seatOf(drafted, id);
        const leftover = [...(drafted.board.draft?.palaceTile ?? [])];
        // 还没放任何人一座初始建筑，先问女帝挑哪一块（排序在放初始建筑之前）
        const decision = pickDecision(drafted, seat);
        expect(decision).toBeDefined();
        expect(drafted.pending[0]).toBe(decision);
        const moves = getLegalMoves(drafted, seat).filter((m) => m.t === "decide" && m.id === decision!.id);
        expect(moves.length).toBe(2);
        const chosen = leftover[0];
        const step = applyMove(drafted, seat, { t: "decide", id: decision!.id, choice: { kind: "faction", value: chosen } });
        expect(extraPalaceTilesOf(step.state.players[seat])).toEqual([chosen]);
        expect(step.state.board.draft?.palaceTile).not.toContain(chosen);
        // 挑完接着放初始建筑
        expect(step.state.pending[0]?.kind).toBe("initialWorkshop");
        const placed = answerAll(placeAll(step.state).state).state;
        expect(invariantErrors(placed)).toEqual([]);
    });

    it("对局里没有女帝：还是摆 3 块，抽完剩 1 块，也没有挑宫殿板块的决策", () => {
        // 换成一个不是女帝的派系（登记一个没能力的）
        const other = registerRecord(blank("普通派系"));
        const id = other;
        for (let s = 0; s < 80; s += 1) {
            const made = createGame({
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: false }, communityFactions: [id], ships: false,
            }, `empress-${s}`);
            const shown = made.pending[0]?.kind === "draftPick" && made.pending[0].options.some((o: DraftItem) => o.category === "faction" && o.id === id);
            if (!shown) {
                expect(made.board.draft?.palaceTile.length).toBe(3);
                const drafted = finishDraft(made, "goblins");
                expect(drafted.board.draft?.palaceTile.length).toBe(1);
                const state = answerAll(placeAll(drafted).state).state;
                expect(state.pending.some((d) => d.kind === "faction" && d.key === "empressPick")).toBe(false);
                return;
            }
        }
        throw new Error("每一局都把女帝摆进了派系池，没法测没她的局");
    });

    it("全摆轮抽：抽完以后、摆放之前剩下的宫殿板块也能挑一块", () => {
        const id = register();
        const made = draftGame([{ faction: id }, { faction: "goblins" }]);
        const drafted = finishDraft(made, id);
        const seat = seatOf(drafted, id);
        const decision = pickDecision(drafted, seat);
        expect(decision).toBeDefined();
        const moves = getLegalMoves(drafted, seat).filter((m) => m.t === "decide" && m.id === decision!.id);
        expect(moves.length).toBeGreaterThan(0);
        const picked = answerAll(placeAll(applyMove(drafted, seat, moves[0]).state).state).state;
        expect(extraPalaceTilesOf(picked.players[seat]).length).toBe(1);
        expect(invariantErrors(picked)).toEqual([]);
    });

    it("固定组合开局没有轮抽池：拿不到第二块，卡片上写着还没有", () => {
        const { state, seat } = palaceGame(1, null);
        const player = state.players[seat];
        expect(extraPalaceTilesOf(player)).toEqual([]);
        const status = factionModule(player.faction)?.status?.(player) ?? [];
        expect(status.map((s) => `${s.label}：${s.value}`).join("\n")).toContain("还没有");
    });
});

describe("女帝：两块宫殿板块一起生效", () => {
    it("宫殿没建好时第二块不算：收入里没有它的那一份", () => {
        const { state, seat } = palaceGame(1, 12, false);
        const before = incomeOf(withPlayer(state, seat, { ext: {} }).players[seat], state.options, state.bridges, state.hexes);
        const after = incomeOf(state.players[seat], state.options, state.bridges, state.hexes);
        expect(after.power ?? 0).toBe(before.power ?? 0);
        expect(palaceTilesOf(state.players[seat])).toEqual([]);
    });

    it("宫殿建好以后：收入里两块宫殿板块的钱都算（1 号 5 能量 + 12 号 8 能量）", () => {
        const { state, seat } = palaceGame(1, 12);
        const before = incomeOf(withPlayer(state, seat, { ext: {} }).players[seat], state.options, state.bridges, state.hexes);
        const after = incomeOf(state.players[seat], state.options, state.bridges, state.hexes);
        expect((after.power ?? 0) - (before.power ?? 0)).toBe(8);
        expect(palaceTilesOf(state.players[seat])).toEqual([1, 12]);
    });

    it("宫殿建好以后：第二块的特殊行动也能做（1 号：拿 2 工具），各记各的一次", () => {
        const { state, seat } = palaceGame(12, 1);
        const moves = getLegalMoves(state, seat).filter((m) => m.t === "specialAction");
        expect(moves.map((m) => m.source)).toContain("palace:1");
        const before = state.players[seat].tools;
        const after = play(state, seat, moves.filter((m) => m.t === "specialAction" && m.source === "palace:1")).state;
        expect(after.players[seat].tools).toBe(before + 2);
        expect(after.players[seat].specialsUsed).toContain("palace:1");
        // 1 号这一轮做过了：这一轮不再列它
        expect(getLegalMoves({ ...after, phase: "actions" }, seat).some((m) => m.t === "specialAction" && m.source === "palace:1")).toBe(false);
    });

    it("宫殿没建好时第二块的特殊行动做不了", () => {
        const { state, seat } = palaceGame(12, 1, false);
        expect(getLegalMoves(state, seat).some((m) => m.t === "specialAction" && m.source === "palace:1")).toBe(false);
    });

    it("pass 得分：第二块 7 号（每所学校 3 分）也算", () => {
        const { state, seat } = palaceGame(12, 7);
        const hexes = Object.keys(state.hexes);
        let withSchools = state;
        for (let i = 0; i < 3; i += 1) withSchools = withStructure(withSchools, hexes[i], seat, "school");
        expect(palacePassVp(withSchools, seat)).toBe(3 * 3);
        const none = withPlayer(withSchools, seat, { ext: {} });
        expect(palacePassVp(none, seat)).toBe(0);
    });

    it("建宫殿时的一次性奖励两块都给（10 号 12 能量 + 2 本书，17 号 10 分）", () => {
        const id = register();
        let state = answerAll(placeAll(setsGame([id, "goblins"], {}, [10])).state).state;
        const seat = seatOf(state, id);
        const bowls = state.players[seat].power;
        state = withPlayer(state, seat, {
            palaceTile: 10, ext: { empress: { tile: 17 } }, buildingsLeft: { ...state.players[seat].buildingsLeft, palace: 0 },
            power: [7, 0, 0], books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        });
        const step = palaceBonus(withStructure(state, firstFreeHome(state, seat), seat, "palace"), seat);
        const done = answerAll(step.state).state;
        // 10 号的 12 能量照 power.ts 挪碗：7 个指示物全从碗 I 走到碗 II，再 5 个走到碗 III
        expect(done.players[seat].power).toEqual([0, 2, 5]);
        expect(done.players[seat].vp).toBe(state.players[seat].vp + 10);
        // 10 号的 2 本灰书要选颜色：发的时候排了决策，回应以后手上是 2 本
        expect(Object.values(done.players[seat].books).reduce((a, b) => a + (b ?? 0), 0)).toBe(2);
        expect(bowls).not.toEqual([0, 2, 5]);
        expect(invariantErrors(done)).toEqual([]);
    });

    it("行动得分：第二块 12 号（每建一座工坊 2 分）也算", () => {
        const { state, seat } = palaceGame(1, 12);
        const hex = Object.keys(state.hexes).find((id) => state.hexes[id].structure === null && state.hexes[id].terrain === state.players[seat].homeTerrain)!;
        const events = [{ type: "built" as const, seat, structure: "workshop" as const, hex }];
        const withExtra = actionPoints(state, events).state.players[seat].vp;
        const plain = actionPoints(withPlayer(state, seat, { ext: {} }), events).state.players[seat].vp;
        expect(withExtra - plain).toBe(2);
    });

    it("玩家卡片状态展示第二块宫殿板块名字而不是号码", () => {
        const { state, seat } = palaceGame(1, 9);
        const mod = factionModule(state.players[seat].faction)!;
        const row = mod.status?.(state.players[seat]).find((r) => r.label === "第二块宫殿板块");
        expect(row?.value).toContain("飞行");
        expect(row?.value).not.toContain("9 号");

        // DIY 宫殿同样展示登记中文名（如 21 号 SA宫殿）
        registerCommunity();
        const withDiy = withPlayer(state, seat, { ext: { empress: { tile: 21 } } });
        const diyRow = mod.status?.(withDiy.players[seat]).find((r) => r.label === "第二块宫殿板块");
        expect(diyRow?.value).toContain("SA宫殿");
        expect(diyRow?.value).not.toContain("21 号");
    });
});
