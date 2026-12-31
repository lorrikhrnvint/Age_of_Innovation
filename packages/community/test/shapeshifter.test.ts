// 变形怪（DIY）：开局 1 经济学 1 法律学、地形环上一座塔（只是标记）；收入 2 能量 2 金币；
// 八边形特殊行动一大轮 1 次、占主行动、做完盖叉：付 3 能量改变自己的原生地形（不能是别人的）。
import { afterAll, describe, expect, it } from "vitest";
import {
    TERRAIN_WHEEL, applyMove, clearFactions, factionModule, gainPower, getLegalMoves, roundStartHooks, terrainDistance, validateMove,
    type FactionId, type GameState, type Move, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 变形怪：1 经济学 1 法律学、地形环上一座塔 + 收入 2 能量 2 金币 + 换原生地形 */
const SHAPE: FactionRecord = {
    ...blank("变形怪"),
    startScience: { banking: 1, law: 1 },
    abilities: [{ item: "shapeshifter", params: {} }],
};

function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(SHAPE);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    return { state: answerAll(placeAll(made).state).state, seat, id };
}

/** 轮到 seat，能量给足 */
function myTurn(state: GameState, seat: Seat): GameState {
    return turnOf(withPlayer(state, seat, { power: [5, 3, 5] }), seat);
}

/** 现在能改成的原生地形（照引擎列出来的行动选项收） */
function terrains(state: GameState, seat: Seat): Terrain[] {
    return getLegalMoves(state, seat)
        .filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction" && m.action === "shapeshifterTerrain")
        .map((m) => (m.args as { terrain: Terrain }).terrain);
}

describe("变形怪：开局、收入", () => {
    it("能力文件登记好（派系特殊行动这一类）", () => {
        const id = registerRecord(SHAPE);
        expect(factionModule(id)?.actions).toBeTypeOf("function");
    });

    it("开局 1 经济学 1 法律学，地形环上的塔记在 ext 里，版图上没有塔", () => {
        const { state, seat } = board();
        expect(state.players[seat].science.banking).toBe(1);
        expect(state.players[seat].science.law).toBe(1);
        expect(state.towers ?? []).toHaveLength(0); // 地形环上的塔不是版图上的塔
        expect(state.players[seat].ext?.shapeshifter).toEqual({ terrain: state.players[seat].homeTerrain });
    });

    it("收入每轮另外给 2 金币、2 点能量", () => {
        const { state, seat } = board();
        const before = state.players[seat];
        const after = roundStartHooks({ ...state, round: 3 }).state.players[seat];
        expect(after.coins).toBe(before.coins + 2);
        expect(after.power).toEqual(gainPower(before.power, 2).bowls);
    });
});

describe("变形怪：换原生地形（八边形）", () => {
    it("能选的只有：不是自己现在的、也不是别的玩家在用的原生地形", () => {
        const { state, seat } = board();
        const next = myTurn(state, seat);
        const spots = terrains(next, seat);
        const mine = next.players[seat].homeTerrain;
        const others = next.players.filter((p) => p.seat !== seat).map((p) => p.homeTerrain);
        expect(spots.length).toBeGreaterThan(0);
        expect(spots).not.toContain(mine);
        for (const t of others) expect(spots).not.toContain(t);
        // 7 种里去掉自己和别人的，剩下的都在（2 人局就是 5 种）
        const all = TERRAIN_WHEEL.filter((t) => t !== mine && !others.includes(t));
        expect(spots.sort()).toEqual([...all].sort());
    });

    it("做一次：付 3 能量、原生地形换掉、塔跟着挪（ext）、盖叉、占掉主行动", () => {
        const { state, seat } = board();
        const next = myTurn(state, seat);
        const target = terrains(next, seat)[0];
        const before = next.players[seat];
        const done = applyMove(next, seat, { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: target } });
        const after = done.state.players[seat];
        expect(after.homeTerrain).toBe(target);
        // 付 3 能量：碗 III 往下落 3 颗，落到碗 I
        expect(after.power).toEqual([before.power[0] + 3, before.power[1], before.power[2] - 3]);
        expect(after.ext?.shapeshifter).toEqual({ terrain: target });
        expect(after.specialsUsed).toContain("faction");
        expect(done.state.turn?.mainActionDone).toBe(true);
        expect(done.events.some((e) => e.type === "faction" && e.text.includes("原生地形"))).toBe(true);
        // 塔不落到版图上
        expect(done.state.towers ?? []).toHaveLength(0);
    });

    it("一大轮只能做 1 次：做完就不列了；换到新的一大轮（清空 specialsUsed）又能做", () => {
        const { state, seat } = board();
        const next = myTurn(state, seat);
        const target = terrains(next, seat)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: target } }).state;
        const again = turnOf(done, seat);
        expect(terrains(again, seat)).toHaveLength(0);
        expect(validateMove(again, seat, { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: TERRAIN_WHEEL[0] } })).not.toBeNull();
        const newRound: GameState = {
            ...again, round: again.round + 1,
            players: again.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [], power: [5, 3, 5] } : p)),
        };
        expect(terrains(turnOf(newRound, seat), seat).length).toBeGreaterThan(0);
    });

    it("别人的原生地形选不了（引擎按列出来的选项查）", () => {
        const { state, seat, id } = board();
        const next = myTurn(state, seat);
        const rival = next.players.find((p) => p.seat !== seat)!;
        const move: Move = { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: rival.homeTerrain } };
        expect(validateMove(next, seat, move)).toBe("invalid-choice");
        // 自己的原生地形（换了个没变）也选不了
        const same: Move = { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: next.players[seat].homeTerrain } };
        expect(validateMove(next, seat, same)).toBe("invalid-choice");
        // 绕过检查直接调模块：局面原样返回
        const kept = factionModule(id)!.applyAction!(next, seat, "shapeshifterTerrain", { terrain: next.players[seat].homeTerrain });
        expect(kept.state.players[seat].homeTerrain).toBe(next.players[seat].homeTerrain);
    });

    it("付不起 3 能量时不出现这个行动", () => {
        const { state, seat } = board();
        const poor = turnOf(withPlayer(state, seat, { power: [0, 0, 2] }), seat);
        expect(terrains(poor, seat)).toHaveLength(0);
    });

    it("换完以后建造、改造都按新的原生地形算", () => {
        const { state, seat } = board();
        const next = myTurn(state, seat);
        const target = terrains(next, seat)[0];
        // 找一格地形就是这一种的地（原来不是自己的原生地形）
        const hex = Object.keys(next.hexes).find((id) => next.hexes[id].terrain === target && next.hexes[id].structure === null);
        expect(hex).toBeDefined();
        expect(terrainDistance(next.hexes[hex!].terrain, next.players[seat].homeTerrain)).toBeGreaterThan(0);
        const done = applyMove(next, seat, { t: "factionAction", action: "shapeshifterTerrain", args: { terrain: target } }).state;
        expect(terrainDistance(done.hexes[hex!].terrain, done.players[seat].homeTerrain)).toBe(0);
    });
});
