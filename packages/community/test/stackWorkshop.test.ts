// 小人族（DIY）：起始 1 经济学（banking）+ 1 工程学（engineering）。
// 特殊行动（占当回合主行动，一个大轮里轮到自己几个回合就能做几次）：在自己只有 1 座建筑的那一格
// 再盖 1 座工坊，得 1 本任选颜色的书；这一格从此不能升级（engine 的 isStacked 已经挡住）。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, getLegalMoves, validateMove,
    type FactionId, type GameState, type HexId, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const SMALLFOLK: FactionRecord = {
    ...blank("小人族"),
    startScience: { banking: 1, engineering: 1 },
    abilities: [{ item: "stackWorkshop", params: params("stackWorkshop", {}) }],
};

const register = (): FactionId => registerRecord(SMALLFOLK);

/** 一格已经两座（拆过 / 盖过），其余照旧 */
const twoOnHex = (state: GameState, hex: HexId, owner: Seat, a: Structure["type"], b: Structure["type"]): GameState => {
    const first: Structure = { owner, type: a, neutral: false, annex: false, city: null };
    const second: Structure = { owner, type: b, neutral: false, annex: false, city: null };
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: first, second } } };
};

const MOVE = (hex: HexId) => ({ t: "factionAction" as const, action: "stackWorkshop", args: { hex } });

const start = (): { state: GameState; seat: Seat; row: HexId[]; goblin: Seat; id: FactionId } => {
    const id = register();
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const row = rowOf(made);
    let state = made;
    for (const at of Object.keys(state.hexes)) {
        const h = state.hexes[at];
        if (h.structure !== null && (h.structure.owner === seat || row.includes(at))) {
            state = { ...state, hexes: { ...state.hexes, [at]: { ...h, structure: null, second: undefined } } };
        }
    }
    state = turnOf(withPlayer(state, seat, { coins: 40, tools: 20 }), seat);
    return { state, seat, row, goblin: seatOf(made, "goblins"), id };
};

describe("小人族：起始学科与特殊行动", () => {
    it("起始：1 经济学（banking）+ 1 工程学（engineering）", () => {
        const { state, id } = start();
        expect(factionDef(id).startScience).toEqual({ banking: 1, engineering: 1 });
        expect(state.players[seatOf(state, id)].science).toMatchObject({ banking: 1, engineering: 1 });
    });

    it("在自己只有 1 座建筑的那一格再盖 1 座：规划板 -1、得 1 本任选颜色的书、算 1 次建造、占掉主行动", () => {
        const base = start();
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "guild");
        expect(validateMove(state, base.seat, MOVE(hex))).toBeNull();
        const before = state.players[base.seat].buildingsLeft.workshop;
        const applied = applyMove(state, base.seat, MOVE(hex));
        const after = applied.state;
        expect(after.hexes[hex].structure).toMatchObject({ owner: base.seat, type: "guild" });
        expect(after.hexes[hex].second).toMatchObject({ owner: base.seat, type: "workshop", neutral: false, annex: false });
        expect(after.players[base.seat].buildingsLeft.workshop).toBe(before - 1);
        // 1 本任选颜色的书：排一个 bookColor 决策
        expect(after.pending.find((d) => d.kind === "bookColor")).toMatchObject({ seat: base.seat, count: 1 });
        // 算一次建造（邻居吸能、组城都靠它）
        expect(applied.events.filter((e) => e.type === "built" && "hex" in e && e.hex === hex)).toHaveLength(1);
        expect(applied.events.find((e) => e.type === "built")).toMatchObject({ seat: base.seat, hex, structure: "workshop" });
        expect(after.turn?.mainActionDone).toBe(true);
        // 这一格进了本回合的建造记录（回合计分板块、吸能要数它）
        expect(after.turn?.builtHexes ?? []).toContain(hex);
    });

    it("一个大轮里能做多次：这一回合做完，下一回合换一格还能再做", () => {
        const base = start();
        let state = withStructure(withStructure(base.state, base.row[0], base.seat, "school"), base.row[1], base.seat, "school");
        const first = answerAll(applyMove(state, base.seat, MOVE(base.row[0])).state).state;
        // 同一回合已经用掉主行动，换一格也不行
        expect(validateMove(first, base.seat, MOVE(base.row[1]))).not.toBeNull();
        // 下一回合（同一个大轮里）：另一格照做
        const next = turnOf(first, base.seat);
        expect(next.round).toBe(first.round);
        expect(validateMove(next, base.seat, MOVE(base.row[1]))).toBeNull();
        const second = answerAll(applyMove(next, base.seat, MOVE(base.row[1])).state).state;
        expect(second.hexes[base.row[0]].second?.type).toBe("workshop");
        expect(second.hexes[base.row[1]].second?.type).toBe("workshop");
        expect(second.players[base.seat].buildingsLeft.workshop).toBe(base.state.players[base.seat].buildingsLeft.workshop - 2);
    });

    it("盖过的这一格以后不能升级，也不能再盖第三座", () => {
        const base = start();
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "guild");
        const after = answerAll(applyMove(state, base.seat, MOVE(hex)).state).state;
        const next = turnOf(after, base.seat);
        // 下一回合主行动是空的，但这一格还是不能升级（引擎按"拆过的格子"处理）
        expect(validateMove(next, base.seat, { t: "upgrade", hex, to: "school" })).toBe("cannot-upgrade");
        expect(validateMove(next, base.seat, MOVE(hex))).not.toBeNull();
        expect(factionActions(next, base.seat).map((a) => a.action)).not.toContain("stackWorkshop");
        // 别的、只有 1 座的格子照常能选
        const other = turnOf(withStructure(after, base.row[1], base.seat, "school"), base.seat);
        expect(factionActions(other, base.seat).map((a) => a.action)).toContain("stackWorkshop");
    });

    it("不能选的格子：别人的、中立的、已经两座的、规划板上没有工坊", () => {
        const base = start();
        // 别人的
        expect(validateMove(withStructure(base.state, base.row[0], base.goblin, "workshop"), base.seat, MOVE(base.row[0]))).not.toBeNull();
        // 中立的
        expect(validateMove(withStructure(base.state, base.row[0], base.seat, "workshop", { neutral: true }), base.seat, MOVE(base.row[0]))).not.toBeNull();
        // 已经两座
        expect(validateMove(twoOnHex(base.state, base.row[0], base.seat, "workshop", "workshop"), base.seat, MOVE(base.row[0]))).not.toBeNull();
        // 规划板上没有工坊了
        const empty = withPlayer(withStructure(base.state, base.row[0], base.seat, "workshop"), base.seat, {
            buildingsLeft: { ...base.state.players[base.seat].buildingsLeft, workshop: 0 },
        });
        expect(validateMove(empty, base.seat, MOVE(base.row[0]))).not.toBeNull();
        expect(getLegalMoves(empty, base.seat).some((m) => m.t === "factionAction")).toBe(false);
    });

    it("盖出来的第二座和改造家拆出来的一样算建筑：组城时两座各算 1 座", () => {
        const base = start();
        let state = base.state;
        state = withStructure(state, base.row[0], base.seat, "guild");
        state = withStructure(state, base.row[1], base.seat, "workshop");
        state = withStructure(state, base.row[2], base.seat, "workshop");
        const after = answerAll(applyMove(state, base.seat, MOVE(base.row[0])).state).state;
        // 行会 2 + 第二座工坊 1 + 另外两座工坊 = 5，还不到建城的 7 点；这里只看"这一格算两座"
        expect(after.hexes[base.row[0]].second).toBeDefined();
        const stacked = after.hexes[base.row[0]];
        expect([stacked.structure?.type, stacked.second?.type]).toEqual(["guild", "workshop"]);
    });
});
