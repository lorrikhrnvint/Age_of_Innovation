// 利爪族（DIY）：一颗白色能量豆。
//  开局放在碗 I；在碗 III 时花掉它算 3 点能量；获得能量、牺牲能量时它优先往前走；永远不会被牺牲。
//  派系特殊行动（每轮一次，占八边形）：得 1 颗能量豆直接进碗 III（不是碗 I），并再做一个主行动。
//
// 白豆的身份记在玩家 ext.clawWhite（在哪个碗），能量碗还是引擎的计数；
// 付能量、牺牲、获得这三处走引擎的 Modifiers.powerAvailable / powerSpend / powerSacrifice / powerGained
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, gainPowerFor, payPower, powerAvailable, sacrificePowerFor,
    type GameState, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const RECORD: FactionRecord = {
    v: 1, name: "利爪族", art: null, start: {}, startScience: { engineering: 1, medicine: 1 }, scienceChoices: 0,
    startAnnexes: 0, setup: null, template: null,
    abilities: [{ item: "clawWhiteBean", params: defaultParams(CATALOG.find((i) => i.key === "clawWhiteBean")!) }],
};

/** 摆一局：利爪族 + 一个对照派系，返回轮到利爪族之前的局面和它的座位 */
function board(power: [number, number, number], white: 1 | 2 | 3): { state: GameState; seat: Seat } {
    const id = registerRecord(RECORD);
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    let state = withPlayer(made, seat, { power, coins: 30, tools: 10 });
    state = { ...state, players: state.players.map((q) => (q.seat === seat ? { ...q, ext: { ...(q.ext ?? {}), clawWhite: white } } : q)) };
    return { state: turnOf(state, seat), seat };
}

const pl = (state: GameState, seat: Seat) => state.players[seat];
const whiteOf = (p: GameState["players"][number]) => Number((p.ext as Record<string, unknown> | undefined)?.clawWhite ?? 1);

describe("利爪族：白色能量豆", () => {
    it("开局白豆是额外的一颗（比常规多 1 颗），放在碗 I", () => {
        const id = registerRecord(RECORD);
        const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        const seat = seatOf(made, id);
        expect(whiteOf(made.players[seat])).toBe(1);
        // 对照：同一套摆法但不选这颗白豆，三个碗加起来应该正好少 1 颗
        const plain = registerRecord({ ...RECORD, name: "利爪族对照", abilities: [] });
        const base = answerAll(placeAll(setsGame([plain, "goblins"])).state).state;
        const sum = (p: GameState["players"][number]) => p.power[0] + p.power[1] + p.power[2];
        expect(sum(made.players[seat])).toBe(sum(base.players[seatOf(base, plain)]) + 1);
    });

    it("在碗 III 的一颗白豆当 3 点能量用", () => {
        const { state, seat } = board([0, 0, 1], 3);
        expect(powerAvailable(pl(state, seat))).toBe(3);
    });

    it("付得起的时候先用普通豆，白豆留在碗 III", () => {
        const { state, seat } = board([0, 0, 4], 3);
        const paid = payPower(pl(state, seat), 2)!;
        expect(paid.power).toEqual([2, 0, 2]);
        expect(whiteOf(paid)).toBe(3);
    });

    it("碗 III 只有白豆时，付 3 点能量用它抵（花掉的回碗 I）", () => {
        const { state, seat } = board([0, 0, 1], 3);
        const paid = payPower(pl(state, seat), 3)!;
        expect(paid.power).toEqual([1, 0, 0]);
        expect(whiteOf(paid)).toBe(1);
    });

    it("白豆 + 普通豆凑 4 点：白豆抵 3 点、再出 1 颗普通豆", () => {
        const { state, seat } = board([0, 0, 3], 3);
        const paid = payPower(pl(state, seat), 4)!;
        expect(paid.power).toEqual([2, 0, 1]);
        expect(whiteOf(paid)).toBe(1);
    });

    it("付不到 3 点不动白豆（够不着就不算付得起）", () => {
        const { state, seat } = board([0, 0, 1], 3);
        expect(payPower(pl(state, seat), 2)).toBeNull();
    });

    it("获得能量时白豆优先往前走：碗 I → 碗 II → 碗 III", () => {
        const { state, seat } = board([12, 0, 0], 1);
        const one = gainPowerFor(pl(state, seat), 1);
        expect(one.power).toEqual([11, 1, 0]);
        expect(whiteOf(one)).toBe(2);
        const three = gainPowerFor(pl(state, seat), 3);
        expect(three.power).toEqual([9, 3, 0]);
        expect(whiteOf(three)).toBe(3);
    });

    it("白豆已经在碗 III 就不再往前走", () => {
        const { state, seat } = board([6, 0, 6], 3);
        const gained = gainPowerFor(pl(state, seat), 2);
        expect(whiteOf(gained)).toBe(3);
    });

    it("牺牲能量时白豆优先进碗 III，进游戏外的一定是普通豆", () => {
        const { state, seat } = board([0, 4, 0], 2);
        const done = sacrificePowerFor(pl(state, seat), 1)!;
        expect(done.power).toEqual([0, 2, 1]);
        expect(whiteOf(done)).toBe(3);
    });

    it("白豆在碗 I 时牺牲不动它", () => {
        const { state, seat } = board([0, 4, 0], 1);
        const done = sacrificePowerFor(pl(state, seat), 1)!;
        expect(done.power).toEqual([0, 2, 1]);
        expect(whiteOf(done)).toBe(1);
    });

    it("派系特殊行动：从池外拿 1 颗豆放进碗 III，并再做一个主行动", () => {
        const { state, seat } = board([12, 0, 0], 1);
        const open = { ...state, turn: { ...state.turn!, mainActionDone: true } };
        expect(factionActions(open, seat).some((a) => a.action === "clawRite")).toBe(true);
        const after = applyMove(open, seat, { t: "factionAction", action: "clawRite" }).state;
        expect(after.players[seat].power).toEqual([12, 0, 1]);
        expect(after.players[seat].specialsUsed ?? []).toContain("faction");
        expect(after.turn?.mainActionDone).toBe(false);
        // 一轮一次：用过以后不再列出来
        expect(factionActions(after, seat).some((a) => a.action === "clawRite")).toBe(false);
    });

    it("碗里一颗都没有时也从池外拿（放进碗 III）", () => {
        const { state, seat } = board([0, 0, 0], 2);
        const after = applyMove(state, seat, { t: "factionAction", action: "clawRite" }).state;
        expect(after.players[seat].power).toEqual([0, 0, 1]);
        expect(whiteOf(after.players[seat])).toBe(2);
    });
});
