// 占卜师（DIY）：起始 1 经济学 1 法律学、4 点能量。
// 特殊行动（占主行动，一大轮可多次）：把供应区 1 个学者放到可抵达的非原生空格，按改造成自己原生地形的铲数付能量（1 铲 2 能量）。
// 新的大轮开始时：学者所在的格子直接变成自己的原生地形。
// 自己在那格建工坊→学者回手上；别人在那格建工坊→学者回自己的供应区。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, factionModule, invariantErrors, isInReach, terrainDistance, validateMove,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, seerOfHex, type FactionRecord } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const DIVINER: FactionRecord = {
    ...blank("占卜师"),
    // 起始 4 点能量写在能力里（直接进碗 III），记录里不再写 power，免得走"获得能量"那条路挪进碗 II
    startScience: { banking: 1, law: 1 },
    abilities: [{ item: "divinerSeer", params: {} }],
};

const register = (): FactionId => registerRecord(DIVINER);

/** 开一局、开局摆完（两人局：占卜师 + 哥布林） */
function game(): { state: GameState; seat: Seat; id: FactionId; other: Seat } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    const other = made.players.find((p) => p.seat !== seat)!.seat;
    return { state: made, seat, id, other };
}

/** 找一格能放学者的地（空、不是自己的家园地形、可抵达、没别的标记），按铲数从小到大挑 */
function target(state: GameState, seat: Seat, steps?: number): { hex: HexId; spades: number } {
    const home = state.players[seat].homeTerrain;
    const legal = Object.keys(state.hexes).sort()
        .filter((id) => state.hexes[id].structure === null
            && seerOfHex(state, id) === undefined && state.hexes[id].chrono === undefined
            && state.hexes[id].terrain !== home
            && isInReach(state, seat, id))
        .map((id) => ({ hex: id, spades: terrainDistance(state.hexes[id].terrain, home) }))
        .filter((t) => steps === undefined || t.spades === steps)
        .sort((a, b) => a.spades - b.spades);
    if (legal.length === 0) throw new Error("找不到能放学者的格子");
    return legal[0];
}

const PLACE = (hex: HexId) => ({ t: "factionAction" as const, action: "divinerSeer", args: { hex } as never });

describe("占卜师：起始", () => {
    it("1 经济学 1 法律学、4 点能量", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ banking: 1, law: 1 });
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        expect(made.players[seat].science).toMatchObject({ banking: 1, law: 1 });
        expect(made.players[seat].power[2]).toBe(4); // 开局所有规划板的碗 III 都是 0，4 点全在这里
    });
});

describe("占卜师：特殊行动放学者", () => {
    it("放 1 个学者：供应区少 1 个、格子记上、按铲数付能量、占掉主行动", () => {
        const { state, seat } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex, spades } = target(mine, seat);
        const before = mine.players[seat];
        const after = applyMove(mine, seat, PLACE(hex));
        expect(seerOfHex(after.state, hex)).toBe(seat);
        expect(after.state.players[seat].scholarsInSupply).toBe(before.scholarsInSupply - 1);
        expect(after.state.players[seat].power[2]).toBe(before.power[2] - spades * 2);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(after.state.players[seat].ext?.divinerSeer).toEqual([hex]);
        // 同一回合不能再来一次；换到自己下一个回合还能再放
        expect(validateMove(after.state, seat, PLACE(target(after.state, seat).hex))).not.toBeNull();
        const again = applyMove(turnOf({ ...after.state, pending: [] }, seat), seat, PLACE(target(after.state, seat).hex));
        expect(again.state.players[seat].scholarsInSupply).toBe(before.scholarsInSupply - 2);
    });

    it("离家园 2 步的格子要 4 点能量", () => {
        const { state, seat } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat, 2);
        const before = mine.players[seat].power[2];
        const after = applyMove(mine, seat, PLACE(hex)).state;
        expect(after.players[seat].power[2]).toBe(before - 4);
    });

    it("能量不够、已经是自己的原生地形、格子不空、格子已有学者：都不列", () => {
        const { state, seat } = game();
        const broke = turnOf(withPlayer(state, seat, { power: [7, 0, 1] }), seat); // 碗 III 只有 1 点
        expect(factionActions(broke, seat).map((a) => a.action)).not.toContain("divinerSeer");
        const rich = turnOf(withPlayer(state, seat, { power: [5, 7, 9] }), seat);
        const options = (factionActions(rich, seat).find((a) => a.action === "divinerSeer")?.options ?? [])
            .map((o) => (o.args as { hex: HexId }).hex);
        const home = rich.players[seat].homeTerrain;
        expect(options.every((hex) => rich.hexes[hex].terrain !== home && rich.hexes[hex].structure === null)).toBe(true);
        // 已经放了一个学者的格子不再列
        const { hex } = target(rich, seat);
        const placed = applyMove(rich, seat, PLACE(hex)).state;
        const next = (factionActions(turnOf({ ...placed, pending: [] }, seat), seat).find((a) => a.action === "divinerSeer")?.options ?? [])
            .map((o) => (o.args as { hex: HexId }).hex);
        expect(next).not.toContain(hex);
    });
});

describe("占卜师：新的大轮开始时那格变成自己的原生地形", () => {
    it("不花铲、不花能量，地形直接换成家园地形", () => {
        const { state, seat, id } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const next = factionModule(id)!.roundStart!(placed, seat).state;
        expect(next.hexes[hex].terrain).toBe(next.players[seat].homeTerrain);
        expect(next.players[seat].power[2]).toBe(placed.players[seat].power[2]); // 不花能量
        expect(seerOfHex(next, hex)).toBe(seat); // 学者还在地上
    });
});

describe("占卜师：学者回来", () => {
    it("自己在那格建了工坊：学者回到手上（能再用）", () => {
        const { state, seat, id } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6], coins: 20, tools: 10 }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const converted = factionModule(id)!.roundStart!(placed, seat).state;
        const before = converted.players[seat];
        const built = applyMove(turnOf(converted, seat), seat, { t: "terraformAndBuild", hex, spades: 0, build: true }).state;
        expect(built.hexes[hex].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(seerOfHex(built, hex)).toBeUndefined();
        expect(built.players[seat].scholars).toBe(before.scholars + 1);
        expect(built.players[seat].scholarsInSupply).toBe(before.scholarsInSupply);
    });

    it("一格两座：同一步连着报两次 built，学者只回 1 个（不多出来）", () => {
        const { state, seat, id } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const before = placed.players[seat];
        const built = [
            { type: "built" as const, seat, hex, structure: "workshop" as const },
            { type: "built" as const, seat, hex, structure: "workshop" as const },
        ];
        const out = factionModule(id)!.afterMove!(placed, seat, { actor: seat, move: { t: "terraformAndBuild", hex, spades: 0, build: true, double: true }, events: built });
        expect(out.state.players[seat].scholars).toBe(before.scholars + 1);
        expect(out.state.players[seat].scholarsInSupply).toBe(before.scholarsInSupply);
        expect(invariantErrors(out.state)).toEqual([]);
    });

    it("别人在那格建了工坊：学者回到我的供应区", () => {
        const { state, seat, other } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        // 把那格改成哥布林的家园地形，让它能直接建
        const goblinHome = placed.players[other].homeTerrain;
        const theirs: GameState = {
            ...placed,
            hexes: { ...placed.hexes, [hex]: { ...placed.hexes[hex], terrain: goblinHome } },
        };
        const before = theirs.players[seat];
        const built = applyMove(turnOf(withPlayer(theirs, other, { coins: 20, tools: 10 }), other), other,
            { t: "terraformAndBuild", hex, spades: 0, build: true }).state;
        expect(built.hexes[hex].structure).toMatchObject({ owner: other, type: "workshop" });
        expect(seerOfHex(built, hex)).toBeUndefined();
        expect(built.players[seat].scholars).toBe(before.scholars);
        expect(built.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
    });
});

describe("占卜师：这一格被占了（建筑 / 中立建筑 / 时间旅行标记），学者回到供应区", () => {
    /** 照"走了一步"的样子直接调这个派系的 afterMove（引擎会给每个派系都调一次） */
    function handStep(state: GameState, id: FactionId, seat: Seat, actor: Seat, events: import("@aoi/engine/aoi").GameEvent[]): GameState {
        const module = factionModule(id)!;
        const step = { actor, move: { t: "pass", seat: actor }, events } as never;
        return module.afterMove!(state, seat, step).state;
    }

    it("别人在这格建的是行会（不是工坊）：学者也回我的供应区", () => {
        const { state, seat, id, other } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const filled = withStructure(placed, hex, other, "guild");
        const before = filled.players[seat];
        const after = handStep(filled, id, seat, other, [{ type: "built", seat: other, hex, structure: "guild" }]);
        expect(seerOfHex(after, hex)).toBeUndefined();
        expect(after.players[seat].scholars).toBe(before.scholars);
        expect(after.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
    });

    it("谁在这格放了中立建筑：学者也回我的供应区", () => {
        const { state, seat, id, other } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const filled = withStructure(placed, hex, other, "tower", { neutral: true });
        const before = filled.players[seat];
        const after = handStep(filled, id, seat, other, [{ type: "built", seat: other, hex, structure: "tower" }]);
        expect(seerOfHex(after, hex)).toBeUndefined();
        expect(after.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
    });

    it("真的走一遍塔楼（决策 neutralBuilding 放中立建筑）：学者回供应区，格子上的记号不会被抹掉", () => {
        const { state, seat } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        // 能力板块"塔楼"：自己排一个"放中立建筑"的决策，就在学者那一格放
        const withDecision: GameState = {
            ...withPlayer(placed, seat, { tools: 20, coins: 20 }),
            pending: [{ id: "tower-test", seat, kind: "neutralBuilding", structure: "tower" }],
        };
        const before = withDecision.players[seat];
        const after = applyMove(withDecision, seat, { t: "decide", id: "tower-test", choice: { kind: "neutralBuilding", hex } }).state;
        expect(after.hexes[hex].structure).toMatchObject({ type: "tower", neutral: true });
        expect(seerOfHex(after, hex)).toBeUndefined();
        expect(after.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
        expect(invariantErrors(after)).toEqual([]);
    });

    it("这格被放了时间旅行板块：学者回我的供应区", () => {
        const { state, seat, id, other } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const marked: GameState = { ...placed, hexes: { ...placed.hexes, [hex]: { ...placed.hexes[hex], chrono: other } } };
        const before = marked.players[seat];
        const after = handStep(marked, id, seat, other, [{ type: "chronoPlaced", seat: other, hex }]);
        expect(seerOfHex(after, hex)).toBeUndefined();
        expect(after.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
    });

    it("这格被放了时间旅行标记：学者回我的供应区", () => {
        const { state, seat, id, other } = game();
        const mine = turnOf(withPlayer(state, seat, { power: [5, 7, 6] }), seat);
        const { hex } = target(mine, seat);
        const placed = applyMove(mine, seat, PLACE(hex)).state;
        const marked: GameState = { ...placed, hexes: { ...placed.hexes, [hex]: { ...placed.hexes[hex], travel: other } } };
        const before = marked.players[seat];
        const after = handStep(marked, id, seat, other, [{ type: "travelMarkPlaced", seat: other, hex }]);
        expect(seerOfHex(after, hex)).toBeUndefined();
        expect(after.players[seat].scholarsInSupply).toBe(before.scholarsInSupply + 1);
    });
});