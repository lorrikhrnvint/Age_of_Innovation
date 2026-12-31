// 章鱼人（DIY）：起始 2 法律学（law）。
// 特殊行动（占主行动，一大轮里可多次）：花 1 能量，把自己的一座行会降级成工坊，然后
//  - 拿 1 铲并免费建 1 座工坊；或者
//  - 把另一座自己的行会免费升成学校
// 降级算建造行动（进 builtHexes、发 downgraded 事件），但不整理城市：已经建好的城市不受影响
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, getLegalMoves, isInReach, terrainDistance, validateMove,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const OCTOPUS: FactionRecord = {
    ...blank("章鱼人"),
    startScience: { law: 2 },
    abilities: [{ item: "octopus", params: params("octopus", {}) }],
};

const register = (): FactionId => registerRecord(OCTOPUS);

/** 开一局、开局摆完，轮到自己，碗 III 里留 2 能量，版图上两座自己的行会 */
function base(): { state: GameState; seat: Seat; id: FactionId; a: HexId; b: HexId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    let state = turnOf(withPlayer(made, seat, { power: [5, 7, 2], coins: 20, tools: 10 }), seat);
    const empties = Object.keys(state.hexes)
        .filter((hex) => state.hexes[hex].structure === null)
        .filter((hex) => !Object.values(state.hexes).some((h) => h.structure !== null && h.structure.owner === seat && h.structure.type === "guild"))
        .sort();
    const a = empties[0];
    const b = empties[1];
    state = withStructure(state, a, seat, "guild");
    state = withStructure(state, b, seat, "guild");
    return { state, seat, id, a, b };
}

const MOVE = (args: unknown) => ({ t: "factionAction" as const, action: "octopusDowngrade", args: args as never });

describe("章鱼人：起始与能不能做", () => {
    it("起始：2 法律学（law）", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ law: 2 });
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        expect(made.players[seat].science).toMatchObject({ law: 2 });
    });

    it("碗 III 里没能量就不列这一项", () => {
        const { state, seat } = base();
        const noPower = turnOf(withPlayer(state, seat, { power: [5, 7, 0] }), seat);
        expect(factionActions(noPower, seat).map((a) => a.action)).not.toContain("octopusDowngrade");
    });

    it("没有行会就不列这一项", () => {
        const { state, seat, a, b } = base();
        let bare = state;
        for (const hex of [a, b]) bare = { ...bare, hexes: { ...bare.hexes, [hex]: { ...bare.hexes[hex], structure: null } } };
        expect(factionActions(turnOf(bare, seat), seat).map((x) => x.action)).not.toContain("octopusDowngrade");
    });
    it("规划板上只剩 1 座工坊时只给第二样（降级拿走那 1 座，免费工坊就没得拿了）", () => {
        const { state, seat } = base();
        const oneWorkshop = turnOf(withPlayer(state, seat, { buildingsLeft: { ...state.players[seat].buildingsLeft, workshop: 1 } }), seat);
        const options = factionActions(oneWorkshop, seat).find((x) => x.action === "octopusDowngrade")?.options ?? [];
        expect(options.length).toBeGreaterThan(0);
        expect(options.every((o) => (o.args as { up?: string | null }).up !== null)).toBe(true);
    });
    it("规划板上一座工坊都没有时两样都做不了：这一项整个不列（不然选下去是空转）", () => {
        const { state, seat } = base();
        const noWorkshop = turnOf(withPlayer(state, seat, { buildingsLeft: { ...state.players[seat].buildingsLeft, workshop: 0, school: 2 } }), seat);
        expect(factionActions(noWorkshop, seat).map((x) => x.action)).not.toContain("octopusDowngrade");
    });
});

describe("章鱼人：第一样——行会降成工坊，然后 1 铲 + 免费建工坊", () => {
    it("花 1 能量、行会改工坊、规划板换一座、这一格算建过、排免费铲子", () => {
        const { state, seat, a } = base();
        const before = state.players[seat];
        const after = applyMove(state, seat, MOVE({ down: a, up: null }));
        const p = after.state.players[seat];
        expect(after.state.hexes[a].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(p.buildingsLeft.guild).toBe(before.buildingsLeft.guild + 1);
        expect(p.buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
        expect(p.power[2]).toBe(before.power[2] - 1);
        expect(after.state.turn?.builtHexes).toContain(a);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(after.events.some((e) => e.type === "downgraded" && e.hex === a)).toBe(true);
        expect(after.state.pending[0]).toMatchObject({ kind: "spades", spades: 1, canBuild: true, freeWorkshop: true });
        // 同一回合不能再做一次；换到自己下一个回合还能做
        expect(validateMove(after.state, seat, MOVE({ down: a, up: null }))).not.toBeNull();
    });

    it("那 1 把铲子能把离家园地形 1 步的空地改成家园地形并免费建工坊（不花金币工具）", () => {
        const { state, seat, a } = base();
        const after = applyMove(state, seat, MOVE({ down: a, up: null })).state;
        const home = after.players[seat].homeTerrain;
        const target = Object.keys(after.hexes).find((hex) => after.hexes[hex].structure === null
            && terrainDistance(after.hexes[hex].terrain, home) === 1
            && isInReach(after, seat, hex));
        expect(target).toBeDefined();
        const d = after.pending[0];
        const before = after.players[seat];
        const built = applyMove(after, seat, {
            t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: true },
        }).state;
        expect(built.hexes[target!].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(built.players[seat].coins).toBe(before.coins);
        expect(built.players[seat].tools).toBe(before.tools);
        expect(built.players[seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
    });

    it("降级不影响已经建好的城市", () => {
        const { state, seat, a, b } = base();
        const h = state.hexes[a];
        const asCity: GameState = {
            ...state,
            hexes: {
                ...state.hexes,
                [a]: { ...h, structure: { ...h.structure!, city: 0 } },
                [b]: { ...state.hexes[b], structure: { ...state.hexes[b].structure!, city: 0 } },
            },
            cities: [{ id: 0, owner: seat, hexes: [a, b], tile: null }],
        };
        const after = applyMove(asCity, seat, MOVE({ down: a, up: null })).state;
        expect(after.cities).toEqual(asCity.cities);
        expect(after.hexes[a].structure?.city).toBe(0);
    });

    it("拆过的格子不能降级：列出来的选项里没有它", () => {
        const { state, seat, a } = base();
        const stacked: GameState = {
            ...state,
            hexes: {
                ...state.hexes,
                [a]: { ...state.hexes[a], structure: { ...state.hexes[a].structure!, city: null }, second: { owner: seat, type: "workshop", neutral: false, annex: false, city: null } },
            },
        };
        const options = factionActions(stacked, seat).find((x) => x.action === "octopusDowngrade")?.options ?? [];
        expect(options.some((o) => (o.args as { down?: string }).down === a)).toBe(false);
    });
});

describe("章鱼人：一个大轮里能做好几次", () => {
    it("同一个大轮里换到自己第二个回合，还能再做一次（第二座行会也降成工坊）", () => {
        const { state, seat, a, b } = base();
        const before = state.players[seat];
        // 第一次：把 a 降成工坊（第二样先不做），这一回合的主行动用掉了
        let after = applyMove(state, seat, MOVE({ down: a, up: null })).state;
        expect(after.hexes[a].structure).toMatchObject({ type: "workshop" });
        expect(after.players[seat].buildingsLeft.guild).toBe(before.buildingsLeft.guild + 1);
        // 同一回合主行动已经用掉：再做一次引擎不认（按钮还列着，点下去会说"主行动已经做过了"）
        expect(validateMove(after, seat, MOVE({ down: b, up: null }))).not.toBeNull();
        // 换到自己下一个回合（同一个大轮）：再做一次，b 也降成工坊
        after = applyMove(turnOf(after, seat), seat, MOVE({ down: b, up: null })).state;
        expect(after.hexes[b].structure).toMatchObject({ type: "workshop" });
        expect(after.players[seat].buildingsLeft.guild).toBe(before.buildingsLeft.guild + 2);
        expect(after.players[seat].power[2]).toBe(before.power[2] - 2);
    });

    it("降级过的那一格还是普通工坊：照常能升级成行会", () => {
        const { state, seat, a } = base();
        const after = applyMove(state, seat, MOVE({ down: a, up: null })).state;
        const next = turnOf({ ...after, pending: [] }, seat);
        const moves = getLegalMoves(next, seat).filter((m) => m.t === "upgrade" && m.hex === a);
        expect(moves.length).toBeGreaterThan(0);
    });
});

describe("章鱼人：第二样——另一座行会免费升学校", () => {
    it("两座行会一座降工坊、另一座变学校，规划板跟着换，排选能力板块", () => {
        const { state, seat, a, b } = base();
        const before = state.players[seat];
        const after = applyMove(state, seat, MOVE({ down: a, up: b }));
        const p = after.state.players[seat];
        expect(after.state.hexes[a].structure).toMatchObject({ type: "workshop" });
        expect(after.state.hexes[b].structure).toMatchObject({ type: "school" });
        // 两座行会都用掉了：各回规划板（+2），工坊 -1、学校 -1
        expect(p.buildingsLeft.guild).toBe(before.buildingsLeft.guild + 2);
        expect(p.buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
        expect(p.buildingsLeft.school).toBe(before.buildingsLeft.school - 1);
        expect(p.power[2]).toBe(before.power[2] - 1);
        expect(after.events.some((e) => e.type === "upgraded" && e.hex === b && e.to === "school")).toBe(true);
        expect(after.state.pending.some((d) => d.kind === "competency")).toBe(true);
    });

    it("手里没有学校可拿时只给第一样", () => {
        const { state, seat, a } = base();
        const noSchool = turnOf(withPlayer(state, seat, { buildingsLeft: { ...state.players[seat].buildingsLeft, school: 0 } }), seat);
        const options = factionActions(noSchool, seat).find((x) => x.action === "octopusDowngrade")?.options ?? [];
        expect(options.every((o) => (o.args as { up?: string | null }).up === null)).toBe(true);
    });
});
